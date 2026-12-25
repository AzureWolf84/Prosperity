// E8a — autenticação e família (Supabase). O app continua funcionando sem nuvem:
// o SDK só é carregado quando o usuário abre a tela Conta (arquivo vendorizado na raiz, sem CDN).
export const SUPABASE_URL = 'https://dhtnoavslucsexzhnsud.supabase.co';
// Chave PUBLICÁVEL (feita para o navegador). A segurança vem do RLS e das RPCs, não desta chave.
export const SUPABASE_KEY = 'sb_publishable_fHd0MlvolJ-y_oaim7df8A_pV1ztfQE';
const SDK_SRC = 'supabase-js-2.47.10.umd.js'; // vendorizado: sem CDN externo, funciona offline após o 1º uso

let client = null, sdkLoading = null;
function loadSdk() {
  if (window.supabase?.createClient) return Promise.resolve(window.supabase);
  return sdkLoading ||= new Promise((ok, fail) => {
    const sc = document.createElement('script');
    sc.src = SDK_SRC; sc.async = true;
    sc.onload = () => window.supabase?.createClient ? ok(window.supabase) : fail(new Error('sdk'));
    sc.onerror = () => { sdkLoading = null; fail(new Error('sdk')); };
    document.head.appendChild(sc);
  });
}
async function sb() {
  if (client) return client;
  const lib = await loadSdk();
  client = lib.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: 'prosperity.auth' },
  });
  return client;
}

/** Cliente Supabase (carrega o SDK local sob demanda). */
export const getClient = sb;
/** Há sessão guardada neste aparelho? (não carrega o SDK nem usa a rede) */
export function hasStoredSession() { try { return !!localStorage.getItem('prosperity.auth'); } catch { return false; } }

/** Mensagens de erro em português, sem expor detalhes internos. */
export function friendly(err) {
  const m = (err?.message || '').toLowerCase();
  if (!navigator.onLine) return 'Sem conexão. Os dados continuam salvos neste aparelho.';
  if (m.includes('invalid login')) return 'E-mail ou senha incorretos.';
  if (m.includes('already registered') || m.includes('already been registered')) return 'Este e-mail já tem conta. Entre com a senha.';
  if (m.includes('password')) return 'A senha precisa ter pelo menos 8 caracteres.';
  if (m.includes('email not confirmed')) return 'Confirme seu e-mail antes de entrar.';
  if (m.includes('muitas tentativas')) return 'Muitas tentativas. Tente de novo em 30 minutos.';
  if (m.includes('já pertence')) return 'Este usuário já pertence a uma família.';
  if (m.includes('somente admin')) return 'Só o administrador pode fazer isso.';
  if (m.includes('não autenticado')) return 'Sessão expirada. Entre novamente.';
  return 'Não foi possível concluir. Tente de novo.';
}

export async function session() {
  const s = await sb();
  const { data } = await s.auth.getSession();
  return data.session;
}

export async function signUp(email, password) {
  const s = await sb();
  const { data, error } = await s.auth.signUp({ email: email.trim(), password });
  if (error) throw error;
  return data;
}

export async function signIn(email, password) {
  const s = await sb();
  const { data, error } = await s.auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw error;
  return data;
}

export async function signOut() {
  const s = await sb();
  await s.auth.signOut();
}

/** Papel e família do usuário logado (ou null se ainda não tem família). */
export async function membership() {
  const s = await sb();
  const { data: u } = await s.auth.getUser();
  if (!u?.user) return null;
  const { data, error } = await s.from('members').select('family_id, role, display_name, active').eq('user_id', u.user.id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const { data: fam } = await s.from('families').select('name').eq('id', data.family_id).single();
  return { ...data, family_name: fam?.name || '' };
}

export async function createFamily(familyName, displayName) {
  const s = await sb();
  const { data, error } = await s.rpc('create_family', { p_family_name: familyName, p_display_name: displayName });
  if (error) throw error;
  return data;
}

/** Admin: gera código de convite (8 caracteres, válido 48 h, sobrescreve o anterior). */
export async function createInvite() {
  const s = await sb();
  const { data, error } = await s.rpc('create_invite');
  if (error) throw error;
  return data?.[0] || null; // { code, valid_until }
}

/** Membro: entra com o código. Retorna o family_id, ou null se o código for inválido. */
export async function joinFamily(code, displayName) {
  const s = await sb();
  const { data, error } = await s.rpc('join_family', { p_code: code.replace(/\s+/g, '').toUpperCase(), p_display_name: displayName });
  if (error) throw error;
  return data;
}

/** Pede redefinição de senha pelo e-mail padrão do Supabase (aceito no escopo). */
export async function resetPassword(email) {
  const s = await sb();
  const { error } = await s.auth.resetPasswordForEmail(email.trim(), { redirectTo: location.href.split('#')[0] });
  if (error) throw error;
}
