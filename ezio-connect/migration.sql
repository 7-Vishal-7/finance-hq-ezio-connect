create table public.ezio_payments (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null check (id ~ '^[0-9a-f]{64}$'),
  merchant text not null check (char_length(merchant) between 1 and 120 and merchant !~ '[[:cntrl:]]'),
  amount numeric(10,3) not null check (amount > 0 and amount <= 1000000),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  posted_at timestamptz not null,
  category text not null check (category in ('Rent','Health insurance','Groceries & supplements','Transport','Gym','Mobile','Grooming','Eating out','Toiletries','Miscellaneous','Shopping')),
  reimbursable boolean not null,
  status text not null default 'pending' check (status in ('pending','verified','dismissed')),
  reviewed_at timestamptz,
  primary key(user_id,id)
);
create index ezio_payments_recent on public.ezio_payments(user_id, status, posted_at desc);
alter table public.ezio_payments enable row level security;
revoke all on public.ezio_payments from public, anon, authenticated;
grant select on public.ezio_payments to authenticated;
create policy ezio_read_own on public.ezio_payments for select to authenticated
  using ((select auth.uid()) = user_id);

create function public.ezio_capture(p_id text, p_merchant text, p_amount numeric, p_currency text,
  p_posted_at timestamptz, p_category text, p_reimbursable boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := auth.uid();
begin
  if owner_id is null or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true' then
    raise exception 'Sign in to capture payments' using errcode = '42501';
  end if;
  insert into public.ezio_payments(user_id,id,merchant,amount,currency,posted_at,category,reimbursable)
    values(owner_id,p_id,p_merchant,p_amount,p_currency,p_posted_at,p_category,p_reimbursable)
    on conflict (user_id,id) do nothing;
end;
$$;

create function public.ezio_review(p_id text, p_category text, p_reimbursable boolean, p_decision text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  payment public.ezio_payments%rowtype;
  entry_id text := 'ezio-' || p_id;
  day date;
  campaign jsonb;
  entry jsonb;
begin
  if owner_id is null or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true' then
    raise exception 'Sign in to reconcile payments' using errcode = '42501';
  end if;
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
revoke all on function public.ezio_capture(text,text,numeric,text,timestamptz,text,boolean) from public, anon, authenticated;
revoke all on function public.ezio_review(text,text,boolean,text) from public, anon, authenticated;
grant execute on function public.ezio_capture(text,text,numeric,text,timestamptz,text,boolean) to authenticated;
grant execute on function public.ezio_review(text,text,boolean,text) to authenticated;
