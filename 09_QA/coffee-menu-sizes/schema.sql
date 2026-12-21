-- Isolated candidate: remove QA guard only after live parity review and native approval.
begin;
do $$ begin if current_database()<>'coffee_pos_components_qa' then raise exception 'ISOLATED_DATABASE_ONLY';end if;end $$;
lock table coffee_pos_native_v1.menu in exclusive mode;
create table coffee_pos_native_v1.size_definitions(
 id text primary key check(id~'^[A-Za-z0-9_-]{1,24}$'), surcharge bigint not null check(surcharge between 0 and 100000000),active boolean not null default true);
create unique index size_definitions_id_ci on coffee_pos_native_v1.size_definitions(lower(id));
create table coffee_pos_native_v1.size_products(
 sku text primary key,base_price bigint not null check(base_price between 0 and 100000000));
create table coffee_pos_native_v1.size_links(
 sku text references coffee_pos_native_v1.size_products, size_id text references coffee_pos_native_v1.size_definitions,
 available boolean not null, override_price bigint check(override_price between 0 and 100000000), primary key(sku,size_id));
create index size_links_by_size on coffee_pos_native_v1.size_links(size_id,sku);
alter table coffee_pos_native_v1.size_definitions enable row level security;
alter table coffee_pos_native_v1.size_products enable row level security;
alter table coffee_pos_native_v1.size_links enable row level security;
revoke all on coffee_pos_native_v1.size_definitions,coffee_pos_native_v1.size_products,coffee_pos_native_v1.size_links from public,anon,authenticated,service_role;
do $$
declare bs uuid[]:=coffee_pos_native_v1.shared_menu_branches();
begin
 if cardinality(bs) is distinct from 4 or not exists(select 1 from coffee_pos_native_v1.menu where branch=bs[1] and sku<>'PILOT-TRA-SUA')
 or exists(select 1 from coffee_pos_native_v1.menu where branch=any(bs) and sku<>'PILOT-TRA-SUA'
 group by sku,size,unit_price,available,label,group_name having count(*)<>4) then raise exception 'MENU_SIZE_BACKFILL_DRIFT';end if;
 insert into coffee_pos_native_v1.size_definitions(id,surcharge) select distinct size,0 from coffee_pos_native_v1.menu where branch=bs[1] and sku<>'PILOT-TRA-SUA';
 insert into coffee_pos_native_v1.size_products select sku,min(unit_price) from coffee_pos_native_v1.menu where branch=bs[1] and sku<>'PILOT-TRA-SUA' group by sku;
 insert into coffee_pos_native_v1.size_links select sku,size,available,unit_price from coffee_pos_native_v1.menu where branch=bs[1] and sku<>'PILOT-TRA-SUA';
end $$;
create view coffee_pos_native_v1.size_effective with (security_invoker=true) as
 select l.sku,l.size_id,l.available and d.active as available,l.available as enabled,l.override_price,
 coalesce(l.override_price,p.base_price+d.surcharge) as price
 from coffee_pos_native_v1.size_links l join coffee_pos_native_v1.size_definitions d on d.id=l.size_id
 join coffee_pos_native_v1.size_products p on p.sku=l.sku;
revoke all on coffee_pos_native_v1.size_effective from public,anon,authenticated,service_role;
create function coffee_pos_native_v1.guard_size_projection() returns trigger
language plpgsql set search_path='' as $$
declare wanted record;
begin
 if tg_op='DELETE' then
   if old.sku='PILOT-TRA-SUA' or not(old.branch=any(coffee_pos_native_v1.shared_menu_branches())) then return old;end if;
   raise exception 'MENU_SIZE_USE_CATALOG';
 end if;
 if tg_op='UPDATE' and (new.branch,new.sku,new.size) is distinct from (old.branch,old.sku,old.size) then raise exception 'MENU_SIZE_USE_CATALOG';end if;
 if new.sku='PILOT-TRA-SUA' or not(new.branch=any(coffee_pos_native_v1.shared_menu_branches())) then return new;end if;
 select e.price,e.available into wanted from coffee_pos_native_v1.size_effective e where e.sku=new.sku and e.size_id=new.size;
 if found then
   if (new.unit_price,new.available) is distinct from (wanted.price,wanted.available) then raise exception 'MENU_SIZE_USE_CATALOG';end if;
 elsif tg_op<>'UPDATE' then raise exception 'MENU_SIZE_USE_CATALOG';
 elsif new.available or new.unit_price is distinct from old.unit_price then raise exception 'MENU_SIZE_USE_CATALOG';
 end if;
 return new;
