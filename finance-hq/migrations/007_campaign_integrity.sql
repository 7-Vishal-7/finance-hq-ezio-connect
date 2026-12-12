begin;

alter table public.finance_snapshots add column updated_at timestamptz;
alter table public.finance_snapshots alter column updated_at set default clock_timestamp();

create table public.finance_campaign_changes (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  changed_at timestamptz not null default clock_timestamp(),
  revision text not null,
  reason text not null,
  transaction_count integer not null,
  payments_reopened integer not null default 0
);
create index finance_changes_owner_recent on public.finance_campaign_changes (user_id,id desc);
alter table public.finance_campaign_changes enable row level security;
revoke all on public.finance_campaign_changes from public, anon, authenticated;
grant select on public.finance_campaign_changes to authenticated;
create policy finance_changes_read_own on public.finance_campaign_changes
  for select to authenticated
  using ((select auth.uid())=user_id and (select ezio_internal.active_finance_session()));

create function ezio_internal.valid_campaign_date(value text)
returns boolean language sql immutable set search_path = '' as $$
  select case when value ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
    then substring(value from 1 for 4)::integer between 1900 and 9999
      and substring(value from 9 for 2)::integer <= extract(day from
        make_date(substring(value from 1 for 4)::integer,
                  substring(value from 6 for 2)::integer,1) + interval '1 month - 1 day')
    else false end
$$;

