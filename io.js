// Entrada/saída de dados (puro, sem DOM exceto download): CSV, OFX, PDF, backup JSON.
import { parseMoney, fmtMoney } from './util.js';
import { validDate, monthSummary, byCategory, monthLabel, accountBalance, inMonth } from './calc.js';
import { TABLES } from './db.js';

// ───────── CSV ─────────
/** Protege contra injeção de fórmula em planilhas: texto iniciado por = + - @ (ou TAB/CR) ganha apóstrofo. */
const safe = s => { s = String(s ?? ''); return /^[=+\-@\t\r]/.test(s) ? "'" + s : s; };
const cell = (s, sep) => { s = String(s ?? ''); return new RegExp(`["\\n\\r${sep}]`).test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const dec = c => (c / 100).toFixed(2).replace('.', ',');
const KIND_PT = { expense: 'Despesa', income: 'Receita', transfer: 'Transferência' };

/** CSV de lançamentos (UTF-8 com BOM, separador ";", decimal com vírgula: abre direto no Excel/Sheets em pt-BR). */
export function entriesCsv(entries, { accounts, categories, cards }, { from, to } = {}) {
  const A = new Map(accounts.map(a => [a.id, a.name])), C = new Map(categories.map(c => [c.id, c.name])), K = new Map(cards.map(c => [c.id, c.name]));
  const rows = entries.filter(e => !e.deleted_at && (!from || e.occurred_on >= from) && (!to || e.occurred_on <= to))
    .sort((a, b) => a.occurred_on.localeCompare(b.occurred_on) || (a.created_at || '').localeCompare(b.created_at || ''));
  const head = ['Data', 'Tipo', 'Valor', 'Conta', 'Conta destino', 'Categoria', 'Cartão', 'Observação', 'Origem', 'ID'];
  const lines = [head, ...rows.map(e => [e.occurred_on.split('-').reverse().join('/'), KIND_PT[e.kind], dec(e.amount_cents), safe(A.get(e.account_id) || ''), safe(A.get(e.to_account_id) || ''), safe(C.get(e.category_id) || ''), safe(K.get(e.card_id) || ''), safe(e.note || ''), e.source || 'manual', e.id])];
  return { text: '\uFEFF' + lines.map(r => r.map(c => cell(c, ';')).join(';')).join('\r\n') + '\r\n', count: rows.length };
}

/** Parser CSV (RFC 4180): aspas, aspas duplicadas, quebras dentro de campo. Detecta ; , ou TAB. */
export function parseCsv(text) {
  text = text.replace(/^\uFEFF/, '');
  const first = text.split(/\r?\n/, 1)[0] || '';
  const sep = [';', '\t', ','].map(s => [s, first.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
    else if (ch === '"') q = true;
    else if (ch === sep) { row.push(f); f = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(f); f = ''; if (row.some(c => c.trim() !== '')) rows.push(row); row = []; }
    else f += ch;
  }
  row.push(f); if (row.some(c => c.trim() !== '')) rows.push(row);
  return { rows, sep };
}

/** Data em dd/mm/aaaa, dd-mm-aaaa, dd.mm.aaaa, dd/mm/aa, aaaa-mm-dd ou aaaammdd => ISO ou null. */
export function parseDate(s) {
  s = String(s ?? '').trim(); let m, y, mo, d;
  if ((m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(s))) [y, mo, d] = [m[1], m[2], m[3]];
  else if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/.exec(s))) { [d, mo, y] = [m[1], m[2], m[3]]; if (y.length === 2) y = '20' + y; }
  else if ((m = /^(\d{4})(\d{2})(\d{2})/.exec(s))) [y, mo, d] = [m[1], m[2], m[3]];
  else return null;
  const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return validDate(iso) ? iso : null;
}

const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
/** Sugere colunas pelo cabeçalho. */
export function guessColumns(header) {
  const find = re => header.findIndex(h => re.test(norm(h)));
  return { date: find(/^(data|date|dt)/), amount: find(/^(valor|amount|montante|value|quantia)/), desc: find(/(descri|historico|memo|lancamento|estabelecimento|observ|detalhe|name|nome|title)/), type: find(/^(tipo|type|natureza|d\/c|dc)$/) };
}
const hashStr = s => { let h1 = 0xdeadbeef, h2 = 0x41c6ce57; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); } h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909); h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909); return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36); };

