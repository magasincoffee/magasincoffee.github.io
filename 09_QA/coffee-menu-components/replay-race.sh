#!/usr/bin/env bash
set -euo pipefail
test "$PGHOST" = 127.0.0.1
test "$PGDATABASE" = coffee_pos_components_qa
actor="set local role authenticated; select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000005',true);"
action="select public.coffee_pos_menu_components_v1('20000000-0000-0000-0000-000000000001','SAVE_TOPPING','{\"request_id\":\"60000000-0000-0000-0000-000000000001\",\"id\":\"tp1\",\"name\":\"Topping tải lại thử\",\"price\":8888,\"available\":true}');"
psql -X -v ON_ERROR_STOP=1 -c "begin; ${actor} ${action} select pg_sleep(0.75); commit;" &
job1=$!
psql -X -v ON_ERROR_STOP=1 -c "begin; ${actor} ${action} commit;" &
job2=$!
wait "$job1"
wait "$job2"
psql -X -v ON_ERROR_STOP=1 <<'SQL'
do $$ begin
 if (select count(*) from coffee_pos_native_v1.component_requests where request_id='60000000-0000-0000-0000-000000000001')<>1
 or (select count(*) from coffee_pos_native_v1.toppings where topping_id='tp1' and cost=8888 and label='Topping tải lại thử')<>136
 then raise exception 'CONCURRENT_MENU_CHANGE_NOT_ATOMIC';end if;
end $$;
SQL
