\set ON_ERROR_STOP on
begin;
create or replace function auth.uid() returns uuid language sql stable as
  $$ select coalesce(nullif(current_setting('qa.actor_id',true),''),'11111111-1111-1111-1111-111111111111')::uuid $$;
create or replace function public.current_user_role() returns text language sql stable as
  $$ select coalesce(nullif(current_setting('qa.actor_role',true),''),'OWNER') $$;
create or replace function public.can_access_store(p_store_id uuid) returns boolean language sql stable as
  $$ select current_setting('qa.scope',true) is distinct from 'one'
         or p_store_id='20000000-0000-0000-0000-000000000001'::uuid $$;
insert into public.profiles(id,status,role,full_name,username) values
 ('11111111-1111-1111-1111-111111111112','ACTIVE','STORE_MANAGER','Fixture Manager','qa-manager');
insert into public.stores(id,code,status)
select ('20000000-0000-0000-0000-00000000000'||n)::uuid,'CN'||n,'ACTIVE'
from generate_series(1,4) n;
insert into public.profiles(id,status,role,full_name,username)
select ('30000000-0000-0000-0000-00000000000'||n)::uuid,'ACTIVE','STAFF','Fixture '||n,'user-'||n
from generate_series(1,5) n;
insert into public.employee_employment_types_v1(employee_id,employment_type)
select ('30000000-0000-0000-0000-00000000000'||n)::uuid,
case when n<=3 then 'FULL_TIME' else 'PART_TIME' end from generate_series(1,5) n;
insert into public.employee_store_priorities(employee_id,store_id,priority)
select ('30000000-0000-0000-0000-00000000000'||n)::uuid,
 ('20000000-0000-0000-0000-00000000000'||i)::uuid,
 case when n=2 and i=2 then 1 when n=2 and i=1 then 2 else i end
from generate_series(1,5) n cross join generate_series(1,4) i;
insert into public.workforce_recurring_staffing_requirements
select gen_random_uuid(),('20000000-0000-0000-0000-00000000000'||n)::uuid,1::smallint,time '06:00',time '09:00',1 from generate_series(1,4) n
union all
select gen_random_uuid(),('20000000-0000-0000-0000-00000000000'||n)::uuid,1::smallint,time '09:00',time '12:00',1 from generate_series(1,4) n;
-- Only CN3 has eight hours of continuous demand.
insert into public.workforce_recurring_staffing_requirements
values (gen_random_uuid(),'20000000-0000-0000-0000-000000000003',1,'12:00','14:00',1);
insert into public.employee_availability(user_id,work_date,availability_type,start_time,end_time,created_at) values
 ('30000000-0000-0000-0000-000000000001','2026-10-26','AVAILABLE','06:00','14:00','2026-10-24'),
 ('30000000-0000-0000-0000-000000000002','2026-10-26','AVAILABLE','06:00','12:00','2026-10-24'),
 ('30000000-0000-0000-0000-000000000003','2026-10-26','AVAILABLE','06:00','12:00','2026-10-24'),
 ('30000000-0000-0000-0000-000000000004','2026-10-26','AVAILABLE','06:00','12:00','2026-10-23'),
 ('30000000-0000-0000-0000-000000000005','2026-10-26','PREFERRED','06:00','12:00','2026-10-25');
