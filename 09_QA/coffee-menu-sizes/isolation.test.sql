\set ON_ERROR_STOP on
-- Entry point follows the production-source isolated checkout test chain.
insert into public.coffee_pos_grants_v1(actor_id,branch_id,can_manage_menu)
select '10000000-0000-0000-0000-000000000005',id,true from public.stores where code in('CN1','CN2','CN3','CN4');
insert into public.coffee_pos_grants_v1(actor_id,branch_id,can_sell)
select '10000000-0000-0000-0000-000000000001',id,true from public.stores where code in('CN1','CN2','CN3','CN4');
insert into coffee_pos_native_v1.menu(branch,sku,size,label,unit_price,available,group_name)
select s.id,'qa'||lpad(n::text,3,'0'),v.size,'Món thử '||n,case when v.size='L' then 45000 else 39000 end,true,
 case when n<=15 then 'Nhóm A' else 'Nhóm B' end
from public.stores s cross join generate_series(1,34) n cross join (values('L'),('M')) v(size)
where s.code in('CN1','CN2','CN3','CN4') and (v.size='L' or n<=18);
insert into coffee_pos_native_v1.toppings(branch,sku,topping_id,label,cost)
select s.id,'qa'||lpad(n::text,3,'0'),'tp'||m,'Topping thử '||m,5000 from public.stores s
cross join generate_series(1,34) n cross join generate_series(1,11) m where s.code in('CN1','CN2','CN3','CN4');
insert into coffee_pos_native_v1.menu values ('20000000-0000-0000-0000-000000000001','PILOT-TRA-SUA','L','Thử cũ',12345,false,'Nhóm ẩn');
insert into coffee_pos_native_v1.toppings values ('20000000-0000-0000-0000-000000000001','PILOT-TRA-SUA','hidden_old','Ẩn cũ',789);
insert into coffee_pos_native_v1.register_shift(branch) values ('20000000-0000-0000-0000-000000000001');
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',false);
select public.coffee_pos_checkout_cash_v1('20000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001',
 '[{"sku":"qa001","size":"L","qty":2,"toppings":["tp1","tp1"]}]',110000,110000);
create temp table before_menu as select * from coffee_pos_native_v1.menu;
create temp table before_toppings as select * from coffee_pos_native_v1.toppings;
create temp table before_orders as select * from coffee_pos_native_v1.orders;
create temp table before_prep as select * from coffee_pos_native_v1.prep_queue;
\ir ../coffee-menu-components/schema.sql
\ir schema.sql
do $$
begin
 if exists((select * from before_menu except all select * from coffee_pos_native_v1.menu) union all
 (select * from coffee_pos_native_v1.menu except all select * from before_menu)) or
 (select count(*) from coffee_pos_native_v1.size_links)<>52 or
 has_function_privilege('anon','public.coffee_pos_menu_sizes_v1(uuid,text,jsonb)','execute') or
 has_table_privilege('authenticated','coffee_pos_native_v1.size_links','select') then raise exception 'BASELINE_CHANGED';end if;
end $$;
set role authenticated;
do $$
declare b uuid:='20000000-0000-0000-0000-000000000001'; cid text; q jsonb; a jsonb;
begin
 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
 begin perform public.coffee_pos_menu_sizes_v1(b,'READ');raise exception 'STAFF_ALLOWED';exception when others then if sqlerrm<>'BRANCH_MENU_NOT_ALLOWED' then raise;end if;end;
 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000005',true);
 cid:=public.coffee_pos_menu_components_v1(b,'READ')#>>'{categories,0,id}';
 perform public.coffee_pos_menu_sizes_v1(b,'SAVE_SIZE','{"request_id":"40000000-0000-0000-0000-000000000001","id":"L","name":"L","surcharge":3000,"active":true}');
 q:=jsonb_build_object('request_id','40000000-0000-0000-0000-000000000002','sku','NEW-COFFEE','name','Coffee','category_id',cid,'base_price',15000,
 'links','[{"size_id":"M","available":true,"override_price":null},{"size_id":"L","available":true,"override_price":null}]'::jsonb);
 a:=public.coffee_pos_menu_sizes_v1(b,'SAVE_PRODUCT',q);
 if a is distinct from public.coffee_pos_menu_sizes_v1(b,'SAVE_PRODUCT',q) then raise exception 'RETRY_CHANGED';end if;
 begin perform public.coffee_pos_menu_components_v1(b,'SAVE_PRODUCT_SIZE','{"request_id":"40000000-0000-0000-0000-000000000003","sku":"NEW-COFFEE","size":"L","price":1234,"available":true}');raise exception 'LEGACY_DRIFT_ALLOWED'; exception when others then if sqlerrm<>'MENU_SIZE_USE_CATALOG' then raise;end if;end;
end $$;
reset role;
do $$ begin
 if (select count(*) from coffee_pos_native_v1.menu where sku='NEW-COFFEE' and available and ((size='M' and unit_price=15000) or(size='L' and unit_price=18000)))<>8
 or exists(select * from before_menu except all select * from coffee_pos_native_v1.menu)
 or exists((select * from before_toppings except all select * from coffee_pos_native_v1.toppings) union all (select * from coffee_pos_native_v1.toppings except all select * from before_toppings))
 or exists((select * from before_orders except all select * from coffee_pos_native_v1.orders) union all (select * from coffee_pos_native_v1.orders except all select * from before_orders))
 then raise exception 'PRICE_OR_BASELINE_MISMATCH';end if;
end $$;
