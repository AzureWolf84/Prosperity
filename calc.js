// Cálculos puros (sem DOM). Dinheiro em centavos inteiros. Transferências não contam como receita/despesa.
export function accountBalance(acc, entries) {
  let b = acc.opening_balance_cents || 0;
  for (const e of entries) {
    if (e.deleted_at) continue;
    if (e.account_id === acc.id) b += e.kind === 'income' ? e.amount_cents : -e.amount_cents;
    if (e.kind === 'transfer' && e.to_account_id === acc.id) b += e.amount_cents;
  }
  return b;
}
export const inMonth = (e, ym) => !e.deleted_at && typeof e.occurred_on === 'string' && e.occurred_on.startsWith(ym);

export function monthSummary(entries, ym) {
  let income = 0, expense = 0;
  for (const e of entries) {
    if (!inMonth(e, ym)) continue;
    if (e.kind === 'income') income += e.amount_cents; else if (e.kind === 'expense') expense += e.amount_cents;
  }
  return { income, expense, balance: income - expense };
}

/** Soma por categoria (id ou null) de um tipo no mês, ordenada do maior para o menor. */
export function byCategory(entries, ym, kind) {
  const m = new Map();
  for (const e of entries) if (inMonth(e, ym) && e.kind === kind) m.set(e.category_id || null, (m.get(e.category_id || null) || 0) + e.amount_cents);
  return [...m].map(([category_id, total]) => ({ category_id, total })).sort((a, b) => b.total - a.total);
}

