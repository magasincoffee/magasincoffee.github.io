import test from 'node:test';
import assert from 'node:assert/strict';
import { coffeeStaffDestination as route } from '../../02_CORE/pos/coffee-staff-landing.mjs';
const staff={id:'10000000-0000-0000-0000-000000000001',role:'STAFF',status:'ACTIVE'};
const reader=(p)=>async()=>({resolveCoffeePosAccess:async()=>({branches:p.map(permissions=>({permissions}))})});
test('staff opens POS if a branch has verified SELL but not simply PREPARE',async()=>{
  assert.equal(await route({profile:staff,loadAccess:reader([['PREPARE'],['SELL']])}),'/pos/');
  assert.equal(await route({profile:staff,loadAccess:reader([['PREPARE']])}),'/employee/');
});
test('inactive, missing access endpoint, timed out, and no verified permissions preserve existing staff destination',async()=>{
  const fail=async()=>{throw Error('not deployed');};
  assert.equal(await route({profile:{...staff,status:'PENDING'},loadAccess:reader([['SELL']])}),'/employee/');
  assert.equal(await route({profile:staff,loadAccess:fail}),'/employee/');
  assert.equal(await route({profile:staff,loadAccess:reader([])}),'/employee/');
  assert.equal(await route({profile:staff,timeoutMs:2,loadAccess:()=>new Promise(()=>{})}),'/employee/');
});
