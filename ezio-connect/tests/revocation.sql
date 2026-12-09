begin;
insert into auth.users(id) values ('4633f5b5-1d4b-4ee7-8053-81fc382fa753'), ('e1db71c5-7424-4fa2-b7e7-b4babbc7f53d');
insert into auth.sessions(id,user_id) values ('7059b8b2-3247-4e51-98ae-f47af7c627ba','4633f5b5-1d4b-4ee7-8053-81fc382fa753');
set local role authenticated;
select set_config('request.jwt.claim.sub','4633f5b5-1d4b-4ee7-8053-81fc382fa753',true);
select set_config('request.jwt.claims','{"session_id":"7059b8b2-3247-4e51-98ae-f47af7c627ba"}',true);
do $test$
declare blank jsonb := '{"version":1,"tx":[],"checked":[]}';
begin
  perform public.replace_finance_campaign(null,gen_random_uuid()::text,blank,blank,'reset');
  perform public.ezio_capture(repeat('a',64),'Synthetic Store',49.98,'EUR','2026-12-05','Shopping',false);
  begin
    perform public.ezio_capture(repeat('b',64),'Smith ４１２３ ５６７８ ９０１２ ３４５６',49.98,'EUR','2026-12-05','Shopping',false);
    raise exception 'Sensitive merchant accepted';
  exception when invalid_parameter_value then null;
  end;
  perform public.ezio_review(repeat('a',64),'Shopping',false,'verify');
  if (select count(*) from public.ezio_payments) <> 1
    or (select count(*) from public.finance_recovery_snapshots) <> 1
    or (select jsonb_array_length(payload->'tx') from public.finance_snapshots) <> 1
    then raise exception 'Active session flow failed'; end if;

  perform set_config('request.jwt.claim.sub','e1db71c5-7424-4fa2-b7e7-b4babbc7f53d',true);
  if exists(select from public.ezio_payments) or exists(select from public.finance_snapshots) then
    raise exception 'Other account could read captured rows'; end if;
  perform set_config('request.jwt.claim.sub','4633f5b5-1d4b-4ee7-8053-81fc382fa753',true);
end
$test$;
reset role;
delete from auth.sessions where id='7059b8b2-3247-4e51-98ae-f47af7c627ba';
set local role authenticated;
do $test$
begin
  if exists(select from public.ezio_payments) or exists(select from public.finance_snapshots)
    or exists(select from public.finance_recovery_snapshots) then raise exception 'Revoked session could read rows'; end if;
  begin
    perform public.ezio_capture(repeat('c',64),'Synthetic Store',49.98,'EUR','2026-12-05','Shopping',false);
    raise exception 'Revoked session could capture';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.ezio_review(repeat('a',64),'Shopping',false,'dismiss');
    raise exception 'Revoked session could review';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.replace_finance_campaign(null,gen_random_uuid()::text,'{}','{}','reset');
    raise exception 'Revoked session could replace';
  exception when insufficient_privilege then null;
  end;
  begin
    perform ezio_internal.ezio_review(repeat('a',64),'Shopping',false,'dismiss');
    raise exception 'Private operation accessible';
  exception when insufficient_privilege then null;
  end;
end $test$;
rollback;
select 'Session checks, revocation, secure merchant admission and owner isolation passed' as result;
