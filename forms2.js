// Formulários E4: cartão/fatura, conta fixa, dívida.
import * as db from './db.js';
import * as settings from './settings.js';
import { esc, parseMoney, todayISO } from './util.js';
import { validDate, closingDate, dueDate, lastClosedYm, invoiceEntry, debtOutstanding, debtPaid, clampDay } from './calc.js';
import { openSheet, toast, buzz } from './ui.js';
import { opts, byName, ERR, showErr } from './forms.js';

const cents2str = c => (c / 100).toFixed(2).replace('.', ',');
const day = (v) => { const n = Number(String(v).trim()); return Number.isInteger(n) && n >= 1 && n <= 31 ? n : null; };
const fmtD = iso => iso.split('-').reverse().join('/');

/** Categoria do sistema (ex.: "Cartão", "Dívidas"): cria uma vez e reutiliza (a mais antiga vence em caso de duplicata). */
export async function ensureSystemCategory(name, color) {
  const all = (await db.list('categories')).filter(c => c.is_system && c.name === name).sort((a, b) => a.created_at.localeCompare(b.created_at));
  return all[0] || db.put('categories', { name, kind: 'expense', color, is_system: true });
}
const noAccount = () => openSheet(`<h2>Crie uma conta primeiro</h2><p class="muted">Cartões, contas fixas e pagamentos precisam de uma conta.</p><p style="margin-top:16px"><a class="btn" href="#/contas" data-close>Criar conta</a></p>`);
const activeAccounts = async (keep = []) => (await db.list('accounts')).filter(a => !a.archived || keep.includes(a.id)).sort(byName);
const del = (table, row, msg) => async () => { await db.remove(table, row.id); toast(msg, { label: 'Desfazer', run: () => db.put(table, { id: row.id, deleted_at: null }) }); };

// ───────── Cartão ─────────
export async function cardSheet(card = null) {
  const accounts = await activeAccounts([card?.default_account_id]);
  if (!accounts.length) return noAccount();
  const s = openSheet(`
    <h2>${card ? 'Editar cartão' : 'Novo cartão'}</h2>
    <label class="field">Nome<input id="k-name" maxlength="60" autocomplete="off" placeholder="Ex.: Nubank" value="${esc(card?.name || '')}"></label>
    <div class="grid2"><label class="field">Dia do fechamento<input id="k-close" inputmode="numeric" maxlength="2" value="${card?.closing_day ?? ''}"></label>
    <label class="field">Dia do vencimento<input id="k-due" inputmode="numeric" maxlength="2" value="${card?.due_day ?? ''}"></label></div>
    <label class="field">Conta que paga a fatura<select id="k-acc">${opts(accounts, card?.default_account_id)}</select></label>
    <p class="muted">Controle apenas o valor da fatura fechada: ela entra como uma despesa na categoria "Cartão", na data do fechamento.</p>
    ${ERR}<div class="actions"><button class="btn" id="k-save" type="button">Salvar</button>${card ? '<button class="btn danger" id="k-del" type="button">Excluir</button>' : ''}</div>`);
  const el = s.el, $ = q => el.querySelector(q);
  $('#k-save').addEventListener('click', async () => {
    const name = $('#k-name').value.trim(), cd = day($('#k-close').value), dd = day($('#k-due').value);
    if (!name) return showErr(el, 'Dê um nome ao cartão.', '#k-name');
    if (!cd) return showErr(el, 'Dia de fechamento inválido (1 a 31).', '#k-close');
    if (!dd) return showErr(el, 'Dia de vencimento inválido (1 a 31).', '#k-due');
    if (cd === dd) return showErr(el, 'Fechamento e vencimento no mesmo dia: confira os dias.', '#k-due');
    const all = await db.list('cards');
    if (all.some(c => c.id !== card?.id && c.name.toLowerCase() === name.toLowerCase())) return showErr(el, 'Já existe um cartão com esse nome.', '#k-name');
    await db.put('cards', { ...(card ? { id: card.id } : {}), name, closing_day: cd, due_day: dd, default_account_id: $('#k-acc').value });
    buzz(20); s.close(); toast('Cartão salvo');
  });
  $('#k-del')?.addEventListener('click', async () => { await del('cards', card, 'Cartão excluído (faturas já lançadas permanecem)')(); s.close(); });
  return s;
}

