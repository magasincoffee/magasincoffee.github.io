\set ON_ERROR_STOP on
\ir pos-native-shift.sql
begin;
insert into public.coffee_pos_grants_v1 values
 ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001',true,false,true,false,true),
 ('10000000-0000-0000-0000-000000000004','20000000-0000-0000-0000-000000000001',false,false,true,false,true);
insert into coffee_pos_native_v1.menu values
 ('20000000-0000-0000-0000-000000000001','tea','L','Trà sữa mẫu',45000,true);

set local role authenticated;
do $$
declare
 b uuid:='20000000-0000-0000-0000-000000000001';
 b2 uuid:='20000000-0000-0000-0000-000000000002';
 req uuid:='30000000-0000-0000-0000-000000000001';
 req2 uuid:='30000000-0000-0000-0000-000000000002';
 l jsonb:='[{"sku":"tea","size":"L","qty":1}]';
 r jsonb; shift uuid;
begin
 if has_function_privilege('anon','public.coffee_pos_shift_v1(uuid,text,uuid,uuid,bigint,text)','EXECUTE')
  or has_table_privilege('authenticated','coffee_pos_native_v1.register_shift','SELECT')
  or has_table_privilege('authenticated','coffee_pos_native_v1.register_shift','UPDATE')
 then raise exception 'SHIFT_DATA_EXPOSURE';end if;
 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
 begin
   perform public.coffee_pos_shift_v1(b,'OPEN',p_request=>req,p_amount=>200000);
   raise exception 'TEST_FAILED';
 exception when others then if sqlerrm<>'BRANCH_SHIFT_NOT_ALLOWED' then raise;end if;end;
 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000004',true);
 begin
   perform public.coffee_pos_shift_v1(b2,'STATUS');
   raise exception 'TEST_FAILED';
 exception when others then if sqlerrm<>'BRANCH_SHIFT_NOT_ALLOWED' then raise;end if;end;
 if public.coffee_pos_shift_v1(b,'STATUS')->>'open' is distinct from 'false'
  then raise exception 'SHIFT_SHOULD_START_CLOSED';end if;
 r:=public.coffee_pos_shift_v1(b,'OPEN',p_request=>req,p_amount=>200000);
 shift:=(r->>'id')::uuid;
 if shift is null or (public.coffee_pos_shift_v1(b,'OPEN',p_request=>req,p_amount=>200000)->>'id')::uuid is distinct from shift
  then raise exception 'SHIFT_OPEN_RETRY';end if;
 begin
   perform public.coffee_pos_shift_v1(b,'OPEN',p_request=>req2,p_amount=>200000);
   raise exception 'TEST_FAILED';
 exception when others then if sqlerrm<>'SHIFT_ALREADY_OPEN' then raise;end if;end;
 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
 perform public.coffee_pos_checkout_cash_v1(b,req,l,45000,60000);
 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000004',true);
 if (public.coffee_pos_shift_v1(b,'STATUS')->>'expected_cash')::bigint is distinct from 245000
   then raise exception 'SHIFT_EXPECTED_CASH_WRONG';end if;
 begin
   perform public.coffee_pos_shift_v1(b,'CLOSE',p_shift=>shift,p_amount=>244000);
   raise exception 'TEST_FAILED';
 exception when others then if sqlerrm<>'SHIFT_NOTE_REQUIRED' then raise;end if;end;
 r:=public.coffee_pos_shift_v1(b,'CLOSE',p_shift=>shift,p_amount=>244000,p_note=>'Thử lệch');
 if (r->>'difference')::bigint is distinct from -1000
   or (public.coffee_pos_shift_v1(b,'CLOSE',p_shift=>shift,p_amount=>244000,p_note=>'Thử lệch')->>'closed_at') is distinct from r->>'closed_at'
 then raise exception 'SHIFT_CLOSE_RETRY_WRONG';end if;
 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
 begin
   perform public.coffee_pos_checkout_cash_v1(b,req2,l,45000,60000);
   raise exception 'TEST_FAILED';
 exception when others then if sqlerrm<>'SHIFT_NOT_OPEN' then raise;end if;end;
end $$;
reset role;
rollback;
