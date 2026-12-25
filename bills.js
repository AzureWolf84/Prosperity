// Regras de contas a pagar (funções puras). Datas em 'YYYY-MM-DD', meses em 'YYYY-MM', dinheiro em centavos.
import { uuid } from './util.js';

export const CATEGORIES = [
  ['Moradia', '#1B7C8E'], ['Água, luz e gás', '#E0A100'], ['Internet e telefone', '#4FB3E8'], ['Cartão', '#8E5BD9'], ['Escola', '#2E9E6B'],
  ['Saúde', '#D9534F'], ['Transporte', '#C9672B'], ['Empréstimo', '#7A6A53'], ['Impostos', '#5B6C8E'], ['Outros', '#7F8C8D'],
];
export const colorOf = c => CATEGORIES.find(x => x[0] === c)?.[1] || null;
export const GROUP_COLORS = ['#1B7C8E', '#7D4CC9', '#B4571F', '#1E7A4E', '#C0413B', '#5B6C8E'];      // todas com contraste ≥ 4,5:1 para texto branco
export const HORIZON = 12;      // meses de contas mensais mantidos à frente

const p2 = n => String(n).padStart(2, '0');
export const monthOf = iso => iso.slice(0, 7);
export function addMonths(ym, n) { const t = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n; return `${String(Math.floor(t / 12)).padStart(4, '0')}-${p2(t % 12 + 1)}`; }
export const daysIn = ym => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate();
/** Dia 31 em mês curto vira o último dia do mês. */
export const dateIn = (ym, day) => `${ym}-${p2(Math.min(day, daysIn(ym)))}`;
const utc = iso => Date.parse(iso + 'T00:00:00Z');
export const diffDays = (a, b) => Math.round((utc(a) - utc(b)) / 86400000);
export const addDays = (iso, n) => new Date(utc(iso) + n * 86400000).toISOString().slice(0, 10);
export const validDate = iso => /^\d{4}-\d{2}-\d{2}$/.test(iso || '') && !isNaN(utc(iso)) && addDays(iso, 0) === iso;

export const statusOf = (b, today) => b.paid_on ? 'paid' : b.due_on < today ? 'late' : b.due_on === today ? 'today' : 'soon';
export const valueOf = b => b.paid_on ? b.paid_cents : b.amount_cents;
export const sum = (rows, f = valueOf) => rows.reduce((t, r) => t + f(r), 0);
const byDue = (a, b) => a.due_on.localeCompare(b.due_on) || a.name.localeCompare(b.name, 'pt-BR');

/** Contas em aberto: vencidas (todas), de hoje e as que vencem em até `days` dias (null = todas). */
export function openGroups(rows, today, days) {
  const open = rows.filter(b => !b.deleted_at && !b.paid_on).sort(byDue), limit = days == null ? null : addDays(today, days);
  const late = open.filter(b => b.due_on < today), now = open.filter(b => b.due_on === today), after = open.filter(b => b.due_on > today);
  const soon = limit ? after.filter(b => b.due_on <= limit) : after;
  return { late, today: now, soon, beyond: after.length - soon.length, total: sum([...late, ...now, ...soon]) };
}

/** Visão do mês: pelo vencimento (previsto = pago + em aberto) e pelos pagamentos feitos no mês (caixa). */
export function monthFlow(rows, ym, today) {
  const live = rows.filter(b => !b.deleted_at), due = live.filter(b => monthOf(b.due_on) === ym).sort(byDue);
  const paid = due.filter(b => b.paid_on), open = due.filter(b => !b.paid_on), late = open.filter(b => b.due_on < today);
  const payments = live.filter(b => b.paid_on && monthOf(b.paid_on) === ym).sort((a, b) => b.paid_on.localeCompare(a.paid_on) || a.name.localeCompare(b.name, 'pt-BR'));
  return { due, paid, open, late, payments, expected: sum(due), paidSum: sum(paid), openSum: sum(open), lateSum: sum(late), cashOut: sum(payments) };
}

// ───── repetição ─────
/** Id determinístico por série+mês: dois aparelhos que geram o mesmo mês offline produzem a MESMA linha. */
export const instanceId = (series, ym) => series.slice(0, -6) + ym.replace('-', '');