// ───────── Fatura fechada (UM lançamento por cartão e mês) ─────────
export async function invoiceSheet(card, ym = null) {
  const [entries, acc] = await Promise.all([db.list('entries'), db.get('accounts', card.default_account_id)]);
  if (!acc || acc.deleted_at) return showCardAccountProblem();
  ym ||= lastClosedYm(card, todayISO());
  const s = openSheet(`
    <h2>Fatura — ${esc(card.name)}</h2>
    <label class="field">Competência (mês do fechamento)<input id="i-month" type="month" value="${ym}" max="${todayISO().slice(0, 7)}"></label>
    <p class="muted" id="i-info"></p>
    <label class="field">Valor da fatura fechada (R$)<input id="i-amount" class="amt" inputmode="decimal" autocomplete="off" placeholder="0,00"></label>
    ${ERR}<div class="actions"><button class="btn" id="i-save" type="button">Salvar fatura</button><button class="btn danger" id="i-del" type="button" hidden>Excluir</button></div>`);
  const el = s.el, $ = q => el.querySelector(q);
  let existing = null;
  const sync = () => {
    const m = $('#i-month').value; if (!/^\d{4}-\d{2}$/.test(m)) { $('#i-info').textContent = ''; return; }
    existing = invoiceEntry(entries, card.id, m);
    $('#i-info').textContent = `Fecha em ${fmtD(closingDate(card, m))} · vence em ${fmtD(dueDate(card, m))}${existing ? ' · já lançada: editando' : ''}`;
    $('#i-amount').value = existing ? cents2str(existing.amount_cents) : $('#i-amount').value;
    $('#i-del').hidden = !existing;
  };
  $('#i-month').addEventListener('change', sync); sync();
  $('#i-save').addEventListener('click', async () => {
    const m = $('#i-month').value;
    if (!/^\d{4}-\d{2}$/.test(m)) return showErr(el, 'Escolha o mês da fatura.', '#i-month');
    const closing = closingDate(card, m);
    if (closing > todayISO()) return showErr(el, `A fatura de ${m.split('-').reverse().join('/')} só fecha em ${fmtD(closing)}. Lance depois do fechamento.`, '#i-month');
    const cents = parseMoney($('#i-amount').value);
    if (cents == null || cents <= 0) return showErr(el, 'Informe o valor da fatura (ex.: 1.250,90).', '#i-amount');
    const cat = await ensureSystemCategory('Cartão', '#8E5BD9');
    await db.put('entries', { ...(existing ? { id: existing.id } : {}), kind: 'expense', amount_cents: cents, occurred_on: closing, account_id: card.default_account_id, to_account_id: null, category_id: cat.id, card_id: card.id, note: `Fatura ${card.name}`, source: 'card' });
    buzz(20); s.close(); toast(existing ? 'Fatura atualizada' : 'Fatura lançada');
  });
  $('#i-del').addEventListener('click', async () => { if (!existing) return; await db.remove('entries', existing.id); s.close(); toast('Fatura excluída', { label: 'Desfazer', run: () => db.put('entries', { id: existing.id, deleted_at: null }) }); });
  return s;
}
const showCardAccountProblem = () => openSheet('<h2>Conta do cartão indisponível</h2><p class="muted">A conta que paga esta fatura foi excluída. Edite o cartão e escolha outra conta.</p><p style="margin-top:16px"><button class="btn" data-close type="button">Entendi</button></p>');

