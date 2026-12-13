begin;
insert into auth.users(id) values ('4633f5b5-1d4b-4ee7-8053-81fc382fa753'), ('e1db71c5-7424-4fa2-b7e7-b4babbc7f53d');
insert into auth.sessions(id,user_id) values ('7059b8b2-3247-4e51-98ae-f47af7c627ba','4633f5b5-1d4b-4ee7-8053-81fc382fa753'),('7059b8b2-3247-4e51-98ae-f47af7c627bb','e1db71c5-7424-4fa2-b7e7-b4babbc7f53d');
set local role authenticated;
select set_config('request.jwt.claim.sub','4633f5b5-1d4b-4ee7-8053-81fc382fa753',true);
select set_config('request.jwt.claims','{"session_id":"7059b8b2-3247-4e51-98ae-f47af7c627ba"}',true);
select set_config('test.integrity_device',public.ezio_device_dashboard('issue',null,'Synthetic device')::text,true);
do $test$
declare
  blank jsonb := '{"version":1,"tx":[],"checked":[],"wallet":{"Sample":null},"india":{"emiPayer":"Father","moratorium":false,"tenureYears":8,"fatherEmisPaid":null,"annualInterestRate":4.25,"fatherRepaymentDeadline":null,"fatherRepaymentIncludesEmis":true}}';
  first_rev text := gen_random_uuid()::text;
  next_rev text := gen_random_uuid()::text;
begin
  if public.save_finance_campaign(null,first_rev,blank) <> first_rev then raise exception 'Initial save failed'; end if;
  if public.save_finance_campaign(null,next_rev,blank) is not null then raise exception 'Stale write succeeded'; end if;
  begin
    perform public.replace_finance_campaign('stale-revision',next_rev,null,blank || '{"notes":"stale attempt"}','restore');
    raise exception 'Stale recovery reached storage';
  exception when serialization_failure then null;
  end;
  begin
    perform public.replace_finance_campaign(first_rev,next_rev,null,blank || '{"checked":["2027-02-29"]}','restore');
    raise exception 'Invalid recovery reached storage';
  exception when invalid_parameter_value then null;
  end;
  if (select count(*) from public.finance_snapshots where payload=blank and revision=first_rev) <> 1
    or exists (select 1 from public.finance_recovery_snapshots) then
    raise exception 'Failed recovery modified a legitimate record or history';
  end if;
  begin
    perform public.save_finance_campaign(first_rev,next_rev,blank || '{"checked":["2026-12-01","2026-12-01"]}');
    raise exception 'Duplicate dates reached storage';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.save_finance_campaign(first_rev,next_rev,blank || '{"checked":["2027-02-29"]}');
    raise exception 'Invalid date reached storage';
  exception when invalid_parameter_value then null;
  end;
  perform public.replace_finance_campaign(first_rev,next_rev,null,blank || '{"notes":"synthetic"}','restore');
  if (select count(*) from public.finance_recovery_snapshots where payload->'india'=blank->'india') <> 1
    or (select count(*) from public.finance_snapshots where updated_at is not null and payload->'india'=blank->'india') <> 1 then
    raise exception 'Null loan fields or snapshot history were lost';
  end if;
  perform public.ezio_capture(repeat('c',64),'Synthetic market',9.40,'EUR','2026-12-12 08:00:00+00','Shopping',false);
  perform public.ezio_review(repeat('c',64),'Shopping',false,'verify');
  if (select count(*) from public.finance_snapshots where jsonb_array_length(payload->'tx')=1) <> 1 then
    raise exception 'Verified payment was not added';
  end if;
  select revision into next_rev from public.finance_snapshots;
  perform public.save_finance_campaign(next_rev,gen_random_uuid()::text,blank);
  if (select count(*) from public.ezio_payments where status='pending') <> 1
    or (select count(*) from public.finance_campaign_changes where payments_reopened=1) <> 1 then
    raise exception 'Removed ledger payment still verified';
  end if;

  perform set_config('request.jwt.claim.sub','e1db71c5-7424-4fa2-b7e7-b4babbc7f53d',true);
  perform set_config('request.jwt.claims','{"session_id":"7059b8b2-3247-4e51-98ae-f47af7c627bb"}',true);
  if exists (select 1 from public.finance_campaign_changes) or exists (select 1 from public.finance_snapshots)
    or public.save_finance_campaign(next_rev,gen_random_uuid()::text,blank) is not null then
    raise exception 'Cross-account read or revision accepted';
  end if;
end $test$;
reset role;
set local role anon;
do $test$
declare result jsonb;
begin
  result := public.ezio_device_payment(current_setting('test.integrity_device')::jsonb->>'code','list');
  if jsonb_array_length(result) <> 1 then raise exception 'Existing device credential no longer works'; end if;
end $test$;
rollback;
select 'Server validation, stale writes, owner isolation, lossless recovery and existing device pairing passed' as result;
