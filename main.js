import * as install from './install.js';
import * as sync from './sync.js';
import * as db from './db.js';
import * as settings from './settings.js';
import { routes } from './views.js';
import * as util from './util.js';
import { toast, openSheet, closeSheet, buzz, $ } from './ui.js';
import { billSheet } from './forms.js';
import { topUp } from './bills.js';
import * as lock from './lock.js';
import { forgotSheet } from './pin.js';

const view = $('#view'), title = $('#title'), splash = $('#splash');
const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
let lottieAnim = null, appReady = false;

// ───── ocultar valores ─────
const EYE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 5.1A9.7 9.7 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4M6.5 6.6C3.7 8.4 2 12 2 12s3.5 7 10 7c1.7 0 3.2-.4 4.5-1M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
function paintEye() {
  const h = settings.get().hide, b = $('#btn-hide');
  b.innerHTML = h ? EYE_OFF : EYE; b.setAttribute('aria-pressed', String(h));
  b.setAttribute('aria-label', h ? 'Mostrar valores' : 'Ocultar valores');
}
$('#btn-hide').addEventListener('click', () => { settings.set({ hide: !settings.get().hide }); buzz(10); });

// ───── roteador (hash) ─────
let renderToken = 0;
async function navigate(opts = {}) {
  const name = (location.hash.replace(/^#\/?/, '') || 'contas').split('?')[0];
  const key = routes[name] ? name : 'contas';
  const token = ++renderToken;
  document.querySelectorAll('.nav a[data-route]').forEach(a => { if (a.dataset.route === key) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  const back = $('#back'); back.hidden = !routes[key].back; if (routes[key].back) back.setAttribute('href', `#/${routes[key].back}`);
  title.textContent = routes[key].title; document.title = `${routes[key].title} · Prosperity`;
  const el = document.createElement('div'); el.className = opts.static ? 'screen static' : 'screen';
  try { await routes[key].render(el); } catch (err) { console.error(err); el.innerHTML = '<section class="glass card"><p>Não foi possível carregar esta tela.</p></section>'; }
  if (token !== renderToken) return;                 // navegação mais nova venceu
  view.replaceChildren(el);
  if (appReady && !opts.static) view.focus({ preventScroll: true });
}
addEventListener('hashchange', () => { closeSheet(); navigate(); });
db.onChange(() => { if (appReady) navigate({ static: true }); });
install.onChange(() => { if (appReady && /^(#\/?(contas|ajustes)?)?$/.test(location.hash)) navigate({ static: true }); });
let lastHide = settings.get().hide;
settings.subscribe(st => { paintEye(); if (st.hide !== lastHide) { lastHide = st.hide; if (appReady) navigate({ static: true }); } });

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
  settings.apply(); paintEye();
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
