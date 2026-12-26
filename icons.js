// Ícones SVG do redesign (traço 2px, grade 24). Sem fontes nem arquivos externos.
const P = {
  house: '<path d="M3 11.5 12 4l9 7.5M5.5 10v10h13V10M10 20v-5h4v5"/>',
  people: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.6 2.7-6 6-6s6 2.4 6 6M16 5.2a3 3 0 0 1 0 5.6M18 14.4c2 .8 3 2.8 3 5.6"/>',
  bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  bulb: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.8 10.6c.6.5.8 1.400.8 2.4h6c0-1 .2-1.900.8-2.400A6 6 0 0 0 12 3z"/>',
  drop: '<path d="M12 3s6 6.400 6 11a6 6 0 0 1-12 0c0-4.600 6-11 6-11z"/>',
  card: '<rect x="3" y="5" width="18" height="14" rx="2.500"/><path d="M3 10h18M7 15h4"/>',
  wifi: '<path d="M2.500 9a14 14 0 0 1 19 0M6 12.700a9 9 0 0 1 12 0M9.300 16.200a4.400 4.400 0 0 1 5.400 0M12 19.500h.01"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
  car: '<path d="M4 16v-4l2-5h12l2 5v4zM4 12h16M6.500 16v2.500M17.500 16v2.500M7.500 14h.01M16.500 14h.01"/>',
  school: '<path d="M2 9l10-5 10 5-10 5zM6 11.500V16c3 2.500 9 2.500 12 0v-4.500M22 9v6"/>',
  heart: '<path d="M12 20S4 15 4 9.200A4.200 4.200 0 0 1 12 7a4.200 4.200 0 0 1 8 2.200C20 15 12 20 12 20z"/>',
  bank: '<path d="M3 9l9-5 9 5zM5 10v7M10 10v7M14 10v7M19 10v7M3 20h18"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"/>',
  tag: '<path d="M3 12V4h8l10 10-7 7zM7.500 8h.01"/>',
  calendar: '<rect x="4" y="5" width="16" height="15" rx="2.500"/><path d="M4 10h16M8 3v4M16 3v4M8 14h3"/>',
  calplus: '<path d="M11 20H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v4M4 10h15M8 3v4M15 3v4M18 15v6M15 18h6"/>',
  repeat: '<path d="M20 12a8 8 0 1 1-2.500-5.800M19 3v4h-4"/>',
  checkc: '<circle cx="12" cy="12" r="9"/><path d="M8 12.500l2.800 2.800L16 9.800"/>',
  check: '<path d="M5 12.500l4.500 4.500L19 7.500"/>',
  warn: '<path d="M12 4 2.500 20h19zM12 10v4M12 17h.01"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.500 2h-15zM10 20.500h4"/>',
  eye: '<path d="M2 12s3.500-7 10-7 10 7 10 7-3.500 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeoff: '<path d="M3 3l18 18M10.600 5.100A10 10 0 0 1 12 5c6.500 0 10 7 10 7a17 17 0 0 1-3.200 4M6.500 6.600C3.700 8.400 2 12 2 12s3.500 7 10 7c1.700 0 3.200-.4 4.500-1M9.900 9.900a3 3 0 0 0 4.200 4.200"/>',
  chev: '<path d="M9 6l6 6-6 6"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
};
export const icon = (n, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${P[n] || P.receipt}</svg>`;

const BY_CAT = { 'Moradia': ['house', '#ff9f43'], 'Água, luz e gás': ['bolt', '#3ee78f'], 'Internet e telefone': ['wifi', '#35c6f4'], 'Cartão': ['card', '#a77bff'], 'Escola': ['school', '#ffc65c'], 'Saúde': ['heart', '#ff6b7d'], 'Transporte': ['car', '#ff8a5c'], 'Empréstimo': ['bank', '#c9b08a'], 'Impostos': ['receipt', '#8fa8d8'], 'Outros': ['tag', '#9fb0c0'] };
/** Ícone e cor de uma conta: o nome tem prioridade (luz, água, internet…), depois a categoria. */
export function billIcon(b) {
  const n = (b.name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/\b(luz|energia)\b/.test(n)) return ['bolt', '#3ee78f'];
  if (/\b(agua|gas)\b/.test(n)) return ['drop', '#35c6f4'];
  if (/internet|wi-?fi|fibra/.test(n)) return ['wifi', '#35c6f4'];
  if (/aluguel|condominio/.test(n)) return ['house', '#ff9f43'];
  if (/cartao|fatura/.test(n)) return ['card', '#a77bff'];
  if (/\b(carro|ipva|seguro auto)\b/.test(n)) return ['car', '#ff8a5c'];
  return BY_CAT[b.category] || ['receipt', '#8fa8d8'];
}
export const tile = b => { const [n, c] = billIcon(b); return `<span class="tile" style="--c:${c}">${icon(n)}</span>`; };
export const groupIcon = (g, i) => icon(i === 0 ? 'house' : 'people', 'gi');
