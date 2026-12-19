// Telas. Lê o espelho local (IndexedDB) e se atualiza a cada mudança.
import { esc, fmtMoney, todayISO, monthOf } from './util.js';
import * as db from './db.js';
import * as settings from './settings.js';
import { accountBalance, monthSummary, byCategory, shiftMonth, monthLabel, dayLabel, groupByDate, closingDate, dueDate, nextClosing, lastClosedYm, invoiceEntry, billStatus, debtOutstanding, debtPaid, upcoming, budgetStatus, goalProgress, projection } from './calc.js';
import { entrySheet, accountSheet, categorySheet, ACCOUNT_KINDS, ERR } from './forms.js';
import { toast, countUp, buzz } from './ui.js';
import { health, LEVEL_LABEL, mergeParams } from './health.js';
import { confetti } from './confetti.js';
import * as lock from './lock.js';
import { pinSheet, importFile, undoImport } from './forms4.js';
import { entriesCsv, monthReportPdf, backupJson, download } from './io.js';
import { accountRender } from './account.js';
import * as install from './install.js';
import { budgetSheet, goalSheet, goalDepositSheet, healthParamsSheet } from './forms3.js';
import { cardSheet, invoiceSheet, billSheet, payBillSheet, debtSheet, debtPaySheet } from './forms2.js';

const ICON = {
  list: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h10"/></svg>',
  pulse: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h4l3-7 4 14 3-7h4"/></svg>',
  wallet: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 7l12-3v3M17 14h.01"/></svg>',
  tag: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1"/></svg>',
  chev: '<svg viewBox="0 0 24 24" aria-hidden="true" class="chev"><path d="M9 6l6 6-6 6"/></svg>',
};
const hide = () => settings.get().hide;
const money = (c, cls = '') => `<span class="money ${cls}">${esc(fmtMoney(c, { hide: hide() }))}</span>`;
const signed = e => e.kind === 'income' ? money(e.amount_cents, 'pos') : e.kind === 'expense' ? money(e.amount_cents, 'neg') : money(e.amount_cents);
const sign = e => e.kind === 'income' ? '+ ' : e.kind === 'expense' ? '− ' : '';
let month = monthOf(todayISO()), fixMonth = monthOf(todayISO()), budMonth = monthOf(todayISO());
const fmtD = iso => iso.split('-').reverse().join('/');
const load4 = async () => { const [cards, bills, debts] = await Promise.all([db.list('cards'), db.list('recurring_bills'), db.list('debts')]); return { cards, bills, debts }; };
let shownScore = 0, histFilter = 'all';
const loadHealth = async (d, x) => { const [budgets, params] = await Promise.all([db.list('budgets'), db.kvGet('health.params')]); return health({ entries: d.entries, accounts: d.accounts, debts: x.debts, budgets }, todayISO(), mergeParams(params)); };
const showErrIn = (el, m) => { const p = el.querySelector('.err'); if (p) p.textContent = m; };
const pctTxt = n => `${Math.floor(n + 1e-9)}%`;
const LVL = { ok: '', warn: ' <span class="tag warnt">Atenção</span>', over: ' <span class="tag late">Estourado</span>' };

async function load() {
  const [accounts, categories, entries] = await Promise.all([db.list('accounts'), db.list('categories'), db.list('entries')]);
  return { accounts, categories, entries, accById: new Map(accounts.map(a => [a.id, a])), catById: new Map(categories.map(c => [c.id, c])) };
}
function entryRow(e, d) {
  const cat = e.kind === 'transfer' ? null : d.catById.get(e.category_id);
  const from = d.accById.get(e.account_id)?.name || 'Conta removida', to = d.accById.get(e.to_account_id)?.name;
  const label = e.kind === 'transfer' ? `${from} → ${to || '?'}` : (cat?.name || 'Sem categoria');
  const dot = cat?.color ? `<i class="dot" style="background:${esc(cat.color)}"></i>` : '<i class="dot none"></i>';
  return `<button type="button" class="row item" data-entry="${esc(e.id)}">${dot}<div class="l"><b>${esc(label)}</b><small>${esc(e.note || (e.kind === 'transfer' ? 'Transferência' : from))}</small></div><span class="amt-r">${sign(e)}${signed(e)}</span></button>`;
}
const wireEntries = (el, d) => el.querySelectorAll('[data-entry]').forEach(b => b.addEventListener('click', () => entrySheet(d.entries.find(e => e.id === b.dataset.entry))));

