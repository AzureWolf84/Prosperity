// Formulários E7: PIN, biometria, importação (OFX/CSV), restauração de backup.
import * as db from './db.js';
import * as lock from './lock.js';
import { esc, fmtMoney } from './util.js';
import { openSheet, toast, buzz } from './ui.js';
import { opts, byName, ERR, showErr } from './forms.js';
import { parseCsv, guessColumns, csvCandidates, decodeOfx, parseOfx, parseBackup } from './io.js';

const pinField = (id, label) => `<label class="field">${label}<input id="${id}" class="pin" type="text" inputmode="numeric" autocomplete="off" maxlength="6" pattern="[0-9]*" style="-webkit-text-security:disc"></label>`;
const digits = v => String(v).replace(/\D/g, '');
const wait = r => r.wait ? `Muitas tentativas. Aguarde ${r.wait}s.` : `PIN incorreto.${r.left != null ? ` ${r.left} tentativa(s) antes do bloqueio temporário.` : ''}`;

export function pinSheet(mode, done) {
  const title = { set: 'Ativar PIN', change: 'Alterar PIN', disable: 'Desativar PIN' }[mode];
  const s = openSheet(`<h2>${title}</h2>
    ${mode !== 'set' ? pinField('p-old', 'PIN atual') : ''}
    ${mode !== 'disable' ? `${pinField('p-new', mode === 'set' ? 'Novo PIN (4 a 6 dígitos)' : 'Novo PIN')}${pinField('p-new2', 'Repita o novo PIN')}` : ''}
    ${mode === 'set' ? '<p class="muted">Sem recuperação: se esquecer o PIN, a única saída é apagar os dados deste aparelho. Exporte um backup antes (Mais › Dados).</p>' : ''}
    ${ERR}<div class="actions"><button class="btn${mode === 'disable' ? ' danger' : ''}" id="p-ok" type="button">${mode === 'disable' ? 'Desativar' : 'Salvar'}</button></div>`);
  const el = s.el, $ = q => el.querySelector(q);
  $('#p-ok').addEventListener('click', async () => {
    try {
      const old = $('#p-old') ? digits($('#p-old').value) : '', n1 = $('#p-new') ? digits($('#p-new').value) : '', n2 = $('#p-new2') ? digits($('#p-new2').value) : '';
      if (mode !== 'disable') { const e = lock.validPin(n1); if (e) return showErr(el, e, '#p-new'); if (n1 !== n2) return showErr(el, 'Os dois PINs não são iguais.', '#p-new2'); }
      if (mode === 'set') await lock.enable(n1);
      else if (mode === 'change') { const r = await lock.changePin(old, n1); if (!r.ok) return showErr(el, wait(r), '#p-old'); }
      else { const r = await lock.disable(old); if (!r.ok) return showErr(el, wait(r), '#p-old'); }
      buzz(20); s.close(); toast({ set: 'PIN ativado', change: 'PIN alterado', disable: 'PIN desativado' }[mode]); done?.();
    } catch (e) { showErr(el, e.message || 'Não foi possível salvar.'); }
  });
  return s;
}

export function forgotSheet() {
  const s = openSheet(`<h2>Esqueci o PIN</h2>
    <p>Sem conta na nuvem, não há como recuperar o PIN. Para voltar a usar o app, é preciso <b>apagar todos os dados deste aparelho</b> (contas, lançamentos, metas…). Isso não pode ser desfeito.</p>
    <label class="field">Digite APAGAR para confirmar<input id="w-c" autocomplete="off" autocapitalize="characters"></label>
    ${ERR}<div class="actions"><button class="btn danger" id="w-ok" type="button">Apagar tudo e remover o PIN</button><button class="btn ghost" data-close type="button">Cancelar</button></div>`);
  s.el.querySelector('#w-ok').addEventListener('click', async () => {
    if (s.el.querySelector('#w-c').value.trim() !== 'APAGAR') return showErr(s.el, 'Digite APAGAR (maiúsculas) para confirmar.', '#w-c');
    await lock.forgotWipe(); location.reload();
  });
  return s;
}

