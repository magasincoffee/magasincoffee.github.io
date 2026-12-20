-- Trial only: install exclusively in disposable PostgreSQL. No existing tables changed.
begin;
create schema coffee_probation_trial_v1;
revoke all on schema coffee_probation_trial_v1 from public,anon,authenticated,service_role;

create table coffee_probation_trial_v1.cases (
 id uuid primary key default gen_random_uuid(),
 branch_id uuid not null references public.stores(id),
 hire_id uuid not null references public.profiles(id),
 mentor_id uuid not null references public.profiles(id),
 template_id text not null,
 review_on date not null,
 created_by uuid not null references public.profiles(id),
 created_at timestamptz not null default now(),
 state text not null default 'ACTIVE' check(state in ('ACTIVE','RECOMMENDED','DECIDED')),
 recommendation jsonb,
 decision jsonb,
 check(hire_id<>mentor_id),
 check((state='ACTIVE' and recommendation is null and decision is null) or
       (state='RECOMMENDED' and recommendation is not null and decision is null) or
       (state='DECIDED' and recommendation is not null and decision is not null))
);
create unique index cases_one_open_per_hire on coffee_probation_trial_v1.cases(hire_id) where state<>'DECIDED';
create index cases_by_branch on coffee_probation_trial_v1.cases(branch_id,review_on);
create index cases_by_mentor on coffee_probation_trial_v1.cases(mentor_id,review_on);
create table coffee_probation_trial_v1.tasks (
 case_id uuid not null references coffee_probation_trial_v1.cases(id),
 id text not null,
 title text not null,
 sort_order smallint not null,
 state text not null default 'TODO' check(state in ('TODO','READY','ACCEPTED','REWORK')),
 primary key(case_id,id), unique(case_id,sort_order)
);
create table coffee_probation_trial_v1.events (
 id bigint generated always as identity primary key,
 case_id uuid not null references coffee_probation_trial_v1.cases(id),
 actor_id uuid not null references public.profiles(id),
 operation text not null check(operation in ('ASSIGN','READY','REVIEW_TASK','RECOMMEND','DECIDE')),
 changes jsonb not null,
 happened_at timestamptz not null default now()
);
create index events_case_id on coffee_probation_trial_v1.events(case_id,id);
alter table coffee_probation_trial_v1.cases enable row level security;
alter table coffee_probation_trial_v1.tasks enable row level security;
alter table coffee_probation_trial_v1.events enable row level security;
revoke all on all tables in schema coffee_probation_trial_v1 from public,anon,authenticated,service_role;
revoke all on all sequences in schema coffee_probation_trial_v1 from public,anon,authenticated,service_role;

create function coffee_probation_trial_v1.template_tasks()
returns table(id text,title text,sort_order smallint) language sql immutable set search_path='' as $$
 values ('open','Thực hành quy trình mở ca',1::smallint),
        ('pos','Thực hành nhận order và kiểm tra phiếu',2::smallint),
        ('handoff','Thực hành vệ sinh và bàn giao cuối ca',3::smallint)
$$;

create function coffee_probation_trial_v1.allowed_stores(p_role text,p_scope text)
returns setof uuid language sql stable set search_path='' as $$
 select s.id from public.stores s
 where s.status='ACTIVE' and s.code in ('CN1','CN2','CN3','CN4') and
 (p_role='OWNER' or (p_role='STORE_MANAGER' and
  (upper(s.code)=any(regexp_split_to_array(upper(coalesce(p_scope,'')), '[,;[:space:]]+'))
  or 'ALL'=any(regexp_split_to_array(upper(coalesce(p_scope,'')), '[,;[:space:]]+')))));
$$;

