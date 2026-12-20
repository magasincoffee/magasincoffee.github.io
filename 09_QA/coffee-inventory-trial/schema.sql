-- TRAINING ONLY: intentionally not a deployable migration.
begin;
do $$ begin if current_database()<>'coffee_inventory_qa' then raise exception 'ISOLATED_DATABASE_ONLY'; end if; end $$;
create schema coffee_inventory_trial;
revoke all on schema coffee_inventory_trial from public,anon,authenticated,service_role;
create table coffee_inventory_trial.items(
 code text primary key check(code~'^[A-Z0-9_]{1,32}$'), name text not null, unit text not null);
create table coffee_inventory_trial.sites(
 code text primary key, name text not null, internal boolean not null default false);
insert into coffee_inventory_trial.sites values
 ('CENTRAL','Kho tổng',false),('CN1','Chi nhánh 1',false),('CN2','Chi nhánh 2',false),
 ('CN3','Chi nhánh 3',false),('CN4','Chi nhánh 4',false),('TRANSIT','Đang vận chuyển',true);
insert into coffee_inventory_trial.items values
 ('COFFEE_G','Cà phê','g'),('MILK_ML','Sữa','ml'),('CUP_EA','Ly','cái'),('PEARL_G','Trân châu','g');
create table coffee_inventory_trial.balance(
 site text references coffee_inventory_trial.sites, sku text references coffee_inventory_trial.items,
 qty bigint not null check(qty>=0), primary key(site,sku));
create table coffee_inventory_trial.events(
 id uuid primary key, actor uuid references public.profiles, operation text not null,
 payload jsonb not null, result jsonb, happened_at timestamptz not null default clock_timestamp());
create table coffee_inventory_trial.movements(
 id bigint generated always as identity primary key, event_id uuid not null references coffee_inventory_trial.events,
 site text not null references coffee_inventory_trial.sites, sku text not null references coffee_inventory_trial.items,
 delta bigint not null, loss bigint not null default 0 check(loss>=0), reason text not null,
 occurred_at timestamptz not null default clock_timestamp(),
 unique(event_id,site,sku,reason), check(delta<>0 or loss>0));
create index trial_movement_site_time on coffee_inventory_trial.movements(site,occurred_at);
create table coffee_inventory_trial.transfers(
 id uuid primary key references coffee_inventory_trial.events, branch text not null references coffee_inventory_trial.sites,
 received_event uuid unique references coffee_inventory_trial.events,
 check(branch in('CN1','CN2','CN3','CN4')));
create table coffee_inventory_trial.transfer_lines(
 transfer_id uuid references coffee_inventory_trial.transfers, sku text references coffee_inventory_trial.items,
 qty bigint not null check(qty>0), good bigint, damaged bigint,
 primary key(transfer_id,sku), check((good is null and damaged is null) or
 (good is not null and damaged is not null and good>=0 and damaged>=0 and good+damaged<=qty)));
create table coffee_inventory_trial.recipes(
 kind text, code text, size text, event_id uuid not null references coffee_inventory_trial.events,
 primary key(kind,code,size), check((kind='SIZE' and size<>'') or (kind='TOPPING' and size='')));
create table coffee_inventory_trial.recipe_lines(
 kind text, code text, size text, sku text references coffee_inventory_trial.items,
 qty bigint not null check(qty>0), primary key(kind,code,size,sku),
 foreign key(kind,code,size) references coffee_inventory_trial.recipes);
create table coffee_inventory_trial.counts(
 id uuid primary key references coffee_inventory_trial.events, site text references coffee_inventory_trial.sites,
 work_date date not null);
create table coffee_inventory_trial.count_lines(
 count_id uuid references coffee_inventory_trial.counts, sku text references coffee_inventory_trial.items,
 book bigint not null check(book>=0), actual bigint not null check(actual>=0),
 primary key(count_id,sku));
create table coffee_inventory_trial.pos_orders(
 id uuid primary key, branch text not null references coffee_inventory_trial.sites,
 confirmation uuid not null unique references coffee_inventory_trial.events,
 state text not null check(state in('CONFIRMED','PREPARED','CANCELLED_RESTORED','CANCELLED_WASTE')));