insert into public.employee_constraints values ('30000000-0000-0000-0000-000000000003','ACTIVE',4,4);
do $t$
declare snap jsonb; out jsonb; before_rows text; after_rows text; g uuid;
begin
 if has_function_privilege('authenticated','public.auto_generate_cross_store_schedule_533_ranked_core(date,boolean,text)','EXECUTE') then
   raise exception 'CORE_DIRECTLY_CALLABLE';
 end if;
 g:=public.create_schedule_generation('20000000-0000-0000-0000-000000000004','2026-10-26','QA');
 insert into public.schedule_generation_assignments(id,generation_id,user_id,store_id,work_date,start_time,end_time,note)
 values('66660000-0000-0000-0000-000000000001',g,'30000000-0000-0000-0000-000000000005',
  '20000000-0000-0000-0000-000000000004','2026-10-27','16:00','17:00','MANAGER_DIRECT_ASSIGNMENT');
 snap:=public.get_workforce_global_week_snapshot_533('2026-10-26');
 out:=public.auto_generate_cross_store_schedule_533('2026-10-26',snap->>'fingerprint',true);
 if out->>'published'<>'false' or (out->>'ft8_full_length_assignment_count')::int<>1 then
   raise exception 'FT8_OR_DRAFT_EXPECTED: %',out;
 end if;
 if not exists(select 1 from public.schedule_generation_assignments
    where user_id='30000000-0000-0000-0000-000000000001' and store_id='20000000-0000-0000-0000-000000000003'
      and start_time='06:00' and end_time='14:00')
    or not exists(select 1 from public.schedule_generation_assignments
    where user_id='30000000-0000-0000-0000-000000000002' and store_id='20000000-0000-0000-0000-000000000002'
      and start_time='06:00' and end_time='12:00' and note='AUTO_XSTORE_FT_SHORT_533') then
   raise exception 'FT8_AND_FT6_ACROSS_DEMAND_ROWS_EXPECTED';
 end if;
 if (select sum(end_time-start_time) from public.schedule_generation_assignments
      where user_id='30000000-0000-0000-0000-000000000003') is distinct from interval '4 hours' then
   raise exception 'FT_DAILY_WEEKLY_CAP_EXPECTED';
 end if;
 if not exists(select 1 from public.schedule_generation_assignments
   where user_id='30000000-0000-0000-0000-000000000005' and work_date='2026-10-26' and store_id='20000000-0000-0000-0000-000000000001') then
   raise exception 'PREFERRED_PT_SHOULD_WIN_DESPITE_OLDER_REGISTRATION';
 end if;
 select string_agg(row(user_id,store_id,work_date,start_time,end_time,note)::text,',' order by user_id,store_id,work_date,start_time,end_time,note)
 into before_rows from public.schedule_generation_assignments;
 snap:=public.get_workforce_global_week_snapshot_533('2026-10-26');
 if (snap->>'manual_or_unclassified_count')::int<>1 then raise exception 'MANUAL_COUNT_INCLUDES_AUTO'; end if;
 perform public.auto_generate_cross_store_schedule_533('2026-10-26',snap->>'fingerprint',true);
 select string_agg(row(user_id,store_id,work_date,start_time,end_time,note)::text,',' order by user_id,store_id,work_date,start_time,end_time,note)
 into after_rows from public.schedule_generation_assignments;
 if before_rows is distinct from after_rows then raise exception 'REPLAN_NOT_IDEMPOTENT'; end if;
 if not exists(select 1 from public.schedule_generation_assignments where id='66660000-0000-0000-0000-000000000001' and note='MANAGER_DIRECT_ASSIGNMENT')
   then raise exception 'MANUAL_NOT_PRESERVED'; end if;
 if exists(select 1 from public.schedule_generation_assignments a
    join public.schedule_generation_assignments b on a.id<b.id and a.user_id=b.user_id and a.work_date=b.work_date
    and a.start_time<b.end_time and b.start_time<a.end_time) then raise exception 'OVERLAP'; end if;
 -- Only the synthetic Manager with all four stores can rerun; a scoped
 -- Manager or Staff must not be able to mutate from a saved fingerprint.
 snap:=public.get_workforce_global_week_snapshot_533('2026-10-26');
 perform set_config('qa.actor_id','30000000-0000-0000-0000-000000000001',true);
 perform set_config('qa.actor_role','STAFF',true);
 begin
   perform public.auto_generate_cross_store_schedule_533('2026-10-26',snap->>'fingerprint',true);
   raise exception 'STAFF_WROTE_DRAFT';
 exception when others then if sqlerrm<>'ROLE_NOT_ALLOWED' then raise; end if; end;
 perform set_config('qa.actor_id','11111111-1111-1111-1111-111111111112',true);
 perform set_config('qa.actor_role','STORE_MANAGER',true);
 perform set_config('qa.scope','one',true);
 begin
   perform public.auto_generate_cross_store_schedule_533('2026-10-26',snap->>'fingerprint',true);
   raise exception 'PARTIAL_SCOPE_WROTE_DRAFT';
 exception when others then if sqlerrm<>'GLOBAL_FOUR_STORE_SCOPE_REQUIRED' then raise; end if; end;
 perform set_config('qa.scope','all',true);
 begin
   perform public.auto_generate_cross_store_schedule_533('2026-10-26',md5('stale fixture'),true);
   raise exception 'STALE_FINGERPRINT_ACCEPTED';
 exception when others then if sqlerrm<>'DRAFT_CHANGED_BEFORE_SAVE' then raise; end if; end;
 out:=public.auto_generate_cross_store_schedule_533('2026-10-26',snap->>'fingerprint',true);
 if out->>'published'<>'false' then raise exception 'MANAGER_CALL_MUST_STAY_DRAFT'; end if;
 if exists(select 1 from public.work_schedules) then raise exception 'LIVE_TABLE_NOT_EMPTY'; end if;
 raise notice '533_RANKED_FT8_FT6_CAP_PT_RERUN_PASS';
end $t$;
rollback;
