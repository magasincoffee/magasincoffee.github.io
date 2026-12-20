import {resolveCoffeePosAccess} from '/02_CORE/pos/pos-actor-access.mjs';
const $=(id)=>document.getElementById(id), money=(n)=>new Intl.NumberFormat('vi-VN').format(n)+' đ';
const el=(t,s)=>{const n=document.createElement(t);n.textContent=s;return n;};
const errors={SHIFT_ALREADY_OPEN:'Chi nhánh đã có ca đang mở. Bấm Làm mới.',SHIFT_NOTE_REQUIRED:'Tiền thực đếm có chênh lệch. Nhập ghi chú trước khi chốt.',SHIFT_ALREADY_CLOSED:'Ca này đã chốt. Bấm Làm mới để kiểm tra.',BRANCH_SHIFT_NOT_ALLOWED:'Tài khoản không có quyền chốt ca tại chi nhánh này.',SHIFT_CASH_INVALID:'Số tiền không hợp lệ.',SHIFT_NOTE_TOO_LONG:'Ghi chú tối đa 240 ký tự.'};
let sb,actor='', branch='', busy=false, model=null,pending=null;
const tell=(t,bad=false)=>{$('notice').textContent=t;$('notice').dataset.error=String(bad);};
const key=()=> 'magasin-pos-pilot-shift:'+actor+':'+branch;
function toggle(){
  $('branch').disabled=busy||!!pending;$('refresh').disabled=busy||!!pending;
  $('amount').readOnly=busy||!!pending;$('note').readOnly=busy||!!pending;$('confirm').disabled=busy||!!pending;
  $('submit').disabled=busy;
  $('submit').textContent=pending?'Kiểm tra lại thao tác':model?.open?'Chốt ca thử':'Mở ca thử';
}
function draw(){
  const open=model?.open===true,p=pending;
  $('details').hidden=!(open||p);$('cash-form').hidden=!model&&!p;
  $('amount-label').textContent=(p?p.p_action==='CLOSE':open)?'Tiền mặt thực đếm':'Tiền đầu ca thử';
  $('reason').hidden=!(p?p.p_action==='CLOSE':open);$('confirm-label').hidden=$('reason').hidden;
  $('confirm').required=!$('confirm-label').hidden&&!p;
  if(open) $('details').replaceChildren(el('h2','Ca đang mở'),el('p','Tiền đầu ca: '+money(model.opening_cash)),el('p','Số đơn thử: '+model.sales+' · Dự kiến trong quỹ: '+money(model.expected_cash)));
  else if(p)$('details').replaceChildren(el('p','Có thao tác đang chờ đối chiếu. Dùng nút Kiểm tra lại.'));
  if(p){$('amount').value=String(p.p_amount);$('note').value=p.p_note||'';$('confirm').checked=true;}
  toggle();
}
async function status(){
  if(!branch||busy||pending)return;
  busy=true;toggle();const current=branch;
  try{
    const r=await sb.rpc('coffee_pos_shift_v1',{p_branch:current,p_action:'STATUS'});
    if(r.error||typeof r.data?.open!=='boolean')throw Error('bad shift');
    model=r.data;tell(model.open?'Đếm tiền mẫu rồi nhập số thực đếm.':'Chi nhánh chưa có ca thử. Mở ca để bắt đầu lên đơn.');
  }catch{model=null;tell('Không đọc được ca thử. Bấm Làm mới để kiểm tra.',true);}
  finally{busy=false;draw();}
}
async function submit(e){
  e.preventDefault();if(busy||!branch||(!model&&!pending))return;
  if(!pending){
    const value=Number($('amount').value);
    if(!Number.isSafeInteger(value)||value<0||value>10000000000000){tell('Nhập số tiền mặt hợp lệ.',true);return;}
    if(model.open&&value!==model.expected_cash&&!$('note').value.trim()){tell('Ghi rõ lý do chênh lệch trước khi chốt.',true);return;}
    const data={p_branch:branch,p_action:model.open?'CLOSE':'OPEN',p_shift:model.open?model.id:null,
      p_request:model.open?null:crypto.randomUUID(),p_amount:value,p_note:model.open?$('note').value.trim():null};
    try{sessionStorage.setItem(key(),JSON.stringify(data));pending=data;}catch{tell('Không lưu được yêu cầu trên thiết bị. Chưa gửi.',true);return;}
  }
  busy=true;toggle();
  try{
    const action=pending.p_action;
    const r=await sb.rpc('coffee_pos_shift_v1',pending);
    if(r.error){
      if(errors[r.error.message]){sessionStorage.removeItem(key());pending=null;tell(errors[r.error.message],true);}
      else tell('Chưa xác nhận xong. Bấm Kiểm tra lại, không tạo yêu cầu mới.',true);
      return;
    }
    if(!r.data?.id)throw Error('missing receipt');
    sessionStorage.removeItem(key());pending=null;
    $('amount').value='';$('note').value='';$('confirm').checked=false;
    $('summary').textContent=action==='CLOSE'?'Đã chốt ca thử · Chênh lệch: '+money(r.data.difference):'Đã mở ca thử.';
  }catch{tell('Chưa xác nhận xong. Bấm Kiểm tra lại, không tạo yêu cầu mới.',true);}
  finally{busy=false;draw();}
  if(!pending)await status();
}
function select(id){
  if(busy||pending)return;branch=id;model=null;$('summary').textContent='';
  if(!branch){draw();tell('Chọn chi nhánh để xem ca thử.');return;}
  try{pending=JSON.parse(sessionStorage.getItem(key())||'null');}catch{pending=null;}
  draw();if(!pending)status();
}
async function start(){
  try{
    const core=window.MAGASIN_CORE;sb=core?.supabase?.get();const p=await core.supabase.requireActive();
    actor=p.id;if(p.role==='OWNER')$('home-link').href='/owner/';
    const access=await resolveCoffeePosAccess({sb,profile:p,requestedView:'close'});
    const list=access.branches.filter(b=>b.permissions.includes('CLOSE_SHIFT'));
    if(!list.length){tell('Tài khoản chưa có quyền mở/chốt ca thử.',true);return;}
    $('branch').replaceChildren(new Option('Chọn chi nhánh',''),...list.map(b=>new Option(b.name,b.branchId)));
    $('branch').addEventListener('change',() => select($('branch').value));
    $('cash-form').addEventListener('submit',submit);$('refresh').addEventListener('click',status);
    $('shift').hidden=false;
    const recover=list.filter(b=>{try{return !!sessionStorage.getItem('magasin-pos-pilot-shift:'+actor+':'+b.branchId);}catch{return false;}});
    if(recover.length===1||list.length===1)$('branch').value=(recover[0]||list[0]).branchId;
    select($('branch').value);
  }catch{$('login').hidden=false;tell('Chưa xác minh được phiên đăng nhập MAGASIN Coffee.',true);}
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
