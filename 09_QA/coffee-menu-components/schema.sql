-- Candidate migration for the existing native Coffee POS. Never apply from this QA branch.
begin;
do $$ begin if current_database()<>'coffee_pos_components_qa' then raise exception 'ISOLATED_DATABASE_ONLY';end if;end $$;
lock table coffee_pos_native_v1.menu in share mode;
lock table coffee_pos_native_v1.toppings in share mode;
create table coffee_pos_native_v1.component_categories(
 id uuid primary key default gen_random_uuid(), name text not null,
 sort_order integer not null check(sort_order between 0 and 9999), active boolean not null default true,
 check(char_length(name) between 1 and 45 and btrim(name)=name and name !~ '[[:cntrl:]]'));
create unique index component_categories_name on coffee_pos_native_v1.component_categories(lower(name));
create table coffee_pos_native_v1.component_toppings(
 id text primary key, name text not null, price bigint not null check(price between 0 and 100000000),
 available boolean not null default true,
 check(char_length(id) between 1 and 80),
 check(char_length(name) between 1 and 100 and btrim(name)=name and name !~ '[[:cntrl:]]'));
create unique index component_toppings_name on coffee_pos_native_v1.component_toppings(lower(name));
create table coffee_pos_native_v1.component_links(
 sku text not null, topping_id text not null references coffee_pos_native_v1.component_toppings(id),
 primary key(sku,topping_id));
create index component_links_topping on coffee_pos_native_v1.component_links(topping_id);
create table coffee_pos_native_v1.component_requests(
 actor uuid not null, request_id uuid not null, operation text not null, payload jsonb not null, response jsonb not null,
 created_at timestamptz not null default statement_timestamp(), primary key(actor,request_id));
alter table coffee_pos_native_v1.component_categories enable row level security;
alter table coffee_pos_native_v1.component_toppings enable row level security;
alter table coffee_pos_native_v1.component_links enable row level security;
alter table coffee_pos_native_v1.component_requests enable row level security;
revoke all on coffee_pos_native_v1.component_categories,coffee_pos_native_v1.component_toppings,
 coffee_pos_native_v1.component_links,coffee_pos_native_v1.component_requests from public,anon,authenticated,service_role;

do $$
declare bs uuid[]:=coffee_pos_native_v1.shared_menu_branches();
begin
 if cardinality(bs)<>4 or (select count(distinct code) from public.stores where id=any(bs))<>4
 then raise exception 'MENU_COMPONENT_SCOPE_NOT_FOUR';end if;
 if not exists(select 1 from coffee_pos_native_v1.menu where branch=bs[1] and sku<>'PILOT-TRA-SUA') then
   raise exception 'MENU_COMPONENT_BACKFILL_EMPTY';end if;
 -- Abort on drift instead of choosing one branch as truth or rewriting the sales ledger.
 if exists (select 1 from coffee_pos_native_v1.menu m where m.branch=any(bs) and m.sku<>'PILOT-TRA-SUA'
    group by m.sku,m.size,m.label,m.unit_price,m.available,m.group_name having count(*)<>4)
 or exists(select 1 from coffee_pos_native_v1.menu m where m.branch=bs[1] and m.sku<>'PILOT-TRA-SUA'
    group by m.sku having count(distinct (m.label,m.group_name))<>1)
 or exists(select 1 from coffee_pos_native_v1.menu m where m.branch=bs[1] and m.sku<>'PILOT-TRA-SUA'
    group by lower(m.group_name) having count(distinct m.group_name)<>1)
 or exists(select 1 from coffee_pos_native_v1.toppings t where t.branch=any(bs) and t.sku<>'PILOT-TRA-SUA'
    group by t.sku,t.topping_id,t.label,t.cost having count(*)<>4)
 or exists(select 1 from coffee_pos_native_v1.toppings t where t.branch=bs[1] and t.sku<>'PILOT-TRA-SUA'
    group by t.topping_id having count(distinct(t.label,t.cost))<>1)
 or exists(select 1 from coffee_pos_native_v1.toppings t where t.branch=any(bs) and t.sku<>'PILOT-TRA-SUA' and
    not exists(select 1 from coffee_pos_native_v1.menu m where m.branch=t.branch and m.sku=t.sku))
 then raise exception 'MENU_COMPONENT_BACKFILL_DRIFT';end if;
 insert into coffee_pos_native_v1.component_categories(name,sort_order)
 select g.group_name,(row_number() over(order by lower(g.group_name),g.group_name)*10)::integer
 from (select distinct group_name from coffee_pos_native_v1.menu where branch=bs[1] and sku<>'PILOT-TRA-SUA') g;
 insert into coffee_pos_native_v1.component_toppings(id,name,price)
 select distinct topping_id,label,cost from coffee_pos_native_v1.toppings where branch=bs[1] and sku<>'PILOT-TRA-SUA';
 insert into coffee_pos_native_v1.component_links(sku,topping_id)
 select sku,topping_id from coffee_pos_native_v1.toppings where branch=bs[1] and sku<>'PILOT-TRA-SUA';
