begin;
insert into auth.users(id) values ('4633f5b5-1d4b-4ee7-8053-81fc382fa753'), ('e1db71c5-7424-4fa2-b7e7-b4babbc7f53d');
insert into auth.sessions(id,user_id) values ('7059b8b2-3247-4e51-98ae-f47af7c627ba','4633f5b5-1d4b-4ee7-8053-81fc382fa753'),('7059b8b2-3247-4e51-98ae-f47af7c627bb','e1db71c5-7424-4fa2-b7e7-b4babbc7f53d');
set local role authenticated;
select set_config('request.jwt.claim.sub','4633f5b5-1d4b-4ee7-8053-81fc382fa753',true);
select set_config('request.jwt.claims','{"session_id":"7059b8b2-3247-4e51-98ae-f47af7c627ba"}',true);
select set_config('test.device',public.ezio_manage_device('issue')::text,true);
select set_config('test.expired',public.ezio_manage_device('issue')::text,true);
select set_config('request.jwt.claim.sub','e1db71c5-7424-4fa2-b7e7-b4babbc7f53d',true);
select set_config('request.jwt.claims','{"session_id":"7059b8b2-3247-4e51-98ae-f47af7c627bb"}',true);
select public.ezio_manage_device('revoke',(current_setting('test.device')::jsonb->>'id')::uuid);
select set_config('test.other',public.ezio_manage_device('issue')::text,true);
reset role;
update ezio_internal.devices set expires_at=now()-interval '1 second' where id=(current_setting('test.expired')::jsonb->>'id')::uuid;
set local role anon;
do $test$
declare
  code text := current_setting('test.device')::jsonb->>'code';
  other_code text := current_setting('test.other')::jsonb->>'code';
  old_code text := current_setting('test.expired')::jsonb->>'code';
  item jsonb := jsonb_build_object('p_id',repeat('a',64),'p_merchant','Synthetic Store','p_amount',49.98,
    'p_currency','EUR','p_posted_at','2026-12-05 13:15:00+00','p_category','Shopping','p_reimbursable',false);
begin
  if public.ezio_device_payment(code,'pair')->>'owner' <> '4633f5b5-1d4b-4ee7-8053-81fc382fa753' then raise exception 'Wrong owner'; end if;
  perform public.ezio_device_payment(code,'capture',item);
  perform public.ezio_device_payment(code,'capture',item);
  if jsonb_array_length(public.ezio_device_payment(code,'list')) <> 1
    or public.ezio_device_payment(code,'list')->0->>'status' <> 'pending'
    or public.ezio_device_payment(other_code,'list') <> '[]' then raise exception 'Wrong payment data'; end if;
  begin
    perform public.ezio_device_payment(other_code,'review',item || '{"p_decision":"verify"}');
    raise exception 'Other device could review payment';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.ezio_device_payment(old_code,'list');
    raise exception 'Expired code accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.finance_snapshots;
    raise exception 'Campaign records readable';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.finance_recovery_snapshots;
    raise exception 'Recovery records readable';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.ezio_manage_device('issue');
    raise exception 'Scoped request could create devices';
  exception when insufficient_privilege then null;
  end;
  perform public.ezio_device_payment(code,'review',item || '{"p_decision":"verify"}');
  perform public.ezio_device_payment(code,'review',item || '{"p_decision":"verify"}');
  perform public.ezio_device_payment(code,'capture',item);
end
$test$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','4633f5b5-1d4b-4ee7-8053-81fc382fa753',true);
select set_config('request.jwt.claims','{"session_id":"7059b8b2-3247-4e51-98ae-f47af7c627ba"}',true);
do $test$ begin
  if (select jsonb_array_length(payload->'tx') from public.finance_snapshots) <> 1 then raise exception 'Missing ledger entry'; end if;
  if (select count(*) from public.ezio_payments where status='verified') <> 1 then raise exception 'Capture replay recreated payment'; end if;
  perform public.ezio_manage_device('revoke',(current_setting('test.device')::jsonb->>'id')::uuid);
end $test$;
reset role;
set local role anon;
do $test$ begin
  begin
    perform public.ezio_device_payment(current_setting('test.device')::jsonb->>'code','list');
    raise exception 'Revoked device can list';
  exception when insufficient_privilege then null;
  end;
end $test$;
rollback;
select 'Owner-only issuance and remote revocation, expired token denial, minimum payment access and shared ledger pipeline passed' as result;