end $$;
revoke all on function coffee_pos_native_v1.guard_size_projection() from public,anon,authenticated,service_role;
create trigger guard_size_projection before insert or update of branch,sku,size,unit_price,available or delete on coffee_pos_native_v1.menu
for each row execute function coffee_pos_native_v1.guard_size_projection();
create function coffee_pos_native_v1.menu_sizes(p_branch uuid,p_op text,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare bs uuid[]; actor_id uuid:=auth.uid(); op text:=upper(btrim(p_op)); req uuid; prior record;
 code text; nm text; item text; group_title text; active_flag boolean; reply jsonb; j jsonb;
 amount bigint; linked_ids text[]:='{}'; known boolean;
begin
 if actor_id is null or p_branch is null then raise exception 'BRANCH_MENU_NOT_ALLOWED';end if;
 bs:=coffee_pos_native_v1.menu_scope(p_branch);
 if cardinality(bs) is distinct from 4 then raise exception 'MENU_COMPONENT_SCOPE_NOT_FOUR';end if;
 perform coffee_pos_native_v1.require_menu_scope(bs);
 if jsonb_typeof(p_payload) is distinct from 'object' or octet_length(p_payload::text)>12000 then raise exception 'MENU_SIZE_BAD_FIELDS';end if;
 if op='READ' then
 return jsonb_build_object(
   'sizes',coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'name',d.id,'surcharge',d.surcharge,'active',d.active) order by d.id) from coffee_pos_native_v1.size_definitions d),'[]'::jsonb),
   'products',coalesce((select jsonb_agg(jsonb_build_object('sku',p.sku,'base_price',p.base_price,'links',
   coalesce((select jsonb_agg(jsonb_build_object('size_id',e.size_id,'available',e.enabled,'override_price',e.override_price,'price',e.price) order by e.size_id)
      from coffee_pos_native_v1.size_effective e where e.sku=p.sku),'[]'::jsonb)) order by p.sku) from coffee_pos_native_v1.size_products p),'[]'::jsonb));
 end if;
 if op is null or op not in ('SAVE_SIZE','SAVE_PRODUCT') then raise exception 'MENU_SIZE_BAD_OPERATION';end if;
 req:=(p_payload->>'request_id')::uuid;
 if req is null then raise exception 'MENU_COMPONENT_REQUEST_REQUIRED';end if;
 perform pg_advisory_xact_lock(hashtextextended('coffee-native-menu:'||bs[1]::text,0));
 select * into prior from coffee_pos_native_v1.component_requests q where q.actor=actor_id and q.request_id=req;
 if found then
 if prior.operation<>('SIZE_'||op) or prior.payload is distinct from p_payload then raise exception 'MENU_COMPONENT_REQUEST_CONFLICT';end if;
 return prior.response;
 end if;
 lock table coffee_pos_native_v1.menu in exclusive mode;
 if op='SAVE_SIZE' then
   nm:=btrim(p_payload->>'name');code:=p_payload->>'id';
   if not coalesce(nm~'^[A-Za-z0-9_-]{1,24}$',false)
      or not coalesce(jsonb_typeof(p_payload->'surcharge')='number' and (p_payload->>'surcharge')~'^[0-9]{1,9}$',false)
      or jsonb_typeof(p_payload->'active') is distinct from 'boolean' then raise exception 'MENU_SIZE_BAD_FIELDS';end if;
   amount:=(p_payload->>'surcharge')::bigint;
   if amount>100000000 then raise exception 'MENU_SIZE_PRICE_LIMIT';end if;
   active_flag:=(p_payload->>'active')::boolean;
   if code is null then
     if (select count(*) from coffee_pos_native_v1.size_definitions)>=100 then raise exception 'MENU_SIZE_LIMIT';end if;
     insert into coffee_pos_native_v1.size_definitions values(nm,amount,active_flag);code:=nm;
   else
     if nm<>code then raise exception 'MENU_SIZE_ID_IMMUTABLE';end if;
     update coffee_pos_native_v1.size_definitions d set surcharge=amount,active=active_flag where d.id=code;
     if not found then raise exception 'MENU_SIZE_NOT_FOUND';end if;
   end if;
   if exists(select 1 from coffee_pos_native_v1.size_effective e where e.size_id=code and e.price>100000000) then raise exception 'MENU_SIZE_PRICE_LIMIT';end if;
   update coffee_pos_native_v1.menu m set unit_price=e.price,available=e.available
    from coffee_pos_native_v1.size_effective e where m.branch=any(bs) and m.sku=e.sku and m.size=e.size_id and e.size_id=code
    and (m.unit_price,m.available) is distinct from (e.price,e.available);
   reply:=jsonb_build_object('saved',true,'id',code);
 else
   item:=p_payload->>'sku';
   if item is null or item='PILOT-TRA-SUA' or not coalesce(jsonb_typeof(p_payload->'base_price')='number' and (p_payload->>'base_price')~'^[0-9]{1,9}$',false)
      or jsonb_typeof(p_payload->'links') is distinct from 'array' then raise exception 'MENU_SIZE_BAD_FIELDS';end if;
   if jsonb_array_length(p_payload->'links') not between 1 and 30 then raise exception 'MENU_SIZE_LINK_LIMIT';end if;
   select m.label,m.group_name into nm,group_title from coffee_pos_native_v1.menu m where m.branch=bs[1] and m.sku=item order by m.size limit 1;
   known:=found;
   if not known then
     nm:=btrim(p_payload->>'name');
     select c.name into group_title from coffee_pos_native_v1.component_categories c where c.id=(p_payload->>'category_id')::uuid and c.active;
     if not found or not coalesce(item~'^[A-Za-z0-9_-]{1,48}$' and char_length(nm) between 1 and 100 and nm !~ '[[:cntrl:]]',false)
 then raise exception 'MENU_PRODUCT_BAD_NAME';end if;
   end if;
   if (p_payload->>'base_price')::bigint>100000000 then raise exception 'MENU_SIZE_PRICE_LIMIT';end if;
   insert into coffee_pos_native_v1.size_products values(item,(p_payload->>'base_price')::bigint)
    on conflict(sku) do update set base_price=excluded.base_price;
   for j in select value from jsonb_array_elements(p_payload->'links') loop
     code:=j->>'size_id';
     if code is null or code=any(linked_ids) or jsonb_typeof(j->'available') is distinct from 'boolean'
       or (j->>'override_price' is not null and not coalesce(jsonb_typeof(j->'override_price')='number' and (j->>'override_price')~'^[0-9]{1,9}$',false))
       or not exists(select 1 from coffee_pos_native_v1.size_definitions d where d.id=code)
     then raise exception 'MENU_SIZE_BAD_LINK';end if;
     if (j->>'override_price')::bigint>100000000 then raise exception 'MENU_SIZE_PRICE_LIMIT';end if;
     linked_ids:=array_append(linked_ids,code);
     insert into coffee_pos_native_v1.size_links values(item,code,(j->>'available')::boolean,(j->>'override_price')::bigint)
      on conflict(sku,size_id) do update set available=excluded.available,override_price=excluded.override_price;
   end loop;
   delete from coffee_pos_native_v1.size_links l where l.sku=item and not(l.size_id=any(linked_ids));
   if exists(select 1 from coffee_pos_native_v1.size_effective e where e.sku=item and e.price>100000000) then raise exception 'MENU_SIZE_PRICE_LIMIT';end if;
   if exists(select 1 from unnest(bs) b(branch) where
        (select count(*) from coffee_pos_native_v1.menu m where m.branch=b.branch)+
        (select count(*) from unnest(linked_ids) v(size_id) where not exists(select 1 from coffee_pos_native_v1.menu m where m.branch=b.branch and m.sku=item and m.size=v.size_id))>500)
   then raise exception 'MENU_PRODUCT_SIZE_LIMIT';end if;
   update coffee_pos_native_v1.menu m set available=false where m.branch=any(bs) and m.sku=item and not(m.size=any(linked_ids)) and m.available;
   insert into coffee_pos_native_v1.menu(branch,sku,size,label,unit_price,available,group_name)
   select b.branch,item,e.size_id,nm,e.price,e.available,group_title from coffee_pos_native_v1.size_effective e cross join unnest(bs) b(branch) where e.sku=item
   on conflict(branch,sku,size) do update set unit_price=excluded.unit_price,available=excluded.available;
   reply:=jsonb_build_object('saved',true,'sku',item);
 end if;
 insert into coffee_pos_native_v1.component_requests values(actor_id,req,'SIZE_'||op,p_payload,reply);
 return reply;
end $$;
revoke all on function coffee_pos_native_v1.menu_sizes(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function coffee_pos_native_v1.menu_sizes(uuid,text,jsonb) to authenticated;
create function public.coffee_pos_menu_sizes_v1(p_branch uuid,p_op text,p_payload jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path='' as $$
 select coffee_pos_native_v1.menu_sizes(p_branch,p_op,p_payload)
$$;
revoke all on function public.coffee_pos_menu_sizes_v1(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.coffee_pos_menu_sizes_v1(uuid,text,jsonb) to authenticated;
commit;
