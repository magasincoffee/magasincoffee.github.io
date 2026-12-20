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
\ir schema.sql
do $$
begin
 if exists((select * from before_menu except all select * from coffee_pos_native_v1.menu)
       union all (select * from coffee_pos_native_v1.menu except all select * from before_menu))
   or exists((select * from before_toppings except all select * from coffee_pos_native_v1.toppings)
       union all (select * from coffee_pos_native_v1.toppings except all select * from before_toppings))
   or exists((select * from before_orders except all select * from coffee_pos_native_v1.orders)
       union all (select * from coffee_pos_native_v1.orders except all select * from before_orders))
   or exists((select * from before_prep except all select * from coffee_pos_native_v1.prep_queue)
       union all (select * from coffee_pos_native_v1.prep_queue except all select * from before_prep))
 then raise exception 'BACKFILL_TOUCHED_LIVE_SHAPE';end if;
 if (select count(*) from coffee_pos_native_v1.component_links)<>374 or
    (select count(*) from coffee_pos_native_v1.component_toppings)<>11 or
    (select count(*) from coffee_pos_native_v1.component_categories)<>2
 then raise exception 'BACKFILL_COUNTS';end if;
 if has_function_privilege('anon','public.coffee_pos_menu_components_v1(uuid,text,jsonb)','execute')
    or has_table_privilege('authenticated','coffee_pos_native_v1.component_requests','select')
    or has_table_privilege('authenticated','coffee_pos_native_v1.component_links','insert')
 then raise exception 'COMPONENT_DIRECT_ACCESS';end if;
end $$;
begin;
set local role authenticated;
do $$
declare b uuid:='20000000-0000-0000-0000-000000000001'; b4 uuid:='20000000-0000-0000-0000-000000000004';
 manager uuid:='10000000-0000-0000-0000-000000000004';
 owner_id text:='10000000-0000-0000-0000-000000000005'; staff text:='10000000-0000-0000-0000-000000000001';
 q jsonb; r jsonb; c_id text; used_id text; sale jsonb; same jsonb;
