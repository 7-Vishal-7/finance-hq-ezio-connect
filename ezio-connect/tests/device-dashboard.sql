begin;
insert into auth.users(id) values ('4633f5b5-1d4b-4ee7-8053-81fc382fa753'), ('e1db71c5-7424-4fa2-b7e7-b4babbc7f53d');
insert into auth.sessions(id,user_id) values ('7059b8b2-3247-4e51-98ae-f47af7c627ba','4633f5b5-1d4b-4ee7-8053-81fc382fa753'),('7059b8b2-3247-4e51-98ae-f47af7c627bb','e1db71c5-7424-4fa2-b7e7-b4babbc7f53d');
set local role authenticated;
select set_config('request.jwt.claim.sub','4633f5b5-1d4b-4ee7-8053-81fc382fa753',true);
select set_config('request.jwt.claims','{"session_id":"7059b8b2-3247-4e51-98ae-f47af7c627ba"}',true);
select set_config('test.device',public.ezio_device_dashboard('issue',null,'Synthetic Galaxy')::text,true);
do $test$
declare row jsonb := public.ezio_device_dashboard('list')->'devices'->0;
begin
  if row->>'name' <> 'Synthetic Galaxy' or row->>'paired_at' is not null or row->>'last_seen_at' is not null
    or row->>'last_sync_at' is not null or row ? 'code' then raise exception 'Issue registered a device connection'; end if;
end $test$;
reset role;
set local role anon;
do $test$
begin
  perform public.ezio_device_payment(current_setting('test.device')::jsonb->>'code','pair');
  begin
    perform public.ezio_device_dashboard('list');
    raise exception 'Anonymous metadata access allowed';
  exception when insufficient_privilege then null;
  end;
end $test$;
reset role;
set local role authenticated;
do $test$
declare row jsonb := public.ezio_device_dashboard('status',(current_setting('test.device')::jsonb->>'id')::uuid)->'devices'->0;
begin
  if row->>'paired_at' is null or row->>'last_seen_at' is null or row->>'last_sync_at' is not null then
    raise exception 'Pair and sync were conflated'; end if;
end $test$;
reset role;
set local role anon;
select public.ezio_device_payment(current_setting('test.device')::jsonb->>'code','list');
reset role;
set local role authenticated;
do $test$
declare row jsonb := public.ezio_device_dashboard('list')->'devices'->0;
begin
  if row->>'last_sync_at' is null or row->>'last_seen_at' is null then raise exception 'Sync not recorded'; end if;
  perform set_config('request.jwt.claim.sub','e1db71c5-7424-4fa2-b7e7-b4babbc7f53d',true);
  perform set_config('request.jwt.claims','{"session_id":"7059b8b2-3247-4e51-98ae-f47af7c627bb"}',true);
  if public.ezio_device_dashboard('list')->'devices' <> '[]' then raise exception 'Cross-account metadata exposed'; end if;
end $test$;
rollback;
select 'Owner-only metadata, named code, authenticated pair transition, and successful sync timestamps passed' as result;
