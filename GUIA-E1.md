# Prosperity — Guia da E1 (backend Supabase)

Nada foi criado na sua conta Supabase. Estes passos só devem ser feitos depois da sua decisão sobre o projeto
(plano gratuito = limite de 2 projetos ativos; hoje há 2 ativos: tres-dobras e azure-hub).

## 1. Projeto
- Opções: (a) pausar um projeto ativo e criar o novo; (b) plano pago; (c) pedir que eu crie com confirmação de custo.
- Região: sa-east-1 (São Paulo). Nome sugerido: prosperity-familia.

## 2. Autenticação (painel: Authentication)
- Providers > Email: **desligar "Confirm email"** (decisão aprovada).
- URL Configuration: Site URL = endereço do GitHub Pages (https://SEU-USUARIO.github.io/NOME-DO-REPO/).
- Recuperação de senha usa o e-mail padrão do Supabase (limite baixo, aceito).

## 3. Banco
- SQL Editor > colar `001_schema.sql` inteiro > Run. É idempotente (pode repetir).
- Conferir: Database > Replication > supabase_realtime lista 10 tabelas.

## 4. Chaves que irão para o app (E2)
- Project URL e a chave **publishable/anon**. Nunca usar a service_role no app.

## 5. Contrato para o cliente (E2+)
- Cadastro: `auth.signUp` -> `rpc('create_family', {p_family_name, p_display_name})` OU `rpc('join_family', {p_code, p_display_name})`.
- `join_family` devolve **null** quando o convite é inválido/expirado/usado (conta a falha); após 5 falhas bloqueia 30 min (erro "muitas tentativas").
- Convite: `rpc('create_invite')` (admin) devolve `code` e `valid_until` (48 h). Só o hash fica no banco; o código aparece uma vez.
- Sincronização: por tabela, `select ... where seq > cursor order by seq`; `rpc('sync_head')` informa o teto. Realtime com filtro `family_id=eq.<id>`.
- Escrita: `upsert` com id uuid gerado no cliente. Exclusão = `update deleted_at`. DELETE físico é negado.
- Última escrita vence; versão anterior fica em `audit_log` (old_row/new_row).

## 6. Decisões minhas (revise)
- Um usuário pertence a uma única família na v1.
- Bloqueio de convite: 5 falhas => 30 min (o escopo dizia só "5 tentativas").
- Rebaixar/desativar a si mesmo é proibido ao admin (evita família sem admin).
- Membro desativado perde leitura e escrita imediatamente (RLS).

## 7. Verificação
- (testes do SQL ficam no ambiente de desenvolvimento): 38 testes em Postgres local (PGlite): isolamento entre famílias, RLS, imutabilidade, auditoria, convites, bloqueio, idempotência (SQL aplicado 2x).
- Limite: PGlite não é o Supabase real. Realtime e Auth reais só se validam após criar o projeto (checklist na E2).
