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
 rpc:async(name,args)=>{globalThis.__qaRpc.push({name,args});throw Error('Unexpected write: '+name);},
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
try{
 for(const width of [400,1440]){
   for(const role of ['ACCOUNTANT','OWNER','STAFF']){
     const p=await open(role,{width,height:900});
     if(role==='STAFF'){
       await p.locator('#denied').waitFor({state:'visible'});
       assert.equal(await p.locator('#app').isVisible(),false);
     }else{
       await p.locator('#app').waitFor({state:'visible'});
       await p.waitForURL(base+'/nhap-hang/');
       const ownerLinks=p.locator('[data-procurement-owner-links]');
       assert.equal(await ownerLinks.isVisible(),role==='OWNER');
       if(role==='ACCOUNTANT'){
         await p.locator('#magasinUiV2Shell').waitFor({state:'detached'});
         assert.equal(await p.getByRole('link',{name:/Tổng quan chủ cửa hàng|Việc cần chú ý/}).count(),0);
         await p.locator('#logoutBtn').waitFor({state:'visible'});
       }else{
         await p.locator('#magasinUiV2Shell').waitFor({state:'attached'});
         assert.equal(await ownerLinks.locator('a').count(),2);
       }
       for(const tab of ['orders','products','suppliers','payables','reports']){
         await p.locator('#nav button[data-tab="'+tab+'"]').click();
         await p.locator('#sec-'+tab+'.active').waitFor({state:'visible'});
       }
       assert.doesNotMatch(await p.locator('.owner-module-context').innerText(),/Canonical route|Accounting authority|Finance runtime/i);
     }
     assert.deepEqual(await p.evaluate(()=>globalThis.__qaRpc),[]);
     pass(role.toLowerCase()+'_'+width);
   }
 }
 assert.deepEqual(report.pageErrors??[],[]);
 console.log(JSON.stringify(report));
}finally{await ctx?.close();await browser.close();}
