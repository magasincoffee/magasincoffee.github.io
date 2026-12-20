begin;
-- Menu chung for the four existing MAGASIN Coffee branches only.
create function coffee_pos_native_v1.shared_menu_branches()
returns uuid[] language sql stable security invoker set search_path='' as $$
 select coalesce(array_agg(id order by code,id),'{}'::uuid[])
 from public.stores where status='ACTIVE' and code in ('CN1','CN2','CN3','CN4')
$$;
revoke all on function coffee_pos_native_v1.shared_menu_branches() from public,anon,authenticated,service_role;

create function coffee_pos_native_v1.menu_scope(p_branch uuid)
returns uuid[] language plpgsql security invoker set search_path='' as $$
declare scope uuid[]; n int;
begin
 if not exists(select 1 from public.stores where id=p_branch and status='ACTIVE' and code in('CN1','CN2','CN3','CN4'))
 then return array[p_branch]; end if;
 scope:=coffee_pos_native_v1.shared_menu_branches();
 select count(distinct code) into n from public.stores where id=any(scope);
 if n<>4 or cardinality(scope)<>4 then raise exception 'MENU_SHARED_BRANCH_MISMATCH'; end if;
 return scope;
end $$;
revoke all on function coffee_pos_native_v1.menu_scope(uuid) from public,anon,authenticated,service_role;

create function coffee_pos_native_v1.require_menu_scope(p_scope uuid[])
returns void language plpgsql security invoker set search_path='' as $$
declare actor uuid:=auth.uid(); n int;
begin
 perform 1 from public.profiles p where p.id=actor and p.status='ACTIVE' and p.role in ('OWNER','STORE_MANAGER') for share;
 if not found then raise exception 'BRANCH_MENU_NOT_ALLOWED'; end if;
 perform 1 from public.coffee_pos_grants_v1 g join public.stores s on s.id=g.branch_id
 where g.actor_id=actor and g.branch_id=any(p_scope) and g.enabled and g.can_manage_menu and s.status='ACTIVE'
 order by g.branch_id for share of g,s;
 get diagnostics n=row_count;
 if n<>cardinality(p_scope) then raise exception 'BRANCH_MENU_NOT_ALLOWED'; end if;
end $$;
revoke all on function coffee_pos_native_v1.require_menu_scope(uuid[]) from public,anon,authenticated,service_role;

create function coffee_pos_native_v1.menu_access_admin(p_op text,p_manager uuid,p_allowed boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); scope uuid[]; records jsonb;
begin
 perform 1 from public.profiles p where p.id=actor and p.role='OWNER' and p.status='ACTIVE' for share;
 if not found then raise exception 'OWNER_MENU_ACCESS_REQUIRED'; end if;
 scope:=coffee_pos_native_v1.shared_menu_branches();
 if cardinality(scope)<>4 or (select count(distinct code) from public.stores where id=any(scope))<>4 then raise exception 'MENU_SHARED_BRANCH_MISMATCH'; end if;
 if p_op='LIST' then
   select coalesce(jsonb_agg(to_jsonb(x) order by x.label,x.id),'[]') into records from (
    select p.id,p.full_name as label,
      (select count(*) from public.coffee_pos_grants_v1 g where g.actor_id=p.id and g.branch_id=any(scope) and g.enabled and g.can_manage_menu)=4 as allowed
    from public.profiles p where p.role='STORE_MANAGER' and p.status='ACTIVE' order by p.full_name,p.id limit 100) x;
   return jsonb_build_object('managers',records);
 end if;
 if p_op is distinct from 'SET' or p_manager is null or p_allowed is null then raise exception 'MENU_ACCESS_FIELDS_INVALID'; end if;
 perform 1 from public.profiles p where p.id=p_manager and p.role='STORE_MANAGER' and p.status='ACTIVE' for share;
 if not found then raise exception 'MENU_TARGET_NOT_ACTIVE_MANAGER'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('coffee-menu-manager:'||p_manager::text,0));
 if p_allowed then
   if exists(select 1 from public.coffee_pos_grants_v1 g where g.actor_id=p_manager and g.branch_id=any(scope) and not g.enabled)
   then raise exception 'MENU_EXISTING_GRANT_DISABLED'; end if;
   insert into public.coffee_pos_grants_v1(actor_id,branch_id,can_manage_menu)
   select p_manager,b,true from unnest(scope) b
   on conflict(actor_id,branch_id) do update set can_manage_menu=true where coffee_pos_grants_v1.enabled;
 else
   update public.coffee_pos_grants_v1 set can_manage_menu=false where actor_id=p_manager and branch_id=any(scope);
 end if;
 return jsonb_build_object('saved',true,'allowed',p_allowed);
