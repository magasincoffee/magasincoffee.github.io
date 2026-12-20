\set ON_ERROR_STOP on
-- Disposable CI only; run after the native cash/capability fixtures.
\ir pos-native-prep.sql
begin;
insert into public.coffee_pos_grants_v1 values
 ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001',true,false,false,false,true),
 ('10000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001',false,true,false,false,true);
insert into coffee_pos_native_v1.menu values
 ('20000000-0000-0000-0000-000000000001','tea','L','Trà sữa mẫu',45000,true);
insert into coffee_pos_native_v1.register_shift(branch) values
 ('20000000-0000-0000-0000-000000000001');
set local role authenticated;
do $$
declare
 b uuid:='20000000-0000-0000-0000-000000000001';
 b2 uuid:='20000000-0000-0000-0000-000000000002';
 req uuid:='30000000-0000-0000-0000-000000000001';
 l jsonb:='[{"sku":"tea","size":"L","qty":1,"note":"Ít đá"}]';
 rec jsonb; row jsonb; orderid uuid;
begin
 if has_function_privilege('anon','public.coffee_pos_prep_list_v1(uuid)','EXECUTE')
   or has_function_privilege('anon','public.coffee_pos_prep_step_v1(uuid,uuid,text,text)','EXECUTE')
 then raise exception 'EXPOSED_TO_ANON';end if;

 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
 rec:=public.coffee_pos_checkout_cash_v1(b,req,l,45000,60000);
 orderid:=(rec->>'id')::uuid;
 begin
   perform public.coffee_pos_prep_list_v1(b);
   raise exception 'TEST_FAILED';
 exception when others then if sqlerrm <> 'BRANCH_PREP_NOT_ALLOWED' then raise;end if;end;

 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',true);
 row:=public.coffee_pos_prep_list_v1(b)->'orders'->0;
 if (row->>'order_id')::uuid is distinct from orderid or row->>'stage' is distinct from 'QUEUED' or
    row ?| array['total','receipt','received','actor','method'] or
    (row->'items'->0) ?| array['unit','amount','payment'] or
    row->'items'->0->>'note' is distinct from 'Ít đá'
 then raise exception 'PREP_PROJECTION_NOT_SAFE';end if;
 begin
   perform public.coffee_pos_prep_step_v1(b2,orderid,'QUEUED','MAKING');
   raise exception 'TEST_FAILED';
 exception when others then if sqlerrm <> 'BRANCH_PREP_NOT_ALLOWED' then raise;end if;end;
 begin
   perform public.coffee_pos_prep_step_v1(b,orderid,'QUEUED','READY');
   raise exception 'TEST_FAILED';
 exception when others then if sqlerrm <> 'PREP_TRANSITION_INVALID' then raise;end if;end;
 if (public.coffee_pos_prep_step_v1(b,orderid,'QUEUED','MAKING')->>'stage') is distinct from 'MAKING'
  or (public.coffee_pos_prep_step_v1(b,orderid,'QUEUED','MAKING')->>'stage') is distinct from 'MAKING'
 then raise exception 'PREP_RETRY_NOT_IDEMPOTENT';end if;
 perform public.coffee_pos_prep_step_v1(b,orderid,'MAKING','READY');
 perform public.coffee_pos_prep_step_v1(b,orderid,'READY','HANDED_OFF');
 if jsonb_array_length(public.coffee_pos_prep_list_v1(b)->'orders')<>0 then raise exception 'PREP_HANDOFF_NOT_CLEARED';end if;
end $$;
reset role;
rollback;
