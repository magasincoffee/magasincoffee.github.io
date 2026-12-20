-- Cash-only POS pilot shift operations. No remote schema changes have been applied.
begin;
alter table coffee_pos_native_v1.register_shift
 add column opened_by uuid references public.profiles(id),
 add column open_request uuid,
 add column opening_cash bigint not null default 0 check(opening_cash between 0 and 10000000000000),
 add column closed_by uuid references public.profiles(id),
 add column counted_cash bigint check(counted_cash between 0 and 10000000000000),
 add column expected_cash bigint,
 add column close_note text;
create unique index coffee_native_shift_open_request
 on coffee_pos_native_v1.register_shift(branch,opened_by,open_request) where open_request is not null;

-- The private security-definer RPCs perform this join and row lock as their first step.
-- Nothing grants access based on global role alone.
create function coffee_pos_native_v1.shift_manager(p_branch uuid)
returns uuid language plpgsql security invoker set search_path='' as $fn$
declare actor uuid:=auth.uid();
begin
 perform 1 from public.coffee_pos_grants_v1 g
 join public.profiles p on p.id=g.actor_id join public.stores s on s.id=g.branch_id
 where g.actor_id=actor and g.branch_id=p_branch and g.enabled and g.can_close_shift
   and p.status='ACTIVE' and p.role in ('STORE_MANAGER','OWNER') and s.status='ACTIVE'
 for share of g,p,s;
 if not found then raise exception 'BRANCH_SHIFT_NOT_ALLOWED';end if;
 return actor;
end
$fn$;
revoke all on function coffee_pos_native_v1.shift_manager(uuid) from public,anon,authenticated,service_role;

create function coffee_pos_native_v1.shift_managed(p_branch uuid,p_action text,p_shift uuid,p_request uuid,p_amount bigint,p_note text)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare
 actor uuid:=coffee_pos_native_v1.shift_manager(p_branch);
 sh coffee_pos_native_v1.register_shift%rowtype;
 cash_total bigint; sold_count bigint; expected bigint; note text:=trim(coalesce(p_note,''));
begin
 if p_action is null or p_action not in ('STATUS','OPEN','CLOSE') then raise exception 'SHIFT_ACTION_INVALID';end if;
 if p_action in ('OPEN','CLOSE') and (p_amount is null or p_amount not between 0 and 10000000000000)
  then raise exception 'SHIFT_CASH_INVALID';end if;
 if p_action='OPEN' then
   if p_request is null then raise exception 'SHIFT_REQUEST_REQUIRED';end if;
   perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('coffee-native-shift:'||p_branch::text,0));
   select * into sh from coffee_pos_native_v1.register_shift
   where branch=p_branch and opened_by=actor and open_request=p_request;
   if found then
     if sh.opening_cash<>p_amount then raise exception 'SHIFT_REQUEST_CONFLICT';end if;
     return jsonb_build_object('id',sh.id,'opened_at',sh.opened_at,'closed_at',sh.closed_at,'opening_cash',sh.opening_cash);
   end if;
   if exists(select 1 from coffee_pos_native_v1.register_shift where branch=p_branch and closed_at is null)
     then raise exception 'SHIFT_ALREADY_OPEN';end if;
   insert into coffee_pos_native_v1.register_shift(branch,opened_by,open_request,opening_cash) values(p_branch,actor,p_request,p_amount)
   returning * into sh;
 elsif p_action='CLOSE' then
   if char_length(note)>240 then raise exception 'SHIFT_NOTE_TOO_LONG';end if;
   select * into sh from coffee_pos_native_v1.register_shift where id=p_shift and branch=p_branch for update;
   if not found then raise exception 'SHIFT_NOT_FOUND';end if;
   if sh.closed_at is not null then
     if sh.closed_by is distinct from actor or sh.counted_cash is distinct from p_amount or sh.close_note is distinct from note
       then raise exception 'SHIFT_ALREADY_CLOSED';end if;
     return jsonb_build_object('id',sh.id,'closed_at',sh.closed_at,'opening_cash',sh.opening_cash,
       'counted_cash',sh.counted_cash,'expected_cash',sh.expected_cash,'difference',sh.counted_cash-sh.expected_cash);
   end if;
   select coalesce(sum((o.receipt->>'total')::bigint),0)::bigint,count(*) into cash_total,sold_count
   from coffee_pos_native_v1.orders o where o.shift_id=sh.id and o.branch=p_branch;
   expected:=sh.opening_cash+cash_total;
   if p_amount<>expected and note='' then raise exception 'SHIFT_NOTE_REQUIRED';end if;
   update coffee_pos_native_v1.register_shift
    set closed_at=statement_timestamp(),closed_by=actor,counted_cash=p_amount,expected_cash=expected,close_note=note
    where id=p_shift and branch=p_branch returning * into sh;
   return jsonb_build_object('id',sh.id,'closed_at',sh.closed_at,'opening_cash',sh.opening_cash,
     'counted_cash',sh.counted_cash,'expected_cash',sh.expected_cash,'difference',sh.counted_cash-sh.expected_cash,'sales',sold_count);
 else
   select * into sh from coffee_pos_native_v1.register_shift where branch=p_branch and closed_at is null;
   if not found then return jsonb_build_object('open',false);end if;
 end if;
 select coalesce(sum((o.receipt->>'total')::bigint),0)::bigint,count(*) into cash_total,sold_count
  from coffee_pos_native_v1.orders o where o.shift_id=sh.id and o.branch=p_branch;
 return jsonb_build_object('open',true,'id',sh.id,'opened_at',sh.opened_at,'opening_cash',sh.opening_cash,
   'expected_cash',sh.opening_cash+cash_total,'sales',sold_count);
end
$fn$;
revoke all on function coffee_pos_native_v1.shift_managed(uuid,text,uuid,uuid,bigint,text) from public,anon,authenticated,service_role;
grant execute on function coffee_pos_native_v1.shift_managed(uuid,text,uuid,uuid,bigint,text) to authenticated;
create function public.coffee_pos_shift_v1(
 p_branch uuid,p_action text,p_shift uuid default null,p_request uuid default null,
 p_amount bigint default null,p_note text default null
) returns jsonb language sql security invoker set search_path='' as $api$
 select coffee_pos_native_v1.shift_managed(p_branch,p_action,p_shift,p_request,p_amount,p_note)
$api$;
revoke all on function public.coffee_pos_shift_v1(uuid,text,uuid,uuid,bigint,text) from public,anon,authenticated,service_role;
grant execute on function public.coffee_pos_shift_v1(uuid,text,uuid,uuid,bigint,text) to authenticated;
commit;
