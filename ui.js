// Componentes de interface compartilhados: toast, folha inferior, vibração conforme preferência.
import * as settings from './settings.js';
import { vibrate } from './util.js';

export const $ = s => document.querySelector(s);
export const buzz = ms => { if (settings.get().vibrate) vibrate(ms); };

export function toast(msg, action) {
  const root = $('#toast'); root.innerHTML = '';
  const t = document.createElement('div'); t.className = 't'; t.textContent = msg;
  let timer;
  if (action) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = action.label;
    b.onclick = () => { clearTimeout(timer); root.innerHTML = ''; action.run(); }; t.append(b);
  }
  root.append(t);
  timer = setTimeout(() => { if (root.contains(t)) root.innerHTML = ''; }, action ? 6000 : 3500);
}

export const ERR = '<p class="err" role="alert" aria-live="assertive"></p>';
export function showErr(el, msg, focusSel) { el.querySelector('.err').textContent = msg; if (focusSel) el.querySelector(focusSel)?.focus(); return false; }

let current = null;
/** Abre uma folha. Retorna { el, close }. Só uma por vez. */
export function openSheet(html, { onClose } = {}) {
  current?.close(); $('#toast').innerHTML = '';
  const root = $('#sheet-root'), opener = document.activeElement;
  root.innerHTML = `<div class="sheet-back" data-close></div><div class="sheet glass" role="dialog" aria-modal="true">${html}</div>`;
  const el = root.querySelector('.sheet');
  const onKey = e => { if (e.key === 'Escape') close(); };
  function close() {
    if (current?.el !== el) return;
    removeEventListener('keydown', onKey); root.innerHTML = ''; current = null; onClose?.();
    if (opener && document.contains(opener)) opener.focus();
  }
  root.querySelector('.sheet-back').addEventListener('click', close);
  el.addEventListener('click', e => { if (e.target.closest('[data-close]')) close(); });
  addEventListener('keydown', onKey);
  current = { el, close };
  el.querySelector('input,select,button')?.focus();
  return current;
}
export const closeSheet = () => current?.close();

