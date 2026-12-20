\set ON_ERROR_STOP on
-- Run after pos-actor-access.test.sql in the disposable database.
\ir pos-native-cash.sql
\ir pos-catalog.sql

begin;
insert into public.coffee_pos_grants_v1 values
 ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001',true,false,false,false,true),
 ('10000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001',false,true,false,false,true),
 ('10000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000001',true,false,false,false,true);
insert into coffee_pos_native_v1.menu values
 ('20000000-0000-0000-0000-000000000001','tea','L','Trà sữa mẫu',45000,true),
 ('20000000-0000-0000-0000-000000000002','tea','L','Trà sữa mẫu CN2',49000,true);
insert into coffee_pos_native_v1.toppings values
 ('20000000-0000-0000-0000-000000000001','tea','pearls','Trân châu',7000);
insert into coffee_pos_native_v1.register_shift(branch) values
 ('20000000-0000-0000-0000-000000000001'),('20000000-0000-0000-0000-000000000002');

do $$
begin
 if has_function_privilege('anon','public.coffee_pos_checkout_cash_v1(uuid,uuid,jsonb,bigint,bigint)','EXECUTE')
   or has_schema_privilege('anon','coffee_pos_native_v1','USAGE')
   or has_table_privilege('authenticated','coffee_pos_native_v1.orders','INSERT')
   or has_table_privilege('authenticated','coffee_pos_native_v1.orders','SELECT')
   or has_table_privilege('authenticated','coffee_pos_native_v1.prep_queue','UPDATE')
 then raise exception 'NATIVE_SECURITY_BOUNDARY'; end if;
end $$;

set local role authenticated;
do $$
declare
 b uuid:='20000000-0000-0000-0000-000000000001';
 req uuid:='30000000-0000-0000-0000-000000000001';
 l jsonb:='[{"sku":"tea","size":"L","qty":1,"toppings":["pearls"],"note":"Ít đá"}]';
 r jsonb;
begin
 begin
  perform public.coffee_pos_checkout_cash_v1(b,req,l,52000,60000);
  raise exception 'TEST_FAILED';
 exception when others then if sqlerrm <> 'MISSING_ID' then raise; end if; end;

 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',true);
 begin
  perform public.coffee_pos_catalog_v1(b);
  raise exception 'TEST_FAILED';
 exception when others then if sqlerrm <> 'BRANCH_SELL_NOT_ALLOWED' then raise; end if; end;
 begin
  perform public.coffee_pos_checkout_cash_v1(b,req,l,52000,60000);
  raise exception 'TEST_FAILED';
 exception when others then if sqlerrm <> 'BRANCH_SELL_NOT_ALLOWED' then raise; end if; end;

 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000003',true);
 begin
  perform public.coffee_pos_checkout_cash_v1(b,req,l,52000,60000);
  raise exception 'TEST_FAILED';
 exception when others then if sqlerrm <> 'BRANCH_SELL_NOT_ALLOWED' then raise; end if; end;

 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
 begin
  perform public.coffee_pos_checkout_cash_v1('20000000-0000-0000-0000-000000000002',req,l,52000,60000);
  raise exception 'TEST_FAILED';
 exception when others then if sqlerrm <> 'BRANCH_SELL_NOT_ALLOWED' then raise; end if; end;
 begin
  perform public.coffee_pos_checkout_cash_v1(b,req,l,45000,60000);
  raise exception 'TEST_FAILED';
 exception when others then if sqlerrm <> 'PRICE_CHANGED_REVIEW' then raise; end if; end;
 begin
  perform public.coffee_pos_checkout_cash_v1(b,req,l,52000,50000);
  raise exception 'TEST_FAILED';
 exception when others then if sqlerrm <> 'PAYMENT_AMOUNT_MISMATCH' then raise; end if; end;
 begin
  perform public.coffee_pos_checkout_cash_v1(b,req,'[{"sku":"tea","size":"L","qty":1,"toppings":[42]}]',45000,45000);
  raise exception 'TEST_FAILED';
 exception when others then if sqlerrm <> 'INVALID_TOPPINGS' then raise; end if; end;

 if (public.coffee_pos_catalog_v1(b)->0->>'unit_price')::int is distinct from 45000
    or (public.coffee_pos_catalog_v1(b)->0->'toppings'->0->>'price')::int is distinct from 7000
 then raise exception 'WRONG_CATALOG'; end if;
 begin
  perform public.coffee_pos_catalog_v1('20000000-0000-0000-0000-000000000002');
  raise exception 'TEST_FAILED';
 exception when others then if sqlerrm <> 'BRANCH_SELL_NOT_ALLOWED' then raise; end if; end;
 r:=public.coffee_pos_checkout_cash_v1(b,req,l,52000,60000);
 if (r->>'total')::bigint<>52000 or (r->>'change')::bigint<>8000 or r->>'method'<>'CASH'
   or public.coffee_pos_checkout_cash_v1(b,req,l,52000,60000) is distinct from r
 then raise exception 'NATIVE_CHECKOUT_OR_RETRY'; end if;
 begin
  perform public.coffee_pos_checkout_cash_v1(b,req,l,52000,70000);
  raise exception 'TEST_FAILED';
 exception when others then if sqlerrm <> 'REQUEST_CONFLICT' then raise; end if; end;
end $$;
reset role;
do $$
begin
 if (select count(*) from coffee_pos_native_v1.orders)<>1
    or (select count(*) from coffee_pos_native_v1.prep_queue)<>1
    or not exists(select 1 from coffee_pos_native_v1.prep_queue p
      join coffee_pos_native_v1.orders o on p.order_id=o.id and p.branch=o.branch
      where not (p.items->0 ? 'amount') and not (p.items->0 ? 'payment'))
 then raise exception 'ORDER_PREP_ATOMICITY';end if;
end $$;
rollback;
