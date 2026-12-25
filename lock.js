// Bloqueio do app: PIN (PBKDF2-SHA256) + biometria opcional (WebAuthn de plataforma).
// ATENÇÃO (modelo de ameaça): é um bloqueio de INTERFACE. Não criptografa os dados no aparelho; protege contra quem pega o celular
// desbloqueado/em segundo plano. Não protege contra quem inspeciona o armazenamento do navegador.
import * as db from './db.js';

const KEY = 'lock', FLAG = 'prosperity.lock', ITER = 150_000, MAX_FREE = 5;
const te = new TextEncoder(), root = document.documentElement;
const b64 = u => btoa(String.fromCharCode(...u)), unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const $ = id => document.getElementById(id);
let rec = null, hiddenAt = 0, bound = false;

async function derive(pin, salt, iter) {
  const k = await crypto.subtle.importKey('raw', te.encode(pin), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, k, 256));
}
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; };
const save = r => { rec = r; return db.kvSet(KEY, r); };
const setFlag = on => { try { on ? localStorage.setItem(FLAG, '1') : localStorage.removeItem(FLAG); } catch { /* sem localStorage */ } };

/** PIN fraco: repetido (1111) ou sequência (1234, 4321). */
export function weakPin(pin) {
  if (/^(\d)\1+$/.test(pin)) return 'PIN com todos os dígitos iguais é fraco demais.';
  const d = [...pin].map(Number);
  if (d.every((x, i) => i === 0 || x === d[i - 1] + 1) || d.every((x, i) => i === 0 || x === d[i - 1] - 1)) return 'PIN em sequência (ex.: 1234) é fraco demais.';
  return null;
}
export const validPin = pin => /^\d{4,6}$/.test(pin) ? weakPin(pin) : 'Use de 4 a 6 dígitos.';

export const isEnabled = () => !!rec;
export const isLocked = () => root.classList.contains('locked');
export const graceSeconds = () => rec?.grace ?? 60;
export const hasBiometric = () => !!rec?.bio;
export const bioSupported = async () => { try { return !!(window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); } catch { return false; } };

export async function enable(pin) {
  const e = validPin(pin); if (e) throw new Error(e);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  await save({ v: 1, salt: b64(salt), hash: b64(await derive(pin, salt, ITER)), iter: ITER, len: pin.length, grace: 60, bio: null, fails: 0, until: 0 });
  setFlag(true);
}
/** { ok, wait } — wait = segundos de espera restantes quando em atraso progressivo. */
export async function verify(pin) {
  if (!rec) return { ok: true };
  const now = Date.now();
  if (rec.until > now) return { ok: false, wait: Math.ceil((rec.until - now) / 1000) };
  const ok = same(await derive(pin, unb64(rec.salt), rec.iter), unb64(rec.hash));
  if (ok) { if (rec.fails || rec.until) await save({ ...rec, fails: 0, until: 0 }); return { ok: true }; }
  const fails = rec.fails + 1, delay = fails >= MAX_FREE ? Math.min(900, 30 * 2 ** (fails - MAX_FREE)) : 0;
  await save({ ...rec, fails, until: delay ? Date.now() + delay * 1000 : 0 });
  return { ok: false, left: Math.max(0, MAX_FREE - fails), wait: delay };
}
export async function disable(pin) { const r = await verify(pin); if (!r.ok) return r; await db.kvSet(KEY, null); rec = null; setFlag(false); root.classList.remove('locked', 'soft'); return r; }
export async function changePin(oldPin, newPin) {
  const e = validPin(newPin); if (e) throw new Error(e);
  const r = await verify(oldPin); if (!r.ok) return r;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  await save({ ...rec, salt: b64(salt), hash: b64(await derive(newPin, salt, ITER)), iter: ITER, len: newPin.length, fails: 0, until: 0 });
  return { ok: true };
}
export const setGrace = s => save({ ...rec, grace: s });

