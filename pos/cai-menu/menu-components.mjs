const by=id=>document.getElementById(id);
const node=(tag,label)=>{const e=document.createElement(tag);e.textContent=label??'';return e;};
const money=new Intl.NumberFormat('vi-VN');
const keys=['items','categories','toppings'];
export function createMenuComponents({rpc,refresh,announce,onPending}){
 let data=null,currentBranch='',state=null,pending=false,selected='items';
 const tabs=by('menu-tabs'),dialog=by('component-edit'),status=by('component-status');
 const input=(id,type='text',value='')=>{
  const n=node('input');n.id=id;n.type=type;
  if(type==='checkbox')n.checked=!!value;else n.value=value??'';
  return n;
 };
 const label=(copy,n)=>{
  const l=node('label');l.htmlFor=n.id;
  if(n.tagName==='SELECT')n.setAttribute('aria-label',copy);
  if(n.type==='checkbox')l.append(n,node('span',copy));else l.append(node('span',copy),n);
  return l;
 };
 const action=(copy,click,aria)=>{
  const n=node('button',copy);n.type='button';n.addEventListener('click',click);
  if(aria)n.setAttribute('aria-label',aria);return n;
 };
 function selectTab(key,focus=false){
  selected=key;
  for(const part of keys){
   const tab=by('tab-'+part),active=part===key;
   tab.setAttribute('aria-selected',String(active));tab.tabIndex=active?0:-1;
   by('panel-'+part).hidden=!active;
   if(active&&focus)tab.focus();
  }
 }
 for(const [i,key] of keys.entries()){
  const tab=by('tab-'+key);
  tab.addEventListener('click',()=>selectTab(key));
  tab.addEventListener('keydown',e=>{
   const next={ArrowRight:(i+1)%keys.length,ArrowLeft:(i+keys.length-1)%keys.length,Home:0,End:keys.length-1}[e.key];
   if(next===undefined)return;e.preventDefault();selectTab(keys[next],true);
  });
 }
 function load(branch,response){
  currentBranch=branch;
  data=response&&Array.isArray(response.categories)&&Array.isArray(response.toppings)&&Array.isArray(response.products)?response:null;
  tabs.hidden=!data;
  const panel=by('panel-items');
  if(data){panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby','tab-items');}
  else{panel.removeAttribute('role');panel.removeAttribute('aria-labelledby');}
  selectTab(data?selected:'items');
  if(data)renderRegistry();
 }
 function clear(){load('',null);}
 const enabled=()=>data!==null;
 const metadata=sku=>data?.products.find(p=>p.sku===sku);
 function fillCategories(select,current=''){
  select.replaceChildren(new Option('Chọn danh mục',''));
  for(const c of data?.categories||[]){
   if(c.active!==true&&c.id!==current)continue;
   const opt=new Option(c.name+(c.active?'':' (đã ẩn)'),c.id);
   opt.disabled=!c.active;
   select.add(opt);
  }
  if(current)select.value=current;
  select.required=true;
 }
 function renderRegistry(){
  const lists=[
   ['category-list',data.categories,'Chưa có danh mục món.',c=>[
    c.name,c.product_count+' món · '+(c.active?'Đang dùng':'Đã ẩn'),()=>categoryForm(c)]],
   ['topping-list',data.toppings,'Chưa có topping.',t=>[
    t.name,money.format(t.price)+' đ · '+t.product_count+' món liên kết · '+(t.available?'Đang bán':'Đã ngừng bán'),()=>toppingForm(t)]]
  ];
  for(const [id,items,empty,transform] of lists){
   const root=by(id);
   root.replaceChildren(...items.map(item=>{
    const [name,detail,edit]=transform(item), row=node('article'), info=node('div');
    info.append(node('h3',name),node('p',detail));row.append(info,action('Sửa',edit,'Sửa '+name));return row;
   }));
   if(!items.length)root.append(node('p',empty));
  }
 }
 function setForm(title,op,fields,collect,buttonLabel){
  if(!data||pending)return;
  by('component-title').textContent=title;
  by('component-fields').replaceChildren(...fields);
  status.textContent='';by('component-save').textContent=buttonLabel;by('component-save').disabled=false;
  state={op,collect,branch:currentBranch,last:null};dialog.showModal();
 }
 function categoryForm(c){
  const name=input('category-name','text',c?.name);
  name.required=true;name.maxLength=45;
  const active=input('category-active','checkbox',c?.active??true);
  active.disabled=(c?.product_count||0)>0;
  const fields=[label('Tên danh mục',name),label('Hiện trên menu',active)];
  if(active.disabled)fields.push(node('p','Chuyển các món sang danh mục khác trước khi ẩn danh mục này.'));
  setForm(c?'Sửa danh mục':'Thêm danh mục','SAVE_CATEGORY',fields,()=>({
   ...(c?{id:c.id}:{}),name:name.value.trim(),sort_order:c?.sort_order??0,active:active.checked
  }),'Lưu danh mục');
 }
 function toppingForm(t){
  const name=input('topping-name','text',t?.name),price=input('topping-price','text',t?.price??'');
  name.required=true;name.maxLength=100;price.setAttribute('inputmode','numeric');price.required=true;price.pattern='[0-9]{1,9}';
  const available=input('topping-available','checkbox',t?.available??true),id=t?.id??('TOP_'+crypto.randomUUID().replaceAll('-',''));
  setForm(t?'Sửa topping':'Thêm topping','SAVE_TOPPING',[
   label('Tên topping',name),label('Giá mỗi phần (đ)',price),label('Có bán topping',available),
   node('p','Tắt bán sẽ ẩn topping khi lên đơn mới, nhưng vẫn giữ liên kết với món.')
  ],()=>({id,name:name.value.trim(),price:Number(price.value),available:available.checked}),'Lưu topping');
 }
 function linksForm(item){
  const product=metadata(item.sku);if(!product)return;
  const used=new Set(product.topping_ids||[]),picks=[];
  const fields=[node('p','Áp dụng cho tất cả size của món này. Không chọn topping nào thì món không có topping thêm.')];
  for(const [i,t] of data.toppings.entries()){
   const n=input('linked-topping-'+i,'checkbox',used.has(t.id));picks.push([t.id,n]);
   fields.push(label(t.name+' · '+money.format(t.price)+' đ'+(t.available?'':' · Đã ngừng bán'),n));
  }
  if(!picks.length)fields.push(node('p','Chưa có topping. Thêm ở mục Topping trước.'));
  setForm('Liên kết topping · '+item.label,'SET_PRODUCT_TOPPINGS',fields,()=>({
   sku:item.sku,topping_ids:picks.filter(([,n])=>n.checked).map(([id])=>id)
  }),'Lưu liên kết');
 }
 function openDetails(item){
  const product=metadata(item.sku);if(!product)return;
  const name=input('edit-product-name','text',product.name||item.label),category=node('select');
  name.required=true;name.maxLength=100;category.id='edit-product-category';
  fillCategories(category,product.category_id);
  setForm('Sửa món · '+item.label,'UPDATE_PRODUCT_DETAILS',[label('Tên món',name),label('Danh mục món',category)],
   ()=>({sku:item.sku,name:name.value.trim(),category_id:category.value}),'Lưu thông tin món');
 }
 function appendProductActions(card,item){
  const product=metadata(item.sku);if(!product)return;
  const controls=node('div');controls.className='menu-product-actions';
  const links=product.topping_ids?.length||0;
  const available=product.topping_ids?.filter(id=>data.toppings.some(t=>t.id===id&&t.available)).length||0;
  card.append(node('p',available===links?links+' topping liên kết':links+' topping liên kết · '+available+' đang bán'));
  controls.append(action('Sửa món',()=>openDetails(item),'Sửa món '+item.label),action('Liên kết topping',()=>linksForm(item),'Liên kết topping cho '+item.label));
  card.append(controls);
 }
 by('new-category').addEventListener('click',()=>categoryForm());
 by('new-topping').addEventListener('click',()=>toppingForm());
 by('component-cancel').addEventListener('click',()=>{if(!pending)dialog.close();});
 dialog.addEventListener('cancel',event=>{if(pending)event.preventDefault();});
 by('component-form').addEventListener('submit',async e=>{
  e.preventDefault();if(pending||!state||state.branch!==currentBranch)return;
  const current=state,values=current.collect();
  if((values.name!==undefined&&!values.name)||(values.price!==undefined&&(!Number.isSafeInteger(values.price)||values.price<0||values.price>100000000))){
   status.textContent='Kiểm tra lại tên và giá trước khi lưu.';return;
  }
  const signature=JSON.stringify(values);
  const id=current.last?.signature===signature?current.last.id:crypto.randomUUID();
  current.last={signature,id};
  const controls=[...by('component-form').querySelectorAll('button,input,select')].filter(n=>!n.disabled);
  for(const c of controls)c.disabled=true;
  pending=true;onPending(true);status.textContent='Đang lưu…';
  try{
   const r=await rpc(current.branch,current.op,{...values,request_id:id});
   if(r.error||r.data?.saved!==true)throw Error('save failed');
   dialog.close();
   const loaded=await refresh();
   announce(loaded?'Đã lưu thay đổi menu.':'Đã lưu thay đổi, nhưng chưa tải lại được menu.',!loaded);
  }catch{status.textContent='Chưa xác nhận đã lưu. Kiểm tra lại rồi thử lại.';}
  finally{pending=false;for(const c of controls)c.disabled=false;onPending(false);}
 });
 return {load,clear,enabled,metadata,fillCategories,appendProductActions};
}