/** Linhas de uma conta nova. repeat: 'once' | 'monthly' | 'installment' (no = parcela atual, total = nº de parcelas). */
export function buildBills(base, { repeat = 'once', no = 1, total = 1 } = {}, today) {
  if (repeat === 'once') return [{ id: base.id || uuid(), ...base }];
  const series_id = uuid(), first = monthOf(base.due_on), day = Number(base.due_on.slice(8));
  const last = addMonths(monthOf(today), HORIZON), out = [];
  const count = repeat === 'installment' ? total - no + 1 : Infinity;
  for (let i = 0; i < count; i++) {
    const ym = addMonths(first, i);
    if (repeat === 'monthly' && i > 0 && ym > last) break;
    out.push({ ...base, id: i === 0 && base.id ? base.id : instanceId(series_id, ym), due_on: dateIn(ym, day), series_id, series_kind: repeat, series_day: day, ref_month: ym,
      installment_no: repeat === 'installment' ? no + i : null, installment_total: repeat === 'installment' ? total : null });
  }
  return out;
}

/** Mantém as contas mensais geradas até o horizonte e limpa sobras de séries encerradas em outro aparelho. */
export function topUp(rows, today) {
  const add = [], drop = [], last = addMonths(monthOf(today), HORIZON), by = new Map();
  for (const r of rows) if (r.series_kind === 'monthly') (by.get(r.series_id) || by.set(r.series_id, []).get(r.series_id)).push(r);
  for (const list of by.values()) {
    list.sort((a, b) => a.ref_month.localeCompare(b.ref_month));
    const end = list.find(r => r.series_ended);
    if (end) { for (const r of list) if (r.ref_month > end.ref_month && !r.deleted_at && !r.paid_on) drop.push(r.id); continue; }
    const t = [...list].reverse().find(r => !r.deleted_at) || list[list.length - 1];
    for (let ym = addMonths(list[list.length - 1].ref_month, 1); ym <= last; ym = addMonths(ym, 1))
      add.push({ id: instanceId(t.series_id, ym), group_id: t.group_id, name: t.name, amount_cents: t.amount_cents, amount_estimated: t.amount_estimated, due_on: dateIn(ym, t.series_day), category: t.category, note: t.note,
        series_id: t.series_id, series_kind: 'monthly', series_day: t.series_day, ref_month: ym, series_ended: false, installment_no: null, installment_total: null, paid_on: null, paid_cents: null, paid_by: null });
  }
  return { add, drop };
}

/** "Esta e as próximas": em aberto, da mesma série, a partir do mês da conta. */
export const following = (rows, b) => rows.filter(r => r.series_id === b.series_id && !r.deleted_at && !r.paid_on && r.ref_month >= b.ref_month);

/** Edição em série: a conta tocada recebe a data digitada; nas próximas muda só o dia, cada uma no próprio mês. */
export function seriesPatches(rows, b, patch) {
  const moved = patch.due_on !== b.due_on, day = Number(patch.due_on.slice(8)), { due_on, ...rest } = patch;
  return following(rows, b).map(r => ({ id: r.id, ...rest, ...(moved ? { due_on: r.id === b.id ? due_on : dateIn(r.ref_month, day), series_day: day } : {}) }));
}

export function dueText(b, today) {
  const d = diffDays(b.due_on, today);
  return d === 0 ? 'Vence hoje' : d === 1 ? 'Vence amanhã' : d > 1 ? `Vence em ${d} dias` : d === -1 ? 'Venceu ontem' : `Venceu há ${-d} dias`;
}

/** Lê um backup do app. Só aceita linhas de contas válidas. */
export function parseBackup(text) {
  let j; try { j = JSON.parse(text); } catch { return { error: 'O arquivo não é um backup válido.' }; }
  if (j?.app !== 'prosperity' || ![2, 3].includes(j.format) || !Array.isArray(j.bills)) return { error: 'O arquivo não é um backup desta versão do Prosperity.' };
  const id = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const rows = j.bills.filter(r => r && id.test(r.id) && typeof r.name === 'string' && r.name && Number.isSafeInteger(r.amount_cents) && r.amount_cents > 0 && validDate(r.due_on) && (!r.paid_on === !r.paid_cents));
  const groups = (Array.isArray(j.groups) ? j.groups : []).filter(g => g && id.test(g.id) && typeof g.name === 'string' && g.name && /^#[0-9a-f]{6}$/i.test(g.color));
  return { rows, groups, defaultGroup: j.default_group || null, receipts: Array.isArray(j.receipts) ? j.receipts : [], bad: j.bills.length - rows.length, at: j.exported_at };
}
