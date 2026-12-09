begin;
insert into auth.users(id) values ('4633f5b5-1d4b-4ee7-8053-81fc382fa753'), ('e1db71c5-7424-4fa2-b7e7-b4babbc7f53d');
set local role authenticated;
select set_config('request.jwt.claim.sub','4633f5b5-1d4b-4ee7-8053-81fc382fa753',true);
do $test$
declare
  first_id text := repeat('a',64);
  business_id text := repeat('b',64);
  old_id text := repeat('c',64);
  duplicate_id text := repeat('d',64);
  date_in_campaign timestamptz := '2026-12-05 13:15:00+00';
  outcome jsonb;
begin
  perform public.ezio_capture(first_id,'Synthetic Market',49.98,'EUR',date_in_campaign,'Groceries & supplements',false);
  perform public.ezio_capture(first_id,'Synthetic Market',49.98,'EUR',date_in_campaign,'Groceries & supplements',false);
  if (select count(*) from public.ezio_payments where status='pending') <> 1
    or exists (select 1 from public.finance_snapshots) then raise exception 'Pending state or capture dedup failed'; end if;

  perform public.ezio_review(first_id,'Groceries & supplements',false,'verify');
  perform public.ezio_review(first_id,'Groceries & supplements',false,'verify');
  select payload -> 'tx' into outcome from public.finance_snapshots;
  if jsonb_array_length(outcome) <> 1 or (outcome -> 0 ->> 'amount')::numeric <> 49.98
    or outcome -> 0 ->> 'date' <> '2026-12-05' then raise exception 'Verified ledger entry incorrect'; end if;

  perform public.ezio_capture(business_id,'Synthetic Office',28.00,'EUR',date_in_campaign,'Shopping',true);
  perform public.ezio_review(business_id,'Shopping',true,'verify');
  if (select payload -> 'tx' from public.finance_snapshots) <> outcome
    or not exists(select 1 from public.ezio_payments where id=business_id and status='verified' and reimbursable)
    then raise exception 'Reimbursement isolation failed'; end if;

  perform public.ezio_capture(old_id,'Synthetic Old',2,'EUR','2026-11-30 20:00:00+00','Shopping',false);
  begin
    perform public.ezio_review(old_id,'Shopping',false,'verify');
    raise exception 'Out-of-campaign entry accepted';
  exception when raise_exception then
    if sqlerrm not like '%outside the Finance HQ campaign%' then raise; end if;
  end;
  if not exists(select 1 from public.ezio_payments where id=old_id and status='pending') then
    raise exception 'Failed verification changed pending state'; end if;

  perform public.ezio_capture(duplicate_id,'Synthetic already logged',4,'EUR',date_in_campaign,'Shopping',false);
  perform public.ezio_review(duplicate_id,'Shopping',false,'dismiss');
  if (select payload -> 'tx' from public.finance_snapshots) <> outcome then raise exception 'Dismiss changed ledger'; end if;

  perform set_config('request.jwt.claim.sub','e1db71c5-7424-4fa2-b7e7-b4babbc7f53d',true);
  if exists (select 1 from public.ezio_payments) or exists (select 1 from public.finance_snapshots) then
    raise exception 'Cross-account read allowed'; end if;
  begin
    perform public.ezio_review(first_id,'Shopping',false,'verify');
    raise exception 'Cross-account review allowed';
  exception when insufficient_privilege then null;
  end;
end
$test$;
reset role;
set local role anon;
do $test$ begin
  begin
    perform 1 from public.ezio_payments;
    raise exception 'Anonymous read allowed';
  exception when insufficient_privilege then null;
  end;
end $test$;
rollback;
select 'Synthetic capture, idempotency, ledger reconciliation, reimbursement separation and account isolation passed' as result;
