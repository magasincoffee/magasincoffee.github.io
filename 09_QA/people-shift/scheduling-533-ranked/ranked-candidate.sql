-- #533 candidate; only apply in isolated QA. Leaves V1/#529/#532 unchanged.
-- Roll back by reinstalling the prior #533 bridge before dropping the ranked core.
-- No migration statements write or publish staff data.
begin;
create or replace function public.auto_generate_cross_store_schedule_533_ranked_core(
  p_week_start date,
  p_replace_existing boolean default false,
  p_algorithm_version text default 'XSTORE_GLOBAL_FT8_533_RANKED'
)
returns jsonb
language plpgsql
security definer
set search_path=public
as $function$
declare
  v_role text := upper(coalesce(public.current_user_role(),''));
  v_algorithm text := coalesce(nullif(trim(p_algorithm_version),''),'XSTORE_GLOBAL_FT8_533_RANKED');
  v_store record;
  r record;
  g record;
  c record;
  v_generation uuid;
  v_generation_ids jsonb := '[]'::jsonb;
  v_assignment_count integer := 0;
  v_shortages jsonb := '[]'::jsonb;
  v_coverage_assignments jsonb := '[]'::jsonb;
  v_daily_hours numeric;
  v_weekly_hours numeric;
  v_slot_hours numeric;
  v_same_day_other_store boolean;
  v_score numeric;
  v_missing_stores text[];
  v_existing_assignments integer;
  v_progress boolean;
  v_candidate_start time without time zone;
  v_candidate_end time without time zone;
  v_iteration integer;
  v_ft8_count integer := 0;
  v_ft8_diagnostics jsonb := '[]'::jsonb;
  v_unclassified_staff jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  if v_role not in ('OWNER','STORE_MANAGER') then raise exception 'ROLE_NOT_ALLOWED'; end if;
  if not exists(
    select 1 from public.profiles p
    where p.id=auth.uid() and p.status='ACTIVE' and upper(coalesce(p.role,''))=v_role
  ) then raise exception 'ACTOR_NOT_ACTIVE'; end if;
  if p_week_start is null or extract(isodow from p_week_start)<>1 then
    raise exception 'WEEK_START_MUST_BE_MONDAY';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('workforce_cross_store:'||p_week_start::text,0));

  select array_agg(s.code order by s.code)
    into v_missing_stores
  from public.stores s
  where s.status='ACTIVE'
    and public.can_access_store(s.id)
    and not exists(
      select 1
      from public.workforce_recurring_staffing_requirements rr
      where rr.store_id=s.id
    );

  if coalesce(array_length(v_missing_stores,1),0)>0 then
    raise exception 'STAFFING_REQUIREMENT_INCOMPLETE: %',array_to_string(v_missing_stores,',');
  end if;

  if not exists(
    select 1
    from public.workforce_recurring_staffing_requirements rr
    where public.can_access_store(rr.store_id)
  ) then
    raise exception 'STAFFING_REQUIREMENT_EMPTY';
  end if;

  if exists(
    select 1 from public.work_schedules ws
    where ws.work_date between p_week_start and p_week_start+6
      and ws.status in ('PENDING','APPROVED')
      and public.can_access_store(ws.store_id)
  ) then
    raise exception 'OFFICIAL_WEEK_ALREADY_EXISTS';
  end if;

  if exists(
    select 1 from public.schedule_generation_runs gr
    where gr.week_start=p_week_start
      and gr.status in ('REVIEWED','PUBLISHED')
      and public.can_access_store(gr.store_id)
  ) then
    raise exception 'NON_DRAFT_GENERATION_EXISTS';
  end if;

  select count(*)
    into v_existing_assignments
  from public.schedule_generation_assignments a
  join public.schedule_generation_runs gr on gr.id=a.generation_id
  where gr.week_start=p_week_start
    and gr.status='DRAFT'
    and public.can_access_store(gr.store_id);

  if v_existing_assignments>0 and not p_replace_existing then
    raise exception 'EXISTING_DRAFT_REQUIRES_CONFIRMATION';
  end if;

  for v_store in
    select s.id,s.code
    from public.stores s
    where s.status='ACTIVE' and public.can_access_store(s.id)
    order by s.code
  loop
    v_generation := public.create_schedule_generation(v_store.id,p_week_start,v_algorithm);

    if p_replace_existing then
      -- P0 #529: never silently destroy manual or unknown-origin DRAFT assignments.
      -- Only replace rows written by the known automatic generator.
      delete from public.schedule_generation_assignments
      where generation_id=v_generation
        and note in ('AUTO_XSTORE_INTERVAL_COMPOSED_V1','AUTO_XSTORE_FT8_529_V1','AUTO_XSTORE_FT_SHORT_533');
    end if;

    update public.schedule_generation_runs
       set algorithm_version=v_algorithm,updated_at=now()
     where id=v_generation and status='DRAFT';

    v_generation_ids := v_generation_ids || jsonb_build_object(
      'store_id',v_store.id,
      'store_code',v_store.code,
      'generation_id',v_generation
    );
  end loop;

  -- Read-only diagnostic for Manager: missing FT/PT types are never guessed.
  -- Scope strictly to active employees, registered availability and accessible stores.
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'user_id',missing.user_id,'employee_name',missing.employee_name,
      'work_date',missing.work_date,'store_id',missing.store_id
    ) order by missing.work_date,missing.employee_name,missing.user_id,missing.store_id
  ),'[]'::jsonb) into v_unclassified_staff
  from (
    select distinct ea.user_id,
      coalesce(nullif(trim(p.full_name),''),nullif(trim(p.username),''),'') as employee_name,
      ea.work_date,esp.store_id
    from public.employee_availability ea
    join public.profiles p on p.id=ea.user_id and p.status='ACTIVE'
    join public.employee_store_priorities esp on esp.employee_id=ea.user_id
    join public.stores store on store.id=esp.store_id and store.status='ACTIVE'
    left join public.employee_employment_types_v1 et on et.employee_id=ea.user_id
    where ea.work_date between p_week_start and p_week_start+6
      and ea.availability_type in ('AVAILABLE','PREFERRED')
      and upper(coalesce(p.role,'')) in ('STAFF','EMPLOYEE')
      and public.can_access_store(esp.store_id)
      and et.employee_id is null
  ) missing;

  -- Choose one best current FT interval per iteration, over all four stores.
  -- A shift must cover actual demand at every 30-minute slot. Recompute
  -- workload after each insert, so equivalent candidates balance hours.
  v_iteration := 0;
  loop
    v_iteration := v_iteration + 1;
    if v_iteration > 1000 then raise exception 'FT_SCHEDULER_ITERATION_GUARD'; end if;

    with demand as materialized (
      select d.store_id,d.work_date,d.start_time,d.end_time,d.target_headcount
      from public.stores st
      cross join lateral public.list_workforce_effective_weekly_staffing_v1(st.id,p_week_start) d
      where st.status='ACTIVE' and public.can_access_store(st.id) and d.target_headcount>0
    ), allowed_slots as materialized (
      select d.store_id,d.work_date,ts::time as start_time
      from demand d
      cross join lateral generate_series(
        d.work_date+time '05:00',d.work_date+time '21:30',interval '30 minutes'
      ) gs(ts)
      where d.start_time<=ts::time and d.end_time>=(ts+interval '30 minutes')::time
      group by d.store_id,d.work_date,ts
      having max(d.target_headcount)>(
        select count(distinct x.user_id) from public.schedule_generation_assignments x
        join public.schedule_generation_runs gx on gx.id=x.generation_id
        where gx.week_start=p_week_start and gx.status in ('DRAFT','REVIEWED')
          and x.store_id=d.store_id and x.work_date=d.work_date
          and x.start_time<(ts+interval '30 minutes')::time and ts::time<x.end_time
      )
    ), shifts as materialized (
      select x.user_id,x.work_date,x.start_time,x.end_time,x.note
      from public.schedule_generation_assignments x
      join public.schedule_generation_runs gx on gx.id=x.generation_id
      where gx.week_start=p_week_start and gx.status in ('DRAFT','REVIEWED')
      union all
      select ws.user_id,ws.work_date,ws.start_time,ws.end_time,null::text
      from public.work_schedules ws where ws.work_date between p_week_start and p_week_start+6
        and ws.status in ('PENDING','APPROVED')
    ), workload as materialized (
      select user_id,work_date,count(*) shift_count,
             bool_or(coalesce(note,'') in ('AUTO_XSTORE_FT8_529_V1','AUTO_XSTORE_FT_SHORT_533')) has_auto_ft,
             sum(extract(epoch from(end_time-start_time))/3600.0) hours_day,
             sum(sum(extract(epoch from(end_time-start_time))/3600.0)) over(partition by user_id) hours_week
      from shifts group by user_id,work_date
    ), week_load as (
      select user_id,max(hours_week) hours_week from workload group by user_id
    ), candidates as (
      select ea.user_id,ea.work_date,esp.store_id,esp.priority,
             sl.start_time,candidate.end_time,span.slots,
             coalesce(wl.hours_week,0) hours_week,
             ea.availability_type,ea.created_at,ea.id
      from allowed_slots sl
      join public.employee_store_priorities esp on esp.store_id=sl.store_id
      join public.employee_availability ea on ea.user_id=esp.employee_id and ea.work_date=sl.work_date
      join public.profiles p on p.id=ea.user_id and p.status='ACTIVE'
      join public.employee_employment_types_v1 et
        on et.employee_id=ea.user_id and et.employment_type='FULL_TIME'
      left join public.employee_constraints ec on ec.user_id=ea.user_id and ec.status='ACTIVE'
      left join workload w on w.user_id=ea.user_id and w.work_date=ea.work_date
      left join week_load wl on wl.user_id=ea.user_id
      cross join generate_series(1,16) span(slots)
      cross join lateral (select (sl.start_time+span.slots*interval '30 minutes')::time end_time) candidate
      where ea.availability_type in ('PREFERRED','AVAILABLE')
        and upper(coalesce(p.role,'')) in ('STAFF','EMPLOYEE')
        and sl.start_time>=ea.start_time
        and sl.start_time+span.slots*interval '30 minutes'<=time '22:00'
        and sl.start_time+span.slots*interval '30 minutes'>sl.start_time
        and candidate.end_time<=ea.end_time
        and coalesce(w.shift_count,0)<2 and not coalesce(w.has_auto_ft,false)
        and (coalesce(ec.max_daily_hours,0)<=0 or coalesce(w.hours_day,0)+span.slots/2.0<=ec.max_daily_hours)
        and (coalesce(ec.max_weekly_hours,0)<=0 or coalesce(wl.hours_week,0)+span.slots/2.0<=ec.max_weekly_hours)
        and not exists (
          select 1 from shifts x where x.user_id=ea.user_id and x.work_date=ea.work_date
            and x.start_time<candidate.end_time and sl.start_time<x.end_time
        )
        and span.slots=(
          select count(*) from allowed_slots ts
          where ts.store_id=sl.store_id and ts.work_date=sl.work_date
            and ts.start_time>=sl.start_time and ts.start_time<candidate.end_time
        )
    )
    select user_id,work_date,store_id,priority,start_time,end_time,slots,hours_week
      into c from candidates
    order by slots desc,priority,
      case availability_type when 'PREFERRED' then 0 else 1 end,hours_week,
      case when bool_and(created_at is not null) over (partition by slots,priority,availability_type,hours_week)
        then created_at end nulls last,user_id,work_date,store_id,start_time,id
    limit 1;

    if not found then exit; end if;
    v_candidate_start := c.start_time;
    v_candidate_end := c.end_time;
    select gr.id into v_generation
    from public.schedule_generation_runs gr
    where gr.store_id=c.store_id and gr.week_start=p_week_start and gr.status='DRAFT'
    order by gr.created_at desc,gr.id desc limit 1;
    if v_generation is null then raise exception 'GENERATION_NOT_FOUND_FOR_STORE'; end if;

    insert into public.schedule_generation_assignments(
      generation_id,user_id,store_id,work_date,start_time,end_time,
      skill_code,skill_level,score,warning,status,note
    ) values(
      v_generation,c.user_id,c.store_id,c.work_date,v_candidate_start,v_candidate_end,
      null,0,1000-c.priority*100-c.hours_week*2,
      case when c.priority>1 then 'CROSS_STORE_PRIORITY_'||c.priority::text else null end,
      'DRAFT',case when c.slots=16 then 'AUTO_XSTORE_FT8_529_V1' else 'AUTO_XSTORE_FT_SHORT_533' end
    );
    v_assignment_count:=v_assignment_count+1;
    if c.slots=16 then v_ft8_count:=v_ft8_count+1; end if;
  end loop;

  -- Report observable FT8 eligibility blockers without modifying any assignment.
  -- Priority is first eligible store; diagnosis is after the FT8 pre-pass.
  for c in
    select ea.user_id,coalesce(nullif(trim(p.full_name),''),nullif(trim(p.username),''),'') as employee_name,
           ea.work_date,ea.start_time,ea.end_time,esp.store_id,esp.priority,
           coalesce(ec.max_daily_hours,0) max_daily_hours,
           coalesce(ec.max_weekly_hours,0) max_weekly_hours
    from public.employee_availability ea
    join public.profiles p on p.id=ea.user_id and p.status='ACTIVE'
    join public.employee_employment_types_v1 et
      on et.employee_id=ea.user_id and et.employment_type='FULL_TIME'
    join public.employee_store_priorities esp on esp.employee_id=ea.user_id
    left join public.employee_constraints ec on ec.user_id=ea.user_id and ec.status='ACTIVE'
    where ea.work_date between p_week_start and p_week_start+6
      and ea.availability_type in ('AVAILABLE','PREFERRED')
      and upper(coalesce(p.role,'')) in ('STAFF','EMPLOYEE')
      and public.can_access_store(esp.store_id)
    order by ea.work_date,ea.user_id,esp.priority,esp.store_id,ea.id
  loop
    if exists (
      select 1 from public.schedule_generation_assignments a
      join public.schedule_generation_runs gr on gr.id=a.generation_id
      where gr.week_start=p_week_start and gr.status in ('DRAFT','REVIEWED')
        and a.user_id=c.user_id and a.work_date=c.work_date
        and a.store_id=c.store_id and a.note='AUTO_XSTORE_FT8_529_V1'
    ) then continue; end if;
    v_ft8_diagnostics := v_ft8_diagnostics || jsonb_build_object(
      'user_id',c.user_id,'employee_name',c.employee_name,
      'store_id',c.store_id,'work_date',c.work_date,
      'code',case
        when c.end_time-c.start_time<interval '8 hours' then 'AVAILABILITY_UNDER_8H'
        when c.max_daily_hours>0 and c.max_daily_hours<8 then 'DAILY_HOURS_CAP_UNDER_8H'
        when c.max_weekly_hours>0 and c.max_weekly_hours<8 then 'WEEKLY_HOURS_CAP_UNDER_8H'
        when exists (
          select 1 from public.schedule_generation_assignments a
          join public.schedule_generation_runs gr on gr.id=a.generation_id
          where gr.week_start=p_week_start and gr.status in ('DRAFT','REVIEWED')
            and a.user_id=c.user_id and a.work_date=c.work_date
        ) or exists (
          select 1 from public.work_schedules ws
          where ws.user_id=c.user_id and ws.work_date=c.work_date
            and ws.status in ('PENDING','APPROVED')
        ) then 'EXISTING_SHIFT_OR_HOURS_CONFLICT'
        else 'NO_ELIGIBLE_8H_WINDOW_OR_EFFECTIVE_DEMAND'
      end,
      'detail','Diagnostic hint only; manager must inspect effective demand and constraints'
    );
  end loop;

  -- #529: fill remaining gaps after the full-length FT pass; PT is fallback.
  -- All source tables are queried fresh inside this transaction per click.
  for r in
    select
      req.id,
      d.store_id,
      extract(isodow from d.work_date)::integer as day_of_week,
      d.work_date,
      d.start_time,
      d.end_time,
      d.target_headcount,
      s.code as store_code
    from public.stores s
    cross join lateral public.list_workforce_effective_weekly_staffing_v1(s.id,p_week_start) d
    left join lateral (
      select original.id from public.workforce_recurring_staffing_requirements original
      where original.store_id=d.store_id
        and original.day_of_week=extract(isodow from d.work_date)::integer
        and original.start_time=d.start_time and original.end_time=d.end_time
      order by original.id limit 1
    ) req on true
    where s.status='ACTIVE'
      and public.can_access_store(s.id)
      and d.target_headcount>0
    -- The fallback pass must not hard-code CN1 before CN2 for a PT with
    -- CN2 as the preferred eligible store. Rank demand by eligible FT/PT
    -- class and employee-declared store priority before store code.
    order by d.work_date,
      coalesce((
        select min(
          pref.priority
        )
        from public.employee_availability ea_pref
        join public.profiles p_pref on p_pref.id=ea_pref.user_id and p_pref.status='ACTIVE'
        join public.employee_store_priorities pref
          on pref.employee_id=ea_pref.user_id and pref.store_id=s.id
        join public.employee_employment_types_v1 et_pref
          on et_pref.employee_id=ea_pref.user_id
         and et_pref.employment_type='PART_TIME'
        where ea_pref.work_date=d.work_date
          and ea_pref.availability_type in ('AVAILABLE','PREFERRED')
          and upper(coalesce(p_pref.role,'')) in ('STAFF','EMPLOYEE')
          and ea_pref.start_time<d.end_time and d.start_time<ea_pref.end_time
      ),2147483647),
      d.start_time,d.end_time,s.code,req.id
  loop
    select gr.id into v_generation
    from public.schedule_generation_runs gr
    where gr.store_id=r.store_id
      and gr.week_start=p_week_start
      and gr.status='DRAFT'
    order by gr.created_at desc,gr.id desc
    limit 1;

    if v_generation is null then raise exception 'GENERATION_NOT_FOUND_FOR_STORE'; end if;

    v_iteration := 0;

    loop
      v_iteration := v_iteration + 1;
      if v_iteration>5000 then
        raise exception 'SCHEDULER_ITERATION_GUARD';
      end if;

      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'user_id',a.user_id,
            'start_time',a.start_time,
            'end_time',a.end_time
          )
          order by a.start_time,a.end_time,a.user_id,a.id
        ),
        '[]'::jsonb
      )
      into v_coverage_assignments
      from public.schedule_generation_assignments a
      join public.schedule_generation_runs gr on gr.id=a.generation_id
      where gr.week_start=p_week_start
        and gr.status in ('DRAFT','REVIEWED')
        and a.store_id=r.store_id
        and a.work_date=r.work_date
        and a.start_time<r.end_time
        and r.start_time<a.end_time;

      v_progress := false;

      for g in
        select shortage_start,shortage_end,assigned_headcount,missing_headcount
        from public.evaluate_workforce_coverage_shortages_v1(
          r.start_time,
          r.end_time,
          r.target_headcount,
          v_coverage_assignments
        )
        order by shortage_start,shortage_end
      loop
        for c in
          select
            p.id as user_id,
            coalesce(p.full_name,p.username) as employee_name,
            esp.priority,
            ea.id as availability_id,
            ea.start_time as availability_start,
            ea.end_time as availability_end,
            greatest(g.shortage_start,ea.start_time) as candidate_start,
            least(g.shortage_end,ea.end_time) as candidate_end,
            coalesce(ec.max_daily_hours,0) as max_daily_hours,
            coalesce(ec.max_weekly_hours,0) as max_weekly_hours
          from public.employee_availability ea
          join public.profiles p on p.id=ea.user_id
          join public.employee_store_priorities esp
            on esp.employee_id=p.id and esp.store_id=r.store_id
          -- Missing FT/PT classification must be corrected by Manager, not inferred.
          join public.employee_employment_types_v1 et
            on et.employee_id=p.id
           and et.employment_type='PART_TIME'
          left join public.employee_constraints ec
            on ec.user_id=p.id and ec.status='ACTIVE'
          where ea.work_date=r.work_date
            and ea.availability_type in ('AVAILABLE','PREFERRED')
            and p.status='ACTIVE'
            and upper(coalesce(p.role,'')) in ('STAFF','EMPLOYEE')
            and ea.end_time>g.shortage_start
            and ea.start_time<g.shortage_end
            and greatest(g.shortage_start,ea.start_time)
                < least(g.shortage_end,ea.end_time)
            and not exists(
              select 1
              from public.schedule_generation_assignments x
              join public.schedule_generation_runs gx on gx.id=x.generation_id
              where gx.week_start=p_week_start
                and gx.status in ('DRAFT','REVIEWED')
                and x.user_id=p.id
                and x.work_date=r.work_date
                and x.start_time<least(g.shortage_end,ea.end_time)
                and greatest(g.shortage_start,ea.start_time)<x.end_time
            )
            and not exists(
              select 1 from public.work_schedules ws
              where ws.user_id=p.id
                and ws.work_date=r.work_date
                and ws.status in ('PENDING','APPROVED')
                and ws.start_time<least(g.shortage_end,ea.end_time)
                and greatest(g.shortage_start,ea.start_time)<ws.end_time
            )
            and (
              select count(*)
              from public.schedule_generation_assignments x
              join public.schedule_generation_runs gx on gx.id=x.generation_id
              where gx.week_start=p_week_start
                and gx.status in ('DRAFT','REVIEWED')
                and x.user_id=p.id
                and x.work_date=r.work_date
            ) < 2
          order by
            esp.priority,
            case ea.availability_type when 'PREFERRED' then 0 else 1 end,
            coalesce((select sum(extract(epoch from(x.end_time-x.start_time))/3600.0)
              from public.schedule_generation_assignments x
              join public.schedule_generation_runs gx on gx.id=x.generation_id
              where gx.week_start=p_week_start and gx.status in ('DRAFT','REVIEWED') and x.user_id=p.id),0)
            + coalesce((select sum(extract(epoch from(ws.end_time-ws.start_time))/3600.0)
              from public.work_schedules ws where ws.user_id=p.id
              and ws.work_date between p_week_start and p_week_start+6
              and ws.status in ('PENDING','APPROVED')),0),
            ea.created_at nulls last,p.id,
            greatest(g.shortage_start,ea.start_time),least(g.shortage_end,ea.end_time) desc,ea.id
        loop
          v_candidate_start := c.candidate_start;
          v_candidate_end := c.candidate_end;
          v_slot_hours := extract(epoch from(v_candidate_end-v_candidate_start))/3600.0;

          select
            coalesce((
              select sum(extract(epoch from(x.end_time-x.start_time))/3600.0)
              from public.schedule_generation_assignments x
              join public.schedule_generation_runs gx on gx.id=x.generation_id
              where gx.week_start=p_week_start
                and gx.status in ('DRAFT','REVIEWED')
                and x.user_id=c.user_id
                and x.work_date=r.work_date
            ),0)
            + coalesce((
              select sum(extract(epoch from(ws.end_time-ws.start_time))/3600.0)
              from public.work_schedules ws
              where ws.user_id=c.user_id
                and ws.work_date=r.work_date
                and ws.status in ('PENDING','APPROVED')
            ),0)
          into v_daily_hours;

          select
            coalesce((
              select sum(extract(epoch from(x.end_time-x.start_time))/3600.0)
              from public.schedule_generation_assignments x
              join public.schedule_generation_runs gx on gx.id=x.generation_id
              where gx.week_start=p_week_start
                and gx.status in ('DRAFT','REVIEWED')
                and x.user_id=c.user_id
            ),0)
            + coalesce((
              select sum(extract(epoch from(ws.end_time-ws.start_time))/3600.0)
              from public.work_schedules ws
              where ws.user_id=c.user_id
                and ws.work_date between p_week_start and p_week_start+6
                and ws.status in ('PENDING','APPROVED')
            ),0)
          into v_weekly_hours;

          if c.max_daily_hours>0 and v_daily_hours+v_slot_hours>c.max_daily_hours then
            continue;
          end if;
          if c.max_weekly_hours>0 and v_weekly_hours+v_slot_hours>c.max_weekly_hours then
            continue;
          end if;

          select exists(
            select 1
            from public.schedule_generation_assignments x
            join public.schedule_generation_runs gx on gx.id=x.generation_id
            where gx.week_start=p_week_start
              and gx.status in ('DRAFT','REVIEWED')
              and x.user_id=c.user_id
              and x.work_date=r.work_date
              and x.store_id<>r.store_id
          ) into v_same_day_other_store;

          v_score := 500
                     - (c.priority*100)
                     - (v_weekly_hours*2)
                     - case when v_same_day_other_store then 30 else 0 end
                     + (v_slot_hours*5);

          insert into public.schedule_generation_assignments(
            generation_id,user_id,store_id,work_date,start_time,end_time,
            skill_code,skill_level,score,warning,status,note
          ) values(
            v_generation,c.user_id,r.store_id,r.work_date,v_candidate_start,v_candidate_end,
            null,0,v_score,
            case when c.priority>1 then 'CROSS_STORE_PRIORITY_'||c.priority::text else null end,
            'DRAFT','AUTO_XSTORE_INTERVAL_COMPOSED_V1'
          );

          v_assignment_count := v_assignment_count+1;
          v_progress := true;
          exit;
        end loop;

        exit when v_progress;
      end loop;

      exit when not v_progress;
    end loop;

    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'user_id',a.user_id,
          'start_time',a.start_time,
          'end_time',a.end_time
        )
        order by a.start_time,a.end_time,a.user_id,a.id
      ),
      '[]'::jsonb
    )
    into v_coverage_assignments
    from public.schedule_generation_assignments a
    join public.schedule_generation_runs gr on gr.id=a.generation_id
    where gr.week_start=p_week_start
      and gr.status in ('DRAFT','REVIEWED')
      and a.store_id=r.store_id
      and a.work_date=r.work_date
      and a.start_time<r.end_time
      and r.start_time<a.end_time;

    for g in
      select shortage_start,shortage_end,assigned_headcount,missing_headcount
      from public.evaluate_workforce_coverage_shortages_v1(
        r.start_time,
        r.end_time,
        r.target_headcount,
        v_coverage_assignments
      )
      order by shortage_start,shortage_end
    loop
      v_shortages := v_shortages || jsonb_build_object(
        'requirement_id',r.id,
        'store_id',r.store_id,
        'store_code',r.store_code,
        'work_date',r.work_date,
        'start_time',g.shortage_start,
        'end_time',g.shortage_end,
        'target',r.target_headcount,
        'assigned',g.assigned_headcount,
        'missing',g.missing_headcount
      );
    end loop;
  end loop;

  update public.schedule_generation_runs gr
     set total_hours=coalesce((
           select sum(extract(epoch from(a.end_time-a.start_time))/3600.0)
           from public.schedule_generation_assignments a
           where a.generation_id=gr.id
         ),0),
         updated_at=now()
   where gr.week_start=p_week_start
     and gr.status='DRAFT'
     and public.can_access_store(gr.store_id);

  return jsonb_build_object(
    'week_start',p_week_start,
    'status','DRAFT',
    'algorithm_version',v_algorithm,
    'staffing_authority','EFFECTIVE_WEEKLY_V1',
    'ft8_full_length_assignment_count',v_ft8_count,
    'ft8_rejection_diagnostics',v_ft8_diagnostics,
    'unclassified_staff',v_unclassified_staff,
    'coverage_semantics','CONTINUOUS_INTERVAL_V1',
    'generation_ids',v_generation_ids,
    'assignment_count',v_assignment_count,
    'shortages',v_shortages,
    'shortage_count',jsonb_array_length(v_shortages),
    'requires_manager_review',true,
    'published',false
  );
