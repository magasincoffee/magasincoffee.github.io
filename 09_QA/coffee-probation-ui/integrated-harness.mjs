// Loopback-only integration harness. It cannot sign in to the WebApp or production Supabase.
import { mountProbation } from './probation.mjs';
import { makeSupabaseProbationAdapter } from './rpc-adapter.mjs';

const rolePicker=document.getElementById('demo-role');
const root=document.getElementById('probation-app');
let mounted;
function show(){
 const fixtureRole=rolePicker.value;
 mounted?.dispose();
 const client={async rpc(name,args){
  const response=await fetch('/rpc/'+encodeURIComponent(fixtureRole),{
   method:'POST',credentials:'omit',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({name,args})
  });
  return await response.json();
 }};
 mounted=mountProbation(root,makeSupabaseProbationAdapter(client));
}
rolePicker.addEventListener('change',show);show();
