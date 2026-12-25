// Núcleo offline: espelho local em IndexedDB + fila de saída (outbox).
// Toda escrita grava a linha e enfileira o envio na MESMA transação (nada se perde offline).
// A fila é chaveada por [tabela,id]: várias edições da mesma linha viram um único envio (a última vence).
import { uuid } from './util.js';

export const TABLES = ['bill_groups', 'bills', 'bill_receipts'];
const DB_NAME = 'prosperity', VERSION = 4;
const OLD = ['accounts', 'categories', 'cards', 'recurring_bills', 'debts', 'entries', 'budgets', 'goals'];   // versão anterior do app
export const LOCAL_GROUP = '00000000-0000-4000-8000-000000000001';      // grupo inicial antes de existir família
let dbp;
const bus = new EventTarget();
let channel = null;
try { channel = new BroadcastChannel('prosperity-db'); channel.onmessage = e => bus.dispatchEvent(new CustomEvent('change', { detail: e.data })); } catch { /* sem BroadcastChannel */ }

function open() {
  return dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, VERSION);
    r.onupgradeneeded = ev => {
      const d = r.result;
      const has = n => d.objectStoreNames.contains(n);
      for (const t of TABLES) if (!has(t)) d.createObjectStore(t, { keyPath: 'id' }).createIndex('seq', 'seq');
      if (!has('outbox')) d.createObjectStore('outbox', { keyPath: ['table', 'id'] });
      if (!has('kv')) d.createObjectStore('kv');
      if (!has('blobs')) d.createObjectStore('blobs');
      if (!has('receipt_files')) d.createObjectStore('receipt_files');        // arquivos dos comprovantes, por id
      for (const t of OLD) if (has(t)) d.deleteObjectStore(t);
      if (r.transaction && has('outbox') && ev.oldVersion < 3) r.transaction.objectStore('outbox').clear();            // v3: a fila antiga apontava para tabelas removidas
      if (ev.oldVersion === 3) { const st = r.transaction.objectStore('bills'), g = st.getAll(); g.onsuccess = () => g.result.forEach(b => st.put({ ...b, group_id: b.group_id || LOCAL_GROUP })); }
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

// ───── comprovantes: metadados na tabela bill_receipts (sincronizada); arquivo em receipt_files ─────
export const fileGet = id => run(['receipt_files'], 'readonly', tx => req(tx.objectStore('receipt_files').get(id)));
export const fileSet = (id, blob) => run(['receipt_files'], 'readwrite', tx => req(tx.objectStore('receipt_files').put(blob, id)));
export const fileDel = id => run(['receipt_files'], 'readwrite', tx => req(tx.objectStore('receipt_files').delete(id)));

// ───── grupo inicial ─────
/** O id do grupo inicial vem da família: dois aparelhos offline criam a MESMA linha. */
export const defaultGroup = async () => { const { family_id } = await getContext(); return family_id === 'local' ? LOCAL_GROUP : family_id; };
export async function groups() {
  const live = (await list('bill_groups')).sort(byCreated); if (live.length) return live;
  // lê a família na MESMA transação que grava: não corre o risco de criar o grupo local depois de o aparelho entrar na família
  await run(['bill_groups', 'outbox', 'kv'], 'readwrite', async tx => {
    const ctx = (await req(tx.objectStore('kv').get('session'))) || LOCAL;
    await upsert(tx, 'bill_groups', { id: ctx.family_id === 'local' ? LOCAL_GROUP : ctx.family_id, name: 'Nossa casa', color: '#1B7C8E' }, ctx, new Date().toISOString(), true);
  });
  emit({ table: 'bill_groups', origin: 'local', n: 1 });
  return (await list('bill_groups')).sort(byCreated);
}
const byCreated = (a, b) => (a.created_at || '').localeCompare(b.created_at || '') || a.id.localeCompare(b.id);

// ───── dados ─────
function assertTable(t) { if (!TABLES.includes(t)) throw new Error(`tabela desconhecida: ${t}`); }

// Campos que o app grava (os demais são controlados por esta camada ou pelo servidor).
export const COLS = {
  bill_groups: ['name', 'color', 'deleted_at'],
  bill_receipts: ['bill_id', 'name', 'mime', 'size_bytes', 'deleted_at'],
  bills: ['group_id', 'name', 'amount_cents', 'amount_estimated', 'due_on', 'category', 'note', 'series_id', 'series_kind', 'series_day', 'ref_month', 'series_ended',
    'installment_no', 'installment_total', 'paid_on', 'paid_cents', 'paid_by', 'deleted_at'],
};
const BOOL = new Set(['amount_estimated', 'series_ended']);
const GROUPS = [['paid_on', 'paid_cents', 'paid_by'], ['due_on', 'series_day']];      // mudam sempre juntos
const pick = (o, ks) => Object.fromEntries(ks.map(k => [k, o[k] ?? null]));
const differs = (a, b) => JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);
const EPOCH = '1970-01-01T00:00:00.000Z';
let rev = 0;
const stamp = now => `${now}#${String(++rev).padStart(6, '0')}`;