create table coffee_inventory_trial.pos_usage(
 order_id uuid references coffee_inventory_trial.pos_orders, sku text references coffee_inventory_trial.items,
 qty bigint not null check(qty>0), primary key(order_id,sku));
-- Deny table access even if the test schema were accidentally exposed.
do $$ declare name text; begin
 foreach name in array array['items','sites','balance','events','movements','transfers','transfer_lines','recipes',
  'recipe_lines','counts','count_lines','pos_orders','pos_usage'] loop
   execute format('alter table coffee_inventory_trial.%I enable row level security',name);
 end loop;
end $$;
revoke all on all tables in schema coffee_inventory_trial from public,anon,authenticated,service_role;
revoke all on all sequences in schema coffee_inventory_trial from public,anon,authenticated,service_role;

create function coffee_inventory_trial.allowed_sites(r text,s text)
returns text[] language sql stable set search_path='' as $$
 select case when r='OWNER' then array['CENTRAL','CN1','CN2','CN3','CN4'] else
 array(select code from coffee_inventory_trial.sites
 where code in('CN1','CN2','CN3','CN4') and r='STORE_MANAGER' and
 (code=any(regexp_split_to_array(upper(coalesce(s,'')),'[,;[:space:]]+')) or
  'ALL'=any(regexp_split_to_array(upper(coalesce(s,'')),'[,;[:space:]]+')))) end;
$$;

create function coffee_inventory_trial.parse_stock_lines(p jsonb, mode text)
returns table(sku text,qty bigint,damaged bigint) language plpgsql stable set search_path='' as $$
declare v jsonb; v_code text; q bigint; d bigint; seen text[]:='{}';
begin
 if jsonb_typeof(p) is distinct from 'array' then raise exception 'INV_BAD_LINES';end if;
 if jsonb_array_length(p) not between 1 and 100 then raise exception 'INV_BAD_LINES';end if;
 for v in select value from jsonb_array_elements(p) loop
   v_code:=v->>'sku';
   if v_code is null or v_code=any(seen) or not exists(select 1 from coffee_inventory_trial.items i where i.code=v_code)
   then raise exception 'INV_SKU_OR_DUPLICATE';end if;
   if mode='TRANSFER_RECEIPT' then
     if jsonb_typeof(v->'good') is distinct from 'number' or (v->>'good') !~ '^[0-9]{1,9}$'
       or jsonb_typeof(v->'damaged') is distinct from 'number' or (v->>'damaged') !~ '^[0-9]{1,9}$'
     then raise exception 'INV_BAD_INTEGER'; end if;
     q:=(v->>'good')::bigint;d:=(v->>'damaged')::bigint;
   else
     if jsonb_typeof(v->'qty') is distinct from 'number' or (v->>'qty') !~ '^[0-9]{1,9}$'
       or (mode<>'COUNT' and (v->>'qty')::bigint=0)
     then raise exception 'INV_BAD_INTEGER'; end if;
     q:=(v->>'qty')::bigint;d:=0;
   end if;
   seen:=array_append(seen,v_code);return query select v_code,q,d;
 end loop;
end;
$$;

create function coffee_inventory_trial.move(e uuid,s text,k text,v bigint,w bigint,why text)
returns void language plpgsql set search_path='' as $$
declare cur bigint;
begin
 if v=0 and w=0 then return;end if;
 select b.qty into cur from coffee_inventory_trial.balance b where b.site=s and b.sku=k for update;
 cur:=coalesce(cur,0);
 if cur+v<0 then raise exception 'INV_INSUFFICIENT_STOCK';end if;
 if v<>0 then insert into coffee_inventory_trial.balance values(s,k,cur+v)
   on conflict(site,sku) do update set qty=excluded.qty;end if;
 insert into coffee_inventory_trial.movements(event_id,site,sku,delta,loss,reason) values(e,s,k,v,w,why);
end;
$$;