end $$;
revoke all on function coffee_pos_native_v1.menu_access_admin(text,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function coffee_pos_native_v1.menu_access_admin(text,uuid,boolean) to authenticated;
create function public.coffee_pos_menu_access_admin_v1(p_op text,p_manager uuid default null,p_allowed boolean default null)
returns jsonb language sql security invoker set search_path='' as $$
 select coffee_pos_native_v1.menu_access_admin(p_op,p_manager,p_allowed)
$$;
revoke all on function public.coffee_pos_menu_access_admin_v1(text,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.coffee_pos_menu_access_admin_v1(text,uuid,boolean) to authenticated;
create or replace function coffee_pos_native_v1.menu_manage(p_branch uuid,p_op text,p_sku text,p_size text,p_label text,
 p_price bigint,p_available boolean,p_group text)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare rows jsonb; scope uuid[]; source_branch uuid;
begin
 scope:=coffee_pos_native_v1.menu_scope(p_branch);
 perform coffee_pos_native_v1.require_menu_scope(scope);
 source_branch:=scope[1];
 if p_op='LIST' then
   select coalesce(jsonb_agg(to_jsonb(x) order by x.label,x.sku,x.size),'[]'::jsonb) into rows
   from (select sku,size,label,unit_price,available,group_name from coffee_pos_native_v1.menu
         where branch=source_branch and (cardinality(scope)=1 or sku<>'PILOT-TRA-SUA') order by label,sku,size limit 501) x;
   return jsonb_build_object('items',rows-500,'overflow',jsonb_array_length(rows)>500,'shared',cardinality(scope)=4);
 end if;
 if p_op is distinct from 'SAVE' then raise exception 'MENU_OPERATION_INVALID';end if;
 if p_sku is null or (cardinality(scope)=4 and p_sku='PILOT-TRA-SUA') or p_sku !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$'
  or p_size is null or p_size !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$'
  or p_label is null or char_length(trim(p_label)) not between 1 and 100
  or p_group is null or char_length(trim(p_group)) not between 1 and 45
  or p_price is null or p_price not between 0 and 100000000 or p_available is null
 then raise exception 'MENU_FIELDS_INVALID';end if;
 -- Serialize writes across the same group regardless of which branch opened the editor.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('coffee-native-menu:'||source_branch::text,0));
 if exists(select 1 from unnest(scope) b where
   not exists(select 1 from coffee_pos_native_v1.menu where branch=b and sku=p_sku and size=p_size)
   and (select count(*) from coffee_pos_native_v1.menu where branch=b)>=500)
 then raise exception 'MENU_LIMIT'; end if;
 insert into coffee_pos_native_v1.menu(branch,sku,size,label,unit_price,available,group_name)
 select b,p_sku,p_size,trim(p_label),p_price,p_available,trim(p_group) from unnest(scope) b
 on conflict (branch,sku,size) do update
 set label=excluded.label,unit_price=excluded.unit_price,available=excluded.available,group_name=excluded.group_name;
 update coffee_pos_native_v1.menu set label=trim(p_label),group_name=trim(p_group)
 where branch=any(scope) and sku=p_sku;
 return jsonb_build_object('sku',p_sku,'size',p_size,'saved',true,'branches',cardinality(scope));
end
$fn$;
create or replace function coffee_pos_native_v1.photo(p_branch uuid,p_op text,p_sku text,p_jpeg text)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare actor uuid:=auth.uid(); current_image text; scope uuid[];
begin
 if p_op not in ('READ','SAVE') or p_op is null or p_sku is null or p_sku !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$'
  then raise exception 'PHOTO_FIELDS_INVALID';end if;
 perform 1 from public.coffee_pos_grants_v1 g join public.profiles p on p.id=g.actor_id
 join public.stores s on s.id=g.branch_id
 where g.actor_id=actor and g.branch_id=p_branch and g.enabled and s.status='ACTIVE' and p.status='ACTIVE'
  and p.role in ('STAFF','EMPLOYEE','STORE_MANAGER','OWNER')
  and ((p_op='READ' and g.can_sell) or (g.can_manage_menu and p.role in ('OWNER','STORE_MANAGER')))
 for share of g,p,s;
 if not found then raise exception 'BRANCH_PHOTO_NOT_ALLOWED';end if;
 if p_op='READ' then
   select base64_jpeg into current_image from coffee_pos_native_v1.photos where branch=p_branch and sku=p_sku;
   return jsonb_build_object('jpeg',current_image);
 end if;
 scope:=coffee_pos_native_v1.menu_scope(p_branch);
 perform coffee_pos_native_v1.require_menu_scope(scope);
 if (cardinality(scope)=4 and p_sku='PILOT-TRA-SUA') or exists(select 1 from unnest(scope) b where not exists(select 1 from coffee_pos_native_v1.menu where branch=b and sku=p_sku))
  then raise exception 'PHOTO_PRODUCT_NOT_FOUND';end if;
 if p_jpeg is null or char_length(p_jpeg) not between 8 and 36000 or left(p_jpeg,4)<>'/9j/'
    or p_jpeg !~ '^[A-Za-z0-9+/]+={0,2}$'
 then raise exception 'PHOTO_JPEG_INVALID';end if;
 if substring(pg_catalog.decode(p_jpeg,'base64') for 3) <> pg_catalog.decode('ffd8ff','hex')
 then raise exception 'PHOTO_JPEG_INVALID';end if;
 insert into coffee_pos_native_v1.photos(branch,sku,base64_jpeg) select b,p_sku,p_jpeg from unnest(scope) b
 on conflict(branch,sku) do update set base64_jpeg=excluded.base64_jpeg;
 return jsonb_build_object('saved',true);
end
$fn$;
commit;
