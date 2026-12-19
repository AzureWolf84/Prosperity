-- Prosperity — E1: backend (Supabase / Postgres 17)
-- Idempotente: pode ser executado mais de uma vez. Execute inteiro no SQL Editor.
-- Convenções: dinheiro em centavos (bigint, BRL); ids gerados no cliente (uuid) => upsert idempotente;
-- exclusão lógica (deleted_at); seq = cursor monotônico para sincronização incremental.

create extension if not exists pgcrypto with schema extensions;

-- ───────────────────────── Tipos ─────────────────────────
do $$ begin
  create type public.member_role as enum ('admin','member');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.account_kind as enum ('checking','cash','savings','investment','other');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.entry_kind as enum ('expense','income','transfer');
exception when duplicate_object then null; end $$;

-- ───────────────────────── Núcleo: família e membros ─────────────────────────
create table if not exists public.families (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  created_at timestamptz not null default now()
);

create table if not exists public.members (
  user_id uuid not null references auth.users(id) on delete cascade,
  family_id uuid not null references public.families(id) on delete cascade,
  role public.member_role not null default 'member',
  display_name text not null check (char_length(display_name) between 1 and 60),
  active boolean not null default true,
  joined_at timestamptz not null default now(),
  primary key (user_id)            -- v1: um usuário pertence a uma única família
);
create index if not exists members_family_idx on public.members(family_id) where active;