// ───────── Conta fixa (somente despesa) ─────────
export async function billSheet(bill = null) {
  const [accounts, cats] = await Promise.all([activeAccounts([bill?.account_id]), db.list('categories')]);
  if (!accounts.length) return noAccount();
  const expCats = cats.filter(c => c.kind === 'expense').sort(byName);
  const s = openSheet(`
    <h2>${bill ? 'Editar conta fixa' : 'Nova conta fixa'}</h2>
    <label class="field">Nome<input id="b-name" maxlength="80" autocomplete="off" placeholder="Ex.: Aluguel, Internet" value="${esc(bill?.name || '')}"></label>
    <label class="field">Valor mensal (R$)<input id="b-amount" class="amt" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${bill ? cents2str(bill.amount_cents) : ''}"></label>
    <label class="field">Dia do vencimento<input id="b-day" inputmode="numeric" maxlength="2" value="${bill?.due_day ?? ''}"></label>
    <label class="field">Conta usada no pagamento<select id="b-acc">${opts(accounts, bill?.account_id)}</select></label>
    <label class="field">Categoria<select id="b-cat">${opts(expCats, bill?.category_id, 'Sem categoria')}</select></label>
    ${bill ? `<div class="row inline"><div class="l"><b>Ativa</b><small>Desative ao encerrar o contrato</small></div><label class="switch"><input type="checkbox" id="b-act" ${bill.active ? 'checked' : ''} aria-label="Ativa"><i></i></label></div>` : ''}
    ${ERR}<div class="actions"><button class="btn" id="b-save" type="button">Salvar</button>${bill ? '<button class="btn danger" id="b-del" type="button">Excluir</button>' : ''}</div>`);
  const el = s.el, $ = q => el.querySelector(q);
  $('#b-save').addEventListener('click', async () => {
    const name = $('#b-name').value.trim(), cents = parseMoney($('#b-amount').value), dd = day($('#b-day').value);
    if (!name) return showErr(el, 'Dê um nome à conta fixa.', '#b-name');
    if (cents == null || cents <= 0) return showErr(el, 'Informe o valor mensal.', '#b-amount');
    if (!dd) return showErr(el, 'Dia de vencimento inválido (1 a 31).', '#b-day');
    await db.put('recurring_bills', { ...(bill ? { id: bill.id } : {}), name, amount_cents: cents, due_day: dd, account_id: $('#b-acc').value, category_id: $('#b-cat').value || null, active: bill ? $('#b-act').checked : true });
    buzz(20); s.close(); toast('Conta fixa salva');
  });
  $('#b-del')?.addEventListener('click', async () => { await del('recurring_bills', bill, 'Conta fixa excluída (pagamentos já lançados permanecem)')(); s.close(); });
  return s;
}

/** Registra o pagamento de uma conta fixa em um mês (cria a despesa vinculada). */
export async function payBillSheet(bill, ym) {
  const accounts = await activeAccounts([bill.account_id]);
  if (!accounts.length) return noAccount();
  const today = todayISO(), due = clampDay(ym, bill.due_day);
  const s = openSheet(`
    <h2>Pagar: ${esc(bill.name)}</h2><p class="muted">Vencimento em ${fmtD(due)}</p>
    <label class="field">Valor pago (R$)<input id="p-amount" class="amt" inputmode="decimal" autocomplete="off" value="${cents2str(bill.amount_cents)}"></label>
    <label class="field">Data do pagamento<input id="p-date" type="date" value="${today.startsWith(ym) ? today : due}"></label>
    <label class="field">Conta<select id="p-acc">${opts(accounts, accounts.some(a => a.id === bill.account_id) ? bill.account_id : accounts[0].id)}</select></label>
    ${ERR}<div class="actions"><button class="btn" id="p-save" type="button">Registrar pagamento</button></div>`);
  const el = s.el, $ = q => el.querySelector(q);
  $('#p-save').addEventListener('click', async () => {
    const cents = parseMoney($('#p-amount').value), date = $('#p-date').value;
    if (cents == null || cents <= 0) return showErr(el, 'Informe o valor pago.', '#p-amount');
    if (!validDate(date)) return showErr(el, 'Data inválida.', '#p-date');
    if (!date.startsWith(ym)) return showErr(el, `A data precisa estar em ${ym.split('-').reverse().join('/')} (mês desta conta).`, '#p-date');
    await db.put('entries', { kind: 'expense', amount_cents: cents, occurred_on: date, account_id: $('#p-acc').value, category_id: bill.category_id || null, recurring_bill_id: bill.id, note: bill.name, source: 'recurring' });
    buzz(20); s.close(); toast('Pagamento registrado');
  });
  return s;
}

