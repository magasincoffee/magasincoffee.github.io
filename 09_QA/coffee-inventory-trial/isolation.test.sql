\set ON_ERROR_STOP on
do $$ begin if current_database()<>'coffee_inventory_qa' then raise exception 'ISOLATED_DATABASE_ONLY';end if;end $$;
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create function auth.uid() returns uuid language sql stable as
 $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
grant usage on schema auth to authenticated;
create table public.profiles(id uuid primary key,role text not null,status text not null,access_scope text);
insert into public.profiles values
 ('10000000-0000-0000-0000-000000000001','OWNER','ACTIVE','ALL'),
 ('10000000-0000-0000-0000-000000000002','STORE_MANAGER','ACTIVE','CN1'),
 ('10000000-0000-0000-0000-000000000003','STORE_MANAGER','ACTIVE','CN2'),
 ('10000000-0000-0000-0000-000000000004','ACCOUNTANT','ACTIVE','ALL'),
 ('10000000-0000-0000-0000-000000000005','STAFF','ACTIVE','CN1'),
 ('10000000-0000-0000-0000-000000000006','STORE_MANAGER','ACTIVE','CN10'),
 ('10000000-0000-0000-0000-000000000007','STORE_MANAGER','INACTIVE','ALL');
\ir schema.sql
begin;
do $$ begin
 if has_function_privilege('anon','public.coffee_inventory_trial_v1(text,jsonb)','execute') or
  has_function_privilege('authenticated','coffee_inventory_trial.pos(uuid,text,jsonb)','execute') or
  has_function_privilege('service_role','coffee_inventory_trial.pos(uuid,text,jsonb)','execute') or
  has_table_privilege('authenticated','coffee_inventory_trial.movements','update') or
  has_table_privilege('authenticated','coffee_inventory_trial.balance','select')
 then raise exception 'PRIVILEGE_LEAK';end if;
