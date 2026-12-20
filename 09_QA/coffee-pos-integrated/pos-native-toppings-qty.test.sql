\set ON_ERROR_STOP on
\ir pos-native-toppings-qty.sql
begin;
insert into public.coffee_pos_grants_v1 values
 ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001',true,false,false,false,true);
insert into coffee_pos_native_v1.menu(branch,sku,size,label,unit_price,available) values
 ('20000000-0000-0000-0000-000000000001','tea','L','Trà sữa',45000,true);
insert into coffee_pos_native_v1.toppings values
 ('20000000-0000-0000-0000-000000000001','tea','pearls','Trân châu',7000);
insert into coffee_pos_native_v1.register_shift(branch) values
 ('20000000-0000-0000-0000-000000000001');
set local role authenticated;
do $$
declare
 b uuid:='20000000-0000-0000-0000-000000000001';
 q1 uuid:='30000000-0000-0000-0000-000000000001';
 q2 uuid:='30000000-0000-0000-0000-000000000002';
 q3 uuid:='30000000-0000-0000-0000-000000000003';
 live_line jsonb:='[{"sku":"tea","size":"L","qty":1,"toppings":["pearls","pearls"]}]';
 old_line jsonb:='[{"sku":"tea","size":"L","qty":1,"toppings":["pearls"]}]';
 receipt jsonb;
begin
 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
 begin
   perform public.coffee_pos_checkout_cash_v1(b,q1,live_line,52000,60000);
   raise exception 'TEST_FAILED';
 exception when others then if sqlerrm<>'PRICE_CHANGED_REVIEW' then raise;end if;end;
 receipt := public.coffee_pos_checkout_cash_v1(b,q1,live_line,59000,60000);
 if (receipt->>'change')::int is distinct from 1000 or
    (receipt#>>'{items,0,toppings,0,quantity}')::int is distinct from 2 or
    public.coffee_pos_checkout_cash_v1(b,q1,live_line,59000,60000) is distinct from receipt
 then raise exception 'DOUBLE_TOPPING_PRICE_OR_RETRY';end if;
 receipt := public.coffee_pos_checkout_cash_v1(b,q2,old_line,52000,52000);
 if (receipt->>'change')::int is distinct from 0 or
    (receipt#>>'{items,0,toppings,0,quantity}')::int is distinct from 1
 then raise exception 'SINGLE_PORTION_OR_EXACT_CASH';end if;
 receipt := public.coffee_pos_checkout_cash_v1(b,q3,jsonb_set(live_line,'{0,qty}','2'),118000,118000);
 if (receipt#>>'{items,0,amount}')::int is distinct from 118000 then raise exception 'PER_DRINK_MULTIPLIER';end if;
end $$;
reset role;
do $$
begin
 if not exists(select 1 from coffee_pos_native_v1.prep_queue where items#>>'{0,toppings,0}'='Trân châu ×2')
 then raise exception 'PREP_MISSING_PORTION_COUNT';end if;
 if (select count(*) from coffee_pos_native_v1.orders)<>3 then raise exception 'RETRY_DUPLICATED_ORDER';end if;
end $$;
rollback;
