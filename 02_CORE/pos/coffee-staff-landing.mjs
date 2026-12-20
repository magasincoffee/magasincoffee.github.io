// App entry only; actual POS authorization is repeated on POS RPCs.
export async function coffeeStaffDestination({sb,profile,loadAccess,timeoutMs=2000}={}){
  if (!['STAFF','EMPLOYEE'].includes(String(profile?.role||'').toUpperCase()) ||
      String(profile?.status||'').toUpperCase()!=='ACTIVE' || !profile?.id ||
      typeof loadAccess!=='function') return '/employee/';
  const fallback='/employee/';
  let timer;
  try {
    const decision=await Promise.race([
      (async()=>{
        const module=await loadAccess();
        const access=await module.resolveCoffeePosAccess({
          sb,profile:{...profile,status:'ACTIVE'},requestedView:'sell'
        });
        // POS opens a branch picker instead of guessing if more than one can sell.
        if (access.branches?.some(x=>x.permissions.includes('SELL'))) return '/pos/';
        if (access.branches?.some(x=>x.permissions.includes('PREPARE'))) return '/pos/pha-che/';
        return fallback;
      })(),
      new Promise(resolve=>{timer=setTimeout(()=>resolve(fallback),timeoutMs);})
    ]);
    return decision;
  } catch {return fallback;}
  finally{clearTimeout(timer);}
}