create function coffee_inventory_trial.board(r text,sites text[])
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('role',r,'today',(statement_timestamp() at time zone 'Asia/Ho_Chi_Minh')::date,
 'sites',coalesce((select jsonb_agg(jsonb_build_object('code',s.code,'name',s.name)
    order by case when s.code='CENTRAL' then 0 else 1 end,s.code)
    from coffee_inventory_trial.sites s where s.code=any(sites)),'[]'::jsonb),
 'items',coalesce((select jsonb_agg(to_jsonb(i) order by i.code) from coffee_inventory_trial.items i),'[]'::jsonb),
 'balances',coalesce((select jsonb_agg(jsonb_build_object('site',s.code,'sku',i.code,'qty',coalesce(b.qty,0))
    order by s.code,i.code) from coffee_inventory_trial.sites s cross join coffee_inventory_trial.items i
    left join coffee_inventory_trial.balance b on b.site=s.code and b.sku=i.code where s.code=any(sites)),'[]'::jsonb),
 'transfers',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'branch',t.branch,
    'state',case when t.received_event is null then 'IN_TRANSIT' else 'RECEIVED' end,
    'lines',(select jsonb_agg(jsonb_build_object('sku',l.sku,'qty',l.qty,'good',l.good,'damaged',l.damaged,'missing',l.qty-l.good-l.damaged)
    order by l.sku) from coffee_inventory_trial.transfer_lines l where l.transfer_id=t.id))
    order by t.created_at desc,t.id) from (
      select tr.*,e.happened_at as created_at from coffee_inventory_trial.transfers tr
      join coffee_inventory_trial.events e on e.id=tr.id where tr.branch=any(sites)
      order by e.happened_at desc limit 100) t),'[]'::jsonb),
 'recipes',coalesce((select jsonb_agg(jsonb_build_object('kind',q.kind,'code',q.code,'size',q.size,
    'lines',(select jsonb_agg(jsonb_build_object('sku',l.sku,'qty',l.qty) order by l.sku)
      from coffee_inventory_trial.recipe_lines l where (l.kind,l.code,l.size)=(q.kind,q.code,q.size)))
    order by q.kind,q.code,q.size) from coffee_inventory_trial.recipes q),'[]'::jsonb),
 'counts',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'site',c.site,'date',c.work_date,
    'lines',(select jsonb_agg(jsonb_build_object('sku',x.sku,'book',x.book,'actual',x.actual,'difference',x.actual-x.book)
      order by x.sku) from coffee_inventory_trial.count_lines x where x.count_id=c.id))
    order by c.work_date desc,c.created_at desc,c.id) from (
      select d.*,e.happened_at as created_at from coffee_inventory_trial.counts d
      join coffee_inventory_trial.events e on e.id=d.id where d.site=any(sites)
      order by d.work_date desc,e.happened_at desc limit 100) c),'[]'::jsonb),
 'losses',coalesce((select jsonb_agg(to_jsonb(g) order by g.site,g.sku,g.reason) from (
    select m.site,m.sku,m.reason,sum(m.loss)::bigint as qty from coffee_inventory_trial.movements m
    where m.site=any(sites) and m.loss>0 and (m.occurred_at at time zone 'Asia/Ho_Chi_Minh')::date =
      (statement_timestamp() at time zone 'Asia/Ho_Chi_Minh')::date group by m.site,m.sku,m.reason) g),'[]'::jsonb));
$$;