/**
 * Converte linhas do CSV em candidatos. mode: 'sign' (negativo = despesa) | 'expense' | 'income' | 'type' (coluna Tipo).
 * external_id = csv:<hash(data|valor|descrição)>:<n> — n numera repetições idênticas no MESMO arquivo, então reimportar não duplica.
 */
export function csvCandidates(rows, cols, mode) {
  const out = [], bad = [], seen = new Map();
  rows.slice(1).forEach((r, i) => {
    const line = i + 2, date = parseDate(r[cols.date]), raw = String(r[cols.amount] ?? '').trim();
    let cents = parseMoney(raw.replace(/^\((.*)\)$/, '-$1')), desc = cols.desc >= 0 ? String(r[cols.desc] ?? '').trim() : '';
    if (!date) return bad.push({ line, why: 'data inválida' });
    if (cents == null || cents === 0) return bad.push({ line, why: 'valor inválido ou zero' });
    let kind;
    if (mode === 'sign') kind = cents < 0 ? 'expense' : 'income';
    else if (mode === 'expense') kind = 'expense';
    else if (mode === 'income') kind = 'income';
    else { const t = norm(r[cols.type] ?? ''); kind = /^(d|deb|debito|despesa|saida|expense)/.test(t) ? 'expense' : /^(c|cred|credito|receita|entrada|income)/.test(t) ? 'income' : null; if (!kind) return bad.push({ line, why: 'tipo não reconhecido' }); }
    cents = Math.abs(cents);
    if (cents > 99_999_999_999) return bad.push({ line, why: 'valor alto demais' });
    const base = hashStr(`${date}|${cents}|${kind}|${norm(desc)}`), n = (seen.get(base) || 0) + 1; seen.set(base, n);
    out.push({ kind, amount_cents: cents, occurred_on: date, note: desc.slice(0, 300) || null, external_id: `csv:${base}:${n}` });
  });
  return { items: out, bad };
}

// ───────── OFX ─────────
/** Decodifica o arquivo respeitando CHARSET do cabeçalho OFX (bancos BR costumam usar windows-1252). */
export function decodeOfx(buf) {
  const head = new TextDecoder('latin1').decode(buf.slice(0, 600));
  const cs = (/CHARSET:\s*(\w+)/i.exec(head) || /encoding="([^"]+)"/i.exec(head) || [])[1];
  const label = !cs || /^(none|nonedef)$/i.test(cs) ? (/^\s*<\?xml/i.test(head) ? 'utf-8' : 'windows-1252') : /^1252$/.test(cs) ? 'windows-1252' : cs;
  try { return new TextDecoder(label).decode(buf); } catch { return new TextDecoder('windows-1252').decode(buf); }
}
const unent = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
/** Lê STMTTRN/CCSTMTTRN (OFX 1.x SGML e 2.x XML). Sinal do TRNAMT: negativo = despesa. external_id = ofx:<ACCTID>:<FITID>. */
export function parseOfx(text) {
  const acct = (/<ACCTID>\s*([^<\r\n]+)/i.exec(text) || [])[1]?.trim() || 'conta';
  const tag = (blk, t) => { const m = new RegExp(`<${t}>\\s*([^<\\r\\n]*)`, 'i').exec(blk); return m ? unent(m[1].trim()) : ''; };
  const blocks = text.match(/<STMTTRN>[\s\S]*?(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>|<\/CCSTMTTRNRS>|$)/gi) || [];
  const items = [], bad = [], seenFit = new Map();
  blocks.forEach((b, i) => {
    const line = i + 1, date = parseDate(tag(b, 'DTPOSTED')), amt = tag(b, 'TRNAMT'), fit = tag(b, 'FITID');
    const cents = parseMoney(amt.replace(',', '.'));
    if (!date) return bad.push({ line, why: 'data inválida' });
    if (cents == null || cents === 0) return bad.push({ line, why: 'valor inválido ou zero' });
    const memo = [tag(b, 'NAME'), tag(b, 'MEMO')].filter(Boolean).filter((v, k, a) => a.indexOf(v) === k).join(' · ');
    const base = fit || `h${hashStr(`${date}|${cents}|${memo}`)}`, n = (seenFit.get(base) || 0) + 1; seenFit.set(base, n);
    items.push({ kind: cents < 0 ? 'expense' : 'income', amount_cents: Math.abs(cents), occurred_on: date, note: memo.slice(0, 300) || null, external_id: `ofx:${acct}:${base}${n > 1 ? ':' + n : ''}` });
  });
  return { items, bad, acct };
}

