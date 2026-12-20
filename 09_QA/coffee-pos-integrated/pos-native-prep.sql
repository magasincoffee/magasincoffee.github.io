-- MAGASIN Coffee native prep pilot; applies after staged cash checkout. Do not seed live.
begin;
alter table coffee_pos_native_v1.prep_queue
 add constraint prep_queue_valid_stage check(stage in ('QUEUED','MAKING','READY','HANDED_OFF'));

create function coffee_pos_native_v1.prep_list(p_branch uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare actor uuid:=auth.uid(); result jsonb;
begin
 if not exists (
   select 1 from public.coffee_pos_grants_v1 g
   join public.profiles p on p.id=g.actor_id join public.stores s on s.id=g.branch_id
   where g.actor_id=actor and g.branch_id=p_branch and g.enabled and g.can_prepare
     and p.status='ACTIVE' and p.role in ('STAFF','EMPLOYEE','STORE_MANAGER','OWNER') and s.status='ACTIVE'
 ) then raise exception 'BRANCH_PREP_NOT_ALLOWED';end if;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at,x.order_id),'[]'::jsonb) into result
 from (
   select q.order_id,o.created_at,q.stage,q.items
   from coffee_pos_native_v1.prep_queue q
   join coffee_pos_native_v1.orders o on o.id=q.order_id and o.branch=q.branch
   where q.branch=p_branch and q.stage<>'HANDED_OFF'
   order by o.created_at,q.order_id limit 101
 ) x;
 return jsonb_build_object('overflow',jsonb_array_length(result)>100,'orders',result-100);
end
$fn$;

create function coffee_pos_native_v1.prep_step(p_branch uuid,p_order uuid,p_expected text,p_next text)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare actor uuid:=auth.uid(); current_stage text;
begin
 perform 1 from public.coffee_pos_grants_v1 g
 join public.profiles p on p.id=g.actor_id join public.stores s on s.id=g.branch_id
 where g.actor_id=actor and g.branch_id=p_branch and g.enabled and g.can_prepare
   and p.status='ACTIVE' and p.role in ('STAFF','EMPLOYEE','STORE_MANAGER','OWNER') and s.status='ACTIVE'
 for share of g,p,s;
 if not found then raise exception 'BRANCH_PREP_NOT_ALLOWED';end if;
 if p_next is null or p_next is distinct from
   (case p_expected when 'QUEUED' then 'MAKING' when 'MAKING' then 'READY' when 'READY' then 'HANDED_OFF' else null end)
 then raise exception 'PREP_TRANSITION_INVALID';end if;
 select stage into current_stage from coffee_pos_native_v1.prep_queue
 where order_id=p_order and branch=p_branch for update;
 if not found then raise exception 'PREP_ORDER_NOT_FOUND';end if;
 if current_stage<>p_next then
   if current_stage<>p_expected then raise exception 'PREP_STAGE_CHANGED';end if;
   update coffee_pos_native_v1.prep_queue set stage=p_next where order_id=p_order and branch=p_branch;
 end if;
 return jsonb_build_object('order_id',p_order,'stage',p_next);
end
$fn$;
revoke all on function coffee_pos_native_v1.prep_list(uuid),coffee_pos_native_v1.prep_step(uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function coffee_pos_native_v1.prep_list(uuid),coffee_pos_native_v1.prep_step(uuid,uuid,text,text) to authenticated;

create function public.coffee_pos_prep_list_v1(p_branch uuid)
returns jsonb language sql stable security invoker set search_path='' as $api$
 select coffee_pos_native_v1.prep_list(p_branch)
$api$;
create function public.coffee_pos_prep_step_v1(p_branch uuid,p_order uuid,p_expected text,p_next text)
returns jsonb language sql security invoker set search_path='' as $api$
 select coffee_pos_native_v1.prep_step(p_branch,p_order,p_expected,p_next)
$api$;
revoke all on function public.coffee_pos_prep_list_v1(uuid),public.coffee_pos_prep_step_v1(uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.coffee_pos_prep_list_v1(uuid),public.coffee_pos_prep_step_v1(uuid,uuid,text,text) to authenticated;
commit;
