import {resolveCoffeePosAccess} from '/02_CORE/pos/pos-actor-access.mjs';
const $=(id)=>document.getElementById(id);
const fmt=new Intl.NumberFormat('vi-VN');
const text=(t,s)=>{const n=document.createElement(t);n.textContent=s;return n;};
let sb,branch='',busy=false,version=0,photo=null;
const tell=(s,bad=false)=>{$('notice').textContent=s;$('notice').dataset.error=String(bad);};
function form(item){
 if(!branch||busy)return;
 $('editor-title').textContent=item?'Sửa món thử':'Thêm món thử';
 $('sku').value=item?.sku||'';$('name').value=item?.label||'';$('group').value=item?.group_name||'';
 $('size').value=item?.size||'';$('price').value=item?.unit_price??'';
 photo=null;$('image-file').value='';$('image-preview').hidden=true;$('image-hint').textContent='';
 $('available').checked=item?.available??true;$('sku').readOnly=!!item;$('size').readOnly=!!item;
 $('edit').showModal();
}
function render(data){
 if(!Array.isArray(data?.items))throw Error('bad list');
 $('items').replaceChildren(...data.items.map(i=>{
   const card=text('article','');const edit=text('button','Sửa món');edit.type='button';edit.addEventListener('click',()=>form(i));
   card.append(text('h2',i.label),text('p',i.group_name+' · Size '+i.size),
     text('p',fmt.format(i.unit_price)+' đ · '+(i.available?'Đang bán':'Đã ẩn')),edit);return card;
 }));
 if(!data.items.length)$('items').append(text('p','Chi nhánh chưa có món thử.'));
 tell(data.overflow?'Danh mục vượt giới hạn hiển thị.':'Chỉnh sửa chỉ áp dụng cho danh mục thử của chi nhánh này.');
}
async function list(){
 if(!branch)return;
 const v=++version,b=branch;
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
async function start(){
 try{
   const C=window.MAGASIN_CORE;sb=C?.supabase?.get();const p=await C.supabase.requireActive();
   if(p.role==='OWNER')$('home-link').href='/owner/';
   const access=await resolveCoffeePosAccess({sb,profile:p,requestedView:'menu'});
   const list=access.branches.filter(b=>b.permissions.includes('MANAGE_MENU'));
   if(!list.length){tell('Tài khoản chưa có quyền sửa menu thử.',true);return;}
   $('branch').replaceChildren(new Option('Chọn chi nhánh',''),...list.map(b=>new Option(b.name,b.branchId)));
   $('branch').addEventListener('change',choose);$('new-item').addEventListener('click',()=>form(null));
   $('cancel').addEventListener('click',()=>$('edit').close());$('edit-form').addEventListener('submit',save);$('image-file').addEventListener('change',imageSelected);
   if(list.length===1)$('branch').value=list[0].branchId;
   $('manage').hidden=false;choose();
 }catch{$('login').hidden=false;tell('Chưa xác minh được phiên. Đăng nhập qua WebApp MAGASIN Coffee.',true);}
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
