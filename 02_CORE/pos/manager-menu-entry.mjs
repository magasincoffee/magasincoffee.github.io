import {resolveCoffeePosAccess} from './pos-actor-access.mjs';
(async()=>{
 const link=document.getElementById('manager-coffee-menu'),core=window.MAGASIN_CORE;
 if(!link||!core?.supabase)return;
 try{
  const profile=await core.supabase.requireActive();
  if(profile.role!=='STORE_MANAGER')return;
  const access=await resolveCoffeePosAccess({sb:core.supabase.get(),profile,requestedView:'menu'});
  link.hidden=!access.branches.some(b=>b.permissions.includes('MANAGE_MENU'));
 }catch{}
})();
