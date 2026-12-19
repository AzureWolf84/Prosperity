// Formulários E5: limite por categoria, meta e aporte.
import * as db from './db.js';
import { esc, parseMoney, todayISO } from './util.js';
import { validDate } from './calc.js';
import { openSheet, toast, buzz } from './ui.js';
import { opts, byName, ERR, showErr } from './forms.js';
import { DEFAULTS, mergeParams, validateParams } from './health.js';
import { confetti } from './confetti.js';

const c2s = c => (c / 100).toFixed(2).replace('.', ',');
const pctVal = (v, lo, hi) => { const n = Number(String(v).trim().replace(',', '.')); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };

export async function budgetSheet(budget = null) {
  const [cats, budgets] = await Promise.all([db.list('categories'), db.list('budgets')]);
  const taken = new Set(budgets.map(b => b.category_id));
  const avail = cats.filter(c => c.kind === 'expense' && (!taken.has(c.id) || c.id === budget?.category_id)).sort(byName);
  if (!avail.length) return openSheet(`<h2>Sem categoria disponível</h2><p class="muted">Todas as categorias de despesa já têm limite, ou ainda não há categorias.</p><p style="margin-top:16px"><a class="btn" href="#/categorias" data-close>Ver categorias</a></p>`);
  const s = openSheet(`
    <h2>${budget ? 'Editar limite' : 'Novo limite mensal'}</h2>
    <label class="field">Categoria<select id="b-cat"${budget ? ' disabled' : ''}>${opts(avail, budget?.category_id)}</select></label>
    <label class="field">Limite por mês (R$)<input id="b-lim" class="amt" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${budget ? c2s(budget.limit_cents) : ''}"></label>
    <div class="grid2"><label class="field">Avisar em (%)<input id="b-warn" inputmode="decimal" value="${budget?.warn_pct ?? 80}"></label>
    <label class="field">Estourou em (%)<input id="b-alert" inputmode="decimal" value="${budget?.alert_pct ?? 100}"></label></div>
    <p class="muted">Conta as despesas da categoria no mês, inclusive fatura de cartão e contas fixas se estiverem nela.</p>
    ${ERR}<div class="actions"><button class="btn" id="b-save" type="button">Salvar</button>${budget ? '<button class="btn danger" id="b-del" type="button">Excluir</button>' : ''}</div>`);
  const el = s.el, $ = q => el.querySelector(q);
  $('#b-save').addEventListener('click', async () => {
    const lim = parseMoney($('#b-lim').value), w = pctVal($('#b-warn').value, 1, 100), a = pctVal($('#b-alert').value, 1, 200);
    if (lim == null || lim <= 0) return showErr(el, 'Informe um limite maior que zero.', '#b-lim');
    if (w == null) return showErr(el, 'Percentual de aviso inválido (1 a 100).', '#b-warn');
    if (a == null) return showErr(el, 'Percentual de estouro inválido (1 a 200).', '#b-alert');
    if (w > a) return showErr(el, 'O aviso deve ser menor ou igual ao estouro.', '#b-warn');
    const cat = $('#b-cat').value; if (!cat) return showErr(el, 'Escolha a categoria.', '#b-cat');
    await db.put('budgets', { ...(budget ? { id: budget.id } : {}), category_id: cat, limit_cents: lim, warn_pct: Math.round(w), alert_pct: Math.round(a) });
    buzz(20); s.close(); toast('Limite salvo');
  });
  $('#b-del')?.addEventListener('click', async () => { await db.remove('budgets', budget.id); s.close(); toast('Limite excluído', { label: 'Desfazer', run: () => db.put('budgets', { id: budget.id, deleted_at: null }) }); });
  return s;
}

export async function goalSheet(goal = null) {
  const s = openSheet(`
    <h2>${goal ? 'Editar meta' : 'Nova meta'}</h2>
    <label class="field">Nome<input id="g-name" maxlength="80" autocomplete="off" placeholder="Ex.: Viagem de fim de ano" value="${esc(goal?.name || '')}"></label>
    <label class="field">Valor da meta (R$)<input id="g-target" class="amt" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${goal ? c2s(goal.target_cents) : ''}"></label>
    <label class="field">Já guardado (R$)<input id="g-saved" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${goal ? c2s(goal.saved_cents || 0) : ''}"></label>
    <label class="field">Prazo (opcional)<input id="g-due" type="date" value="${esc(goal?.due_on || '')}"></label>
    <p class="muted">A meta é um acompanhamento: o valor guardado não altera o saldo das contas.</p>
    ${ERR}<div class="actions"><button class="btn" id="g-save" type="button">Salvar</button>${goal ? '<button class="btn danger" id="g-del" type="button">Excluir</button>' : ''}</div>`);
  const el = s.el, $ = q => el.querySelector(q);
  $('#g-save').addEventListener('click', async () => {
    const name = $('#g-name').value.trim(), target = parseMoney($('#g-target').value), sv = $('#g-saved').value.trim(), saved = sv ? parseMoney(sv) : 0, due = $('#g-due').value;
    if (!name) return showErr(el, 'Dê um nome à meta.', '#g-name');
    if (target == null || target <= 0) return showErr(el, 'Informe o valor da meta (maior que zero).', '#g-target');
    if (saved == null || saved < 0) return showErr(el, 'Valor já guardado inválido.', '#g-saved');
    if (due && !validDate(due)) return showErr(el, 'Prazo inválido.', '#g-due');
    await db.put('goals', { ...(goal ? { id: goal.id } : {}), name, target_cents: target, saved_cents: saved, due_on: due || null, completed_at: saved >= target ? (goal?.completed_at || new Date().toISOString()) : null });
    buzz(20); s.close(); toast('Meta salva');
  });
  $('#g-del')?.addEventListener('click', async () => { await db.remove('goals', goal.id); s.close(); toast('Meta excluída', { label: 'Desfazer', run: () => db.put('goals', { id: goal.id, deleted_at: null }) }); });
  return s;
}