// ───── biometria (WebAuthn de plataforma, verificação de usuário obrigatória) ─────
const challenge = () => crypto.getRandomValues(new Uint8Array(32));
export async function enrollBiometric() {
  const cred = await navigator.credentials.create({ publicKey: {
    challenge: challenge(), rp: { name: 'Prosperity' }, user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'prosperity-local', displayName: 'Prosperity' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], timeout: 60_000, attestation: 'none',
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' } } });
  if (!cred) throw new Error('Cadastro cancelado.');
  await save({ ...rec, bio: { id: b64(new Uint8Array(cred.rawId)) } });
}
export const removeBiometric = () => save({ ...rec, bio: null });
async function bioCheck() {
  const a = await navigator.credentials.get({ publicKey: { challenge: challenge(), timeout: 60_000, userVerification: 'required', allowCredentials: [{ type: 'public-key', id: unb64(rec.bio.id) }] } });
  const flags = new Uint8Array(a.response.authenticatorData)[32];
  return !!(flags & 0x04);   // bit UV: o aparelho verificou digital/rosto/PIN do sistema
}

// ───── tela de bloqueio ─────
function showErr(m) { $('lock-err').textContent = m || ''; }
let timer = 0;
function paintWait() {
  clearInterval(timer);
  const tick = () => { const s = Math.ceil(((rec?.until || 0) - Date.now()) / 1000); if (s > 0) { showErr(`Muitas tentativas. Aguarde ${s}s.`); $('lock-pin').disabled = true; } else { clearInterval(timer); $('lock-pin').disabled = false; if (/Aguarde/.test($('lock-err').textContent)) showErr(''); } };
  tick(); if ((rec?.until || 0) > Date.now()) timer = setInterval(tick, 1000);
}
function unlock() { root.classList.remove('locked', 'soft'); $('lock-pin').value = ''; showErr(''); clearInterval(timer); }
export async function lockNow() {
  if (!rec) return;
  root.classList.remove('soft'); root.classList.add('locked');
  $('lock-bio').hidden = !rec.bio; $('lock-pin').value = ''; paintWait();
  if (!$('lock-pin').disabled) $('lock-pin').focus();
}
async function tryBio() {
  if (!rec?.bio) return;
  try { if (await bioCheck()) { await save({ ...rec, fails: 0, until: 0 }); unlock(); } } catch { /* cancelado: segue no PIN */ }
}
async function submit() {
  const pin = $('lock-pin').value; if (!pin) return;
  const r = await verify(pin);
  if (r.ok) return unlock();
  $('lock-pin').value = '';
  if (r.wait) paintWait(); else showErr(r.left === 1 ? 'PIN incorreto. Resta 1 tentativa antes do bloqueio temporário.' : `PIN incorreto. ${r.left} tentativas antes do bloqueio temporário.`);
}

/** Chamar no boot, depois que o IndexedDB abriu. */
export async function init({ onForgot } = {}) {
  rec = (await db.kvGet(KEY)) || null;
  setFlag(!!rec);
  if (!bound) {
    bound = true;
    $('lock-f').addEventListener('submit', e => { e.preventDefault(); submit(); });
    $('lock-pin').addEventListener('input', () => { if (rec && $('lock-pin').value.length === rec.len) submit(); });
    $('lock-bio').addEventListener('click', tryBio);
    $('lock-forgot').addEventListener('click', () => onForgot?.());
    document.addEventListener('visibilitychange', () => {
      if (!rec) return;
      if (document.visibilityState === 'hidden') { if (!isLocked()) { hiddenAt = Date.now(); root.classList.add('locked', 'soft'); } return; }
      if (!root.classList.contains('soft')) return;
      if (Date.now() - hiddenAt < graceSeconds() * 1000) root.classList.remove('locked', 'soft'); else { lockNow(); tryBio(); }
    });
  }
  if (rec) { await lockNow(); tryBio(); } else root.classList.remove('locked', 'soft');
}
/** Apaga os dados locais, remove o bloqueio e ENCERRA a sessão: sem isso, o app reabriria já baixando os dados da família, sem PIN. */
export async function forgotWipe() { try { localStorage.removeItem('prosperity.auth'); } catch { /* sem localStorage */ } await db.wipeAll(); rec = null; setFlag(false); unlock(); }
