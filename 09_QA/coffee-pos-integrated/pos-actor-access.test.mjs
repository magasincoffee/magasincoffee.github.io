import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseCoffeePosAccess, resolveCoffeePosAccess } from './pos-actor-access.mjs';
const actor='10000000-0000-0000-0000-000000000001';
const other='10000000-0000-0000-0000-000000000002';
const a='20000000-0000-0000-0000-000000000001';
const b='20000000-0000-0000-0000-000000000002';
const staff={id:actor,role:'STAFF',status:'ACTIVE'};
const row=(permissions,branch_id=a,actor_id=actor)=>({actor_id,branch_id,branch_name:'Chi nhánh thử',permissions});
const choose=(extra)=>chooseCoffeePosAccess({profile:staff,routeEnabled:true,...extra});

test('single verified branch opens selling, but feature flag off keeps employee home',()=>{
  assert.equal(choose({rows:[row(['SELL'])]}).destination,'/pos/');
  assert.equal(choose({rows:[row(['SELL'])],routeEnabled:false}).destination,'/employee/');
});
test('prep-only gets prep and cannot navigate directly to selling',()=>{
  const rows=[row(['PREPARE'])];
  assert.equal(choose({rows}).destination,'/pos/pha-che/');
  assert.equal(choose({rows,requestedView:'sell'}).reason,'VIEW_NOT_PERMITTED');
});
test('wrong branch, ambiguous target, wrong actor, malformed or duplicate rows deny routing',()=>{
  for(const options of [
    {rows:[row(['SELL'])],selectedBranch:b},
    {rows:[row(['SELL']),row(['SELL'],b)]},
    {rows:[row(['SELL'],a,other)]},
    {rows:[row(['SALES'])]},
    {rows:[row(['SELL']),row(['SELL'])]},
    {rows:[row(['SELL','SELL'])]},
    {rows:[null]}
  ]) assert.equal(choose(options).destination,'/employee/');
  assert.equal(choose({rows:[row(['SELL']),row(['PREPARE'],b)],selectedBranch:b}).destination,'/pos/pha-che/');
});
test('a disabled staff profile cannot enter the store',()=>{
  assert.equal(choose({profile:{...staff,status:'DISABLED'},rows:[row(['SELL'])]}).destination,'/03_PLATFORM/01_AUTH/');
});
test('existing manager landing and explicit requested staff route are preserved',()=>{
  const rows=[row(['SELL','MANAGE_MENU'])];
  assert.equal(choose({rows,profile:{...staff,role:'STORE_MANAGER'}}).destination,'/manager/');
  assert.equal(choose({rows,requestedView:'menu'}).reason,'VIEW_NOT_PERMITTED');
  assert.equal(choose({rows,requestedView:'schedule'}).destination,'/employee/schedule/');
});
test('adapter validates session before and after RPC and performs no reads across users',async()=>{
  let calls=0, users=[actor,other];
  const sb={auth:{getUser:async()=>({data:{user:{id:users.shift()}}})},
    rpc:async(...args)=>{calls++; assert.deepEqual(args,['coffee_pos_my_access_v1']); return {data:[row(['SELL'])]};}};
  const resolve=()=>resolveCoffeePosAccess({profile:staff,sb,routeEnabled:true});
  assert.equal((await resolve()).destination,'/employee/');
  users=[other,actor]; assert.equal((await resolve()).destination,'/employee/'); assert.equal(calls,1);
  users=[actor,actor]; assert.equal((await resolve()).destination,'/pos/'); assert.equal(calls,2);
});
test('failed RPC supports existing route without granting sale',async()=>{
  const sb={auth:{getUser:async()=>({data:{user:{id:actor}}})},rpc:async()=>({error:new Error('not deployed')})};
  assert.equal((await resolveCoffeePosAccess({profile:staff,sb,routeEnabled:true})).destination,'/employee/');
});
