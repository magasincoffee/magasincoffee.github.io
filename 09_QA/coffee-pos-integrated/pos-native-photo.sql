-- Pilot-only JPEG thumbnails; no public bucket and no URLs supplied by clients.
begin;
create table coffee_pos_native_v1.photos (
 branch uuid not null, sku text not null, base64_jpeg text not null,
 primary key(branch,sku)
);
alter table coffee_pos_native_v1.photos enable row level security;
revoke all on coffee_pos_native_v1.photos from public,anon,authenticated,service_role;
create function coffee_pos_native_v1.photo(p_branch uuid,p_op text,p_sku text,p_jpeg text)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare actor uuid:=auth.uid(); current_image text;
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
 if not exists(select 1 from coffee_pos_native_v1.menu where branch=p_branch and sku=p_sku)
  then raise exception 'PHOTO_PRODUCT_NOT_FOUND';end if;
 if p_jpeg is null or char_length(p_jpeg) not between 8 and 36000 or left(p_jpeg,4)<>'/9j/'
    or p_jpeg !~ '^[A-Za-z0-9+/]+={0,2}$'
 then raise exception 'PHOTO_JPEG_INVALID';end if;
 if substring(pg_catalog.decode(p_jpeg,'base64') for 3) <> pg_catalog.decode('ffd8ff','hex')
 then raise exception 'PHOTO_JPEG_INVALID';end if;
 insert into coffee_pos_native_v1.photos(branch,sku,base64_jpeg) values(p_branch,p_sku,p_jpeg)
 on conflict(branch,sku) do update set base64_jpeg=excluded.base64_jpeg;
 return jsonb_build_object('saved',true);
end
$fn$;
revoke all on function coffee_pos_native_v1.photo(uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function coffee_pos_native_v1.photo(uuid,text,text,text) to authenticated;
create function public.coffee_pos_photo_v1(p_branch uuid,p_op text,p_sku text,p_jpeg text default null)
returns jsonb language sql security invoker set search_path='' as $api$
 select coffee_pos_native_v1.photo(p_branch,p_op,p_sku,p_jpeg)
$api$;
revoke all on function public.coffee_pos_photo_v1(uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.coffee_pos_photo_v1(uuid,text,text,text) to authenticated;
commit;
