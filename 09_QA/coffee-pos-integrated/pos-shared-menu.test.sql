\set ON_ERROR_STOP on
alter table public.stores add column code text;
alter table public.profiles add column full_name text;
update public.stores set code='CN1' where id='20000000-0000-0000-0000-000000000001';
update public.stores set code='CN2' where id='20000000-0000-0000-0000-000000000002';
update public.stores set code='CN3',status='ACTIVE' where id='20000000-0000-0000-0000-000000000003';
insert into public.stores(id,name,status,code) values ('20000000-0000-0000-0000-000000000004','CN 4 thử','ACTIVE','CN4');
update public.profiles set full_name='Quản lý thử' where role='STORE_MANAGER';
insert into public.profiles(id,role,status,full_name) values ('10000000-0000-0000-0000-000000000005','OWNER','ACTIVE','Chủ thử');
\ir pos-shared-menu.sql
begin;
insert into public.coffee_pos_grants_v1(actor_id,branch_id,can_manage_menu)
select '10000000-0000-0000-0000-000000000005',id,true from public.stores where code in('CN1','CN2','CN3','CN4');
set local role authenticated;
do $$
declare b uuid:='20000000-0000-0000-0000-000000000001'; b2 uuid:='20000000-0000-0000-0000-000000000002';
 staff uuid:='10000000-0000-0000-0000-000000000001'; mgr uuid:='10000000-0000-0000-0000-000000000004'; boss uuid:='10000000-0000-0000-0000-000000000005';
begin
 if has_function_privilege('anon','public.coffee_pos_menu_access_admin_v1(text,uuid,boolean)','EXECUTE') then raise exception 'ANON_ADMIN';end if;
 perform set_config('request.jwt.claim.sub',staff::text,true);
 begin
   perform public.coffee_pos_menu_access_admin_v1('LIST'); raise exception 'NOT_BLOCKED';
 exception when others then if sqlerrm<>'OWNER_MENU_ACCESS_REQUIRED' then raise;end if;end;
 perform set_config('request.jwt.claim.sub',mgr::text,true);
 begin
   perform public.coffee_pos_menu_manage_v1(b,'LIST');raise exception 'NOT_BLOCKED';
 exception when others then if sqlerrm<>'BRANCH_MENU_NOT_ALLOWED' then raise;end if;end;
 perform set_config('request.jwt.claim.sub',boss::text,true);
 perform public.coffee_pos_menu_manage_v1(b,'SAVE','qa-shared','M','Trà mẫu',39000,true,'Trà');
 perform public.coffee_pos_menu_manage_v1(b2,'SAVE','qa-shared','L','Trà mẫu cập nhật',45000,true,'Trà');
 perform public.coffee_pos_photo_v1(b,'SAVE','qa-shared','/9j/AA==');
 if (public.coffee_pos_menu_manage_v1(b2,'LIST')->>'shared')::boolean is not true then raise exception 'NOT_SHARED';end if;
 perform public.coffee_pos_menu_access_admin_v1('SET',mgr,true);
 perform set_config('request.jwt.claim.sub',mgr::text,true);
 perform public.coffee_pos_menu_manage_v1(b2,'SAVE','qa-shared','M','Trà mẫu cập nhật',41000,false,'Trà');
 perform set_config('request.jwt.claim.sub',boss::text,true);
 perform public.coffee_pos_menu_access_admin_v1('SET',mgr,false);
 perform set_config('request.jwt.claim.sub',mgr::text,true);
 begin
   perform public.coffee_pos_menu_manage_v1(b2,'SAVE','qa-shared','M','Trà mẫu',99999,true,'Trà');raise exception 'NOT_BLOCKED';
 exception when others then if sqlerrm<>'BRANCH_MENU_NOT_ALLOWED' then raise;end if;end;
end $$;
reset role;
do $$
begin
 if (select count(*) from coffee_pos_native_v1.menu where sku='qa-shared' and size='M' and not available and unit_price=41000 and label='Trà mẫu cập nhật')<>4
 or (select count(*) from coffee_pos_native_v1.menu where sku='qa-shared' and size='L' and available and unit_price=45000)<>4
 or (select count(*) from coffee_pos_native_v1.photos where sku='qa-shared' and base64_jpeg='/9j/AA==')<>4
 or exists(select 1 from public.coffee_pos_grants_v1 where actor_id='10000000-0000-0000-0000-000000000004' and (can_sell or can_prepare or can_close_shift or can_manage_menu))
 then raise exception 'SHARED_SCOPE_OR_PRICE_INCORRECT';end if;
end $$;
rollback;
