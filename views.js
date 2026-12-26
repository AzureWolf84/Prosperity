// Telas: Contas (em aberto), Fluxo (mês a mês) e Ajustes.
import * as db from './db.js';
import * as settings from './settings.js';
import * as install from './install.js';
import * as lock from './lock.js';
import * as B from './bills.js';
import { esc, fmtMoney, todayISO } from './util.js';
import { toast, openSheet } from './ui.js';
import { accountRender } from './account.js';
import { exportAll, importAll, billsWithReceipt } from './receipts.js';
import { detailSheet, quickPay, fmtD, groupSheet, currentGroup } from './forms.js';
import { pinSheet, wipeSheet } from './pin.js';
import { icon, tile, groupIcon } from './icons.js';

const hide = () => settings.get().hide;
const money = c => `<span class="money">${esc(fmtMoney(c, { hide: hide() }))}</span>`;
const CHEV = '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const MES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const monthLabel = ym => `${MES[Number(ym.slice(5)) - 1]} de ${ym.slice(0, 4)}`;
const re = () => window.prosperity.navigate({ static: true });
const segBtns = (o, cur) => o.map(([v, t]) => `<button type="button" data-v="${v}" aria-pressed="${String(String(cur) === String(v))}">${t}</button>`).join('');

let period = '30', month = null;
const PERIODS = [['7', 'Próximos 7d'], ['30', 'Este mês (30d)'], ['90', '90 dias'], ['all', 'Todas']];

