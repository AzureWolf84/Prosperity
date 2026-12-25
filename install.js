// Instalação do PWA. O evento `beforeinstallprompt` (Chrome/Edge/Samsung no Android e desktop) dispara uma vez,
// cedo: por isso este módulo é importado no topo de main.js. iPhone não tem evento: só instrução manual.
let deferred = null;
const subs = new Set();
const notify = () => subs.forEach(f => { try { f(); } catch { /* ignora */ } });

addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; notify(); });
addEventListener('appinstalled', () => { deferred = null; try { localStorage.setItem('prosperity.installed', '1'); } catch { /* sem storage */ } notify(); });

export const onChange = f => (subs.add(f), () => subs.delete(f));

export function isStandalone() {
  try { return matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches || navigator.standalone === true; }
  catch { return false; }
}
const ua = () => navigator.userAgent || '';
export const isIOS = () => /iPad|iPhone|iPod/.test(ua()) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/**
 * 'installed'   já roda como app instalado
 * 'available'   o navegador ofereceu o prompt nativo (um toque instala)
 * 'ios'         iPhone/iPad: Compartilhar → Adicionar à Tela de Início
 * 'manual'      navegador sem prompt agora: menu ⋮ → Instalar app / Adicionar à tela inicial
 * 'unsupported' contexto sem service worker ou sem HTTPS (ex.: arquivo local)
 */
export function state() {
  if (isStandalone()) return 'installed';
  if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) return 'unsupported';
  if (deferred) return 'available';
  if (isIOS()) return 'ios';
  return 'manual';
}

/** Dispara o prompt nativo. Retorna 'accepted' | 'dismissed' | 'unavailable'. */
export async function promptInstall() {
  if (!deferred) return 'unavailable';
  const p = deferred; deferred = null; notify();      // o evento só pode ser usado uma vez
  try { await p.prompt(); const r = await p.userChoice; return r?.outcome === 'accepted' ? 'accepted' : 'dismissed'; }
  catch { return 'unavailable'; }
}

export const dismissedBanner = () => { try { return localStorage.getItem('prosperity.installBanner') === '0'; } catch { return false; } };
export const dismissBanner = () => { try { localStorage.setItem('prosperity.installBanner', '0'); } catch { /* sem storage */ } };

/** Bloco HTML do cartão de instalação (usado na tela Ajustes). */
export function cardHtml() {
  const s = state();
  if (s === 'installed') return `<section class="glass card"><h2 style="margin:0">App instalado</h2><p class="muted">O Prosperity já está na tela inicial deste aparelho.</p></section>`;
  if (s === 'unsupported') return '';
  const body = s === 'available'
    ? `<p class="muted">Instale para abrir direto da tela inicial, em tela cheia e com o app disponível sem internet.</p><div class="actions"><button class="btn" id="inst-go" type="button">Instalar o app</button></div>`
    : s === 'ios'
      ? `<p class="muted">No iPhone/iPad, use o Safari: toque em <b>Compartilhar</b> (quadrado com seta) e depois em <b>Adicionar à Tela de Início</b>.</p>`
      : `<p class="muted">Abra o menu do navegador (⋮) e toque em <b>Instalar app</b> ou <b>Adicionar à tela inicial</b>. No Chrome para Android, se a opção não aparecer, use o navegador por alguns segundos e tente de novo.</p>`;
  return `<section class="glass card" id="inst-card"><h2 style="margin:0">Instalar o Prosperity</h2>${body}</section>`;
}
