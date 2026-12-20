-- MAGASIN Coffee: menu editor for the pilot catalog only. No connection to Sapo.
begin;
create function coffee_pos_native_v1.menu_manage(p_branch uuid,p_op text,p_sku text,p_size text,p_label text,
 p_price bigint,p_available boolean,p_group text)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare actor uuid:=auth.uid(); rows jsonb;
begin
 perform 1 from public.coffee_pos_grants_v1 g join public.profiles p on p.id=g.actor_id
 join public.stores s on s.id=g.branch_id
 where g.actor_id=actor and g.branch_id=p_branch and g.enabled and g.can_manage_menu
   and p.role in ('STORE_MANAGER','OWNER') and p.status='ACTIVE' and s.status='ACTIVE'
 for share of g,p,s;
 if not found then raise exception 'BRANCH_MENU_NOT_ALLOWED';end if;
 if p_op='LIST' then
   select coalesce(jsonb_agg(to_jsonb(x) order by x.label,x.sku,x.size),'[]'::jsonb) into rows
   from (select sku,size,label,unit_price,available,group_name from coffee_pos_native_v1.menu
         where branch=p_branch order by label,sku,size limit 501) x;
   return jsonb_build_object('items',rows-500,'overflow',jsonb_array_length(rows)>500);
 end if;
 if p_op is distinct from 'SAVE' then raise exception 'MENU_OPERATION_INVALID';end if;
 if p_sku is null or p_sku !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$'
  or p_size is null or p_size !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$'
  or p_label is null or char_length(trim(p_label)) not between 1 and 100
  or p_group is null or char_length(trim(p_group)) not between 1 and 45
  or p_price is null or p_price not between 0 and 100000000 or p_available is null
 then raise exception 'MENU_FIELDS_INVALID';end if;
 -- Serialize first writes to one branch so size limits cannot race.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('coffee-native-menu:'||p_branch::text,0));
 if not exists(select 1 from coffee_pos_native_v1.menu where branch=p_branch and sku=p_sku and size=p_size)
 and (select count(*) from coffee_pos_native_v1.menu where branch=p_branch)>=500
 then raise exception 'MENU_LIMIT';end if;
 insert into coffee_pos_native_v1.menu(branch,sku,size,label,unit_price,available,group_name)
 values(p_branch,p_sku,p_size,trim(p_label),p_price,p_available,trim(p_group))
 on conflict (branch,sku,size) do update
 set label=excluded.label,unit_price=excluded.unit_price,available=excluded.available,group_name=excluded.group_name;
 return jsonb_build_object('sku',p_sku,'size',p_size,'saved',true);
end
$fn$;
revoke all on function coffee_pos_native_v1.menu_manage(uuid,text,text,text,text,bigint,boolean,text) from public,anon,authenticated,service_role;
grant execute on function coffee_pos_native_v1.menu_manage(uuid,text,text,text,text,bigint,boolean,text) to authenticated;
create function public.coffee_pos_menu_manage_v1(
 p_branch uuid,p_op text,p_sku text default null,p_size text default null,p_label text default null,
 p_price bigint default null,p_available boolean default null,p_group text default null
) returns jsonb language sql security invoker set search_path='' as $api$
 select coffee_pos_native_v1.menu_manage(p_branch,p_op,p_sku,p_size,p_label,p_price,p_available,p_group)
$api$;
revoke all on function public.coffee_pos_menu_manage_v1(uuid,text,text,text,text,bigint,boolean,text) from public,anon,authenticated,service_role;
grant execute on function public.coffee_pos_menu_manage_v1(uuid,text,text,text,text,bigint,boolean,text) to authenticated;
commit;
