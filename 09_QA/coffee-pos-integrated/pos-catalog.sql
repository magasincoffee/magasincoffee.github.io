-- A narrowly scoped catalog for an authenticated POS user. Not applied yet.
begin;
alter table coffee_pos_native_v1.menu add column group_name text not null default 'Khác';
create function coffee_pos_native_v1.catalog(p_branch uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $api$
declare actor uuid:=auth.uid(); catalog_rows jsonb;
begin
 if not exists (
    select 1 from public.coffee_pos_grants_v1 g
    join public.profiles p on p.id=g.actor_id
    join public.stores s on s.id=g.branch_id
    where g.actor_id=actor and g.branch_id=p_branch and g.enabled and g.can_sell
      and p.status='ACTIVE' and p.role in ('STAFF','EMPLOYEE','STORE_MANAGER','OWNER') and s.status='ACTIVE'
 ) then raise exception 'BRANCH_SELL_NOT_ALLOWED'; end if;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.label,x.sku,x.size),'[]'::jsonb) into catalog_rows
 from (
   select m.sku,m.size,m.label,m.unit_price,m.available,m.group_name, (
     select coalesce(jsonb_agg(jsonb_build_object('id',t.topping_id,'name',t.label,'price',t.cost)
           order by t.label,t.topping_id),'[]'::jsonb)
     from coffee_pos_native_v1.toppings t where t.branch=m.branch and t.sku=m.sku
   ) as toppings from coffee_pos_native_v1.menu m where m.branch=p_branch
 ) x;
 return catalog_rows;
end
$api$;
revoke all on function coffee_pos_native_v1.catalog(uuid) from public,anon,authenticated,service_role;
grant execute on function coffee_pos_native_v1.catalog(uuid) to authenticated;
create function public.coffee_pos_catalog_v1(p_branch uuid)
returns jsonb language sql stable security invoker set search_path='' as $api$
 select coffee_pos_native_v1.catalog(p_branch)
$api$;
revoke all on function public.coffee_pos_catalog_v1(uuid) from public,anon,authenticated,service_role;
grant execute on function public.coffee_pos_catalog_v1(uuid) to authenticated;
commit;
