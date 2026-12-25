// E8b — sincronização bidirecional offline-first.
//   envio:   fila local (outbox) → servidor, na ordem das dependências (FK), em lotes; erros definitivos ficam em quarentena
//   leitura: cursor `seq` por tabela (com sobreposição, porque o seq é atribuído antes do commit) → espelho local
//   tempo real: eventos do Postgres só disparam uma leitura (o servidor continua sendo a fonte da verdade)
// Sem sessão ou sem família o app permanece 100% local: nada aqui roda e o SDK nem é carregado.
import * as db from './db.js';
import * as auth from './auth.js';

const ORDER = ['accounts', 'categories', 'cards', 'debts', 'recurring_bills', 'entries', 'budgets', 'goals'];   // pais antes dos filhos
const COLS = {
  accounts: ['name', 'kind', 'is_emergency_reserve', 'opening_balance_cents', 'archived'],
  categories: ['name', 'kind', 'color', 'icon', 'is_system'],
  cards: ['name', 'closing_day', 'due_day', 'default_account_id'],
  debts: ['name', 'original_cents', 'outstanding_cents', 'monthly_payment_cents', 'due_day', 'active'],
  recurring_bills: ['name', 'amount_cents', 'due_day', 'account_id', 'category_id', 'active'],
  entries: ['kind', 'amount_cents', 'occurred_on', 'account_id', 'to_account_id', 'category_id', 'card_id', 'recurring_bill_id', 'debt_id', 'note', 'source', 'external_id'],
  budgets: ['category_id', 'limit_cents', 'warn_pct', 'alert_pct'],
  goals: ['name', 'target_cents', 'saved_cents', 'due_on', 'account_id', 'completed_at'],
};
const TS = ['created_at', 'updated_at', 'deleted_at', 'completed_at'];
const PAGE = 1000, BATCH = 100, OVERLAP = 300, POLL_MS = 60000;

// ───── estado e eventos ─────
// status: off (sem conta) | nofamily | choose (aguarda decisão sobre dados locais) | conflict | syncing | ok | offline | error
const st = { status: 'off', pending: 0, rejected: 0, last: null, msg: '', localCount: 0, realtime: false };
const subs = new Set();
export const getStatus = () => ({ ...st });
export const onStatus = f => (subs.add(f), () => subs.delete(f));
function set(patch) { Object.assign(st, patch); for (const f of subs) { try { f(getStatus()); } catch { /* ignora */ } } }

let client = null, ctx = null, started = false, timer = null, poll = null, channel = null, pullTimer = null, running = false, rerun = false;
export function _setClient(c) { client = c; }          // testes
const getClient = async () => client || (client = await auth.getClient());

// ───── quarentena (erros definitivos do servidor: não adianta reenviar o mesmo conteúdo) ─────
const rejKey = (t, id) => `${t}:${id}`;
const getRej = async () => (await db.kvGet('sync.rejected')) || {};
const setRej = v => db.kvSet('sync.rejected', v);
async function refreshCounts() {
  const [items, rej] = await Promise.all([db.outboxList(), getRej()]);
  const bad = items.filter(i => rej[rejKey(i.table, i.id)]?.ts === i.ts).length;
  set({ pending: items.length - bad, rejected: bad });
}
export async function rejectedList() {
  const [items, rej] = await Promise.all([db.outboxList(), getRej()]);
  return items.filter(i => rej[rejKey(i.table, i.id)]?.ts === i.ts).map(i => ({ table: i.table, id: i.id, msg: rej[rejKey(i.table, i.id)].msg }));
}
export async function retryRejected() { await setRej({}); await refreshCounts(); schedule(0); }

// ───── conversões ─────
const iso = v => { if (v == null) return v; const d = new Date(v); return isNaN(d) ? v : d.toISOString(); };
function fromServer(row) { const r = { ...row }; for (const k of TS) if (k in r) r[k] = iso(r[k]); if (r.seq != null) r.seq = Number(r.seq); return r; }
function toServer(table, row, insert) {
  const o = { id: row.id, deleted_at: row.deleted_at ?? null };
  for (const k of COLS[table]) if (row[k] !== undefined) o[k] = row[k];
  if (insert) { o.family_id = ctx.family_id; o.created_by = ctx.user_id; }
  return o;
}
const isNet = e => !e || (!e.code && /failed to fetch|network|load failed|timeout|aborted/i.test(e.message || '')) || e.name === 'TypeError';
const isAuth = e => e && (e.status === 401 || e.code === 'PGRST301' || /jwt/i.test(e.message || ''));