end $$;
set local role authenticated;
do $$
declare a uuid; rx jsonb; tx jsonb; rec jsonb; recipe jsonb; topping jsonb; v jsonb; mgr1 text:='10000000-0000-0000-0000-000000000002';
begin
 begin perform public.coffee_inventory_trial_v1('READ');raise exception 'AUTH_LEAK';exception when insufficient_privilege then null;end;
 foreach a in array array[
   '10000000-0000-0000-0000-000000000004','10000000-0000-0000-0000-000000000005',
   '10000000-0000-0000-0000-000000000006','10000000-0000-0000-0000-000000000007']::uuid[] loop
  perform set_config('request.jwt.claim.sub',a::text,true);
  begin perform public.coffee_inventory_trial_v1('READ');raise exception 'ROLE_LEAK';exception when insufficient_privilege then null;end;
 end loop;
 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
 rx:='{"request_id":"20000000-0000-0000-0000-000000000001","lines":[{"sku":"COFFEE_G","qty":1000},{"sku":"MILK_ML","qty":500},{"sku":"CUP_EA","qty":20},{"sku":"PEARL_G","qty":200}]}';
 v:=public.coffee_inventory_trial_v1('RECEIVE_CENTRAL',rx);
 if public.coffee_inventory_trial_v1('RECEIVE_CENTRAL',rx) is distinct from v then raise exception 'REPLAY_CHANGED';end if;
 begin perform public.coffee_inventory_trial_v1('RECEIVE_CENTRAL',rx||'{"lines":[{"sku":"COFFEE_G","qty":1}]}');raise exception 'REPLAY_CONFLICT_ACCEPTED';
 exception when raise_exception then if sqlerrm<>'INV_IDEMPOTENCY_CONFLICT' then raise;end if;end;
 begin perform public.coffee_inventory_trial_v1('RECEIVE_CENTRAL',rx||'{"request_id":"20000000-0000-0000-0000-000000000099","lines":[{"sku":"COFFEE_G","qty":1.5}]}');raise exception 'DECIMAL_ACCEPTED';
 exception when raise_exception then if sqlerrm<>'INV_BAD_INTEGER' then raise;end if;end;
 tx:='{"request_id":"20000000-0000-0000-0000-000000000002","branch":"CN1","lines":[{"sku":"COFFEE_G","qty":400},{"sku":"MILK_ML","qty":200},{"sku":"CUP_EA","qty":10},{"sku":"PEARL_G","qty":100}]}';
 perform public.coffee_inventory_trial_v1('DISPATCH_TRANSFER',tx);
 v:=public.coffee_inventory_trial_v1('READ');
 if jsonb_array_length(v->'sites')<>5 or v#>>'{transfers,0,state}' is distinct from 'IN_TRANSIT' then raise exception 'TRANSFER_NOT_VISIBLE';end if;
 rec:='{"request_id":"20000000-0000-0000-0000-000000000003","transfer_id":"20000000-0000-0000-0000-000000000002","lines":[{"sku":"COFFEE_G","good":390,"damaged":5},{"sku":"MILK_ML","good":200,"damaged":0},{"sku":"CUP_EA","good":10,"damaged":0},{"sku":"PEARL_G","good":100,"damaged":0}]}';
 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000003',true);
 if public.coffee_inventory_trial_v1('READ')->'transfers' is distinct from '[]'::jsonb then raise exception 'BRANCH_VISIBILITY_LEAK';end if;
 begin perform public.coffee_inventory_trial_v1('RECEIVE_TRANSFER',rec);raise exception 'FOREIGN_RECEIPT';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',mgr1,true);
 begin perform public.coffee_inventory_trial_v1('RECEIVE_CENTRAL',rx);raise exception 'MANAGER_CENTRAL_WRITE';exception when insufficient_privilege then null;end;
 begin perform public.coffee_inventory_trial_v1('RECEIVE_TRANSFER',rec||'{"lines":[{"sku":"COFFEE_G","good":390,"damaged":5}]}');raise exception 'PARTIAL_RECEIPT_ACCEPTED';
 exception when raise_exception then if sqlerrm<>'INV_MISSING_TRANSFER_LINE' then raise;end if;end;
 v:=public.coffee_inventory_trial_v1('RECEIVE_TRANSFER',rec);
 if public.coffee_inventory_trial_v1('RECEIVE_TRANSFER',rec) is distinct from v then raise exception 'RECEIPT_REPLAY_FAILED';end if;
 begin perform public.coffee_inventory_trial_v1('RECEIVE_TRANSFER',rec||'{"request_id":"20000000-0000-0000-0000-000000000098"}');raise exception 'DOUBLE_RECEIPT';
 exception when raise_exception then if sqlerrm<>'INV_ALREADY_RECEIVED' then raise;end if;end;
 v:=public.coffee_inventory_trial_v1('READ');
 if v#>>'{sites,0,code}' is distinct from 'CN1' or
    not exists(select 1 from jsonb_array_elements(v#>'{transfers,0,lines}') x where x->>'sku'='COFFEE_G'
       and x->>'good'='390' and x->>'damaged'='5' and x->>'missing'='5') then raise exception 'LOSS_OR_BAD_SCOPE';end if;
 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
 recipe:='{"request_id":"20000000-0000-0000-0000-000000000004","kind":"SIZE","code":"latte","size":"L","lines":[{"sku":"COFFEE_G","qty":20},{"sku":"MILK_ML","qty":40},{"sku":"CUP_EA","qty":1}]}';
 topping:='{"request_id":"20000000-0000-0000-0000-000000000005","kind":"TOPPING","code":"pearl","size":"","lines":[{"sku":"PEARL_G","qty":15}]}';
 perform public.coffee_inventory_trial_v1('SET_RECIPE',recipe);
 perform public.coffee_inventory_trial_v1('SET_RECIPE',topping);
end $$;
reset role;
do $$
declare one uuid:='30000000-0000-0000-0000-000000000001'; two uuid:='30000000-0000-0000-0000-000000000002';
 p jsonb; q jsonb; x jsonb; eid uuid:='40000000-0000-0000-0000-000000000001'; n int;
begin
 p:=jsonb_build_object('order_id',one,'branch','CN1','items','[{"code":"latte","size":"L","qty":2,"toppings":[{"code":"pearl","qty_per_item":2}]}]'::jsonb);
 q:=jsonb_build_object('order_id',one,'branch','CN1');
 if exists(select 1 from coffee_inventory_trial.balance where site='TRANSIT' and qty<>0) then raise exception 'TRANSIT_NOT_CLEARED';end if;
 if (select qty from coffee_inventory_trial.balance where site='CENTRAL' and sku='COFFEE_G') is distinct from 600::bigint then raise exception 'CENTRAL_WRONG';end if;
 if (select qty from coffee_inventory_trial.balance where site='CN1' and sku='COFFEE_G') is distinct from 390::bigint then raise exception 'BRANCH_WRONG_BEFORE_ORDER';end if;
 x:=coffee_inventory_trial.pos(eid,'POS_CONFIRMED',p);
 if coffee_inventory_trial.pos(eid,'POS_CONFIRMED',p) is distinct from x then raise exception 'POS_IDEMPOTENCY';end if;
 begin perform coffee_inventory_trial.pos(gen_random_uuid(),'POS_CONFIRMED',p);raise exception 'SECOND_POS_CONFIRMATION';
 exception when raise_exception then if sqlerrm<>'INV_POS_ALREADY_CONFIRMED' then raise;end if;end;
 if (select qty from coffee_inventory_trial.balance where site='CN1' and sku='COFFEE_G') is distinct from 350::bigint or
    (select qty from coffee_inventory_trial.balance where site='CN1' and sku='MILK_ML') is distinct from 120::bigint or
    (select qty from coffee_inventory_trial.balance where site='CN1' and sku='PEARL_G') is distinct from 40::bigint
 then raise exception 'PORTION_OR_SIZE_WRONG';end if;
 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
 perform public.coffee_inventory_trial_v1('SET_RECIPE',
   '{"request_id":"20000000-0000-0000-0000-000000000006","kind":"SIZE","code":"latte","size":"L","lines":[{"sku":"COFFEE_G","qty":99},{"sku":"MILK_ML","qty":40},{"sku":"CUP_EA","qty":1}]}');
 x:=coffee_inventory_trial.pos('40000000-0000-0000-0000-000000000002','POS_CANCELLED',q);
 if x->>'state' is distinct from 'CANCELLED_RESTORED' or
    (select qty from coffee_inventory_trial.balance where site='CN1' and sku='COFFEE_G') is distinct from 390::bigint or
    (select qty from coffee_inventory_trial.balance where site='CN1' and sku='PEARL_G') is distinct from 100::bigint
 then raise exception 'SNAPSHOT_RESTORE_WRONG';end if;
 begin perform coffee_inventory_trial.pos(gen_random_uuid(),'POS_CANCELLED',q);raise exception 'SECOND_RESTORE_ALLOWED';
 exception when raise_exception then if sqlerrm<>'INV_POS_WRONG_STATE' then raise;end if;end;
 q:=q||jsonb_build_object('order_id',two);
 perform coffee_inventory_trial.pos(gen_random_uuid(),'POS_CONFIRMED',q||
  '{"items":[{"code":"latte","size":"L","qty":1,"toppings":[{"code":"pearl","qty_per_item":1}]}]}');
 perform coffee_inventory_trial.pos(gen_random_uuid(),'POS_PREPARED',q);
 x:=coffee_inventory_trial.pos('40000000-0000-0000-0000-000000000003','POS_CANCELLED',q);
 if x->>'state' is distinct from 'CANCELLED_WASTE' or
    (select qty from coffee_inventory_trial.balance where site='CN1' and sku='COFFEE_G') is distinct from 291::bigint
 then raise exception 'PREPARED_WASTE_BALANCE_CHANGED';end if;
 if (select loss from coffee_inventory_trial.movements where event_id='40000000-0000-0000-0000-000000000003' and sku='COFFEE_G') is distinct from 99::bigint then raise exception 'PREPARED_WASTE_MISSING';end if;
 begin perform coffee_inventory_trial.pos(gen_random_uuid(),'POS_CONFIRMED',q||
   jsonb_build_object('order_id',gen_random_uuid(),'items','[{"code":"latte","size":"L","qty":999}]'::jsonb));
   raise exception 'NEGATIVE_STOCK_ALLOWED';
 exception when raise_exception then if sqlerrm<>'INV_INSUFFICIENT_STOCK' then raise;end if;end;
 select count(*) into n from coffee_inventory_trial.pos_orders;
 if n<>2 then raise exception 'FAILED_ORDER_LEFT_STATE';end if;
 if exists(select 1 from coffee_inventory_trial.balance b where b.qty is distinct from
   coalesce((select sum(m.delta) from coffee_inventory_trial.movements m where m.site=b.site and m.sku=b.sku),0))
 then raise exception 'LEDGER_PROJECTION_MISMATCH';end if;
end $$;
set local role authenticated;
do $$ declare b jsonb; begin
 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',true);
 perform public.coffee_inventory_trial_v1('COUNT',
   '{"request_id":"20000000-0000-0000-0000-000000000007","site":"CN1","lines":[{"sku":"COFFEE_G","qty":280}]}');
 b:=public.coffee_inventory_trial_v1('READ');
 if b#>>'{counts,0,lines,0,book}' is distinct from '291' or b#>>'{counts,0,lines,0,difference}' is distinct from '-11' or
    not exists(select 1 from jsonb_array_elements(b->'balances') y where y->>'sku'='COFFEE_G' and y->>'qty'='291')
 then raise exception 'COUNT_SHOULD_NOT_CORRECT_LEDGER';end if;
 begin perform public.coffee_inventory_trial_v1('COUNT','{"site":"CENTRAL"}');raise exception 'WRONG_SITE_COUNT';
 exception when insufficient_privilege then null;end;
end $$;
rollback;