end $$;

create function coffee_pos_native_v1.component_guard_group()
returns trigger language plpgsql set search_path='' as $$
declare category_name text;
begin
 if new.sku='PILOT-TRA-SUA' or not exists(select 1 from public.stores s where s.id=new.branch and s.code in('CN1','CN2','CN3','CN4')) then
   return new;
 end if;
 select c.name into category_name from coffee_pos_native_v1.component_categories c
 where lower(c.name)=lower(btrim(new.group_name)) and c.active;
 if not found then raise exception 'MENU_CATEGORY_NOT_ACTIVE';end if;
 new.group_name:=category_name;
 return new;
end $$;
revoke all on function coffee_pos_native_v1.component_guard_group() from public,anon,authenticated,service_role;
create trigger component_menu_group_guard before insert or update of group_name on coffee_pos_native_v1.menu
for each row execute function coffee_pos_native_v1.component_guard_group();

create function coffee_pos_native_v1.project_components(bs uuid[],p_sku text,p_topping text)
returns void language plpgsql set search_path='' as $$
begin
 delete from coffee_pos_native_v1.toppings t where t.branch=any(bs) and t.sku<>'PILOT-TRA-SUA'
   and (p_sku is null or t.sku=p_sku) and (p_topping is null or t.topping_id=p_topping)
   and not exists(select 1 from coffee_pos_native_v1.component_links l
       join coffee_pos_native_v1.component_toppings tm on tm.id=l.topping_id and tm.available
       where l.sku=t.sku and l.topping_id=t.topping_id);
 insert into coffee_pos_native_v1.toppings as dst(branch,sku,topping_id,label,cost)
 select b.branch,l.sku,tm.id,tm.name,tm.price from unnest(bs) b(branch)
   cross join coffee_pos_native_v1.component_links l
   join coffee_pos_native_v1.component_toppings tm on tm.id=l.topping_id and tm.available
 where (p_sku is null or l.sku=p_sku) and (p_topping is null or tm.id=p_topping)
 on conflict(branch,sku,topping_id) do update set label=excluded.label,cost=excluded.cost
 where (dst.label,dst.cost) is distinct from (excluded.label,excluded.cost);
end $$;
revoke all on function coffee_pos_native_v1.project_components(uuid[],text,text) from public,anon,authenticated,service_role;

