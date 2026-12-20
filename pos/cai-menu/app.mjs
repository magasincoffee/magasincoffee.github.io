import {resolveCoffeePosAccess} from '/02_CORE/pos/pos-actor-access.mjs';
const $=(id)=>document.getElementById(id);
const fmt=new Intl.NumberFormat('vi-VN');
const text=(t,s)=>{const n=document.createElement(t);n.textContent=s;return n;};
let sb,branch='',busy=false,version=0,photo=null,latestMenu=null,shared=false;
const tell=(s,bad=false)=>{$('notice').textContent=s;$('notice').dataset.error=String(bad);};
let reservedSizes=[];
function form(item,product=null){
 if(!branch||busy)return;
 const identity=item||product?.[0];
 reservedSizes=(product||[]).map(i=>i.size.toUpperCase());
 $('editor-title').textContent=item?'Sửa size '+sizeName(item.size):identity?'Thêm size cho '+identity.label:'Thêm món thử';
 $('sku').value=identity?.sku||'';$('name').value=identity?.label||'';$('group').value=identity?.group_name||'';
 $('size').setCustomValidity('');$('size').value=item?.size||'';$('price').value=item?.unit_price??'';
 photo=null;$('image-file').value='';$('image-preview').hidden=true;$('image-hint').textContent='';
 $('available').checked=item?.available??true;$('sku').readOnly=!!identity;$('size').readOnly=!!item;
 $('name').readOnly=$('group').readOnly=!!identity&&!item;
 $('edit').showModal();
}
const sizeName=s=>['1L','1000ML'].includes(s.toUpperCase())?'1 lít':s;
const sizeOrder=s=>{const k=['M','L','1 LÍT'].indexOf(sizeName(s).toUpperCase());return k<0?3:k;};
function render(data){
 if(!Array.isArray(data?.items))throw Error('bad list');
 latestMenu=data;shared=data.shared===true;
 $('menu-scope').textContent=shared?'Menu chung 4 chi nhánh':'Danh mục WebApp · Không đổi Sapo';
 $('menu-branch-label').hidden=shared;
 const find=$('menu-search').value.trim().toLocaleLowerCase('vi');
 const products=new Map();
 for(const i of data.items){
   if(!products.has(i.sku))products.set(i.sku,[]);
   products.get(i.sku).push(i);
 }
 const matches=[...products.values()].filter(rows=>!find||[rows[0].label,rows[0].sku,rows[0].group_name].some(t=>String(t).toLocaleLowerCase('vi').includes(find)));
 $('items').replaceChildren(...matches.map(variants=>{
   const i=variants[0],card=text('article',''),list=text('ul','');
   list.className='menu-sizes';
   card.append(text('h2',i.label),text('p',i.group_name+' · '+i.sku),list);
   for(const v of [...variants].sort((a,b)=>sizeOrder(a.size)-sizeOrder(b.size)||a.size.localeCompare(b.size,'vi'))){
     const row=text('li',''),info=text('div',''),edit=text('button','Sửa size');
     edit.type='button';edit.setAttribute('aria-label','Sửa size '+sizeName(v.size)+' của '+i.label);
     info.append(text('strong','Size '+sizeName(v.size)),text('small',fmt.format(v.unit_price)+' đ · '+(v.available?'Đang bán':'Đã ẩn')));
     edit.addEventListener('click',()=>form(v,variants));row.append(info,edit);list.append(row);
   }
   const add=text('button','Thêm size');add.type='button';add.addEventListener('click',()=>form(null,variants));
   card.append(add);return card;
 }));
 if(!matches.length)$('items').append(text('p',find?'Không tìm thấy món phù hợp.':'Chưa có món trong menu.'));
 tell(data.overflow?'Danh mục vượt giới hạn hiển thị.':shared?'Lưu một lần, áp dụng cho cả 4 chi nhánh.':'Chỉnh sửa áp dụng cho danh mục của chi nhánh này.');
}
async function list(){
 if(!branch)return;
 const v=++version,b=branch;latestMenu=null;
 $('items').replaceChildren();$('new-item').disabled=true;tell('Đang đọc menu thử…');
 try{
   const r=await sb.rpc('coffee_pos_menu_manage_v1',{p_branch:b,p_op:'LIST'});
   if(v!==version||branch!==b)return;
   if(r.error)throw Error('load error');
   render(r.data);$('new-item').disabled=false;
 }catch{if(v===version&&branch===b)tell('Không đọc được menu thử của chi nhánh.',true);}
}
function choose(){
 branch=$('branch').value;version++;$('items').replaceChildren();$('new-item').disabled=true;
 if(branch)list();else tell('Chọn chi nhánh để xem menu thử.');
}
async function imageSelected(){
 const file=$('image-file').files[0];photo=null;$('image-preview').hidden=true;
 if(!file)return;
 if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>12*1024*1024){
   $('image-file').value='';$('image-hint').textContent='Chọn JPG, PNG hoặc WebP dưới 12 MB.';return;
 }
 const url=URL.createObjectURL(file);$('save').disabled=true;
 try{
   const image=new Image();image.src=url;await image.decode();
   const canvas=document.createElement('canvas');canvas.width=240;canvas.height=240;
   const ctx=canvas.getContext('2d'), r=240/Math.max(image.naturalWidth,image.naturalHeight);
   ctx.fillStyle='#f7f6ef';ctx.fillRect(0,0,240,240);
   const w=image.naturalWidth*r,h=image.naturalHeight*r;ctx.drawImage(image,(240-w)/2,(240-h)/2,w,h);
   let encoded;for(const q of [.72,.55,.42,.32]){encoded=canvas.toDataURL('image/jpeg',q);if(encoded.length<=36023)break;}
   if(!encoded.startsWith('data:image/jpeg;base64,')||encoded.length>36023)throw Error('too large');
   if($('image-file').files[0]!==file)return;
   photo=encoded.slice('data:image/jpeg;base64,'.length);
   $('image-preview').src=encoded;$('image-preview').hidden=false;
   $('image-hint').textContent='Ảnh sẽ áp dụng cho các size của cùng mã món.';
 }catch{$('image-file').value='';$('image-hint').textContent='Không đọc được ảnh này.';}
 finally{URL.revokeObjectURL(url);$('save').disabled=false;}
}
async function save(e){
 e.preventDefault();if(!branch||busy)return;
 if(!$('size').readOnly&&reservedSizes.includes($('size').value.trim().toUpperCase())){
   $('size').setCustomValidity('Size này đã có. Dùng Sửa size để đổi giá.');$('size').reportValidity();return;
 }
 const price=Number($('price').value);if(!Number.isSafeInteger(price)||price<0||price>100000000){tell('Giá không hợp lệ.',true);return;}
 const body={p_branch:branch,p_op:'SAVE',p_sku:$('sku').value.trim(),p_size:$('size').value.trim(),
  p_label:$('name').value.trim(),p_group:$('group').value.trim(),p_price:price,p_available:$('available').checked};
 busy=true;$('save').disabled=true;$('branch').disabled=true;
 try{
   const r=await sb.rpc('coffee_pos_menu_manage_v1',body);
   if(r.error||r.data?.saved!==true)throw Error('cannot save');
   if(photo){
     const image=await sb.rpc('coffee_pos_photo_v1',{p_branch:body.p_branch,p_op:'SAVE',p_sku:body.p_sku,p_jpeg:photo});
     if(image.error||image.data?.saved!==true){$('editor-title').textContent='Đã lưu món, chưa lưu được ảnh';return;}
   }
   $('edit').close();await list();
 }catch{
   $('editor-title').textContent='Chưa xác nhận đã lưu';tell('Kiểm tra thông tin hoặc thử lại. Chưa xác nhận đã lưu.',true);
 }finally{busy=false;$('save').disabled=false;$('branch').disabled=false;}
}
async function managers(){
 const status=$('menu-permission-status'),root=$('menu-managers');
 try{
   const r=await sb.rpc('coffee_pos_menu_access_admin_v1',{p_op:'LIST'});
   if(r.error||!Array.isArray(r.data?.managers))throw Error('cannot list');
   root.replaceChildren();
   for(const m of r.data.managers){
     if(typeof m.id!=='string'||typeof m.allowed!=='boolean')continue;
     const line=text('p',''),label=text('label',''),check=document.createElement('input'),save=text('button','Lưu quyền');
     check.type='checkbox';check.checked=m.allowed;save.type='button';save.disabled=true;
     label.append(check,document.createTextNode(' '+(String(m.label||'Quản lý'))+' · Được sửa menu'));
     check.addEventListener('change',()=>{save.disabled=check.checked===m.allowed;});
     save.addEventListener('click',async()=>{
       const allowed=check.checked;
       check.disabled=save.disabled=true;
       try{
         const r=await sb.rpc('coffee_pos_menu_access_admin_v1',{p_op:'SET',p_manager:m.id,p_allowed:allowed});
         if(r.error||r.data?.saved!==true)throw Error('cannot update');
         status.textContent=allowed?'Đã cấp quyền sửa menu chung.':'Đã thu hồi quyền sửa menu chung.';
         await managers();
       }catch{status.textContent='Chưa lưu được quyền. Kiểm tra rồi thử lại.';check.disabled=save.disabled=false;}
     });
     line.append(label,save);root.append(line);
   }
   if(!root.childElementCount)root.append(text('p','Chưa có quản lý đang hoạt động.'));
 }catch{status.textContent='Chưa đọc được danh sách quản lý.';}
}
async function start(){
 try{
   const C=window.MAGASIN_CORE;sb=C?.supabase?.get();const p=await C.supabase.requireActive();
   if(p.role==='OWNER'){$('home-link').href='/owner/';$('menu-delegation').hidden=false;managers();}
   const access=await resolveCoffeePosAccess({sb,profile:p,requestedView:'menu'});
   const list=access.branches.filter(b=>b.permissions.includes('MANAGE_MENU'));
   if(!list.length){tell('Tài khoản chưa có quyền sửa menu.',true);return;}
   $('branch').replaceChildren(new Option('Chọn chi nhánh',''),...list.map(b=>new Option(b.name,b.branchId)));
   $('branch').addEventListener('change',choose);$('new-item').addEventListener('click',()=>form(null));
   $('size').addEventListener('input',()=>$('size').setCustomValidity(''));
   $('cancel').addEventListener('click',()=>$('edit').close());$('edit-form').addEventListener('submit',save);$('image-file').addEventListener('change',imageSelected);
   if(list.length)$('branch').value=list[0].branchId;
   $('menu-search').addEventListener('input',()=>{if(latestMenu)render(latestMenu);});
   $('manage').hidden=false;choose();
 }catch{(document.documentElement.dataset.embeddedMenu ? $('login-embedded') : $('login')).hidden=false;tell('Chưa xác minh được phiên. Đăng nhập qua WebApp MAGASIN Coffee.',true);}
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
