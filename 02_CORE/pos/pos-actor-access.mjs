// Native session-bound POS access reader. Navigation only: server write endpoints must
// independently enforce the actor, branch, and capability. No direct Sapo interaction.
import { selectLanding } from './employee-pos-entry.mjs';

const UUID=/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const capSet=new Set(['SELL','PREPARE','CLOSE_SHIFT','MANAGE_MENU']);
const validUuid=(value)=>typeof value==='string'&&UUID.test(value);
const roleOf=(profile)=>String(profile?.role||'').toUpperCase();
export function chooseCoffeePosAccess({ profile, rows, selectedBranch, requestedView, routeEnabled=false } = {}) {
  const fallback=selectLanding({profile,requestedView});
  const fail=()=>({...fallback,branches:[],branchId:null});
  if (!validUuid(profile?.id) || profile.status!=='ACTIVE' || !Array.isArray(rows) || rows.length>100) return fail();
  const staff=['STAFF','EMPLOYEE'].includes(roleOf(profile));
  const allowedRole=staff||['STORE_MANAGER','OWNER'].includes(roleOf(profile));
  if (!allowedRole) return fail();
  const branches=[];
  const seen=new Set();
  for (const row of rows) {
    if (row?.actor_id!==profile.id || !validUuid(row.branch_id) || seen.has(row.branch_id) ||
        typeof row.branch_name!=='string' || !Array.isArray(row.permissions) ||
        row.permissions.some(cap=>!capSet.has(cap)) || new Set(row.permissions).size!==row.permissions.length) return fail();
    seen.add(row.branch_id);
    const permissions=row.permissions.filter(cap=>!staff||['SELL','PREPARE'].includes(cap));
    if (permissions.length) branches.push({branchId:row.branch_id,name:row.branch_name,permissions});
  }
  let chosen;
  if (selectedBranch!==null && selectedBranch!==undefined && selectedBranch!=='') {
    chosen=branches.find(b=>b.branchId===selectedBranch);
  } else {
    // A single granted branch is unambiguous; for multiple stores keep existing landing
    // until the existing WebApp branch selector (or a reviewed POS picker) makes a choice.
    chosen=branches.length===1 ? branches[0] : undefined;
  }
  if (!chosen || !routeEnabled) return {...fallback,branches,branchId:chosen?.branchId??null};
  return {...selectLanding({
    profile, branchId:chosen.branchId, requestedView,
    serverCapabilities:{actorId:profile.id,branchId:chosen.branchId,permissions:chosen.permissions}
  }),branches,branchId:chosen.branchId};
}

export async function resolveCoffeePosAccess({sb, profile, selectedBranch, requestedView, routeEnabled=false}={}) {
  const options={profile,selectedBranch,requestedView,routeEnabled};
  try {
    const readActor=async()=> {
      const response=await sb.auth.getUser();
      return response.error ? null : response.data?.user?.id;
    };
    if (!validUuid(profile?.id) || profile.status!=='ACTIVE' || await readActor()!==profile.id)
      return chooseCoffeePosAccess(options);
    const response=await sb.rpc('coffee_pos_my_access_v1');
    if (response.error || await readActor()!==profile.id) return chooseCoffeePosAccess(options);
    return chooseCoffeePosAccess({...options,rows:response.data});
  } catch {
    return chooseCoffeePosAccess(options);
  }
}