begin
 perform set_config('request.jwt.claim.sub',staff,true);
 begin perform public.coffee_pos_menu_components_v1(b,'READ');raise exception 'STAFF_CAN_MANAGE';
 exception when others then if sqlerrm<>'BRANCH_MENU_NOT_ALLOWED' then raise;end if;end;
 perform set_config('request.jwt.claim.sub',manager::text,true);
 begin perform public.coffee_pos_menu_components_v1(b,'READ');raise exception 'UNDELEGATED_MANAGER';
 exception when others then if sqlerrm<>'BRANCH_MENU_NOT_ALLOWED' then raise;end if;end;
 perform set_config('request.jwt.claim.sub',owner_id,true);
 r:=public.coffee_pos_menu_components_v1(b4,'READ');
 if jsonb_array_length(r->'categories')<>2 or jsonb_array_length(r->'toppings')<>11
    or jsonb_array_length(r->'products')<>34 or not exists(select 1 from jsonb_array_elements(r->'toppings') f
       where f->>'id'='tp1' and f->>'product_count'='34')
 then raise exception 'MANAGEMENT_BACKFILL_VIEW';end if;
 used_id:=r#>>'{categories,0,id}';
 begin perform public.coffee_pos_menu_components_v1(b,'SAVE_CATEGORY',jsonb_build_object(
    'request_id',gen_random_uuid(),'id',used_id,'name',r#>>'{categories,0,name}','sort_order',10,'active',false));
    raise exception 'ARCHIVE_USED_CATEGORY';
 exception when others then if sqlerrm<>'MENU_CATEGORY_IN_USE' then raise;end if;end;
 q:=jsonb_build_object('request_id',gen_random_uuid(),'name','Nhóm mùa hè','sort_order',5,'active',true);
 r:=public.coffee_pos_menu_components_v1(b4,'SAVE_CATEGORY',q);c_id:=r->>'category_id';
 if r is distinct from public.coffee_pos_menu_components_v1(b,'SAVE_CATEGORY',q) then raise exception 'REQUEST_NOT_IDEMPOTENT';end if;
 begin perform public.coffee_pos_menu_components_v1(b,'SAVE_CATEGORY',q||'{"name":"Xung đột"}');raise exception 'DUP_REQUEST_ACCEPTED';
 exception when others then if sqlerrm<>'MENU_COMPONENT_REQUEST_CONFLICT' then raise;end if;end;
 perform public.coffee_pos_menu_components_v1(b4,'UPDATE_PRODUCT_DETAILS',jsonb_build_object(
   'request_id',gen_random_uuid(),'sku','qa001','name','Món mùa hè','category_id',c_id));
 perform public.coffee_pos_menu_components_v1(b,'SAVE_PRODUCT_SIZE',jsonb_build_object(
   'request_id',gen_random_uuid(),'sku','qa001','size','XL','price',55000,'available',true,'name','Tên cũ bỏ qua'));
 perform public.coffee_pos_menu_components_v1(b,'SAVE_PRODUCT_SIZE',jsonb_build_object(
   'request_id',gen_random_uuid(),'sku','qa-new','size','L','price',28000,'available',true,'name','Món mới','category_id',c_id));
 perform public.coffee_pos_menu_manage_v1(b,'SAVE','qa-legacy','L','Món dùng luồng cũ',31000,true,'Nhóm mùa hè');
 r:=public.coffee_pos_menu_components_v1(b,'READ');
 if not exists(select 1 from jsonb_array_elements(r->'products') p where p->>'sku'='qa-new' and p->>'category_id'=c_id and p->'topping_ids'='[]')
    or not exists(select 1 from jsonb_array_elements(r->'products') p where p->>'sku'='qa-legacy' and p->>'category_id'=c_id)
 then raise exception 'NEW_ITEM_DID_NOT_LINK_CATEGORY';end if;
 perform public.coffee_pos_menu_access_admin_v1('SET',manager,true);
 perform set_config('request.jwt.claim.sub',manager::text,true);
 perform public.coffee_pos_menu_components_v1(b4,'SAVE_CATEGORY',jsonb_build_object(
   'request_id',gen_random_uuid(),'id',c_id,'name','Nhóm mùa hè mới','sort_order',1,'active',true));
 perform public.coffee_pos_menu_components_v1(b,'SAVE_TOPPING',jsonb_build_object(
   'request_id',gen_random_uuid(),'id','tp1','name','Topping cập nhật','price',7000,'available',true));
 perform public.coffee_pos_menu_components_v1(b,'SET_PRODUCT_TOPPINGS',jsonb_build_object(
   'request_id',gen_random_uuid(),'sku','qa001','topping_ids',jsonb_build_array('tp1')));
 r:=public.coffee_pos_menu_components_v1(b,'READ');
 if r#>>'{categories,0,id}' is distinct from c_id or r#>>'{categories,0,name}' is distinct from 'Nhóm mùa hè mới'
    or r#>>'{categories,0,product_count}' is distinct from '3' then raise exception 'RENAME_REORDER_OR_GROUP_SYNC';end if;
 perform set_config('request.jwt.claim.sub',staff,true);
 -- Reusing the historical checkout key yields the old 5000đ/portion and original line labels.
 sale:=public.coffee_pos_checkout_cash_v1(b,'30000000-0000-0000-0000-000000000001',
   '[{"sku":"qa001","size":"L","qty":2,"toppings":["tp1","tp1"]}]',110000,110000);
 if sale#>>'{items,0,name}' is distinct from 'Món thử 1' or sale#>>'{items,0,toppings,0,price}' is distinct from '5000'
 then raise exception 'OLD_CHECKOUT_REPLAY_MUTATED';end if;
 sale:=public.coffee_pos_checkout_cash_v1(b,gen_random_uuid(),
   '[{"sku":"qa001","size":"XL","qty":1,"toppings":["tp1","tp1"]}]',69000,70000);
 if sale#>>'{items,0,toppings,0,price}' is distinct from '7000' or sale#>>'{items,0,name}' is distinct from 'Món mùa hè'
 then raise exception 'NEW_CHECKOUT_DID_NOT_READ_PROJECTION';end if;
 begin perform public.coffee_pos_checkout_cash_v1(b,gen_random_uuid(),
   '[{"sku":"qa001","size":"L","qty":1,"toppings":["tp2"]}]',50000,50000);
   raise exception 'UNLINKED_TOPPING_CAN_SELL';
 exception when others then if sqlerrm<>'INVALID_TOPPINGS' then raise;end if;end;
 perform set_config('request.jwt.claim.sub',owner_id,true);
 perform public.coffee_pos_menu_components_v1(b,'SAVE_TOPPING',jsonb_build_object(
    'request_id',gen_random_uuid(),'id','tp1','name','Topping cập nhật','price',7000,'available',false));
 r:=public.coffee_pos_menu_components_v1(b,'READ');
 if not exists(select 1 from jsonb_array_elements(r->'products') p where p->>'sku'='qa001' and p->'topping_ids'='["tp1"]')
   or not exists(select 1 from jsonb_array_elements(r->'toppings') p where p->>'id'='tp1' and p->>'available'='false')
 then raise exception 'DISABLED_LINK_WAS_LOST';end if;
 perform set_config('request.jwt.claim.sub',staff,true);
 begin perform public.coffee_pos_checkout_cash_v1(b,gen_random_uuid(),
   '[{"sku":"qa001","size":"L","qty":1,"toppings":["tp1"]}]',52000,52000);
   raise exception 'DISABLED_TOPPING_CAN_SELL';
 exception when others then if sqlerrm<>'INVALID_TOPPINGS' then raise;end if;end;
 perform set_config('request.jwt.claim.sub',owner_id,true);
 perform public.coffee_pos_menu_components_v1(b,'SAVE_TOPPING',jsonb_build_object(
    'request_id',gen_random_uuid(),'id','tp1','name','Topping cập nhật','price',7000,'available',true));
 perform public.coffee_pos_menu_access_admin_v1('SET',manager,false);
 perform set_config('request.jwt.claim.sub',manager::text,true);
 begin perform public.coffee_pos_menu_components_v1(b,'READ');raise exception 'REVOKED_MANAGER_CAN_READ';
 exception when others then if sqlerrm<>'BRANCH_MENU_NOT_ALLOWED' then raise;end if;end;
end $$;
reset role;
do $$
begin
 if (select count(*) from coffee_pos_native_v1.menu m where sku='qa001' and label='Món mùa hè' and group_name='Nhóm mùa hè mới')<>12
   or (select count(*) from coffee_pos_native_v1.menu m where sku='qa001' and size='L' and unit_price=45000)<>4
   or (select count(*) from coffee_pos_native_v1.menu m where sku='qa001' and size='XL' and unit_price=55000)<>4
   or (select count(*) from coffee_pos_native_v1.toppings t where sku='qa001' and topping_id='tp1' and cost=7000)<>4
   or (select count(*) from coffee_pos_native_v1.toppings t where sku='qa001')<>4
   or not exists(select 1 from coffee_pos_native_v1.toppings where sku='PILOT-TRA-SUA' and topping_id='hidden_old' and cost=789)
   or exists(select * from before_orders except all select * from coffee_pos_native_v1.orders)
   or exists(select * from before_prep except all select * from coffee_pos_native_v1.prep_queue)
 then raise exception 'GLOBAL_SYNC_OR_PRIOR_ORDER_CHANGED';end if;
end $$;
rollback;