let clips = new Set();
const CLIP = '<svg class="clip" viewBox="0 0 24 24" role="img" aria-label="Com comprovante"><path d="M20 11l-8.5 8.5a5 5 0 0 1-7-7L13 4a3.4 3.4 0 0 1 4.8 4.8l-8.4 8.4a1.7 1.7 0 0 1-2.4-2.4L14.5 7"/></svg>';
const tags = b => `${clips.has(b.id) ? CLIP : ''}${b.series_kind === 'installment' ? `<span class="tag">${b.installment_no}/${b.installment_total}</span>` : ''}${b.amount_estimated && !b.paid_on ? '<span class="tag">estimado</span>' : ''}`;
function billRow(b, today, sub) {
  const st = B.statusOf(b, today), color = B.colorOf(b.category);
  return `<div class="row item2 bill ${st}">
    ${b.paid_on ? `<span class="check on">${CHECK}</span>` : `<button type="button" class="check" data-pay="${esc(b.id)}" aria-label="Marcar ${esc(b.name)} como paga">${CHECK}</button>`}
    <button type="button" class="item grow between" data-open="${esc(b.id)}"><span class="l"><b>${esc(b.name)}</b> ${tags(b)}<small>${color ? `<i class="dot sm" style="background:${color}"></i> ` : ''}${sub}</small></span><span class="amt-r">${money(B.valueOf(b))}</span></button></div>`;
}
/** Contas do grupo selecionado + seletor. As vencidas dos OUTROS grupos aparecem como aviso no seletor. */
async function scoped() {
  const today = todayISO(), gs = await db.groups(), cur = currentGroup(gs), all = await db.list('bills'); clips = await billsWithReceipt();
  const late = new Map(); for (const b of all) if (B.statusOf(b, today) === 'late') late.set(b.group_id, (late.get(b.group_id) || 0) + 1);
  const chips = gs.map((g, i) => { const n = g.id === cur.id ? 0 : late.get(g.id) || 0; return `<button type="button" class="chip" data-g="${esc(g.id)}" aria-pressed="${g.id === cur.id}" style="--g:${g.color}"${n ? ` aria-label="${esc(g.name)}, ${n} vencida(s)"` : ''}>${groupIcon(g, i)}<span>${esc(g.name)}</span>${n ? `<b class="alert">${n}</b>` : ''}</button>`; }).join('');
  const bar = `<div class="groupbar" id="groups"><div class="segpill" role="group" aria-label="Grupo de contas">${chips}</div><button type="button" class="round" id="g-new" aria-label="Novo grupo">${icon('plus')}</button></div>`;
  return { today, gs, cur, chips, bar, rows: all.filter(b => b.group_id === cur.id) };
}
const pickGroup = e => { const g = e.target.closest('[data-g]'); if (e.target.closest('#g-new')) { groupSheet(); return true; } if (g) { settings.set({ group: g.dataset.g }); re(); return true; } return false; };
function wireGroups(el) { el.querySelector('#groups').addEventListener('click', pickGroup); }
export async function groupPicker() {
  const { chips } = await scoped();
  const s = openSheet(`<h2>Grupo de contas</h2><div class="picker" id="groups">${chips}<button type="button" class="chip" id="g-new">${icon('plus', 'gi')}<span>Novo grupo</span></button></div>`);
  s.el.querySelector('#groups').addEventListener('click', e => { if (e.target.closest('[data-g]')) s.close(); pickGroup(e); });
}
/** Avisos (todos os grupos): vencidas, de hoje e dos próximos 3 dias. Calculado no aparelho; não é notificação push. */
export const alertsOf = (rows, today) => rows.filter(b => !b.deleted_at && !b.paid_on && b.due_on <= B.addDays(today, 3)).sort((a, b) => a.due_on.localeCompare(b.due_on));
export async function alertsSheet() {
  const today = todayISO(), gs = await db.groups(), rows = alertsOf(await db.list('bills'), today);
  const s = openSheet(`<h2>Avisos</h2><p class="muted">Vencidas e a vencer em até 3 dias, de todos os grupos.</p><div class="list flush">${rows.map(b => `<button type="button" class="row item alert-row ${B.statusOf(b, today)}" data-open="${esc(b.id)}">${tile(b)}<span class="l"><b>${esc(b.name)}</b><small>${esc(B.dueText(b, today))} · ${esc(gs.find(g => g.id === b.group_id)?.name || '')}</small></span>${money(b.amount_cents)}</button>`).join('') || '<p class="muted pad">Nada vencido ou perto de vencer.</p>'}</div><div class="actions"><button class="btn ghost" data-close type="button">Fechar</button></div>`);
  s.el.addEventListener('click', e => { const o = e.target.closest('[data-open]'); if (o) detailSheet(o.dataset.open); });
}
const badge = (b, today) => {
  const st = B.statusOf(b, today);
  return st === 'paid' ? `<span class="st ok">PAGO ${icon('check')}</span>` : st === 'late' ? '<span class="st late">Vencida</span>' : st === 'today' ? '<span class="st warn">Vence hoje</span>'
    : B.diffDays(b.due_on, today) <= 7 ? '<span class="st warn">Aguardando</span>' : '<span class="st soft">Em aberto</span>';
};
function billCard(b, today) {
  const st = B.statusOf(b, today), urgent = st === 'late' || st === 'today' || (st === 'soon' && B.diffDays(b.due_on, today) <= 7);
  const [y, mo, d] = b.due_on.split('-'), short = y === today.slice(0, 4) ? `${d}/${mo}` : `${d}/${mo}/${y}`;
  const sub = st === 'paid' ? `Vencimento ${short}` : st === 'late' ? `${esc(B.dueText(b, today))} · ${short}` : st === 'today' ? `Vence hoje, ${short}` : `Vence em ${short}`;
  return `<article class="glass bcard ${st}">${tile(b)}<button type="button" class="bmain" data-open="${esc(b.id)}"><b>${esc(b.name)}</b> ${tags(b)}<span class="val">${money(B.valueOf(b))}</span><small>${sub}</small></button>
    <div class="bside">${badge(b, today)}${b.paid_on ? '' : `<button type="button" class="paybtn${urgent ? ' hot' : ''}" data-pay="${esc(b.id)}" aria-label="Marcar ${esc(b.name)} como paga">${urgent ? 'PAGAR' : 'Pagar'}</button>`}</div></article>`;
}
const group = (title, rows, today, cls = '') => rows.length ? `<section class="glass card list ${cls}"><div class="between gh"><h2>${title} <span class="n">${rows.length}</span></h2>${money(B.sum(rows))}</div>${rows.map(b => billRow(b, today, `${esc(B.dueText(b, today))} · ${fmtD(b.due_on)}`)).join('')}</section>` : '';
function wire(el) {
  el.addEventListener('click', e => { const p = e.target.closest('[data-pay]'), o = e.target.closest('[data-open]'); if (p) { p.disabled = true; quickPay(p.dataset.pay).finally(() => { p.disabled = false; }); } else if (o) detailSheet(o.dataset.open); });
}
function bindInstall(el) {
  el.querySelector('#inst-go')?.addEventListener('click', async () => {
    const r = await install.promptInstall();
    toast(r === 'accepted' ? 'Instalando o app…' : r === 'dismissed' ? 'Instalação cancelada.' : 'O navegador não ofereceu a instalação agora. Use o menu ⋮ → Instalar app.');
  });
  el.querySelector('#inst-x')?.addEventListener('click', () => { install.dismissBanner(); el.querySelector('#inst-banner')?.remove(); });
}
function download(name, data, type) {
  const url = URL.createObjectURL(new Blob([data], { type })), a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
async function restore(file) {
  const r = B.parseBackup(await file.text()); if (r.error) return toast(r.error);
  if (!r.rows.length) return toast('O backup não tem contas.');
  const s = openSheet(`<h2>Restaurar backup</h2><p><b>${r.rows.length}</b> conta(s)${r.at ? `, de ${esc(new Date(r.at).toLocaleString('pt-BR'))}` : ''}.${r.bad ? ` ${r.bad} inválida(s) serão ignoradas.` : ''}</p>
    <p class="muted">Contas com o mesmo identificador voltam ao estado do backup; as demais permanecem.</p><div class="actions"><button class="btn" id="r-ok" type="button">Restaurar</button><button class="btn ghost" data-close type="button">Cancelar</button></div>`);
  s.el.querySelector('#r-ok').addEventListener('click', async () => {
    s.close(); const { user_id } = await db.getContext(), known = new Set(((await db.kvGet('members')) || []).map(m => m.user_id));
    const def = await db.defaultGroup(), gid = id => !id || id === r.defaultGroup ? def : id;
    try { await db.groups(); await db.putMany('bill_groups', r.groups.map(g => ({ id: gid(g.id), name: g.name.slice(0, 30), color: g.color, deleted_at: g.deleted_at || null })));
      const ok = new Set((await db.list('bill_groups', { includeDeleted: true })).map(g => g.id));
      await db.putMany('bills', r.rows.map(b => ({ ...b, group_id: ok.has(gid(b.group_id)) ? gid(b.group_id) : def, deleted_at: b.deleted_at || null, paid_by: b.paid_on ? (known.has(b.paid_by) ? b.paid_by : user_id) : null }))); const n = await importAll(r.receipts, new Set(r.rows.map(b => b.id))); toast(`${r.rows.length} conta(s) restaurada(s)${n ? ` e ${n} comprovante(s)` : ''}`); }
    catch (e) { console.error(e); toast('Falha ao restaurar. É seguro tentar de novo.'); }
  });
}

const eyeBtn = () => `<button type="button" class="eye" data-eye aria-pressed="${hide()}" aria-label="${hide() ? 'Mostrar valores' : 'Ocultar valores'}">${icon(hide() ? 'eyeoff' : 'eye')}</button>`;
const ring = (pct, label) => `<div class="ring" role="img" aria-label="${pct}% ${label}"><svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="27"/><circle class="v" cx="32" cy="32" r="27" pathLength="100" stroke-dasharray="${pct} 100"${pct ? '' : ' hidden'}/></svg><span><b>${pct}%</b>${label}</span></div>`;
const pctOf = (a, b) => b ? Math.floor(a * 100 / b) : 0;

/** Barras previsto × pago por mês, com a linha do que está em aberto. */
function chart(months, sel) {
  const W = 318, H = 150, max = Math.max(1, ...months.map(m => m.expected)), cw = W / months.length, y = v => H - 4 - v / max * (H - 18);
  const pts = months.map((m, i) => [cw * i + cw / 2, y(m.openSum)]);
  const line = pts.map((p, i) => i ? `C${(pts[i - 1][0] + cw / 2).toFixed(1)} ${pts[i - 1][1].toFixed(1)} ${(p[0] - cw / 2).toFixed(1)} ${p[1].toFixed(1)} ${p[0].toFixed(1)} ${p[1].toFixed(1)}` : `M${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('');
  const bar = (x, v, id) => v ? `<rect x="${x.toFixed(1)}" y="${y(v).toFixed(1)}" width="13" height="${(H - 4 - y(v)).toFixed(1)}" rx="3" fill="url(#${id})"/>` : '';
  const end = pts[pts.length - 1];
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id="gp" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#35d6f0"/><stop offset="1" stop-color="#1a8fc0"/></linearGradient><linearGradient id="ge" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4cf29a"/><stop offset="1" stop-color="#1f9e72"/></linearGradient></defs>
    ${[0, 1, 2, 3].map(i => `<path class="grid" d="M0 ${14 + i * 44}H${W}"/>`).join('')}
    ${months.map((m, i) => (m.ym === sel ? `<rect class="hl" x="${cw * i + 4}" y="0" width="${cw - 8}" height="${H}" rx="8"/>` : '') + bar(cw * i + cw / 2 - 15, m.paidSum, 'gp') + bar(cw * i + cw / 2 + 2, m.expected, 'ge')).join('')}
    <path class="trend" d="${line}"/><circle class="dotend" cx="${end[0]}" cy="${end[1]}" r="4"/></svg>
    <div class="bars">${months.map(m => `<button type="button" data-ym="${m.ym}" aria-pressed="${m.ym === sel}" aria-label="${esc(monthLabel(m.ym))}: previsto ${esc(fmtMoney(m.expected, { hide: hide() }))}, pago ${esc(fmtMoney(m.paidSum, { hide: hide() }))}"><span class="m">${MES[Number(m.ym.slice(5)) - 1].slice(0, 3)}</span></button>`).join('')}</div></div>
    <p class="legend"><i class="dot sm pd"></i> pago <i class="dot sm pv"></i> previsto <i class="ln"></i> em aberto</p>`;
}

export const routes = {
  contas: { title: 'Minhas Contas', render: async el => {
    const { today, rows } = await scoped(), days = period === 'all' ? null : Number(period), g = B.openGroups(rows, today, days);
    const open = [...g.late, ...g.today, ...g.soon], start = B.monthOf(today) + '-01', limit = days == null ? null : B.addDays(today, days);
    const paid = rows.filter(b => !b.deleted_at && b.paid_on && b.due_on >= start && (!limit || b.due_on <= limit)).sort((a, b) => a.due_on.localeCompare(b.due_on));
    const paidSum = B.sum(paid), pct = pctOf(paidSum, paidSum + g.total), next = [...g.today, ...g.soon, ...rows.filter(b => !b.deleted_at && !b.paid_on && b.due_on > (limit || '9999')).sort((a, b) => a.due_on.localeCompare(b.due_on))][0];
    el.innerHTML = `<div class="segpill periods" role="group" id="period" aria-label="Período">${segBtns(PERIODS, period)}</div>
      <section class="glass card summary"><div class="between"><h2>${next ? `Próximo vencimento: ${fmtD(next.due_on)}` : 'Sem próximos vencimentos'}</h2>${eyeBtn()}</div>
        <p class="big" id="total">${money(g.total)}</p><div class="bar grad" role="img" aria-label="${pct}% pago no período"><i style="width:${pct}%"></i></div>
        <p class="muted">${open.length ? `Falta${open.length > 1 ? 'm' : ''} ${open.length} conta${open.length > 1 ? 's' : ''} por pagar` : 'Nada a pagar neste período'} · ${pct}% pago</p>
        ${g.late.length ? `<p class="late"><b>${money(B.sum(g.late))}</b> em ${g.late.length} conta(s) vencida(s)</p>` : ''}</section>
      <div class="cards">${[...open, ...paid].map(b => billCard(b, today)).join('')}</div>
      ${open.length || paid.length ? '' : `<section class="glass card empty"><p><b>${rows.length ? 'Nada neste período' : 'Nenhuma conta neste grupo'}</b></p><p class="muted">${rows.length ? 'Escolha um período maior para ver as próximas.' : 'Toque em + para cadastrar a primeira.'}</p></section>`}
      ${g.beyond ? `<p class="foot">Mais ${g.beyond} conta(s) depois deste período</p>` : ''}`;
    el.querySelector('#period').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { period = b.dataset.v; re(); } });
    wire(el);
  } },

  fluxo: { title: 'Fluxo', render: async el => {
    const { today, bar, rows } = await scoped(); month ||= B.monthOf(today);
    const f = B.monthFlow(rows, month, today), who = new Map(((await db.kvGet('members')) || []).map(m => [m.user_id, m.display_name]));
    const months = Array.from({ length: 6 }, (_, i) => B.addMonths(month, i - 1)).map(ym => ({ ym, ...B.monthFlow(rows, ym, today) }));
    const pct = pctOf(f.paidSum, f.expected), openPct = f.expected ? 100 - pct : 0, name = MES[Number(month.slice(5)) - 1];
    const ahead = f.paid.filter(b => B.monthOf(b.paid_on) !== month), paidSub = b => `Paga em ${fmtD(b.paid_on)}${who.get(b.paid_by) ? ` por ${esc(who.get(b.paid_by))}` : ''} · venc. ${fmtD(b.due_on)}`;
    const critical = [...f.open, ...[...f.paid].sort((a, b) => b.paid_cents - a.paid_cents)].slice(0, 8);
    const banner = install.state() === 'available' && !install.dismissedBanner() ? `<section class="glass card between" id="inst-banner"><div><b>Instale o Prosperity</b><p class="muted">Abre direto da tela inicial.</p></div><div class="nowrap"><button class="btn sm" id="inst-go" type="button">Instalar</button> <button class="btn ghost sm" id="inst-x" type="button" aria-label="Dispensar">Agora não</button></div></section>` : '';
    el.innerHTML = `${bar}${banner}
      <section class="hero"><div class="between"><h2>${icon('calendar')} Previsão de ${esc(name)}${month.slice(0, 4) === today.slice(0, 4) ? '' : ` ${month.slice(0, 4)}`}</h2>${eyeBtn()}</div>
        <p class="big" data-k="previsto">${money(f.expected)}</p><p class="muted">Total previsto</p>
        <div class="split"><div class="side"><span class="lbl ok">${icon('checkc')} Pago:</span><b data-k="pago">${money(f.paidSum)}</b><div class="bar grad"><i style="width:${pct}%"></i></div></div>
          <div class="side"><span class="lbl warn">${icon('warn')} Em aberto:</span><b data-k="aberto">${money(f.openSum)}</b><div class="bar hot"><i style="width:${openPct}%"></i></div></div>${ring(pct, 'pago')}</div>
        ${f.late.length ? `<p class="late">${money(f.lateSum)} já vencido, incluído no em aberto</p>` : ''}</section>
      <section class="glass card"><div class="between head"><h2>Previsão por mês</h2><div class="nav-m"><button type="button" class="icon-btn flat flip" data-m="-1" aria-label="Mês anterior">${icon('chev')}</button><button type="button" class="icon-btn flat" data-m="1" aria-label="Próximo mês">${icon('chev')}</button></div></div>${chart(months, month)}</section>
      <section class="glass card crit"><div class="between head"><h2>Contas críticas do mês</h2><button type="button" class="icon-btn flat" id="see-all" aria-label="Ver todas em Contas">${icon('chev')}</button></div>
        ${critical.length ? `<div class="hscroll">${critical.map(b => { const st = B.statusOf(b, today); return `<button type="button" class="mini-b ${st}" data-open="${esc(b.id)}">${tile(b)}<span><b>${esc(b.name)}</b><span>${money(B.valueOf(b))}</span><small>${st === 'paid' ? 'Pago ✓' : st === 'late' ? 'Vencida' : st === 'today' ? 'Vence hoje' : 'Em aberto'}</small></span></button>`; }).join('')}</div>` : `<p class="muted pad">${rows.length ? 'Nenhuma conta vence neste mês.' : 'Nenhuma conta neste grupo. Toque em + para cadastrar.'}</p>`}</section>
      ${group('Em aberto', f.open, today)}
      ${ahead.length ? `<section class="glass card list"><div class="between gh"><h2>Vencem neste mês, pagas em outro <span class="n">${ahead.length}</span></h2>${money(B.sum(ahead))}</div>${ahead.map(b => billRow(b, today, paidSub(b))).join('')}</section>` : ''}
      <section class="glass card list"><div class="between gh"><h2>Pagamentos feitos no mês <span class="n">${f.payments.length}</span></h2><span data-k="caixa">${money(f.cashOut)}</span></div>
        ${f.payments.length ? f.payments.map(b => billRow(b, today, paidSub(b))).join('') : '<p class="muted pad">Nenhum pagamento neste mês.</p>'}</section>`;
    el.querySelectorAll('[data-m]').forEach(b => b.addEventListener('click', () => { month = B.addMonths(month, Number(b.dataset.m)); re(); }));
    el.querySelectorAll('[data-ym]').forEach(b => b.addEventListener('click', () => { month = b.dataset.ym; re(); }));
    el.querySelector('#see-all').addEventListener('click', () => { location.hash = '#/contas'; });
    wireGroups(el); wire(el); bindInstall(el);
  } },

  ajustes: { title: 'Ajustes', render: async el => {
    const s = settings.get(), gs = await db.groups(), last = await db.kvGet('backup.last'), session = await db.getContext();
    const sw = (key, label, small) => `<div class="row"><div class="l"><b>${label}</b><small>${small}</small></div><label class="switch"><input type="checkbox" data-sw="${key}" ${s[key] ? 'checked' : ''} aria-label="${label}"><i></i></label></div>`;
    const link = (h, t, d) => `<a class="row item" href="#/${h}"><div class="l"><b>${t}</b><small>${d}</small></div>${CHEV}</a>`;
    el.innerHTML = `${install.cardHtml()}
      <section class="glass card list">${link('conta', 'Conta e família', session.family_id === 'local' ? 'Entrar para compartilhar as contas' : 'Membros, convite e sincronização')}
        ${link('seguranca', 'Segurança', lock.isEnabled() ? 'PIN ativo' : 'PIN, digital ou rosto')}</section>
      <section class="glass card list"><div class="between gh"><h2>Grupos de contas</h2><button class="btn ghost sm" id="g-add" type="button">Novo</button></div>${gs.map(g => `<button type="button" class="row item" data-ge="${esc(g.id)}"><div class="l"><i class="dot" style="background:${g.color}"></i> ${esc(g.name)}</div>${CHEV}</button>`).join('')}</section>
      <section class="glass card list">
        <div class="row"><div class="l"><b>Tema</b></div><div class="seg" role="group" data-key="theme">${segBtns([['dark', 'Escuro'], ['light', 'Claro'], ['auto', 'Auto']], s.theme)}</div></div>
        <div class="row"><div class="l"><b>Modo leve</b><small>Sem transparência, para aparelhos lentos</small></div><div class="seg" role="group" data-key="lite">${segBtns([['auto', 'Auto'], ['on', 'Ligado'], ['off', 'Desligado']], s.lite)}</div></div>
        ${sw('hide', 'Ocultar valores', 'Em todas as telas')}${sw('vibrate', 'Vibração', 'Ao salvar e pagar')}
        <div class="row"><div class="l"><b>Imagem de fundo</b><small>Só neste aparelho, no tema em uso</small></div><div class="nowrap"><button class="btn ghost sm" id="bg-set" type="button">Escolher</button> <button class="btn ghost sm" id="bg-clr" type="button">Padrão</button></div></div></section>
      <section class="glass card"><h2>Backup</h2><p class="muted">Arquivo com todas as contas e comprovantes, sem criptografia. Último: <b>${last ? esc(new Date(last).toLocaleString('pt-BR')) : 'nunca'}</b></p>
        <div class="actions"><button class="btn" id="bk" type="button">Baixar</button><button class="btn ghost" id="rs" type="button">Restaurar</button></div></section>
      <p class="foot">Prosperity 3.0.1</p><input type="file" id="f-bg" accept="image/*" hidden><input type="file" id="f-rs" accept=".json,application/json" hidden>`;
    const $ = q => el.querySelector(q);
    el.querySelectorAll('.seg').forEach(g => g.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; settings.set({ [g.dataset.key]: b.dataset.v }); g.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); }));
    el.querySelectorAll('[data-sw]').forEach(i => i.addEventListener('change', () => settings.set({ [i.dataset.sw]: i.checked })));
    $('#g-add').addEventListener('click', () => groupSheet());
    el.querySelectorAll('[data-ge]').forEach(x => x.addEventListener('click', () => groupSheet(gs.find(g => g.id === x.dataset.ge))));
    $('#bg-set').addEventListener('click', () => $('#f-bg').click());
    $('#bg-clr').addEventListener('click', async () => { await settings.clearBackground(settings.effectiveTheme()); toast('Fundo padrão restaurado'); });
    $('#f-bg').addEventListener('change', async e => { const f = e.target.files[0]; if (!f) return; try { await settings.setBackgroundFromFile(f, settings.effectiveTheme()); toast('Fundo salvo'); } catch { toast('Não foi possível usar essa imagem'); } });
    $('#bk').addEventListener('click', async () => {
      const bills = await db.list('bills', { includeDeleted: true }), rc = await exportAll();
      download(`prosperity-backup-${todayISO()}.json`, JSON.stringify({ app: 'prosperity', format: 3, exported_at: new Date().toISOString(), default_group: await db.defaultGroup(), groups: await db.list('bill_groups', { includeDeleted: true }), bills, receipts: rc.list }), 'application/json');
      await db.kvSet('backup.last', new Date().toISOString()); toast(rc.missing ? `Backup gerado, sem ${rc.missing} comprovante(s) que só estão no servidor` : 'Backup gerado'); re();
    });
    $('#rs').addEventListener('click', () => $('#f-rs').click());
    $('#f-rs').addEventListener('change', e => { if (e.target.files[0]) restore(e.target.files[0]); });
    bindInstall(el);
  } },

  conta: { title: 'Conta e família', back: 'ajustes', render: accountRender },

  seguranca: { title: 'Segurança', back: 'ajustes', render: async el => {
    const on = lock.isEnabled(), bio = lock.hasBiometric(), supported = on && await lock.bioSupported(), g = lock.graceSeconds();
    const seg = (key, o, cur) => `<div class="seg" role="group" data-key="${key}">${o.map(([v, t]) => `<button type="button" data-v="${v}" aria-pressed="${String(cur === v)}">${t}</button>`).join('')}</div>`;
    el.innerHTML = `
      <section class="glass card list">
        <div class="row"><div class="l"><b>PIN de acesso</b><small>${on ? 'Ativo: o app pede o PIN ao abrir e ao voltar do segundo plano' : 'Desativado'}</small></div><span class="badge">${on ? 'ativo' : 'inativo'}</span></div>
        <div class="row" style="flex-wrap:wrap;gap:8px">${on ? '<button class="btn ghost" id="pin-chg" type="button">Alterar PIN</button><button class="btn ghost" id="pin-off" type="button">Desativar</button><button class="btn" id="lock-now" type="button">Bloquear agora</button>' : '<button class="btn" id="pin-on" type="button">Ativar PIN</button>'}</div>
        ${on ? `<div class="row"><div class="l"><b>Bloquear após</b><small>Tempo em segundo plano até pedir o PIN</small></div>${seg('grace', [[0, 'Já'], [60, '1 min'], [300, '5 min'], [900, '15 min']], g)}</div>
        <div class="row"><div class="l"><b>Digital ou rosto</b><small>${supported ? 'Desbloqueio pelo sensor do aparelho (PIN continua como alternativa)' : 'Indisponível neste aparelho/navegador'}</small></div>${supported ? `<label class="switch"><input type="checkbox" id="bio-sw" ${bio ? 'checked' : ''} aria-label="Digital ou rosto"><i></i></label>` : ''}</div>` : ''}
      </section>
      <p class="muted"><b>Alcance da proteção:</b> o bloqueio impede o uso por quem pegar o celular aberto ou em segundo plano. Ele <b>não criptografa</b> os dados guardados no navegador. Mantenha também o bloqueio de tela do Android. Não há recuperação de PIN.</p>
      <section class="glass card"><h2>Apagar os dados deste aparelho</h2><p class="muted">Remove as contas e o PIN daqui e sai da conta. Não apaga nada da família no servidor.</p><p><button class="btn danger" id="wipe" type="button">Apagar deste aparelho</button></p></section>`;
    const re = () => window.prosperity.navigate({ static: true });
    el.querySelector('#wipe').addEventListener('click', () => wipeSheet());
    el.querySelector('#pin-on')?.addEventListener('click', () => pinSheet('set', re));
    el.querySelector('#pin-chg')?.addEventListener('click', () => pinSheet('change', re));
    el.querySelector('#pin-off')?.addEventListener('click', () => pinSheet('disable', re));
    el.querySelector('#lock-now')?.addEventListener('click', () => lock.lockNow());
    el.querySelector('[data-key="grace"]')?.addEventListener('click', async e => { const b = e.target.closest('button'); if (!b) return; await lock.setGrace(Number(b.dataset.v)); re(); });
    el.querySelector('#bio-sw')?.addEventListener('change', async e => {
      try { if (e.target.checked) { await lock.enrollBiometric(); toast('Digital/rosto ativado'); } else { await lock.removeBiometric(); toast('Digital/rosto desativado'); } }
      catch (err) { e.target.checked = !e.target.checked; toast(err?.name === 'NotAllowedError' ? 'Cancelado ou não autorizado' : 'Não foi possível usar a biometria'); }
      re();
    });
  } },
};
