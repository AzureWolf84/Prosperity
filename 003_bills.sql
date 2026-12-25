-- Prosperity — migração 003 (S1): grupos, contas a pagar e comprovantes. Idempotente. Não altera as tabelas antigas.
create table if not exists public.bill_groups (          -- ex.: "Nossa casa", "Mãe". Todos os membros da família veem todos os grupos.
  id uuid primary key,
  family_id uuid not null references public.families(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 30),
  color text not null check (color ~ '^#[0-9A-Fa-f]{6}$'),
  created_by uuid not null references auth.users(id), updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  deleted_at timestamptz, seq bigint not null default 0
);

-- uma linha = um vencimento
create table if not exists public.bills (
  id uuid primary key,
  family_id uuid not null references public.families(id) on delete cascade,
  group_id uuid not null references public.bill_groups(id),
  name text not null check (char_length(name) between 1 and 80),
  amount_cents bigint not null check (amount_cents > 0),
  amount_estimated boolean not null default false,          -- valor varia (luz, água): confirmar ao pagar
  due_on date not null,
  category text check (category is null or char_length(category) <= 40),
  note text check (note is null or char_length(note) <= 300),
  -- repetição
  series_id uuid,
  series_kind text check (series_kind in ('monthly','installment')),
  series_day smallint check (series_day between 1 and 31),
  ref_month text check (ref_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  series_ended boolean not null default false,
  installment_no smallint, installment_total smallint,
  -- pagamento
  paid_on date, paid_cents bigint check (paid_cents > 0), paid_by uuid references auth.users(id),
  created_by uuid not null references auth.users(id), updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  deleted_at timestamptz, seq bigint not null default 0,
  constraint bills_paid_chk check ((paid_on is null) = (paid_cents is null) and (paid_on is not null or paid_by is null)),
  constraint bills_series_chk check ((series_id is null) = (series_kind is null) and (series_id is null or (series_day is not null and ref_month is not null))),
  constraint bills_inst_chk check ((series_kind is not distinct from 'installment') = (installment_no is not null and installment_total is not null)
    and (installment_no is null or (installment_no between 1 and installment_total and installment_total <= 480)))
);
create table if not exists public.bill_receipts (        -- metadados; o arquivo fica no bucket privado prosperity-receipts/<família>/<id>
  id uuid primary key,
  family_id uuid not null references public.families(id) on delete cascade,
  bill_id uuid not null references public.bills(id),
  name text not null check (char_length(name) between 1 and 100),
  mime text not null check (mime in ('image/jpeg','application/pdf')),
  size_bytes integer not null check (size_bytes between 1 and 5242880),
  created_by uuid not null references auth.users(id), updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  deleted_at timestamptz, seq bigint not null default 0
);
create index if not exists bill_groups_sync_idx on public.bill_groups(family_id, seq);
create index if not exists bill_receipts_sync_idx on public.bill_receipts(family_id, seq);
create index if not exists bill_receipts_bill_idx on public.bill_receipts(bill_id);
create index if not exists bills_group_idx on public.bills(group_id);
create index if not exists bills_sync_idx on public.bills(family_id, seq);
create index if not exists bills_open_idx on public.bills(due_on) where paid_on is null and deleted_at is null;
create index if not exists bills_paid_by_idx on public.bills(paid_by);

-- pagador, grupo e conta precisam ser da MESMA família
create or replace function public.tg_bill_refs() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'bills' then
    if new.paid_by is not null and not exists (select 1 from public.members m where m.user_id = new.paid_by and m.family_id = new.family_id) then
      raise exception 'pagador não pertence à família' using errcode = '42501';
    end if;
    if exists (select 1 from public.bill_groups g where g.id = new.group_id and g.family_id <> new.family_id) then
      raise exception 'grupo de outra família' using errcode = '42501';
    end if;
  elsif exists (select 1 from public.bills b where b.id = new.bill_id and b.family_id <> new.family_id) then
    raise exception 'conta de outra família' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.tg_bill_refs() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['bill_groups','bills','bill_receipts'] loop
    execute format('drop trigger if exists a_bill_refs on public.%I', t);
    if t <> 'bill_groups' then
      execute format('create trigger a_bill_refs before insert or update on public.%I for each row execute function public.tg_bill_refs()', t);
    end if;
    execute format('drop trigger if exists b_row_guard on public.%I', t);
    execute format('create trigger b_row_guard before insert or update on public.%I for each row execute function public.tg_row_guard()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_sel', t);
    execute format('drop policy if exists %I on public.%I', t || '_ins', t);
    execute format('drop policy if exists %I on public.%I', t || '_upd', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_family_member(family_id))', t || '_sel', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.is_family_member(family_id))', t || '_ins', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.is_family_member(family_id)) with check (public.is_family_member(family_id))', t || '_upd', t);
    execute format('revoke all on public.%I from anon, authenticated', t);           -- sem DELETE: exclusão é lógica (deleted_at)
    execute format('grant select, insert, update on public.%I to authenticated', t);
    if exists(select 1 from pg_publication where pubname = 'supabase_realtime') then
      begin execute format('alter publication supabase_realtime add table public.%I', t); exception when duplicate_object then null; end;
    end if;
  end loop;
end $$;

-- arquivos: bucket PRIVADO, 5 MB, só JPEG e PDF; cada família acessa apenas a própria pasta
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('prosperity-receipts', 'prosperity-receipts', false, 5242880, array['image/jpeg','application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists prosperity_receipts_sel on storage.objects;
drop policy if exists prosperity_receipts_ins on storage.objects;
drop policy if exists prosperity_receipts_del on storage.objects;
create policy prosperity_receipts_sel on storage.objects for select to authenticated
  using (bucket_id = 'prosperity-receipts' and (storage.foldername(name))[1] = (select public.my_family_id())::text);
create policy prosperity_receipts_ins on storage.objects for insert to authenticated
  with check (bucket_id = 'prosperity-receipts' and (storage.foldername(name))[1] = (select public.my_family_id())::text);
create policy prosperity_receipts_del on storage.objects for delete to authenticated
  using (bucket_id = 'prosperity-receipts' and (storage.foldername(name))[1] = (select public.my_family_id())::text);
