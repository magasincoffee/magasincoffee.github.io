import {createMenuComponents} from './menu-components.mjs?v=2';
import {resolveCoffeePosAccess} from '/02_CORE/pos/pos-actor-access.mjs';
const $=(id)=>document.getElementById(id);
const fmt=new Intl.NumberFormat('vi-VN');
const text=(t,s)=>{const n=document.createElement(t);n.textContent=s;return n;};
let sb,branch='',busy=false,version=0,photo=null,latestMenu=null,shared=false;
const tell=(s,bad=false)=>{$('notice').textContent=s;$('notice').dataset.error=String(bad);};
const componentRpc=(b,op,payload={})=>sb.rpc('coffee_pos_menu_components_v1',{p_branch:b,p_op:op,p_payload:payload});
const sizeRpc=(b,op,payload={})=>sb.rpc('coffee_pos_menu_sizes_v1',{p_branch:b,p_op:op,p_payload:payload});
const components=createMenuComponents({rpc:componentRpc,sizeRpc,refresh:list,announce:tell,onPending:value=>{
 busy=value;$('branch').disabled=value;
}});
let reservedSizes=[],itemDraft=null;
function form(item,product=null,photoOnly=false){
 if(!branch||busy)return;
 const identity=item||product?.[0],modern=components.enabled(),select=$('category-select');
 itemDraft={existing:!!identity,last:null,photoOnly};
 $('variant-fields').hidden=photoOnly;$('variant-fields').disabled=photoOnly;
 $('category-select-label').hidden=!modern||!!identity;
 select.disabled=!modern||!!identity;
 if(modern&&!identity){
  components.fillCategories(select);
  if(select.options.length===1){tell('Tạo danh mục món trước khi thêm món.',true);$('tab-categories').click();return;}
 }
 $('legacy-group-label').hidden=modern;
 $('group').disabled=modern;
 $('product-name-label').hidden=modern&&!!identity;
 reservedSizes=(product||[]).map(i=>i.size.toUpperCase());
 $('editor-title').textContent=item?'Sửa size '+sizeName(item.size):identity?'Thêm size cho '+identity.label:'Thêm món';
 $('sku').value=identity?.sku||'';$('name').value=identity?.label||'';$('group').value=identity?.group_name||'';
 $('size').setCustomValidity('');$('size').value=item?.size||'';$('price').value=item?.unit_price??'';
 photo=null;$('image-file').value='';$('image-preview').hidden=true;$('image-hint').textContent='';
 $('available').checked=item?.available??true;$('sku').readOnly=!!identity;$('size').readOnly=!!item;
 $('name').readOnly=!!identity&&(modern||!item);$('group').readOnly=!!identity&&!item;
 if(photoOnly)$('editor-title').textContent='Ảnh món · '+identity.label;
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
   const sizing=components.sizing(),configured=sizing?.products.find(p=>p.sku===i.sku);
   if(configured) card.insertBefore(text('p','Giá gốc: '+fmt.format(configured.base_price)+' đ'),list);
   const visibleVariants=configured?configured.links.map(l=>({size:sizing.sizes.find(s=>s.id===l.size_id)?.name??l.size_id,unit_price:l.price,available:l.available&&sizing.sizes.some(s=>s.id===l.size_id&&s.active),fixed:l.override_price!=null})):variants;
   for(const v of [...visibleVariants].sort((a,b)=>sizeOrder(a.size)-sizeOrder(b.size)||a.size.localeCompare(b.size,'vi'))){
     const row=text('li',''),info=text('div',''),edit=text('button','Sửa size');
     edit.type='button';edit.setAttribute('aria-label','Sửa size '+sizeName(v.size)+' của '+i.label);
     info.append(text('strong','Size '+sizeName(v.size)),text('small',fmt.format(v.unit_price)+' đ · '+(v.available?'Đang bán':'Đã ẩn')+(v.fixed?' · Giá riêng':'')));
     row.append(info);if(!sizing){edit.addEventListener('click',()=>form(v,variants));row.append(edit);}list.append(row);
   }
   const add=text('button','Thêm size');add.type='button';add.addEventListener('click',()=>form(null,variants));
   if(!sizing)card.append(add);else{const image=text('button','Cập nhật ảnh món');image.type='button';image.addEventListener('click',()=>form(i,variants,true));card.append(image);}
   components.appendProductActions(card,i);return card;
 }));
 if(!matches.length)$('items').append(text('p',find?'Không tìm thấy món phù hợp.':'Chưa có món trong menu.'));
 tell(data.overflow?'Danh mục vượt giới hạn hiển thị.':shared?'Lưu một lần, áp dụng cho cả 4 chi nhánh.':'Chỉnh sửa áp dụng cho danh mục của chi nhánh này.');
}
async function list(){
 if(!branch)return false;
 const v=++version,b=branch;latestMenu=null;
 $('items').replaceChildren();$('new-item').disabled=true;tell('Đang đọc menu…');
 try{
   const [r,meta,sizing]=await Promise.all([sb.rpc('coffee_pos_menu_manage_v1',{p_branch:b,p_op:'LIST'}),componentRpc(b,'READ'),sizeRpc(b,'READ')]);
   if(v!==version||branch!==b)return false;
   if(r.error||(meta.error&&meta.error.code!=='PGRST202'))throw Error('load error');
   if(sizing.error&&sizing.error.code!=='PGRST202')throw Error('cannot read size catalog');
   components.load(b,meta.error?null:meta.data,sizing.error?null:sizing.data);
   if(!sizing.error&&!components.sizing())throw Error('invalid size catalog');
   if(!meta.error&&!components.enabled())throw Error('bad component data');
   render(r.data);$('new-item').disabled=false;return true;
 }catch{if(v===version&&branch===b){
   components.clear();tell('Không đọc được menu của chi nhánh. Tải lại trang để thử lại.',true);
 }return false;}
}
function choose(){
 branch=$('branch').value;version++;components.clear();$('items').replaceChildren();$('new-item').disabled=true;
 if(branch)list();else tell('Chọn chi nhánh để xem menu.');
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
 e.preventDefault();if(!branch||busy||!itemDraft)return;
 if(itemDraft.photoOnly){
  if(!photo){$('image-hint').textContent='Chọn ảnh trước khi lưu.';return;}
  busy=true;$('save').disabled=true;$('branch').disabled=true;
  try{const r=await sb.rpc('coffee_pos_photo_v1',{p_branch:branch,p_op:'SAVE',p_sku:$('sku').value.trim(),p_jpeg:photo});if(r.error||r.data?.saved!==true)throw Error('image');$('edit').close();tell('Đã cập nhật ảnh món.');}
  catch{$('image-hint').textContent='Chưa lưu được ảnh. Kiểm tra rồi thử lại.';}
  finally{busy=false;$('save').disabled=false;$('branch').disabled=false;}
  return;
 }
 if(!$('size').readOnly&&reservedSizes.includes($('size').value.trim().toUpperCase())){
   $('size').setCustomValidity('Size này đã có. Dùng Sửa size để đổi giá.');$('size').reportValidity();return;
 }
 const price=Number($('price').value);if(!Number.isSafeInteger(price)||price<0||price>100000000){tell('Giá không hợp lệ.',true);return;}
 const body={p_branch:branch,p_op:'SAVE',p_sku:$('sku').value.trim(),p_size:$('size').value.trim(),
  p_label:$('name').value.trim(),p_group:$('group').value.trim(),p_price:price,p_available:$('available').checked};
 busy=true;$('save').disabled=true;$('branch').disabled=true;
 try{
   let r;
   if(components.enabled()){
    const payload={sku:body.p_sku,size:body.p_size,price,available:body.p_available,
     ...(!itemDraft.existing?{name:body.p_label,category_id:$('category-select').value}:{})};
    const signature=JSON.stringify(payload);
    const id=itemDraft.last?.signature===signature?itemDraft.last.id:crypto.randomUUID();
    itemDraft.last={signature,id};
    r=await componentRpc(body.p_branch,'SAVE_PRODUCT_SIZE',{...payload,request_id:id});
   }else r=await sb.rpc('coffee_pos_menu_manage_v1',body);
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
   if(!list.length){tell('Tài khoản chưa có quyền sửa menu.',true);return;}
   $('branch').replaceChildren(new Option('Chọn chi nhánh',''),...list.map(b=>new Option(b.name,b.branchId)));
   $('branch').addEventListener('change',choose);$('new-item').addEventListener('click',()=>components.sizing()?components.productSizes(null):form(null));
   $('size').addEventListener('input',()=>$('size').setCustomValidity(''));
   $('cancel').addEventListener('click',()=>$('edit').close());$('edit-form').addEventListener('submit',save);$('image-file').addEventListener('change',imageSelected);
   if(list.length)$('branch').value=list[0].branchId;
   $('menu-search').addEventListener('input',()=>{if(latestMenu)render(latestMenu);});
   $('manage').hidden=false;choose();
 }catch{(document.documentElement.dataset.embeddedMenu ? $('login-embedded') : $('login')).hidden=false;tell('Chưa xác minh được phiên. Đăng nhập qua WebApp MAGASIN Coffee.',true);}
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