export function shiftMonth(ym, n) {
  const [y, m] = ym.split('-').map(Number), d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
export function monthLabel(ym) {
  const [y, m] = ym.split('-').map(Number);
  return new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)));
}
export function dayLabel(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat('pt-BR', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
}
/** Agrupa por data (desc) e ordena dentro do dia pelo mais recente criado. */
export function groupByDate(entries) {
  const g = new Map();
  for (const e of [...entries].sort((a, b) => b.occurred_on.localeCompare(a.occurred_on) || (b.created_at || '').localeCompare(a.created_at || ''))) {
    if (!g.has(e.occurred_on)) g.set(e.occurred_on, []); g.get(e.occurred_on).push(e);
  }
  return [...g].map(([date, items]) => ({ date, items }));
}
export function validDate(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return false;
  const [y, m, d] = iso.split('-').map(Number), t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

// ───────── E4: cartões, contas fixas, dívidas ─────────
const pad = n => String(n).padStart(2, '0');
const daysIn = ym => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
/** Dia do mês limitado ao último dia (31 em fevereiro => 28/29). */
export const clampDay = (ym, day) => `${ym}-${pad(Math.min(day, daysIn(ym)))}`;
export const closingDate = (card, ym) => clampDay(ym, card.closing_day);
/** Vencimento da fatura que fecha em `ym`: mesmo mês se vence depois do fechamento, senão no mês seguinte. */
export const dueDate = (card, ym) => clampDay(card.due_day > card.closing_day ? ym : shiftMonth(ym, 1), card.due_day);
/** Competência (mês) do último fechamento ocorrido até `today` (inclusive). */
export function lastClosedYm(card, today) {
  const ym = today.slice(0, 7);
  return closingDate(card, ym) <= today ? ym : shiftMonth(ym, -1);
}
export function nextClosing(card, today) {
  const ym = today.slice(0, 7), c = closingDate(card, ym);
  return c >= today ? c : closingDate(card, shiftMonth(ym, 1));
}
/** Lançamento de fatura de um cartão na competência ym (a fatura é UM lançamento no dia do fechamento). */
export const invoiceEntry = (entries, cardId, ym) => entries.find(e => !e.deleted_at && e.card_id === cardId && e.occurred_on?.startsWith(ym));

/** Situação de uma conta fixa em um mês. paid | overdue | pending (inativa => inactive). */
export function billStatus(bill, ym, entries, today) {
  const due = clampDay(ym, bill.due_day);
  const paid = entries.find(e => !e.deleted_at && e.recurring_bill_id === bill.id && e.occurred_on?.startsWith(ym));
  if (paid) return { due, paid, status: 'paid' };
  return { due, paid: null, status: due < today ? 'overdue' : 'pending' };
}

/** saldo devedor atual = base informada − pagamentos registrados (nunca negativo). */
export const debtPaid = (debt, entries) => entries.filter(e => !e.deleted_at && e.debt_id === debt.id).reduce((s, e) => s + e.amount_cents, 0);
export const debtOutstanding = (debt, entries) => Math.max(0, (debt.outstanding_cents || 0) - debtPaid(debt, entries));

/** Próximos vencimentos (contas fixas pendentes e faturas) dentro de `days` dias a partir de today. */
export function upcoming({ bills, cards, entries }, today, days = 15) {
  const out = [], limit = addDays(today, days), ym = today.slice(0, 7);
  for (const b of bills) {
    if (!b.active || b.deleted_at) continue;
    for (const m of [ym, shiftMonth(ym, 1)]) {
      const s = billStatus(b, m, entries, today);
      if (s.status === 'paid') continue;
      if (s.due >= today && s.due <= limit) out.push({ kind: 'bill', id: b.id, name: b.name, date: s.due, amount: b.amount_cents });
      else if (s.status === 'overdue' && m === ym) out.push({ kind: 'bill', id: b.id, name: b.name, date: s.due, amount: b.amount_cents, overdue: true });
    }
  }
  for (const c of cards) {
    if (c.deleted_at) continue;
    for (const m of [shiftMonth(ym, -1), ym]) {
      const inv = invoiceEntry(entries, c.id, m); if (!inv) continue;
      const d = dueDate(c, m);
      if (d >= today && d <= limit) out.push({ kind: 'invoice', id: c.id, name: `Fatura ${c.name}`, date: d, amount: inv.amount_cents });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
export function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number), t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

// ───────── E5: limites, metas, projeção ─────────
/** Situação do limite de uma categoria no mês. level: ok | warn (≥ warn_pct) | over (≥ alert_pct). */
export function budgetStatus(budget, entries, ym) {
  let spent = 0;
  for (const e of entries) if (inMonth(e, ym) && e.kind === 'expense' && e.category_id === budget.category_id) spent += e.amount_cents;
  const limit = budget.limit_cents, pct = limit > 0 ? spent / limit * 100 : 0;
  const level = pct >= (budget.alert_pct ?? 100) ? 'over' : pct >= (budget.warn_pct ?? 80) ? 'warn' : 'ok';
  return { spent, limit, pct, level, remaining: limit - spent };
}

/** Progresso de uma meta. perMonth = quanto guardar por mês até o prazo (arredondado p/ cima, ≥1 mês). */
export function goalProgress(goal, today) {
  const target = goal.target_cents, saved = goal.saved_cents || 0, remaining = Math.max(0, target - saved);
  const done = saved >= target, pct = Math.min(100, Math.floor(saved / target * 100));
  const r = { target, saved, remaining, done, pct, late: false, monthsLeft: null, perMonth: null };
  if (done || !goal.due_on) return r;
  if (goal.due_on < today) { r.late = true; return r; }
  const days = (Date.UTC(...goal.due_on.split('-').map((v, i) => i === 1 ? v - 1 : +v)) - Date.UTC(...today.split('-').map((v, i) => i === 1 ? v - 1 : +v))) / 864e5;
  r.monthsLeft = Math.max(1, Math.ceil(days / 30.4375));
  r.perMonth = Math.ceil(remaining / r.monthsLeft);
  return r;
}

/**
 * Projeção de despesas do mês corrente (today.slice(0,7)).
 *  despesa projetada = já gasto + variável restante (ritmo diário × dias restantes)
 *                    + contas fixas pendentes + parcelas de dívida pendentes + faturas ainda não lançadas (estimadas pela última fatura).
 * "Variável" exclui faturas, contas fixas e pagamentos de dívida (já tratados à parte). Receita: só o que já entrou (v1 não prevê receita).
 */
export function projection({ entries, bills, cards, debts }, today) {
  const ym = today.slice(0, 7), D = daysIn(ym), d = Number(today.slice(8, 10));
  const live = entries.filter(e => inMonth(e, ym));
  const expenses = live.filter(e => e.kind === 'expense');
  const expenseSoFar = expenses.reduce((s, e) => s + e.amount_cents, 0);
  const incomeSoFar = live.filter(e => e.kind === 'income').reduce((s, e) => s + e.amount_cents, 0);
  const variableSoFar = expenses.filter(e => !e.recurring_bill_id && !e.card_id && !e.debt_id).reduce((s, e) => s + e.amount_cents, 0);
  const dailyRate = variableSoFar / d, variableRemaining = Math.round(dailyRate * (D - d));
  let billsPending = 0, debtsPending = 0, cardsPending = 0, cardsUnknown = 0;
  for (const b of bills) if (b.active && !b.deleted_at && billStatus(b, ym, entries, today).status !== 'paid') billsPending += b.amount_cents;
  for (const x of debts) {
    if (!x.active || x.deleted_at || !x.monthly_payment_cents) continue;
    const out = debtOutstanding(x, entries);
    if (out > 0 && !live.some(e => e.debt_id === x.id)) debtsPending += Math.min(x.monthly_payment_cents, out);
  }
  for (const c of cards) {
    if (c.deleted_at || invoiceEntry(entries, c.id, ym)) continue;
    const prev = entries.filter(e => !e.deleted_at && e.card_id === c.id).sort((a, b) => b.occurred_on.localeCompare(a.occurred_on))[0];
    if (prev) cardsPending += prev.amount_cents; else cardsUnknown++;
  }
  const expenseProjected = expenseSoFar + variableRemaining + billsPending + debtsPending + cardsPending;
  return { ym, days: D, elapsed: d, expenseSoFar, incomeSoFar, variableSoFar, dailyRate, variableRemaining, billsPending, debtsPending, cardsPending, cardsUnknown,
    expenseProjected, resultProjected: incomeSoFar - expenseProjected, remainingOutflow: expenseProjected - expenseSoFar, lowConfidence: d < 7 };
}
