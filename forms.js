// Formulários em folha: lançamento, conta, categoria.
import * as db from './db.js';
import * as settings from './settings.js';
import { esc, parseMoney, fmtMoney, todayISO } from './util.js';
import { validDate, budgetStatus } from './calc.js';
import { openSheet, toast, buzz } from './ui.js';

const KIND_LABEL = { expense: 'Despesa', income: 'Receita', transfer: 'Transferência' };
export const COLORS = ['#1B7C8E', '#4FB3E8', '#2E9E6B', '#E0A100', '#D9534F', '#8E5BD9', '#E3B04B', '#6B7F86'];
export const opts = (rows, sel, empty) => (empty ? `<option value="">${esc(empty)}</option>` : '') + rows.map(r => `<option value="${esc(r.id)}"${r.id === sel ? ' selected' : ''}>${esc(r.name)}</option>`).join('');
export const byName = (a, b) => a.name.localeCompare(b.name, 'pt-BR');
export const ERR = '<p class="err" role="alert" aria-live="assertive"></p>';

export function showErr(el, msg, focusSel) { const p = el.querySelector('.err'); p.textContent = msg; el.querySelector(focusSel)?.focus(); return false; }

/** Sufixo de aviso quando a despesa leva a categoria ao limite (aviso/estouro). */
async function budgetNote(row) {
  if (row.kind !== 'expense' || !row.category_id) return '';
  try {
    const [bs, entries, cats] = await Promise.all([db.list('budgets'), db.list('entries'), db.list('categories')]);
    const b = bs.find(x => x.category_id === row.category_id); if (!b) return '';
    const st = budgetStatus(b, entries, row.occurred_on.slice(0, 7)); if (st.level === 'ok') return '';
    const name = cats.find(c => c.id === row.category_id)?.name || 'Categoria';
    return ` · ${st.level === 'over' ? 'Limite estourado' : 'Perto do limite'} em ${name} (${Math.floor(st.pct + 1e-9)}%)`;
  } catch { return ''; }
}