/** Grava a linha e registra na fila QUAIS campos mudaram e o valor anterior deles (base do merge entre aparelhos).
 *  gen = linha gerada pelo app (próximo mês de conta mensal): perde para qualquer versão que já exista no servidor. */
async function upsert(tx, table, patch, ctx, now, gen) {
  const store = tx.objectStore(table), ob = tx.objectStore('outbox'), id = patch.id || uuid();
  const prev = await req(store.get(id));
  const clean = Object.fromEntries(COLS[table].filter(k => patch[k] !== undefined).map(k => [k, patch[k]]));
  if (gen && prev) return prev;
  if (!prev) {
    const row = { id, family_id: ctx.family_id, created_at: now, created_by: ctx.user_id, ...Object.fromEntries(COLS[table].map(k => [k, BOOL.has(k) ? false : null])), ...clean, updated_at: gen ? EPOCH : now, updated_by: ctx.user_id, seq: 0 };
    store.put(row);
    ob.put({ table, id, ts: stamp(now), fields: gen ? [] : COLS[table], base: gen ? pick(row, COLS[table]) : null });
    return row;
  }
  const changed = Object.keys(clean).filter(k => differs(prev[k], clean[k]));
  if (!changed.length) return prev;
  const row = { ...prev, ...clean, updated_at: now, updated_by: ctx.user_id }, pend = await req(ob.get([table, id]));
  store.put(row);
  ob.put({ table, id, ts: stamp(now), fields: [...new Set([...(pend?.fields || []), ...changed])], base: pend ? (pend.base && { ...pick(prev, changed), ...pend.base }) : pick(prev, changed) });
  return row;
}

/** Cria/atualiza uma linha. Retorna a linha gravada. */
export async function put(table, patch) { return (await putMany(table, [patch]))[0]; }

