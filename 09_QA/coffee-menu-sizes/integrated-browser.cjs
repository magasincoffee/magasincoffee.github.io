'use strict';
// Real application routes inspect only a disposable local database. This fixture is not a deployable server.
const assert=require('node:assert/strict');
const {createServer}=require('node:http');
const {readFile,stat}=require('node:fs/promises');
const {resolve,extname}=require('node:path');
const {Pool}=require('pg');
const {chromium}=require('playwright');
const {randomUUID}=require('node:crypto');
const root=resolve(__dirname,'../..');
assert.equal(process.env.PGHOST,'127.0.0.1');
assert.equal(process.env.PGDATABASE,'coffee_pos_components_qa');
assert.equal(process.env.PGUSER,'postgres');
assert.equal(process.env.PGPORT,'5432');
const db=new Pool({max:8});
const CN=i=>'20000000-0000-0000-0000-'+String(i).padStart(12,'0');
const actors={
 OWNER:{id:'10000000-0000-0000-0000-000000000005',role:'OWNER',status:'ACTIVE'},
 MANAGER:{id:'10000000-0000-0000-0000-000000000004',role:'STORE_MANAGER',status:'ACTIVE'},
 STAFF:{id:'10000000-0000-0000-0000-000000000001',role:'STAFF',status:'ACTIVE'}
};
const rpc={
 coffee_pos_my_access_v1:[],
 coffee_pos_menu_sizes_v1:[['p_branch','uuid'],['p_op','text'],['p_payload','jsonb']],
 coffee_pos_menu_components_v1:[['p_branch','uuid'],['p_op','text'],['p_payload','jsonb']],
 coffee_pos_menu_manage_v1:[['p_branch','uuid'],['p_op','text'],['p_sku','text'],['p_size','text'],['p_label','text'],['p_group','text'],['p_price','bigint'],['p_available','boolean']],
 coffee_pos_catalog_v1:[['p_branch','uuid']],
 coffee_pos_menu_access_admin_v1:[['p_op','text'],['p_manager','uuid'],['p_allowed','boolean']],
 coffee_pos_photo_v1:[['p_branch','uuid'],['p_op','text'],['p_sku','text'],['p_jpeg','text']]
};
async function real(role,name,args={}){
 assert.ok(Object.hasOwn(rpc,name)&&Object.hasOwn(actors,role));
 const spec=rpc[name].filter(([arg])=>Object.hasOwn(args,arg));
 assert.deepEqual(Object.keys(args).sort(),spec.map(([k])=>k).sort());
 const params=spec.map(([k,t])=>t==='jsonb'?JSON.stringify(args[k]):args[k]);
 const sql=name==='coffee_pos_my_access_v1'?"select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) as data from public.coffee_pos_my_access_v1() t":'select public.'+name+'('+spec.map(([k,t],i)=>k+' => $'+(i+1)+'::'+t).join(',')+') as data';
 const client=await db.connect();
 try{
   await client.query('begin');
   await client.query('set local role authenticated');
   await client.query("select set_config('request.jwt.claim.sub',$1,true)",[actors[role].id]);
   const {rows}=await client.query(sql,params);
   await client.query('commit');
   return {data:rows[0].data};
 }catch(e){await client.query('rollback');return {error:{code:e.code,message:e.message}};}
 finally{client.release();}
}
const access=(role)=>`
 const profile=${JSON.stringify(actors[role])};
 const sb={from:(table)=>({select:()=>({order:async()=>table==='profiles'?{data:[]}:{error:{message:'fixture denied'}}})}),auth:{getUser:async()=>({data:{user:{id:profile.id}}})},rpc:async(name,args={})=>{
  return await (await fetch('/fixture/rpc/${role}',{method:'POST',credentials:'omit',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,args})})).json();
 }};
 window.MAGASIN_CORE={supabase:{requireActive:async()=>profile,get:()=>sb},roles:{hasRole:(p,r)=>r.includes(p.role)}};
`;
const mime={'.html':'text/html','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript'};
(async()=>{
 const before=(await db.query('select to_jsonb(t) as data from coffee_pos_native_v1.orders t order by id')).rows;
 const server=createServer(async(req,res)=>{
  try{
   const path=new URL(req.url,'http://127.0.0.1').pathname;
   const match=/^\/fixture\/rpc\/(OWNER|MANAGER|STAFF)$/.exec(path);
   if(match&&req.method==='POST'){
    let raw='';for await(const b of req){raw+=b;if(raw.length>80000)throw Error('too long');}
    const {name,args}=JSON.parse(raw);
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify(await real(match[1],name,args)));return;
   }
   const f=resolve(root,'.'+path+(path.endsWith('/')?'index.html':''));
   if(!f.startsWith(root+'/')||!(await stat(f)).isFile())throw Error('not found');
   res.setHeader('Content-Type',(mime[extname(f)]||'text/plain')+'; charset=utf-8');
   res.end(await readFile(f));
  }catch(e){res.statusCode=404;res.end('fixture denied');}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 let browser;
 try{
  browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  async function open(role,path,width=380){
   const context=await browser.newContext({viewport:{width,height:820}});
   await context.route('**/*',async handler=>{
    const url=new URL(handler.request().url());
    if(url.origin!==origin){
     if(url.hostname==='cdn.jsdelivr.net')return handler.fulfill({body:'',contentType:'text/javascript'});
     return handler.abort('blockedbyclient');
    }
    if(url.pathname==='/02_CORE/shared/shared-core-v1.js')
     return handler.fulfill({body:access(role),contentType:'text/javascript'});
    return handler.continue();
   });
   const page=await context.newPage();await page.goto(origin+path);return {context,page};
  }
  const menu='/pos/cai-menu/';
  const staff=await open('STAFF',menu);
  const denied=await open('MANAGER',menu);
  for(const x of [staff,denied]){
   await x.page.getByText('Tài khoản chưa có quyền sửa menu.',{exact:true}).waitFor();
   assert.equal(await x.page.locator('#menu-tabs').isVisible(),false);
   await x.context.close();
  }
  const owner=await open('OWNER',menu,1280);
  await owner.page.getByRole('tab',{name:'Món',exact:true}).waitFor();
  await owner.page.getByText('Menu chung 4 chi nhánh',{exact:true}).waitFor();
  assert.equal(await owner.page.locator('#menu-delegation').count(),0);
  const ap=await open('OWNER','/04_OWNER/Access/');
  await ap.page.locator('#menu-access-details summary').click();
  await ap.page.getByLabel(/Quản lý thử · Được sửa menu/).check();
  await ap.page.getByRole('button',{name:/Lưu quyền sửa menu của Quản lý thử/}).click();
  await ap.page.getByText('Đã cấp quyền sửa menu cho Quản lý thử.',{exact:true}).waitFor();
  const manager=await open('MANAGER',menu);
  const m=manager.page,d=m.locator('#component-edit');
  assert.equal(await m.locator('#menu-delegation').isVisible(),false);
  const tab=(name)=>m.getByRole('tab',{name,exact:true});
  await tab('Danh mục món').click();
  await m.getByRole('button',{name:'Thêm danh mục',exact:true}).click();
  await d.getByLabel('Tên danh mục',{exact:true}).fill('Món theo mùa');
  await d.getByRole('button',{name:'Lưu danh mục',exact:true}).click();
  await m.getByRole('heading',{name:'Món theo mùa',exact:true}).waitFor();
  await tab('Topping').click();
  await m.getByRole('button',{name:'Thêm topping',exact:true}).click();
  await d.getByLabel('Tên topping',{exact:true}).fill('Thạch dừa QA');
  await d.getByLabel('Giá mỗi phần (đ)',{exact:true}).fill('6500');
  await d.getByRole('button',{name:'Lưu topping',exact:true}).click();
  await m.getByRole('heading',{name:'Thạch dừa QA',exact:true}).waitFor();
  await tab('Món').click();
  const assertCategoryArrow=async(select)=>{
    await select.waitFor();
    const css=await select.evaluate(n=>{const s=getComputedStyle(n);return {bg:s.backgroundImage,padding:s.paddingRight,height:n.getBoundingClientRect().height}});
    assert.match(css.bg,/data:image\/svg/);
    assert.ok(parseFloat(css.padding)>=36&&css.height>=44);
  };
  await m.getByRole('button',{name:'Thêm món',exact:true}).click();
  const draftCategory=d.getByLabel('Danh mục món',{exact:true});
  await assertCategoryArrow(draftCategory);
  await draftCategory.selectOption({label:'Món theo mùa'});
  await draftCategory.press('Escape');
  await m.getByLabel('Tìm món',{exact:true}).fill('qa001');
  await m.getByRole('button',{name:'Sửa món Món thử 1',exact:true}).click();
  await assertCategoryArrow(d.getByLabel('Danh mục món',{exact:true}));
  await d.getByLabel('Tên món',{exact:true}).fill('Cà phê mùa hè QA');
  await d.getByLabel('Danh mục món',{exact:true}).selectOption({label:'Món theo mùa'});
  await d.getByRole('button',{name:'Lưu thông tin món',exact:true}).click();
  await m.getByRole('heading',{name:'Cà phê mùa hè QA',exact:true}).waitFor();
  await m.getByRole('tab',{name:'Size',exact:true}).click();
  await m.getByRole('button',{name:'Sửa L',exact:true}).click();
  await d.locator('#size-master-surcharge').fill('3000');
  await d.locator('#component-save').click();
  await m.getByText('+3.000 đ · Đang dùng',{exact:true}).waitFor();
  const old2=(await real('STAFF','coffee_pos_catalog_v1',{p_branch:CN(1)})).data.filter(x=>x.sku==='qa002');
  assert.deepEqual(old2.map(x=>[x.size,x.unit_price??x.price]).sort(),[['L',45000],['M',39000]]);
  await tab('Món').click();
  await m.getByLabel('Tìm món',{exact:true}).fill('qa001');
  await m.getByRole('button',{name:'Giá gốc & liên kết size cho Cà phê mùa hè QA',exact:true}).click();
  await d.locator('#size-product-base').fill('15000');
  for(const [code,suffix,expected] of [['M','0','15.000'],['L','3.000','18.000']]){
    const field=d.getByRole('group',{name:code+' · +'+suffix+' đ',exact:true});
    await field.getByLabel('Giữ giá riêng cho size này',{exact:true}).uncheck();
    await field.getByText('Giá bán: '+expected+' đ',{exact:true}).waitFor();
  }
  await d.getByRole('button',{name:'Lưu giá & liên kết',exact:true}).click();
  await d.waitFor({state:'hidden'});
  await m.reload();
  await m.getByLabel('Tìm món',{exact:true}).fill('qa001');
  await m.getByRole('button',{name:'Liên kết topping cho Cà phê mùa hè QA',exact:true}).click();
  assert.equal(await d.getByRole('checkbox',{checked:true}).count(),11);
  for(const entry of await d.locator('input[type=checkbox]').all())if(await entry.isChecked())await entry.uncheck();
  await d.getByRole('checkbox',{name:/Thạch dừa QA/}).check();
  await d.getByRole('button',{name:'Lưu liên kết',exact:true}).click();
  await m.getByText('1 topping liên kết',{exact:true}).waitFor();
  const expectedToppings=await real('OWNER','coffee_pos_menu_components_v1',{p_branch:CN(1),p_op:'READ'});
  const wanted=expectedToppings.data.toppings.find(t=>t.name==='Thạch dừa QA');
  assert.ok(wanted.id);
  for(let cn=1;cn<=4;cn++){
   const {data}=await real('STAFF','coffee_pos_catalog_v1',{p_branch:CN(cn)});
   const changed=data.filter(x=>x.sku==='qa001');
   assert.deepEqual(changed.map(x=>x.size).sort(),['L','M']);
   for(const x of changed){
    assert.equal(x.label,'Cà phê mùa hè QA');
    assert.equal(x.unit_price??x.price,x.size==='L'?18000:15000);
    assert.equal(x.group_name,'Món theo mùa');
    assert.deepEqual(x.toppings.map(t=>[t.id,t.price]),[[wanted.id,6500]]);
   }
   assert.equal(data.filter(x=>x.sku==='qa002').every(x=>x.toppings.length===11),true);
  }
  const cashier=await open('STAFF','/pos/');
  const s=cashier.page;
  await s.getByLabel('Chi nhánh',{exact:true}).selectOption(CN(4));
  await s.getByRole('button',{name:/Cà phê mùa hè QA/}).click();
  await s.getByRole('button',{name:'Size M · 15.000 đ',exact:true}).click();
  if(!await s.locator('#topping-list').isVisible())await s.locator('#topping-title').click();
  await s.getByRole('button',{name:'Thêm Thạch dừa QA',exact:true}).click();
  assert.equal(await s.locator('#selected-total').textContent(),'21.500 đ');
  assert.equal(await s.getByRole('button',{name:/Thêm Topping thử/}).count(),0);
  await tab('Topping').click();
  await m.getByRole('button',{name:'Sửa Thạch dừa QA',exact:true}).click();
  await d.getByLabel('Có bán topping',{exact:true}).uncheck();
  await d.getByRole('button',{name:'Lưu topping',exact:true}).click();
  await m.getByText(/1 món liên kết · Đã ngừng bán/).waitFor();
  const disabled=await real('STAFF','coffee_pos_catalog_v1',{p_branch:CN(4)});
  assert.equal(disabled.data.filter(v=>v.sku==='qa001').every(v=>v.toppings.length===0),true);
  const direct=await real('STAFF','coffee_pos_menu_components_v1',{p_branch:CN(1),p_op:'SET_PRODUCT_TOPPINGS',p_payload:{request_id:randomUUID(),sku:'qa001',topping_ids:[wanted.id]}});
  assert.equal(direct.error.message,'BRANCH_MENU_NOT_ALLOWED');
  const actual=(await db.query('select to_jsonb(t) as data from coffee_pos_native_v1.orders t order by id')).rows;
  assert.deepEqual(actual,before);
  await Promise.all([cashier.context.close(),manager.context.close(),owner.context.close(),ap.context.close()]);
  console.log('PASS exact browser→authenticated PostgreSQL menu; owner delegation, staff denial, four branches, sizes/toppings, catalog and history');
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>db.end());