// ───────── Lançamento ─────────
export async function entrySheet(entry = null) {
  const [accountsAll, cats] = await Promise.all([db.list('accounts'), db.list('categories')]);
  const accounts = accountsAll.filter(a => !a.archived || a.id === entry?.account_id || a.id === entry?.to_account_id).sort(byName);
  if (!accounts.length) {
    const s = openSheet(`<h2>Crie uma conta primeiro</h2><p class="muted">Todo lançamento pertence a uma conta (carteira, conta corrente, poupança…).</p>
      <p style="margin-top:16px"><a class="btn" href="#/contas" data-close>Criar conta</a></p>`);
    return s;
  }
  let kind = entry?.kind || 'expense';
  const last = settings.get().lastAccount;
  const accSel = entry?.account_id || (accounts.some(a => a.id === last) ? last : accounts[0].id);
  const s = openSheet(`
    <h2>${entry ? 'Editar lançamento' : 'Novo lançamento'}</h2>
    <div class="seg full" role="group" aria-label="Tipo" id="f-kind">
      ${Object.entries(KIND_LABEL).map(([k, t]) => `<button type="button" data-k="${k}" aria-pressed="${k === kind}">${t}</button>`).join('')}
    </div>
    <label class="field">Valor (R$)<input id="f-amount" class="amt" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${entry ? esc((entry.amount_cents / 100).toFixed(2).replace('.', ',')) : ''}"></label>
    <label class="field">Data<input id="f-date" type="date" value="${esc(entry?.occurred_on || todayISO())}" max="2099-12-31"></label>
    <label class="field"><span id="l-acc">Conta</span><select id="f-acc">${opts(accounts, accSel)}</select></label>
    <label class="field" id="w-to"><span>Para a conta</span><select id="f-to">${opts(accounts.filter(a => a.id !== accSel), entry?.to_account_id)}</select></label>
    <label class="field" id="w-cat">Categoria<select id="f-cat"></select></label>
    <label class="field" id="w-new" hidden>Nome da nova categoria<input id="f-newcat" maxlength="60" autocomplete="off"></label>
    <label class="field">Observação (opcional)<input id="f-note" maxlength="300" autocomplete="off" value="${esc(entry?.note || '')}"></label>
    ${ERR}
    <div class="actions">
      <button class="btn" id="f-save" type="button">Salvar</button>
      ${entry ? '<button class="btn danger" id="f-del" type="button">Excluir</button>' : ''}
    </div>`);
  const el = s.el, $ = q => el.querySelector(q);

  const fillCats = () => {
    const list = cats.filter(c => c.kind === kind).sort(byName);
    $('#f-cat').innerHTML = opts(list, entry?.category_id, 'Sem categoria') + '<option value="__new">+ Nova categoria…</option>';
  };
  const refresh = () => {
    const tr = kind === 'transfer';
    $('#w-to').hidden = !tr; $('#w-cat').hidden = tr; $('#w-new').hidden = tr || $('#f-cat').value !== '__new';
    $('#l-acc').textContent = tr ? 'Da conta' : 'Conta';
    el.querySelectorAll('#f-kind button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.k === kind)));
    if (!tr) fillCats();
  };
  const refillTo = () => {
    const from = $('#f-acc').value, cur = $('#f-to').value;
    const list = accounts.filter(a => a.id !== from);
    $('#f-to').innerHTML = opts(list, list.some(a => a.id === cur) ? cur : list[0]?.id);
  };
  $('#f-kind').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { kind = b.dataset.k; refresh(); if (kind === 'transfer') refillTo(); } });
  $('#f-acc').addEventListener('change', refillTo);
  $('#f-cat').addEventListener('change', () => { $('#w-new').hidden = $('#f-cat').value !== '__new'; if (!$('#w-new').hidden) $('#f-newcat').focus(); });
  refresh(); if (kind === 'transfer') refillTo();

  $('#f-save').addEventListener('click', async () => {
    const cents = parseMoney($('#f-amount').value);
    if (cents == null || cents <= 0) return showErr(el, 'Informe um valor maior que zero (ex.: 25,90).', '#f-amount');
    if (cents > 99_999_999_999) return showErr(el, 'Valor alto demais.', '#f-amount');
    const date = $('#f-date').value;
    if (!validDate(date)) return showErr(el, 'Informe uma data válida.', '#f-date');
    const account_id = $('#f-acc').value;
    const row = { kind, amount_cents: cents, occurred_on: date, account_id, note: $('#f-note').value.trim() || null };
    if (entry) row.id = entry.id;
    if (kind === 'transfer') {
      row.to_account_id = $('#f-to').value || null; row.category_id = null;
      if (!row.to_account_id || row.to_account_id === account_id) return showErr(el, 'Escolha uma conta de destino diferente da origem.', '#f-to');
    } else {
      row.to_account_id = null;
      let cat = $('#f-cat').value;
      if (cat === '__new') {
        const name = $('#f-newcat').value.trim();
        if (!name) return showErr(el, 'Digite o nome da nova categoria.', '#f-newcat');
        const dup = cats.find(c => c.kind === kind && c.name.toLowerCase() === name.toLowerCase());
        cat = dup ? dup.id : (await db.put('categories', { name, kind, color: COLORS[cats.length % COLORS.length] })).id;
      }
      row.category_id = cat || null;
    }
    $('#f-save').disabled = true;
    try {
      await db.put('entries', row); settings.set({ lastAccount: account_id }); buzz(20); s.close();
      toast((entry ? 'Lançamento atualizado' : 'Lançamento salvo') + await budgetNote(row));
    }
    catch (err) { console.error(err); $('#f-save').disabled = false; showErr(el, 'Não foi possível salvar. Tente de novo.'); }
  });
  $('#f-del')?.addEventListener('click', async () => {
    await db.remove('entries', entry.id); s.close(); buzz(15);
    toast('Lançamento excluído', { label: 'Desfazer', run: () => db.put('entries', { id: entry.id, deleted_at: null }) });
  });
  $('#f-amount').addEventListener('keydown', e => { if (e.key === 'Enter') $('#f-save').click(); });
  return s;
}

