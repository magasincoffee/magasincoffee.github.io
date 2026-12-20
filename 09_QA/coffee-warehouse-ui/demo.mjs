// Synthetic inputs only; nothing persists after reloading this page.
export const ingredients=[{code:'MILK',name:'Sữa (mẫu)',unit:'ml'},{code:'PEARL',name:'Trân châu (mẫu)',unit:'g'}];
const sites=[{code:'CENTRAL',name:'Kho tổng'},...Array.from({length:4},(_,i)=>({code:'CN'+(i+1),name:'Chi nhánh '+(i+1)}))];
export const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format();
export function demo(){
 const state={sites,items:ingredients,balances:sites.flatMap(s=>ingredients.map(i=>({site:s.code,sku:i.code,qty:s.code==='CENTRAL'?0:0}))),transfers:[],counts:[],recipes:[
 {kind:'SIZE',code:'NUOC-MAU',size:'M',lines:[{sku:'MILK',qty:150}]},{kind:'SIZE',code:'NUOC-MAU',size:'L',lines:[{sku:'MILK',qty:200}]},{kind:'TOPPING',code:'TRAN-CHAU',size:'',lines:[{sku:'PEARL',qty:30}]}],events:[],sales:[]};
 const seen=new Map();let viewer='OWNER';
 const scope=()=>viewer==='OWNER'?sites:sites.filter(s=>s.code===viewer);
 const fail=msg=>{throw Error(msg)};
 const checkScope=site=>{if(!scope().some(x=>x.code===site))fail('Không có quyền tại kho này.');};
 const owner=()=>{if(viewer!=='OWNER')fail('Chỉ Chủ cửa hàng xử lý ở kho tổng.');};
 const get=(site,sku)=>state.balances.find(b=>b.site===site&&b.sku===sku)||fail('Không tìm thấy nguyên liệu.');
 const int=(v,zero=false)=>{if(!Number.isSafeInteger(v)||v<(zero?0:1)||v>10000000)fail('Số lượng phải là số nguyên hợp lệ.');return v;};
 const lines=(arr,zero=false)=>{
  if(!Array.isArray(arr)||!arr.length||arr.length>ingredients.length)fail('Chọn ít nhất một nguyên liệu.');
  if(new Set(arr.map(l=>l.sku)).size!==arr.length)fail('Nguyên liệu bị lặp.');
  return arr.map(({sku,qty})=>{if(!ingredients.some(i=>i.code===sku))fail('Nguyên liệu không hợp lệ.');return {sku,qty:int(qty,zero)};});
 };
 const move=(site,rows,sign)=>{const result=rows.map(l=>({row:get(site,l.sku),delta:l.qty*sign}));if(result.some(x=>x.row.qty+x.delta<0))fail('Không đủ tồn kho. Chưa thay đổi số liệu.');result.forEach(x=>x.row.qty+=x.delta);};
 const record=(type,site,rows,reference='')=>state.events.unshift({type,site,rows,reference});
 const active=caseId=>state.sales.find(s=>s.reference===caseId)||fail('Không tìm thấy đơn mẫu.');
 async function act(op,p={}){
  if(op==='READ'){
   const codes=scope().map(x=>x.code);
   return structuredClone({...state,role:viewer==='OWNER'?'OWNER':'STORE_MANAGER',today:today(),sites:scope(),balances:state.balances.filter(x=>codes.includes(x.site)),counts:state.counts.filter(x=>codes.includes(x.site)),events:state.events.filter(x=>codes.includes(x.site)),transfers:state.transfers.filter(x=>viewer==='OWNER'||x.branch===viewer),sales:state.sales.filter(x=>codes.includes(x.site))});
  }
  if(typeof p.request_id!=='string'||p.request_id.length<5)fail('Thiếu mã giao dịch.');
  const key=viewer+':'+p.request_id, fingerprint=JSON.stringify([op,p]);
  if(seen.has(key)){const old=seen.get(key);if(old.fingerprint!==fingerprint)fail('Mã giao dịch đã dùng cho nội dung khác.');return old.answer;}
  let answer={ok:true};
  switch(op){
   case 'RECEIVE_CENTRAL':{owner();const r=lines(p.lines);move('CENTRAL',r,1);record('Nhập kho tổng','CENTRAL',r);break;}
   case 'DISPATCH_TRANSFER':{owner();if(!/^CN[1-4]$/.test(p.branch))fail('Chọn đúng kho chi nhánh.');const r=lines(p.lines);move('CENTRAL',r,-1);const id='PX-'+String(state.transfers.length+1).padStart(3,'0');state.transfers.unshift({id,branch:p.branch,state:'IN_TRANSIT',lines:r});record('Xuất chuyển kho','CENTRAL',r,id);answer.transfer_id=id;break;}
   case 'RECEIVE_TRANSFER':{const t=state.transfers.find(x=>x.id===p.transfer_id)||fail('Không tìm thấy phiếu.');checkScope(t.branch);if(t.state!=='IN_TRANSIT')fail('Phiếu này đã nhận.');if(!Array.isArray(p.lines)||p.lines.length!==t.lines.length)fail('Kiểm nhận đủ các dòng.');
    const r=t.lines.map(old=>{const row=p.lines.find(x=>x.sku===old.sku)||fail('Thiếu dòng kiểm nhận.');const good=int(row.good,true),damaged=int(row.damaged,true);if(good+damaged>old.qty)fail('Nhận tốt và hư không thể vượt số gửi.');return {...old,good,damaged,missing:old.qty-good-damaged};});
    move(t.branch,r.map(l=>({sku:l.sku,qty:l.good})),1);t.lines=r;t.state='RECEIVED';record('Nhận từ kho tổng',t.branch,r.map(l=>({sku:l.sku,qty:l.good})),t.id);break;}
   case 'COUNT':{checkScope(p.site);const r=lines(p.lines,true).map(l=>({sku:l.sku,actual:l.qty,book:get(p.site,l.sku).qty,difference:l.qty-get(p.site,l.sku).qty}));state.counts.unshift({site:p.site,date:today(),lines:r});record('Kiểm tồn (không tự điều chỉnh)',p.site,[]);break;}
   case 'SET_RECIPE':{owner();if(!['SIZE','TOPPING'].includes(p.kind)||!/^[A-Z0-9-]{1,30}$/.test(p.code)||p.kind==='SIZE'&&!/^[A-Z0-9]{1,12}$/.test(p.size))fail('Mã định lượng không hợp lệ.');const row={kind:p.kind,code:p.code,size:p.kind==='TOPPING'?'':p.size,lines:lines(p.lines)};state.recipes=state.recipes.filter(x=>x.kind!==row.kind||x.code!==row.code||x.size!==row.size);state.recipes.push(row);break;}
   case 'DEMO_CONFIRM_SALE':{if(!/^CN[1-4]$/.test(p.site))fail('Chọn chi nhánh bán.');checkScope(p.site);if(!p.reference?.trim()||p.reference.length>30)fail('Nhập mã đơn mẫu.');
    const old=state.sales.find(s=>s.reference===p.reference); if(old){if(old.site!==p.site||old.size!==p.size||old.cups!==p.cups||old.topping!==p.topping)fail('Mã đơn đã gắn với nội dung khác.');return {ok:true,duplicate:true};}
    const cups=int(p.cups),topping=int(p.topping,true); if(cups>100||topping>10)fail('Dùng tối đa 100 ly và 10 phần mỗi ly.');
    const rs=state.recipes.find(r=>r.kind==='SIZE'&&r.code==='NUOC-MAU'&&r.size===p.size)||fail('Chưa có định lượng size này.');
    const rt=topping?state.recipes.find(r=>r.kind==='TOPPING'&&r.code==='TRAN-CHAU')||fail('Chưa có định lượng topping.'):null;
    const amounts=new Map();for(const [source,multiplier] of [[rs,cups],[rt,topping*cups]])for(const l of source?.lines??[])amounts.set(l.sku,(amounts.get(l.sku)||0)+l.qty*multiplier);
    const r=[...amounts].map(([sku,qty])=>({sku,qty:int(qty)}));move(p.site,r,-1);state.sales.unshift({site:p.site,reference:p.reference,size:p.size,cups,topping,lines:r,status:'CONFIRMED'});record('Trừ cho đơn chuyển pha',p.site,r,p.reference);break;}
   case 'DEMO_PREPARE':{const s=active(p.reference);checkScope(s.site);if(s.status!=='CONFIRMED')fail('Đơn không còn chờ pha.');s.status='PREPARED';record('Xác nhận đã pha',s.site,[],s.reference);break;}
   case 'DEMO_CANCEL':{const s=active(p.reference);checkScope(s.site);if(!['CONFIRMED','PREPARED'].includes(s.status))fail('Đơn đã hủy.');if(s.status==='CONFIRMED'){move(s.site,s.lines,1);record('Hủy trước pha · hoàn tồn',s.site,s.lines,s.reference);s.status='RESTORED';}else{record('Hủy sau pha · ghi hao hụt, không trừ thêm',s.site,s.lines,s.reference);s.status='WASTE';}break;}
   default:fail('Thao tác không hỗ trợ.');
  }
  seen.set(key,{fingerprint,answer});return answer;
 }
 return {act,setViewer(v){if(v!=='OWNER'&&!/^CN[1-4]$/.test(v))fail('Vai trò thử không hợp lệ.');viewer=v;}};
}