// ───────── Dívida / financiamento ─────────
export async function debtSheet(debt = null) {
  const entries = debt ? await db.list('entries') : [];
  const paid = debt ? debtPaid(debt, entries) : 0, current = debt ? debtOutstanding(debt, entries) : 0;
  const s = openSheet(`
    <h2>${debt ? 'Editar dívida' : 'Nova dívida'}</h2>
    <label class="field">Nome<input id="d-name" maxlength="80" autocomplete="off" placeholder="Ex.: Financiamento do carro" value="${esc(debt?.name || '')}"></label>
    <label class="field">Saldo devedor atual (R$)<input id="d-out" class="amt" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${debt ? cents2str(current) : ''}"></label>
    ${debt ? `<p class="muted">Já pago pelo app: ${cents2str(paid)}. Para refletir juros, informe aqui o saldo que o banco mostra hoje.</p>` : ''}
    <label class="field">Valor original (opcional)<input id="d-orig" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${debt?.original_cents ? cents2str(debt.original_cents) : ''}"></label>
    <div class="grid2"><label class="field">Parcela mensal (R$)<input id="d-pay" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${debt?.monthly_payment_cents ? cents2str(debt.monthly_payment_cents) : ''}"></label>
    <label class="field">Dia do vencimento<input id="d-day" inputmode="numeric" maxlength="2" value="${debt?.due_day ?? ''}"></label></div>
    ${debt ? `<div class="row inline"><div class="l"><b>Ativa</b><small>Desative ao quitar</small></div><label class="switch"><input type="checkbox" id="d-act" ${debt.active ? 'checked' : ''} aria-label="Ativa"><i></i></label></div>` : ''}
    ${ERR}<div class="actions"><button class="btn" id="d-save" type="button">Salvar</button>${debt ? '<button class="btn danger" id="d-del" type="button">Excluir</button>' : ''}</div>`);
  const el = s.el, $ = q => el.querySelector(q);
  const money = (sel, req) => { const v = $(sel).value.trim(); if (!v) return req ? null : 0; const c = parseMoney(v); return c == null || c < 0 ? null : c; };
  $('#d-save').addEventListener('click', async () => {
    const name = $('#d-name').value.trim(), out = money('#d-out', true), orig = money('#d-orig'), pay = money('#d-pay'), dv = $('#d-day').value.trim();
    if (!name) return showErr(el, 'Dê um nome à dívida.', '#d-name');
    if (out == null) return showErr(el, 'Informe o saldo devedor atual (0 se já quitada).', '#d-out');
    if (orig == null) return showErr(el, 'Valor original inválido.', '#d-orig');
    if (pay == null) return showErr(el, 'Parcela mensal inválida.', '#d-pay');
    if (dv && !day(dv)) return showErr(el, 'Dia de vencimento inválido (1 a 31).', '#d-day');
    await db.put('debts', { ...(debt ? { id: debt.id } : {}), name, outstanding_cents: out + paid, original_cents: orig || out + paid, monthly_payment_cents: pay, due_day: dv ? day(dv) : null, active: debt ? $('#d-act').checked : true });
    buzz(20); s.close(); toast('Dívida salva');
  });
  $('#d-del')?.addEventListener('click', async () => { await del('debts', debt, 'Dívida excluída (pagamentos já lançados permanecem)')(); s.close(); });
  return s;
}

export async function debtPaySheet(debt) {
  const [accounts, entries] = await Promise.all([activeAccounts(), db.list('entries')]);
  if (!accounts.length) return noAccount();
  const out = debtOutstanding(debt, entries);
  if (out <= 0) return openSheet('<h2>Dívida quitada</h2><p class="muted">O saldo devedor é zero. Se o banco mostra outro valor, edite a dívida e atualize o saldo.</p><p style="margin-top:16px"><button class="btn" data-close type="button">Entendi</button></p>');
  const last = settings.get().lastAccount;
  const s = openSheet(`
    <h2>Pagamento: ${esc(debt.name)}</h2><p class="muted">Saldo devedor: R$ ${cents2str(out)}</p>
    <label class="field">Valor pago (R$)<input id="y-amount" class="amt" inputmode="decimal" autocomplete="off" value="${cents2str(Math.min(debt.monthly_payment_cents || out, out))}"></label>
    <label class="field">Data<input id="y-date" type="date" value="${todayISO()}"></label>
    <label class="field">Conta<select id="y-acc">${opts(accounts, accounts.some(a => a.id === last) ? last : accounts[0].id)}</select></label>
    ${ERR}<div class="actions"><button class="btn" id="y-save" type="button">Registrar pagamento</button></div>`);
  const el = s.el, $ = q => el.querySelector(q);
  $('#y-save').addEventListener('click', async () => {
    const cents = parseMoney($('#y-amount').value), date = $('#y-date').value;
    if (cents == null || cents <= 0) return showErr(el, 'Informe o valor pago.', '#y-amount');
    if (cents > out) return showErr(el, `O pagamento (R$ ${cents2str(cents)}) excede o saldo devedor (R$ ${cents2str(out)}). Ajuste o valor ou atualize o saldo da dívida.`, '#y-amount');
    if (!validDate(date)) return showErr(el, 'Data inválida.', '#y-date');
    const cat = await ensureSystemCategory('Dívidas', '#D9534F');
    await db.put('entries', { kind: 'expense', amount_cents: cents, occurred_on: date, account_id: $('#y-acc').value, category_id: cat.id, debt_id: debt.id, note: `Pagamento: ${debt.name}`, source: 'manual' });
    settings.set({ lastAccount: $('#y-acc').value }); buzz(20); s.close(); toast('Pagamento registrado');
  });
  return s;
}
