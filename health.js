// Saúde financeira (puro, sem DOM). Dinheiro em centavos. Todas as regras estão documentadas no GUIA-E6.md.
import { shiftMonth, inMonth, monthSummary, accountBalance, budgetStatus } from './calc.js';

export const DEFAULTS = Object.freeze({
  weights: { savings: 30, reserve: 30, debt: 25, limits: 15 },
  savings_target_pct: 20, reserve_target_months: 6, debt_ok_pct: 20, debt_bad_pct: 50,
});
const clamp01 = x => Math.max(0, Math.min(1, x));

/** Valida parâmetros editáveis. Retorna mensagem de erro ou null. */
export function validateParams(p) {
  const w = p.weights || {};
  for (const k of ['savings', 'reserve', 'debt', 'limits']) if (!Number.isFinite(w[k]) || w[k] < 0 || w[k] > 100) return 'Pesos devem estar entre 0 e 100.';
  if (w.savings + w.reserve + w.debt + w.limits <= 0) return 'Ao menos um peso deve ser maior que zero.';
  if (!(p.savings_target_pct >= 1 && p.savings_target_pct <= 100)) return 'Meta de poupança: 1 a 100%.';
  if (!(p.reserve_target_months >= 1 && p.reserve_target_months <= 36)) return 'Meta de reserva: 1 a 36 meses.';
  if (!(p.debt_ok_pct >= 1 && p.debt_ok_pct <= 100) || !(p.debt_bad_pct >= 1 && p.debt_bad_pct <= 100)) return 'Limites de dívida: 1 a 100%.';
  if (p.debt_bad_pct <= p.debt_ok_pct) return 'O limite crítico de dívida deve ser maior que o saudável.';
  return null;
}
export const mergeParams = saved => ({ ...DEFAULTS, ...(saved || {}), weights: { ...DEFAULTS.weights, ...(saved?.weights || {}) } });

/**
 * Base de renda/despesa: média dos até 3 meses FECHADOS anteriores, contando só meses a partir do primeiro lançamento.
 * Sem mês fechado com dados => usa o mês corrente parcial (provisional = true).
 */
export function baseline(entries, today) {
  const ym = today.slice(0, 7), live = entries.filter(e => !e.deleted_at && (e.kind === 'income' || e.kind === 'expense'));
  const first = live.reduce((m, e) => (e.occurred_on < m ? e.occurred_on : m), '9999');
  const months = [];
  for (let i = 3; i >= 1; i--) { const m = shiftMonth(ym, -i); if (m >= first.slice(0, 7) && first !== '9999') months.push(m); }
  if (!months.length) {
    const s = monthSummary(entries, ym);
    return { months: [], income: s.income, expense: s.expense, provisional: true, hasData: live.some(e => inMonth(e, ym)) };
  }
  const sums = months.map(m => monthSummary(entries, m));
  const n = months.length;
  return { months, rows: months.map((m, i) => ({ ym: m, ...sums[i] })), income: Math.round(sums.reduce((s, x) => s + x.income, 0) / n), expense: Math.round(sums.reduce((s, x) => s + x.expense, 0) / n), provisional: false, hasData: true };
}

/** Indicadores + nota 0–100. Componentes sem dados saem do cálculo e os pesos são renormalizados (covered < 1 => nota parcial). */
export function health({ entries, accounts, debts, budgets }, today, params = DEFAULTS) {
  const P = mergeParams(params), base = baseline(entries, today), ym = today.slice(0, 7);
  const comp = {};
  // Poupança
  if (base.income > 0) {
    const rate = (base.income - base.expense) / base.income * 100;
    comp.savings = { value: rate, target: P.savings_target_pct, ratio: clamp01(rate / P.savings_target_pct) };
  } else comp.savings = { value: null, missing: base.hasData ? 'Sem receitas na base de cálculo' : 'Sem lançamentos' };
  // Reserva
  const reserveBal = accounts.filter(a => !a.archived && a.is_emergency_reserve).reduce((s, a) => s + accountBalance(a, entries), 0);
  const hasReserveAcc = accounts.some(a => !a.archived && a.is_emergency_reserve);
  if (!hasReserveAcc) comp.reserve = { value: null, missing: 'Nenhuma conta marcada como reserva de emergência' };
  else if (base.expense <= 0) comp.reserve = { value: null, missing: 'Sem despesas para calcular o custo mensal', balance: reserveBal };
  else { const m = Math.max(0, reserveBal) / base.expense; comp.reserve = { value: m, target: P.reserve_target_months, ratio: clamp01(m / P.reserve_target_months), balance: reserveBal }; }
  // Dívidas (parcelas contratadas ÷ renda base)
  const inst = debts.filter(d => d.active && !d.deleted_at).reduce((s, d) => s + (d.monthly_payment_cents || 0), 0);
  if (base.income > 0) {
    const pct = inst / base.income * 100;
    comp.debt = { value: pct, installments: inst, ok: P.debt_ok_pct, bad: P.debt_bad_pct, ratio: pct <= P.debt_ok_pct ? 1 : pct >= P.debt_bad_pct ? 0 : 1 - (pct - P.debt_ok_pct) / (P.debt_bad_pct - P.debt_ok_pct) };
  } else comp.debt = { value: null, missing: 'Sem receitas na base de cálculo', installments: inst };
  // Limites (mês corrente): dentro = 1, em aviso = 0,5, estourado = 0
  if (budgets.length) {
    const st = budgets.map(b => budgetStatus(b, entries, ym).level), pts = st.reduce((s, l) => s + (l === 'ok' ? 1 : l === 'warn' ? .5 : 0), 0);
    comp.limits = { value: pts / st.length * 100, ratio: pts / st.length, over: st.filter(l => l === 'over').length, warn: st.filter(l => l === 'warn').length, total: st.length };
  } else comp.limits = { value: null, missing: 'Nenhum limite definido' };

  const W = P.weights, tot = W.savings + W.reserve + W.debt + W.limits;
  let got = 0, used = 0;
  for (const k of Object.keys(comp)) { comp[k].weight = W[k]; if (comp[k].ratio != null && W[k] > 0) { got += W[k] * comp[k].ratio; used += W[k]; } comp[k].points = comp[k].ratio != null ? comp[k].ratio * 100 : null; }
  // Arredonda a 6 casas antes do arredondamento final: evita 72,4999… (erro de ponto flutuante) virar 72 em vez de 73.
  const score = used > 0 ? Math.round(Math.round(got / used * 100 * 1e6) / 1e6) : null;
  return { score, covered: tot > 0 ? used / tot : 0, comp, base, level: score == null ? null : level(score), params: P };
}
export const level = s => s >= 80 ? 'great' : s >= 60 ? 'good' : s >= 40 ? 'warn' : 'bad';
export const LEVEL_LABEL = { great: 'Excelente', good: 'Boa', warn: 'Atenção', bad: 'Crítica' };
