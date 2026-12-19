// E8a — tela "Conta e família". Sem nuvem configurada, o app segue local e esta tela só oferece entrar.
import { esc } from './util.js';
import { toast, buzz } from './ui.js';
import * as auth from './auth.js';

const fmtDate = iso => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });

export async function accountRender(el) {
  if (!navigator.onLine) {
    el.innerHTML = `<section class="glass card"><p>Você está sem conexão. A conta e a família só podem ser acessadas online. Seus dados continuam salvos neste aparelho.</p></section>`;
    return;
  }
  let s = null, m = null, err = '';
  try { s = await auth.session(); if (s) m = await auth.membership(); }
  catch (e) { err = auth.friendly(e); }
  if (err) { el.innerHTML = `<section class="glass card"><p class="err" role="alert">${esc(err)}</p></section>`; return; }

  if (!s) return renderLogin(el);
  if (!m) return renderJoinOrCreate(el, s);
  return renderMember(el, s, m);
}

function renderLogin(el, msg = '') {
  el.innerHTML = `
    <section class="glass card">
      <h2 style="margin-top:0">Entrar</h2>
      <p class="muted">Use sua conta para sincronizar a família. Sem conta, o app segue só neste aparelho.</p>
      <form id="a-form" novalidate>
        <label class="field">E-mail<input id="a-mail" type="email" autocomplete="email" required></label>
        <label class="field">Senha (mínimo 8)<input id="a-pass" type="password" autocomplete="current-password" minlength="8" required></label>
        <p class="err" id="a-err" role="alert">${esc(msg)}</p>
        <div class="actions">
          <button class="btn" id="a-in" type="submit">Entrar</button>
          <button class="btn ghost" id="a-up" type="button">Criar conta</button>
        </div>
        <button class="linkbtn" id="a-reset" type="button">Esqueci a senha</button>
      </form>
    </section>`;
  const get = () => ({ email: el.querySelector('#a-mail').value.trim(), pass: el.querySelector('#a-pass').value });
  const fail = t => { el.querySelector('#a-err').textContent = t; };
  const valid = ({ email, pass }) => {
    if (!/^\S+@\S+\.\S+$/.test(email)) return fail('Informe um e-mail válido.'), false;
    if (pass.length < 8) return fail('A senha precisa ter pelo menos 8 caracteres.'), false;
    return true;
  };
  el.querySelector('#a-form').addEventListener('submit', async e => {
    e.preventDefault(); const v = get(); if (!valid(v)) return;
    try { await auth.signIn(v.email, v.pass); buzz(15); window.prosperity?.navigate({ static: true }); }
    catch (x) { fail(auth.friendly(x)); }
  });
  el.querySelector('#a-up').addEventListener('click', async () => {
    const v = get(); if (!valid(v)) return;
    try {
      const d = await auth.signUp(v.email, v.pass);
      if (!d.session) return fail('Conta criada. Confirme seu e-mail e depois entre.');
      buzz(15); window.prosperity?.navigate({ static: true });
    } catch (x) { fail(auth.friendly(x)); }
  });
  el.querySelector('#a-reset').addEventListener('click', async () => {
    const email = el.querySelector('#a-mail').value.trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) return fail('Digite seu e-mail acima e toque em "Esqueci a senha".');
    try { await auth.resetPassword(email); toast('Se o e-mail existir, você receberá o link de redefinição.'); }
    catch (x) { fail(auth.friendly(x)); }
  });
}

function renderJoinOrCreate(el, s) {
  el.innerHTML = `
    <section class="glass card">
      <h2 style="margin-top:0">Sua família</h2>
      <p class="muted">Você ainda não faz parte de uma família. Crie uma ou entre com o código de convite do administrador.</p>
      <form id="j-create" class="stack">
        <h3>Criar família</h3>
        <label class="field">Nome da família<input id="c-name" maxlength="80" required></label>
        <label class="field">Seu nome<input id="c-me" maxlength="60" required></label>
        <div class="actions"><button class="btn" type="submit">Criar família</button></div>
      </form>
      <form id="j-join" class="stack">
        <h3>Entrar com convite</h3>
        <label class="field">Código (8 caracteres)<input id="j-code" maxlength="12" autocapitalize="characters" required></label>
        <label class="field">Seu nome<input id="j-me" maxlength="60" required></label>
        <p class="err" id="j-err" role="alert"></p>
        <div class="actions"><button class="btn" type="submit">Entrar</button></div>
      </form>
      <button class="linkbtn" id="a-out" type="button">Sair desta conta</button>
    </section>`;
  el.querySelector('#j-create').addEventListener('submit', async e => {
    e.preventDefault();
    const name = el.querySelector('#c-name').value.trim(), me = el.querySelector('#c-me').value.trim();
    if (!name || !me) return;
    try { await auth.createFamily(name, me); buzz(15); toast('Família criada.'); window.prosperity?.navigate({ static: true }); }
    catch (x) { toast(auth.friendly(x)); }
  });
  el.querySelector('#j-join').addEventListener('submit', async e => {
    e.preventDefault();
    const code = el.querySelector('#j-code').value, me = el.querySelector('#j-me').value.trim();
    if (!code.trim() || !me) return;
    try {
      const fid = await auth.joinFamily(code, me);
      if (!fid) return (el.querySelector('#j-err').textContent = 'Código inválido ou expirado.');
      buzz(15); toast('Você entrou na família.'); window.prosperity?.navigate({ static: true });
    } catch (x) { el.querySelector('#j-err').textContent = auth.friendly(x); }
  });
  el.querySelector('#a-out').addEventListener('click', async () => { await auth.signOut(); window.prosperity?.navigate({ static: true }); });
}

async function renderMember(el, s, m) {
  let inviteHtml = '';
  if (m.role === 'admin') {
    inviteHtml = `
      <h3>Convidar membro</h3>
      <p class="muted">O código vale 48 horas e substitui o anterior. Quem entrar com ele passa a ser membro.</p>
      <div id="inv-out" aria-live="polite"></div>
      <div class="actions"><button class="btn" id="inv-new" type="button">Gerar código</button></div>`;
  }
  el.innerHTML = `
    <section class="glass card">
      <h2 style="margin-top:0">${esc(m.family_name)}</h2>
      <p class="muted">Você é ${m.role === 'admin' ? 'administrador' : 'membro'} · ${esc(m.display_name)}</p>
      <p class="muted">Conectado como ${esc(s.user.email || '')}</p>
      ${inviteHtml}
      <div class="actions"><button class="btn ghost" id="a-out" type="button">Sair desta conta</button></div>
    </section>`;
  el.querySelector('#a-out').addEventListener('click', async () => { await auth.signOut(); window.prosperity?.navigate({ static: true }); });
  el.querySelector('#inv-new')?.addEventListener('click', async () => {
    try {
      const inv = await auth.createInvite();
      el.querySelector('#inv-out').innerHTML = `<p><b style="font-size:1.6rem;letter-spacing:.2em">${esc(inv.code)}</b></p><p class="muted">Válido até ${esc(fmtDate(inv.valid_until))}</p>`;
      buzz(10);
    } catch (x) { toast(auth.friendly(x)); }
  });
}
