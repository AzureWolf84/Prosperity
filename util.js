// Utilitários puros (testáveis em Node e no navegador). Dinheiro SEMPRE em centavos inteiros (BRL).

export function uuid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** "1.234,56" | "1234,5" | "1234.56" | "1.234" | "R$ 12" -> centavos (inteiro) ou null se inválido.
 *  Regra: com vírgula, a vírgula é decimal e pontos são milhar; sem vírgula, "1.234" é milhar e "12.5"/"12.50" é decimal. */
export function parseMoney(input) {
  if (typeof input === 'number') return Number.isFinite(input) ? Math.round(input * 100) : null;
  let s = String(input ?? '').replace(/[R$\s\u00a0]/g, '');
  const neg = s.startsWith('-'); if (neg) s = s.slice(1);
  let intPart, frac = '';
  if (/^\d{1,3}(\.\d{3})*(,\d{1,2})?$/.test(s) || /^\d+(,\d{1,2})?$/.test(s)) {
    [intPart, frac = ''] = s.split(','); intPart = intPart.replace(/\./g, '');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) intPart = s.replace(/\./g, '');
  else if (/^\d+\.\d{1,2}$/.test(s)) [intPart, frac] = s.split('.');
  else return null;
  const cents = Number(intPart) * 100 + Number((frac + '00').slice(0, 2));
  if (!Number.isSafeInteger(cents)) return null;
  return neg ? -cents : cents;
}

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export function fmtMoney(cents, { hide = false } = {}) {
  if (hide) return 'R$ ••••';
  return BRL.format((cents || 0) / 100).replace(/\u00a0/g, ' ');
}

/** Data de hoje em America/Sao_Paulo (YYYY-MM-DD), independente do fuso do aparelho. */
export function todayISO(now = new Date()) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const g = t => p.find(x => x.type === t).value;
  return `${g('year')}-${g('month')}-${g('day')}`;
}
export const monthOf = iso => iso.slice(0, 7);

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export const isAndroid = () => /Android/i.test(globalThis.navigator?.userAgent || '');
export function vibrate(ms = 15) {
  try { if (isAndroid() && navigator.vibrate) navigator.vibrate(ms); } catch { /* sem suporte */ }
}