export function goalDepositSheet(goal) {
  let mode = 'in';
  const s = openSheet(`
    <h2>${esc(goal.name)}</h2><p class="muted">Guardado: R$ ${c2s(goal.saved_cents || 0)} de R$ ${c2s(goal.target_cents)}</p>
    <div class="seg full" role="group" id="y-mode"><button type="button" data-v="in" aria-pressed="true">Aportar</button><button type="button" data-v="out" aria-pressed="false">Retirar</button></div>
    <label class="field">Valor (R$)<input id="y-amt" class="amt" inputmode="decimal" autocomplete="off" placeholder="0,00"></label>
    ${ERR}<div class="actions"><button class="btn" id="y-save" type="button">Confirmar</button></div>`);
  const el = s.el, $ = q => el.querySelector(q);
  $('#y-mode').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; mode = b.dataset.v; el.querySelectorAll('#y-mode button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); });
  $('#y-save').addEventListener('click', async () => {
    const v = parseMoney($('#y-amt').value);
    if (v == null || v <= 0) return showErr(el, 'Informe um valor maior que zero.', '#y-amt');
    const cur = goal.saved_cents || 0;
    if (mode === 'out' && v > cur) return showErr(el, 'A retirada excede o valor guardado.', '#y-amt');
    const saved = mode === 'in' ? cur + v : cur - v;
    await db.put('goals', { id: goal.id, saved_cents: saved, completed_at: saved >= goal.target_cents ? (goal.completed_at || new Date().toISOString()) : null });
    const reached = saved >= goal.target_cents && (goal.saved_cents || 0) < goal.target_cents;
    buzz(reached ? [30, 60, 30] : 20); s.close(); if (reached) confetti();
    toast(saved >= goal.target_cents ? 'Meta alcançada!' : 'Valor atualizado', { label: 'Desfazer', run: () => db.put('goals', { id: goal.id, saved_cents: cur, completed_at: goal.completed_at || null }) });
  });
  return s;
}

export async function healthParamsSheet() {
  const P = mergeParams(await db.kvGet('health.params')), W = P.weights;
  const f = (id, label, v, extra = '') => `<label class="field">${label}<input id="${id}" inputmode="decimal" autocomplete="off" value="${v}" ${extra}></label>`;
  const s = openSheet(`
    <h2>Pesos e metas da nota</h2>
    <p class="muted">Pesos são proporcionais: a nota usa peso ÷ soma dos pesos avaliados.</p>
    <div class="grid2">${f('h-ws', 'Peso: poupança', W.savings)}${f('h-wr', 'Peso: reserva', W.reserve)}${f('h-wd', 'Peso: dívidas', W.debt)}${f('h-wl', 'Peso: limites', W.limits)}</div>
    <div class="grid2">${f('h-ts', 'Meta de poupança (% da renda)', P.savings_target_pct)}${f('h-tr', 'Meta de reserva (meses)', P.reserve_target_months)}
    ${f('h-do', 'Dívida saudável até (% da renda)', P.debt_ok_pct)}${f('h-db', 'Dívida crítica a partir de (%)', P.debt_bad_pct)}</div>
    ${ERR}<div class="actions"><button class="btn" id="h-save" type="button">Salvar</button><button class="btn ghost" id="h-def" type="button">Restaurar padrão</button></div>`);
  const el = s.el, $ = q => el.querySelector(q), n = id => Number($(id).value.trim().replace(',', '.'));
  $('#h-save').addEventListener('click', async () => {
    const p = { weights: { savings: n('#h-ws'), reserve: n('#h-wr'), debt: n('#h-wd'), limits: n('#h-wl') }, savings_target_pct: n('#h-ts'), reserve_target_months: n('#h-tr'), debt_ok_pct: n('#h-do'), debt_bad_pct: n('#h-db') };
    const e = validateParams(p); if (e) return showErr(el, e, '#h-ws');
    await db.kvSet('health.params', p); buzz(20); s.close(); toast('Parâmetros salvos'); window.prosperity?.navigate({ static: true });
  });
  $('#h-def').addEventListener('click', async () => { await db.kvSet('health.params', null); s.close(); toast('Padrão restaurado'); window.prosperity?.navigate({ static: true }); });
  return s;
}