end;
$function$;


revoke all on function public.auto_generate_cross_store_schedule_533_ranked_core(date,boolean,text)
 from public,anon,authenticated;
create or replace function public.get_workforce_global_week_snapshot_533(p_week_start date)
returns jsonb language plpgsql stable security definer set search_path=public
as $body$
declare
 v_role text:=upper(coalesce(public.current_user_role(),''));
 v_all integer;
 v_visible integer;
 v_digest text;
 v_v2_auto integer;
 v_manual integer;
begin
 if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
 if v_role not in ('OWNER','STORE_MANAGER') then raise exception 'ROLE_NOT_ALLOWED'; end if;
 if not exists(select 1 from public.profiles p where p.id=auth.uid()
   and p.status='ACTIVE' and upper(p.role)=v_role)
 then raise exception 'ACTOR_NOT_ACTIVE'; end if;
 if p_week_start is null or extract(isodow from p_week_start)<>1
 then raise exception 'WEEK_START_MUST_BE_MONDAY'; end if;

 select count(*),count(*) filter(where public.can_access_store(id))
 into v_all,v_visible from public.stores where status='ACTIVE';
 if v_all<>4 or v_visible<>v_all then
  raise exception 'GLOBAL_FOUR_STORE_SCOPE_REQUIRED';
 end if;

 select md5(coalesce(string_agg(concat_ws('|',
   g.id::text,g.store_id::text,g.status,g.updated_at::text,
   coalesce(a.id::text,''),
   coalesce(a.user_id::text,''),coalesce(a.work_date::text,''),
   coalesce(a.start_time::text,''),coalesce(a.end_time::text,''),
   coalesce(a.note,''),coalesce(a.status,'')),
   chr(10) order by g.store_id,g.id,a.id),'')),
  count(a.id) filter (where a.note='V2_STORE_SCOPED_PROPOSAL'),
  count(a.id) filter (where a.note is distinct from 'V2_STORE_SCOPED_PROPOSAL'
    and a.note is distinct from 'AUTO_XSTORE_INTERVAL_COMPOSED_V1'
    and a.note is distinct from 'AUTO_XSTORE_FT8_529_V1'
    and a.note is distinct from 'AUTO_XSTORE_FT_SHORT_533')
 into v_digest,v_v2_auto,v_manual
 from public.schedule_generation_runs g
 left join public.schedule_generation_assignments a on a.generation_id=g.id
 where g.week_start=p_week_start
   and g.status in ('DRAFT','REVIEWED')
   and public.can_access_store(g.store_id);

 return jsonb_build_object(
  'revision','533_GLOBAL_FT8',
  'week_start',p_week_start,
  'active_store_count',v_all,
  'fingerprint',v_digest,
  'v2_auto_draft_count',v_v2_auto,
  'manual_or_unclassified_count',v_manual,
  'is_draft_only',not exists(select 1 from public.schedule_generation_runs g
     where g.week_start=p_week_start and g.status in ('REVIEWED','PUBLISHED')),
  'official_exists',exists(select 1 from public.work_schedules w
     where w.work_date between p_week_start and p_week_start+6
       and w.status in ('PENDING','APPROVED'))
 );