// ───────── Conta ─────────
export const ACCOUNT_KINDS = { checking: 'Conta corrente', cash: 'Dinheiro/carteira', savings: 'Poupança', investment: 'Investimento', other: 'Outra' };
export async function accountSheet(acc = null) {
  const entries = acc ? (await db.list('entries')).filter(e => e.account_id === acc.id || e.to_account_id === acc.id) : [];
  const s = openSheet(`
    <h2>${acc ? 'Editar conta' : 'Nova conta'}</h2>
    <label class="field">Nome<input id="a-name" maxlength="60" autocomplete="off" value="${esc(acc?.name || '')}"></label>
    <label class="field">Tipo<select id="a-kind">${Object.entries(ACCOUNT_KINDS).map(([k, t]) => `<option value="${k}"${(acc?.kind || 'checking') === k ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
    <label class="field">Saldo inicial (R$)<input id="a-open" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${acc ? esc((acc.opening_balance_cents / 100).toFixed(2).replace('.', ',')) : ''}"></label>
    <div class="row inline"><div class="l"><b>Reserva de emergência</b><small>Entra no cálculo de meses de reserva</small></div><label class="switch"><input type="checkbox" id="a-res" ${acc?.is_emergency_reserve ? 'checked' : ''} aria-label="Reserva de emergência"><i></i></label></div>
    ${acc ? `<div class="row inline"><div class="l"><b>Arquivar</b><small>Esconde das listas; o histórico permanece</small></div><label class="switch"><input type="checkbox" id="a-arch" ${acc.archived ? 'checked' : ''} aria-label="Arquivar"><i></i></label></div>` : ''}
    ${ERR}
    <div class="actions"><button class="btn" id="a-save" type="button">Salvar</button>${acc ? '<button class="btn danger" id="a-del" type="button">Excluir</button>' : ''}</div>`);
  const el = s.el, $ = q => el.querySelector(q);
  $('#a-save').addEventListener('click', async () => {
    const name = $('#a-name').value.trim();
    if (!name) return showErr(el, 'Dê um nome à conta.', '#a-name');
    const raw = $('#a-open').value.trim(); const open = raw === '' ? 0 : parseMoney(raw);
    if (open == null) return showErr(el, 'Saldo inicial inválido (ex.: 1.500,00 ou -200,00).', '#a-open');
    const all = await db.list('accounts');
    if (all.some(a => a.id !== acc?.id && a.name.toLowerCase() === name.toLowerCase())) return showErr(el, 'Já existe uma conta com esse nome.', '#a-name');
    await db.put('accounts', { ...(acc ? { id: acc.id } : {}), name, kind: $('#a-kind').value, opening_balance_cents: open, is_emergency_reserve: $('#a-res').checked, archived: acc ? $('#a-arch').checked : false });
    buzz(20); s.close(); toast('Conta salva');
  });
  $('#a-del')?.addEventListener('click', async () => {
    if (entries.some(e => !e.deleted_at)) return showErr(el, `Há ${entries.filter(e => !e.deleted_at).length} lançamento(s) nesta conta. Arquive em vez de excluir.`);
    await db.remove('accounts', acc.id); s.close(); toast('Conta excluída', { label: 'Desfazer', run: () => db.put('accounts', { id: acc.id, deleted_at: null }) });
  });
  return s;
}

// ───────── Categoria ─────────
export async function categorySheet(cat = null, kindDefault = 'expense') {
  const kind = cat?.kind || kindDefault; let color = cat?.color || COLORS[0];
  const s = openSheet(`
    <h2>${cat ? 'Editar categoria' : 'Nova categoria'} <span class="badge">${kind === 'expense' ? 'despesa' : 'receita'}</span></h2>
    <label class="field">Nome<input id="c-name" maxlength="60" autocomplete="off" value="${esc(cat?.name || '')}"></label>
    <div class="field"><span>Cor</span><div class="swatches" role="radiogroup" aria-label="Cor">${COLORS.map(c => `<button type="button" role="radio" aria-checked="${c === color}" aria-label="${c}" data-c="${c}" style="background:${c}"></button>`).join('')}</div></div>
    ${ERR}
    <div class="actions"><button class="btn" id="c-save" type="button">Salvar</button>${cat ? '<button class="btn danger" id="c-del" type="button">Excluir</button>' : ''}</div>`);
  const el = s.el, $ = q => el.querySelector(q);
  el.querySelector('.swatches').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; color = b.dataset.c; el.querySelectorAll('.swatches button').forEach(x => x.setAttribute('aria-checked', String(x === b))); });
  $('#c-save').addEventListener('click', async () => {
    const name = $('#c-name').value.trim();
    if (!name) return showErr(el, 'Dê um nome à categoria.', '#c-name');
    const all = await db.list('categories');
    if (all.some(c => c.id !== cat?.id && c.kind === kind && c.name.toLowerCase() === name.toLowerCase())) return showErr(el, 'Já existe uma categoria com esse nome.', '#c-name');
    await db.put('categories', { ...(cat ? { id: cat.id } : {}), name, kind, color });
    buzz(20); s.close(); toast('Categoria salva');
  });
  $('#c-del')?.addEventListener('click', async () => {
    await db.remove('categories', cat.id); s.close();
    toast('Categoria excluída (lançamentos antigos ficam "Sem categoria")', { label: 'Desfazer', run: () => db.put('categories', { id: cat.id, deleted_at: null }) });
  });
  return s;
}
