// Núcleo offline: espelho local em IndexedDB + fila de saída (outbox).
// Toda escrita grava a linha e enfileira o envio na MESMA transação (nada se perde offline).
// A fila é chaveada por [tabela,id]: várias edições da mesma linha viram um único envio (a última vence).
import { uuid } from './util.js';

export const TABLES = ['accounts', 'categories', 'cards', 'recurring_bills', 'debts', 'entries', 'budgets', 'goals'];
const DB_NAME = 'prosperity', VERSION = 2;
let dbp;
const bus = new EventTarget();
let channel = null;
try { channel = new BroadcastChannel('prosperity-db'); channel.onmessage = e => bus.dispatchEvent(new CustomEvent('change', { detail: e.data })); } catch { /* sem BroadcastChannel */ }

function open() {
  return dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, VERSION);
    r.onupgradeneeded = () => {
      const d = r.result;
      const has = n => d.objectStoreNames.contains(n);
      for (const t of TABLES) if (!has(t)) d.createObjectStore(t, { keyPath: 'id' }).createIndex('seq', 'seq');
      if (!has('outbox')) d.createObjectStore('outbox', { keyPath: ['table', 'id'] });
      if (!has('kv')) d.createObjectStore('kv');
      if (!has('blobs')) d.createObjectStore('blobs');
      if (!has('audit')) d.createObjectStore('audit', { keyPath: 'n', autoIncrement: true });   // v2: histórico local de alterações
    };
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); res(r.result); };
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error('IndexedDB bloqueado por outra aba'));
  });
}

async function run(stores, mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const tx = db.transaction(stores, mode);
    let out;
    Promise.resolve(fn(tx)).then(v => { out = v; }, e => { try { tx.abort(); } catch { /* já abortada */ } rej(e); });
    tx.oncomplete = () => res(out);
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error || new Error('transação abortada'));
  });
}
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

function emit(detail) {
  bus.dispatchEvent(new CustomEvent('change', { detail }));
  try { channel?.postMessage(detail); } catch { /* ignore */ }
}
export const onChange = fn => { const h = e => fn(e.detail); bus.addEventListener('change', h); return () => bus.removeEventListener('change', h); };

// ───── contexto (família/usuário): modo local até existir sessão ─────
const LOCAL = { family_id: 'local', user_id: 'local' };
export async function getContext() { return (await kvGet('session')) || LOCAL; }
export async function setContext(ctx) { await kvSet('session', ctx); }

// ───── kv e blobs ─────
export const kvGet = k => run(['kv'], 'readonly', tx => req(tx.objectStore('kv').get(k)));
export const kvSet = (k, v) => run(['kv'], 'readwrite', tx => req(tx.objectStore('kv').put(v, k)));
export const blobGet = k => run(['blobs'], 'readonly', tx => req(tx.objectStore('blobs').get(k)));
export const blobSet = (k, v) => run(['blobs'], 'readwrite', tx => req(tx.objectStore('blobs').put(v, k)));
export const blobDel = k => run(['blobs'], 'readwrite', tx => req(tx.objectStore('blobs').delete(k)));

// ───── dados ─────
function assertTable(t) { if (!TABLES.includes(t)) throw new Error(`tabela desconhecida: ${t}`); }

// ───── histórico local (v2) ─────
const AUDIT_MAX = 2000, META = new Set(['id', 'family_id', 'created_at', 'created_by', 'updated_at', 'updated_by', 'seq', 'deleted_at']);
const KIND = { expense: 'Despesa', income: 'Receita', transfer: 'Transferência' };
const labelOf = (table, r) => table === 'entries' ? `${KIND[r.kind] || 'Lançamento'}${r.note ? ' · ' + r.note : ''}` : (r.name || '');

