#!/usr/bin/env bash
set -euo pipefail
test "$PGHOST" = 127.0.0.1
test "$PGDATABASE" = coffee_inventory_qa
psql -X -v ON_ERROR_STOP=1 <<'SQL'
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',false);
select public.coffee_inventory_trial_v1('RECEIVE_CENTRAL','{"request_id":"20000000-0000-0000-0000-000000000001","lines":[{"sku":"COFFEE_G","qty":100}]}');
select public.coffee_inventory_trial_v1('DISPATCH_TRANSFER','{"request_id":"20000000-0000-0000-0000-000000000002","branch":"CN1","lines":[{"sku":"COFFEE_G","qty":100}]}');
select public.coffee_inventory_trial_v1('RECEIVE_TRANSFER','{"request_id":"20000000-0000-0000-0000-000000000003","transfer_id":"20000000-0000-0000-0000-000000000002","lines":[{"sku":"COFFEE_G","good":100,"damaged":0}]}');
select public.coffee_inventory_trial_v1('SET_RECIPE','{"request_id":"20000000-0000-0000-0000-000000000004","kind":"SIZE","code":"coffee","size":"L","lines":[{"sku":"COFFEE_G","qty":30}]}');
SQL
confirm="select coffee_inventory_trial.pos('40000000-0000-0000-0000-000000000001','POS_CONFIRMED','{\"order_id\":\"30000000-0000-0000-0000-000000000001\",\"branch\":\"CN1\",\"items\":[{\"code\":\"coffee\",\"size\":\"L\",\"qty\":1}]}');"
psql -X -v ON_ERROR_STOP=1 -c "begin; ${confirm} select pg_sleep(1); commit;" &
job1=$!
psql -X -v ON_ERROR_STOP=1 -c "${confirm}" &
job2=$!
wait "$job1"
wait "$job2"
psql -X -v ON_ERROR_STOP=1 <<'SQL'
do $$ begin
 if (select qty from coffee_inventory_trial.balance where site='CN1' and sku='COFFEE_G') is distinct from 70::bigint
 or (select count(*) from coffee_inventory_trial.movements where reason='POS_CONFIRMED_ISSUE')<>1
 or (select count(*) from coffee_inventory_trial.pos_orders)<>1 then raise exception 'CONCURRENT_REPLAY_DOUBLE_CONSUMPTION';end if;
end $$;
SQL