create function coffee_inventory_trial.start_event(e uuid,a uuid,op text,p jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare prior coffee_inventory_trial.events%rowtype;
begin
 if e is null then raise exception 'INV_REQUEST_REQUIRED';end if;
 -- Small trial volume: one ordered serialization lock for event + projection consistency.
 perform pg_advisory_xact_lock(827591,11020);
 select * into prior from coffee_inventory_trial.events where id=e;
 if found then
   if prior.actor is distinct from a or prior.operation is distinct from op or prior.payload is distinct from p
   then raise exception 'INV_IDEMPOTENCY_CONFLICT'; end if;
   return prior.result;
 end if;
 insert into coffee_inventory_trial.events(id,actor,operation,payload) values(e,a,op,p);
 return null;
end;
$$;

create function coffee_inventory_trial.api(p_op text,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid:=auth.uid(); r text; scope text; sites text[]; op text:=upper(trim(p_op)); e uuid;
 s text; tid uuid; tr coffee_inventory_trial.transfers%rowtype; l record; line record;
 n int:=0; k text; sku_code text; sz text; v_result jsonb;
begin
 if a is null then raise exception 'INV_AUTH_REQUIRED' using errcode='42501'; end if;
 select p.role,p.access_scope into r,scope from public.profiles p where p.id=a and p.status='ACTIVE'
   and p.role in('OWNER','STORE_MANAGER') for share;
 if not found then raise exception 'INV_ACCESS_DENIED' using errcode='42501';end if;
 if jsonb_typeof(p_payload) is distinct from 'object' or octet_length(p_payload::text)>32000 then raise exception 'INV_BAD_PAYLOAD';end if;
 sites:=coffee_inventory_trial.allowed_sites(r,scope);
 if cardinality(sites)=0 then raise exception 'INV_ACCESS_DENIED' using errcode='42501';end if;
 if op='READ' then return coffee_inventory_trial.board(r,sites);end if;
 if op is null or op not in('RECEIVE_CENTRAL','DISPATCH_TRANSFER','RECEIVE_TRANSFER','SET_RECIPE','COUNT') then
   raise exception 'INV_BAD_OPERATION';end if;
 if op in('RECEIVE_CENTRAL','DISPATCH_TRANSFER','SET_RECIPE') and r<>'OWNER'
   then raise exception 'INV_ACCESS_DENIED' using errcode='42501';end if;
 if op='COUNT' then
   s:=p_payload->>'site';
   if s is null or not(s=any(sites)) then raise exception 'INV_ACCESS_DENIED' using errcode='42501';end if;
 elsif op='RECEIVE_TRANSFER' then
   tid:=(p_payload->>'transfer_id')::uuid;
   select * into tr from coffee_inventory_trial.transfers t where t.id=tid and t.branch=any(sites);
   if not found then raise exception 'INV_ACCESS_DENIED' using errcode='42501';end if;
 elsif op='DISPATCH_TRANSFER' then
   s:=p_payload->>'branch';
   if s is null or s not in('CN1','CN2','CN3','CN4') then raise exception 'INV_BAD_BRANCH';end if;
 end if;
 e:=(p_payload->>'request_id')::uuid;
 v_result:=coffee_inventory_trial.start_event(e,a,op,p_payload);
 if v_result is not null then return v_result;end if;
 v_result:=jsonb_build_object('request_id',e,'saved',true);
 if op='RECEIVE_CENTRAL' then
   for l in select * from coffee_inventory_trial.parse_stock_lines(p_payload->'lines',op) loop
     perform coffee_inventory_trial.move(e,'CENTRAL',l.sku,l.qty,0,'CENTRAL_RECEIPT');
   end loop;
 elsif op='DISPATCH_TRANSFER' then
   insert into coffee_inventory_trial.transfers(id,branch) values(e,s);
   for l in select * from coffee_inventory_trial.parse_stock_lines(p_payload->'lines',op) loop
     perform coffee_inventory_trial.move(e,'CENTRAL',l.sku,-l.qty,0,'DISPATCH');
     perform coffee_inventory_trial.move(e,'TRANSIT',l.sku,l.qty,0,'IN_TRANSIT');
     insert into coffee_inventory_trial.transfer_lines(transfer_id,sku,qty) values(e,l.sku,l.qty);
   end loop;
   v_result:=v_result||jsonb_build_object('transfer_id',e);
 elsif op='RECEIVE_TRANSFER' then
   select * into tr from coffee_inventory_trial.transfers t where t.id=tid for update;
   if tr.received_event is not null then raise exception 'INV_ALREADY_RECEIVED';end if;
   for l in select * from coffee_inventory_trial.parse_stock_lines(p_payload->'lines','TRANSFER_RECEIPT') loop
     select x.qty into line from coffee_inventory_trial.transfer_lines x where x.transfer_id=tid and x.sku=l.sku;
     if not found or l.qty+l.damaged>line.qty then raise exception 'INV_BAD_TRANSFER_QUANTITIES';end if;
     perform coffee_inventory_trial.move(e,'TRANSIT',l.sku,-line.qty,0,'TRANSFER_SETTLED');
     perform coffee_inventory_trial.move(e,tr.branch,l.sku,l.qty,0,'TRANSFER_RECEIPT');
     perform coffee_inventory_trial.move(e,tr.branch,l.sku,0,l.damaged,'TRANSFER_DAMAGED');
     perform coffee_inventory_trial.move(e,tr.branch,l.sku,0,line.qty-l.qty-l.damaged,'TRANSFER_MISSING');
     update coffee_inventory_trial.transfer_lines x set good=l.qty,damaged=l.damaged where x.transfer_id=tid and x.sku=l.sku;
     n:=n+1;
   end loop;
   if n<>(select count(*) from coffee_inventory_trial.transfer_lines x where x.transfer_id=tid) then raise exception 'INV_MISSING_TRANSFER_LINE';end if;
   update coffee_inventory_trial.transfers set received_event=e where id=tid;
   v_result:=v_result||jsonb_build_object('transfer_id',tid);
 elsif op='COUNT' then
   insert into coffee_inventory_trial.counts values(e,s,(statement_timestamp() at time zone 'Asia/Ho_Chi_Minh')::date);
   for l in select * from coffee_inventory_trial.parse_stock_lines(p_payload->'lines',op) loop
     insert into coffee_inventory_trial.count_lines values(e,l.sku,
       coalesce((select b.qty from coffee_inventory_trial.balance b where b.site=s and b.sku=l.sku),0),l.qty);
   end loop;
   v_result:=v_result||jsonb_build_object('count_id',e);
 else
   k:=p_payload->>'kind';sku_code:=p_payload->>'code';sz:=p_payload->>'size';
   if not coalesce(k in ('SIZE','TOPPING') and sku_code~'^[A-Za-z0-9_-]{1,48}$'
      and ((k='SIZE' and sz~'^[A-Za-z0-9_-]{1,24}$') or (k='TOPPING' and sz='')),false)
   then raise exception 'INV_BAD_RECIPE';end if;
   insert into coffee_inventory_trial.recipes values(k,sku_code,sz,e)
      on conflict(kind,code,size) do update set event_id=excluded.event_id;
   delete from coffee_inventory_trial.recipe_lines q where (q.kind,q.code,q.size)=(k,sku_code,sz);
   for l in select * from coffee_inventory_trial.parse_stock_lines(p_payload->'lines',op) loop
     insert into coffee_inventory_trial.recipe_lines values(k,sku_code,sz,l.sku,l.qty);
   end loop;
 end if;
 update coffee_inventory_trial.events set result=v_result where id=e;
 return v_result;
end;
$$;

create function coffee_inventory_trial.pos(p_event uuid,p_operation text,p jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare op text:=upper(trim(p_operation)); x uuid; s text; o coffee_inventory_trial.pos_orders%rowtype;
 v_result jsonb; item jsonb; topping jsonb; l record; units bigint; portions bigint; recipe_code text; recipe_size text;
begin
 if jsonb_typeof(p) is distinct from 'object' or octet_length(p::text)>32000 then raise exception 'INV_BAD_PAYLOAD';end if;
 x:=(p->>'order_id')::uuid;s:=p->>'branch';
 if x is null or s is null or s not in('CN1','CN2','CN3','CN4') or
  op is null or op not in('POS_CONFIRMED','POS_PREPARED','POS_CANCELLED') then raise exception 'INV_BAD_POS_EVENT';end if;
 v_result:=coffee_inventory_trial.start_event(p_event,null,op,p);
 if v_result is not null then return v_result;end if;
 select * into o from coffee_inventory_trial.pos_orders where id=x for update;
 if op='POS_CONFIRMED' then
   if found then raise exception 'INV_POS_ALREADY_CONFIRMED';end if;
   if jsonb_typeof(p->'items') is distinct from 'array' then raise exception 'INV_BAD_POS_ITEMS';end if;
   if jsonb_array_length(p->'items') not between 1 and 100 then raise exception 'INV_BAD_POS_ITEMS';end if;
   insert into coffee_inventory_trial.pos_orders values(x,s,p_event,'CONFIRMED');
   for item in select value from jsonb_array_elements(p->'items') loop
     recipe_code:=item->>'code';recipe_size:=item->>'size';
     if jsonb_typeof(item->'qty') is distinct from 'number' or (item->>'qty') !~ '^[1-9][0-9]{0,3}$'
       or not exists(select 1 from coffee_inventory_trial.recipes rr where (rr.kind,rr.code,rr.size)=('SIZE',recipe_code,recipe_size))
     then raise exception 'INV_POS_RECIPE_REQUIRED';end if;
     units:=(item->>'qty')::bigint;
     insert into coffee_inventory_trial.pos_usage as u(order_id,sku,qty)
       select x,f.sku,f.qty*units from coffee_inventory_trial.recipe_lines f
       where (f.kind,f.code,f.size)=('SIZE',recipe_code,recipe_size)
       on conflict(order_id,sku) do update set qty=u.qty+excluded.qty;
     if item?'toppings' then
       if jsonb_typeof(item->'toppings') is distinct from 'array' then raise exception 'INV_BAD_POS_TOPPINGS';end if;
       if jsonb_array_length(item->'toppings')>30 then raise exception 'INV_BAD_POS_TOPPINGS';end if;
       for topping in select value from jsonb_array_elements(item->'toppings') loop
         recipe_code:=topping->>'code';
         if jsonb_typeof(topping->'qty_per_item') is distinct from 'number' or (topping->>'qty_per_item') !~ '^[1-9][0-9]{0,2}$'
           or not exists(select 1 from coffee_inventory_trial.recipes rr where (rr.kind,rr.code,rr.size)=('TOPPING',recipe_code,''))
         then raise exception 'INV_POS_TOPPING_RECIPE_REQUIRED';end if;
         portions:=(topping->>'qty_per_item')::bigint;
         insert into coffee_inventory_trial.pos_usage as u(order_id,sku,qty)
           select x,f.sku,f.qty*units*portions from coffee_inventory_trial.recipe_lines f
           where (f.kind,f.code,f.size)=('TOPPING',recipe_code,'')
           on conflict(order_id,sku) do update set qty=u.qty+excluded.qty;
       end loop;
     end if;
   end loop;
   for l in select sku,qty from coffee_inventory_trial.pos_usage where order_id=x order by sku loop
     perform coffee_inventory_trial.move(p_event,s,l.sku,-l.qty,0,'POS_CONFIRMED_ISSUE');
   end loop;
 else
   if not found or o.branch<>s then raise exception 'INV_POS_WRONG_ORDER_OR_BRANCH';end if;
   if op='POS_PREPARED' then
     if o.state<>'CONFIRMED' then raise exception 'INV_POS_WRONG_STATE';end if;
     update coffee_inventory_trial.pos_orders set state='PREPARED' where id=x;
   else
     if o.state not in('CONFIRMED','PREPARED') then raise exception 'INV_POS_WRONG_STATE';end if;
     for l in select sku,qty from coffee_inventory_trial.pos_usage where order_id=x order by sku loop
       if o.state='CONFIRMED' then perform coffee_inventory_trial.move(p_event,s,l.sku,l.qty,0,'POS_CANCEL_RESTORE');
       else perform coffee_inventory_trial.move(p_event,s,l.sku,0,l.qty,'POS_PREPARED_WASTE');end if;
     end loop;
     update coffee_inventory_trial.pos_orders set state=case when o.state='CONFIRMED' then 'CANCELLED_RESTORED' else 'CANCELLED_WASTE' end where id=x;
   end if;
 end if;
 select jsonb_build_object('order_id',x,'state',state) into v_result from coffee_inventory_trial.pos_orders where id=x;
 update coffee_inventory_trial.events set result=v_result where id=p_event;
 return v_result;
end;
$$;
revoke all on all functions in schema coffee_inventory_trial from public,anon,authenticated,service_role;
grant usage on schema coffee_inventory_trial to authenticated;
grant execute on function coffee_inventory_trial.api(text,jsonb) to authenticated;
-- The POS hook stays ungranted. Any further integration must verify the persisted POS event first.
create function public.coffee_inventory_trial_v1(p_op text,p_payload jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path='' as $$
 select coffee_inventory_trial.api(p_op,p_payload)
$$;
revoke all on function public.coffee_inventory_trial_v1(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.coffee_inventory_trial_v1(text,jsonb) to authenticated;
commit;
