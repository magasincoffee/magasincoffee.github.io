\set ON_ERROR_STOP on
-- Guard against any invocation outside the single disposable database name.
do $$ begin if current_database()<>'coffee_probation_qa' then raise exception 'WRONG_DATABASE';end if;end $$;
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create function auth.uid() returns uuid language sql stable as
 $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
grant usage on schema auth to authenticated;
create table public.profiles(id uuid primary key,role text not null,status text not null,access_scope text,full_name text);
create table public.stores(id uuid primary key,code text unique,name text,status text);
create table public.employee_store_priorities(employee_id uuid,store_id uuid,priority int,primary key(employee_id,store_id));
insert into public.profiles values
 ('10000000-0000-0000-0000-000000000001','OWNER','ACTIVE','ALL','Chủ thử'),
 ('10000000-0000-0000-0000-000000000002','STORE_MANAGER','ACTIVE','CN1','Quản lý một'),
 ('10000000-0000-0000-0000-000000000003','STORE_MANAGER','ACTIVE','CN2','Quản lý hai'),
 ('10000000-0000-0000-0000-000000000004','STAFF','ACTIVE',null,'Nhân viên thử'),
 ('10000000-0000-0000-0000-000000000005','STAFF','ACTIVE',null,'Người hướng dẫn thử'),
 ('10000000-0000-0000-0000-000000000006','STAFF','ACTIVE',null,'Nhân viên khác'),
 ('10000000-0000-0000-0000-000000000007','ACCOUNTANT','ACTIVE','ALL','Kế toán thử'),
 ('10000000-0000-0000-0000-000000000008','STORE_MANAGER','ACTIVE','CN10','Quản lý phạm vi không hợp lệ'),
 ('10000000-0000-0000-0000-000000000009','STORE_MANAGER','INACTIVE','ALL','Quản lý không hoạt động');