function bindInstall(el) {
  el.querySelector('#inst-go')?.addEventListener('click', async () => {
    const r = await install.promptInstall();
    if (r === 'accepted') toast('Instalando o app…'); else if (r === 'dismissed') toast('Instalação cancelada.'); else toast('O navegador não ofereceu a instalação agora. Use o menu ⋮ → Instalar app.');
  });
  el.querySelector('#inst-x')?.addEventListener('click', () => { install.dismissBanner(); el.querySelector('#inst-banner')?.remove(); });
}
export const routes = {
  inicio: { title: 'Início', render: async el => {
    const d = await load(), ym = monthOf(todayISO()), x = await load4();
    const soon = upcoming({ bills: x.bills, cards: x.cards, entries: d.entries }, todayISO(), 15).slice(0, 5);
    const active = d.accounts.filter(a => !a.archived);
    const total = active.reduce((s, a) => s + accountBalance(a, d.entries), 0);
    const sum = monthSummary(d.entries, ym);
    const buds = await db.list('budgets'), h = await loadHealth(d, x);
    const alerts = buds.map(b => ({ b, st: budgetStatus(b, d.entries, ym), cat: d.catById.get(b.category_id) })).filter(a => a.st.level !== 'ok').sort((a, b) => b.st.pct - a.st.pct).slice(0, 3);
    const proj = (d.accounts.length || d.entries.length) ? projection({ entries: d.entries, bills: x.bills, cards: x.cards, debts: x.debts }, todayISO()) : null;
    const top = byCategory(d.entries, ym, 'expense').slice(0, 3);
    const recent = [...d.entries].sort((a, b) => b.occurred_on.localeCompare(a.occurred_on) || (b.created_at || '').localeCompare(a.created_at || '')).slice(0, 5);
    const instBanner = install.state() === 'available' && !install.dismissedBanner()
      ? `<section class="glass card" id="inst-banner"><div class="between"><div><b>Instalar o Prosperity</b><p class="muted">Abra da tela inicial, em tela cheia.</p></div><div class="actions"><button class="btn sm" id="inst-go" type="button">Instalar</button><button class="btn ghost sm" id="inst-x" type="button" aria-label="Dispensar">Agora não</button></div></div></section>` : '';
    el.innerHTML = `
      ${instBanner}<section class="glass card"><h2>Saldo total</h2><p class="big">${money(total)}</p>
        <p class="muted">${active.length ? `${active.length} conta(s) ativa(s)` : 'Nenhuma conta ainda.'}</p></section>
      <div class="grid2">
        <section class="glass card"><h2>Receitas do mês</h2><p class="big sm">${money(sum.income, 'pos')}</p></section>
        <section class="glass card"><h2>Despesas do mês</h2><p class="big sm">${money(sum.expense, 'neg')}</p></section>
      </div>
      <section class="glass card"><h2>Resultado de ${esc(monthLabel(ym))}</h2><p class="big sm">${money(sum.balance, sum.balance < 0 ? 'neg' : 'pos')}</p></section>
      ${soon.length ? `<section class="glass card list"><h2 style="padding-top:12px">Próximos vencimentos</h2>${soon.map(u => `<div class="row"><div class="l"><b>${esc(u.name)}</b><small>${u.overdue ? '<span class="late">Vencida</span> · ' : ''}${esc(fmtD(u.date))}</small></div>${money(u.amount, u.overdue ? 'neg' : '')}</div>`).join('')}</section>` : ''}
      ${proj ? `<a class="glass card block" href="#/projecao"><div class="between"><div><h2 style="margin:0">Projeção de ${esc(monthLabel(ym))}</h2><p class="big sm">${money(proj.expenseProjected, 'neg')}</p><p class="muted">despesa prevista até o fim do mês${proj.lowConfidence ? ' · pouca base (início do mês)' : ''}</p></div>${ICON.chev}</div></a>` : ''}
      ${alerts.length ? `<section class="glass card list"><h2 style="padding-top:12px">Limites em atenção</h2>${alerts.map(a => `<a class="row item" href="#/limites"><i class="dot" style="background:${esc(a.cat?.color || 'transparent')}"></i><div class="l"><b>${esc(a.cat?.name || 'Categoria removida')}${LVL[a.st.level]}</b><small>${pctTxt(a.st.pct)} de ${esc(fmtMoney(a.st.limit, { hide: hide() }))}</small></div>${ICON.chev}</a>`).join('')}</section>` : ''}
      ${top.length ? `<section class="glass card list"><h2 style="padding-top:12px">Maiores despesas do mês</h2>${top.map(t => { const c = d.catById.get(t.category_id); return `<div class="row"><i class="dot" style="background:${esc(c?.color || 'transparent')}"></i><div class="l"><b>${esc(c?.name || 'Sem categoria')}</b></div>${money(t.total)}</div>`; }).join('')}</section>` : ''}
      ${!active.length ? `<section class="glass card empty">${ICON.wallet}<p><b>Comece pelas contas</b></p><p class="muted">Crie sua primeira conta para registrar lançamentos.</p><p style="margin-top:12px"><a class="btn" href="#/contas">Criar conta</a></p></section>` : ''}
      ${recent.length ? `<section class="glass card list"><h2 style="padding-top:12px">Últimos lançamentos</h2>${recent.map(e => entryRow(e, d)).join('')}</section>` : ''}
      <a class="glass card block" href="#/saude"><div class="between"><div><h2 style="margin:0">Nota da família</h2><p class="big">${h.score == null ? '—' : `<span class="score ${h.level}">${h.score}</span><small class="muted"> / 100 · ${LEVEL_LABEL[h.level]}</small>`}</p>${h.score == null ? '<p class="muted">Faltam dados para calcular.</p>' : h.covered < 1 ? `<p class="muted">Parcial: ${Math.round(h.covered * 100)}% dos pesos avaliados</p>` : ''}</div>${ICON.chev}</div></a>`;
    wireEntries(el, d);
    bindInstall(el);
  } },

  lancamentos: { title: 'Lançamentos', render: async el => {
    const d = await load();
    const rows = d.entries.filter(e => e.occurred_on?.startsWith(month));
    const sum = monthSummary(d.entries, month), groups = groupByDate(rows);
    el.innerHTML = `
      <div class="month glass"><button type="button" class="icon-btn flat" data-m="-1" aria-label="Mês anterior"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button>
        <b aria-live="polite">${esc(monthLabel(month))}</b>
        <button type="button" class="icon-btn flat" data-m="1" aria-label="Próximo mês"><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></button></div>
      <div class="grid3"><section class="glass card mini"><h2>Receitas</h2>${money(sum.income, 'pos')}</section>
        <section class="glass card mini"><h2>Despesas</h2>${money(sum.expense, 'neg')}</section>
        <section class="glass card mini"><h2>Saldo</h2>${money(sum.balance, sum.balance < 0 ? 'neg' : 'pos')}</section></div>
      ${groups.length ? groups.map(g => `<h3 class="day">${esc(dayLabel(g.date))}</h3><section class="glass card list">${g.items.map(e => entryRow(e, d)).join('')}</section>`).join('')
        : `<section class="glass card empty">${ICON.list}<p><b>Nenhum lançamento em ${esc(monthLabel(month))}</b></p><p class="muted">Use o botão + para registrar.</p></section>`}`;
    el.querySelectorAll('[data-m]').forEach(b => b.addEventListener('click', () => { month = shiftMonth(month, +b.dataset.m); window.prosperity.navigate({ static: true }); }));
    wireEntries(el, d);
  } },

  saude: { title: 'Saúde financeira', render: async el => {
    const [d, x] = await Promise.all([load(), load4()]), h = await loadHealth(d, x), c = h.comp, P = h.params;
    const miss = k => `<p class="muted"><span class="late">Sem dados:</span> ${esc(c[k].missing || '')}</p>`;
    const pts = k => c[k].points == null ? '' : `<span class="badge">${Math.round(c[k].points)}/100 · peso ${c[k].weight}</span>`;
    const card = (k, title, val, sub) => `<section class="glass card"><div class="between"><h2 style="margin:0">${title}</h2>${pts(k)}</div>${c[k].value == null ? miss(k) : `<p class="big sm">${val}</p><div class="bar ${c[k].ratio < .4 ? 'over' : c[k].ratio < .8 ? 'warn' : ''}" role="img" aria-label="${Math.round(c[k].ratio * 100)}% do ideal"><i style="width:${Math.round(c[k].ratio * 100)}%"></i></div><p class="muted">${sub}</p>`}</section>`;
    const pc = n => `${n.toFixed(1).replace('.', ',')}%`, mo = n => `${n.toFixed(1).replace('.', ',')} meses`;
    const rows = h.base.rows || [];
    el.innerHTML = `
      <section class="glass card hero"><h2>Nota da família</h2>
        ${h.score == null ? `<p class="big">—</p><p class="muted">Registre receitas e despesas para calcular a nota.</p>` : `<p class="big score ${h.level}"><span id="score-n">0</span><small class="muted"> / 100</small></p><p><b>${LEVEL_LABEL[h.level]}</b></p>
        ${h.covered < 1 ? `<p class="muted">Nota parcial: só ${Math.round(h.covered * 100)}% dos pesos puderam ser avaliados (veja "Sem dados" abaixo).</p>` : ''}`}
        ${h.base.provisional && h.base.hasData ? '<p class="muted"><span class="late">Base provisória:</span> ainda não há mês fechado; usando o mês corrente parcial.</p>' : ''}</section>
      ${card('savings', 'Taxa de poupança', c.savings.value == null ? '' : pc(c.savings.value), c.savings.value == null ? '' : `meta ${pc(P.savings_target_pct)} · (receita − despesa) ÷ receita, média da base`)}
      ${card('reserve', 'Reserva de emergência', c.reserve.value == null ? '' : mo(c.reserve.value), c.reserve.value == null ? '' : `meta ${P.reserve_target_months} meses · reserva ${money(c.reserve.balance)} ÷ despesa mensal média`)}
      ${card('debt', 'Comprometimento com dívidas', c.debt.value == null ? '' : pc(c.debt.value), c.debt.value == null ? '' : `parcelas ${money(c.debt.installments)}/mês · saudável até ${pc(P.debt_ok_pct)}, crítico a partir de ${pc(P.debt_bad_pct)}`)}
      ${card('limits', 'Limites do mês', c.limits.value == null ? '' : `${c.limits.total - c.limits.over - c.limits.warn} de ${c.limits.total} dentro`, c.limits.value == null ? '' : `${c.limits.warn} em atenção · ${c.limits.over} estourado(s)`)}
      <section class="glass card list"><h2 style="padding-top:12px">Base de cálculo</h2>
        ${rows.length ? rows.map(r => `<div class="row"><div class="l"><b>${esc(monthLabel(r.ym))}</b><small>receita ${esc(fmtMoney(r.income, { hide: hide() }))} · despesa ${esc(fmtMoney(r.expense, { hide: hide() }))}</small></div></div>`).join('') : ''}
        <div class="row"><div class="l"><b>Média ${h.base.provisional ? '(mês corrente)' : `(${rows.length} mês(es) fechado(s))`}</b><small>receita ${money(h.base.income)} · despesa ${money(h.base.expense)}</small></div></div></section>
      <p><button class="btn ghost" id="h-cfg" type="button">Ajustar pesos e metas</button></p>
      <p class="muted">Dívidas = parcelas mensais cadastradas (fatura de cartão não é dívida). Despesa inclui faturas e pagamentos de dívida.</p>`;
    el.querySelector('#h-cfg').addEventListener('click', () => healthParamsSheet());
    if (h.score != null) {
      countUp(el.querySelector('#score-n'), h.score, shownScore); shownScore = h.score;
      const last = await db.kvGet('health.last');
      if (h.score >= 80 && !(last >= 80)) { confetti(); buzz([30, 60, 30]); }
      if (last !== h.score) await db.kvSet('health.last', h.score);
    }
  } },

  cartoes: { title: 'Cartões', back: 'mais', render: async el => {
    const [x, entries] = [await load4(), await db.list('entries')], today = todayISO();
    const block = c => {
      const inv = invoiceEntry(entries, c.id, lastClosedYm(c, today)), ym = lastClosedYm(c, today);
      return `<section class="glass card"><div class="between"><div><h2 style="margin:0">${esc(c.name)}</h2><p class="muted">Fecha dia ${c.closing_day} · vence dia ${c.due_day}</p></div><button class="btn ghost sm" data-ecard="${esc(c.id)}" type="button">Editar</button></div>
        <p class="muted">Próximo fechamento: <b>${esc(fmtD(nextClosing(c, today)))}</b></p>
        <p class="muted">Última fatura (${esc(ym.split('-').reverse().join('/'))}): ${inv ? `${money(inv.amount_cents)} · vence ${esc(fmtD(dueDate(c, ym)))}` : '<b>não lançada</b>'}</p>
        <p style="margin-top:12px"><button class="btn" data-inv="${esc(c.id)}" type="button">${inv ? 'Editar fatura' : 'Lançar fatura'}</button></p></section>`;
    };
    el.innerHTML = (x.cards.length ? x.cards.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')).map(block).join('') : `<section class="glass card empty">${ICON.wallet}<p><b>Nenhum cartão</b></p><p class="muted">Cadastre o cartão e lance só o valor da fatura fechada.</p></section>`) + '<p><button class="btn" id="add-card" type="button">Novo cartão</button></p>';
    el.querySelector('#add-card').addEventListener('click', () => cardSheet());
    el.querySelectorAll('[data-ecard]').forEach(b => b.addEventListener('click', () => cardSheet(x.cards.find(c => c.id === b.dataset.ecard))));
    el.querySelectorAll('[data-inv]').forEach(b => b.addEventListener('click', () => invoiceSheet(x.cards.find(c => c.id === b.dataset.inv))));
  } },

  fixas: { title: 'Contas fixas', back: 'mais', render: async el => {
    const x = await load4(), entries = await db.list('entries'), today = todayISO();
    const act = x.bills.filter(b => b.active).sort((a, b) => a.due_day - b.due_day), off = x.bills.filter(b => !b.active);
    const st = act.map(b => ({ b, s: billStatus(b, fixMonth, entries, today) }));
    const total = act.reduce((s, b) => s + b.amount_cents, 0), paid = st.filter(r => r.s.status === 'paid').reduce((s, r) => s + r.s.paid.amount_cents, 0);
    const pend = st.filter(r => r.s.status !== 'paid').reduce((s, r) => s + r.b.amount_cents, 0);
    const label = { paid: '<span class="tag ok">Paga</span>', overdue: '<span class="tag late">Vencida</span>', pending: '<span class="tag">A vencer</span>' };
    el.innerHTML = `
      <div class="month glass"><button type="button" class="icon-btn flat" data-m="-1" aria-label="Mês anterior"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button><b aria-live="polite">${esc(monthLabel(fixMonth))}</b><button type="button" class="icon-btn flat" data-m="1" aria-label="Próximo mês"><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></button></div>
      <div class="grid3"><section class="glass card mini"><h2>Previsto</h2>${money(total)}</section><section class="glass card mini"><h2>Pago</h2>${money(paid, 'pos')}</section><section class="glass card mini"><h2>A pagar</h2>${money(pend, pend ? 'neg' : '')}</section></div>
      ${st.length ? `<section class="glass card list">${st.map(({ b, s }) => `<div class="row item2"><button type="button" class="row item grow" data-bill="${esc(b.id)}"><div class="l"><b>${esc(b.name)}</b><small>Vence ${esc(fmtD(s.due))} ${label[s.status]}</small></div>${money(s.paid ? s.paid.amount_cents : b.amount_cents)}</button><button type="button" class="btn ghost sm" data-ebill="${esc(b.id)}" aria-label="Editar ${esc(b.name)}">Editar</button></div>`).join('')}</section>`
        : `<section class="glass card empty">${ICON.list}<p><b>Nenhuma conta fixa</b></p><p class="muted">Ex.: aluguel, internet, escola. Só despesas nesta versão.</p></section>`}
      ${off.length ? `<h3 class="day">Inativas</h3><section class="glass card list">${off.map(b => `<button type="button" class="row item" data-ebill="${esc(b.id)}"><div class="l"><b>${esc(b.name)}</b></div>${money(b.amount_cents)}</button>`).join('')}</section>` : ''}
      <p><button class="btn" id="add-bill" type="button">Nova conta fixa</button></p>`;
    el.querySelectorAll('[data-m]').forEach(b => b.addEventListener('click', () => { fixMonth = shiftMonth(fixMonth, +b.dataset.m); window.prosperity.navigate({ static: true }); }));
    el.querySelector('#add-bill').addEventListener('click', () => billSheet());
    el.querySelectorAll('[data-ebill]').forEach(b => b.addEventListener('click', () => billSheet(x.bills.find(r => r.id === b.dataset.ebill))));
    el.querySelectorAll('[data-bill]').forEach(b => b.addEventListener('click', () => {
      const r = st.find(q => q.b.id === b.dataset.bill);
      r.s.paid ? entrySheet(r.s.paid) : payBillSheet(r.b, fixMonth);
    }));
  } },

  dividas: { title: 'Dívidas', back: 'mais', render: async el => {
    const x = await load4(), entries = await db.list('entries');
    const act = x.debts.filter(d => d.active), off = x.debts.filter(d => !d.active);
    const tot = act.reduce((s, d) => s + debtOutstanding(d, entries), 0), mon = act.reduce((s, d) => s + (d.monthly_payment_cents || 0), 0);
    const block = d => {
      const out = debtOutstanding(d, entries), base = d.outstanding_cents || 1, pct = Math.min(100, Math.round(debtPaid(d, entries) / base * 100));
      return `<section class="glass card"><div class="between"><div><h2 style="margin:0">${esc(d.name)}</h2><p class="big sm">${money(out)}</p></div><button class="btn ghost sm" data-edebt="${esc(d.id)}" type="button">Editar</button></div>
        <div class="bar" role="img" aria-label="${pct}% pago"><i style="width:${pct}%"></i></div>
        <p class="muted">${pct}% pago · parcela ${money(d.monthly_payment_cents || 0)}${d.due_day ? ` · vence dia ${d.due_day}` : ''}</p>
        ${d.active && out > 0 ? `<p style="margin-top:12px"><button class="btn" data-pay="${esc(d.id)}" type="button">Registrar pagamento</button></p>` : `<p class="muted"><b>${out <= 0 ? 'Quitada' : 'Inativa'}</b></p>`}</section>`;
    };
    el.innerHTML = `<div class="grid2"><section class="glass card"><h2>Total devido</h2><p class="big sm">${money(tot, tot ? 'neg' : '')}</p></section><section class="glass card"><h2>Parcelas/mês</h2><p class="big sm">${money(mon)}</p></section></div>
      ${act.length ? act.map(block).join('') : `<section class="glass card empty">${ICON.wallet}<p><b>Nenhuma dívida ativa</b></p><p class="muted">Cadastre financiamentos e empréstimos com o saldo devedor atual.</p></section>`}
      ${off.length ? `<h3 class="day">Inativas</h3>${off.map(block).join('')}` : ''}
      <p><button class="btn" id="add-debt" type="button">Nova dívida</button></p>`;
    el.querySelector('#add-debt').addEventListener('click', () => debtSheet());
    el.querySelectorAll('[data-edebt]').forEach(b => b.addEventListener('click', () => debtSheet(x.debts.find(d => d.id === b.dataset.edebt))));
    el.querySelectorAll('[data-pay]').forEach(b => b.addEventListener('click', () => debtPaySheet(x.debts.find(d => d.id === b.dataset.pay))));
  } },

  limites: { title: 'Limites', back: 'mais', render: async el => {
    const [d, buds] = await Promise.all([load(), db.list('budgets')]);
    const rows = buds.map(b => ({ b, st: budgetStatus(b, d.entries, budMonth), cat: d.catById.get(b.category_id) })).sort((a, b) => b.st.pct - a.st.pct);
    const totL = rows.reduce((s, r) => s + r.st.limit, 0), totS = rows.reduce((s, r) => s + r.st.spent, 0);
    const limited = new Set(buds.map(b => b.category_id));
    const free = byCategory(d.entries, budMonth, 'expense').filter(t => !limited.has(t.category_id)).reduce((s, t) => s + t.total, 0);
    const block = r => `<button type="button" class="glass card block" data-bud="${esc(r.b.id)}"><div class="between"><b>${esc(r.cat?.name || 'Categoria removida')}${LVL[r.st.level]}</b><span>${pctTxt(r.st.pct)}</span></div>
      <div class="bar ${r.st.level}" role="img" aria-label="${pctTxt(r.st.pct)} do limite"><i style="width:${Math.min(100, r.st.pct)}%"></i></div>
      <p class="muted">${money(r.st.spent)} de ${money(r.st.limit)} · ${r.st.remaining >= 0 ? `restam ${money(r.st.remaining)}` : `<span class="late">excedeu ${money(-r.st.remaining)}</span>`}</p></button>`;
    el.innerHTML = `<div class="month glass"><button type="button" class="icon-btn flat" data-m="-1" aria-label="Mês anterior"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button><b aria-live="polite">${esc(monthLabel(budMonth))}</b><button type="button" class="icon-btn flat" data-m="1" aria-label="Próximo mês"><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></button></div>
      ${rows.length ? `<section class="glass card"><h2>Total dos limites</h2><p class="big sm">${money(totS)} <small class="muted">de ${money(totL)}</small></p>${free ? `<p class="muted">Sem limite definido: ${money(free)}</p>` : ''}</section>${rows.map(block).join('')}`
        : `<section class="glass card empty">${ICON.tag}<p><b>Nenhum limite</b></p><p class="muted">Defina quanto a família aceita gastar por mês em cada categoria.</p></section>`}
      <p><button class="btn" id="add-bud" type="button">Novo limite</button></p>`;
    el.querySelectorAll('[data-m]').forEach(b => b.addEventListener('click', () => { budMonth = shiftMonth(budMonth, +b.dataset.m); window.prosperity.navigate({ static: true }); }));
    el.querySelector('#add-bud').addEventListener('click', () => budgetSheet());
    el.querySelectorAll('[data-bud]').forEach(b => b.addEventListener('click', () => budgetSheet(buds.find(x => x.id === b.dataset.bud))));
  } },

  metas: { title: 'Metas', back: 'mais', render: async el => {
    const goals = await db.list('goals'), today = todayISO();
    const rows = goals.map(g => ({ g, p: goalProgress(g, today) })).sort((a, b) => (a.p.done - b.p.done) || (a.g.due_on || '9').localeCompare(b.g.due_on || '9'));
    const block = ({ g, p }) => `<section class="glass card"><div class="between"><div><h2 style="margin:0">${esc(g.name)}${p.done ? ' <span class="tag ok">Alcançada</span>' : p.late ? ' <span class="tag late">Prazo vencido</span>' : ''}</h2><p class="big sm">${money(p.saved)} <small class="muted">de ${money(p.target)}</small></p></div><button class="btn ghost sm" data-egoal="${esc(g.id)}" type="button">Editar</button></div>
      <div class="bar" role="img" aria-label="${p.pct}% da meta"><i style="width:${p.pct}%"></i></div>
      <p class="muted">${p.pct}%${g.due_on ? ` · prazo ${esc(fmtD(g.due_on))}` : ''}${p.perMonth ? ` · guardar ${money(p.perMonth)}/mês` : ''}${!p.done ? ` · faltam ${money(p.remaining)}` : ''}</p>
      <p style="margin-top:12px"><button class="btn" data-dep="${esc(g.id)}" type="button">Aportar / retirar</button></p></section>`;
    el.innerHTML = `${rows.length ? rows.map(block).join('') : `<section class="glass card empty">${ICON.pulse}<p><b>Nenhuma meta</b></p><p class="muted">Ex.: reserva de emergência, viagem, entrada do carro.</p></section>`}
      <p><button class="btn" id="add-goal" type="button">Nova meta</button></p>`;
    el.querySelector('#add-goal').addEventListener('click', () => goalSheet());
    el.querySelectorAll('[data-egoal]').forEach(b => b.addEventListener('click', () => goalSheet(goals.find(g => g.id === b.dataset.egoal))));
    el.querySelectorAll('[data-dep]').forEach(b => b.addEventListener('click', () => goalDepositSheet(goals.find(g => g.id === b.dataset.dep))));
  } },

  projecao: { title: 'Projeção do mês', back: 'mais', render: async el => {
    const [d, x] = await Promise.all([load(), load4()]);
    const p = projection({ entries: d.entries, bills: x.bills, cards: x.cards, debts: x.debts }, todayISO());
    const total = d.accounts.filter(a => !a.archived).reduce((s, a) => s + accountBalance(a, d.entries), 0);
    const line = (l, c, s = '') => `<div class="row"><div class="l"><b>${l}</b>${s ? `<small>${s}</small>` : ''}</div>${money(c)}</div>`;
    el.innerHTML = `<section class="glass card"><h2>${esc(monthLabel(p.ym))} · dia ${p.elapsed} de ${p.days}</h2><p class="big">${money(p.expenseProjected, 'neg')}</p><p class="muted">despesa total prevista no mês</p>
        ${p.lowConfidence ? '<p class="muted"><span class="late">Pouca base:</span> nos primeiros 7 dias o ritmo diário ainda oscila muito.</p>' : ''}</section>
      <section class="glass card list"><h2 style="padding-top:12px">Composição</h2>
        ${line('Já gasto no mês', p.expenseSoFar)}
        ${line('Gastos variáveis restantes', p.variableRemaining, `ritmo de ${esc(fmtMoney(Math.round(p.dailyRate), { hide: hide() }))}/dia × ${p.days - p.elapsed} dia(s)`)}
        ${line('Contas fixas pendentes', p.billsPending)}
        ${line('Parcelas de dívida pendentes', p.debtsPending)}
        ${line('Faturas ainda não lançadas', p.cardsPending, p.cardsUnknown ? `${p.cardsUnknown} cartão(ões) sem fatura anterior: não estimado` : 'estimadas pela última fatura de cada cartão')}
      </section>
      <section class="glass card list"><h2 style="padding-top:12px">Resultado</h2>
        ${line('Receitas já recebidas', p.incomeSoFar, 'o app não prevê receitas futuras')}
        ${line('Resultado previsto do mês', p.resultProjected)}
        ${line('Saldo total hoje', total)}
        ${line('Saldo total previsto no fim do mês', total - p.remainingOutflow, 'saldo atual − saídas restantes previstas (sem receitas futuras)')}
      </section>
      <p class="muted">Estimativa, não garantia: variável = despesas sem vínculo com cartão, conta fixa ou dívida, projetadas pelo ritmo médio diário do mês.</p>`;
  } },

  seguranca: { title: 'Segurança', back: 'mais', render: async el => {
    const on = lock.isEnabled(), bio = lock.hasBiometric(), supported = on && await lock.bioSupported(), g = lock.graceSeconds();
    const seg = (key, o, cur) => `<div class="seg" role="group" data-key="${key}">${o.map(([v, t]) => `<button type="button" data-v="${v}" aria-pressed="${String(cur === v)}">${t}</button>`).join('')}</div>`;
    el.innerHTML = `
      <section class="glass card list">
        <div class="row"><div class="l"><b>PIN de acesso</b><small>${on ? 'Ativo: o app pede o PIN ao abrir e ao voltar do segundo plano' : 'Desativado'}</small></div><span class="badge">${on ? 'ativo' : 'inativo'}</span></div>
        <div class="row" style="flex-wrap:wrap;gap:8px">${on ? '<button class="btn ghost" id="pin-chg" type="button">Alterar PIN</button><button class="btn ghost" id="pin-off" type="button">Desativar</button><button class="btn" id="lock-now" type="button">Bloquear agora</button>' : '<button class="btn" id="pin-on" type="button">Ativar PIN</button>'}</div>
        ${on ? `<div class="row"><div class="l"><b>Bloquear após</b><small>Tempo em segundo plano até pedir o PIN</small></div>${seg('grace', [[0, 'Já'], [60, '1 min'], [300, '5 min'], [900, '15 min']], g)}</div>
        <div class="row"><div class="l"><b>Digital ou rosto</b><small>${supported ? 'Desbloqueio pelo sensor do aparelho (PIN continua como alternativa)' : 'Indisponível neste aparelho/navegador'}</small></div>${supported ? `<label class="switch"><input type="checkbox" id="bio-sw" ${bio ? 'checked' : ''} aria-label="Digital ou rosto"><i></i></label>` : ''}</div>` : ''}
      </section>
      <p class="muted"><b>Alcance da proteção:</b> o bloqueio impede o uso por quem pegar o celular aberto ou em segundo plano. Ele <b>não criptografa</b> os dados guardados no navegador. Mantenha também o bloqueio de tela do Android. Sem conta na nuvem, não há recuperação de PIN.</p>`;
    const re = () => window.prosperity.navigate({ static: true });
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

  historico: { title: 'Histórico', back: 'mais', render: async el => {
    const [rows, entries] = await Promise.all([db.auditList(400), db.list('entries')]);
    const live = new Set(entries.map(e => e.id)), CAD = new Set(['accounts', 'categories', 'cards', 'recurring_bills', 'debts', 'budgets', 'goals']);
    const list = rows.filter(r => histFilter === 'all' || (histFilter === 'entries' ? r.table === 'entries' : CAD.has(r.table)));
    const ACT = { create: 'Criado', update: 'Editado', delete: 'Excluído', restore: 'Restaurado', import: 'Importação', restore_backup: 'Backup', undo_import: 'Importação desfeita' };
    const TBL = { entries: 'lançamento', accounts: 'conta', categories: 'categoria', cards: 'cartão', recurring_bills: 'conta fixa', debts: 'dívida', budgets: 'limite', goals: 'meta' };
    const FLD = { amount_cents: 'Valor', occurred_on: 'Data', note: 'Observação', name: 'Nome', kind: 'Tipo', account_id: 'Conta', to_account_id: 'Conta destino', category_id: 'Categoria', limit_cents: 'Limite', target_cents: 'Meta', saved_cents: 'Guardado', outstanding_cents: 'Saldo devedor', monthly_payment_cents: 'Parcela', original_cents: 'Valor original', opening_balance_cents: 'Saldo inicial', closing_day: 'Fechamento', due_day: 'Vencimento', due_on: 'Prazo', active: 'Ativa', archived: 'Arquivada', is_emergency_reserve: 'Reserva', color: 'Cor', warn_pct: 'Aviso %', alert_pct: 'Estouro %', default_account_id: 'Conta padrão' };
    const val = (k, x) => x == null || x === '' ? '—' : /_cents$/.test(k) ? fmtMoney(x, { hide: hide() }) : /_on$/.test(k) ? fmtD(x) : /_id$/.test(k) ? '(outra)' : typeof x === 'boolean' ? (x ? 'sim' : 'não') : String(x).slice(0, 40);
    const when = iso => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
    const dayOf = iso => todayISO(new Date(iso));
    let lastDay = '';
    const item = r => {
      const d = dayOf(r.at), head = d !== lastDay ? (lastDay = d, `<h3 class="day">${esc(dayLabel(d))}</h3>`) : '';
      const bulk = r.ids?.length, canUndo = r.action === 'import' && r.ids?.some(id => live.has(id));
      const sub = bulk ? esc(r.label) : `${esc(r.label || '—')}${r.amount != null ? ` · ${esc(fmtMoney(r.amount, { hide: hide() }))}` : ''}`;
      const ch = r.changes ? Object.entries(r.changes).slice(0, 4).map(([k, [o, n]]) => `${esc(FLD[k] || k)}: ${esc(val(k, o))} → ${esc(val(k, n))}`).join('<br>') : '';
      return `${head}<section class="glass card"><div class="between"><b>${esc(ACT[r.action] || r.action)}${bulk ? '' : ` · ${esc(TBL[r.table] || r.table)}`}</b><small class="muted">${esc(when(r.at))}</small></div><p class="muted">${sub}</p>${ch ? `<p class="muted">${ch}</p>` : ''}${canUndo ? `<button class="btn ghost sm" data-undo="${esc(r.n)}" type="button">Desfazer importação</button>` : ''}</section>`;
    };
    el.innerHTML = `<div class="seg full" role="group" id="h-f">${[['all', 'Tudo'], ['entries', 'Lançamentos'], ['cad', 'Cadastros']].map(([v, t]) => `<button type="button" data-v="${v}" aria-pressed="${String(histFilter === v)}">${t}</button>`).join('')}</div>
      ${list.length ? list.map(item).join('') : `<section class="glass card empty">${ICON.list}<p><b>Nenhuma alteração registrada</b></p><p class="muted">Criações, edições e exclusões feitas neste aparelho aparecem aqui (últimas 2.000).</p></section>`}`;
    el.querySelector('#h-f').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; histFilter = b.dataset.v; window.prosperity.navigate({ static: true }); });
    el.querySelectorAll('[data-undo]').forEach(b => b.addEventListener('click', () => undoImport(rows.find(r => r.n === Number(b.dataset.undo)).ids)));
  } },

  dados: { title: 'Dados', back: 'mais', render: async el => {
    const last = await db.kvGet('backup.last'), ym = monthOf(todayISO());
    el.innerHTML = `
      <section class="glass card"><h2>Exportar lançamentos (CSV)</h2>
        <label class="field">Período<select id="x-per"><option value="cur">Mês atual</option><option value="prev">Mês anterior</option><option value="all">Tudo</option><option value="custom">Personalizado</option></select></label>
        <div class="grid2" id="x-cust" hidden><label class="field">De<input type="date" id="x-from"></label><label class="field">Até<input type="date" id="x-to"></label></div>
        <p class="muted">Abre no Excel/Planilhas (separador ";", valores com vírgula).</p>${ERR}
        <p><button class="btn" id="x-csv" type="button">Baixar CSV</button></p></section>
      <section class="glass card"><h2>Relatório mensal (PDF)</h2>
        <label class="field">Mês<input type="month" id="x-month" value="${esc(ym)}"></label>
        <p><button class="btn" id="x-pdf" type="button">Baixar PDF</button></p></section>
      <section class="glass card"><h2>Backup completo (JSON)</h2>
        <p class="muted">Contém todos os dados deste aparelho. Guarde em local seguro: não é criptografado.<br>Último backup: <b>${last ? esc(new Date(last).toLocaleString('pt-BR')) : 'nunca'}</b></p>
        <p><button class="btn" id="x-json" type="button">Baixar backup</button></p></section>
      <section class="glass card"><h2>Importar</h2>
        <p class="muted">Extrato <b>OFX</b> do banco, <b>CSV</b> ou backup <b>JSON</b>. Você vê uma prévia antes de gravar, e itens já importados são ignorados.</p>
        <input type="file" id="x-file" accept=".ofx,.qfx,.csv,.txt,.json,text/csv,application/json" hidden>
        <p><button class="btn" id="x-imp" type="button">Escolher arquivo</button></p></section>`;
    const $ = q => el.querySelector(q), stamp = todayISO();
    $('#x-per').addEventListener('change', () => { $('#x-cust').hidden = $('#x-per').value !== 'custom'; });
    $('#x-csv').addEventListener('click', async () => {
      const per = $('#x-per').value; let from = '', to = '';
      if (per === 'cur') { from = ym + '-01'; to = ym + '-31'; } else if (per === 'prev') { const p = shiftMonth(ym, -1); from = p + '-01'; to = p + '-31'; }
      else if (per === 'custom') { from = $('#x-from').value; to = $('#x-to').value; if (!from || !to || from > to) return showErrIn(el, 'Informe um período válido (De ≤ Até).'); }
      const [entries, accounts, categories, cards] = await Promise.all([db.list('entries'), db.list('accounts'), db.list('categories'), db.list('cards')]);
      const r = entriesCsv(entries, { accounts, categories, cards }, { from, to });
      if (!r.count) return showErrIn(el, 'Nenhum lançamento no período.');
      download(`prosperity-lancamentos-${per === 'all' ? 'tudo' : (from || stamp).slice(0, 7)}.csv`, r.text, 'text/csv;charset=utf-8'); toast(`${r.count} lançamento(s) exportado(s)`);
    });
    $('#x-pdf').addEventListener('click', async () => {
      const m = $('#x-month').value; if (!/^\d{4}-\d{2}$/.test(m)) return toast('Escolha o mês.');
      const [entries, accounts, categories, budgets] = await Promise.all([db.list('entries'), db.list('accounts'), db.list('categories'), db.list('budgets')]);
      download(`prosperity-relatorio-${m}.pdf`, monthReportPdf(m, { entries, accounts, categories, budgets }), 'application/pdf'); toast('Relatório gerado');
    });
    $('#x-json').addEventListener('click', async () => {
      const tables = {}; for (const t of db.TABLES) tables[t] = await db.list(t, { includeDeleted: true });
      download(`prosperity-backup-${stamp}.json`, backupJson(tables), 'application/json'); await db.kvSet('backup.last', new Date().toISOString()); toast('Backup gerado'); window.prosperity.navigate({ static: true });
    });
    $('#x-imp').addEventListener('click', () => { $('#x-file').value = ''; $('#x-file').click(); });
    $('#x-file').addEventListener('change', () => importFile($('#x-file').files[0]));
  } },

  contas: { title: 'Contas', back: 'mais', render: async el => {
    const d = await load();
    const total = d.accounts.filter(a => !a.archived).reduce((s, a) => s + accountBalance(a, d.entries), 0);
    const line = a => `<button type="button" class="row item" data-acc="${esc(a.id)}"><div class="l"><b>${esc(a.name)}${a.is_emergency_reserve ? ' <span class="badge">reserva</span>' : ''}${a.archived ? ' <span class="badge">arquivada</span>' : ''}</b><small>${esc(ACCOUNT_KINDS[a.kind] || '')}</small></div>${money(accountBalance(a, d.entries), accountBalance(a, d.entries) < 0 ? 'neg' : '')}${ICON.chev}</button>`;
    const act = d.accounts.filter(a => !a.archived).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')), arc = d.accounts.filter(a => a.archived);
    el.innerHTML = `<section class="glass card"><h2>Total nas contas ativas</h2><p class="big sm">${money(total)}</p></section>
      ${act.length ? `<section class="glass card list">${act.map(line).join('')}</section>` : `<section class="glass card empty">${ICON.wallet}<p><b>Nenhuma conta</b></p><p class="muted">Ex.: Carteira, Conta corrente, Poupança.</p></section>`}
      ${arc.length ? `<h3 class="day">Arquivadas</h3><section class="glass card list">${arc.map(line).join('')}</section>` : ''}
      <p><button class="btn" id="add-acc" type="button">Nova conta</button></p>`;
    el.querySelector('#add-acc').addEventListener('click', () => accountSheet());
    el.querySelectorAll('[data-acc]').forEach(b => b.addEventListener('click', () => accountSheet(d.accounts.find(a => a.id === b.dataset.acc))));
  } },

  categorias: { title: 'Categorias', back: 'mais', render: async el => {
    const d = await load();
    const sect = (kind, label) => {
      const list = d.categories.filter(c => c.kind === kind).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
      return `<h3 class="day">${label}</h3>${list.length ? `<section class="glass card list">${list.map(c => `<button type="button" class="row item" data-cat="${esc(c.id)}"><i class="dot" style="background:${esc(c.color || 'transparent')}"></i><div class="l"><b>${esc(c.name)}</b></div>${ICON.chev}</button>`).join('')}</section>`
        : `<section class="glass card"><p class="muted">Nenhuma categoria de ${label.toLowerCase()}.</p></section>`}<p><button class="btn ghost" data-new="${kind}" type="button">Nova categoria de ${label.toLowerCase()}</button></p>`;
    };
    el.innerHTML = `<p class="muted">As categorias começam vazias: crie as da sua família (ou crie na hora, ao lançar).</p>${sect('expense', 'Despesas')}${sect('income', 'Receitas')}`;
    el.querySelectorAll('[data-new]').forEach(b => b.addEventListener('click', () => categorySheet(null, b.dataset.new)));
    el.querySelectorAll('[data-cat]').forEach(b => b.addEventListener('click', () => categorySheet(d.categories.find(c => c.id === b.dataset.cat))));
  } },

  conta: { title: 'Conta e família', back: 'mais', render: accountRender },
  mais: { title: 'Mais', render: async el => {
    const s = settings.get();
    const [pending, session] = await Promise.all([db.outboxCount(), db.getContext()]);
    const seg = (key, o) => `<div class="seg" role="group" data-key="${key}">${o.map(([v, t]) => `<button type="button" data-v="${v}" aria-pressed="${String(s[key] === v)}">${t}</button>`).join('')}</div>`;
    const sw = (key, label, small) => `<div class="row"><div class="l"><b>${label}</b><small>${small}</small></div><label class="switch"><input type="checkbox" data-sw="${key}" ${s[key] ? 'checked' : ''} aria-label="${label}"><i></i></label></div>`;
    el.innerHTML = `
      ${install.cardHtml()}
      <section class="glass card list">
        <a class="row item" href="#/conta"><i class="dot none"></i><div class="l"><b>Conta e família</b><small>Entrar, convidar membros, sincronização</small></div>${ICON.chev}</a>
        <a class="row item" href="#/contas"><i class="dot none"></i><div class="l"><b>Contas</b><small>Saldos, reserva de emergência, arquivar</small></div>${ICON.chev}</a>
        <a class="row item" href="#/categorias"><i class="dot none"></i><div class="l"><b>Categorias</b><small>De despesa e de receita</small></div>${ICON.chev}</a>
        <a class="row item" href="#/limites"><i class="dot none"></i><div class="l"><b>Limites por categoria</b><small>Quanto gastar por mês em cada categoria</small></div>${ICON.chev}</a>
        <a class="row item" href="#/metas"><i class="dot none"></i><div class="l"><b>Metas</b><small>Quanto guardar e até quando</small></div>${ICON.chev}</a>
        <a class="row item" href="#/projecao"><i class="dot none"></i><div class="l"><b>Projeção do mês</b><small>Despesa e saldo previstos até o fim do mês</small></div>${ICON.chev}</a>
        <a class="row item" href="#/seguranca"><i class="dot none"></i><div class="l"><b>Segurança</b><small>PIN, digital ou rosto, bloqueio automático</small></div>${ICON.chev}</a>
        <a class="row item" href="#/historico"><i class="dot none"></i><div class="l"><b>Histórico de alterações</b><small>Quem mudou o quê e quando</small></div>${ICON.chev}</a>
        <a class="row item" href="#/dados"><i class="dot none"></i><div class="l"><b>Dados: exportar e importar</b><small>CSV, PDF, backup JSON, OFX</small></div>${ICON.chev}</a>
        <a class="row item" href="#/cartoes"><i class="dot none"></i><div class="l"><b>Cartões de crédito</b><small>Fatura fechada, fechamento e vencimento</small></div>${ICON.chev}</a>
        <a class="row item" href="#/fixas"><i class="dot none"></i><div class="l"><b>Contas fixas</b><small>Aluguel, internet, escola…</small></div>${ICON.chev}</a>
        <a class="row item" href="#/dividas"><i class="dot none"></i><div class="l"><b>Dívidas e financiamentos</b><small>Saldo devedor e pagamentos</small></div>${ICON.chev}</a>
      </section>
      <section class="glass card list">
        <div class="row"><div class="l"><b>Tema</b></div>${seg('theme', [['auto', 'Auto'], ['light', 'Claro'], ['dark', 'Escuro']])}</div>
        <div class="row"><div class="l"><b>Modo leve</b><small>Sem transparência nem desfoque. Auto: aparelhos fracos.${settings.liteActive() ? ' Ativo agora.' : ''}</small></div>${seg('lite', [['auto', 'Auto'], ['on', 'Ligado'], ['off', 'Desligado']])}</div>
        ${sw('hide', 'Ocultar valores', 'Esconde os valores em todas as telas')}
        ${sw('vibrate', 'Vibração ao salvar', 'Somente em aparelhos Android')}
      </section>
      <section class="glass card list">
        <div class="row"><div class="l"><b>Fundo (tema claro)</b><small>Imagem só neste aparelho</small></div><div><button class="btn ghost" data-bg="light" type="button">Escolher</button> <button class="btn ghost" data-bgclear="light" type="button">Padrão</button></div></div>
        <div class="row"><div class="l"><b>Fundo (tema escuro)</b><small>Imagem só neste aparelho</small></div><div><button class="btn ghost" data-bg="dark" type="button">Escolher</button> <button class="btn ghost" data-bgclear="dark" type="button">Padrão</button></div></div>
        <input type="file" accept="image/*" id="bgfile" hidden>
        <p class="muted" style="padding-bottom:8px">A legibilidade do texto é garantida por um painel quase opaco sobre qualquer imagem.</p>
      </section>
      <section class="glass card list">
        <div class="row"><div class="l"><b>Modo</b><small>${session.family_id === 'local' ? 'Somente neste aparelho (nuvem em etapa futura)' : 'Sincronizado com a família'}</small></div><span class="badge">${session.family_id === 'local' ? 'local' : 'nuvem'}</span></div>
        <div class="row"><div class="l"><b>Alterações aguardando envio</b></div><b id="pending">${pending}</b></div>
        <div class="row"><div class="l"><b>Versão</b><small>Etapa 7 — segurança e dados</small></div><span class="badge">E7</span></div>
      </section>`;
    el.querySelectorAll('.seg').forEach(g => g.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      settings.set({ [g.dataset.key]: b.dataset.v });
      g.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    }));
    el.querySelectorAll('[data-sw]').forEach(i => i.addEventListener('change', () => settings.set({ [i.dataset.sw]: i.checked })));
    bindInstall(el);
    const file = el.querySelector('#bgfile'); let target = 'light';
    el.querySelectorAll('[data-bg]').forEach(b => b.addEventListener('click', () => { target = b.dataset.bg; file.value = ''; file.click(); }));
    el.querySelectorAll('[data-bgclear]').forEach(b => b.addEventListener('click', async () => { await settings.clearBackground(b.dataset.bgclear); toast('Fundo padrão restaurado'); }));
    file.addEventListener('change', async () => {
      const f = file.files[0]; if (!f) return;
      try { const n = await settings.setBackgroundFromFile(f, target); toast(`Fundo salvo (${Math.round(n / 1024)} KB)`); }
      catch { toast('Não foi possível usar essa imagem'); }
    });
  } },
};
