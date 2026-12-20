// Only served by the loopback CI harness. The default demo never loads this.
import {mountWarehouse} from './ui.mjs';
import {fromRpc} from './rpc-adapter.mjs';
let role='OWNER';
async function post(path,body){
 const r=await fetch('/fixture/'+role+path,{method:'POST',credentials:'omit',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 return await r.json();
}
const db=fromRpc({rpc:(name,args)=>post('/rpc',{name,args})});
const api={
 setViewer(value){role=value;},
 async act(op,payload){
  if(op.startsWith('DEMO_')){
   const response=await post('/pos',{op,payload});if(response.error)throw Error(response.error);return response.data;
  }
  const data=await db.act(op,payload);
  if(op==='READ'){
   const response=await post('/sales',{});if(response.error)throw Error(response.error);data.sales=response.data;
  }
  return data;
 }
};
await mountWarehouse(api,{showTrialActions:true});