// ───────── Backup JSON ─────────
export function backupJson(tables, meta = {}) {
  return JSON.stringify({ app: 'prosperity', format: 1, exported_at: new Date().toISOString(), ...meta, tables }, null, 1);
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INT_FIELDS = /(_cents|_day|_pct)$/;
/** Valida um backup. Retorna { tables, counts } ou { error }. Rejeita ids inválidos e valores monetários não inteiros. */
export function parseBackup(text) {
  let j; try { j = JSON.parse(text); } catch { return { error: 'Arquivo não é um JSON válido.' }; }
  if (!j || j.app !== 'prosperity' || j.format !== 1 || typeof j.tables !== 'object') return { error: 'Não é um backup do Prosperity.' };
  const tables = {}, counts = {};
  for (const t of TABLES) {
    const arr = j.tables[t] ?? [];
    if (!Array.isArray(arr)) return { error: `Tabela "${t}" inválida.` };
    for (const r of arr) {
      if (!r || typeof r !== 'object' || Array.isArray(r) || typeof r.id !== 'string' || !UUID.test(r.id)) return { error: `Registro sem ID válido em "${t}".` };
      for (const [k, v] of Object.entries(r)) {
        if (k === '__proto__' || k === 'constructor') return { error: 'Campo proibido no backup.' };
        if (INT_FIELDS.test(k) && v != null && !Number.isSafeInteger(v)) return { error: `Valor inválido em "${t}.${k}".` };
      }
    }
    tables[t] = arr; counts[t] = arr.length;
  }
  return { tables, counts, exported_at: j.exported_at };
}

// ───────── PDF (gerador mínimo, sem dependências, funciona offline) ─────────
const WIN = { '–': 0x96, '—': 0x97, '•': 0x95, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '€': 0x80 };
const enc = s => { let o = ''; for (const ch of String(s)) { const c = ch.codePointAt(0); o += WIN[ch] ? String.fromCharCode(WIN[ch]) : c < 256 ? ch : '?'; } return o; };
const esc = s => enc(s).replace(/[\\()]/g, '\\$&').replace(/[\r\n]+/g, ' ');

/** Relatório mensal em PDF (A4, Helvetica + Courier). Retorna Uint8Array. */
export function monthReportPdf(ym, { entries, accounts, categories, budgets = [] }) {
  const W = 595.28, H = 841.89, M = 40, FS = 8.5, LH = 12.5, CW = 0.6 * FS;  // Courier: 600/1000 em
  const pages = []; let ops, y;
  const newPage = () => { ops = []; pages.push(ops); y = H - M; };
  const text = (font, size, x, s) => ops.push(`BT /${font} ${size} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${esc(s)}) Tj ET`);
  const line = () => ops.push(`0.7 G 0.5 w ${M} ${(y + 3).toFixed(2)} m ${W - M} ${(y + 3).toFixed(2)} l S`);
  const need = n => { if (y - n < M + 20) newPage(); };
  const h2 = s => { need(40); y -= 10; text('F2', 11, M, s); y -= 6; line(); y -= LH; };
  const mono = (cols) => { need(LH); let x = M; for (const [s, w, right] of cols) { const t = enc(s).slice(0, w); text('F3', FS, x + (right ? (w - t.length) * CW : 0), t); x += w * CW; } y -= LH; };
  const m = c => fmtMoney(c, {}).replace(/\u00a0/g, ' ');
  const live = entries.filter(e => !e.deleted_at), catN = new Map(categories.map(c => [c.id, c.name])), accN = new Map(accounts.map(a => [a.id, a.name]));
  const sum = monthSummary(live, ym), cats = byCategory(live, ym, 'expense'), inc = byCategory(live, ym, 'income');
  newPage();
  text('F2', 16, M, 'Prosperity'); y -= 18; text('F1', 12, M, `Relatório de ${monthLabel(ym)}`); y -= 12;
  text('F1', 8, M, `Gerado em ${new Date().toLocaleDateString('pt-BR')} · valores em reais (R$)`); y -= 6;
  h2('Resumo');
  mono([['Receitas', 24], [m(sum.income), 16, true]]); mono([['Despesas', 24], [m(sum.expense), 16, true]]); mono([['Resultado', 24], [m(sum.balance), 16, true]]);
  const rate = sum.income > 0 ? ((sum.income - sum.expense) / sum.income * 100).toFixed(1).replace('.', ',') + '%' : '—';
  mono([['Taxa de poupança do mês', 24], [rate, 16, true]]);
  h2('Despesas por categoria');
  if (!cats.length) mono([['Sem despesas no mês.', 40]]);
  const lim = new Map(budgets.filter(b => !b.deleted_at).map(b => [b.category_id, b.limit_cents]));
  mono([['Categoria', 24], ['Total', 16, true], ['%', 7, true], ['Limite', 16, true]]);
  for (const c of cats) mono([[catN.get(c.category_id) || 'Sem categoria', 24], [m(c.total), 16, true], [sum.expense ? (c.total / sum.expense * 100).toFixed(1).replace('.', ',') : '0', 7, true], [lim.has(c.category_id) ? m(lim.get(c.category_id)) : '-', 16, true]]);
  if (inc.length) { h2('Receitas por categoria'); for (const c of inc) mono([[catN.get(c.category_id) || 'Sem categoria', 24], [m(c.total), 16, true]]); }
  h2('Saldo das contas (hoje)');
  for (const a of accounts.filter(a => !a.archived)) mono([[a.name + (a.is_emergency_reserve ? ' (reserva)' : ''), 32], [m(accountBalance(a, live)), 16, true]]);
  h2('Lançamentos do mês');
  mono([['Data', 11], ['Tipo', 14], ['Categoria/Conta', 20], ['Obs.', 20], ['Valor', 14, true]]);
  const rows = live.filter(e => inMonth(e, ym)).sort((a, b) => a.occurred_on.localeCompare(b.occurred_on) || (a.created_at || '').localeCompare(b.created_at || ''));
  if (!rows.length) mono([['Sem lançamentos.', 40]]);
  for (const e of rows) mono([[e.occurred_on.split('-').reverse().join('/'), 11], [KIND_PT[e.kind], 14], [e.kind === 'transfer' ? `${accN.get(e.account_id) || '?'}>${accN.get(e.to_account_id) || '?'}` : (catN.get(e.category_id) || 'Sem categoria'), 20], [e.note || '', 20], [(e.kind === 'expense' ? '-' : '') + m(e.amount_cents), 14, true]]);
  // montagem
  const objs = [];
  const add = s => objs.push(s) && objs.length;
  const cat = add(''), pgs = add(''), f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'),
    f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'), f3 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>');
  const kids = pages.map((p, i) => {
    p.push(`BT /F1 8 Tf ${(W - M - 40).toFixed(2)} 22 Td (Pág. ${i + 1}/${pages.length}) Tj ET`);
    const body = p.join('\n'), c = add(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
    return add(`<< /Type /Page /Parent ${pgs} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R /F3 ${f3} 0 R >> >> /Contents ${c} 0 R >>`);
  });
  objs[cat - 1] = `<< /Type /Catalog /Pages ${pgs} 0 R >>`;
  objs[pgs - 1] = `<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'; const off = [];
  objs.forEach((o, i) => { off.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + off.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objs.length + 1} /Root ${cat} 0 R /Info << /Title (${esc('Prosperity — ' + monthLabel(ym))}) /Producer (Prosperity) >> >>\nstartxref\n${x}\n%%EOF\n`;
  return Uint8Array.from(out, c => c.charCodeAt(0));
}

// ───────── download ─────────
export function download(name, data, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
