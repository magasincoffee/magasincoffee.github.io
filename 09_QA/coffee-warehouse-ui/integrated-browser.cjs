const assert=require('node:assert/strict'), {chromium}=require('playwright'),{createServer}=require('node:http'),{randomUUID}=require('node:crypto'),{readFile,mkdir}=require('node:fs/promises'),{join}=require('node:path'),{spawnSync}=require('node:child_process');
if(process.env.PGHOST!=='127.0.0.1'||process.env.PGDATABASE!=='coffee_inventory_qa'||process.env.PGUSER!=='postgres'||process.env.PGPASSWORD!=='fixture')throw Error('Local disposable fixture only');
const pgenv={PATH:process.env.PATH,PGHOST:'127.0.0.1',PGPORT:'5432',PGDATABASE:'coffee_inventory_qa',PGUSER:'postgres',PGPASSWORD:'fixture'};
const ids={OWNER:'10000000-0000-0000-0000-000000000001',CN1:'10000000-0000-0000-0000-000000000002',CN2:'10000000-0000-0000-0000-000000000003',ACCOUNTANT:'10000000-0000-0000-0000-000000000004'};
const names=new Set(['READ','RECEIVE_CENTRAL','DISPATCH_TRANSFER','RECEIVE_TRANSFER','COUNT','SET_RECIPE']);
const jsonSql=value=>"convert_from(decode('"+Buffer.from(JSON.stringify(value),'utf8').toString('hex')+"','hex'),'UTF8')::jsonb";
const literal=value=>"'"+String(value).replaceAll("'","''")+"'";
function psql(query) {
 const run=spawnSync('psql',['-XqAt','-v','ON_ERROR_STOP=1'],{input:query,encoding:'utf8',env:pgenv,timeout:6000});
 if(run.error||run.status!==0)throw Error(run.stderr?.trim().split('\n')[0]||'Fixture query failed.');
 return JSON.parse(run.stdout.trim().split('\n').at(-1));
}
function rpc(role,body){
 const {name,args} = body;
 if(!ids[role]||name!=='coffee_inventory_trial_v1'||!names.has(args?.p_op))throw Error('Fixture operation denied');
 return psql(`begin; set local role authenticated; set local request.jwt.claim.sub = ${literal(ids[role])};
 select public.coffee_inventory_trial_v1(${literal(args.p_op)},${jsonSql(args.p_payload||{})});
 commit;`);
}
const orders=new Map(), states={CONFIRMED:'CONFIRMED',PREPARED:'PREPARED',CANCELLED_RESTORED:'RESTORED',CANCELLED_WASTE:'WASTE'};
const sales=(role)=>[...orders.values()].filter(s=>s.status&&(role==='OWNER'||s.site===role));
function fixturePos(role,{op,payload:p}){
 if(!['OWNER','CN1','CN2'].includes(role)||!['DEMO_CONFIRM_SALE','DEMO_PREPARE','DEMO_CANCEL'].includes(op)
 || !/^DEMO-[0-9]{2}$/.test(p?.reference||''))throw Error('Fixture POS operation denied');
 const current=orders.get(p.reference);
 const site=op==='DEMO_CONFIRM_SALE'?p.site:current?.site;
 if(!['CN1','CN2'].includes(site)||(role!=='OWNER'&&site!==role))throw Error('Fixture POS branch denied');
 let tenantEvent, data, operation, duplicate=false, row=current;
 if(op==='DEMO_CONFIRM_SALE'){
  if(!['M','L'].includes(p.size)||!Number.isInteger(p.cups)||p.cups<1||p.cups>5||!Number.isInteger(p.topping)||p.topping<0||p.topping>3)throw Error('Fixture POS values denied');
  if(current&&(p.size!==current.size||p.cups!==current.cups||p.topping!==current.topping||site!==current.site))throw Error('Fixture order collision');
  duplicate=!!current;row=current||{id:randomUUID(),confirmEvent:randomUUID(),site,reference:p.reference,size:p.size,cups:p.cups,topping:p.topping,lines:[]};
  tenantEvent=row.confirmEvent;operation='POS_CONFIRMED';
  data={order_id:row.id,branch:site,items:[{code:'NUOC-MAU',size:p.size,qty:p.cups,toppings:p.topping?[{code:'TRAN-CHAU',qty_per_item:p.topping}]:[]}]};
 }else{
  tenantEvent=randomUUID();operation=op==='DEMO_PREPARE'?'POS_PREPARED':'POS_CANCELLED';data={order_id:row.id,branch:site};
 }
 // Browser cannot call this function as authenticated. CI-only trusted bridge,
 // exposed solely on loopback and never exported to the offline package.
 const result=psql(`select coffee_inventory_trial.pos(${literal(tenantEvent)}::uuid,${literal(operation)},${jsonSql(data)});`);
 if(!duplicate){row.status=states[result.state];row.lines=psql(`select coalesce(json_agg(json_build_object('sku',sku,'qty',qty)),'[]') from coffee_inventory_trial.pos_usage where order_id=${literal(row.id)}::uuid;`);orders.set(row.reference,row);}
 return {ok:true,duplicate};
}
const files={'/':'index.html','/ui.mjs':'ui.mjs','/ui.css':'ui.css','/rpc-adapter.mjs':'rpc-adapter.mjs','/integrated-harness.mjs':'integrated-harness.mjs'};
(async()=>{
 let origin;
 const server=createServer(async(req,res)=>{
  try{
   if(req.method==='POST'){
    const parts=req.url.match(/^\/fixture\/(OWNER|CN1|CN2|ACCOUNTANT)\/(rpc|pos|sales)$/);
    if(!parts||req.headers.origin!==origin){res.writeHead(403).end();return;}
    let raw='';for await (const chunk of req){raw+=String(chunk);if(raw.length>20000)throw Error('Fixture request too large');}
    const request=JSON.parse(raw), mode=parts[2], role=parts[1];
    const data=mode==='rpc'?rpc(role,request):mode==='pos'?fixturePos(role,request):sales(role);
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify({data,error:null}));return;
   }
   const path=files[req.url];if(req.method!=='GET'||!path){res.writeHead(404).end();return;}
   res.setHeader('Content-Type',(path.endsWith('.mjs')?'text/javascript':path.endsWith('.css')?'text/css':'text/html')+'; charset=utf-8');
   const code=await readFile(join(__dirname,path),'utf8');
   res.end(path==='index.html'?code.replace('./start.mjs','./integrated-harness.mjs').replace('</select></label></header>','<option value="ACCOUNTANT">Kế toán thử</option></select></label></header>').replace('Không ghi vào quầy bán, Supabase hay Sapo. Tải lại sẽ xóa phiên thử.','Môi trường thử PostgreSQL riêng, không kết nối chính thức.'):code);
  }catch(error){console.log('Synthetic fixture request error:',req.url,error.message);if(!res.headersSent)res.setHeader('Content-Type','application/json');res.end(JSON.stringify({data:null,error:error.message}));}
 });
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch();
 try{
  const ctx=await browser.newContext({viewport:{width:390,height:850}});
  await ctx.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
  const p=await ctx.newPage(), failures=[];p.on('pageerror',err=>failures.push(err.message));await p.goto(origin);
  const b=name=>p.getByRole('button',{name,exact:true}), label=name=>p.getByLabel(name,{exact:true}), t=name=>p.getByText(name,{exact:true});
  const waitMsg=async msg=>{try{await p.waitForFunction(v=>document.querySelector('#notice')?.textContent===v,msg,{timeout:5000});}catch(error){console.error('Expected status:',msg,'actual:',await p.locator('#notice').innerText(),'page errors:',failures,'receipt events:',await p.evaluate(()=>window.__testReceiptEvents),'fields:',await p.locator('form input').evaluateAll(xs=>xs.map(x=>[x.name,x.value,x.validity.valid,x.validationMessage])));throw error;}};
  const role=mode=>label('Vai trò thử').selectOption(mode);
  const screenshot=async name=>{if(process.env.WAREHOUSE_QA_IMAGES){await mkdir(process.env.WAREHOUSE_QA_IMAGES,{recursive:true});await p.screenshot({path:join(process.env.WAREHOUSE_QA_IMAGES,name),fullPage:true});}};
  await label('Sữa · ml').fill('1000');await label('Trân châu · g').fill('600');await b('Lưu nhập kho').click();await waitMsg('Đã nhập kho tổng.');
  await b('Định lượng').click();
  await label('Sữa · ml').fill('150');await b('Lưu định lượng mẫu').click();await waitMsg('Đã lưu định lượng mẫu.');await t('NUOC-MAU · M').waitFor();
  await label('Size (bỏ trống nếu topping)').fill('L');await label('Sữa · ml').fill('200');await b('Lưu định lượng mẫu').click();await t('NUOC-MAU · L').waitFor();
  await label('Loại định lượng').selectOption('TOPPING');await label('Mã món / topping').fill('TRAN-CHAU');await label('Trân châu · g').fill('30');await b('Lưu định lượng mẫu').click();await t('TRAN-CHAU').waitFor();
  await b('Chuyển kho').click();await label('Sữa · ml').fill('600');await label('Trân châu · g').fill('200');await b('Xuất hàng').click();await waitMsg('Đã xuất; chưa cộng vào kho nhận.');await t('Đang giao').waitFor();
  let owner=rpc('OWNER',{name:'coffee_inventory_trial_v1',args:{p_op:'READ'}});assert.equal(owner.sites.length,5);assert.equal(owner.balances.find(l=>l.site==='CN1'&&l.sku==='MILK_ML').qty,0);
  assert.equal(rpc('CN2',{name:'coffee_inventory_trial_v1',args:{p_op:'READ'}}).transfers.length,0);
  assert.throws(()=>rpc('ACCOUNTANT',{name:'coffee_inventory_trial_v1',args:{p_op:'READ'}}));
  assert.throws(()=>rpc('CN2',{name:'coffee_inventory_trial_v1',args:{p_op:'RECEIVE_TRANSFER',p_payload:{request_id:randomUUID(),transfer_id:owner.transfers[0].id,lines:[{sku:'MILK_ML',good:550,damaged:50},{sku:'PEARL_G',good:200,damaged:0}]}}}));
  await role('ACCOUNTANT');await t('Tài khoản không mở được kho này.').waitFor();
  await role('CN2');await t('Tồn tại Chi nhánh 2').waitFor();await b('Chuyển kho').click();await t('Kho này chưa có phiếu chuyển.').waitFor();
  await role('CN1');await t('Tồn tại Chi nhánh 1').waitFor();await b('Chuyển kho').click();await t('Đang giao').waitFor();
  await label('Tốt · Sữa').fill('500');await label('Hư · Sữa').fill('50');
  await label('Tốt · Trân châu').fill('150');await label('Hư · Trân châu').fill('20');
  await p.evaluate(()=>{window.__testReceiptEvents=[];for(const name of ['click','submit','invalid'])document.addEventListener(name,event=>window.__testReceiptEvents.push([name,event.target.tagName,event.target.textContent.slice(0,30)]),true);});
  await b('Xác nhận nhận hàng').click();
  await waitMsg('Đã ghi nhận số tốt, hư và thiếu.');await p.getByText('tốt 500 · hư 50 · thiếu 50').waitFor();
  await screenshot('nhan-kho-chi-nhanh.png');
  await b('Thử đơn').click();await b('Xác nhận chuyển pha').click();await waitMsg('Đã trừ tồn cho đơn chuyển pha.');
  await b('Xác nhận chuyển pha').click();await waitMsg('Đơn đã ghi nhận, không trừ tồn lần hai.');
  await b('Hủy đơn mẫu').click();await t('Hủy trước pha · đã hoàn tồn').waitFor();
  await label('Mã đơn mẫu').fill('DEMO-02');await label('Size').selectOption('L');await label('Phần trân châu mỗi ly').fill('2');
  await b('Xác nhận chuyển pha').click();await waitMsg('Đã trừ tồn cho đơn chuyển pha.');await b('Báo đã pha').click();await waitMsg('Đã xác nhận pha.');
  await b('Hủy đơn mẫu').click();await t('Hủy sau pha · hao hụt').waitFor();
  await b('Kiểm tồn').click();await label('Sữa · ml').fill('290');await b('Lưu kiểm tồn').click();await t('Sữa · Sổ 300 · Đếm 290 · Lệch -10 ml').waitFor();
  await role('OWNER');await t('Tồn tại Chi nhánh 1').waitFor();assert.equal(await label('Kho đang xem').locator('option').count(),5);
  await p.setViewportSize({width:1280,height:850});await b('Kiểm tồn').click();await t('Sữa · Sổ 300 · Đếm 290 · Lệch -10 ml').waitFor();await screenshot('chu-xem-chenh-lech.png');
  await b('Nhật ký').click();await p.getByText('Hủy sau pha · hao hụt: Sữa — 200 ml',{exact:true}).waitFor();
  owner=rpc('OWNER',{name:'coffee_inventory_trial_v1',args:{p_op:'READ'}});
  assert.equal(owner.balances.find(l=>l.site==='CN1'&&l.sku==='MILK_ML').qty,300);
  assert.equal(owner.balances.find(l=>l.site==='CN2'&&l.sku==='MILK_ML').qty,0);
  assert.equal(owner.losses.find(l=>l.site==='CN1'&&l.sku==='MILK_ML'&&l.reason==='POS_PREPARED_WASTE').qty,200);
  assert.deepEqual(failures,[]);
  await ctx.close();
  console.log('Browser → adapter → local PG17 passed: scope, central/branch transfer, count, M/L+topping, replay, void restores, waste after preparation.');
 }finally{await browser.close();await new Promise(ok=>server.close(ok));}
})().catch(err=>{console.error(err);process.exitCode=1});