\set ON_ERROR_STOP on
\ir pos-native-menu.sql
begin;
insert into public.coffee_pos_grants_v1 values
 ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001',true,false,false,true,true),
 ('10000000-0000-0000-0000-000000000004','20000000-0000-0000-0000-000000000001',false,false,false,true,true),
 ('10000000-0000-0000-0000-000000000004','20000000-0000-0000-0000-000000000002',false,false,false,false,true);
set local role authenticated;
do $$
declare b uuid:='20000000-0000-0000-0000-000000000001';
 b2 uuid:='20000000-0000-0000-0000-000000000002';
begin
 if has_function_privilege('anon','public.coffee_pos_menu_manage_v1(uuid,text,text,text,text,bigint,boolean,text)','EXECUTE')
  or has_table_privilege('authenticated','coffee_pos_native_v1.menu','UPDATE')
 then raise exception 'MENU_DATA_EXPOSURE';end if;
 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
 begin
  perform public.coffee_pos_menu_manage_v1(b,'SAVE','tea','L','Trà sữa',45000,true,'Trà');
  raise exception 'TEST_FAILED';
 exception when others then if sqlerrm<>'BRANCH_MENU_NOT_ALLOWED' then raise;end if;end;
 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000004',true);
 begin
  perform public.coffee_pos_menu_manage_v1(b2,'LIST');
  raise exception 'TEST_FAILED';
 exception when others then if sqlerrm<>'BRANCH_MENU_NOT_ALLOWED' then raise;end if;end;
 begin
  perform public.coffee_pos_menu_manage_v1(b,'SAVE','tea','L','Trà sữa',-1,true,'Trà');
  raise exception 'TEST_FAILED';
 exception when others then if sqlerrm<>'MENU_FIELDS_INVALID' then raise;end if;end;
 perform public.coffee_pos_menu_manage_v1(b,'SAVE','tea','L','Trà sữa',45000,true,'Trà');
 perform public.coffee_pos_menu_manage_v1(b,'SAVE','tea','L','Trà sữa',47000,false,'Trà');
 if (public.coffee_pos_menu_manage_v1(b,'LIST')->'items'->0->>'unit_price')::int is distinct from 47000
   or (public.coffee_pos_menu_manage_v1(b,'LIST')->'items'->0->>'group_name') is distinct from 'Trà'
 then raise exception 'WRONG_MENU';end if;
 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
 if (public.coffee_pos_catalog_v1(b)->0->>'available')::boolean is distinct from false or
    (public.coffee_pos_catalog_v1(b)->0->>'unit_price')::int is distinct from 47000
 then raise exception 'BAD_CATALOG_AFTER_MENU_CHANGE';end if;
end $$;
reset role;
rollback;