create function coffee_pos_native_v1.menu_components(p_branch uuid,p_op text,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare bs uuid[]; main uuid; actor uuid:=auth.uid(); op text:=upper(btrim(p_op)); req uuid;
 a coffee_pos_native_v1.component_requests%rowtype; cat coffee_pos_native_v1.component_categories%rowtype;
 item_code text; option_code text; title text; category_id uuid; variant_size text; prior_group text; prior_name text;
 amount bigint; ordinal integer; enabled boolean; known boolean; reply jsonb; opts text[]; 
begin
 if actor is null or p_branch is null then raise exception 'BRANCH_MENU_NOT_ALLOWED';end if;
 bs:=coffee_pos_native_v1.menu_scope(p_branch);
 if cardinality(bs)<>4 then raise exception 'MENU_COMPONENT_SCOPE_NOT_FOUR';end if;
 perform coffee_pos_native_v1.require_menu_scope(bs);
 main:=bs[1];
 if jsonb_typeof(p_payload) is distinct from 'object' or octet_length(p_payload::text)>12000 then raise exception 'MENU_COMPONENT_BAD_FIELDS';end if;
 if op='READ' then
   return (with products as (
     select m.sku,min(m.label) as name,min(m.group_name) as group_name from coffee_pos_native_v1.menu m
     where m.branch=main and m.sku<>'PILOT-TRA-SUA' group by m.sku
   ) select jsonb_build_object(
     'categories',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'sort_order',c.sort_order,
         'active',c.active,'product_count',(select count(*) from products z where z.group_name=c.name))
       order by c.sort_order,lower(c.name),c.id) from coffee_pos_native_v1.component_categories c),'[]'::jsonb),
     'toppings',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'price',t.price,
         'available',t.available,'product_count',(select count(*) from coffee_pos_native_v1.component_links l where l.topping_id=t.id))
       order by lower(t.name),t.id) from coffee_pos_native_v1.component_toppings t),'[]'::jsonb),
     'products',coalesce((select jsonb_agg(jsonb_build_object('sku',z.sku,'name',z.name,'category_id',c.id,
         'topping_ids',coalesce((select jsonb_agg(l.topping_id order by l.topping_id) from coffee_pos_native_v1.component_links l
           where l.sku=z.sku),'[]'::jsonb)) order by lower(z.name),z.sku)
       from products z left join coffee_pos_native_v1.component_categories c on c.name=z.group_name),'[]'::jsonb)));
 end if;
 if op is null or op not in ('SAVE_CATEGORY','SET_PRODUCT_CATEGORY','UPDATE_PRODUCT_DETAILS','SAVE_TOPPING','SET_PRODUCT_TOPPINGS','SAVE_PRODUCT_SIZE')
 then raise exception 'MENU_COMPONENT_BAD_OPERATION';end if;
 req:=(p_payload->>'request_id')::uuid;
 if req is null then raise exception 'MENU_COMPONENT_REQUEST_REQUIRED';end if;
 -- Same transaction key as existing shared Menu/Edit photo; all four projections commit or none.
 perform pg_advisory_xact_lock(hashtextextended('coffee-native-menu:'||main::text,0));
 select * into a from coffee_pos_native_v1.component_requests q where q.actor=menu_components.actor and q.request_id=req;
 if found then
   if a.operation<>op or a.payload is distinct from p_payload then raise exception 'MENU_COMPONENT_REQUEST_CONFLICT';end if;
   return a.response;
 end if;
 -- Blocks new checkout validation briefly while a POS-facing menu write changes, but allows pure catalog SELECT.
 -- A checkout that has already row-locked its first item finishes before we mutate any projected options.
 lock table coffee_pos_native_v1.menu in exclusive mode;
 reply:=jsonb_build_object('saved',true);
 if op='SAVE_CATEGORY' then
   title:=btrim(p_payload->>'name'); category_id:=(p_payload->>'id')::uuid;
   if not coalesce(char_length(title) between 1 and 45 and title !~ '[[:cntrl:]]',false)
     or jsonb_typeof(p_payload->'sort_order') is distinct from 'number' or (p_payload->>'sort_order') !~ '^[0-9]{1,4}$'
     or jsonb_typeof(p_payload->'active') is distinct from 'boolean' then raise exception 'MENU_CATEGORY_BAD_FIELDS';end if;
   ordinal:=(p_payload->>'sort_order')::integer;enabled:=(p_payload->>'active')::boolean;
   if category_id is null then
     if (select count(*) from coffee_pos_native_v1.component_categories)>=100 then raise exception 'MENU_CATEGORY_LIMIT';end if;
     insert into coffee_pos_native_v1.component_categories(name,sort_order,active) values(title,ordinal,enabled) returning id into category_id;
   else
     select * into cat from coffee_pos_native_v1.component_categories c where c.id=category_id;
     if not found then raise exception 'MENU_CATEGORY_NOT_FOUND';end if;
     if not enabled and exists(select 1 from coffee_pos_native_v1.menu m where m.branch=any(bs) and m.sku<>'PILOT-TRA-SUA' and m.group_name=cat.name)
     then raise exception 'MENU_CATEGORY_IN_USE';end if;
     update coffee_pos_native_v1.component_categories c set name=title,sort_order=ordinal,active=enabled where c.id=category_id;
     if cat.name<>title and enabled then
       update coffee_pos_native_v1.menu m set group_name=title where m.branch=any(bs) and m.sku<>'PILOT-TRA-SUA' and m.group_name=cat.name;
     end if;
   end if;
   reply:=reply||jsonb_build_object('category_id',category_id);
 elsif op='SAVE_TOPPING' then
   option_code:=p_payload->>'id'; title:=btrim(p_payload->>'name');
   if not coalesce(char_length(title) between 1 and 100 and title !~ '[[:cntrl:]]',false)
     or (not coalesce(option_code~'^[A-Za-z0-9_-]{1,80}$',false) and not exists(
         select 1 from coffee_pos_native_v1.component_toppings t where t.id=option_code))
     or jsonb_typeof(p_payload->'price') is distinct from 'number' or (p_payload->>'price') !~ '^[0-9]{1,9}$'
     or jsonb_typeof(p_payload->'available') is distinct from 'boolean'
   then raise exception 'MENU_TOPPING_BAD_FIELDS';end if;
   amount:=(p_payload->>'price')::bigint; enabled:=(p_payload->>'available')::boolean;
   if not exists(select 1 from coffee_pos_native_v1.component_toppings t where t.id=option_code) and
      (select count(*) from coffee_pos_native_v1.component_toppings)>=100 then raise exception 'MENU_TOPPING_LIMIT';end if;
   insert into coffee_pos_native_v1.component_toppings(id,name,price,available) values(option_code,title,amount,enabled)
   on conflict(id) do update set name=excluded.name,price=excluded.price,available=excluded.available;
   perform coffee_pos_native_v1.project_components(bs,null,option_code);
   reply:=reply||jsonb_build_object('topping_id',option_code);
 else
   item_code:=p_payload->>'sku';
   if not coalesce(char_length(item_code) between 1 and 80,false) or item_code='PILOT-TRA-SUA'
   then raise exception 'MENU_PRODUCT_NOT_FOUND';end if;
   select m.label,m.group_name into prior_name,prior_group from coffee_pos_native_v1.menu m
       where m.branch=main and m.sku=item_code order by m.size limit 1;
   known:=found;
   if not known and op<>'SAVE_PRODUCT_SIZE' then raise exception 'MENU_PRODUCT_NOT_FOUND';end if;
   if op in('SET_PRODUCT_CATEGORY','UPDATE_PRODUCT_DETAILS') or (op='SAVE_PRODUCT_SIZE' and not known) then
     category_id:=(p_payload->>'category_id')::uuid;
     select * into cat from coffee_pos_native_v1.component_categories c where c.id=category_id and c.active;
     if not found then raise exception 'MENU_CATEGORY_NOT_ACTIVE';end if;
     prior_group:=cat.name;
     if op<>'SET_PRODUCT_CATEGORY' then
       prior_name:=btrim(p_payload->>'name');
       if not coalesce(char_length(prior_name) between 1 and 100 and prior_name !~ '[[:cntrl:]]',false)
       then raise exception 'MENU_PRODUCT_BAD_NAME';end if;
     end if;
   end if;
   if op in('SET_PRODUCT_CATEGORY','UPDATE_PRODUCT_DETAILS') then
     update coffee_pos_native_v1.menu m set group_name=prior_group,label=prior_name where m.branch=any(bs) and m.sku=item_code;
   elsif op='SET_PRODUCT_TOPPINGS' then
     if jsonb_typeof(p_payload->'topping_ids') is distinct from 'array' then raise exception 'MENU_TOPPING_LINKS_BAD_FIELDS';end if;
     if jsonb_array_length(p_payload->'topping_ids')>50 or exists(select 1 from jsonb_array_elements(p_payload->'topping_ids') j(v)
       where jsonb_typeof(j.v) is distinct from 'string') then raise exception 'MENU_TOPPING_LINKS_BAD_FIELDS';end if;
     opts:=array(select jsonb_array_elements_text(p_payload->'topping_ids'));
     if cardinality(opts)<>(select count(distinct q) from unnest(opts) q) or exists(select 1 from unnest(opts) o(id)
        where not exists(select 1 from coffee_pos_native_v1.component_toppings t where t.id=o.id))
     then raise exception 'MENU_TOPPING_LINKS_BAD_FIELDS';end if;
     delete from coffee_pos_native_v1.component_links l where l.sku=item_code and not(l.topping_id=any(opts));
     insert into coffee_pos_native_v1.component_links(sku,topping_id) select item_code,o.id from unnest(opts) o(id) on conflict do nothing;
     perform coffee_pos_native_v1.project_components(bs,item_code,null);
   else
     variant_size:=p_payload->>'size';
     if (not known and not coalesce(item_code~'^[A-Za-z0-9_-]{1,48}$',false))
       or not coalesce(variant_size~'^[A-Za-z0-9_-]{1,24}$',false)
       or jsonb_typeof(p_payload->'price') is distinct from 'number' or (p_payload->>'price') !~ '^[0-9]{1,9}$'
       or jsonb_typeof(p_payload->'available') is distinct from 'boolean'
     then raise exception 'MENU_PRODUCT_SIZE_BAD_FIELDS';end if;
     amount:=(p_payload->>'price')::bigint;enabled:=(p_payload->>'available')::boolean;
     if exists(select 1 from unnest(bs) b(branch) where
       not exists(select 1 from coffee_pos_native_v1.menu m where m.branch=b.branch and m.sku=item_code and m.size=variant_size)
       and (select count(*) from coffee_pos_native_v1.menu m where m.branch=b.branch)>=500)
     then raise exception 'MENU_PRODUCT_SIZE_LIMIT';end if;
     insert into coffee_pos_native_v1.menu(branch,sku,size,label,unit_price,available,group_name)
     select b.branch,item_code,variant_size,prior_name,amount,enabled,prior_group from unnest(bs) b(branch)
     on conflict(branch,sku,size) do update set unit_price=excluded.unit_price,available=excluded.available;
   end if;
   reply:=reply||jsonb_build_object('sku',item_code);
 end if;
 insert into coffee_pos_native_v1.component_requests values(actor,req,op,p_payload,reply);
 return reply;
end $$;
revoke all on function coffee_pos_native_v1.menu_components(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function coffee_pos_native_v1.menu_components(uuid,text,jsonb) to authenticated;
create function public.coffee_pos_menu_components_v1(p_branch uuid,p_op text,p_payload jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path='' as $$
 select coffee_pos_native_v1.menu_components(p_branch,p_op,p_payload)
$$;
revoke all on function public.coffee_pos_menu_components_v1(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.coffee_pos_menu_components_v1(uuid,text,jsonb) to authenticated;
commit;
