// Folhas: nova conta, edição, detalhe, pagamento e exclusão.
import * as db from './db.js';
import { esc, fmtMoney, parseMoney, todayISO } from './util.js';
import { openSheet, closeSheet, toast, buzz, ERR, showErr } from './ui.js';
import * as settings from './settings.js';
import * as B from './bills.js';
import * as R from './receipts.js';
import { icon, groupIcon } from './icons.js';

export const fmtD = iso => iso.split('-').reverse().join('/');
const money = c => esc(fmtMoney(c, { hide: settings.get().hide }));
const raw = c => (c / 100).toFixed(2).replace('.', ',');
const members = async () => (await db.kvGet('members')) || [];
const MAX = 99_999_999_999;

/** Grupo selecionado neste aparelho (cai no primeiro se o escolhido não existe mais). */
export const currentGroup = gs => gs.find(g => g.id === settings.get().group) || gs[0];

// ───── grupo ─────
export async function groupSheet(g = null) {
  const gs = await db.groups(), used = new Set(gs.map(x => x.color)); let color = g?.color || B.GROUP_COLORS.find(c => !used.has(c)) || B.GROUP_COLORS[0];
  const s = openSheet(`<h2>${g ? 'Editar grupo' : 'Novo grupo de contas'}</h2>${g ? '' : '<p class="muted">Contas, totais e fluxo separados. Todos da família veem todos os grupos.</p>'}
    <label class="field">Nome<input id="g-name" maxlength="30" autocomplete="off" value="${esc(g?.name || '')}" placeholder="Ex.: Mãe"></label>
    <div class="field">Cor<div class="swatches" role="radiogroup" id="g-col">${B.GROUP_COLORS.map((c, i) => `<button type="button" role="radio" aria-label="Cor ${i + 1}" data-v="${c}" aria-checked="${c === color}" style="background:${c}"></button>`).join('')}</div></div>
    ${ERR}<div class="actions"><button class="btn" id="g-save" type="button">Salvar</button>${g && gs.length > 1 ? '<button class="btn danger" id="g-del" type="button">Excluir</button>' : '<button class="btn ghost" data-close type="button">Cancelar</button>'}</div>`);
  const el = s.el, $ = q => el.querySelector(q);
  $('#g-col').addEventListener('click', e => { const t = e.target.closest('button'); if (!t) return; color = t.dataset.v; $('#g-col').querySelectorAll('button').forEach(x => x.setAttribute('aria-checked', String(x === t))); });
  $('#g-save').addEventListener('click', async () => {
    const name = $('#g-name').value.trim(); if (!name) return showErr(el, 'Informe o nome do grupo.', '#g-name');
    if (gs.some(x => x.id !== g?.id && x.name.toLowerCase() === name.toLowerCase())) return showErr(el, 'Já existe um grupo com esse nome.', '#g-name');
    const row = await db.put('bill_groups', { ...(g ? { id: g.id } : {}), name, color }); s.close(); buzz(20);
    if (!g) settings.set({ group: row.id });
    toast(g ? 'Grupo atualizado' : 'Grupo criado'); window.prosperity.navigate({ static: true });
  });
  $('#g-del')?.addEventListener('click', async () => {
    const n = (await db.list('bills')).filter(b => b.group_id === g.id).length;
    if (n) return showErr(el, `Este grupo tem ${n} conta(s), incluindo as pagas. Mova ou exclua antes.`);
    s.close(); await change([{ id: g.id, deleted_at: new Date().toISOString() }], 'Grupo excluído', 'bill_groups');
  });
}

/** Desfazer = regravar os valores anteriores só dos campos alterados. */
const snapshot = (rows, patches) => { const m = new Map(rows.map(r => [r.id, r])); return patches.map(p => ({ id: p.id, ...Object.fromEntries(Object.keys(p).filter(k => k !== 'id').map(k => [k, m.get(p.id)?.[k] ?? null])) })); };
async function change(patches, msg, table = 'bills') {
  const back = snapshot(await db.list(table, { includeDeleted: true }), patches);
  await db.putMany(table, patches); buzz(20);
  toast(msg, { label: 'Desfazer', run: () => db.putMany(table, back) });
}

