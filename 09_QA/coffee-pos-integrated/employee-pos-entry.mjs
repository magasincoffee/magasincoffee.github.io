/**
 * QA candidate for adapting MAGASIN_CORE.supabase.requireActive() and a future
 * server-granted POS-capability reader. Never load this as a live auth guard:
 * every POS read and write must independently authorize the signed-in actor.
 */
const capabilities = Object.freeze(["SELL","PREPARE","CLOSE_SHIFT","MANAGE_MENU"]);
const staffRoutes=Object.freeze({
  dashboard:"/employee/",schedule:"/employee/schedule/",
  attendance:"/employee/attendance/",payroll:"/employee/payroll/",
  swap:"/employee/#swap",profile:"/employee/#profile"
});
const posRoutes=Object.freeze({
  sell:{cap:"SELL",path:"/pos/"},
  prep:{cap:"PREPARE",path:"/pos/pha-che/"},
  close:{cap:"CLOSE_SHIFT",path:"/pos/chot-ca/"},
  menu:{cap:"MANAGE_MENU",path:"/pos/cai-menu/"}
});
const otherHomes=Object.freeze({OWNER:"/owner/",STORE_MANAGER:"/manager/",ACCOUNTANT:"/nhap-hang/"});
const hasKey=(obj,key)=>Object.hasOwn(obj,key);
export function selectLanding({profile,branchId,serverCapabilities,requestedView}={}) {
 if(!profile||!profile.id||String(profile.status).toUpperCase()!=="ACTIVE")
  return {destination:"/03_PLATFORM/01_AUTH/",allowed:[],reason:"ACTIVE_ACCOUNT_REQUIRED"};
 const role=String(profile.role||"").toUpperCase(), isStaff=role==="STAFF"||role==="EMPLOYEE";
 const home=isStaff?staffRoutes.dashboard:hasKey(otherHomes,role)?otherHomes[role]:"/03_PLATFORM/01_AUTH/role-unavailable.html";
 // The capability result must be fresh, branch-scoped, and for this same user.
 // No fallback to local settings or role names to grant a missing POS permission.
 const bound=typeof branchId==="string"&&!!branchId&&serverCapabilities?.branchId===branchId&&serverCapabilities?.actorId===profile.id&&Array.isArray(serverCapabilities.permissions);
 const granted=new Set(bound&&(isStaff||["OWNER","STORE_MANAGER"].includes(role))?serverCapabilities.permissions.filter(x=>capabilities.includes(x)):[]);
 const allowed=Object.keys(posRoutes).filter(k=>granted.has(posRoutes[k].cap)&&(!isStaff||!["menu","close"].includes(k)));
 if(requestedView){
  if(isStaff&&hasKey(staffRoutes,requestedView))return {destination:staffRoutes[requestedView],allowed,reason:"EXPLICIT_EMPLOYEE_VIEW"};
  if(hasKey(posRoutes,requestedView)&&allowed.includes(requestedView))
   return {destination:posRoutes[requestedView].path,allowed,reason:"EXPLICIT_POS_VIEW"};
  return {destination:home,allowed,reason:"VIEW_NOT_PERMITTED"};
 }
 if(isStaff&&allowed.includes("sell"))return {destination:posRoutes.sell.path,allowed,reason:"SELL_DEFAULT"};
 if(isStaff&&allowed.includes("prep"))return {destination:posRoutes.prep.path,allowed,reason:"PREPARE_DEFAULT"};
 return {destination:home,allowed,reason:"EXISTING_DEFAULT"};
}
export async function resolveEmployeeEntry({requireActive,readPosCapability,branchId,requestedView}){
 let profile;
 try { profile=await requireActive() } catch { return selectLanding({requestedView}) }
 if(!profile?.id||String(profile.status).toUpperCase()!=="ACTIVE")return selectLanding({profile,requestedView});
 let serverCapabilities=null;
 try { if(branchId) serverCapabilities=await readPosCapability(branchId) } catch { /* existing home remains available */ }
 return selectLanding({profile,branchId,serverCapabilities,requestedView});
}