// ───── envio ─────
async function pushAll() {
  const c = await getClient();
  const rej = await getRej();
  const items = (await db.outboxList()).filter(i => rej[rejKey(i.table, i.id)]?.ts !== i.ts);
  const by = Object.fromEntries(ORDER.map(t => [t, []]));
  for (const i of items) if (by[i.table]) by[i.table].push(i);
  let blocked = false;
  for (const table of ORDER) {
    const list = by[table].sort((a, b) => a.ts.localeCompare(b.ts));
    if (!list.length) continue;
    const ins = [], upd = [];
    for (const it of list) {
      const row = await db.get(table, it.id);
      if (!row) { await db.outboxAck([it]); continue; }
      ((row.seq || 0) > 0 ? upd : ins).push({ it, row });
    }
    // inserções em lote; se o lote falhar, linha a linha (uma linha ruim não trava as outras)
    for (let i = 0; i < ins.length; i += BATCH) {
      const chunk = ins.slice(i, i + BATCH);
      const { data, error } = await c.from(table).insert(chunk.map(x => toServer(table, x.row, true))).select();
      if (!error) { await db.ackPush(table, chunk.map(x => ({ row: fromServer(data.find(d => d.id === x.row.id) || x.row), ts: x.it.ts }))); continue; }
      if (isNet(error) || isAuth(error)) throw error;
      for (const x of chunk) blocked = (await pushOne(c, table, x, true, rej)) || blocked;
    }
    for (const x of upd) blocked = (await pushOne(c, table, x, false, rej)) || blocked;
  }
  await setRej(rej);
  return blocked;
}

/** Uma linha. Retorna true se ficou pendente por dependência (FK) — será tentada de novo no próximo ciclo. */
async function pushOne(c, table, { it, row }, asInsert, rej) {
  let res;
  if (asInsert) {
    res = await c.from(table).insert(toServer(table, row, true)).select();
    // já existe (reenvio após resposta perdida, ou outro aparelho): vira atualização
    if (res.error?.code === '23505' && /pkey/.test(res.error.message || '')) res = await upd(c, table, row);
  } else {
    res = await upd(c, table, row);
    if (!res.error && !(res.data || []).length) res = await c.from(table).insert(toServer(table, row, true)).select();   // não existe no servidor
  }
  const { data, error } = res;
  if (!error && data?.length) { await db.ackPush(table, [{ row: fromServer(data[0]), ts: it.ts }]); return false; }
  if (!error) { rej[rejKey(table, row.id)] = { ts: it.ts, msg: 'Sem permissão para gravar este registro.' }; return false; }
  if (isNet(error) || isAuth(error)) throw error;
  if (error.code === '23503') return true;                                    // FK: o pai ainda não chegou
  rej[rejKey(table, row.id)] = { ts: it.ts, msg: friendlyRow(error) };
  return false;
}
const upd = (c, table, row) => { const o = toServer(table, row, false); delete o.id; return c.from(table).update(o).eq('id', row.id).select(); };
function friendlyRow(e) {
  if (e.code === '23505') return 'Registro duplicado (já existe um igual neste grupo).';
  if (e.code === '23514' || e.code === '22P02' || e.code === '22007') return 'Valor inválido para o servidor.';
  if (e.code === '42501') return 'Sem permissão para gravar este registro.';
  return 'O servidor recusou este registro.';
}

// ───── leitura ─────
async function pullAll(full) {
  const c = await getClient();
  const cur = full ? {} : ((await db.kvGet('sync.cursor')) || {});
  let got = 0;
  for (const table of ORDER) {
    let from = Math.max(0, (cur[table] || 0) - OVERLAP), top = cur[table] || 0;
    for (;;) {
      const { data, error } = await c.from(table).select('*').eq('family_id', ctx.family_id).gt('seq', from).order('seq', { ascending: true }).limit(PAGE);
      if (error) throw error;
      const rows = (data || []).map(fromServer);
      if (rows.length) { got += await db.applyRemote(table, rows); top = Math.max(top, ...rows.map(r => r.seq || 0)); from = rows[rows.length - 1].seq; }
      if (rows.length < PAGE) break;
    }
    cur[table] = top;
    await db.kvSet('sync.cursor', cur);
  }
  return got;
}

// ───── ciclo ─────
export async function syncNow({ full = false } = {}) {
  if (!ctx || ['off', 'nofamily', 'choose', 'conflict'].includes(st.status)) return false;
  if (!navigator.onLine) { await refreshCounts(); set({ status: 'offline' }); return false; }
  if (running) { rerun = true; return false; }
  running = true; set({ status: 'syncing', msg: '' });
  let okRun = false;
  const body = async () => {
    try {
      await pullAll(full);                             // primeiro lê: vence a edição mais recente (comparação de updated_at)
      let blocked = await pushAll();
      if (blocked) blocked = await pushAll();          // pais chegaram no envio; tenta os filhos pendentes
      await refreshCounts();
      set({ status: 'ok', last: new Date().toISOString(), msg: '' });
      okRun = true;
    } catch (e) {
      await refreshCounts().catch(() => {});
      if (isAuth(e)) set({ status: 'error', msg: 'Sessão expirada. Entre novamente em Mais → Conta e família.' });
      else if (isNet(e) || !navigator.onLine) set({ status: 'offline' });
      else set({ status: 'error', msg: 'Não foi possível sincronizar agora. Tentaremos de novo.' });
    }
  };
  try {
    if (navigator.locks?.request) await navigator.locks.request('prosperity-sync', { ifAvailable: true }, async l => { if (l) await body(); else okRun = false; });
    else await body();
  } finally { running = false; }
  if (rerun) { rerun = false; schedule(300); }
  return okRun;
}
export function schedule(ms = 1200) { clearTimeout(timer); timer = setTimeout(() => syncNow().catch(() => {}), ms); }
const schedulePull = () => { clearTimeout(pullTimer); pullTimer = setTimeout(() => syncNow().catch(() => {}), 400); };

