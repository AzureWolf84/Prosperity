-- Prosperity — migração 002 (E7): identificador externo para importação (OFX/CSV) sem duplicar.
-- Idempotente. Aplicar DEPOIS de 001_schema.sql.
alter table public.entries add column if not exists external_id text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'entries_external_id_len') then
    alter table public.entries add constraint entries_external_id_len check (external_id is null or char_length(external_id) between 1 and 200);
  end if;
end $$;
-- Único por família (inclui linhas excluídas logicamente: o app trata "removido" como "já importado").
create unique index if not exists entries_external_uq on public.entries(family_id, external_id) where external_id is not null;
