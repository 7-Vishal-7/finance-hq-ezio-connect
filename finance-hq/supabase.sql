-- Run once in your Supabase project's SQL Editor. No public access to financial rows.
create table if not exists public.finance_snapshots (
  user_id uuid primary key references auth.users(id) on delete cascade,
  payload jsonb not null,
  revision text not null,
  constraint snapshot_object check (jsonb_typeof(payload) = 'object'),
  constraint snapshot_size check (octet_length(payload::text) < 5000000)
);
alter table public.finance_snapshots enable row level security;
revoke all on public.finance_snapshots from public, anon, authenticated;
grant select, insert, update on public.finance_snapshots to authenticated;
drop policy if exists "own snapshots read" on public.finance_snapshots;
create policy "own snapshots read" on public.finance_snapshots for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "own snapshots insert" on public.finance_snapshots;
create policy "own snapshots insert" on public.finance_snapshots for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "own snapshots update" on public.finance_snapshots;
create policy "own snapshots update" on public.finance_snapshots for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