insert into public.stores select ('20000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,'CN'||n,'Cửa hàng '||n,'ACTIVE' from generate_series(1,4) n;
insert into public.employee_store_priorities values
 ('10000000-0000-0000-0000-000000000004','20000000-0000-0000-0000-000000000001',1),
 ('10000000-0000-0000-0000-000000000005','20000000-0000-0000-0000-000000000001',1),
 ('10000000-0000-0000-0000-000000000006','20000000-0000-0000-0000-000000000002',1);
\ir schema.sql
begin;
do $$
begin
 if has_function_privilege('anon','public.coffee_probation_v1(text,jsonb)','EXECUTE') or
    has_function_privilege('service_role','public.coffee_probation_v1(text,jsonb)','EXECUTE') or
    has_table_privilege('authenticated','coffee_probation_trial_v1.cases','SELECT') or
    has_table_privilege('authenticated','coffee_probation_trial_v1.events','UPDATE') or
    has_table_privilege('authenticated','coffee_probation_trial_v1.tasks','INSERT') or
    has_function_privilege('authenticated','coffee_probation_trial_v1.allowed_stores(text,text)','EXECUTE')
 then raise exception 'DIRECT_WRITE_OR_UNSCOPED_READ'; end if;
end$$;
set local role authenticated;
do $$
declare
 owner_id text:='10000000-0000-0000-0000-000000000001';
 manager_id text:='10000000-0000-0000-0000-000000000002';
 other_mgr text:='10000000-0000-0000-0000-000000000003';
 hire text:='10000000-0000-0000-0000-000000000004';
 mentor text:='10000000-0000-0000-0000-000000000005';
 other_staff text:='10000000-0000-0000-0000-000000000006';
 cn1 text:='20000000-0000-0000-0000-000000000001';
 cn2 text:='20000000-0000-0000-0000-000000000002';
 q jsonb; v jsonb; board jsonb; a jsonb; task_id text; actor text;
begin
 begin perform public.coffee_probation_v1('READ');raise exception 'AUTH_PROBE_FAILED';
 exception when insufficient_privilege then null; end;
 foreach actor in array array['10000000-0000-0000-0000-000000000007','10000000-0000-0000-0000-000000000009'] loop
   perform set_config('request.jwt.claim.sub',actor,true);
   begin perform public.coffee_probation_v1('READ');raise exception 'ROLE_PROBE_FAILED';
   exception when insufficient_privilege then null; end;
 end loop;
 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000008',true);
 if jsonb_array_length(public.coffee_probation_v1('READ')->'branches')<>0 then raise exception 'SUBSTRING_SCOPE'; end if;
 perform set_config('request.jwt.claim.sub',manager_id,true);
 board:=public.coffee_probation_v1('READ');
 if jsonb_array_length(board->'branches')<>1 or jsonb_array_length(board->'people')<>2 or jsonb_array_length(board->'templates')<>1
 then raise exception 'MANAGER_PROJECTION'; end if;
 q:=jsonb_build_object('branch_id',cn1,'hire_id',hire,'mentor_id',mentor,'review_on',(now() at time zone 'Asia/Ho_Chi_Minh')::date+7,
  'template_id','counter-basic-v1');
 begin perform public.coffee_probation_v1('ASSIGN',q||jsonb_build_object('branch_id',cn2));raise exception 'BAD_MANAGER_BRANCH';
 exception when insufficient_privilege then null;end;
 begin perform public.coffee_probation_v1('ASSIGN',q||jsonb_build_object('mentor_id',other_staff));raise exception 'BAD_MENTOR_BRANCH';
 exception when insufficient_privilege then null;end;
 v:=public.coffee_probation_v1('ASSIGN',q);
 if v->>'case_id' is null then raise exception 'NO_CASE_ID';end if;
 begin perform public.coffee_probation_v1('ASSIGN',q);raise exception 'DUPLICATE_ASSIGN';
 exception when unique_violation then null;end;
 a:=v||jsonb_build_object('outcome','PASS','note','đủ bước');
 begin perform public.coffee_probation_v1('RECOMMEND',a);raise exception 'BYPASS_CHECKLIST';
 exception when object_not_in_prerequisite_state then null;end;
 foreach actor in array array[other_mgr,other_staff] loop
   perform set_config('request.jwt.claim.sub',actor,true);
   if public.coffee_probation_v1('READ')->'cases'<>'[]'::jsonb then raise exception 'CASE_READ_LEAK';end if;
   begin perform public.coffee_probation_v1('READY',v||'{"task_id":"open"}');raise exception 'CASE_WRITE_LEAK';
   exception when insufficient_privilege then null;end;
   begin perform public.coffee_probation_v1('READ_AUDIT',v);raise exception 'AUDIT_LEAK';
   exception when insufficient_privilege then null;end;
 end loop;
 perform set_config('request.jwt.claim.sub',owner_id,true);
 if jsonb_array_length(public.coffee_probation_v1('READ')->'branches')<>4 then raise exception 'OWNER_SCOPE'; end if;
 begin perform public.coffee_probation_v1('DECIDE',a);raise exception 'SKIPPED_RECOMMENDATION';
 exception when object_not_in_prerequisite_state then null;end;
 begin perform public.coffee_probation_v1('ASSIGN',q);raise exception 'OWNER_MUST_NOT_ASSIGN';
 exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',hire,true);
 board:=public.coffee_probation_v1('READ');
 if board#>>'{cases,0,can,ready}'<>'true' or jsonb_array_length(board#>'{cases,0,tasks}')<>3
   or jsonb_array_length(board->'people')<>0 then raise exception 'HIRE_PROJECTION';end if;
 begin perform public.coffee_probation_v1('REVIEW_TASK',v||'{"task_id":"open","accepted":true}');raise exception 'SELF_REVIEW';
 exception when insufficient_privilege then null;end;
 foreach task_id in array array['open','pos','handoff'] loop
   perform public.coffee_probation_v1('READY',v||jsonb_build_object('task_id',task_id));
 end loop;
 perform set_config('request.jwt.claim.sub',mentor,true);
 board:=public.coffee_probation_v1('READ');
 if board#>>'{cases,0,can,review_task}'<>'true' then raise exception 'MENTOR_CAN_REVIEW_MISSING';end if;
 perform public.coffee_probation_v1('REVIEW_TASK',v||'{"task_id":"open","accepted":false}');
 if public.coffee_probation_v1('READ')#>>'{cases,0,tasks,0,state}'<>'REWORK' then raise exception 'MISSING_REWORK';end if;
 perform set_config('request.jwt.claim.sub',hire,true);
 perform public.coffee_probation_v1('READY',v||'{"task_id":"open"}');
 perform set_config('request.jwt.claim.sub',mentor,true);
 foreach task_id in array array['open','pos','handoff'] loop
   perform public.coffee_probation_v1('REVIEW_TASK',v||jsonb_build_object('task_id',task_id,'accepted',true));
 end loop;
 perform set_config('request.jwt.claim.sub',manager_id,true);
 perform public.coffee_probation_v1('RECOMMEND',a);
 begin perform public.coffee_probation_v1('DECIDE',a);raise exception 'MANAGER_DECISION';
 exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',owner_id,true);
 perform public.coffee_probation_v1('DECIDE',a);
 board:=public.coffee_probation_v1('READ');
 if board#>>'{cases,0,state}'<>'DECIDED' or board#>>'{cases,0,decision,outcome}'<>'PASS'
 then raise exception 'OWNER_DECISION_MISSING';end if;
 if jsonb_array_length(public.coffee_probation_v1('READ_AUDIT',v)->'events')<>11 then raise exception 'AUDIT_COUNT';end if;
 perform set_config('request.jwt.claim.sub',hire,true);
 board:=public.coffee_probation_v1('READ');
 if board#>>'{cases,0,decision,outcome}'<>'PASS' or board#>>'{cases,0,decision,note}' is not null or
    board#>>'{cases,0,recommendation,note}' is not null then raise exception 'PRIVILEGED_NOTE_DISCLOSURE';end if;
 perform set_config('request.jwt.claim.sub',mentor,true);
 if public.coffee_probation_v1('READ')->'cases'<>'[]'::jsonb then raise exception 'MENTOR_RETAINS_COMPLETED_ACCESS';end if;
end$$;
reset role;
do $$ begin
 if exists (select 1 from public.profiles where status not in('ACTIVE','INACTIVE')) then raise exception 'PROFILE_CHANGED';end if;
end$$;
rollback;
