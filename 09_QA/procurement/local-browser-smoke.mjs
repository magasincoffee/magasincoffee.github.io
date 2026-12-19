import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

// No credentials, real Supabase clients or external requests are available here.
const base = process.env.QA_BASE_URL || 'http://127.0.0.1:8765';
assert.equal(new URL(base).origin,'http://127.0.0.1:8765');
const out = process.env.QA_OUT || 'qa-artifacts';
fs.mkdirSync(out,{recursive:true});
const report = {status:'PASS', scope:'local route + fixture UI only, no real database', checks:[]};
const pass = name => report.checks.push(name);
const products = [
 {id:'p1',code:'NL001',name:'Sữa tươi',base_unit:'ml',category:'MATERIAL',status:'ACTIVE'},
 {id:'p2',code:'NL002',name:'Trà đen',base_unit:'g',category:'MATERIAL',status:'ACTIVE'}
];
const tables = {
 procurement_products: products,
 procurement_product_packages: [{id:'pkg1',product_id:'p1',label:'Thùng 12 chai',purchase_unit:'thùng',base_qty_per_unit:12000,status:'ACTIVE',is_default:true}],
 procurement_suppliers: [{id:'supplier1',code:'QA',name:'Nhà cung cấp giả lập',status:'ACTIVE',payment_terms_days:7}],
 v_procurement_product_price_context:[{product_id:'p1',reference_id:'ref1',source_price:18000,source_quantity:1,source_unit:'lít',reference_base_quantity:1000,base_unit:'ml'}]
};
function fixture(role){
 return `(()=>{globalThis.__qaRpc=[];globalThis.__qaMessages=[];
 const tables=${JSON.stringify(tables)};
 const sb={from(table){const data=tables[table]||[];const q={then(resolve){return Promise.resolve({data,error:null,count:0}).then(resolve)},single:async()=>({data:data[0]||null,error:null})};for(const key of ['select','order','gte','lte','neq','eq','in','limit','not'])q[key]=()=>q;return q;},
 rpc:async(name,args)=>{globalThis.__qaRpc.push({name,args});if(name!=='procurement_save_order_with_payment')throw Error('Unexpected write: '+name);return {data:{order_no:'QA-ONLY',total_amount:args.p_items.reduce((a,x)=>a+x.quantity*x.unit_price,0)},error:null};},
 auth:{signOut:async()=>{}}};
 globalThis.MAGASIN_CORE={supabase:{get:()=>sb,requireActive:async()=>({role:${JSON.stringify(role)},full_name:'QA only'}),getSession:async()=>({user:{id:'QA'}})},roles:{hasRole:(profile,roles)=>roles.includes(profile.role)},security:{escapeHtml:v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))},date:{dateKey:()=> '2026-12-19'},ui:{toast:(message,type)=>globalThis.__qaMessages.push({message,type})}};})();`;
}
const browser=await chromium.launch({headless:true});
let ctx;
async function open(role,viewport){
 if(ctx)await ctx.close();
 ctx=await browser.newContext({viewport,locale:'vi-VN',timezoneId:'Asia/Ho_Chi_Minh',serviceWorkers:'block'});
 await ctx.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.origin===base&&req.method()==='GET'){
     if(u.pathname.endsWith('/shared-core-v1.js'))return route.fulfill({contentType:'application/javascript',body:fixture(role)});
     if(/\/magasin-(ui-v2-shell|owner-drilldown-v1)\.js$/.test(u.pathname))return route.fulfill({contentType:'application/javascript',body:''});
     return route.continue();
   }
   if(u.origin==='https://cdn.jsdelivr.net'&&u.pathname==='/npm/@supabase/supabase-js@2')return route.fulfill({contentType:'application/javascript',body:''});
   return route.abort();
 });
 const page=await ctx.newPage();
 page.on('pageerror',e=>{report.pageErrors??=[];report.pageErrors.push(String(e))});
 await page.goto(base+'/nhap-hang/',{waitUntil:'domcontentloaded'});
 return page;
}
const value=async(p,s)=>p.locator(s).inputValue();
try{
 let p=await open('STAFF',{width:400,height:844});
 await p.locator('#denied:not(.hidden)').waitFor({state:'visible'});
 assert.match(await p.locator('#deniedText').innerText(),/chưa được cấp quyền/);
 assert.equal(await p.evaluate(()=>globalThis.__qaRpc.length),0);pass('staff_denied');
 p=await open('OWNER',{width:1440,height:1000});
 await p.locator('#app:not(.hidden)').waitFor({state:'visible'});
 for(const tab of ['orders','products','suppliers','payables','reports']){
   await p.click('#nav button[data-tab="'+tab+'"]');
   await p.locator('#sec-'+tab+'.active').waitFor({state:'visible'});
 }
 pass('owner_route_all_tabs');
 await p.click('#nav button[data-tab="orders"]');
 await p.click('#newOrderBtn');
 const rows=p.locator('.line-row'),a=rows.nth(0);
 await a.locator('.line-product').selectOption('p1');
 assert.equal(await a.locator('.line-package').inputValue(),'__REFERENCE__');
 assert.equal(await a.locator('.line-price').inputValue(),'18000');
 await a.locator('.line-qty').fill('2');
 assert.match(await a.locator('.line-base').innerText(),/2 lít/);
 assert.match(await a.locator('.line-total').innerText(),/36[.\s]?000/);
 await p.click('#addLineBtn');
 await p.fill('#lineProductFilter','Trà');
 assert.equal(await a.locator('.line-product').inputValue(),'p1');
 assert.equal(await a.locator('.line-qty').inputValue(),'2');
 assert.equal(await a.locator('.line-price').inputValue(),'18000');
 assert.equal(await a.locator('.line-package').inputValue(),'__REFERENCE__');
 pass('filter_preserves_existing_product_quantity_price_and_package');
 const b=rows.nth(1);
 await b.locator('.line-product').selectOption('p2');
 assert.equal(await b.locator('.line-price').inputValue(),'');
 await p.selectOption('#orderSupplier','supplier1');
 assert.equal(await value(p,'#orderDue'),'2026-12-26');
 await p.click('#saveOrderBtn');
 await p.locator('#orderValidation:not(.hidden)').waitFor({state:'visible'});
 assert.match(await p.locator('#orderValidation').innerText(),/nhập đơn giá theo hóa đơn/);
 assert.equal(await p.evaluate(()=>globalThis.__qaRpc.length),0);
 pass('blank_invoice_price_blocks_write');
 await b.locator('.line-price').fill('0');
 await p.click('#saveOrderBtn');
 await p.locator('#orderDialog').waitFor({state:'hidden'});
 let calls=await p.evaluate(()=>globalThis.__qaRpc);
 assert.equal(calls.length,1);
 assert.equal(calls[0].name,'procurement_save_order_with_payment');
 assert.equal(calls[0].args.p_payment.mode,'DEBT');
 assert.equal(calls[0].args.p_items.length,2);
 assert.equal(calls[0].args.p_items[0].product_id,'p1');
 assert.equal(calls[0].args.p_items[0].quantity,2);
 assert.equal(calls[0].args.p_items[0].base_qty_per_unit,1000);
 assert.equal(calls[0].args.p_items[1].unit_price,0);
 pass('explicit_zero_and_reference_conversion_atomic_debt_payload');
 await p.click('#newOrderBtn');
 assert.equal(await value(p,'#lineProductFilter'),'');
 pass('new_order_resets_previous_product_filter');
 await p.selectOption('#orderSupplier','supplier1');
 await p.selectOption('.line-product','p1');
 await p.selectOption('#orderPaymentMode','IMMEDIATE');
 await p.selectOption('#orderImmediateMethod','CASH');
 await p.click('#saveOrderBtn');await p.locator('#orderDialog').waitFor({state:'hidden'});
 calls=await p.evaluate(()=>globalThis.__qaRpc);
 assert.equal(calls.length,2);
 assert.deepEqual(calls[1].args.p_payment,{mode:'IMMEDIATE',payment_date:'2026-12-19',method:'CASH',reference:null,note:'Thanh toán ngay khi tạo đơn nhập'});
 pass('immediate_payment_uses_same_atomic_fixture_rpc');
 p=await open('ACCOUNTANT',{width:390,height:844});
 await p.locator('#app:not(.hidden)').waitFor({state:'visible'});
 await p.click('#newOrderBtn');
 await p.locator('#orderDialog[open]').waitFor();
 await p.selectOption('.line-product','p1');
 const bounds=await p.locator('#orderDialog').boundingBox();
 assert.ok(bounds&&bounds.width<=390+1,'dialog wider than viewport');
 assert.equal(await p.evaluate(()=>globalThis.__qaRpc.length),0);
 pass('accountant_mobile_can_open_entry_without_writes');
 await p.screenshot({path:path.join(out,'procurement-local-mobile.png'),fullPage:true});
 assert.deepEqual(report.pageErrors||[],[]);
}catch(e){report.status='FAIL';report.error=String(e.stack||e);process.exitCode=1;}
finally{await browser.close();fs.writeFileSync(path.join(out,'procurement-local-browser-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));}
