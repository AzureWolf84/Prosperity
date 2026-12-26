import * as install from './install.js';
import * as sync from './sync.js';
import * as db from './db.js';
import * as settings from './settings.js';
import { routes, alertsSheet, groupPicker, alertsOf } from './views.js';
import { groupIcon } from './icons.js';
import * as util from './util.js';
import { toast, openSheet, closeSheet, buzz, $ } from './ui.js';
import { billSheet, currentGroup } from './forms.js';
import { topUp, statusOf, openGroups } from './bills.js';
import * as lock from './lock.js';
import { forgotSheet } from './pin.js';

const view = $('#view'), title = $('#title'), splash = $('#splash');
const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
let lottieAnim = null, appReady = false;

// ───── cabeçalho: ocultar valores, avisos e pessoa conectada ─────
document.addEventListener('click', e => { if (e.target.closest('[data-eye]')) { settings.set({ hide: !settings.get().hide }); buzz(10); } });
$('#btn-bell').addEventListener('click', () => alertsSheet());
$('#grp-pill').addEventListener('click', () => groupPicker());
async function paintHeader(key) {
  document.body.dataset.route = key;
  const [ctx, mem, all] = [await db.getContext(), (await db.kvGet('members')) || [], await db.list('bills')];
  const name = (mem.find(x => x.user_id === ctx.user_id)?.display_name || '').split(' ')[0];
  $('#me-n').textContent = name || 'Entrar'; $('#me-av').textContent = (name || '?').charAt(0).toUpperCase();
  const n = alertsOf(all, util.todayISO()).length, b = $('#bell-n');
  b.hidden = !n; b.textContent = n > 9 ? '9+' : n; $('#btn-bell').setAttribute('aria-label', n ? `Avisos: ${n}` : 'Avisos');
  if (key === 'contas') { const gs = await db.groups(), cur = currentGroup(gs), other = all.filter(x => x.group_id !== cur.id && statusOf(x, util.todayISO()) === 'late').length;
    $('#grp-pill').innerHTML = `${groupIcon(cur, gs.indexOf(cur))}<span>${util.esc(cur.name)}</span>${other ? `<b class="alert">${other}</b>` : ''}`; }
  $('#grp-pill').hidden = key !== 'contas';
}

// ───── Resumo para o Azure Den: até 2 KB neste navegador, só com a permissão dada no Den. Nada sai do aparelho. ─────
async function denSummary() {
  try {
    if (!(localStorage.getItem('azure-den.resumo.ok') || '').split(' ').includes('prosperity')) return;
    const today = util.todayISO(), g = openGroups(await db.list('bills'), today, 30), rows = [...g.late, ...g.today, ...g.soon], n = {};
    for (const b of rows) { const x = b.due_on < today ? 'antes' : b.due_on; n[x] = [(n[x]?.[0] || 0) + 1, (n[x]?.[1] || 0) + b.amount_cents]; }
    const d = { dia: today, n, lista: rows.slice(0, 12).map(b => [b.due_on, b.amount_cents, b.name.slice(0, 40)]) };
    const k = 'azure-den.resumo.prosperity'; let s = JSON.stringify(d); while (s.length > 1900 && d.lista.length) { d.lista.pop(); s = JSON.stringify(d); } if (!(localStorage.getItem(k) || '').endsWith(s + '}')) localStorage.setItem(k, `{"v":1,"em":${Date.now()},"dados":${s}}`);
  } catch { /* sem espaço ou sem acesso: o app segue igual */ }
}

