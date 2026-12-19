const {readFileSync} = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {test} = require('node:test');
const code = readFileSync(process.env.PLANNER_SOURCE || '05_MANAGER/SchedulingV2/store-planner-v1.js','utf8');
const week = '2026-10-26';
const need = (start_time,end_time,target_headcount=1) => ({store_id:'one',day_of_week:1,start_time,end_time,target_headcount});
const person = (id,type) => ({id,type});
const avail = (user_id,start_time,end_time,availability_type='AVAILABLE') =>
 ({user_id,work_date:week,availability_id:'a-'+user_id,start_time,end_time,availability_type});
function planner({needs,people,slots,originals=[],other=[]}) {
 const result = {
  list_schedule_generations: originals.length ? [{id:'gen',status:'DRAFT'}] : [],
  list_workforce_recurring_staffing_requirements_v1: needs,
  list_workforce_effective_weekly_staffing_v1: needs.map(n=>({...n,work_date:week})),
  list_employee_hour_limits_533: [],
  list_employee_workforce_profiles_v1: people.map(p=>({employee_id:p.id,profile_status:'ACTIVE',employee_role:'STAFF',priority_store_ids:['one','two','three','four']})),
  get_manager_weekly_availability: slots,
  get_cross_store_weekly_plan_v1: other,
  list_employee_employment_types_v1: people.filter(p=>p.type).map(p=>({employee_id:p.id,employment_type:p.type})),
  list_workforce_registration_order_v1: slots.map((a,i)=>({availability_id:a.availability_id,registered_at:new Date(Date.UTC(2026,9,25,6,i)).toISOString()})),
  get_schedule_generation_assignments: originals,
 };
 const calls=[];
 const window={MAGASIN_SCHEDULING_V2_CONTEXT:{
  actor:async()=>({id:'mgr'}),stores:async()=>['one','two','three','four'].map(id=>({id})),
  client:()=>({rpc:async (name,args)=>{
   calls.push([name,args]);assert.ok(Object.hasOwn(result,name),'Non-fixture or mutating RPC: '+name);
   return {data:result[name]};
  }})
 }};
 vm.runInNewContext(code,{window});
 return {calls,result,preview:()=>window.MAGASIN_SCHEDULING_V2_STORE_PLANNER.preview({storeId:'one',weekStart:week})};
}
const expect = (name, exercise) => test(name,{todo:process.env.REQUIRE_P0 !== '1' && 'P0 #533: remove when shared planner satisfies this contract'},exercise);
expect('FT gets a contiguous eight-hour shift through adjacent demand rows', async()=>{
 const p=planner({needs:[need('06:00','10:00'),need('10:00','14:00')],
  people:[person('ft','FULL_TIME'),person('pt','PART_TIME')],slots:[avail('ft','06:00','14:00'),avail('pt','06:00','10:00')]});
 const x=await p.preview();
 assert.equal(JSON.stringify(x.proposals.map(r=>[r.user_id,r.start_time,r.end_time])),JSON.stringify([['ft','06:00','14:00']]));
});
expect('worker without a declared FT/PT type is not assigned',async()=>{
 const x=await planner({needs:[need('06:00','10:00')],people:[person('unknown')],slots:[avail('unknown','06:00','10:00')]}).preview();
 assert.equal(x.proposals.length,0);assert.equal(x.shortages.length,1);
});
expect('preferred availability takes precedence over earlier timestamp',async()=>{
 const x=await planner({needs:[need('06:00','10:00')],people:[person('early','PART_TIME'),person('preferred','PART_TIME')],
  slots:[avail('early','06:00','10:00'),avail('preferred','06:00','10:00','PREFERRED')]}).preview();
 assert.equal(x.proposals[0]?.user_id,'preferred');
});
test('fresh registration removes stale auto, keeps manual and never writes in preview',async()=>{
 const base={user_id:'ft',store_id:'one',work_date:week,start_time:'06:00',end_time:'10:00'};
 const p=planner({needs:[need('17:00','22:00')],people:[person('ft','FULL_TIME')],
  slots:[avail('ft','06:00','10:00')],
  originals:[{...base,id:'auto',note:'V2_STORE_SCOPED_PROPOSAL'},{...base,id:'manual',user_id:'someone-else',note:'MANAGER_DIRECT_FROM_AVAILABILITY'}]});
 assert.ok((await p.preview()).obsoleteAutoIds.every(id=>id==='auto'));
 p.result.get_manager_weekly_availability=[avail('ft','17:00','22:00')];
 const x=await p.preview();
 assert.equal(JSON.stringify(x.obsoleteAutoIds),'["auto"]');
 assert.equal(x.proposals[0]?.start_time,'17:00');assert.equal(x.proposals[0]?.end_time,'22:00');
 assert.equal(p.calls.filter(([name])=>name==='get_manager_weekly_availability').length,2);
});
test('other branch overlap cannot be selected',async()=>{
 const x=await planner({needs:[need('06:00','10:00')],people:[person('ft','FULL_TIME')],slots:[avail('ft','06:00','14:00')],
  other:[{user_id:'ft',store_id:'two',work_date:week,start_time:'08:00',end_time:'12:00'}]}).preview();
 assert.equal(x.proposals.length,0);assert.equal(x.shortages.length,1);
});
