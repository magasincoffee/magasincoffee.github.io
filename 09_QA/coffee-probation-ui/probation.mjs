const el=(tag,text,cls)=>{
 const n=document.createElement(tag);
 if(text!==undefined)n.textContent=text;
 if(cls)n.className=cls;
 return n;
};
const roles={OWNER:'Chủ cửa hàng',STORE_MANAGER:'Quản lý',STAFF:'Nhân viên',EMPLOYEE:'Nhân viên'};
const lifecycle={ACTIVE:'Đang thử việc',RECOMMENDED:'Chờ chủ cửa hàng duyệt',DECIDED:'Đã có quyết định'};
const taskState={TODO:'Chưa báo hoàn thành',READY:'Chờ xác nhận',ACCEPTED:'Đã xác nhận',REWORK:'Cần làm lại'};
const outcomes={PASS:'Đạt thử việc',EXTEND:'Đề xuất kéo dài',END:'Không tiếp tục'};
const todayVN=(offset=0)=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'}).format(new Date(Date.now()+offset*864e5));
const dayText=value=>/^\d{4}-\d{2}-\d{2}$/.test(value||'')?value.split('-').reverse().join('/'):'Chưa đặt lịch';
const button=(text,primary=false)=>{
 const b=el('button',text,primary?'primary':null);b.type='button';return b;
};
function select(choices){
 const s=el('select');
 for(const [value,label] of choices)s.add(new Option(label,value));
 return s;
}
function field(label,control){
 control.setAttribute('aria-label',label);
 const node=el('label');node.append(el('span',label),control);return node;
}
function badge(label,tone){
 const node=el('span',label,'badge');if(tone)node.dataset.tone=tone;return node;
}
function dashboardOverdue(c){return c.overdue===true||(c.overdue==null&&c.state!=='DECIDED'&&c.review_on<todayVN());}
const hint=(role)=>({
 OWNER:'Xem tiến độ cả chuỗi, xử lý hồ sơ quá hạn và chốt kết quả thử việc.',
 STORE_MANAGER:'Giao lộ trình, phân người kèm và gửi đề xuất khi đến kỳ đánh giá.',
 STAFF:'Xem việc cần làm. Báo hoàn thành khi đã thực hành tại quầy.',
 EMPLOYEE:'Xem việc cần làm. Báo hoàn thành khi đã thực hành tại quầy.'
})[role]||'Không có quyền xem hồ sơ thử việc.';

