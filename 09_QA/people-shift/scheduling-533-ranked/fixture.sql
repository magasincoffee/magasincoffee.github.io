-- Synthetic schema for disposable PG17 only.
create extension if not exists pgcrypto;
create schema if not exists auth;

do $roles$
begin
  if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if;
  if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
end
$roles$;

create table public.profiles(
  id uuid primary key,
  status text,
  role text,
  full_name text,
  username text
);

create table public.stores(
  id uuid primary key,
  code text not null,
  status text not null
);

create table public.workforce_recurring_staffing_requirements(
  id uuid primary key,
  store_id uuid not null,
  day_of_week smallint not null,
  start_time time not null,
  end_time time not null,
  target_headcount integer not null
);

create table public.employee_store_priorities(
  employee_id uuid not null,
  store_id uuid not null,
  priority integer not null,
  primary key(employee_id,store_id)
);

create table public.employee_constraints(
  user_id uuid primary key,
  status text,
  max_daily_hours numeric,
  max_weekly_hours numeric
);

create table public.employee_availability(
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  work_date date not null,
  availability_type text not null,
  start_time time not null,
  end_time time not null
);

create table public.schedule_generation_runs(
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  week_start date not null,
  week_end date not null,
  status text not null,
  algorithm_version text,
  total_hours numeric default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.schedule_generation_assignments(
  id uuid primary key default gen_random_uuid(),
  generation_id uuid not null,
  user_id uuid not null,
  store_id uuid not null,
  work_date date not null,
  start_time time not null,
  end_time time not null,
  skill_code text,
  skill_level integer default 0,
  score numeric default 0,
  warning text,
  status text not null default 'DRAFT',
  note text
);

create table public.work_schedules(
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  store_id uuid not null,
  work_date date not null,
  start_time time not null,
  end_time time not null,
  status text not null
);

create or replace function auth.uid()
returns uuid language sql stable
as $$ select '11111111-1111-1111-1111-111111111111'::uuid $$;

create or replace function public.current_user_role()
returns text language sql stable
as $$ select 'OWNER'::text $$;

create or replace function public.can_access_store(p_store_id uuid)
returns boolean language sql stable
as $$ select true $$;

create or replace function public.create_schedule_generation(
  p_store_id uuid,
  p_week_start date,
  p_algorithm_version text
)
returns uuid
language plpgsql
as $fn$
declare v_id uuid;
begin
  select id into v_id
  from public.schedule_generation_runs
  where store_id=p_store_id
    and week_start=p_week_start
    and status='DRAFT'
  order by created_at desc,id desc
  limit 1;

  if v_id is null then
    insert into public.schedule_generation_runs(
      store_id,week_start,week_end,status,algorithm_version
    ) values(
      p_store_id,p_week_start,p_week_start+6,'DRAFT',p_algorithm_version
    )
    returning id into v_id;
  end if;

  return v_id;
end;
$fn$;

insert into public.profiles(id,status,role,full_name,username)
values ('11111111-1111-1111-1111-111111111111','ACTIVE','OWNER','Owner','owner');
create table public.employee_employment_types_v1 (
  employee_id uuid primary key,
  employment_type text not null check (employment_type in ('FULL_TIME','PART_TIME'))
);
create or replace function public.get_manager_accessible_stores()
returns table(id uuid) language sql stable
as $getscope$ select s.id from public.stores s where s.status='ACTIVE' $getscope$;
alter table public.employee_availability add column created_at timestamptz;
