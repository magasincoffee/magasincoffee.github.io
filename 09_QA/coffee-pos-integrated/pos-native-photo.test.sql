\set ON_ERROR_STOP on
\ir pos-native-photo.sql
begin;
insert into public.coffee_pos_grants_v1 values
 ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001',true,false,false,false,true),
 ('10000000-0000-0000-0000-000000000004','20000000-0000-0000-0000-000000000001',false,false,false,true,true);
insert into coffee_pos_native_v1.menu (branch,sku,size,label,unit_price,available) values
 ('20000000-0000-0000-0000-000000000001','tea','L','Trà',45000,true);
set local role authenticated;
do $$
declare b uuid:='20000000-0000-0000-0000-000000000001';
 b2 uuid:='20000000-0000-0000-0000-000000000002';
begin
 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000004',true);
 begin
  perform public.coffee_pos_photo_v1(b,'SAVE','tea','not-image');
  raise exception 'TEST_FAILED';
 exception when others then if sqlerrm<>'PHOTO_JPEG_INVALID' then raise;end if;end;
 -- Tiny header-shaped fixture verifies storage transport, not browser image decoding.
 perform public.coffee_pos_photo_v1(b,'SAVE','tea','/9j/AA==');
 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
 if public.coffee_pos_photo_v1(b,'READ','tea')->>'jpeg' is distinct from '/9j/AA=='
 then raise exception 'PHOTO_WRONG_BRANCH';end if;
 begin
  perform public.coffee_pos_photo_v1(b2,'READ','tea');
  raise exception 'TEST_FAILED';
 exception when others then if sqlerrm<>'BRANCH_PHOTO_NOT_ALLOWED' then raise;end if;end;
 begin
  perform public.coffee_pos_photo_v1(b,'SAVE','tea','/9j/AA==');
  raise exception 'TEST_FAILED';
 exception when others then if sqlerrm<>'BRANCH_PHOTO_NOT_ALLOWED' then raise;end if;end;
end $$;
reset role;
rollback;