export function mountProbation(root,rpc) {
 let disposed=false,board=null,busy=false;
 let filterBranch='',focusCase='';
 const expanded=new Set();
 const status=el('p','','status');status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.setAttribute('aria-atomic','true');
 const view=el('div');
 root.replaceChildren(status,view);
 function report(text,error=false){status.textContent=text;status.dataset.error=String(error);}
 function setBusy(value){
  busy=value;
  view.setAttribute('aria-busy',String(value));
  if(value){for(const b of view.querySelectorAll('button:not(:disabled)')){b.dataset.lock='true';b.disabled=true;}}
  else{for(const b of view.querySelectorAll('button[data-lock]')){delete b.dataset.lock;b.disabled=false;}}
 }
 async function read(){
  const r=await rpc('READ',{});
  if(!roles[r?.role]||!Array.isArray(r.branches)||!Array.isArray(r.cases))throw new Error('Không xác minh được phạm vi tài khoản.');
  return r;
 }
 async function fetchAndRender(success){
  const r=await read();if(disposed)return;
  board=r;render();
  report(success||'');
 }
 async function mutate(op,payload,onSuccess){
  if(busy||disposed)return;
  setBusy(true);
  let succeeded=false;
  try{
   const result=await rpc(op,payload);
   succeeded=true;
   if(disposed)return;
   if(result?.case_id){expanded.add(result.case_id);focusCase=result.case_id;}
   await fetchAndRender(onSuccess);
  }catch(error){
   if(!disposed)report(succeeded?'Đã ghi nhận thao tác nhưng chưa tải lại được. Bấm Tải lại trước khi làm tiếp.':error?.message||'Chưa cập nhật được.',true);
  }finally{
   if(!disposed){
    setBusy(false);
    if(succeeded&&focusCase){const target=[...view.querySelectorAll('article')].find(x=>x.dataset.caseId===focusCase);target?.querySelector('summary')?.focus();focusCase='';}
   }
  }
 }
 function panel(card,name,fn){
  const details=el('details');details.append(el('summary',name));fn(details);card.append(details);return details;
 }
 const auditLabels={ASSIGN:'Giao lộ trình',READY:'Báo hoàn thành',REVIEW_TASK:'Phản hồi việc thực hành',RECOMMEND:'Gửi đề xuất',DECIDE:'Chốt kết quả'};
 function resultView(data,label){
  const text=el('p',label+': '+(outcomes[data.outcome]||'Đã ghi nhận')+(data.note?' · '+data.note:''),'result');
  return text;
 }
 function resultForm(c,verb){
  const form=el('form',undefined,'result-form');
  const isOwner=verb==='DECIDE';
  const raw=Object.entries(outcomes).map(([value,label])=>[value,isOwner&&value==='EXTEND'?'Kéo dài thử việc':label]);
  const outcome=select([['','Chọn kết quả'],...raw]);outcome.required=true;
  if(c.tasks.some(t=>t.state!=='ACCEPTED'))outcome.querySelector('option[value="PASS"]').disabled=true;
  const note=el('textarea');note.rows=2;note.required=true;note.maxLength=500;
  const go=button(isOwner?'Chốt kết quả thử việc':'Gửi chủ cửa hàng duyệt',true);go.type='submit';
  form.append(field(isOwner?'Kết quả duyệt':'Kết quả đề xuất',outcome),field('Ghi chú nội bộ',note));
  if(c.tasks.some(t=>t.state!=='ACCEPTED'))form.append(el('p','Chỉ chốt “Đạt” khi đã xác nhận mọi việc.','muted'));
  if(isOwner)form.append(el('p','Quyết định này không tự đổi tài khoản hoặc bảng lương.','muted'));
  form.append(go);
  form.addEventListener('submit',e=>{e.preventDefault();if(!note.value.trim()){report('Nhập ghi chú trước khi lưu.',true);note.focus();return;}mutate(verb,{case_id:c.id,outcome:outcome.value,note:note.value.trim()},isOwner?'Đã ghi nhận quyết định thử việc.':'Đã gửi đề xuất cho chủ cửa hàng.');});
  return form;
 }
 function card(c) {
  const name=board.branches.find(b=>b.id===c.branch_id)?.name||'Chi nhánh';
  const node=el('article',undefined,'case');node.dataset.caseId=c.id;
  const top=el('div',undefined,'card-head');
  const info=el('div');info.append(el('h3',c.hire_name),el('p',name+' · Người kèm: '+c.mentor_name,'card-meta'));
  top.append(info,badge(lifecycle[c.state]||'Chưa rõ trạng thái',dashboardOverdue(c)?'warn':null));
  const count=c.tasks.filter(t=>t.state==='ACCEPTED').length;
  const meter=el('progress');meter.max=Math.max(1,c.tasks.length);meter.value=count;meter.setAttribute('aria-label','Tiến độ xác nhận việc');
  node.append(top,el('p','Ngày đánh giá: '+dayText(c.review_on)+(dashboardOverdue(c)?' · Quá hạn':''),'card-meta'),meter,el('p',count+'/'+c.tasks.length+' việc đã xác nhận','muted'));
  const list=panel(node,'Việc thử và đánh giá',details=>{
   const ul=el('ul',undefined,'tasks');
   for(const t of c.tasks){
    const li=el('li');const info=el('div');info.append(el('strong',t.title),el('p',taskState[t.state]||'Chưa rõ'));
    const actions=el('div');
    if(c.can?.ready&&['TODO','REWORK'].includes(t.state)){
     const send=button('Báo hoàn thành',true);send.setAttribute('aria-label','Báo hoàn thành: '+t.title);
     send.onclick=()=>mutate('READY',{case_id:c.id,task_id:t.id},'Đã gửi người kèm xác nhận.');actions.append(send);
    }
    if(c.can?.review_task&&t.state==='READY'){
     for(const [accepted,label] of [[true,'Xác nhận'],[false,'Yêu cầu làm lại']]){
      const control=button(label,accepted);control.setAttribute('aria-label',label+': '+t.title);
      control.onclick=()=>mutate('REVIEW_TASK',{case_id:c.id,task_id:t.id,accepted},accepted?'Đã xác nhận việc thực hành.':'Đã yêu cầu làm lại.');actions.append(control);
     }
    }
    li.append(info,actions);ul.append(li);
   }
   details.append(ul);
   if(c.recommendation)details.append(resultView(c.recommendation,'Đề xuất'));
   if(c.decision)details.append(resultView(c.decision,'Quyết định'));
   if(c.can?.recommend)details.append(resultForm(c,'RECOMMEND'));
   if(c.can?.decide)details.append(resultForm(c,'DECIDE'));
  });
  if(['OWNER','STORE_MANAGER'].includes(board.role)){
   const audit=panel(node,'Lịch sử cập nhật',d=>{
    const content=el('div',undefined,'muted');
    d.append(content);
    d.addEventListener('toggle',async()=>{
     if(!d.open||d.dataset.loaded)return;
     d.dataset.loaded='pending';content.textContent='Đang tải lịch sử…';
     try{
      const {events}=await rpc('READ_AUDIT',{case_id:c.id});
      if(!Array.isArray(events))throw Error('Không tải được lịch sử.');
      const list=el('ol');
      for(const event of events){
       const moment=new Date(event.happened_at);
       const stamp=Number.isNaN(moment.valueOf())?'':moment.toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',hour12:false});
       const who=event.actor_id===c.hire_id?c.hire_name:event.actor_id===c.mentor_id?c.mentor_name:event.actor_id===board.actor_id?'Tài khoản của anh/chị':'Quản lý hoặc chủ cửa hàng';
       list.append(el('li',[stamp,auditLabels[event.operation]||'Cập nhật hồ sơ',who].filter(Boolean).join(' · ')));
      }
      content.replaceChildren(events.length?list:el('p','Chưa có cập nhật được ghi nhận.'));
      d.dataset.loaded='true';
     }catch{delete d.dataset.loaded;content.textContent='Không tải được lịch sử. Đóng rồi mở lại để thử lại.';}
    });
   });
   audit.classList.add('audit');
  }
  list.open=expanded.has(c.id)||['STAFF','EMPLOYEE'].includes(board.role);
  list.addEventListener('toggle',()=>list.open?expanded.add(c.id):expanded.delete(c.id));
  return node;
 }
 function assignment(){
  const box=el('section',undefined,'panel');
  panel(box,'Giao lộ trình thử việc',details=>{
   const form=el('form');
   const columns=el('div',undefined,'assign-fields');
   const branch=select(board.branches.map(b=>[b.id,b.name]));
   const hire=select([]),mentor=select([]);
   hire.required=mentor.required=true;
   const updatePeople=()=>{
    const options=(board.people||[]).filter(p=>p.branch_id===branch.value);
    hire.replaceChildren(new Option('Chọn nhân viên',''),...options.map(p=>new Option(p.name,p.id)));
    mentor.replaceChildren(new Option('Chọn người kèm',''),...options.map(p=>new Option(p.name,p.id)));
   };
   branch.addEventListener('change',updatePeople);updatePeople();
   const template=select((board.templates||[]).map(t=>[t.id,t.name]));template.required=true;
   const due=el('input');due.type='date';due.min=todayVN();due.max=todayVN(365);due.required=true;
   columns.append(field('Chi nhánh giao việc',branch),field('Nhân viên thử việc',hire),field('Người kèm',mentor),field('Lộ trình',template),field('Ngày đánh giá',due));
   const submit=button('Giao lộ trình',true);submit.type='submit';
   form.append(columns,el('p','Nhân viên và người kèm phải khác nhau.','muted'),submit);
   form.addEventListener('submit',e=>{
    e.preventDefault();
    if(hire.value===mentor.value){report('Chọn người kèm khác với nhân viên thử việc.',true);mentor.focus();return;}
    mutate('ASSIGN',{branch_id:branch.value,hire_id:hire.value,mentor_id:mentor.value,template_id:template.value,review_on:due.value},'Đã giao lộ trình thử việc.');
   });
   details.append(form);
  });
  return box;
 }
 function render(){
  view.replaceChildren();
  const heading=el('div',undefined,'heading');
  const text=el('div');
  const mentoring=['STAFF','EMPLOYEE'].includes(board.role)&&board.cases.some(c=>c.mentor_id===board.actor_id);
  text.append(el('h1','Theo dõi thử việc'),el('p',mentoring?'Người kèm · Xem và xác nhận việc thực hành được giao.':roles[board.role]+' · '+hint(board.role),'muted'));
  const reload=button('Tải lại');reload.onclick=async()=>{
   if(busy)return;
   setBusy(true);
   try{await fetchAndRender('Đã cập nhật trạng thái.');}
   catch(e){if(!disposed)report(e.message,true);}
   finally{if(!disposed){setBusy(false);view.querySelector('.heading button')?.focus();}}
  };
  heading.append(text,reload);view.append(heading);
  const mgmt=['OWNER','STORE_MANAGER'].includes(board.role);
  const rows=board.cases.filter(c=>!filterBranch||c.branch_id===filterBranch).sort((a,b)=>{
   const rank=c=>c.state==='DECIDED'?3:dashboardOverdue(c)?0:c.state==='RECOMMENDED'?1:2;
   return rank(a)-rank(b)||String(a.review_on).localeCompare(String(b.review_on));
  });
  if(mgmt){
   const stats=el('div',undefined,'stats');
   for(const [label,total] of [['Đang thử việc',rows.filter(c=>c.state==='ACTIVE').length],['Chờ duyệt',rows.filter(c=>c.state==='RECOMMENDED').length],['Quá hạn',rows.filter(dashboardOverdue).length]]){
    const n=el('div',undefined,label==='Quá hạn'?'stat warn':'stat');n.append(el('strong',String(total)),el('span',label));stats.append(n);
   }
   view.append(stats);
   if(board.role==='STORE_MANAGER'&&board.templates?.length&&board.branches.length)view.append(assignment());
   if(board.branches.length>1){
    const filter=el('div',undefined,'filter');filter.append(el('h2','Hồ sơ thử việc'));
    const branch=select([['','Tất cả chi nhánh'],...board.branches.map(b=>[b.id,b.name])]);branch.value=filterBranch;
    branch.onchange=()=>{filterBranch=branch.value;render();view.querySelector('.filter select').focus();};
    filter.append(field('Lọc theo chi nhánh',branch));view.append(filter);
   }
  }
  if(!rows.length){view.append(el('p','Chưa có hồ sơ thử việc trong phạm vi này.','empty'));return;}
  const cards=el('div',undefined,'cards');for(const row of rows)cards.append(card(row));view.append(cards);
 }
 report('Đang tải hồ sơ thử việc…');
 fetchAndRender().catch(error=>{if(!disposed)report(error?.message||'Không tải được hồ sơ thử việc.',true);});
 return {dispose(){disposed=true;}};
}
