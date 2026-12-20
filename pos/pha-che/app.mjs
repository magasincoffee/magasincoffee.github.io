import {formatLegacyTopping} from '../topping-label.mjs';
import {resolveCoffeePosAccess} from '/02_CORE/pos/pos-actor-access.mjs';
const $=(id)=>document.getElementById(id);
const stages={
  QUEUED:{label:'Chờ pha',next:'MAKING',action:'Bắt đầu pha'},
  MAKING:{label:'Đang pha',next:'READY',action:'Báo đã pha'},
  READY:{label:'Sẵn sàng',next:'HANDED_OFF',action:'Đã giao khách'}
};
const el=(tag,label)=>{const node=document.createElement(tag);node.textContent=label;return node;};
const stamp=new Intl.DateTimeFormat('vi-VN',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Ho_Chi_Minh'});
let sb,branch='',loadCount=0,refreshing=false,changing=false;
const tell=(message,bad=false)=>{$('notice').textContent=message;$('notice').dataset.error=String(bad);};
function toggle(){
  $('branch').disabled=changing;
  $('refresh').disabled=!branch||changing||refreshing;
  $('queue').querySelectorAll('button').forEach(x=>{x.disabled=changing||refreshing;});
}
function render(list){
  const rows=[];
  for(const row of list){
    if(!row||!Object.hasOwn(stages,row.stage)||typeof row.order_id!=='string'||
       !Number.isFinite(Date.parse(row.created_at))||!Array.isArray(row.items))throw Error('bad queue');
    const state=stages[row.stage], card=el('article','');
    const code=row.order_id.slice(-8).toUpperCase();
    card.append(el('h2','Đơn '+code),el('p',state.label+' · '+stamp.format(new Date(row.created_at))));
    const ul=el('ul','');
    for(const item of row.items){
      const li=el('li',[item.qty+' × '+item.name,item.size,...(Array.isArray(item.toppings)&&item.toppings.length?item.toppings.map(formatLegacyTopping):['Không topping']),item.note].filter(Boolean).join(' · '));
      ul.append(li);
    }
    const btn=el('button',state.action);btn.type='button';btn.addEventListener('click',()=>step(row,state.next));
    card.append(ul,btn);rows.push(card);
  }
  $('queue').replaceChildren(...(rows.length?rows:[el('p','Chưa có đơn thử chờ pha.')]));
}
async function refresh({force=false}={}){
  if(!branch||(!force&&(refreshing||changing)))return;
  const version=++loadCount,target=branch;refreshing=true;toggle();
  try{
    const r=await sb.rpc('coffee_pos_prep_list_v1',{p_branch:target});
    if(version!==loadCount||target!==branch)return;
    if(r.error||!Array.isArray(r.data?.orders))throw Error('queue error');
    render(r.data.orders);
    tell(r.data.overflow?'Đang hiện 100 đơn đầu tiên. Xử lý đơn cũ trước.':'Danh sách chỉ hiện thông tin pha món, không hiện tiền thanh toán.');
  }catch{
    if(version===loadCount&&target===branch){
      $('queue').replaceChildren();tell('Không tải được đơn thử. Bấm Làm mới để kiểm tra.',true);
    }
  }finally{if(version===loadCount){refreshing=false;toggle();}}
}
async function step(row,target){
  if(!branch||refreshing||changing)return;changing=true;toggle();
  try{
    const r=await sb.rpc('coffee_pos_prep_step_v1',{
      p_branch:branch,p_order:row.order_id,p_expected:row.stage,p_next:target
    });
    if(r.error)throw Error('step');
    await refresh({force:true});
  }catch{
    await refresh({force:true});
    tell('Không xác nhận được thao tác. Xem trạng thái mới trước khi bấm lại.',true);
  }finally{changing=false;toggle();}
}
function selectBranch(id){
  branch=id;++loadCount;refreshing=false;$('queue').replaceChildren();toggle();
  if(id)refresh({force:true});else tell('Chọn chi nhánh để xem các đơn thử.');
}
async function start(){
  try{
    const core=window.MAGASIN_CORE;sb=core?.supabase?.get();
    const profile=await core.supabase.requireActive();
    if(profile.role==='OWNER'||profile.role==='STORE_MANAGER'){
      $('home-link').href=profile.role==='OWNER'?'/owner/':'/manager/';$('home-link').textContent='Quản lý';
    }
    const access=await resolveCoffeePosAccess({sb,profile,requestedView:'prep'});
    const branches=access.branches.filter(x=>x.permissions.includes('PREPARE'));
    if(!branches.length){tell('Tài khoản chưa có quyền pha chế thử.',true);return;}
    $('sale-link').hidden=!access.branches.some(b=>b.permissions.includes('SELL'));
    $('branch').replaceChildren(new Option('Chọn chi nhánh',''),...branches.map(x=>new Option(x.name,x.branchId)));
    $('prep').hidden=false;$('branch').addEventListener('change',()=>selectBranch($('branch').value));
    $('refresh').addEventListener('click',()=>refresh({force:true}));
    if(branches.length===1)$('branch').value=branches[0].branchId;
    selectBranch($('branch').value);
    setInterval(()=>{if(document.visibilityState==='visible')refresh();},12000);
  }catch{$('login').hidden=false;tell('Chưa xác minh được phiên. Đăng nhập qua WebApp MAGASIN Coffee.',true);}
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