create function coffee_probation_trial_v1.api(p_op text,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 u uuid := auth.uid(); r text; scope text; stores uuid[]; h uuid; m uuid; b uuid; c uuid;
 due date; op text := upper(trim(p_op)); q coffee_probation_trial_v1.cases%rowtype;
 locked_people integer; task_state text; next_task text; selected_task text; outcome text; note text; result jsonb; changes jsonb;
 today date := (statement_timestamp() at time zone 'Asia/Ho_Chi_Minh')::date;
begin
 if u is null then raise exception 'PROBATION_AUTH_REQUIRED' using errcode='42501'; end if;
 if jsonb_typeof(p_payload) is distinct from 'object' or octet_length(p_payload::text)>4000 then
   raise exception 'PROBATION_BAD_FIELDS' using errcode='22023';
 end if;
 if op is null or op not in ('READ','READ_AUDIT','ASSIGN','READY','REVIEW_TASK','RECOMMEND','DECIDE') then
   raise exception 'PROBATION_BAD_OPERATION' using errcode='22023';
 end if;
 select p.role,p.access_scope into r,scope from public.profiles p
 where p.id=u and p.status='ACTIVE' and p.role in ('OWNER','STORE_MANAGER','STAFF','EMPLOYEE') for share;
 if not found then raise exception 'PROBATION_ACCESS_DENIED' using errcode='42501'; end if;
 stores := array(select coffee_probation_trial_v1.allowed_stores(r,scope));
 if op='READ' then
   return jsonb_build_object(
     'role',r,'actor_id',u,
     'branches',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'name',s.name) order by s.code)
       from public.stores s where s.id=any(stores) or
         (r in ('STAFF','EMPLOYEE') and exists(select 1 from coffee_probation_trial_v1.cases c0
           where c0.branch_id=s.id and u in(c0.hire_id,c0.mentor_id) and (c0.hire_id=u or c0.state<>'DECIDED')))),'[]'::jsonb),
     'people',coalesce((select jsonb_agg(to_jsonb(pr) order by pr.name,pr.branch_id,pr.id) from (
         select distinct p.id,coalesce(nullif(trim(p.full_name),''),'Nhân viên') as name, ep.store_id as branch_id
         from public.employee_store_priorities ep join public.profiles p on p.id=ep.employee_id
         where r='STORE_MANAGER' and ep.store_id=any(stores)
           and p.status='ACTIVE' and p.role in('STAFF','EMPLOYEE') limit 500
     ) pr),'[]'::jsonb),
     'templates',case when r='STORE_MANAGER' then jsonb_build_array(jsonb_build_object('id','counter-basic-v1',
       'name','Thử việc tại quầy','tasks',(select jsonb_agg(jsonb_build_object('id',t.id,'title',t.title) order by t.sort_order)
         from coffee_probation_trial_v1.template_tasks() t))) else '[]'::jsonb end,
     'cases',coalesce((select jsonb_agg(jsonb_build_object('id',k.id,'branch_id',k.branch_id,
       'hire_id',k.hire_id,'hire_name',coalesce(nullif(trim(hp.full_name),''),'Nhân viên'),
       'mentor_id',k.mentor_id,'mentor_name',coalesce(nullif(trim(mp.full_name),''),'Người kèm'),
       'review_on',k.review_on,'state',k.state,'overdue',k.state<>'DECIDED' and k.review_on<today,
       'can',jsonb_build_object('ready',k.state='ACTIVE' and r in('STAFF','EMPLOYEE') and k.hire_id=u,
          'review_task',k.state='ACTIVE' and (r='STORE_MANAGER' or (r in('STAFF','EMPLOYEE') and k.mentor_id=u)),
          'recommend',k.state='ACTIVE' and r='STORE_MANAGER',
          'decide',k.state='RECOMMENDED' and r='OWNER'),
       'recommendation',case when r in('OWNER','STORE_MANAGER') then k.recommendation end,
       'decision',case when r in('OWNER','STORE_MANAGER') then k.decision
          when k.hire_id=u and k.decision is not null then jsonb_build_object('outcome',k.decision->>'outcome') end,
       'tasks',(select jsonb_agg(jsonb_build_object('id',t.id,'title',t.title,'state',t.state) order by t.sort_order)
          from coffee_probation_trial_v1.tasks t where t.case_id=k.id))
       order by case when k.state='DECIDED' then 1 else 0 end,k.review_on,k.id) from (
         select cc.* from coffee_probation_trial_v1.cases cc where cc.branch_id=any(stores)
             or (r in ('STAFF','EMPLOYEE') and (cc.hire_id=u or (cc.mentor_id=u and cc.state<>'DECIDED')))
         order by case when cc.state='DECIDED' then 1 else 0 end,cc.review_on,cc.id limit 200
       ) k join public.profiles hp on hp.id=k.hire_id join public.profiles mp on mp.id=k.mentor_id),'[]'::jsonb)
   );
 end if;

 if op='ASSIGN' then
   if r<>'STORE_MANAGER' then raise exception 'PROBATION_ACCESS_DENIED' using errcode='42501'; end if;
   b:=(p_payload->>'branch_id')::uuid; h:=(p_payload->>'hire_id')::uuid; m:=(p_payload->>'mentor_id')::uuid;
   if b is null or not(b=any(stores)) then raise exception 'PROBATION_ACCESS_DENIED' using errcode='42501'; end if;
   if h is null or m is null or h=m or (p_payload->>'template_id') is distinct from 'counter-basic-v1'
      or coalesce((p_payload->>'review_on') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$',true)
   then raise exception 'PROBATION_BAD_FIELDS' using errcode='22023'; end if;
   due:=(p_payload->>'review_on')::date;
   if due<today or due>today+365 then raise exception 'PROBATION_BAD_REVIEW_DATE' using errcode='22023'; end if;
   perform 1 from public.stores s where s.id=b and s.status='ACTIVE' for share;
   if not found then raise exception 'PROBATION_ACCESS_DENIED' using errcode='42501'; end if;
   perform 1 from public.profiles p join public.employee_store_priorities ep on ep.employee_id=p.id and ep.store_id=b
     where p.id in(h,m) and p.role in('STAFF','EMPLOYEE') and p.status='ACTIVE' order by p.id for share of p,ep;
   get diagnostics locked_people = row_count;
   if locked_people<>2 then raise exception 'PROBATION_PEOPLE_NOT_ELIGIBLE' using errcode='42501'; end if;
   insert into coffee_probation_trial_v1.cases(branch_id,hire_id,mentor_id,review_on,template_id,created_by)
      values(b,h,m,due,'counter-basic-v1',u) returning id into c;
   insert into coffee_probation_trial_v1.tasks(case_id,id,title,sort_order)
      select c,t.id,t.title,t.sort_order from coffee_probation_trial_v1.template_tasks() t;
   changes:=jsonb_build_object('state','ACTIVE','branch_id',b,'hire_id',h,'mentor_id',m,'review_on',due);
 else
   c:=(p_payload->>'case_id')::uuid;
   select cc.* into q from coffee_probation_trial_v1.cases cc
   where cc.id=c and (cc.branch_id=any(stores) or
        (r in('STAFF','EMPLOYEE') and (cc.hire_id=u or (cc.mentor_id=u and cc.state<>'DECIDED')))) for update;
   if not found then raise exception 'PROBATION_ACCESS_DENIED' using errcode='42501'; end if;
   if op='READ_AUDIT' then
     if r not in('OWNER','STORE_MANAGER') then raise exception 'PROBATION_ACCESS_DENIED' using errcode='42501'; end if;
     return jsonb_build_object('case_id',c,'events',coalesce((select jsonb_agg(to_jsonb(ev) order by ev.id) from (
       select e.id,e.actor_id,e.operation,e.changes,e.happened_at from coffee_probation_trial_v1.events e
       where e.case_id=c order by e.id desc limit 200) ev),'[]'::jsonb));
   end if;
   if (op='READY' and (r not in('STAFF','EMPLOYEE') or u<>q.hire_id))
      or (op='REVIEW_TASK' and not ((r='STORE_MANAGER' and q.branch_id=any(stores)) or (r in('STAFF','EMPLOYEE') and u=q.mentor_id)))
      or (op='RECOMMEND' and r<>'STORE_MANAGER') or (op='DECIDE' and r<>'OWNER')
   then raise exception 'PROBATION_ACCESS_DENIED' using errcode='42501'; end if;
   if op in('READY','REVIEW_TASK','RECOMMEND') and q.state<>'ACTIVE'
      or op='DECIDE' and q.state<>'RECOMMENDED' then
      raise exception 'PROBATION_CASE_STATE_CHANGED' using errcode='55000';
   end if;
   if op in ('READY','REVIEW_TASK') then
      selected_task:=p_payload->>'task_id';
      select t.state into task_state from coffee_probation_trial_v1.tasks t where t.case_id=c and t.id=selected_task;
      if not found then raise exception 'PROBATION_TASK_INVALID' using errcode='22023'; end if;
      if op='READY' and task_state in ('TODO','REWORK') then next_task:='READY';
      elsif op='REVIEW_TASK' and task_state='READY' and jsonb_typeof(p_payload->'accepted')='boolean' then
        next_task:=case when (p_payload->>'accepted')::boolean then 'ACCEPTED' else 'REWORK' end;
      else raise exception 'PROBATION_TASK_STATE_CHANGED' using errcode='55000'; end if;
      update coffee_probation_trial_v1.tasks t set state=next_task where t.case_id=c and t.id=selected_task;
      changes:=jsonb_build_object('task_id',selected_task,'from',task_state,'to',next_task);
   else
      outcome:=p_payload->>'outcome'; note:=trim(coalesce(p_payload->>'note',''));
      if outcome is null or outcome not in ('PASS','EXTEND','END') or char_length(note) not between 1 and 500 then
        raise exception 'PROBATION_BAD_DECISION' using errcode='22023';
      end if;
      if outcome='PASS' and exists(select 1 from coffee_probation_trial_v1.tasks t where t.case_id=c and t.state<>'ACCEPTED') then
        raise exception 'PROBATION_CHECKLIST_INCOMPLETE' using errcode='55000';
      end if;
      result:=jsonb_build_object('outcome',outcome,'note',note);
      if op='RECOMMEND' then update coffee_probation_trial_v1.cases set state='RECOMMENDED',recommendation=result where id=c;
      else update coffee_probation_trial_v1.cases set state='DECIDED',decision=result where id=c; end if;
      changes:=jsonb_build_object('from',q.state,'to',case when op='RECOMMEND' then 'RECOMMENDED' else 'DECIDED' end,'result',result);
   end if;
 end if;
 insert into coffee_probation_trial_v1.events(case_id,actor_id,operation,changes) values(c,u,op,changes);
 return jsonb_build_object('case_id',c);
end;
$$;
revoke all on all functions in schema coffee_probation_trial_v1 from public,anon,authenticated,service_role;
grant usage on schema coffee_probation_trial_v1 to authenticated;
grant execute on function coffee_probation_trial_v1.api(text,jsonb) to authenticated;

create function public.coffee_probation_v1(p_op text,p_payload jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path='' as $$
 select coffee_probation_trial_v1.api(p_op,p_payload)
$$;
revoke all on function public.coffee_probation_v1(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.coffee_probation_v1(text,jsonb) to authenticated;
commit;
