\set ON_ERROR_STOP on
begin;
insert into coffee_pos_fixture.members values
 ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001',true,true),
 ('10000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001',false,true),
 ('10000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000001',true,false);
insert into coffee_pos_fixture.menu values
 ('20000000-0000-0000-0000-000000000001','tea','L','Trà sữa mẫu',45000,true),
 ('20000000-0000-0000-0000-000000000002','tea','L','Trà sữa mẫu CN2',49000,true);
insert into coffee_pos_fixture.toppings values
 ('20000000-0000-0000-0000-000000000001','tea','pearls','Trân châu',7000);
insert into coffee_pos_fixture.register_shift(branch) values
 ('20000000-0000-0000-0000-000000000001'),('20000000-0000-0000-0000-000000000002');

do $$
begin
 if has_schema_privilege('authenticated','coffee_pos_fixture','USAGE')
   or has_schema_privilege('anon','coffee_pos_fixture','USAGE')
   or has_table_privilege('pos_fixture_backend','coffee_pos_fixture.orders','INSERT')
   or not has_function_privilege('pos_fixture_backend','coffee_pos_fixture.checkout(uuid,uuid,uuid,jsonb,bigint,text,bigint)','EXECUTE')
 then raise exception 'PRIVATE_WRITE_BOUNDARY';end if;
end $$;

set local role pos_fixture_backend;
do $$
declare
 a uuid:='10000000-0000-0000-0000-000000000001';
 b uuid:='20000000-0000-0000-0000-000000000001';
 req uuid:='30000000-0000-0000-0000-000000000001';
 req2 uuid:='30000000-0000-0000-0000-000000000002';
 l jsonb:='[{"sku":"tea","size":"L","qty":1,"toppings":["pearls"],"note":"Ít đá"}]';
 r jsonb;r2 jsonb;
begin
 begin
   perform coffee_pos_fixture.checkout(a,'20000000-0000-0000-0000-000000000002',req,l,52000,'CASH',60000);
   raise exception 'FAIL_CROSS_BRANCH';
 exception when others then if sqlerrm<>'BRANCH_SELL_NOT_ALLOWED' then raise;end if;end;
 begin
   perform coffee_pos_fixture.checkout('10000000-0000-0000-0000-000000000002',b,req,l,52000,'CASH',60000);
   raise exception 'FAIL_PREP_CAN_SELL';
 exception when others then if sqlerrm<>'BRANCH_SELL_NOT_ALLOWED' then raise;end if;end;
 begin
   perform coffee_pos_fixture.checkout('10000000-0000-0000-0000-000000000003',b,req,l,52000,'CASH',60000);
   raise exception 'FAIL_DISABLED_ACTOR';
 exception when others then if sqlerrm<>'BRANCH_SELL_NOT_ALLOWED' then raise;end if;end;
 begin
   perform coffee_pos_fixture.checkout(a,b,req,l,45000,'CASH',60000);
   raise exception 'FAIL_WRONG_PRICE';
 exception when others then if sqlerrm<>'PRICE_CHANGED_REVIEW' then raise;end if;end;
 begin
   perform coffee_pos_fixture.checkout(a,b,req,l,52000,'TRANSFER',51999);
   raise exception 'FAIL_UNDERPAY';
 exception when others then if sqlerrm<>'PAYMENT_AMOUNT_MISMATCH' then raise;end if;end;
 begin
   perform coffee_pos_fixture.checkout(a,b,req,'[{"sku":"tea","size":"L","qty":1,"toppings":["pearls","pearls"]}]',59000,'CASH',60000);
   raise exception 'FAIL_DUPLICATE_TOPPING';
 exception when others then if sqlerrm<>'INVALID_TOPPINGS' then raise;end if;end;
 r:=coffee_pos_fixture.checkout(a,b,req,l,52000,'CASH',60000);
 r2:=coffee_pos_fixture.checkout(a,b,req,l,52000,'CASH',60000);
 if r is distinct from r2 or r->>'total'<>'52000' or r->>'change'<>'8000' then raise exception 'FAIL_RECEIPT_RETRY';end if;
 begin
   perform coffee_pos_fixture.checkout(a,b,req,l,52000,'CASH',70000);
   raise exception 'FAIL_CONFLICTING_RETRY';
 exception when others then if sqlerrm<>'REQUEST_CONFLICT' then raise;end if;end;
end $$;
reset role;

do $$
begin
 if (select count(*) from coffee_pos_fixture.orders)<>1
    or (select count(*) from coffee_pos_fixture.prep_queue)<>1
    or (select items#>>'{0,note}' from coffee_pos_fixture.prep_queue)<>'Ít đá'
    or exists(select 1 from coffee_pos_fixture.prep_queue where items->0 ? 'amount' or items->0 ? 'payment')
 then raise exception 'FAIL_ATOMIC_OR_PREP_SCOPE';end if;
end $$;

-- Force prep insert error within a subtransaction, prove the order rolls back.
create function pg_temp.fail_prep() returns trigger language plpgsql as $$
begin raise exception 'SIMULATED_PREP_FAIL';end $$;
create trigger simulate_prep_failure before insert on coffee_pos_fixture.prep_queue
for each row execute function pg_temp.fail_prep();
set local role pos_fixture_backend;
do $$
begin
 begin
   perform coffee_pos_fixture.checkout('10000000-0000-0000-0000-000000000001',
     '20000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000002',
     '[{"sku":"tea","size":"L","qty":1,"toppings":["pearls"]}]',52000,'TRANSFER',52000);
   raise exception 'FAIL_EXPECTED_INJECTION';
 exception when others then if sqlerrm<>'SIMULATED_PREP_FAIL' then raise;end if;end;
end $$;
reset role;
do $$ begin
 if (select count(*) from coffee_pos_fixture.orders)<>1
 or (select count(*) from coffee_pos_fixture.prep_queue)<>1 then raise exception 'ORDER_WITHOUT_PREP';end if;
 raise notice 'COFFEE_POS_PRIVATE_ATOMIC_CHECKOUT_PASS';
end $$;
rollback;