/** Grava a linha dentro da transação `tx` (que deve incluir tabela, outbox e audit). */
async function upsert(tx, table, patch, ctx, now, audit) {
  const store = tx.objectStore(table), id = patch.id || uuid();
  const prev = await req(store.get(id));
  const next = {
    ...(prev || { created_at: now, created_by: ctx.user_id }),
    ...patch, id,
    family_id: prev?.family_id ?? ctx.family_id,
    updated_at: now, updated_by: ctx.user_id,
    deleted_at: patch.deleted_at !== undefined ? patch.deleted_at : (prev?.deleted_at ?? null),
    seq: prev?.seq ?? 0,
  };
  store.put(next);
  tx.objectStore('outbox').put({ table, id, op: 'upsert', ts: now });
  if (audit) {
    let action = 'create', changes = null;
    if (prev) {
      if (next.deleted_at && !prev.deleted_at) action = 'delete';
      else if (!next.deleted_at && prev.deleted_at) action = 'restore';
      else {
        action = 'update'; changes = {};
        for (const k of Object.keys(patch)) if (!META.has(k) && JSON.stringify(prev[k] ?? null) !== JSON.stringify(patch[k] ?? null)) changes[k] = [prev[k] ?? null, patch[k] ?? null];
        if (!Object.keys(changes).length) action = null;
      }
    }
    if (action) tx.objectStore('audit').add({ at: now, by: ctx.user_id, table, row_id: id, action, label: labelOf(table, next), amount: table === 'entries' ? next.amount_cents : null, changes });
  }
  return next;
}
async function auditTrim() {
  await run(['audit'], 'readwrite', async tx => {
    const s = tx.objectStore('audit'), n = await req(s.count());
    if (n <= AUDIT_MAX) return;
    let extra = n - AUDIT_MAX;
    await new Promise((res, rej) => { const c = s.openCursor(); c.onsuccess = () => { const cur = c.result; if (!cur || extra-- <= 0) return res(); cur.delete(); cur.continue(); }; c.onerror = () => rej(c.error); });
  });
}
let writes = 0;
/** Histórico local, do mais novo para o mais antigo. */
export const auditList = async (limit = 500) => (await run(['audit'], 'readonly', tx => req(tx.objectStore('audit').getAll()))).reverse().slice(0, limit);

/** Cria/atualiza uma linha. Retorna a linha gravada. */
export async function put(table, patch) {
  assertTable(table);
  const ctx = await getContext(), now = new Date().toISOString();
  const row = await run([table, 'outbox', 'audit'], 'readwrite', tx => upsert(tx, table, patch, ctx, now, true));
  emit({ table, id: row.id, origin: 'local' });
  if (++writes % 100 === 0) auditTrim().catch(() => {});
  return row;
}

/** Grava várias linhas numa única transação, com UM aviso de mudança e UM registro de histórico (importação/restauração). */
export async function putMany(table, patches, { action, label } = {}) {
  assertTable(table);
  if (!patches.length) return [];
  const ctx = await getContext(), now = new Date().toISOString();
  const rows = await run([table, 'outbox', 'audit'], 'readwrite', async tx => {
    const out = [];
    for (const p of patches) out.push(await upsert(tx, table, p, ctx, now, false));
    tx.objectStore('audit').add({ at: now, by: ctx.user_id, table, row_id: null, action: action || 'import', label: label || '', amount: null, changes: null, count: out.length, ids: out.map(r => r.id) });
    return out;
  });
  emit({ table, origin: 'local', n: rows.length });
  auditTrim().catch(() => {});
  return rows;
}

/** Exclusão lógica (o servidor nega DELETE físico). */
export async function remove(table, id) {
  assertTable(table);
  const cur = await get(table, id);
  if (!cur) return null;
  return put(table, { id, deleted_at: new Date().toISOString() });
}

export const get = (table, id) => (assertTable(table), run([table], 'readonly', tx => req(tx.objectStore(table).get(id))));

export async function list(table, { includeDeleted = false } = {}) {
  assertTable(table);
  const all = await run([table], 'readonly', tx => req(tx.objectStore(table).getAll()));
  return includeDeleted ? all : all.filter(r => !r.deleted_at);
}

