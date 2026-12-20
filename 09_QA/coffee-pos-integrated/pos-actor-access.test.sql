\set ON_ERROR_STOP on
-- The workflow hard-checks its own disposable loopback DB before this file.
begin;
create role service_role;
create schema auth;
create function auth.uid() returns uuid stable language sql as
 $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
grant usage on schema auth to authenticated, anon;
create table public.profiles (id uuid primary key, role text not null, status text not null);
create table public.stores (id uuid primary key, name text not null, status text not null);
alter table public.profiles enable row level security;
alter table public.stores enable row level security;
grant select on public.profiles, public.stores to authenticated;
create policy profile_fixture_self on public.profiles for select to authenticated using(id=auth.uid());
create policy store_fixture_active on public.stores for select to authenticated using(status='ACTIVE');
insert into public.profiles values
 ('10000000-0000-0000-0000-000000000001','STAFF','ACTIVE'),
 ('10000000-0000-0000-0000-000000000002','STAFF','ACTIVE'),
 ('10000000-0000-0000-0000-000000000003','STAFF','INACTIVE'),
 ('10000000-0000-0000-0000-000000000004','STORE_MANAGER','ACTIVE');
insert into public.stores values
 ('20000000-0000-0000-0000-000000000001','CN 1 thử','ACTIVE'),
 ('20000000-0000-0000-0000-000000000002','CN 2 thử','ACTIVE'),
 ('20000000-0000-0000-0000-000000000003','CN 3 thử','INACTIVE');
commit;
\ir pos-actor-access.sql

begin;
insert into public.coffee_pos_grants_v1 values
 ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001',true,false,true,true,true),
 ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000002',true,false,false,false,false),
 ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000003',true,false,false,false,true),
 ('10000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000002',false,true,false,false,true),
 ('10000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000001',true,false,false,false,true),
 ('10000000-0000-0000-0000-000000000004','20000000-0000-0000-0000-000000000001',false,false,true,true,true);
do $$
begin
 if has_function_privilege('anon','public.coffee_pos_my_access_v1()','EXECUTE')
   or has_table_privilege('anon','public.coffee_pos_grants_v1','SELECT')
   or has_table_privilege('authenticated','public.coffee_pos_grants_v1','INSERT')
   or has_table_privilege('authenticated','public.coffee_pos_grants_v1','UPDATE')
   or has_table_privilege('authenticated','public.coffee_pos_grants_v1','DELETE')
 then raise exception 'UNSAFE_ACCESS'; end if;
end $$;
set local role authenticated;
do $$
begin
 if exists (select 1 from public.coffee_pos_my_access_v1()) then
   raise exception 'MISSING_SESSION_READ'; end if;

 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
 if (select count(*) from public.coffee_pos_grants_v1) <> 1 or
    (select count(*) from public.coffee_pos_my_access_v1()) <> 1 or
    (select permissions from public.coffee_pos_my_access_v1()) is distinct from array['SELL']::text[]
 then raise exception 'CASHIER_BAD_SCOPE';end if;

 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',true);
 if (select permissions from public.coffee_pos_my_access_v1()) is distinct from array['PREPARE']::text[]
 then raise exception 'PREP_WRONG_PERMISSION';end if;

 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000003',true);
 if exists (select 1 from public.coffee_pos_my_access_v1()) then
   raise exception 'DISABLED_PROFILE_CAN_READ'; end if;

 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000004',true);
 if (select permissions from public.coffee_pos_my_access_v1()) is distinct from array['CLOSE_SHIFT','MANAGE_MENU']::text[]
 then raise exception 'MANAGER_WRONG_PERMISSION';end if;
end $$;
reset role;
rollback;
