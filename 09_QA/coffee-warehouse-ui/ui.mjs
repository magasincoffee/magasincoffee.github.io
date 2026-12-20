export async function mountWarehouse(api,{showTrialActions=false}={}){
const $=id=>document.getElementById(id);
const fmt=new Intl.NumberFormat('vi-VN'), dash=' — ';
let data,site='CENTRAL',tab='stock',busy=false;
const e=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const qty=value=>fmt.format(value);
const label=x=>data.items.find(i=>i.code===x)||{name:x,unit:''};
const siteName=x=>data.sites.find(s=>s.code===x)?.name||(x==='CENTRAL'?'Kho tổng':'Chi nhánh '+x.replace('CN',''));
const firstSite=()=>data.sites[0]?.code;
const status=(s,error=false)=>{$('notice').dataset.error=String(error);$('notice').textContent=s;};
const number=(name,label,value='',zero=false,optional=false)=>'<label>'+e(label)+'<input name="'+e(name)+'" type="number" inputmode="numeric" min="'+(zero?0:1)+'" step="1" max="10000000" '+(optional?'':'required')+' value="'+e(value)+'"></label>';
const opt=(value,name)=>'<option value="'+e(value)+'">'+e(name)+'</option>';
const list=(rows,fn)=>'<ul class="compact">'+rows.map(x=>'<li>'+fn(x)+'</li>').join('')+'</ul>';
const transferLabel=id=>String(id).length>16?'PX-'+String(id).slice(0,8).toUpperCase():id;
const goods=(sku,n)=>e(label(sku).name)+dash+qty(n)+' '+e(label(sku).unit);
const box=(title,inside)=>'<article class="card"><h3>'+title+'</h3>'+inside+'</article>';
const empty=s=>'<p class="muted">'+e(s)+'</p>';
const form=(op,title,contents,save,reference='')=>'<form data-op="'+e(op)+'" data-reference="'+e(reference)+'"><h3>'+e(title)+'</h3>'+contents+'<button type="submit">'+e(save)+'</button></form>';
const catalogInputs=(zero=false)=>'<div class="fields">'+data.items.map(i=>number('qty-'+i.code,i.name+' · '+i.unit,'',zero,true)).join('')+'</div>';
const stock=()=>'<h2>Tồn tại '+e(siteName(site))+'</h2><p class="muted">Chỉ tính hàng tốt đã nhận. Phiếu đang giao không cộng vào kho đích.</p><div class="tiles">'+data.balances.filter(b=>b.site===site).map(b=>'<article class="card"><span>'+e(label(b.sku).name)+'</span><strong>'+qty(b.qty)+' <small>'+e(label(b.sku).unit)+'</small></strong></article>').join('')+'</div>'+(site==='CENTRAL'&&data.role==='OWNER'?form('RECEIVE_CENTRAL','Nhập kho tổng',catalogInputs(),'Lưu nhập kho'):'');
function transfers(){
 const relevant=data.transfers.filter(t=>site==='CENTRAL'||t.branch===site);
 return '<h2>Chuyển kho</h2><p class="muted">Kho tổng xuất trước. Chi nhánh kiểm nhận riêng số tốt và số hư; hệ thống tự tính số thiếu.</p>'+
 (site==='CENTRAL'&&data.role==='OWNER'?form('DISPATCH_TRANSFER','Xuất từ kho tổng','<label>Kho nhận<select name="branch" aria-label="Kho nhận" required>'+data.sites.filter(s=>s.code!=='CENTRAL').map(s=>opt(s.code,s.name)).join('')+'</select></label>'+catalogInputs(),'Xuất hàng'):'')+
 (relevant.length?relevant.map(t=>{
  const info=list(t.lines,l=>goods(l.sku,l.qty)+(t.state==='RECEIVED'?' · tốt '+qty(l.good)+' · hư '+qty(l.damaged)+' · thiếu '+qty(l.missing):''));
  return box(e(transferLabel(t.id))+' · '+e(siteName(t.branch)),'<span class="badge '+(t.state==='RECEIVED'?'good':'warn')+'">'+(t.state==='RECEIVED'?'Đã nhận':'Đang giao')+'</span>'+info+
   (t.state==='IN_TRANSIT'&&site===t.branch?form('RECEIVE_TRANSFER','Kiểm nhận '+transferLabel(t.id),t.lines.map(l=>'<fieldset><legend>'+goods(l.sku,l.qty)+'</legend><div class="receipt">'+number('good-'+l.sku,'Tốt · '+label(l.sku).name,l.qty,true)+number('damaged-'+l.sku,'Hư · '+label(l.sku).name,0,true)+'</div></fieldset>').join(''),'Xác nhận nhận hàng',t.id):''));
 }).join(''):empty('Kho này chưa có phiếu chuyển.'));
}
function counts(){
 const records=data.counts.filter(c=>c.site===site);
 return '<h2>Kiểm tồn '+e(siteName(site))+'</h2><p class="muted">Nhập số đếm thực tế (có thể là 0). Ghi lại chênh lệch tại lúc đếm, không tự sửa tồn kho.</p>'+
 form('COUNT','Ghi sổ kiểm '+e(data.today),catalogInputs(true),'Lưu kiểm tồn')+
 (records.length?records.map(c=>box(e(c.date),list(c.lines,l=>e(label(l.sku).name)+' · Sổ '+qty(l.book)+' · Đếm '+qty(l.actual)+' · Lệch '+(l.difference>0?'+':'')+qty(l.difference)+' '+e(label(l.sku).unit)))).join(''):empty('Chưa ghi số đếm tại kho đang xem.'));
}
function recipes(){
 return '<h2>Định lượng mẫu</h2><p class="muted">Số minh họa, không phải công thức của quán. Định lượng tính trên một ly hoặc một phần topping, cùng đơn vị với kho.</p>'+
 (data.role==='OWNER'?form('SET_RECIPE','Sửa một định lượng','<div class="fields"><label>Loại<select name="kind" aria-label="Loại định lượng"><option value="SIZE">Size món</option><option value="TOPPING">Topping</option></select></label><label>Mã món / topping<input name="code" required maxlength="30" value="NUOC-MAU"></label><label>Size (bỏ trống nếu topping)<input name="size" maxlength="12" value="M"></label></div>'+catalogInputs(),'Lưu định lượng mẫu'):'')+
 data.recipes.map(r=>box(e(r.code+(r.size?' · '+r.size:'')),list(r.lines,l=>goods(l.sku,l.qty)))).join('');
}
function sales(){
 const names={CONFIRMED:'Chờ pha · đã trừ tồn',PREPARED:'Đã pha',RESTORED:'Hủy trước pha · đã hoàn tồn',WASTE:'Hủy sau pha · hao hụt'};
 if(site==='CENTRAL')return '<h2>Thử trừ tồn từ đơn</h2>'+empty('Chọn một chi nhánh để thử đơn; kho tổng không dùng cho bán hàng.');
 return '<h2>Thử trừ tồn từ đơn</h2><p class="muted">Xác nhận chuyển pha mới trừ tồn. Gửi lại cùng mã đơn không trừ lần hai. Đây không phải quầy bán thật.</p>'+
 form('DEMO_CONFIRM_SALE','Đơn nước mẫu','<div class="fields"><label>Mã đơn mẫu<input name="order" value="DEMO-01" required maxlength="30"></label><label>Size<select name="size" aria-label="Size"><option value="M">M</option><option value="L">L</option></select></label>'+number('cups','Số ly mẫu',1)+number('topping','Phần trân châu mỗi ly',1,true)+'</div>','Xác nhận chuyển pha')+
 data.sales.filter(s=>s.site===site).map(s=>box(e(s.reference),' <span class="badge">'+e(names[s.status])+'</span>'+list(s.lines,l=>goods(l.sku,l.qty))+
 (['CONFIRMED','PREPARED'].includes(s.status)?'<div class="actions">'+(s.status==='CONFIRMED'?'<button type="button" data-pos="DEMO_PREPARE" data-reference="'+e(s.reference)+'">Báo đã pha</button>':'')+'<button type="button" data-pos="DEMO_CANCEL" data-reference="'+e(s.reference)+'">Hủy đơn mẫu</button></div>':''))).join('');
}
function history(){
 const rows=data.events.filter(x=>x.site===site), losses=data.losses.filter(x=>x.site===site);
 const lossNames={TRANSFER_DAMAGED:'Hư khi nhận chuyển kho',TRANSFER_MISSING:'Thiếu khi nhận chuyển kho',POS_PREPARED_WASTE:'Hủy sau pha · hao hụt'};
 return '<h2>Nhật ký '+e(siteName(site))+'</h2>'+ (losses.length?box('Hao hụt hôm nay',list(losses,l=>e(lossNames[l.reason]||l.reason)+': '+goods(l.sku,l.qty))):'')+ (rows.length?rows.map(x=>box(e(x.type),'<p class="muted">'+e(x.reference||siteName(x.site))+'</p>'+list(x.rows,l=>goods(l.sku,l.qty)))).join(''):!losses.length?empty('Chưa có phát sinh tại kho đang xem.'):'');
}
function render(){
 if(!data.sites.some(s=>s.code===site))site=firstSite();
 $('site').innerHTML=data.sites.map(s=>opt(s.code,s.name)).join('');$('site').value=site;
 document.querySelectorAll('#nav button').forEach(b=>b.setAttribute('aria-current',String(b.dataset.tab===tab)));
 $('panel').innerHTML=({stock,transfer:transfers,count:counts,recipe:recipes,sale:sales,history})[tab]();
}
async function reload(){
 try{const incoming=await api.act('READ');data={events:[],losses:[],sales:[],...incoming};render();}
 catch(error){data=null;$('site').replaceChildren();$('panel').innerHTML=empty('Tài khoản không mở được kho này.');status(error.message,true);}
}
$('viewer').closest('label').hidden=!api.setViewer;
$('viewer').addEventListener('change',async evt=>{api.setViewer?.(evt.target.value);tab='stock';status('');await reload();});
document.querySelector('[data-tab="sale"]').hidden=!showTrialActions;
$('site').addEventListener('change',evt=>{if(data){site=evt.target.value;status('');render();}});
$('nav').addEventListener('click',evt=>{const b=evt.target.closest('[data-tab]');if(!b||!data)return;tab=b.dataset.tab;status('');render();});
const names={RECEIVE_CENTRAL:'Đã nhập kho tổng.',DISPATCH_TRANSFER:'Đã xuất; chưa cộng vào kho nhận.',RECEIVE_TRANSFER:'Đã ghi nhận số tốt, hư và thiếu.',COUNT:'Đã lưu số đếm, chưa điều chỉnh tồn.',SET_RECIPE:'Đã lưu định lượng mẫu.',DEMO_CONFIRM_SALE:'Đã trừ tồn cho đơn chuyển pha.',DEMO_PREPARE:'Đã xác nhận pha.',DEMO_CANCEL:'Đã ghi hủy theo tình trạng pha.'};
async function perform(op,p,control){
 if(busy)return;
 busy=true;if(control)control.disabled=true;
 try{const result=await api.act(op,{...p,request_id:crypto.randomUUID()});await reload();status(result.duplicate?'Đơn đã ghi nhận, không trừ tồn lần hai.':names[op]);}
 catch(error){status(error.message,true);}
 finally{busy=false;if(control)control.disabled=false;}
}
function formLines(d){
 return data.items.map(i=>({sku:i.code,qty:d.get('qty-'+i.code)})).filter(l=>l.qty!==null&&l.qty!=='').map(l=>({...l,qty:Number(l.qty)}));
}
$('panel').addEventListener('submit',async evt=>{
 evt.preventDefault();const form=evt.target,op=form.dataset.op,d=new FormData(form), ref=form.dataset.reference;
 let p;
 switch(op){
 case 'RECEIVE_CENTRAL':p={lines:formLines(d)};break;
 case 'DISPATCH_TRANSFER':p={branch:d.get('branch'),lines:formLines(d)};break;
 case 'RECEIVE_TRANSFER':p={transfer_id:ref,lines:data.transfers.find(x=>x.id===ref).lines.map(l=>({sku:l.sku,good:Number(d.get('good-'+l.sku)),damaged:Number(d.get('damaged-'+l.sku))}))};break;
 case 'COUNT':p={site,lines:formLines(d)};break;
 case 'SET_RECIPE':p={kind:d.get('kind'),code:d.get('code').trim().toUpperCase(),size:d.get('kind')==='TOPPING'?'':d.get('size').trim().toUpperCase(),lines:formLines(d)};break;
 case 'DEMO_CONFIRM_SALE':p={site,size:d.get('size'),reference:d.get('order').trim(),cups:Number(d.get('cups')),topping:Number(d.get('topping'))};break;
 default:return;
 }
 await perform(op,p,evt.submitter);
});
$('panel').addEventListener('click',async evt=>{const b=evt.target.closest('[data-pos]');if(b)await perform(b.dataset.pos,{reference:b.dataset.reference},b);});
await reload();
}