// ───── nova / editar ─────
const QUICK = [['Luz', 'bulb', '#ffd34d', 'Água, luz e gás'], ['Aluguel', 'house', '#ff9f43', 'Moradia'], ['Cartão', 'card', '#f5b041', 'Cartão'], ['Internet', 'globe', '#35c6f4', 'Internet e telefone'], ['Carro', 'car', '#ff6b7d', 'Transporte']];
export async function billSheet(b = null) {
  const gs = await db.groups(), gid = b?.group_id || currentGroup(gs).id;
  const today = todayISO(), single = !b?.series_id, rep = b?.series_kind || 'once';
  const REP = [['once', 'Única', 'repeat'], ['monthly', 'Mensal', 'calendar'], ['installment', 'Parcelada', 'calplus']];
  const s = openSheet(`<div class="grab" aria-hidden="true"></div><div class="between nhead"><h2>${b ? 'Editar conta' : 'Nova conta'}</h2><button type="button" class="round" data-close aria-label="Fechar">${icon('x')}</button></div>
    <div class="field"><span class="h">Selecione o grupo</span><div class="gcards" role="group" id="b-grp">${gs.map((g, i) => `<button type="button" class="gcard" data-v="${esc(g.id)}" aria-pressed="${g.id === gid}" style="--g:${g.color}">${groupIcon(g, i)}<span>${esc(g.name)}</span><i class="ok">${icon('check')}</i></button>`).join('')}</div></div>
    <div class="field"><span class="h">O que você vai pagar?</span>${b ? '' : `<div class="quick" id="b-quick">${QUICK.map(([n, ic, c], i) => `<button type="button" data-q="${i}" style="--c:${c}">${icon(ic)}${n}</button>`).join('')}</div>`}
      <input id="b-name" maxlength="80" autocomplete="off" value="${esc(b?.name || '')}" placeholder="Ex.: Aluguel do apartamento" aria-label="Nome da conta"></div>
    <div class="grid2">
      <label class="field vbox"><span class="top-l"><span id="b-al">Valor</span></span><span class="money-in">R$<input id="b-amt" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${b ? raw(b.amount_cents) : ''}"></span></label>
      <label class="field vbox"><span class="top-l">Vencimento ${icon('calendar')}</span><span class="datev"><b id="b-due-t"></b><input id="b-due" type="date" value="${b?.due_on || today}"></span><span class="hoje" id="b-hoje" hidden>Hoje</span></label></div>
    ${single ? `<div class="field"><span class="h">Frequência de repetição</span><div class="freq" role="group" id="b-rep">${REP.map(([v, t, ic]) => `<button type="button" data-v="${v}" aria-pressed="${v === 'once'}">${icon(ic)}<span>${t}</span></button>`).join('')}</div></div>
    <div class="grid2" id="b-inst" hidden><label class="field">Parcela atual<input id="b-no" inputmode="numeric" maxlength="3" value="1"></label><label class="field">Total de parcelas<input id="b-tot" inputmode="numeric" maxlength="3" placeholder="12"></label></div>` : ''}
    <div class="row inline" id="b-est-row"${rep === 'monthly' ? '' : ' hidden'}><div class="l"><b>O valor varia</b><small>Luz, água: o app pede o valor ao pagar</small></div><label class="switch"><input type="checkbox" id="b-est"${b?.amount_estimated ? ' checked' : ''} aria-label="O valor varia"><i></i></label></div>
    <div class="field"><span class="h">Categoria e anotações</span><select id="b-cat" class="pillsel" aria-label="Categoria"><option value="">Sem categoria</option>${B.CATEGORIES.map(([c]) => `<option${b?.category === c ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <label class="notebox">Anotação:<input id="b-note" maxlength="300" autocomplete="off" value="${esc(b?.note || '')}"></label></div>
    ${!single && !b.paid_on ? `<div class="field">Aplicar em<div class="seg full" role="group" id="b-scope"><button type="button" data-v="one" aria-pressed="true">Só esta</button><button type="button" data-v="all" aria-pressed="false">Esta e as próximas</button></div></div>` : ''}
    <div class="foot-cta">${ERR}<button class="btn cta" id="b-save" type="button">${icon('checkc')} ${b ? 'Salvar alterações' : 'Adicionar conta'}</button></div><button class="linkbtn cancel" data-close type="button">Cancelar</button>`);
  s.el.classList.add('billform');
  const paintDue = () => { const v = s.el.querySelector('#b-due').value; s.el.querySelector('#b-due-t').textContent = v ? fmtD(v) : 'Escolher'; s.el.querySelector('#b-hoje').hidden = v !== today; };
  paintDue(); ['input', 'change'].forEach(ev => s.el.querySelector('#b-due').addEventListener(ev, paintDue));
  s.el.querySelector('#b-due').addEventListener('click', e => { try { e.target.showPicker?.(); } catch { /* navegador sem showPicker */ } });
  s.el.querySelector('#b-quick')?.addEventListener('click', e => { const t = e.target.closest('button'); if (!t) return; const [n, , , cat] = QUICK[t.dataset.q]; const name = s.el.querySelector('#b-name'); name.value = n; s.el.querySelector('#b-cat').value = cat;
    s.el.querySelectorAll('#b-quick button').forEach(x => x.setAttribute('aria-pressed', String(x === t))); });
  if (!b) s.el.querySelector('#b-name').blur();
  const el = s.el, $ = q => el.querySelector(q);
  let repeat = rep, scope = 'one', group_id = gid;
  const seg = (id, fn) => $(id)?.addEventListener('click', e => { const t = e.target.closest('button'); if (!t) return; $(id).querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === t))); fn(t.dataset.v); });
  seg('#b-rep', v => { repeat = v; $('#b-inst').hidden = v !== 'installment'; $('#b-est-row').hidden = v !== 'monthly'; $('#b-al').textContent = v === 'installment' ? 'Valor da parcela' : 'Valor'; });
  seg('#b-grp', v => { group_id = v; });
  seg('#b-scope', v => { scope = v; });
  $('#b-save').addEventListener('click', async () => {
    const name = $('#b-name').value.trim(), cents = parseMoney($('#b-amt').value), due = $('#b-due').value;
    if (!name) return showErr(el, 'Informe o nome da conta.', '#b-name');
    if (cents == null || cents <= 0) return showErr(el, 'Informe um valor maior que zero (ex.: 125,90).', '#b-amt');
    if (cents > MAX) return showErr(el, 'Valor alto demais.', '#b-amt');
    if (!B.validDate(due)) return showErr(el, 'Informe o vencimento.', '#b-due');
    if (due !== b?.due_on && Math.abs(B.diffDays(due, today)) > 3660) return showErr(el, 'Confira o ano do vencimento.', '#b-due');
    let no = 1, total = 1;
    if (single && repeat === 'installment') {
      no = Number($('#b-no').value); total = Number($('#b-tot').value);
      if (!Number.isInteger(total) || total < 2 || total > 480) return showErr(el, 'O total de parcelas vai de 2 a 480.', '#b-tot');
      if (!Number.isInteger(no) || no < 1 || no > total) return showErr(el, 'A parcela atual vai de 1 até o total.', '#b-no');
    }
    const base = { group_id, name, amount_cents: cents, amount_estimated: repeat === 'monthly' && $('#b-est').checked, due_on: due, category: $('#b-cat').value || null, note: $('#b-note').value.trim() || null };
    $('#b-save').disabled = true;
    try {
      if (single) {
        const rows = B.buildBills({ ...(b ? { id: b.id } : {}), ...base }, { repeat, no, total }, today);
        await db.putMany('bills', rows); buzz(20); s.close();
        toast(b ? 'Conta atualizada' : rows.length === 1 ? 'Conta salva' : repeat === 'monthly' ? 'Conta mensal salva' : `${rows.length} parcelas salvas`);
      } else {
        const patches = scope === 'all' ? B.seriesPatches(await db.list('bills'), b, base) : [{ id: b.id, ...base }];
        s.close(); await change(patches, scope === 'all' ? `${patches.length} conta(s) atualizada(s)` : 'Conta atualizada');
      }
    } catch (e) { console.error(e); $('#b-save') && ($('#b-save').disabled = false); toast('Não foi possível salvar.'); }
  });
}

// ───── detalhe ─────
export async function detailSheet(id) {
  const b = await db.get('bills', id); if (!b || b.deleted_at) return;
  const today = todayISO(), grp = (await db.groups()), who = (await members()).find(m => m.user_id === b.paid_by)?.display_name;
  const line = (l, v) => v ? `<div class="row"><div class="l"><small>${l}</small></div><b>${v}</b></div>` : '';
  const rc = await R.receiptsOf(id);
  const s = openSheet(`<h2>${esc(b.name)}</h2>
    <p class="big">${money(B.valueOf(b))}</p><p class="muted">${b.paid_on ? `Paga em ${fmtD(b.paid_on)}${who ? ` por ${esc(who)}` : ''}` : esc(B.dueText(b, today))}</p>
    <div class="list flush">${grp.length > 1 ? line('Grupo', esc(grp.find(g => g.id === b.group_id)?.name || '')) : ''}${line('Vencimento', fmtD(b.due_on))}
      ${b.paid_on && b.paid_cents !== b.amount_cents ? line('Valor previsto', money(b.amount_cents)) : ''}
      ${line('Repetição', b.series_kind === 'monthly' ? `Mensal, dia ${b.series_day}` : b.series_kind ? `Parcela ${b.installment_no} de ${b.installment_total}` : '')}
      ${line('Categoria', esc(b.category || ''))}${line('Observação', esc(b.note || ''))}</div>
    ${b.paid_on || rc.length ? `<div class="rc"><b>Comprovantes</b><div class="rc-l">${rc.map((r, i) => `<button type="button" class="btn ghost sm" data-rc="${esc(r.id)}">${r.mime === 'application/pdf' ? 'PDF' : 'Imagem'} ${i + 1}</button>`).join('')}
      ${b.paid_on && rc.length < R.MAX_PER_BILL ? '<button type="button" class="btn sm" id="d-rc">Anexar</button>' : ''}</div><input type="file" id="d-file" accept="${R.ACCEPT}" multiple hidden></div>` : ''}
    <div class="actions">${b.paid_on ? '<button class="btn ghost" id="d-un" type="button">Desfazer pagamento</button>' : '<button class="btn" id="d-pay" type="button">Pagar</button>'}</div>
    <div class="actions"><button class="btn ghost" id="d-ed" type="button">Editar</button><button class="btn danger" id="d-del" type="button">Excluir</button></div>`);
  const $ = q => s.el.querySelector(q);
  $('#d-rc')?.addEventListener('click', () => $('#d-file').click());
  $('#d-file')?.addEventListener('change', async e => { const f = [...e.target.files]; if (!f.length) return; $('#d-rc').disabled = true; await R.attach(id, f); if (s.el.isConnected) { const m = document.querySelector('#toast').innerHTML; await detailSheet(id); document.querySelector('#toast').innerHTML = m; } });
  s.el.querySelectorAll('[data-rc]').forEach(x => x.addEventListener('click', () => R.viewReceipt(x.dataset.rc, () => detailSheet(id))));
  $('#d-pay')?.addEventListener('click', () => paySheet(b));
  $('#d-un')?.addEventListener('click', async () => { s.close(); await change([{ id: b.id, paid_on: null, paid_cents: null, paid_by: null }], 'Pagamento desfeito'); });
  $('#d-ed').addEventListener('click', () => billSheet(b));
  $('#d-del').addEventListener('click', () => deleteBill(b));
}

// ───── pagamento ─────
/** Um toque: paga hoje, pelo valor da conta. Valor variável abre a confirmação. */
export async function quickPay(id) {
  const b = await db.get('bills', id); if (!b || b.deleted_at || b.paid_on) return;
  if (b.amount_estimated) return paySheet(b);
  const { user_id } = await db.getContext();
  await change([{ id, paid_on: todayISO(), paid_cents: b.amount_cents, paid_by: user_id }], `${b.name}: paga`);
}
export async function paySheet(b) {
  const [ctx, mem] = [await db.getContext(), await members()], today = todayISO();
  const s = openSheet(`<h2>Pagar ${esc(b.name)}</h2><p class="muted">${esc(B.dueText(b, today))} · ${fmtD(b.due_on)}</p>
    <div class="grid2"><label class="field">Valor pago<input id="p-amt" inputmode="decimal" autocomplete="off" value="${raw(b.amount_cents)}"></label>
      <label class="field">Data do pagamento<input id="p-on" type="date" max="${today}" value="${today}"></label></div>
    ${mem.length > 1 ? `<label class="field">Quem pagou<select id="p-by">${mem.map(m => `<option value="${esc(m.user_id)}"${m.user_id === ctx.user_id ? ' selected' : ''}>${esc(m.display_name)}</option>`).join('')}</select></label>` : ''}
    <label class="field">Comprovante (opcional, imagem ou PDF)<input id="p-file" type="file" accept="${R.ACCEPT}" multiple></label>
    ${ERR}<div class="actions"><button class="btn" id="p-ok" type="button">Confirmar pagamento</button><button class="btn ghost" data-close type="button">Cancelar</button></div>`);
  const el = s.el, $ = q => el.querySelector(q);
  if (b.amount_estimated) { $('#p-amt').focus(); $('#p-amt').select(); }
  $('#p-ok').addEventListener('click', async () => {
    const cents = parseMoney($('#p-amt').value), on = $('#p-on').value;
    if (cents == null || cents <= 0 || cents > MAX) return showErr(el, 'Informe o valor pago (ex.: 125,90).', '#p-amt');
    if (!B.validDate(on) || on > todayISO()) return showErr(el, 'A data do pagamento não pode ser futura.', '#p-on');
    const by = $('#p-by')?.value || ctx.user_id, files = [...$('#p-file').files]; s.close();
    await change([{ id: b.id, paid_on: on, paid_cents: cents, paid_by: by }], `${b.name}: paga`);
    if (files.length) await R.attach(b.id, files);
  });
}

// ───── exclusão ─────
async function deleteBill(b) {
  const now = new Date().toISOString(), next = b.series_id && !b.paid_on ? B.following(await db.list('bills'), b) : [];
  const one = () => change([{ id: b.id, deleted_at: now }], 'Conta excluída');
  if (!b.series_id || b.paid_on) { closeSheet(); return one(); }
  const s = openSheet(`<h2>Excluir ${esc(b.name)}</h2><p class="muted">Esta conta se repete. As já pagas não são afetadas.</p>
    <div class="actions"><button class="btn danger" id="x-one" type="button">Só esta</button><button class="btn danger" id="x-all" type="button">Esta e as próximas</button></div>
    <div class="actions"><button class="btn ghost" data-close type="button">Cancelar</button></div>`);
  s.el.querySelector('#x-one').addEventListener('click', () => { s.close(); one(); });
  s.el.querySelector('#x-all').addEventListener('click', () => { s.close(); change(next.map(r => ({ id: r.id, deleted_at: now, series_ended: true })), `${next.length} conta(s) excluída(s)`); });
}
