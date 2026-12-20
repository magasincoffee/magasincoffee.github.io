import {resolveCoffeePosAccess} from './pos-actor-access.mjs';
(async()=>{
 const links=document.querySelectorAll('[data-manager-coffee-menu]');
 if(!links.length)return;
 try{
  let core=window.MAGASIN_CORE;
  if(!core?.supabase){try{core=window.top.MAGASIN_CORE;}catch{}}
  if(!core?.supabase)return;
  const profile=await core.supabase.requireActive();
  if(profile.role!=='STORE_MANAGER')return;
  const access=await resolveCoffeePosAccess({sb:core.supabase.get(),profile,requestedView:'menu'});
  const allowed=access.branches.some(b=>b.permissions.includes('MANAGE_MENU'));
  for(const link of links)link.hidden=!allowed;
 }catch{}
})();
