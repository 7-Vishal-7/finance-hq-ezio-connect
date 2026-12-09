begin;
alter table ezio_internal.devices
  add column device_name text check (length(device_name) between 1 and 60),
  add column paired_at timestamptz,
  add column last_seen_at timestamptz,
  add column last_sync_at timestamptz;

-- Expose metadata only to the same authenticated owner as device management.
create function public.ezio_device_dashboard(p_action text, p_id uuid default null, p_name text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner uuid := auth.uid();
  issued jsonb;
  label text := nullif(btrim(p_name),'');
begin
  if not ezio_internal.active_finance_session() then
    raise exception 'Active Finance HQ session required' using errcode = '42501';
  end if;
  if p_action='issue' then
    if label is not null and (char_length(label)>60 or label ~ '[[:cntrl:]]') then
      raise exception 'Enter a device name of at most 60 characters.' using errcode = '22023';
    end if;
    issued := public.ezio_manage_device('issue',null);
    update ezio_internal.devices set device_name=label where owner_id=owner and id=(issued->>'id')::uuid;
    return issued;
  elsif p_action='revoke' then
    return public.ezio_manage_device('revoke',p_id);
  elsif p_action in ('list','status') then
    return jsonb_build_object('server_now',statement_timestamp(),'devices',coalesce((
      select jsonb_agg(jsonb_build_object('id',id,'name',device_name,'created_at',created_at,
        'expires_at',expires_at,'paired_at',paired_at,'last_seen_at',last_seen_at,'last_sync_at',last_sync_at)
        order by created_at desc)
      from ezio_internal.devices
      where owner_id=owner and (p_action='list' or id=p_id)
    ),'[]'::jsonb));
  end if;
  raise exception 'Invalid device dashboard action' using errcode = '22023';
end;
$$;
revoke all on function public.ezio_device_dashboard(text,uuid,text) from public, anon, authenticated;
grant execute on function public.ezio_device_dashboard(text,uuid,text) to authenticated;

create or replace function public.ezio_device_payment(p_code text, p_action text, p_payment jsonb default '{}'::jsonb)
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
    and expires_at>pg_catalog.statement_timestamp() for update;
  if not found then
    raise exception 'Ezio device credential invalid or expired' using errcode = '42501';
  end if;

  if p_action='pair' then
    update ezio_internal.devices set paired_at=coalesce(paired_at,clock_timestamp()),
      last_seen_at=clock_timestamp() where id=device.id;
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
    update ezio_internal.devices set paired_at=coalesce(paired_at,clock_timestamp()),
      last_seen_at=clock_timestamp(),last_sync_at=clock_timestamp() where id=device.id;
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
  if p_action in ('capture','review') then
    update ezio_internal.devices set paired_at=coalesce(paired_at,clock_timestamp()),
      last_seen_at=clock_timestamp(),last_sync_at=clock_timestamp() where id=device.id;
  end if;
  return '{}'::jsonb;
end;
$$;
revoke all on function public.ezio_device_payment(text,text,jsonb) from public, anon, authenticated;
grant execute on function public.ezio_device_payment(text,text,jsonb) to anon;
commit;
