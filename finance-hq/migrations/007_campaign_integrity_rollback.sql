begin;
drop trigger if exists finance_campaign_before_write on public.finance_snapshots;
drop trigger if exists finance_campaign_after_write on public.finance_snapshots;
drop function public.save_finance_campaign(text,text,jsonb);
grant insert,update on public.finance_snapshots to authenticated;
create or replace function ezio_internal.review_for(owner_id uuid, p_id text, p_category text, p_reimbursable boolean, p_decision text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  payment public.ezio_payments%rowtype;
  entry_id text := 'ezio-' || p_id;
  day date;
  campaign jsonb;
  entry jsonb;
begin
  if p_decision is null or p_decision not in ('verify','dismiss') then raise exception 'Invalid review action'; end if;
  select * into payment from public.ezio_payments where user_id=owner_id and id=p_id for update;
  if not found then raise exception 'Payment unavailable' using errcode = '42501'; end if;
  if payment.status <> 'pending' then return; end if;

  if p_decision = 'verify' and not p_reimbursable then
    day := (payment.posted_at at time zone 'Europe/Berlin')::date;
    if day < date '2026-12-01' or day > date '2028-11-30' then
      raise exception 'The payment date is outside the Finance HQ campaign';
    end if;
    if payment.currency <> 'EUR' or payment.amount <> round(payment.amount,2) then
      raise exception 'A personal campaign entry must be denominated in EUR';
    end if;

    -- Share the per-account advisory lock with Finance HQ recovery operations.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner_id::text, 701));
    insert into public.finance_snapshots(user_id,payload,revision)
      values(owner_id,'{"version":1,"tx":[],"checked":[]}'::jsonb,gen_random_uuid()::text)
      on conflict (user_id) do nothing;
    select payload into campaign from public.finance_snapshots where user_id=owner_id for update;
    if (campaign -> 'version') is distinct from '1'::jsonb
      or jsonb_typeof(campaign -> 'tx') is distinct from 'array' then
      raise exception 'The Finance HQ campaign format does not support this transaction';
    end if;
    if not exists (select 1 from jsonb_array_elements(campaign -> 'tx') t where t ->> 'id'=entry_id) then
      entry := jsonb_build_object('id',entry_id,'date',to_char(day,'YYYY-MM-DD'),'type','expense',
        'category',p_category,'amount',payment.amount,'note',payment.merchant || ' · Expatrio');
      campaign := jsonb_set(campaign,'{tx}',(campaign -> 'tx') || jsonb_build_array(entry));
      campaign := campaign #- array['closed',to_char(day,'YYYY-MM')];
      update public.finance_snapshots set payload=campaign,revision=gen_random_uuid()::text where user_id=owner_id;
    end if;
  end if;

  update public.ezio_payments set
    status=case when p_decision='verify' then 'verified' else 'dismissed' end,
    reviewed_at=now(), category=p_category, reimbursable=p_reimbursable
    where user_id=owner_id and id=p_id;
end;
$$;
create or replace function public.ezio_review(p_id text, p_category text, p_reimbursable boolean, p_decision text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not ezio_internal.active_finance_session() then
    raise exception 'Active Finance HQ session required' using errcode = '42501';
  end if;
  perform ezio_internal.ezio_review(p_id,p_category,p_reimbursable,p_decision);
end;
$$;

create or replace function public.replace_finance_campaign(p_expected text, p_revision text, p_current jsonb,
  p_replacement jsonb, p_reason text)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if not ezio_internal.active_finance_session() then
    raise exception 'Active Finance HQ session required' using errcode = '42501';
  end if;
  return ezio_internal.replace_finance_campaign(p_expected,p_revision,p_current,p_replacement,p_reason);
end;
$$;


-- Keep the timestamp column and audit rows for diagnostics and forensic recovery.
-- Reapplication after this rollback requires a follow-up migration that reuses them.
drop function ezio_internal.record_campaign_write();
drop function ezio_internal.prepare_campaign_write();
drop function ezio_internal.assert_valid_campaign(jsonb);
drop function ezio_internal.valid_campaign_date(text);
commit;
