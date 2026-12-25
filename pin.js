// Folhas de PIN: ativar, alterar, desativar e esqueci.
import * as lock from './lock.js';
import { openSheet, toast, buzz, ERR, showErr } from './ui.js';

const pinField = (id, label) => `<label class="field">${label}<input id="${id}" class="pin" type="text" inputmode="numeric" autocomplete="off" maxlength="6" pattern="[0-9]*" style="-webkit-text-security:disc"></label>`;
const digits = v => String(v).replace(/\D/g, '');
const wait = r => r.wait ? `Muitas tentativas. Aguarde ${r.wait}s.` : `PIN incorreto.${r.left != null ? ` ${r.left} tentativa(s) antes do bloqueio temporário.` : ''}`;

export function pinSheet(mode, done) {
  const title = { set: 'Ativar PIN', change: 'Alterar PIN', disable: 'Desativar PIN' }[mode];
  const s = openSheet(`<h2>${title}</h2>
    ${mode !== 'set' ? pinField('p-old', 'PIN atual') : ''}
    ${mode !== 'disable' ? `${pinField('p-new', mode === 'set' ? 'Novo PIN (4 a 6 dígitos)' : 'Novo PIN')}${pinField('p-new2', 'Repita o novo PIN')}` : ''}
    ${mode === 'set' ? '<p class="muted">Sem recuperação: se esquecer o PIN, a única saída é apagar os dados deste aparelho. Se usa a conta da família, basta entrar de novo; se não usa, exporte um backup antes (Ajustes).</p>' : ''}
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
    <p>Não há como recuperar o PIN. Para voltar a usar o app, é preciso <b>apagar os dados deste aparelho</b> e sair da conta. O que já foi sincronizado com a família volta quando você entrar de novo; o que não foi, se perde.</p>
    <label class="field">Digite APAGAR para confirmar<input id="w-c" autocomplete="off" autocapitalize="characters"></label>
    ${ERR}<div class="actions"><button class="btn danger" id="w-ok" type="button">Apagar tudo e remover o PIN</button><button class="btn ghost" data-close type="button">Cancelar</button></div>`);
  s.el.querySelector('#w-ok').addEventListener('click', async () => {
    if (s.el.querySelector('#w-c').value.trim() !== 'APAGAR') return showErr(s.el, 'Digite APAGAR (maiúsculas) para confirmar.', '#w-c');
    await lock.forgotWipe(); location.reload();
  });
  return s;
}


export function wipeSheet() {
  const s = openSheet(`<h2>Apagar deste aparelho</h2><p>As contas e o PIN serão apagados daqui e você sairá da conta. Alterações ainda não sincronizadas se perdem.</p>
    <div class="actions"><button class="btn danger" id="w-ok" type="button">Apagar</button><button class="btn ghost" data-close type="button">Cancelar</button></div>`);
  s.el.querySelector('#w-ok').addEventListener('click', async () => { await lock.forgotWipe(); location.reload(); });
  return s;
}
