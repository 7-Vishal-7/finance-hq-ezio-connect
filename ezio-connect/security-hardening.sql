begin;
create schema if not exists ezio_internal;
revoke all on schema ezio_internal from public, anon, authenticated;
grant usage on schema ezio_internal to authenticated;

create function ezio_internal.active_finance_session()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt()->>'is_anonymous', 'false') <> 'true'
    and exists (
      select 1 from auth.sessions s
      where s.id = case
        when auth.jwt()->>'session_id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then (auth.jwt()->>'session_id')::uuid end
      and s.user_id = auth.uid()
      and (s.not_after is null or s.not_after > pg_catalog.statement_timestamp())
    );
$$;
revoke all on function ezio_internal.active_finance_session() from public, anon, authenticated;
grant execute on function ezio_internal.active_finance_session() to authenticated;

create policy finance_active_session on public.finance_snapshots
as restrictive for all to authenticated
using ((select ezio_internal.active_finance_session()))
with check ((select ezio_internal.active_finance_session()));

create policy recovery_active_session on public.finance_recovery_snapshots
as restrictive for select to authenticated
using ((select ezio_internal.active_finance_session()));

create policy ezio_active_session on public.ezio_payments
as restrictive for select to authenticated
using ((select ezio_internal.active_finance_session()));

alter function public.ezio_capture(text,text,numeric,text,timestamptz,text,boolean) set schema ezio_internal;
alter function public.ezio_review(text,text,boolean,text) set schema ezio_internal;
alter function public.replace_finance_campaign(text,text,jsonb,jsonb,text) set schema ezio_internal;
revoke all on function ezio_internal.ezio_capture(text,text,numeric,text,timestamptz,text,boolean) from public, anon, authenticated;
revoke all on function ezio_internal.ezio_review(text,text,boolean,text) from public, anon, authenticated;
revoke all on function ezio_internal.replace_finance_campaign(text,text,jsonb,jsonb,text) from public, anon, authenticated;

create function public.ezio_capture(p_id text, p_merchant text, p_amount numeric, p_currency text,
  p_posted_at timestamptz, p_category text, p_reimbursable boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare normalized_merchant text := normalize(p_merchant, NFKC);
begin
  if not ezio_internal.active_finance_session() then
    raise exception 'Active Finance HQ session required' using errcode = '42501';
  end if;
  if normalized_merchant ~ '([[:digit:]][[:space:].-]?){12,}|@|\m[[:digit:]]{5,8}\M' then
    raise exception 'Invalid merchant text' using errcode = '22023';
  end if;
  perform ezio_internal.ezio_capture(p_id,p_merchant,p_amount,p_currency,p_posted_at,p_category,p_reimbursable);
end;
$$;

create function public.ezio_review(p_id text, p_category text, p_reimbursable boolean, p_decision text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not ezio_internal.active_finance_session() then
    raise exception 'Active Finance HQ session required' using errcode = '42501';
  end if;
  perform ezio_internal.ezio_review(p_id,p_category,p_reimbursable,p_decision);
end;
$$;

create function public.replace_finance_campaign(p_expected text, p_revision text, p_current jsonb,
  p_replacement jsonb, p_reason text)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if not ezio_internal.active_finance_session() then
    raise exception 'Active Finance HQ session required' using errcode = '42501';
  end if;
  return ezio_internal.replace_finance_campaign(p_expected,p_revision,p_current,p_replacement,p_reason);
end;
$$;

revoke all on function public.ezio_capture(text,text,numeric,text,timestamptz,text,boolean) from public, anon, authenticated;
revoke all on function public.ezio_review(text,text,boolean,text) from public, anon, authenticated;
revoke all on function public.replace_finance_campaign(text,text,jsonb,jsonb,text) from public, anon, authenticated;
grant execute on function public.ezio_capture(text,text,numeric,text,timestamptz,text,boolean) to authenticated;
grant execute on function public.ezio_review(text,text,boolean,text) to authenticated;
grant execute on function public.replace_finance_campaign(text,text,jsonb,jsonb,text) to authenticated;
commit;
