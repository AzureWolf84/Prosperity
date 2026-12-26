// Preferências POR APARELHO (localStorage; nunca sincronizadas). Tudo com try/catch: o armazenamento pode falhar.
import { blobGet, blobSet, blobDel } from './db.js';

const KEY = 'prosperity.settings.v1';
const DEFAULTS = { v: 2, theme: 'dark', lite: 'auto', hide: false, vibrate: true, group: '' };
let state = { ...DEFAULTS };
const subs = new Set();

try {
  const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
  if (saved.v !== 2) delete saved.theme;              // redesign: o escuro vira o padrão; Claro/Auto continuam em Ajustes
  state = { ...DEFAULTS, ...saved };
} catch { /* usa padrão */ }

export const get = () => state;
export function set(patch) {
  state = { ...state, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* sem persistência */ }
  apply(); subs.forEach(f => f(state));
}
export const subscribe = f => (subs.add(f), () => subs.delete(f));

/** Modo leve automático: aparelho fraco, economia de dados ou usuário que pediu menos transparência. */
export function detectWeakDevice() {
  const n = navigator, mm = q => matchMedia(q).matches;
  return (n.deviceMemory && n.deviceMemory <= 2) || (n.hardwareConcurrency && n.hardwareConcurrency <= 2)
    || n.connection?.saveData === true || mm('(prefers-reduced-transparency: reduce)');
}
export const liteActive = () => state.lite === 'on' || (state.lite === 'auto' && !!detectWeakDevice());

export function effectiveTheme() {
  if (state.theme === 'light' || state.theme === 'dark') return state.theme;
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function apply() {
  const r = document.documentElement;
  if (state.theme === 'auto') r.removeAttribute('data-theme'); else r.setAttribute('data-theme', state.theme);
  r.classList.toggle('lite', liteActive());
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', effectiveTheme() === 'dark' ? '#0D1522' : '#0E4A57');
  applyBackground();
}

// ───── fundo por aparelho: uma imagem por tema, guardada localmente (Blob em IndexedDB) ─────
let bgUrl = null, bgFor = null;
export async function applyBackground() {
  const el = document.getElementById('bg'); if (!el) return;
  const theme = effectiveTheme();
  if (bgFor === theme && el.dataset.state) return;
  bgFor = theme;
  let blob = null;
  try { blob = await blobGet(`bg-${theme}`); } catch { /* sem IDB */ }
  if (bgUrl) { URL.revokeObjectURL(bgUrl); bgUrl = null; }
  if (blob) { bgUrl = URL.createObjectURL(blob); el.style.backgroundImage = `url("${bgUrl}")`; el.dataset.state = 'image'; }
  else { el.style.backgroundImage = ''; el.dataset.state = 'default'; }
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (state.theme === 'auto') { bgFor = null; apply(); } });

/** Reduz a foto (lado maior 1280 px, WebP/JPEG ~q.78) para não pesar no aparelho nem no armazenamento. */
export async function setBackgroundFromFile(file, theme) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise(r => c.toBlob(r, 'image/webp', 0.78)) || file;
  await blobSet(`bg-${theme}`, blob);
  bgFor = null; await applyBackground();
  return blob.size;
}
export async function clearBackground(theme) { await blobDel(`bg-${theme}`); bgFor = null; await applyBackground(); }