/** Grava várias linhas numa única transação (tudo ou nada), com um só aviso de mudança. */
export async function putMany(table, patches, { gen = false } = {}) {
  assertTable(table);
  if (!patches.length) return [];
  const ctx = await getContext(), now = new Date().toISOString();
  const rows = await run([table, 'outbox'], 'readwrite', async tx => { const out = []; for (const p of patches) out.push(await upsert(tx, table, p, ctx, now, gen)); return out; });
  emit({ table, origin: 'local', n: rows.length });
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

/** Aplica linhas do servidor. Com edição local pendente, faz merge por campo: campo que só mudou aqui é mantido;
 *  campo que mudou nos dois lados fica com a edição mais recente. Assim, pagar num aparelho e editar no outro não se anulam. */
export async function applyRemote(table, rows) {
  assertTable(table);
  let applied = 0;
  await run([table, 'outbox'], 'readwrite', async tx => {
    const store = tx.objectStore(table), ob = tx.objectStore('outbox');
    for (const r of rows) {
      const [loc, pend] = await Promise.all([req(store.get(r.id)), req(ob.get([table, r.id]))]);
      if (loc && (loc.seq || 0) >= (r.seq || 0)) continue;                    // já conhecida (releitura da sobreposição)
      applied++;
      if (!loc || !pend) { store.put(r); if (pend) ob.delete([table, r.id]); continue; }
      const newer = Date.parse(loc.updated_at) > Date.parse(r.updated_at), keep = new Set();
      const unit = f => GROUPS.find(g => g.includes(f)) || [f];
      for (const f of pend.fields) { const g = unit(f); if (newer || (pend.base && !g.some(k => differs(r[k], pend.base[k] ?? null) && k in pend.base))) g.forEach(k => keep.add(k)); }
      if (!keep.size) { store.put(r); ob.delete([table, r.id]); continue; }
      const ks = [...keep];
      store.put({ ...r, ...pick(loc, ks), updated_at: loc.updated_at, updated_by: loc.updated_by });
      ob.put({ ...pend, fields: ks, base: pick(r, ks) });
    }
  });
  if (applied) emit({ table, origin: 'remote', n: applied });
  return applied;
}

// ───── vínculo com a família e confirmações de envio (E8b) ─────
export async function localCount() {
  return (await list('bills', { includeDeleted: true })).length + (await list('bill_groups', { includeDeleted: true })).filter(g => g.id !== LOCAL_GROUP).length;
}

/** Troca o contexto "local" pelo da família e enfileira TODAS as linhas locais para o primeiro envio. */
export async function linkToFamily(family_id, user_id, { discard = false } = {}) {
  const now = new Date().toISOString(), gid = id => id === LOCAL_GROUP ? family_id : id;
  await run([...TABLES, 'outbox', 'kv', 'receipt_files'], 'readwrite', async tx => {
    if (discard) for (const n of [...TABLES, 'outbox', 'receipt_files']) tx.objectStore(n).clear();
    for (const t of TABLES) {
      const st = tx.objectStore(t), ob = tx.objectStore('outbox'), rows = await req(st.getAll());
      for (const r of rows) {
        const n = { ...r, family_id, created_by: user_id, updated_by: user_id, seq: 0 }, gen = r.updated_at === EPOCH;
        if (t === 'bills') { n.group_id = gid(r.group_id); n.paid_by = r.paid_on ? user_id : null; }
        if (t === 'bill_groups' && gid(r.id) !== r.id) { st.delete(r.id); ob.delete([t, r.id]); n.id = family_id; }
        st.put(n);
        ob.put({ table: t, id: n.id, ts: stamp(now), fields: gen ? [] : COLS[t], base: gen ? pick(n, COLS[t]) : null });
      }
    }
    tx.objectStore('kv').put({ family_id, user_id }, 'session');
  });
  emit({ origin: 'link' });
}

/** Apaga só os dados financeiros locais (tabelas e fila). Mantém PIN, tema e demais ajustes. */
export async function clearData() {
  await run([...TABLES, 'outbox', 'receipt_files'], 'readwrite', tx => { for (const n of [...TABLES, 'outbox', 'receipt_files']) tx.objectStore(n).clear(); });
  emit({ origin: 'wipe' });
}

/** Grava as linhas devolvidas pelo servidor após um envio. Se a linha mudou localmente desde o envio, mantém a edição e só adota o seq. */
export async function ackPush(table, items) {
  assertTable(table);
  await run([table, 'outbox'], 'readwrite', async tx => {
    const store = tx.objectStore(table), ob = tx.objectStore('outbox');
    for (const { row, ts } of items) {
      const [loc, pend] = await Promise.all([req(store.get(row.id)), req(ob.get([table, row.id]))]);
      if (pend && pend.ts !== ts) { if (loc) { store.put({ ...row, ...pick(loc, pend.fields), updated_at: loc.updated_at, updated_by: loc.updated_by }); ob.put({ ...pend, base: pick(row, pend.fields) }); } continue; }
      store.put(row); ob.delete([table, row.id]);
    }
  });
}

export async function wipeAll() {
  await run([...TABLES, 'outbox', 'kv', 'blobs', 'receipt_files'], 'readwrite', tx => {
    for (const n of [...TABLES, 'outbox', 'kv', 'blobs', 'receipt_files']) tx.objectStore(n).clear();
  });
  emit({ origin: 'wipe' });
}