create table if not exists public.invites (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  code_hash bytea not null unique,
  created_by uuid not null references auth.users(id),
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.join_attempts (          -- limite de tentativas por usuário
  user_id uuid primary key references auth.users(id) on delete cascade,
  failures int not null default 0,
  locked_until timestamptz
);

-- ───────────────────────── Sequência global de sincronização ─────────────────────────
create sequence if not exists public.sync_seq;

-- ───────────────────────── Tabelas de dados (colunas padrão repetidas) ─────────────────────────
create table if not exists public.accounts (
  id uuid primary key,
  family_id uuid not null references public.families(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  kind public.account_kind not null default 'checking',
  is_emergency_reserve boolean not null default false,
  opening_balance_cents bigint not null default 0,
  archived boolean not null default false,
  created_by uuid not null references auth.users(id), updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  deleted_at timestamptz, seq bigint not null default 0
);

create table if not exists public.categories (
  id uuid primary key,
  family_id uuid not null references public.families(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  kind public.entry_kind not null default 'expense' check (kind in ('expense','income')),
  color text check (color is null or color ~ '^#[0-9A-Fa-f]{6}$'),
  icon text,
  is_system boolean not null default false,               -- "Cartão" criada pelo sistema
  created_by uuid not null references auth.users(id), updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  deleted_at timestamptz, seq bigint not null default 0
);

create table if not exists public.cards (                   -- cartão: só dados da fatura fechada (RN)
  id uuid primary key,
  family_id uuid not null references public.families(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  closing_day smallint not null check (closing_day between 1 and 31),
  due_day smallint not null check (due_day between 1 and 31),
  default_account_id uuid references public.accounts(id),
  created_by uuid not null references auth.users(id), updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  deleted_at timestamptz, seq bigint not null default 0
);

create table if not exists public.recurring_bills (         -- contas fixas: somente despesas na v1
  id uuid primary key,
  family_id uuid not null references public.families(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  amount_cents bigint not null check (amount_cents > 0),
  due_day smallint not null check (due_day between 1 and 31),
  account_id uuid references public.accounts(id),
  category_id uuid references public.categories(id),
  active boolean not null default true,
  created_by uuid not null references auth.users(id), updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  deleted_at timestamptz, seq bigint not null default 0
);

create table if not exists public.debts (
  id uuid primary key,
  family_id uuid not null references public.families(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  original_cents bigint not null check (original_cents >= 0),
  outstanding_cents bigint not null check (outstanding_cents >= 0),
  monthly_payment_cents bigint not null default 0 check (monthly_payment_cents >= 0),
  due_day smallint check (due_day between 1 and 31),
  active boolean not null default true,
  created_by uuid not null references auth.users(id), updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  deleted_at timestamptz, seq bigint not null default 0
);

create table if not exists public.entries (
  id uuid primary key,
  family_id uuid not null references public.families(id) on delete cascade,
  kind public.entry_kind not null,
  amount_cents bigint not null check (amount_cents > 0),
  occurred_on date not null,
  account_id uuid not null references public.accounts(id),
  to_account_id uuid references public.accounts(id),      -- só transferência
  category_id uuid references public.categories(id),
  card_id uuid references public.cards(id),               -- fatura (despesa, categoria Cartão)
  recurring_bill_id uuid references public.recurring_bills(id),
  debt_id uuid references public.debts(id),               -- pagamento de dívida
  note text check (note is null or char_length(note) <= 300),
  source text not null default 'manual' check (source in ('manual','recurring','card','import')),
  created_by uuid not null references auth.users(id), updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  deleted_at timestamptz, seq bigint not null default 0,
  constraint entries_transfer_chk check (
    (kind = 'transfer' and to_account_id is not null and to_account_id <> account_id and category_id is null)
    or (kind <> 'transfer' and to_account_id is null)),
  constraint entries_card_chk check (card_id is null or kind = 'expense')
);
create index if not exists entries_family_date_idx on public.entries(family_id, occurred_on desc) where deleted_at is null;

create table if not exists public.budgets (                 -- limite mensal por categoria (configurável)
  id uuid primary key,
  family_id uuid not null references public.families(id) on delete cascade,
  category_id uuid not null references public.categories(id),
  limit_cents bigint not null check (limit_cents > 0),
  warn_pct smallint not null default 80 check (warn_pct between 1 and 100),
  alert_pct smallint not null default 100 check (alert_pct between 1 and 200),
  created_by uuid not null references auth.users(id), updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  deleted_at timestamptz, seq bigint not null default 0
);
create unique index if not exists budgets_cat_uq on public.budgets(family_id, category_id) where deleted_at is null;

create table if not exists public.goals (
  id uuid primary key,
  family_id uuid not null references public.families(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  target_cents bigint not null check (target_cents > 0),
  saved_cents bigint not null default 0 check (saved_cents >= 0),
  due_on date,
  account_id uuid references public.accounts(id),
  completed_at timestamptz,
  created_by uuid not null references auth.users(id), updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  deleted_at timestamptz, seq bigint not null default 0
);

create table if not exists public.family_settings (         -- parâmetros editáveis só pelo admin
  family_id uuid primary key references public.families(id) on delete cascade,
  score_weights jsonb not null default '{"savings":30,"reserve":30,"debt":25,"limits":15}'
    check (jsonb_typeof(score_weights) = 'object'),
  savings_target_pct numeric not null default 20 check (savings_target_pct between 1 and 100),
  reserve_target_months numeric not null default 6 check (reserve_target_months between 1 and 36),
  debt_ok_pct numeric not null default 20 check (debt_ok_pct between 1 and 100),
  debt_bad_pct numeric not null default 50 check (debt_bad_pct between 1 and 100),
  updated_by uuid references auth.users(id), updated_at timestamptz not null default now(),
  seq bigint not null default 0,
  check (debt_bad_pct > debt_ok_pct)
);

create table if not exists public.push_subscriptions (      -- E8; criada agora para fechar o esquema
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  family_id uuid not null references public.families(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null, auth text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.audit_log (
  id bigserial primary key,
  family_id uuid not null,
  table_name text not null,
  row_id text not null,
  action text not null check (action in ('INSERT','UPDATE','DELETE','SOFT_DELETE')),
  actor uuid,
  old_row jsonb, new_row jsonb,
  at timestamptz not null default now()
);
create index if not exists audit_family_at_idx on public.audit_log(family_id, at desc);

-- ───────────────────────── Funções auxiliares ─────────────────────────
create or replace function public.my_family_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select family_id from public.members where user_id = (select auth.uid()) and active limit 1
$$;

create or replace function public.is_family_member(fid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.members m
                where m.user_id = (select auth.uid()) and m.family_id = fid and m.active)
$$;

create or replace function public.is_family_admin(fid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.members m
                where m.user_id = (select auth.uid()) and m.family_id = fid and m.active and m.role = 'admin')
$$;

-- Trigger genérico: seq, updated_at, updated_by, imutabilidade de family_id/created_by/created_at, auditoria.
create or replace function public.tg_row_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare act text; oldj jsonb; newj jsonb; rid text;
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce((select auth.uid()), new.created_by);
    new.created_at := now();
  else
    if new.family_id is distinct from old.family_id or new.created_by is distinct from old.created_by
       or new.id is distinct from old.id then
      raise exception 'campos imutáveis (id, family_id, created_by)' using errcode = '42501';
    end if;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  new.updated_by := (select auth.uid());
  new.seq := nextval('public.sync_seq');

  act := case when tg_op = 'INSERT' then 'INSERT'
              when new.deleted_at is not null and old.deleted_at is null then 'SOFT_DELETE'
              else 'UPDATE' end;
  oldj := case when tg_op = 'UPDATE' then to_jsonb(old) end;
  newj := to_jsonb(new);
  rid := new.id::text;
  insert into public.audit_log(family_id, table_name, row_id, action, actor, old_row, new_row)
  values (new.family_id, tg_table_name, rid, act, (select auth.uid()), oldj, newj);
  return new;
end $$;

create or replace function public.tg_settings_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.updated_at := now();
  new.updated_by := (select auth.uid());
  new.seq := nextval('public.sync_seq');
  if tg_op = 'UPDATE' then
    insert into public.audit_log(family_id, table_name, row_id, action, actor, old_row, new_row)
    values (new.family_id, 'family_settings', new.family_id::text, 'UPDATE', (select auth.uid()), to_jsonb(old), to_jsonb(new));
  end if;
  return new;
end $$;

-- Integridade entre famílias: toda FK de linha aponta para registros da MESMA família.
create or replace function public.tg_same_family() returns trigger
language plpgsql security definer set search_path = '' as $$
declare bad boolean := false;
begin
  if tg_table_name = 'entries' then
    bad := exists(select 1 from public.accounts a where a.id in (new.account_id, new.to_account_id) and a.family_id <> new.family_id)
        or exists(select 1 from public.categories c where c.id = new.category_id and c.family_id <> new.family_id)
        or exists(select 1 from public.cards c where c.id = new.card_id and c.family_id <> new.family_id)
        or exists(select 1 from public.recurring_bills r where r.id = new.recurring_bill_id and r.family_id <> new.family_id)
        or exists(select 1 from public.debts d where d.id = new.debt_id and d.family_id <> new.family_id);
  elsif tg_table_name = 'budgets' then
    bad := exists(select 1 from public.categories c where c.id = new.category_id and c.family_id <> new.family_id);
  elsif tg_table_name = 'recurring_bills' then
    bad := exists(select 1 from public.accounts a where a.id = new.account_id and a.family_id <> new.family_id)
        or exists(select 1 from public.categories c where c.id = new.category_id and c.family_id <> new.family_id);
  elsif tg_table_name = 'cards' then
    bad := exists(select 1 from public.accounts a where a.id = new.default_account_id and a.family_id <> new.family_id);
  elsif tg_table_name = 'goals' then
    bad := exists(select 1 from public.accounts a where a.id = new.account_id and a.family_id <> new.family_id);
  end if;
  if bad then raise exception 'referência a registro de outra família' using errcode = '42501'; end if;
  return new;
end $$;

-- Instala triggers e RLS nas tabelas de dados
do $$
declare t text;
begin
  foreach t in array array['accounts','categories','cards','recurring_bills','debts','entries','budgets','goals'] loop
    execute format('drop trigger if exists a_same_family on public.%I', t);
    execute format('drop trigger if exists b_row_guard on public.%I', t);
    if t in ('entries','budgets','recurring_bills','cards','goals') then
      execute format('create trigger a_same_family before insert or update on public.%I for each row execute function public.tg_same_family()', t);
    end if;
    execute format('create trigger b_row_guard before insert or update on public.%I for each row execute function public.tg_row_guard()', t);
    execute format('create index if not exists %I on public.%I(family_id, seq)', t || '_sync_idx', t);

    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_sel', t);
    execute format('drop policy if exists %I on public.%I', t || '_ins', t);
    execute format('drop policy if exists %I on public.%I', t || '_upd', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_family_member(family_id))', t || '_sel', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.is_family_member(family_id))', t || '_ins', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.is_family_member(family_id)) with check (public.is_family_member(family_id))', t || '_upd', t);
    -- sem policy de DELETE: exclusão física negada; use deleted_at
  end loop;
end $$;

drop trigger if exists b_settings_guard on public.family_settings;
create trigger b_settings_guard before insert or update on public.family_settings
  for each row execute function public.tg_settings_guard();

-- RLS: famílias, membros, convites, configurações, push, auditoria
alter table public.families enable row level security;
drop policy if exists families_sel on public.families;
create policy families_sel on public.families for select to authenticated using (public.is_family_member(id));
drop policy if exists families_upd on public.families;
create policy families_upd on public.families for update to authenticated
  using (public.is_family_admin(id)) with check (public.is_family_admin(id));

alter table public.members enable row level security;
drop policy if exists members_sel on public.members;
create policy members_sel on public.members for select to authenticated using (public.is_family_member(family_id));
-- escrita em members somente via RPC (security definer)

alter table public.invites enable row level security;
drop policy if exists invites_sel on public.invites;
create policy invites_sel on public.invites for select to authenticated using (public.is_family_admin(family_id));

alter table public.join_attempts enable row level security;   -- sem policies: inacessível ao cliente

alter table public.family_settings enable row level security;
drop policy if exists settings_sel on public.family_settings;
create policy settings_sel on public.family_settings for select to authenticated using (public.is_family_member(family_id));
drop policy if exists settings_upd on public.family_settings;
create policy settings_upd on public.family_settings for update to authenticated
  using (public.is_family_admin(family_id)) with check (public.is_family_admin(family_id));

alter table public.push_subscriptions enable row level security;
drop policy if exists push_all on public.push_subscriptions;
create policy push_all on public.push_subscriptions for all to authenticated
  using (user_id = (select auth.uid()) and public.is_family_member(family_id))
  with check (user_id = (select auth.uid()) and public.is_family_member(family_id));

alter table public.audit_log enable row level security;
drop policy if exists audit_sel on public.audit_log;
create policy audit_sel on public.audit_log for select to authenticated using (public.is_family_member(family_id));

-- ───────────────────────── RPCs (security definer) ─────────────────────────
-- Código de convite: 8 caracteres sem ambiguidade; só o hash é guardado.
create or replace function public._hash_code(c text) returns bytea
language sql immutable set search_path = '' as $$
  select extensions.digest(upper(regexp_replace(c, '[^A-Za-z0-9]', '', 'g')), 'sha256')
$$;

create or replace function public.create_family(p_family_name text, p_display_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); fid uuid;
begin
  if uid is null then raise exception 'não autenticado' using errcode = '28000'; end if;
  if exists(select 1 from public.members where user_id = uid) then
    raise exception 'usuário já pertence a uma família' using errcode = '23505';
  end if;
  insert into public.families(name) values (trim(p_family_name)) returning id into fid;
  insert into public.members(user_id, family_id, role, display_name) values (uid, fid, 'admin', trim(p_display_name));
  insert into public.family_settings(family_id) values (fid);
  return fid;
end $$;

create or replace function public.create_invite()
returns table(code text, valid_until timestamptz) language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); fid uuid; alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        raw bytea; c text := ''; i int; exp timestamptz := now() + interval '48 hours';
begin
  select family_id into fid from public.members where user_id = uid and active and role = 'admin';
  if fid is null then raise exception 'somente admin' using errcode = '42501'; end if;
  update public.invites set expires_at = now() where family_id = fid and used_at is null and expires_at > now();
  raw := extensions.gen_random_bytes(8);
  for i in 0..7 loop c := c || substr(alphabet, (get_byte(raw, i) % 32) + 1, 1); end loop;
  insert into public.invites(family_id, code_hash, created_by, expires_at)
  values (fid, public._hash_code(c), uid, exp);
  return query select c, exp;
end $$;

create or replace function public.join_family(p_code text, p_display_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); inv public.invites; att public.join_attempts;
begin
  if uid is null then raise exception 'não autenticado' using errcode = '28000'; end if;
  if exists(select 1 from public.members where user_id = uid) then
    raise exception 'usuário já pertence a uma família' using errcode = '23505';
  end if;
  insert into public.join_attempts(user_id) values (uid) on conflict do nothing;
  select * into att from public.join_attempts where user_id = uid for update;
  if att.locked_until is not null and att.locked_until > now() then
    raise exception 'muitas tentativas; tente novamente mais tarde' using errcode = 'P0001';
  end if;

  select * into inv from public.invites
   where code_hash = public._hash_code(p_code) and used_at is null and expires_at > now()
   for update;
  if not found then
    update public.join_attempts
       set failures = failures + 1,
           locked_until = case when failures + 1 >= 5 then now() + interval '30 minutes' end
     where user_id = uid;
    return null;   -- NÃO lançar exceção: o rollback desfaria a contagem de falhas. Cliente trata null = inválido.
  end if;

  update public.invites set used_at = now(), used_by = uid where id = inv.id;
  update public.join_attempts set failures = 0, locked_until = null where user_id = uid;
  insert into public.members(user_id, family_id, role, display_name)
  values (uid, inv.family_id, 'member', trim(p_display_name));
  return inv.family_id;
end $$;

create or replace function public.set_member_active(p_user uuid, p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); fid uuid;
begin
  select family_id into fid from public.members where user_id = uid and active and role = 'admin';
  if fid is null then raise exception 'somente admin' using errcode = '42501'; end if;
  if p_user = uid then raise exception 'o admin não pode desativar a si mesmo' using errcode = '42501'; end if;
  update public.members set active = p_active where user_id = p_user and family_id = fid;
  if not found then raise exception 'membro não encontrado' using errcode = 'P0002'; end if;
end $$;

create or replace function public.set_member_role(p_user uuid, p_role public.member_role)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); fid uuid;
begin
  select family_id into fid from public.members where user_id = uid and active and role = 'admin';
  if fid is null then raise exception 'somente admin' using errcode = '42501'; end if;
  if p_user = uid and p_role <> 'admin' then
    raise exception 'o admin não pode rebaixar a si mesmo' using errcode = '42501';
  end if;
  update public.members set role = p_role where user_id = p_user and family_id = fid;
  if not found then raise exception 'membro não encontrado' using errcode = 'P0002'; end if;
end $$;

-- Pull incremental: tudo da família com seq > cursor, por tabela (o cliente chama uma vez por tabela via select direto
-- com .gt('seq', cursor); esta função devolve só o teto atual para o cliente saber até onde sincronizou).
create or replace function public.sync_head() returns bigint
language sql stable security definer set search_path = '' as $$
  select last_value from public.sync_seq
$$;

-- ───────────────────────── Permissões ─────────────────────────
-- Escopo restrito aos objetos do Prosperity (o schema public pode conter objetos de outros apps).
revoke all on public.families, public.members, public.invites, public.join_attempts, public.accounts, public.categories,
  public.cards, public.recurring_bills, public.debts, public.entries, public.budgets, public.goals,
  public.family_settings, public.push_subscriptions, public.audit_log from anon;
revoke all on function public.my_family_id(), public.is_family_member(uuid), public.is_family_admin(uuid),
  public.tg_row_guard(), public.tg_settings_guard(), public.tg_same_family(), public._hash_code(text),
  public.create_family(text, text), public.create_invite(), public.join_family(text, text),
  public.set_member_active(uuid, boolean), public.set_member_role(uuid, public.member_role),
  public.sync_head() from anon, public;
grant usage on schema public to authenticated;
grant select, insert, update on public.accounts, public.categories, public.cards, public.recurring_bills,
  public.debts, public.entries, public.budgets, public.goals to authenticated;
grant select, update on public.families, public.family_settings to authenticated;
grant select on public.members, public.invites, public.audit_log to authenticated;
grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant execute on function public.my_family_id(), public.is_family_member(uuid), public.is_family_admin(uuid),
  public.create_family(text, text), public.create_invite(), public.join_family(text, text),
  public.set_member_active(uuid, boolean), public.set_member_role(uuid, public.member_role),
  public.sync_head() to authenticated;
-- gatilhos e _hash_code não são expostos
revoke execute on function public.tg_row_guard(), public.tg_settings_guard(), public.tg_same_family(),
  public._hash_code(text) from authenticated;

-- ───────────────────────── Realtime ─────────────────────────
do $$
declare t text;
begin
  if exists(select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['accounts','categories','cards','recurring_bills','debts','entries','budgets','goals','family_settings','members'] loop
      begin
        execute format('alter publication supabase_realtime add table public.%I', t);
      exception when duplicate_object then null; end;
    end loop;
  end if;
end $$;