end $body$;

revoke all on function public.get_workforce_global_week_snapshot_533(date) from public,anon;
grant execute on function public.get_workforce_global_week_snapshot_533(date) to authenticated;

create or replace function public.auto_generate_cross_store_schedule_533(
 p_week_start date,p_expected_fingerprint text,p_confirmed boolean)
returns jsonb language plpgsql security definer set search_path=public
as $body$
declare
 v_snapshot jsonb;
 v_deleted integer;
 v_generation record;
 v_assignment record;
 v_result jsonb;
begin
 if p_confirmed is distinct from true then raise exception 'CONFIRMATION_REQUIRED'; end if;
 if p_expected_fingerprint is null or length(p_expected_fingerprint)<>32 then
   raise exception 'EXPECTED_DRAFT_FINGERPRINT_REQUIRED';
 end if;

 -- Snapshot RPC authorizes the actor, ensures Owner/Manager ACTIVE, and verifies
 -- visibility of ALL FOUR active stores. Never mutate a partial-store week.
 v_snapshot:=public.get_workforce_global_week_snapshot_533(p_week_start);
 perform pg_advisory_xact_lock(hashtextextended('workforce_cross_store:'||p_week_start::text,0));

 -- Lock generations and their assignments before the final optimistic check.
 for v_generation in
  select g.id from public.schedule_generation_runs g
  where g.week_start=p_week_start and g.status in ('DRAFT','REVIEWED')
  order by g.id for update
 loop
  for v_assignment in
   select a.id from public.schedule_generation_assignments a
   where a.generation_id=v_generation.id order by a.id for update
  loop null; end loop;
 end loop;

 v_snapshot:=public.get_workforce_global_week_snapshot_533(p_week_start);
 if v_snapshot->>'fingerprint'<>p_expected_fingerprint then
   raise exception 'DRAFT_CHANGED_BEFORE_SAVE';
 end if;
 if coalesce((v_snapshot->>'is_draft_only')::boolean,false) is not true
    or coalesce((v_snapshot->>'official_exists')::boolean,false) is true then
   raise exception 'PUBLISHED_OR_REVIEWED_WEEK_LOCKED';
 end if;

 -- Only the explicitly tagged V2-generated drafts may be replaced. Unknown
 -- and Manager-edited rows are immutable. The #529 core will safely replan
 -- other known #529 auto drafts and preserve manual/official shifts.
 delete from public.schedule_generation_assignments a
 using public.schedule_generation_runs g
 where g.id=a.generation_id and g.week_start=p_week_start
   and g.status='DRAFT' and public.can_access_store(g.store_id)
   and a.note='V2_STORE_SCOPED_PROPOSAL';
 get diagnostics v_deleted=row_count;

 -- This is the ONLY scheduling decision engine called by the new global action.
 -- Its FT8 and interval passes operate across all stores under the same week lock.
 v_result:=public.auto_generate_cross_store_schedule_533_ranked_core(
    p_week_start,true,'XSTORE_GLOBAL_FT8_533_RANKED');
 return v_result || jsonb_build_object(
   'revision','533_GLOBAL_FT8','v2_auto_replaced',v_deleted,
   'published',false,'confirmation_recorded',true);
end $body$;

revoke all on function public.auto_generate_cross_store_schedule_533(date,text,boolean) from public,anon;
grant execute on function public.auto_generate_cross_store_schedule_533(date,text,boolean) to authenticated;


commit;