// ───── roteador (hash) ─────
let renderToken = 0;
async function navigate(opts = {}) {
  const name = (location.hash.replace(/^#\/?/, '') || 'fluxo').split('?')[0];
  const key = routes[name] ? name : 'fluxo';
  const token = ++renderToken;
  document.querySelectorAll('.nav a[data-route]').forEach(a => { if (a.dataset.route === key) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  const back = $('#back'); back.hidden = !routes[key].back; if (routes[key].back) back.setAttribute('href', `#/${routes[key].back}`);
  title.textContent = routes[key].title; await paintHeader(key).catch(e => console.error('cabeçalho', e)); document.title = `${routes[key].title} · Prosperity`;
  const el = document.createElement('div'); el.className = opts.static ? 'screen static' : 'screen';
  try { await routes[key].render(el); } catch (err) { console.error(err); el.innerHTML = '<section class="glass card"><p>Não foi possível carregar esta tela.</p></section>'; }
  if (token !== renderToken) return;                 // navegação mais nova venceu
  denSummary();
  view.replaceChildren(el);
  if (appReady && !opts.static) view.focus({ preventScroll: true });
}
addEventListener('hashchange', () => { closeSheet(); navigate(); });
db.onChange(() => { if (appReady) navigate({ static: true }); });
install.onChange(() => { if (appReady && /^(#\/?(fluxo|ajustes)?)?$/.test(location.hash)) navigate({ static: true }); });
let lastHide = settings.get().hide;
settings.subscribe(st => { if (st.hide !== lastHide) { lastHide = st.hide; if (appReady) navigate({ static: true }); } });

$('#btn-add').addEventListener('click', () => { buzz(10); billSheet(); });

// ───── contas mensais: mantém os próximos meses gerados; virada do dia atualiza vencidas ─────
let day = util.todayISO(), topping = null;
export function runTopUp() {
  return topping ||= (async () => {
    const { add, drop } = topUp(await db.list('bills', { includeDeleted: true }), util.todayISO());
    if (add.length) await db.putMany('bills', add, { gen: true });
    if (drop.length) { const now = new Date().toISOString(); await db.putMany('bills', drop.map(id => ({ id, deleted_at: now, series_ended: true }))); }
  })().catch(e => console.error('contas mensais', e)).finally(() => { topping = null; });
}
function checkDay() { const t = util.todayISO(); if (t !== day) { day = t; runTopUp(); if (appReady) navigate({ static: true }); } }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkDay(); });
setInterval(checkDay, 60000);

// ───── splash: só enquanto carrega, sem atraso artificial ─────
async function startSplash() {
  try {
    if (!window.lottie) throw new Error('lottie ausente');
    const data = window.__SPLASH__ || await (await fetch('splash.lottie.json')).json();
    lottieAnim = lottie.loadAnimation({ container: $('#lottie'), renderer: 'svg', loop: false, autoplay: false, animationData: data });
    if (reduce()) { lottieAnim.goToAndStop(84, true); return; }
    lottieAnim.playSegments([[0, 90], [90, 150]], true);
    lottieAnim.addEventListener('complete', () => { if (!appReady) lottieAnim.playSegments([90, 150], true); });
  } catch { /* fica o fundo petróleo com o nome */ }
}
function hideSplash() {
  splash.classList.add('out');
  setTimeout(() => { splash.remove(); lottieAnim?.destroy(); }, reduce() ? 0 : 300);
}

// ───── atualização do app (aceite explícito) ─────
async function registerSW() {
  if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) return;
  try {
    const reg = await navigator.serviceWorker.register('sw.js');
    const offer = w => toast('Nova versão disponível', { label: 'Atualizar', run: () => w.postMessage('SKIP_WAITING') });
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w); });
    });
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
  } catch (e) { console.warn('SW não registrado', e); }
}

// ───── boot ─────
async function boot() {
  startSplash();
  settings.apply();
  try { await db.getContext(); } catch (e) { console.error('IndexedDB indisponível', e); toast('Armazenamento local indisponível: os dados não serão salvos neste modo.'); }
  try { await lock.init({ onForgot: forgotSheet }); } catch (e) { console.error('bloqueio', e); }
  await runTopUp();
  await navigate();
  appReady = true;
  sync.start().catch(() => {});
  hideSplash();
  registerSW();
}
function paintSync(s) {
  const d = $('#sync-dot'); if (!d) return;
  d.hidden = s.status === 'off' || s.status === 'nofamily';
  const cls = s.status === 'ok' && (s.pending || s.rejected) ? 'warn' : s.status;
  d.className = `sync-dot ${cls}`;
  const txt = { ok: 'Sincronizado', syncing: 'Sincronizando', offline: 'Sem conexão', error: 'Erro de sincronização', choose: 'Aguardando sua decisão', conflict: 'Conflito de família' }[s.status] || '';
  d.setAttribute('aria-label', `${txt}${s.pending ? ` · ${s.pending} pendente(s)` : ''}`); d.title = d.getAttribute('aria-label');
}
let lastSt = '';
sync.onStatus(s => { paintSync(s); if (s.status === 'ok' && lastSt !== 'ok') runTopUp(); lastSt = s.status; });
window.prosperity = { db, settings, util, toast, openSheet, navigate };
boot();
