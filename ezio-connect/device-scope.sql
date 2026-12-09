begin;
-- Device secrets are independent of Supabase user JWTs and never stored in plaintext.
create table ezio_internal.devices (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  secret_hash bytea not null unique,
  expires_at timestamptz not null default (now() + interval '7 days'),
  created_at timestamptz not null default now()
);
create index ezio_devices_owner on ezio_internal.devices(owner_id);
alter table ezio_internal.devices enable row level security;
revoke all on ezio_internal.devices from public, anon, authenticated;

create function ezio_internal.capture_for(owner_id uuid, p_id text, p_merchant text, p_amount numeric, p_currency text,
  p_posted_at timestamptz, p_category text, p_reimbursable boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.ezio_payments(user_id,id,merchant,amount,currency,posted_at,category,reimbursable)
    values(owner_id,p_id,p_merchant,p_amount,p_currency,p_posted_at,p_category,p_reimbursable)
    on conflict (user_id,id) do nothing;
end;
$$;

create function ezio_internal.review_for(owner_id uuid, p_id text, p_category text, p_reimbursable boolean, p_decision text)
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
revoke all on function ezio_internal.capture_for(uuid,text,text,numeric,text,timestamptz,text,boolean) from public, anon, authenticated;
revoke all on function ezio_internal.review_for(uuid,text,text,boolean,text) from public, anon, authenticated;

-- Legacy authenticated RPCs and all existing policies retain their definitions.

create function public.ezio_manage_device(p_action text, p_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner uuid := auth.uid();
  secret text;
  added ezio_internal.devices%rowtype;
begin
  if not ezio_internal.active_finance_session() then
    raise exception 'Active Finance HQ session required' using errcode = '42501';
  end if;
  if p_action = 'issue' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner::text, 702));
    delete from ezio_internal.devices where owner_id=owner and expires_at<=now();
    if (select count(*) from ezio_internal.devices where owner_id=owner) >= 5 then
      raise exception 'Revoke an existing Ezio device before pairing another.';
    end if;
    secret := replace(pg_catalog.gen_random_uuid()::text,'-','') ||
              replace(pg_catalog.gen_random_uuid()::text,'-','');
    insert into ezio_internal.devices(owner_id,secret_hash)
      values(owner,pg_catalog.sha256(pg_catalog.convert_to(secret,'UTF8')))
      returning * into added;
    return jsonb_build_object('code','ezio1_'||secret,'id',added.id,'expires_at',added.expires_at);
  elsif p_action = 'list' then
    return coalesce((select jsonb_agg(jsonb_build_object('id',id,'created_at',created_at,'expires_at',expires_at) order by created_at desc)
      from ezio_internal.devices where owner_id=owner and expires_at>now()), '[]'::jsonb);
  elsif p_action = 'revoke' then
    delete from ezio_internal.devices where owner_id=owner and id=p_id;
    return '{}'::jsonb;
  end if;
  raise exception 'Invalid device management action' using errcode = '22023';
end;
$$;

create function public.ezio_device_payment(p_code text, p_action text, p_payment jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  device ezio_internal.devices%rowtype;
  merchant_text text := p_payment->>'p_merchant';
  entries jsonb;
begin
  if p_code is null or length(p_code)<>70 or p_code !~ '^ezio1_[0-9a-f]{64}$' then
    raise exception 'Ezio device credential invalid or expired' using errcode = '42501';
  end if;
  select * into device from ezio_internal.devices
    where secret_hash=pg_catalog.sha256(pg_catalog.convert_to(substring(p_code from 7),'UTF8'))
    and expires_at>pg_catalog.statement_timestamp() for share;
  if not found then
    raise exception 'Ezio device credential invalid or expired' using errcode = '42501';
  end if;

  if p_action='pair' then
    return jsonb_build_object('owner',device.owner_id,'expires_at',device.expires_at);
  elsif p_action='list' then
    select coalesce(jsonb_agg(to_jsonb(payment) order by payment.posted_at), '[]'::jsonb) into entries
      from (
        (select id,merchant,amount,currency,posted_at,category,reimbursable,status from public.ezio_payments
          where user_id=device.owner_id and status='pending' order by posted_at,id limit 100)
        union all
        (select id,merchant,amount,currency,posted_at,category,reimbursable,status from public.ezio_payments
          where user_id=device.owner_id and status='verified' and reimbursable order by posted_at desc,id limit 30)
      ) as payment;
    return entries;
  elsif p_action='capture' then
    if merchant_text is null or normalize(merchant_text,NFKC) ~ '([[:digit:]][[:space:].-]?){12,}|@|\m[[:digit:]]{5,8}\M' then
      raise exception 'Invalid merchant text' using errcode = '22023';
    end if;
    perform ezio_internal.capture_for(device.owner_id,p_payment->>'p_id',merchant_text,
      (p_payment->>'p_amount')::numeric,p_payment->>'p_currency',(p_payment->>'p_posted_at')::timestamptz,
      p_payment->>'p_category',(p_payment->>'p_reimbursable')::boolean);
  elsif p_action='review' then
    perform ezio_internal.review_for(device.owner_id,p_payment->>'p_id',p_payment->>'p_category',
      (p_payment->>'p_reimbursable')::boolean,p_payment->>'p_decision');
  elsif p_action='unpair' then
    delete from ezio_internal.devices where id=device.id;
  else
    raise exception 'Invalid device operation' using errcode = '22023';
  end if;
  return '{}'::jsonb;
end;
$$;
revoke all on function public.ezio_manage_device(text,uuid) from public, anon, authenticated;
grant execute on function public.ezio_manage_device(text,uuid) to authenticated;
revoke all on function public.ezio_device_payment(text,text,jsonb) from public, anon, authenticated;
grant execute on function public.ezio_device_payment(text,text,jsonb) to anon;
commit;
