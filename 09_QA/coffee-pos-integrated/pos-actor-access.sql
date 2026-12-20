-- Candidate for the MAGASIN Coffee pilot. Do not apply to the hosted DB before review.
-- No automatic grants or seed data. Distinct from scheduling priorities and Sapo.
begin;
create table public.coffee_pos_grants_v1 (
  actor_id uuid not null references public.profiles(id) on delete cascade,
  branch_id uuid not null references public.stores(id) on delete cascade,
  can_sell boolean not null default false,
  can_prepare boolean not null default false,
  can_close_shift boolean not null default false,
  can_manage_menu boolean not null default false,
  enabled boolean not null default true,
  primary key (actor_id, branch_id)
);
alter table public.coffee_pos_grants_v1 enable row level security;
revoke all on table public.coffee_pos_grants_v1 from public, anon, authenticated, service_role;
grant select on table public.coffee_pos_grants_v1 to authenticated;
create policy coffee_pos_grants_read_self_v1 on public.coffee_pos_grants_v1
  for select to authenticated using (
    actor_id = (select auth.uid()) and enabled
    and exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and p.status = 'ACTIVE'
        and p.role in ('STAFF','EMPLOYEE','STORE_MANAGER','OWNER')
    )
    and exists (
      select 1 from public.stores s where s.id = branch_id and s.status = 'ACTIVE'
    )
  );

create function public.coffee_pos_my_access_v1()
returns table (actor_id uuid, branch_id uuid, branch_name text, permissions text[])
language sql stable security invoker set search_path = ''
as $body$
  select g.actor_id, g.branch_id, s.name,
         array_remove(array[
           case when g.can_sell then 'SELL'::text end,
           case when g.can_prepare then 'PREPARE'::text end,
           case when g.can_close_shift and p.role in ('OWNER','STORE_MANAGER') then 'CLOSE_SHIFT'::text end,
           case when g.can_manage_menu and p.role in ('OWNER','STORE_MANAGER') then 'MANAGE_MENU'::text end
         ], null)
  from public.coffee_pos_grants_v1 g
  join public.profiles p on p.id = g.actor_id
  join public.stores s on s.id = g.branch_id
  where g.actor_id = (select auth.uid()) and g.enabled and p.status = 'ACTIVE'
    and s.status = 'ACTIVE'
  order by s.name, g.branch_id
$body$;
revoke all on function public.coffee_pos_my_access_v1() from public, anon, authenticated, service_role;
grant execute on function public.coffee_pos_my_access_v1() to authenticated;
commit;