create function ezio_internal.assert_valid_campaign(p jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  entry jsonb;
  group_name text;
  field_name text;
  field_value jsonb;
  amount numeric;
  k text;
  d text;
  expenses constant text[] := array['Rent','Health insurance','Groceries & supplements','Transport','Gym','Mobile',
    'Grooming','Eating out','Toiletries','Miscellaneous','Shopping'];
  incomes constant text[] := array['Blocked account','Salary','Sublet','Family funding','Other income','Reimbursement'];
begin
  if jsonb_typeof(p) is distinct from 'object' or p->'version' is distinct from '1'::jsonb
    or jsonb_typeof(p->'tx') is distinct from 'array' or jsonb_typeof(p->'checked') is distinct from 'array'
    or octet_length(p::text)>=5000000 then
    raise exception 'Invalid campaign version, shape or size' using errcode='22023';
  end if;
  if (select count(*) <> count(distinct value->>'id') from jsonb_array_elements(p->'tx'))
     or (select count(*) <> count(distinct value) from jsonb_array_elements(p->'checked')) then
    raise exception 'Duplicate or missing ledger IDs or check-ins' using errcode='22023';
  end if;

  for entry in select value from jsonb_array_elements(p->'tx') loop
    k := entry->>'type';
    d := entry->>'date';
    if jsonb_typeof(entry) is distinct from 'object' or jsonb_typeof(entry->'id') is distinct from 'string'
      or length(entry->>'id') not between 1 and 200 or not ezio_internal.valid_campaign_date(d)
      or d not between '2026-12-01' and '2028-11-30'
      or jsonb_typeof(entry->'amount') is distinct from 'number'
      or (entry ? 'note' and (jsonb_typeof(entry->'note') <> 'string' or length(entry->>'note')>200))
      or not coalesce(case k when 'transfer' then entry->>'category'='Transfer'
        when 'adjustment' then entry->>'category'='Balance adjustment'
        when 'reimbursement' then entry->>'category'='Reimbursement'
        when 'income' then entry->>'category'=any(incomes)
        when 'expense' then entry->>'category'=any(expenses)
        when 'shared_expense' then entry->>'category'=any(expenses)
        when 'refund' then entry->>'category'=any(expenses) else false end,false) then
      raise exception 'Invalid ledger entry' using errcode='22023';
    end if;
    amount := (entry->>'amount')::numeric;
    if amount not between 0.01 and 1000000 or amount<>round(amount,2)
      or (k='transfer' and (nullif(entry->>'account','') is null or nullif(entry->>'toAccount','') is null
        or entry->>'account'=entry->>'toAccount'))
      or (k='adjustment' and coalesce(entry->>'direction','') not in ('increase','decrease'))
      or (entry ? 'balanceStatus' and coalesce(entry->>'balanceStatus','') not in ('unknown','reflected','needs_update'))
      or (entry ? 'source' and coalesce(entry->>'source','') not in ('manual','csv','ezio','settlement')) then
      raise exception 'Invalid ledger amount, account or provenance' using errcode='22023';
    end if;
  end loop;

  for entry in select value from jsonb_array_elements(p->'checked') loop
    d := entry #>> '{}';
    if jsonb_typeof(entry) <> 'string' or not ezio_internal.valid_campaign_date(d)
      or d not between '2026-12-01' and '2028-11-30' then
      raise exception 'Invalid check-in date' using errcode='22023';
    end if;
  end loop;

  if (p ? 'snapshotDate' and (jsonb_typeof(p->'snapshotDate')<>'string' or
      (p->>'snapshotDate'<>'' and not ezio_internal.valid_campaign_date(p->>'snapshotDate'))))
    or (p ? 'notes' and (jsonb_typeof(p->'notes')<>'string' or length(p->>'notes')>1000))
    or (p ? 'decTransportPaid' and jsonb_typeof(p->'decTransportPaid')<>'boolean') then
    raise exception 'Invalid campaign date, notes or preferences' using errcode='22023';
  end if;
  foreach field_name in array array['allowance','wheySaving'] loop
    if p ? field_name and (jsonb_typeof(p->field_name)<>'number' or (p->>field_name)::numeric not between 0 and 1000000000) then
      raise exception 'Invalid campaign amount %',field_name using errcode='22023';
    end if;
  end loop;
  if p ? 'closed' then
    if jsonb_typeof(p->'closed')<>'object' then
      raise exception 'Invalid monthly reviews' using errcode='22023';
    end if;
    for field_name,field_value in select key,value from jsonb_each(p->'closed') loop
      if field_name !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or field_name not between '2026-12' and '2028-11'
        or jsonb_typeof(field_value->'income') is distinct from 'number'
        or jsonb_typeof(field_value->'expenses') is distinct from 'number'
        or jsonb_typeof(field_value->'at') is distinct from 'string'
        or field_value->>'at' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' then
        raise exception 'Invalid monthly review %',field_name using errcode='22023';
      end if;
    end loop;
  end if;
  if p ? 'shopping' then
    if jsonb_typeof(p->'shopping')<>'array' then
      raise exception 'Invalid shopping goals' using errcode='22023';
    end if;
    for entry in select value from jsonb_array_elements(p->'shopping') loop
      if jsonb_typeof(entry->'name') is distinct from 'string' or length(btrim(entry->>'name'))<1
        or jsonb_typeof(entry->'amount') is distinct from 'number' or (entry->>'amount')::numeric<0
        or (entry ? 'done' and jsonb_typeof(entry->'done')<>'boolean') then
        raise exception 'Invalid shopping goal' using errcode='22023';
      end if;
    end loop;
  end if;

  foreach group_name in array array['budget','reserves','wallet','scenario','india'] loop
    if not (p ? group_name) then continue; end if;
    if jsonb_typeof(p->group_name) <> 'object' then
      raise exception 'Invalid % settings',group_name using errcode='22023';
    end if;
    for field_name,field_value in select key,value from jsonb_each(p->group_name) loop
      if group_name='wallet' and field_value='null'::jsonb then continue; end if;
      if group_name='india' and field_name in ('emiPayer','moratorium','tenureYears','fatherEmisPaid',
          'annualInterestRate','fatherRepaymentDeadline','fatherRepaymentIncludesEmis','disbursementMonth') then
        if field_value='null'::jsonb then continue; end if;
        if not (case field_name
          when 'emiPayer' then jsonb_typeof(field_value)='string' and length(btrim(field_value #>> '{}')) between 1 and 120
          when 'moratorium' then jsonb_typeof(field_value)='boolean'
          when 'fatherRepaymentIncludesEmis' then jsonb_typeof(field_value)='boolean'
          when 'fatherRepaymentDeadline' then jsonb_typeof(field_value)='string' and ezio_internal.valid_campaign_date(field_value #>> '{}')
          when 'disbursementMonth' then jsonb_typeof(field_value)='string' and (field_value #>> '{}') ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
          else case when jsonb_typeof(field_value)='number' then
            case field_name when 'fatherEmisPaid' then (field_value #>> '{}')::numeric between 0 and 1000000000
              and trunc((field_value #>> '{}')::numeric)=(field_value #>> '{}')::numeric
              when 'tenureYears' then (field_value #>> '{}')::numeric>0 and (field_value #>> '{}')::numeric<=100
              else (field_value #>> '{}')::numeric between 0 and 100 end else false end end) then
          raise exception 'Invalid India loan field %',field_name using errcode='22023';
        end if;
      elsif jsonb_typeof(field_value)<>'number' or (field_value #>> '{}')::numeric not between 0 and 1000000000 then
        raise exception 'Invalid numeric field %',field_name using errcode='22023';
      end if;
    end loop;
  end loop;

  foreach group_name in array array['liabilities','reimbursements','loanPayments','familyPayments'] loop
    if not (p ? group_name) then continue; end if;
    if jsonb_typeof(p->group_name)<>'array' then
      raise exception 'Invalid % array',group_name using errcode='22023';
    end if;
    if exists (select 1 from jsonb_array_elements(p->group_name) e
      group by e->>'id' having e->>'id' is null or count(*) > 1) then
      raise exception 'Duplicate or missing ID in %',group_name using errcode='22023';
    end if;
    for entry in select value from jsonb_array_elements(p->group_name) loop
      if group_name in ('liabilities','reimbursements') then
        if jsonb_typeof(entry->'label') is distinct from 'string' or length(btrim(entry->>'label')) not between 1 and 120
          or jsonb_typeof(entry->'amount') is distinct from 'number' or (entry->>'amount')::numeric<=0
          or (entry->>'amount')::numeric>1000000000 or coalesce(entry->>'status','') not in ('open','settled')
          or (entry->'dueDate' is distinct from 'null'::jsonb and not ezio_internal.valid_campaign_date(entry->>'dueDate'))
          or not coalesce(case group_name when 'liabilities' then entry->>'category'=any(expenses)
            else entry->>'category'='Reimbursement' end,false)
          or (entry->>'status'='settled' and (
            not ezio_internal.valid_campaign_date(entry->>'settledAt')
            or not exists (select 1 from jsonb_array_elements(p->'tx') t
              where t->>'id'=entry->>'transactionId' and t->>'date'=entry->>'settledAt'
                and t->'amount'=entry->'amount' and t->>'category'=entry->>'category'
                and t->>'type'=case group_name when 'liabilities' then 'expense' else 'reimbursement' end))) then
          raise exception 'Invalid or unlinked % settlement',group_name using errcode='22023';
        end if;
      elsif not ezio_internal.valid_campaign_date(entry->>'date') or
        (case group_name when 'loanPayments' then
          jsonb_typeof(entry->'payer') is distinct from 'string' or length(btrim(entry->>'payer')) not between 1 and 120
          or jsonb_typeof(entry->'principal') is distinct from 'number' or jsonb_typeof(entry->'interest') is distinct from 'number'
          or (entry->>'principal')::numeric not between 0 and 1000000000
          or (entry->>'interest')::numeric not between 0 and 1000000000
          or (entry->>'principal')::numeric + (entry->>'interest')::numeric <= 0
        else jsonb_typeof(entry->'amount') is distinct from 'number' or (entry->>'amount')::numeric<=0
          or (entry->>'amount')::numeric>1000000000 end) then
        raise exception 'Invalid % payment',group_name using errcode='22023';
      end if;
    end loop;
  end loop;
  if coalesce((select sum((actual.value->>'principal')::numeric)
      from jsonb_array_elements(coalesce(p->'loanPayments','[]'::jsonb)) actual),0) >
      coalesce((p->'india'->>'bankDebt')::numeric,0) then
    raise exception 'Loan repayments exceed disbursed principal' using errcode='22023';
  end if;
end;
$$;

create function ezio_internal.prepare_campaign_write()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.revision is null or new.revision !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    or (tg_op='UPDATE' and new.revision=old.revision) then
    raise exception 'A fresh campaign revision is required' using errcode='22023';
  end if;
  perform ezio_internal.assert_valid_campaign(new.payload);
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

create function ezio_internal.record_campaign_write()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  reopen_count integer;
  reason text := nullif(current_setting('ezio.campaign_reason',true),'');
begin
  update public.ezio_payments p
    set status='pending', reviewed_at=null
    where p.user_id=new.user_id and p.status='verified' and not p.reimbursable
      and not exists (select 1 from jsonb_array_elements(new.payload->'tx') item
        where item->>'id'='ezio-'||p.id and item->>'type'='expense'
          and item->>'date'=to_char((p.posted_at at time zone 'Europe/Berlin')::date,'YYYY-MM-DD')
          and item->>'category'=p.category and item->'amount'=to_jsonb(p.amount));
  get diagnostics reopen_count = row_count;
  insert into public.finance_campaign_changes(user_id,revision,reason,transaction_count,payments_reopened)
    values (new.user_id,new.revision,coalesce(reason,lower(tg_op)),jsonb_array_length(new.payload->'tx'),reopen_count);
  delete from public.finance_campaign_changes where user_id=new.user_id and id in (
    select id from public.finance_campaign_changes where user_id=new.user_id order by id desc offset 100
  );
  return null;
end;
$$;

create trigger finance_campaign_before_write before insert or update on public.finance_snapshots
for each row execute function ezio_internal.prepare_campaign_write();
create trigger finance_campaign_after_write after insert or update on public.finance_snapshots
for each row execute function ezio_internal.record_campaign_write();

create function public.save_finance_campaign(p_expected text,p_revision text,p_payload jsonb)
returns text language plpgsql security definer set search_path='' as $$
declare
  owner_id uuid := auth.uid();
  observed text;
begin
  if not ezio_internal.active_finance_session() then
    raise exception 'Active Finance HQ session required' using errcode='42501';
  end if;
  if p_revision is not distinct from p_expected then
    raise exception 'A fresh campaign revision is required' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner_id::text,701));
  select revision into observed from public.finance_snapshots where user_id=owner_id for update;
  if observed=p_revision then return observed; end if;
  if observed is distinct from p_expected then return null; end if;
  perform set_config('ezio.campaign_reason','save',true);
  if observed is null then
    insert into public.finance_snapshots(user_id,payload,revision) values(owner_id,p_payload,p_revision);
  else
    update public.finance_snapshots set payload=p_payload,revision=p_revision where user_id=owner_id;
  end if;
  return p_revision;
end;
$$;

revoke all on function public.save_finance_campaign(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.save_finance_campaign(text,text,jsonb) to authenticated;
revoke insert,update on public.finance_snapshots from authenticated;
revoke all on function ezio_internal.valid_campaign_date(text) from public,anon,authenticated;
revoke all on function ezio_internal.assert_valid_campaign(jsonb) from public,anon,authenticated;
revoke all on function ezio_internal.prepare_campaign_write() from public,anon,authenticated;
revoke all on function ezio_internal.record_campaign_write() from public,anon,authenticated;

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
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner_id::text, 701));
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

    perform set_config('ezio.campaign_reason','payment_review',true);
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
        'category',p_category,'amount',payment.amount,'note',left(payment.merchant || ' · Expatrio',200),
        'source','ezio','account','Expatrio','balanceStatus','unknown');
      campaign := jsonb_set(campaign,'{tx}',(campaign -> 'tx') || jsonb_build_array(entry));
      campaign := campaign #- array['closed',to_char(day,'YYYY-MM')];
      update public.finance_snapshots set payload=campaign,revision=gen_random_uuid()::text where user_id=owner_id;
    elsif not exists (select 1 from jsonb_array_elements(campaign->'tx') t
      where t->>'id'=entry_id and t->>'type'='expense' and t->>'date'=to_char(day,'YYYY-MM-DD')
        and t->>'category'=p_category and t->'amount'=to_jsonb(payment.amount)) then
      raise exception 'The linked ledger transaction differs. Correct or remove that entry before verifying again.'
        using errcode='22023';
    end if;
  end if;

  update public.ezio_payments set
    status=case when p_decision='verify' then 'verified' else 'dismissed' end,
    reviewed_at=now(), category=p_category, reimbursable=p_reimbursable
    where user_id=owner_id and id=p_id;
end;
$$;

create or replace function public.ezio_review(p_id text, p_category text, p_reimbursable boolean, p_decision text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not ezio_internal.active_finance_session() then
    raise exception 'Active Finance HQ session required' using errcode='42501';
  end if;
  perform ezio_internal.review_for(auth.uid(),p_id,p_category,p_reimbursable,p_decision);
end;
$$;

create or replace function public.replace_finance_campaign(p_expected text,p_revision text,p_current jsonb,
  p_replacement jsonb,p_reason text)
returns text language plpgsql security definer set search_path='' as $$
begin
  if not ezio_internal.active_finance_session() then
    raise exception 'Active Finance HQ session required' using errcode='42501';
  end if;
  perform set_config('ezio.campaign_reason',p_reason,true);
  return ezio_internal.replace_finance_campaign(p_expected,p_revision,p_current,p_replacement,p_reason);
end;
$$;

commit;