// ───── fila de saída e aplicação de dados remotos (usados pelo sync a partir da E3/E4) ─────
export const outboxList = () => run(['outbox'], 'readonly', tx => req(tx.objectStore('outbox').getAll()));
export const outboxCount = () => run(['outbox'], 'readonly', tx => req(tx.objectStore('outbox').count()));
/** Remove da fila só o que foi enviado E não mudou desde o envio (compara ts). */
export function outboxAck(items) {
  return run(['outbox'], 'readwrite', async tx => {
    const s = tx.objectStore('outbox');
    for (const it of items) {
      const cur = await req(s.get([it.table, it.id]));
      if (cur && cur.ts === it.ts) s.delete([it.table, it.id]);
    }
  });
}

/** Aplica linhas vindas do servidor (última escrita vence por updated_at; pendente local mais novo é preservado). */
export async function applyRemote(table, rows) {
  assertTable(table);
  let applied = 0;
  await run([table, 'outbox'], 'readwrite', async tx => {
    const store = tx.objectStore(table), ob = tx.objectStore('outbox');
    for (const r of rows) {
      const [loc, pend] = await Promise.all([req(store.get(r.id)), req(ob.get([table, r.id]))]);
      if (loc && !pend && loc.seq === r.seq && loc.updated_at === r.updated_at) continue;     // já idêntica (releitura da sobreposição)
      const newer = loc && Date.parse(loc.updated_at) > Date.parse(r.updated_at);
      if (loc && pend && newer) continue;                                   // edição local pendente é mais nova
      if (loc && !pend && newer && (loc.seq || 0) >= (r.seq || 0)) continue;
      store.put(r); applied++;
      if (pend) ob.delete([table, r.id]);                                    // a versão do servidor é mais nova: descarta a edição pendente (a mais recente vence)
    }
  });
  if (applied) emit({ table, origin: 'remote', n: applied });
  return applied;
}


// ───── vínculo com a família e confirmações de envio (E8b) ─────
export async function localCount() {
  let n = 0;
  for (const t of TABLES) n += (await list(t, { includeDeleted: true })).length;
  return n;
}

/** Troca o contexto "local" pelo da família e enfileira TODAS as linhas locais para o primeiro envio. */
export async function linkToFamily(family_id, user_id) {
  const now = new Date().toISOString();
  await run([...TABLES, 'outbox', 'kv'], 'readwrite', async tx => {
    for (const t of TABLES) {
      const st = tx.objectStore(t), rows = await req(st.getAll());
      for (const r of rows) {
        st.put({ ...r, family_id, created_by: r.created_by === 'local' ? user_id : r.created_by, updated_by: r.updated_by === 'local' ? user_id : r.updated_by, seq: 0 });
        tx.objectStore('outbox').put({ table: t, id: r.id, op: 'upsert', ts: now });
      }
    }
    tx.objectStore('kv').put({ family_id, user_id }, 'session');
  });
  emit({ origin: 'link' });
}

/** Apaga só os dados financeiros locais (tabelas, fila e histórico). Mantém PIN, tema e demais ajustes. */
export async function clearData() {
  await run([...TABLES, 'outbox', 'audit'], 'readwrite', tx => { for (const n of [...TABLES, 'outbox', 'audit']) tx.objectStore(n).clear(); });
  emit({ origin: 'wipe' });
}

/** Grava as linhas devolvidas pelo servidor após um envio. Se a linha mudou localmente desde o envio, mantém a edição e só adota o seq. */
export async function ackPush(table, items) {
  assertTable(table);
  await run([table, 'outbox'], 'readwrite', async tx => {
    const store = tx.objectStore(table), ob = tx.objectStore('outbox');
    for (const { row, ts } of items) {
      const [loc, pend] = await Promise.all([req(store.get(row.id)), req(ob.get([table, row.id]))]);
      if (pend && pend.ts !== ts) { if (loc) store.put({ ...loc, seq: Math.max(loc.seq || 0, row.seq || 0) }); continue; }
      store.put(row); ob.delete([table, row.id]);
    }
  });
}

export async function wipeAll() {
  await run([...TABLES, 'outbox', 'kv', 'blobs', 'audit'], 'readwrite', tx => {
    for (const n of [...TABLES, 'outbox', 'kv', 'blobs', 'audit']) tx.objectStore(n).clear();
  });
  emit({ origin: 'wipe' });
}