// ───── tempo real ─────
async function openRealtime() {
  closeRealtime();
  try {
    const c = await getClient();
    if (!c.channel) return;
    channel = c.channel(`prosperity-${ctx.family_id}`);
    for (const t of ORDER) channel.on('postgres_changes', { event: '*', schema: 'public', table: t, filter: `family_id=eq.${ctx.family_id}` }, schedulePull);
    channel.subscribe(s => set({ realtime: s === 'SUBSCRIBED' }));
  } catch { set({ realtime: false }); }          // sem tempo real o app continua por sondagem periódica
}
function closeRealtime() { try { channel?.unsubscribe?.(); client?.removeChannel?.(channel); } catch { /* ignora */ } channel = null; set({ realtime: false }); }

// ───── ligação ao app ─────
db.onChange(d => { if (d?.origin === 'local' && ctx && st.status !== 'choose') { refreshCounts().catch(() => {}); schedule(); } });
addEventListener('online', () => { if (ctx) schedule(200); });
addEventListener('offline', () => { if (ctx) set({ status: 'offline' }); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && ctx) schedule(300); });

/** Liga a sincronização se houver sessão e família. Seguro de chamar várias vezes. */
export async function start({ force = false } = {}) {
  if (started && !force) return getStatus();
  if (!client && !auth.hasStoredSession()) { set({ status: 'off' }); return getStatus(); }
  started = true;
  try {
    const s = await auth.session();
    if (!s) { stop(); set({ status: 'off' }); return getStatus(); }
    const uid = s.user.id;
    let c = await db.getContext();
    if (c.family_id === 'local') {
      if (!navigator.onLine) { set({ status: 'offline' }); started = false; return getStatus(); }
      const m = await auth.membership();
      if (!m) { set({ status: 'nofamily' }); started = false; return getStatus(); }
      const n = await db.localCount();
      if (n > 0) { ctx = { family_id: m.family_id, user_id: uid }; set({ status: 'choose', localCount: n, msg: m.family_name || '' }); return getStatus(); }
      await db.linkToFamily(m.family_id, uid);
      c = { family_id: m.family_id, user_id: uid };
    } else if (c.user_id !== uid) {
      if (navigator.onLine) {
        const m = await auth.membership();
        if (!m || m.family_id !== c.family_id) { set({ status: 'conflict', msg: 'Este aparelho guarda os dados de outra família. Apague os dados locais em Mais → Segurança antes de entrar com esta conta.' }); started = false; return getStatus(); }
      }
      c = { ...c, user_id: uid }; await db.setContext(c);
    }
    ctx = c;
    set({ status: 'syncing', msg: '', localCount: 0 });
    await refreshCounts();
    await openRealtime();
    clearInterval(poll); poll = setInterval(() => { if (document.visibilityState === 'visible') schedule(0); }, POLL_MS);
    schedule(0);
  } catch (e) {
    started = false;
    set({ status: navigator.onLine ? 'error' : 'offline', msg: navigator.onLine ? 'Não foi possível iniciar a sincronização.' : '' });
  }
  return getStatus();
}

/** Decisão do usuário quando já existem dados locais ao entrar numa família. */
export async function resolveLink(choice) {
  if (st.status !== 'choose' || !ctx) return;
  if (choice === 'discard') { await db.clearData(); await db.kvSet('sync.cursor', {}); await db.kvSet('sync.rejected', {}); }
  await db.linkToFamily(ctx.family_id, ctx.user_id);
  set({ status: 'syncing', localCount: 0, msg: '' });
  started = false; ctx = null;
  await start({ force: true });
}

export function stop() {
  clearTimeout(timer); clearTimeout(pullTimer); clearInterval(poll); closeRealtime();
  ctx = null; started = false; client = client && client._isTest ? client : null;
  set({ status: 'off', pending: 0, rejected: 0, msg: '' });
}

/** Releitura completa (zera os cursores) — recuperação manual. */
export async function resync() { await db.kvSet('sync.cursor', {}); return syncNow({ full: true }); }