// ───────── Importação ─────────
const decodeText = buf => { try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1252').decode(buf); } };
const MAX = 10 * 1024 * 1024, MAX_ROWS = 5000;

/** Fluxo completo: lê o arquivo, mostra pré-visualização e só grava após confirmação. */
export async function importFile(file) {
  if (!file) return;
  if (file.size > MAX) return toast('Arquivo grande demais (máx. 10 MB).');
  const buf = await file.arrayBuffer(), name = file.name || 'arquivo', ext = (name.split('.').pop() || '').toLowerCase();
  const head = new TextDecoder('latin1').decode(buf.slice(0, 2000));
  if (ext === 'json' || /^\s*\{/.test(head)) return restoreSheet(decodeText(buf), name);
  const isOfx = /^(ofx|qfx)$/.test(ext) || /<OFX>|OFXHEADER/i.test(head);
  const accounts = (await db.list('accounts')).filter(a => !a.archived).sort(byName);
  if (!accounts.length) return openSheet(`<h2>Crie uma conta primeiro</h2><p class="muted">A importação lança tudo em uma conta.</p><p style="margin-top:16px"><a class="btn" href="#/contas" data-close>Criar conta</a></p>`);
  let csv = null, ofx = null;
  if (isOfx) { ofx = parseOfx(decodeOfx(buf)); if (!ofx.items.length && !ofx.bad.length) return toast('Nenhuma transação encontrada no OFX.'); }
  else { csv = parseCsv(decodeText(buf)); if (csv.rows.length < 2) return toast('CSV sem linhas de dados.'); if (csv.rows.length - 1 > MAX_ROWS) return toast(`CSV com mais de ${MAX_ROWS} linhas: divida o arquivo.`); }
  const header = csv?.rows[0] || [], g = csv ? guessColumns(header) : null;
  const colSel = (id, label, sel, optional) => `<label class="field">${label}<select id="${id}">${optional ? '<option value="-1">— nenhuma —</option>' : ''}${header.map((h, i) => `<option value="${i}"${i === sel ? ' selected' : ''}>${esc(h || `Coluna ${i + 1}`)}</option>`).join('')}</select></label>`;
  const s = openSheet(`<h2>Importar ${isOfx ? 'OFX' : 'CSV'}</h2><p class="muted">${esc(name)}</p>
    <label class="field">Lançar na conta<select id="i-acc">${opts(accounts, null)}</select></label>
    ${csv ? `<div class="grid2">${colSel('i-date', 'Coluna da data', g.date)}${colSel('i-amt', 'Coluna do valor', g.amount)}</div>${colSel('i-desc', 'Descrição', g.desc, true)}
      <label class="field">Como identificar receita/despesa<select id="i-mode"><option value="sign">Pelo sinal (negativo = despesa)</option><option value="expense">Tudo é despesa</option><option value="income">Tudo é receita</option>${g.type >= 0 ? '<option value="type">Pela coluna Tipo</option>' : ''}</select></label>
      ${g.type >= 0 ? colSel('i-type', 'Coluna do tipo', g.type) : ''}` : ''}
    <div id="i-prev" class="muted" aria-live="polite"></div>${ERR}
    <div class="actions"><button class="btn" id="i-go" type="button" disabled>Importar</button><button class="btn ghost" data-close type="button">Cancelar</button></div>`);
  const el = s.el, $ = q => el.querySelector(q);
  const existing = new Set((await db.list('entries', { includeDeleted: true })).map(e => e.external_id).filter(Boolean));
  let fresh = [];
  const preview = () => {
    let r;
    if (ofx) r = ofx; else {
      const cols = { date: +$('#i-date').value, amount: +$('#i-amt').value, desc: +$('#i-desc').value, type: $('#i-type') ? +$('#i-type').value : -1 };
      r = csvCandidates(csv.rows, cols, $('#i-mode').value);
    }
    fresh = r.items.filter(i => !existing.has(i.external_id));
    const dup = r.items.length - fresh.length, inc = fresh.filter(i => i.kind === 'income').reduce((t, i) => t + i.amount_cents, 0), exp = fresh.filter(i => i.kind === 'expense').reduce((t, i) => t + i.amount_cents, 0);
    $('#i-prev').innerHTML = `<p><b>${fresh.length}</b> novo(s) · ${dup} já importado(s)/removido(s) ignorado(s) · ${r.bad.length} inválido(s)</p>
      ${fresh.length ? `<p>Receitas ${esc(fmtMoney(inc))} · Despesas ${esc(fmtMoney(exp))}</p><div class="list">${fresh.slice(0, 5).map(i => `<div class="row"><div class="l"><b>${esc(i.occurred_on.split('-').reverse().join('/'))}</b><small>${esc(i.note || '—')}</small></div><span>${i.kind === 'expense' ? '−' : '+'} ${esc(fmtMoney(i.amount_cents))}</span></div>`).join('')}</div>${fresh.length > 5 ? `<p>… e mais ${fresh.length - 5}.</p>` : ''}` : ''}
      ${r.bad.length ? `<p class="late">Linhas ignoradas: ${r.bad.slice(0, 3).map(b => `${b.line} (${esc(b.why)})`).join(', ')}${r.bad.length > 3 ? '…' : ''}</p>` : ''}`;
    $('#i-go').disabled = !fresh.length; $('#i-go').textContent = fresh.length ? `Importar ${fresh.length} lançamento(s)` : 'Nada a importar';
  };
  el.addEventListener('change', e => { if (e.target.id !== 'i-acc') preview(); }); preview();
  $('#i-go').addEventListener('click', async () => {
    const acc = $('#i-acc').value; if (!acc) return showErr(el, 'Escolha a conta.', '#i-acc');
    $('#i-go').disabled = true;
    try {
      const rows = await db.putMany('entries', fresh.map(i => ({ ...i, account_id: acc, to_account_id: null, category_id: null, source: 'import' })), { action: 'import', label: `Importação de ${name}: ${fresh.length} lançamento(s)` });
      const ids = rows.map(r => r.id); buzz(25); s.close();
      toast(`${ids.length} lançamento(s) importado(s)`, { label: 'Desfazer', run: () => undoImport(ids) });
    } catch (e) { console.error(e); $('#i-go').disabled = false; showErr(el, 'Falha ao importar. Nada foi gravado.'); }
  });
}
/** Desfaz uma importação (exclusão lógica dos lançamentos que ainda estão ativos). */
export async function undoImport(ids) {
  const have = new Map((await db.list('entries')).map(e => [e.id, e])), now = new Date().toISOString();
  const live = ids.filter(id => have.has(id));
  if (live.length) await db.putMany('entries', live.map(id => ({ id, deleted_at: now })), { action: 'undo_import', label: `Importação desfeita: ${live.length} lançamento(s)` });
  toast(`${live.length} lançamento(s) removido(s)`);
}

// ───────── Restauração de backup ─────────
const T_PT = { accounts: 'contas', categories: 'categorias', cards: 'cartões', recurring_bills: 'contas fixas', debts: 'dívidas', entries: 'lançamentos', budgets: 'limites', goals: 'metas' };
export function restoreSheet(text, name) {
  const r = parseBackup(text);
  if (r.error) return openSheet(`<h2>Backup inválido</h2><p>${esc(r.error)}</p><div class="actions"><button class="btn" data-close type="button">Fechar</button></div>`);
  const total = Object.values(r.counts).reduce((a, b) => a + b, 0);
  const s = openSheet(`<h2>Restaurar backup</h2><p class="muted">${esc(name || '')}${r.exported_at ? ` · exportado em ${esc(new Date(r.exported_at).toLocaleString('pt-BR'))}` : ''}</p>
    <div class="list">${Object.entries(r.counts).filter(([, n]) => n).map(([t, n]) => `<div class="row"><div class="l"><b>${esc(T_PT[t])}</b></div><b>${n}</b></div>`).join('') || '<p class="muted">Backup vazio.</p>'}</div>
    <p class="muted">Mescla com os dados atuais: registros com o mesmo ID são substituídos pela versão do backup; os demais permanecem.</p>
    ${ERR}<div class="actions"><button class="btn" id="r-ok" type="button"${total ? '' : ' disabled'}>Restaurar ${total} registro(s)</button><button class="btn ghost" data-close type="button">Cancelar</button></div>`);
  s.el.querySelector('#r-ok').addEventListener('click', async () => {
    s.el.querySelector('#r-ok').disabled = true;
    try { for (const [t, rows] of Object.entries(r.tables)) if (rows.length) await db.putMany(t, rows, { action: 'restore', label: `Backup restaurado: ${rows.length} ${T_PT[t]}` }); buzz(25); s.close(); toast(`${total} registro(s) restaurado(s)`); }
    catch (e) { console.error(e); showErr(s.el, 'Falha ao restaurar: parte dos dados pode ter sido restaurada. É seguro tentar de novo (mesmos IDs, sem duplicar).'); s.el.querySelector('#r-ok').disabled = false; }
  });
}
