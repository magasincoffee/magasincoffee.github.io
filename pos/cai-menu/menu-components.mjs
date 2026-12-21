const by=id=>document.getElementById(id);
const node=(tag,label)=>{const e=document.createElement(tag);e.textContent=label??'';return e;};
const money=new Intl.NumberFormat('vi-VN');
const keys=['items','categories','sizes','toppings'];
export function createMenuComponents({rpc,refresh,announce,onPending,sizeRpc}){
 let sizeData=null;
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
   tab.hidden=part==='sizes'&&!sizeData;
   if(active&&focus)tab.focus();
  }
 }
 for(const [i,key] of keys.entries()){
  const tab=by('tab-'+key);
  tab.addEventListener('click',()=>selectTab(key));
  tab.addEventListener('keydown',e=>{
   const visible=keys.filter(k=>k!=='sizes'||sizeData),at=visible.indexOf(key);
   const next={ArrowRight:(at+1)%visible.length,ArrowLeft:(at+visible.length-1)%visible.length,Home:0,End:visible.length-1}[e.key];
   if(next===undefined)return;e.preventDefault();selectTab(visible[next],true);
  });
 }
 function load(branch,response,sizing){
  sizeData=sizing&&Array.isArray(sizing.sizes)&&Array.isArray(sizing.products)?sizing:null;
  currentBranch=branch;
  data=response&&Array.isArray(response.categories)&&Array.isArray(response.toppings)&&Array.isArray(response.products)?response:null;
  tabs.hidden=!data;
  const panel=by('panel-items');
  if(data){panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby','tab-items');}
  else{panel.removeAttribute('role');panel.removeAttribute('aria-labelledby');}
  selectTab(data&&(selected!=='sizes'||sizeData)?selected:'items');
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
   ['size-list',sizeData?.sizes||[],'Chưa có size.',s=>[
    sizeLabel(s.name),'+'+money.format(s.surcharge)+' đ · '+(s.active?'Đang dùng':'Đã ẩn'),()=>sizeForm(s)]],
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
 function setForm(title,op,fields,collect,buttonLabel,useSizes=false){
  if(!data||pending)return;
  by('component-title').textContent=title;
  by('component-fields').replaceChildren(...fields);
  status.textContent='';by('component-save').textContent=buttonLabel;by('component-save').disabled=false;
  state={op,collect,branch:currentBranch,last:null,useSizes};dialog.showModal();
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
 const sizeLabel=v=>['1L','1000ML'].includes(String(v).toUpperCase())?'1 lít':v;
 function amount(id,value){const n=input(id,'number',value);n.required=true;n.min='0';n.max='100000000';n.step='1';n.inputMode='numeric';return n;}
 function sizeForm(s){
  const name=input('size-master-name','text',s?.name);name.required=true;name.maxLength=24;name.pattern='[a-zA-Z0-9_\\-]{1,24}';name.readOnly=!!s;
  const surcharge=amount('size-master-surcharge',s?.surcharge??0),active=input('size-master-active','checkbox',s?.active??true);
  setForm(s?'Sửa size':'Thêm size','SAVE_SIZE',[label('Tên size (ví dụ M, L, 1L)',name),label('Phụ thu so với giá gốc (đ)',surcharge),label('Có dùng size',active),node('p','Thay đổi phụ thu sẽ cập nhật các món đang tính theo giá gốc; các giá riêng được giữ nguyên.')],()=>({...s&&{id:s.id},name:name.value.trim(),surcharge:Number(surcharge.value),active:active.checked}),'Lưu size',true);
 }
 function productSizes(item){
  if(!sizeData)return;
  const product=item&&sizeData.products.find(p=>p.sku===item.sku);
  if(item&&!product)return;
  if(!sizeData.sizes.length){announce('Thêm size trước khi cài món.',true);selectTab('sizes',true);return;}
  const sku=input('size-product-sku','text'),name=input('size-product-name','text'),category=node('select');
  sku.required=name.required=true;sku.maxLength=48;sku.pattern='[a-zA-Z0-9_\\-]{1,48}';name.maxLength=100;
  category.id='size-product-category';fillCategories(category);
  const base=amount('size-product-base',product?.base_price??''),picks=[];
  const fields=item?[]:[label('Mã món',sku),label('Tên món',name),label('Danh mục món',category)];
  fields.push(label('Giá gốc của món (đ)',base),node('p','Giá bán = giá gốc + phụ thu size. Giá riêng cũ không đổi cho đến khi anh bỏ giữ giá và lưu.'));
  const wrap=node('div');wrap.className='size-link-list';
  for(const [i,s] of sizeData.sizes.entries()){
   const linked=product?.links.find(x=>x.size_id===s.id);
   if(!s.active&&!linked)continue;
   const row=node('fieldset'),title=node('legend',sizeLabel(s.name)+' · +'+money.format(s.surcharge)+' đ'+(s.active?'':' · Đã ẩn'));
   const use=input('size-linked-'+i,'checkbox',!!linked),sale=input('size-sale-'+i,'checkbox',linked?.available??true);
   const fixed=input('size-fixed-'+i,'checkbox',linked?.override_price!=null),price=amount('size-override-'+i,linked?.override_price??''),summary=node('output');
   function redraw(){
    sale.disabled=fixed.disabled=!use.checked;
    price.disabled=!use.checked||!fixed.checked;
    summary.textContent=use.checked?'Giá bán: '+(fixed.checked?(price.value===''?'—':money.format(price.value)+' đ'):(base.value===''?'—':money.format(Number(base.value)+Number(s.surcharge))+' đ')):'Chưa liên kết';
   }
   for(const n of [use,sale,fixed,price,base])n.addEventListener('input',redraw);redraw();
   row.append(title,label('Liên kết size',use),label('Đang bán',sale),label('Giữ giá riêng cho size này',fixed),label('Giá riêng (đ)',price),summary);
   picks.push({s,use,sale,fixed,price});wrap.append(row);
  }
  fields.push(wrap);
  setForm(item?'Giá gốc & liên kết size · '+item.label:'Thêm món','SAVE_PRODUCT',fields,()=>{
   const links=picks.filter(x=>x.use.checked).map(({s,sale,fixed,price})=>({size_id:s.id,available:sale.checked,override_price:fixed.checked?Number(price.value):null}));
   if(!links.length)throw Error('Chọn ít nhất một size cho món.');
   if(links.some(l=>l.override_price===null&&Number(base.value)+Number(sizeData.sizes.find(s=>s.id===l.size_id).surcharge)>100000000))throw Error('Giá cuối không được vượt 100.000.000 đ.');
   return {...item?{sku:item.sku}:{sku:sku.value.trim(),name:name.value.trim(),category_id:category.value},base_price:Number(base.value),links};
  },item?'Lưu giá & liên kết':'Lưu món',true);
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
  if(sizeData)controls.append(action('Giá gốc & liên kết size',()=>productSizes(item),'Giá gốc & liên kết size cho '+item.label));
  card.append(controls);
 }
 by('new-size').addEventListener('click',()=>sizeForm());
 by('new-category').addEventListener('click',()=>categoryForm());
 by('new-topping').addEventListener('click',()=>toppingForm());
 by('component-cancel').addEventListener('click',()=>{if(!pending)dialog.close();});
 dialog.addEventListener('cancel',event=>{if(pending)event.preventDefault();});
 by('component-form').addEventListener('submit',async e=>{
  e.preventDefault();if(pending||!state||state.branch!==currentBranch)return;
  const current=state;let values;
  try{values=current.collect();}catch(e){status.textContent=e.message;return;}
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
   const r=await (current.useSizes?sizeRpc:rpc)(current.branch,current.op,{...values,request_id:id});
   if(r.error||r.data?.saved!==true)throw Error('save failed');
   dialog.close();
   const loaded=await refresh();
   announce(loaded?'Đã lưu thay đổi menu.':'Đã lưu thay đổi, nhưng chưa tải lại được menu.',!loaded);
  }catch{status.textContent='Chưa xác nhận đã lưu. Kiểm tra lại rồi thử lại.';}
  finally{pending=false;for(const c of controls)c.disabled=false;onPending(false);}
 });
 return {load,clear,enabled,metadata,fillCategories,appendProductActions,productSizes,sizing:()=>sizeData};
}
