create table if not exists public.finance_recovery_snapshots (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp(),
  reason text not null check (reason in ('json_import', 'csv_import', 'restore', 'reset', 'cloud_reload')),
  transaction_count integer not null check (transaction_count >= 0),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) < 5000000)
);

create index if not exists finance_recovery_owner_recent
  on public.finance_recovery_snapshots (user_id, id desc);

alter table public.finance_recovery_snapshots enable row level security;
revoke all on public.finance_recovery_snapshots from public, anon, authenticated;
grant select on public.finance_recovery_snapshots to authenticated;
drop policy if exists "own recovery snapshots read" on public.finance_recovery_snapshots;
create policy "own recovery snapshots read" on public.finance_recovery_snapshots
  for select to authenticated using ((select auth.uid()) = user_id);

-- The authenticated owner has read-only access to recovery rows. This function
-- uses its owner's write privileges only for the caller's own campaign.
create or replace function public.replace_finance_campaign(
  p_expected text,
  p_revision text,
  p_current jsonb,
  p_replacement jsonb,
  p_reason text
) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  observed text;
  previous jsonb;
  backup jsonb;
begin
  if owner_id is null then
    raise exception 'Sign in to replace your campaign.' using errcode = '42501';
  end if;
  if p_revision is null or p_revision !~ '^[0-9a-f-]{36}$' or p_revision is not distinct from p_expected then
    raise exception 'Invalid replacement revision.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner_id::text, 701));
  select revision, payload into observed, previous
    from public.finance_snapshots where user_id = owner_id for update;
  if observed = p_revision then return p_revision; end if;
  if observed is distinct from p_expected then
    raise exception 'The campaign changed on another device. Sync and preview the operation again.'
      using errcode = '40001';
  end if;

  backup := coalesce(p_current, previous);
  if jsonb_typeof(backup) is distinct from 'object'
    or (backup -> 'version') is distinct from '1'::jsonb
    or jsonb_typeof(backup -> 'tx') is distinct from 'array'
    or jsonb_typeof(backup -> 'checked') is distinct from 'array'
    or jsonb_typeof(p_replacement) is distinct from 'object'
    or (p_replacement -> 'version') is distinct from '1'::jsonb
    or jsonb_typeof(p_replacement -> 'tx') is distinct from 'array'
    or jsonb_typeof(p_replacement -> 'checked') is distinct from 'array'
  then
    raise exception 'Invalid campaign or recovery payload.';
  end if;

  insert into public.finance_recovery_snapshots (user_id, reason, transaction_count, payload)
    values (owner_id, p_reason, jsonb_array_length(backup -> 'tx'), backup);

  if observed is null then
    insert into public.finance_snapshots (user_id, payload, revision)
      values (owner_id, p_replacement, p_revision);
  else
    update public.finance_snapshots set payload = p_replacement, revision = p_revision
      where user_id = owner_id;
  end if;

  delete from public.finance_recovery_snapshots where user_id = owner_id and id in (
    select id from public.finance_recovery_snapshots
      where user_id = owner_id order by id desc offset 10
  );
  return p_revision;
end;
$$;
revoke all on function public.replace_finance_campaign(text, text, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.replace_finance_campaign(text, text, jsonb, jsonb, text) to authenticated;
