import assert from 'node:assert/strict';
import {test} from 'node:test';
import {selectLanding,resolveEmployeeEntry} from './employee-pos-entry.mjs';
const profile={id:"employee-a",status:"ACTIVE",role:"STAFF"};
const branchId="store-a";
const input=(permissions,requestedView)=>({profile,branchId,requestedView,
 serverCapabilities:{actorId:profile.id,branchId,permissions}});
test('cashier landing opens POS; explicit attendance and payroll remain employee routes',()=>{
 assert.equal(selectLanding(input(["SELL"])).destination,"/pos/");
 assert.equal(selectLanding(input(["SELL"],"attendance")).destination,"/employee/attendance/");
 assert.equal(selectLanding(input(["SELL"],"payroll")).destination,"/employee/payroll/");
});
test('barista without cashier grant opens only preparation',()=>{
 assert.equal(selectLanding(input(["PREPARE"])).destination,"/pos/pha-che/");
 assert.equal(selectLanding(input(["PREPARE"],"sell")).destination,"/employee/");
});
test('menu and closing need separate grants; unresolved permission fails closed',()=>{
 assert.deepEqual(selectLanding(input(["SELL"])).allowed,["sell"]);
 for(const x of ["close","menu"])assert.equal(selectLanding(input(["SELL"],x)).reason,"VIEW_NOT_PERMITTED");
 assert.equal(selectLanding(input(["MANAGE_MENU","CLOSE_SHIFT"],"menu")).reason,"VIEW_NOT_PERMITTED");
 const m={...input(["MANAGE_MENU"],"menu"),profile:{...profile,role:"STORE_MANAGER"}};
 assert.equal(selectLanding(m).destination,"/pos/cai-menu/");
 assert.equal(selectLanding({...m,serverCapabilities:null}).destination,"/manager/");
});
test('denies inactive, cross-branch and wrong-actor authority',()=>{
 const p=input(["SELL"]);
 assert.equal(selectLanding({...p,profile:{...profile,status:"INACTIVE"}}).reason,"ACTIVE_ACCOUNT_REQUIRED");
 assert.equal(selectLanding({...p,branchId:"store-b"}).destination,"/employee/");
 assert.equal(selectLanding({...p,serverCapabilities:{...p.serverCapabilities,actorId:"someone-else"}}).destination,"/employee/");
});
test('failed capability read preserves staff; failed login never tries capability',async()=>{
 let called=0;
 const safe=await resolveEmployeeEntry({branchId,requireActive:async()=>profile,readPosCapability:async()=>{called++;throw Error("offline")}});
 assert.equal(safe.destination,"/employee/");
 const login=await resolveEmployeeEntry({branchId,requireActive:async()=>{throw Error("no session")},readPosCapability:async()=>{called++}});
 assert.equal(login.destination,"/03_PLATFORM/01_AUTH/");assert.equal(called,1);
});
