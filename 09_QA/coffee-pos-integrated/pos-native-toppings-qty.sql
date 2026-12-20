-- Backward compatible: topping IDs are still strings, repeated per portion per drink.
-- CREATE OR REPLACE preserves grants and existing records; previous requests can be retried.
create or replace function coffee_pos_native_v1.checkout(
 p_branch uuid,p_request uuid,p_lines jsonb,
 p_expected bigint,p_received bigint)
returns jsonb language plpgsql security definer set search_path='' as $checkout$
declare
 p_actor uuid := auth.uid();
 p_method constant text := 'CASH';
 shift_row coffee_pos_native_v1.register_shift%rowtype;
 catalog coffee_pos_native_v1.menu%rowtype;
 existing coffee_pos_native_v1.orders%rowtype;
 record_data jsonb; receipt_result jsonb; line jsonb;
 result_lines jsonb:='[]'; prep_lines jsonb:='[]'; resolved_toppings jsonb;
 amount bigint:=0; unit bigint; topping_sum bigint; topping_count bigint;
 qty int; order_ident uuid:=pg_catalog.gen_random_uuid(); note text; opts jsonb;
begin
 if p_actor is null or p_branch is null or p_request is null then raise exception 'MISSING_ID';end if;
 perform 1 from public.coffee_pos_grants_v1 g
 join public.profiles p on p.id=g.actor_id
 join public.stores s on s.id=g.branch_id
 where g.actor_id=p_actor and g.branch_id=p_branch and g.enabled and g.can_sell
   and p.status='ACTIVE' and p.role in ('STAFF','EMPLOYEE','STORE_MANAGER','OWNER') and s.status='ACTIVE'
 for share of g,p,s;
 if not found then raise exception 'BRANCH_SELL_NOT_ALLOWED';end if;
 if p_expected is null or p_expected<=0 or p_received is null or p_received<0
    or p_received>10000000000000
   then raise exception 'INVALID_PAYMENT';end if;
 if jsonb_typeof(p_lines) is distinct from 'array' then raise exception 'INVALID_CART';end if;
 if jsonb_array_length(p_lines) not between 1 and 50 or pg_catalog.pg_column_size(p_lines)>65536
   then raise exception 'INVALID_CART_SIZE';end if;

 -- Serialize retries of this actor/request, including a retry after the shift closed.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
   'coffee-native-pilot:'||p_branch::text||':'||p_actor::text||':'||p_request::text,0));
 record_data:=jsonb_build_object('lines',p_lines,'total',p_expected,'method',p_method,'received',p_received);
 select * into existing from coffee_pos_native_v1.orders
 where branch=p_branch and actor=p_actor and request_id=p_request;
 if found then
   if existing.request is distinct from record_data then raise exception 'REQUEST_CONFLICT';end if;
   return existing.receipt;
 end if;

 select * into shift_row from coffee_pos_native_v1.register_shift
 where branch=p_branch and closed_at is null for share;
 if not found then raise exception 'SHIFT_NOT_OPEN';end if;
 for line in select value from pg_catalog.jsonb_array_elements(p_lines) loop
  if jsonb_typeof(line) is distinct from 'object' or (line->>'qty') is null
     or (line->>'qty') !~ '^[1-9][0-9]?$' then raise exception 'INVALID_QUANTITY';end if;
  if jsonb_typeof(line->'sku') is distinct from 'string'
     or jsonb_typeof(line->'size') is distinct from 'string'
     or char_length(line->>'sku') not between 1 and 80
     or char_length(line->>'size') not between 1 and 24
     or (line ? 'note' and jsonb_typeof(line->'note') is distinct from 'string')
   then raise exception 'INVALID_ITEM';end if;
  qty:=(line->>'qty')::int;
  select * into catalog from coffee_pos_native_v1.menu
  where branch=p_branch and sku=line->>'sku' and size=line->>'size' and available for share;
  if not found then raise exception 'ITEM_NOT_AVAILABLE';end if;
  opts:=coalesce(line->'toppings','[]');
  if jsonb_typeof(opts)<>'array' then raise exception 'INVALID_TOPPINGS';end if;
  if jsonb_array_length(opts)>12 or exists (
     select 1 from jsonb_array_elements(opts) as a(v)
     where jsonb_typeof(v) is distinct from 'string' or char_length(v #>> '{}') not between 1 and 80
   ) then raise exception 'INVALID_TOPPINGS';end if;
  with requested as (
    select opt.id,count(*) as portions
    from pg_catalog.jsonb_array_elements_text(opts) as opt(id)
    group by opt.id
  )
  select coalesce(sum(r.portions),0),coalesce(sum(t.cost*r.portions),0),
   coalesce(jsonb_agg(jsonb_build_object('id',t.topping_id,'name',t.label,'price',t.cost,'quantity',r.portions)
     order by t.topping_id),'[]')
  into topping_count,topping_sum,resolved_toppings
  from requested r join coffee_pos_native_v1.toppings t
    on t.branch=p_branch and t.sku=catalog.sku and t.topping_id=r.id;
  if topping_count<>jsonb_array_length(opts) then raise exception 'INVALID_TOPPINGS';end if;
  unit:=catalog.unit_price+topping_sum;
  amount:=amount+unit*qty;
  note:=left(coalesce(line->>'note',''),120);
  result_lines:=result_lines||jsonb_build_array(jsonb_build_object('sku',catalog.sku,'name',catalog.label,
    'size',catalog.size,'qty',qty,'unit',unit,'amount',unit*qty,'toppings',resolved_toppings,'note',note));
  prep_lines:=prep_lines||jsonb_build_array(jsonb_build_object('name',catalog.label,'size',catalog.size,
    'qty',qty,'toppings',(select coalesce(jsonb_agg((e->>'name')||case when (e->>'quantity')::int>1 then ' ×'||(e->>'quantity') else '' end),'[]') from jsonb_array_elements(resolved_toppings) as j(e)), 'note',note));
 end loop;
 if p_expected<>amount then raise exception 'PRICE_CHANGED_REVIEW';end if;
 if p_received<amount
    then raise exception 'PAYMENT_AMOUNT_MISMATCH';end if;
 receipt_result:=jsonb_build_object('id',order_ident,'branch',p_branch,'created_at',statement_timestamp(),
  'items',result_lines,'total',amount,'method',p_method,'received',p_received,'change',p_received-amount);
 insert into coffee_pos_native_v1.orders(id,branch,actor,request_id,request,shift_id,receipt)
 values(order_ident,p_branch,p_actor,p_request,record_data,shift_row.id,receipt_result);
 insert into coffee_pos_native_v1.prep_queue(order_id,branch,items) values(order_ident,p_branch,prep_lines);
 return receipt_result;
end
$checkout$;
