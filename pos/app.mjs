import {formatTopping,formatLegacyTopping} from './topping-label.mjs';
import { resolveCoffeePosAccess } from '/02_CORE/pos/pos-actor-access.mjs';

const $=(id)=>document.getElementById(id);
const fmt=new Intl.NumberFormat('vi-VN');
const money=(n)=>fmt.format(n)+' đ';
const norm=(s)=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d');
const button=(label,fn)=>{const n=document.createElement('button');n.type='button';n.textContent=label;n.addEventListener('click',fn);return n;};
const el=(t,s)=>{const n=document.createElement(t);n.textContent=s;return n;};
const errors={
  PRICE_CHANGED_REVIEW:'Giá đã thay đổi. Tải lại danh mục và kiểm tra giỏ trước khi lưu.',
  PAYMENT_AMOUNT_MISMATCH:'Tiền khách đưa chưa đủ.',
  SHIFT_NOT_OPEN:'Chi nhánh này chưa có ca thử đang mở.',
  ITEM_NOT_AVAILABLE:'Có món hiện không bán được. Kiểm tra lại danh mục.',
  BRANCH_SELL_NOT_ALLOWED:'Tài khoản không còn quyền bán ở chi nhánh này.',
  INVALID_TOPPINGS:'Có topping không còn áp dụng cho món này.',
  INVALID_CART_SIZE:'Giỏ không hợp lệ hoặc quá nhiều dòng.',
  INVALID_CART:'Giỏ không hợp lệ.',
  INVALID_QUANTITY:'Số lượng món không hợp lệ.',
  INVALID_ITEM:'Món không hợp lệ.',
  INVALID_PAYMENT:'Số tiền không hợp lệ.'
};
let photoCache=new Map(), category='', toppingParts=new Map();
let sb,profile,branch='',groups=[],cart=[],pending=null,busy=false,current=null,epoch=0;
function tell(s,bad=false){$('notice').textContent=s;$('notice').dataset.error=String(bad);if($('cart-panel').open){$('checkout-status').textContent=s;$('checkout-status').dataset.error=String(bad);}}
const key=()=> 'magasin-coffee-pos-v1:'+profile.id+':'+branch;
function readSaved(){
  try {
    const d=JSON.parse(sessionStorage.getItem(key())||'{}');
    return {cart:Array.isArray(d.cart)?d.cart:[],pending:d.pending||null};
  } catch {return {cart:[],pending:null};}
}
function save(){sessionStorage.setItem(key(),JSON.stringify({cart,pending}));}
function total(){return cart.reduce((n,x)=>n+x.unit*x.qty,0);}
function renderCart(){
  const rows=cart.map((x,i)=>{
    const li=el('li','');
    const label=el('span',x.qty+' × '+x.label+' · '+x.size);
    label.append(document.createElement('br'),el('small',(x.toppingNames.length?x.toppingNames.map(formatLegacyTopping).join(', '):'Không topping')));
    const right=el('span',money(x.unit*x.qty)+' ');
    const remove=button('Bỏ',()=>{if(pending||busy)return; cart.splice(i,1);save();renderCart();});
    remove.disabled=Boolean(pending||busy);right.append(remove);li.append(label,right);return li;
  });
  $('cart').replaceChildren(...(rows.length?rows:[el('li','Chưa chọn món')]));
  $('total').textContent=money(total());
  $('item-count').textContent=cart.reduce((n,x)=>n+x.qty,0)+' món';
  $('open-payment').disabled=busy||(!pending&&!cart.length)||!branch;
  $('pay').textContent=pending?'Kiểm tra lại đơn vừa gửi':'Lưu đơn tiền mặt thử';
  $('pay').disabled=busy||(!pending&&!cart.length)||!branch;
  $('cash').readOnly=Boolean(pending||busy);
  $('exact-cash').disabled=Boolean(pending||busy)||!cart.length;
  $('branch').disabled=Boolean(pending||busy);
}
function cleanCatalog(data){
  if(!Array.isArray(data))throw Error('bad catalog');
  const by=new Map();
  for(const row of data){
    if(!row||typeof row.sku!=='string'||typeof row.label!=='string'||typeof row.size!=='string'||
       !Number.isSafeInteger(row.unit_price)||row.unit_price<0||typeof row.available!=='boolean'||!Array.isArray(row.toppings)||
       row.toppings.some(t=>!t||typeof t.name!=='string'||typeof t.id!=='string'||!Number.isSafeInteger(t.price)||t.price<0))
      throw Error('bad catalog');
    if(!by.has(row.sku))by.set(row.sku,{sku:row.sku,label:row.label,group:typeof row.group_name==='string'?row.group_name:'Khác',variants:[]});
    by.get(row.sku).variants.push(row);
  }
  return [...by.values()];
}
const photoObserver=new IntersectionObserver(entries=>{
  for(const entry of entries){
    if(!entry.isIntersecting)continue;
    const target=entry.target;photoObserver.unobserve(target);
    const img=target.querySelector('img');if(!img)return;
    const store=img.dataset.branch, sku=img.dataset.sku;
    if(branch!==store||!img.isConnected)continue;
    if(!photoCache.has(sku)){
      const update=sb.rpc('coffee_pos_photo_v1',{p_branch:store,p_op:'READ',p_sku:sku})
        .then(x=>x.error?null:x.data?.jpeg).catch(()=>null);
      photoCache.set(sku,update);
    }
    photoCache.get(sku).then(jpeg=>{
      if(branch!==store||!img.isConnected||typeof jpeg!=='string'||jpeg.length>36000||!jpeg.startsWith('/9j/'))return;
      img.onload=()=>{img.hidden=false;};
      img.src='data:image/jpeg;base64,'+jpeg;
    });
  }
},{rootMargin:'35px'});
function renderCategories(){
  const choices=[['','Tất cả'],...[...new Set(groups.map(g=>g.group))]
    .sort((a,b)=>a.localeCompare(b,'vi')).map(name=>[name,name])];
  const wrap=$('categories');
  wrap.replaceChildren(...choices.map(([key,label])=>{
    const btn=button(label,()=>{
      category=key;
      for(const b of wrap.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.group===key));
      $('menu-heading').textContent=label==='Tất cả'?'Tất cả món':label;
      renderProducts();
    });
    btn.dataset.group=key;btn.setAttribute('aria-pressed',String(key===category));return btn;
  }));
  $('menu-heading').textContent=category||'Tất cả món';
}
function renderProducts(){
  photoObserver.disconnect();
  const q=norm($('search').value.trim());
  const filtered=groups.filter(g=>(!category||g.group===category)&&norm(g.label).includes(q));
  $('products').replaceChildren(...filtered.map(g=>{
    const available=g.variants.filter(v=>v.available);
    const btn=button('',()=>openProduct(g));btn.className='product-tile';
    btn.disabled=!available.length||Boolean(pending||busy);
    const image=document.createElement('img');image.alt='';image.hidden=true;
    image.dataset.branch=branch;image.dataset.sku=g.sku;
    // Give the observer a visible target even while the image is loading.
    btn.dataset.branch=branch;btn.dataset.sku=g.sku;
    const media=el('span','');media.className='product-image';media.setAttribute('aria-hidden','true');media.append(image);
    const info=el('span','');info.className='product-title';info.append(el('strong',g.label),
      el('small',available.length?'Từ '+money(Math.min(...available.map(v=>v.unit_price))):'Hết món'));
    btn.append(media,info);
    return btn;
  }));
  $('products').querySelectorAll('button[data-sku]').forEach(x=>photoObserver.observe(x));
  if(!filtered.length)$('products').append(el('p',groups.length?'Không tìm thấy món.':'Chi nhánh chưa có menu thử.'));
}
const MAX_TOPPING_PORTIONS=12;
const toppingText=formatTopping;
function currentVariant(){return current?.variants.find(x=>x.size===$('size').value);}
function updateItemTotal(){
  const v=currentVariant();
  const qty=Number($('quantity').value);
  const sum=v ? v.unit_price+v.toppings.reduce((n,t)=>n+t.price*(toppingParts.get(t.id)||0),0) : 0;
  $('selected-total').textContent=money(sum*(Number.isInteger(qty)&&qty>=1&&qty<=99?qty:0));
  const all=[...toppingParts.values()].reduce((n,x)=>n+x,0);
  $('topping-summary').textContent=all?all+' phần/ly':'Thêm topping';
  for(const row of $('topping-list').querySelectorAll('.topping-row')){
    const p=toppingParts.get(row.dataset.id)||0;
    row.querySelector('output').value=String(p);
    row.querySelector('.topping-minus').disabled=p===0;
    row.querySelector('.topping-plus').disabled=all>=MAX_TOPPING_PORTIONS;
  }
}
function showVariant(){
  const v=currentVariant(), choices=v?.toppings||[];
  const allowed=new Set(choices.map(t=>t.id));
  for(const id of toppingParts.keys())if(!allowed.has(id))toppingParts.delete(id);
  $('topping-list').replaceChildren();
  $('extras').hidden=!choices.length;
  if(!choices.length)$('extras').open=false;
  for(const t of choices){
    const row=el('div','');row.className='topping-row';row.dataset.id=t.id;
    const name=el('div','');name.className='topping-label';name.append(el('strong',t.name),el('small','+'+money(t.price)+'/phần'));
    const box=el('div','');box.className='topping-count';
    const step=(delta)=>{
      const prior=toppingParts.get(t.id)||0;
      if(delta>0&&[...toppingParts.values()].reduce((n,x)=>n+x,0)>=MAX_TOPPING_PORTIONS)return;
      toppingParts.set(t.id,Math.max(0,prior+delta));updateItemTotal();
    };
    const less=button('−',()=>step(-1)),more=button('+',()=>step(1)),count=el('output','0');
    less.className='topping-minus';more.className='topping-plus';
    less.setAttribute('aria-label','Bớt '+t.name);more.setAttribute('aria-label','Thêm '+t.name);
    count.setAttribute('aria-label','Số phần '+t.name);
    box.append(less,count,more);row.append(name,box);$('topping-list').append(row);
  }
  updateItemTotal();
}
let toastTimer;
function cartToast(qty,label){
  const node=$('cart-toast');
  clearTimeout(toastTimer);
  node.textContent='Đã thêm '+qty+' × '+label;
  node.classList.add('on');
  toastTimer=setTimeout(()=>{node.classList.remove('on');node.textContent='';},2400);
}
function changeQty(delta){
  const input=$('quantity');
  const n=Number.parseInt(input.value,10);
  input.value=String(Math.max(1,Math.min(99,(Number.isFinite(n)?n:1)+delta)));updateItemTotal();
}
function openCart(focusPayment){
  const dialog=$('cart-panel');
  $('checkout-status').textContent='';
  if(!dialog.open)dialog.showModal();
  if(focusPayment){if(pending)$('pay').focus();else $('cash').focus();}
  else $('close-cart').focus();
}
function openProduct(g){
  if(pending||busy||!branch)return;
  $('extras').open=false;
  current=g;toppingParts=new Map();$('pick-name').textContent=g.label;$('note').value='';$('quantity').value='1';
  const available=g.variants.filter(v=>v.available);
  const originalDefault=available[0]?.size;
  const order={M:0,L:1,'1L':2,'1000ML':2};
  const sizeRank=s=>Object.hasOwn(order,s.toUpperCase())?order[s.toUpperCase()]:3;
  const displaySize=s=>['1L','1000ML'].includes(s.toUpperCase())?'1 lít':s;
  available.sort((a,b)=>sizeRank(a.size)-sizeRank(b.size));
  $('size').replaceChildren(...available.map(v=>new Option(displaySize(v.size),v.size)));
  if(originalDefault)$('size').value=originalDefault;
  const sizes=$('size-options');
  sizes.replaceChildren(...available.map(v=>{
    const control=button(v.size,()=>{
      $('size').value=v.size;
      for(const b of sizes.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.size===v.size));
      showVariant();
    });
    control.dataset.size=v.size;control.setAttribute('aria-pressed',String(v.size===$('size').value));
    control.setAttribute('aria-label','Size '+displaySize(v.size)+' · '+money(v.unit_price));
    control.replaceChildren(el('strong',displaySize(v.size)),el('small',money(v.unit_price)));
    return control;
  }));
  showVariant();$('pick').showModal();
}
async function loadBranch(id){
  const version=++epoch;branch=id;groups=[];cart=[];pending=null;category='';photoCache=new Map();renderCategories();$('receipt').hidden=true;$('cash').value='';
  if(!id){renderCart();renderProducts();return;}
  const saved=readSaved();cart=saved.cart;pending=saved.pending;
  if(pending)$('cash').value=String(pending.p_received);
  renderCart();renderProducts();tell('Đang mở danh mục thử…');
  try{
    const r=await sb.rpc('coffee_pos_catalog_v1',{p_branch:id});
    if(epoch!==version)return;
    if(r.error)throw Error('catalog');
    groups=cleanCatalog(r.data);
    renderCategories();
    renderProducts();
    tell(pending?'Có yêu cầu đang chờ đối chiếu. Bấm kiểm tra lại để tránh tạo đơn trùng.':'Chỉ dùng món và tiền mẫu. Không nhận tiền thật tại màn hình này.');
  }catch{
    if(epoch===version)tell('Chưa đọc được danh mục thử của chi nhánh này.',true);
  }
}
function receiptImage(r){
  const canvas=document.createElement('canvas'), ctx=canvas.getContext('2d');
  if(!ctx||!Array.isArray(r.items)||r.items.length>50)throw Error('receipt image');
  const w=660, margin=36, labelMax=405;
  function lines(str,max){
    const result=[];let line='';
    for(const c of String(str??'')){
      if(line&&ctx.measureText(line+c).width>max){result.push(line);line=c;}
      else line+=c;
    }
    if(line)result.push(line);return result;
  }
  ctx.font='600 25px system-ui';
  const list=r.items.map(i=>{
    ctx.font='600 25px system-ui';const title=lines(i.qty+' × '+i.name,labelMax);
    ctx.font='400 19px system-ui';const detail=lines([i.size,...(Array.isArray(i.toppings)&&i.toppings.length?i.toppings.map(t=>toppingText(t.name,t.quantity??1)):['Không topping']),i.note].filter(Boolean).join(' · '),labelMax);
    return {title,detail,amount:i.amount,h:Math.max(63,title.length*31+detail.length*25+18)};
  });
  canvas.width=w;canvas.height=365+list.reduce((n,x)=>n+x.h,0);
  ctx.fillStyle='#fffdf5';ctx.fillRect(0,0,w,canvas.height);
  ctx.fillStyle='#184733';ctx.fillRect(0,0,w,9);
  function write(s,x,y,weight=500,size=23,align='left',color='#183c2c'){
    ctx.font=weight+' '+size+'px system-ui';ctx.textAlign=align;ctx.fillStyle=color;ctx.fillText(String(s),x,y);
  }
  function divider(y){ctx.strokeStyle='#d4dfd4';ctx.beginPath();ctx.moveTo(margin,y);ctx.lineTo(w-margin,y);ctx.stroke();}
  write('MAGASIN COFFEE',margin,63,800,35);
  write('PHIẾU BÁN HÀNG THỬ',margin,100,700,22);
  const day=new Intl.DateTimeFormat('vi-VN',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Ho_Chi_Minh'});
  if(Number.isFinite(Date.parse(r.created_at)))write(day.format(new Date(r.created_at)),margin,140);
  write('Mã '+String(r.id).slice(-8).toUpperCase(),w-margin,140,650,20,'right');
  divider(163);let y=177;
  for(const row of list){
    row.title.forEach((line,i)=>write(line,margin,y+25+i*31,600,25));
    row.detail.forEach((line,i)=>write(line,margin,y+25+row.title.length*31+i*25,400,19,'left','#4f655a'));
    write(money(row.amount),w-margin,y+25,650,24,'right');y+=row.h;divider(y);
  }
  write('Tổng thanh toán',margin,y+48,750,27);
  write(money(r.total),w-margin,y+48,800,30,'right');
  write('Tiền khách đưa (thử)',margin,y+87);write(money(r.received),w-margin,y+87,650,24,'right');
  write('Tiền thối',margin,y+121);write(money(r.change),w-margin,y+121,650,24,'right');
  write('Chỉ kiểm thử · Không có giao dịch thật',margin,y+163,550,21,'left','#52675a');
  return canvas.toDataURL('image/png');
}
function saveReceipt(r){
  try{
    const a=document.createElement('a');
    a.href=receiptImage(r);a.download='MAGASIN-Coffee-Phieu-Thu-'+String(r.id).slice(-8)+'.png';
    document.body.append(a);a.click();a.remove();
  }catch{tell('Không xuất được ảnh phiếu. Đơn thử vẫn đã lưu.',true);}
}
function showReceipt(r){
  const node=$('receipt');
  node.replaceChildren(el('h3','Đã lưu phiếu thử'),el('p','Mã phiếu: '+r.id),
    el('p','Tổng: '+money(r.total)+' · Tiền thối: '+money(r.change)),button('Lưu ảnh phiếu thử',()=>saveReceipt(r)));
  node.hidden=false;
  node.scrollIntoView({block:'nearest'});
}
async function pay(e){
  e.preventDefault();if(busy||!branch||(!pending&&!cart.length))return;
  if(!pending){
    const n=Number($('cash').value);
    if(!Number.isSafeInteger(n)||n<total()){tell('Tiền khách đưa chưa đủ.',true);return;}
    pending={p_branch:branch,p_request:crypto.randomUUID(),
      p_lines:cart.map(x=>({sku:x.sku,size:x.size,qty:x.qty,toppings:x.toppings,note:x.note})),
      p_expected:total(),p_received:n};
    try{save();}catch{pending=null;tell('Không lưu được phiên thử. Chưa gửi đơn.',true);return;}
  }
  busy=true;renderCart();renderProducts();tell('Đang đối chiếu đơn thử…');
  try{
    const r=await sb.rpc('coffee_pos_checkout_cash_v1',pending);
    if(r.error){
      // Only known explicit transaction rejections allow changing the cart.
      const message=errors[r.error.message];
      if(message){pending=null;save();tell(message,true);}
      else tell('Chưa xác nhận đã lưu. Bấm kiểm tra lại; app sẽ dùng cùng mã yêu cầu.',true);
      return;
    }
    if(!r.data?.id||r.data.branch!==branch||r.data.total!==pending.p_expected||
       !Number.isSafeInteger(r.data.change)||r.data.change<0)
      throw Error('bad receipt');
    // Retain the same request on ambiguous failure to update local storage.
    const prev=pending, oldCart=cart;pending=null;cart=[];
    try{save();}catch(error){pending=prev;cart=oldCart;throw error;}
    $('cash').value='';showReceipt(r.data);tell('Đã lưu phiếu mẫu. Không có giao dịch thật.');
  } catch{
    tell('Chưa xác nhận xong. Bấm kiểm tra lại; app sẽ dùng cùng mã yêu cầu.',true);
  } finally{busy=false;renderCart();renderProducts();}
}
async function start(){
  try{
    const core=window.MAGASIN_CORE;
    sb=core?.supabase?.get();
    profile=await core.supabase.requireActive();
    const nav=$('staff-home-link');
    if(profile.role==='OWNER'){nav.href='/owner/';nav.textContent='Quản lý';}
    if(profile.role==='STORE_MANAGER'){nav.href='/manager/';nav.textContent='Quản lý';}
    const access=await resolveCoffeePosAccess({sb,profile,requestedView:'sell'});
    $('menu-link').hidden=!access.branches.some(b=>b.permissions.includes('MANAGE_MENU'));
    $('shift-link').hidden=!access.branches.some(b=>b.permissions.includes('CLOSE_SHIFT'));
    $('prep-link').hidden=!access.branches.some(b=>b.permissions.includes('PREPARE'));
    $('more-nav').hidden=['menu-link','shift-link','prep-link'].every(id=>$(id).hidden);
    const choices=access.branches.filter(b=>b.permissions.includes('SELL'));
    if(!choices.length){tell('Tài khoản chưa được cấp quyền bán hàng thử tại chi nhánh nào.',true);return;}
    $('branch').replaceChildren(new Option('Chọn chi nhánh',''),...choices.map(b=>new Option(b.name,b.branchId)));
    // Pending requests are returned to the original branch rather than losing the retry ID.
    const existing=choices.filter(b=>{try{return !!JSON.parse(sessionStorage.getItem('magasin-coffee-pos-v1:'+profile.id+':'+b.branchId)||'{}').pending;}catch{return false;}});
    const recentKey='magasin-coffee-pos-last-branch-v1:'+profile.id;
    let recent='';try{recent=sessionStorage.getItem(recentKey)||'';}catch{}
    $('branch').value=existing.length===1?existing[0].branchId:choices.length===1?choices[0].branchId:choices.some(b=>b.branchId===recent)?recent:'';
    $('sale').hidden=false;
    $('branch').addEventListener('change',()=>{
      const selected=$('branch').value;
      try{if(selected)sessionStorage.setItem(recentKey,selected);else sessionStorage.removeItem(recentKey);}catch{}
      loadBranch(selected);
    });
    $('search').addEventListener('input',renderProducts);
    $('open-cart').addEventListener('click',()=>openCart(false));
    $('open-payment').addEventListener('click',()=>openCart(true));
    $('close-cart').addEventListener('click',()=>$('cart-panel').close());
    $('cart-panel').addEventListener('cancel',e=>{if(busy)e.preventDefault();});
    $('less').addEventListener('click',()=>changeQty(-1));
    $('more').addEventListener('click',()=>changeQty(1));
    $('size').addEventListener('change',showVariant);
    $('quantity').addEventListener('input',updateItemTotal);
    $('cancel').addEventListener('click',()=>$('pick').close());
    $('configure').addEventListener('submit',e=>{
      e.preventDefault();if(pending||busy||!current)return;
      const v=current.variants.find(x=>x.size===$('size').value&&x.available);
      if(!v||cart.length>=50){tell('Giỏ đã đủ 50 dòng hoặc món không còn bán được.',true);return;}
      const qty=Number($('quantity').value);
      if(!Number.isInteger(qty)||qty<1||qty>99){$('quantity').reportValidity();return;}
      const ts=v.toppings.map(t=>({...t,parts:toppingParts.get(t.id)||0})).filter(t=>t.parts>0);
      cart.push({sku:v.sku,label:v.label,size:v.size,qty,note:$('note').value,
        unit:v.unit_price+ts.reduce((sum,t)=>sum+t.price*t.parts,0),toppings:ts.flatMap(t=>Array(t.parts).fill(t.id)),toppingNames:ts.map(t=>toppingText(t.name,t.parts))});
      save();$('pick').close();renderCart();cartToast(qty,v.label);
    });
    $('checkout').addEventListener('submit',pay);
    $('exact-cash').addEventListener('click',()=>{if(!busy&&!pending&&cart.length){$('cash').value=String(total());$('pay').focus();}});
    if($('branch').value)await loadBranch($('branch').value);else tell('Chọn chi nhánh để mở danh mục thử.');
  }catch{$('login').hidden=false;tell('Chưa xác minh được phiên đăng nhập. Anh đăng nhập trên WebApp MAGASIN Coffee trước.',true);}
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
