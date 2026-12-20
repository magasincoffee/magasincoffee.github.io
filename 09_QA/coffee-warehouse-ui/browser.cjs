const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createServer } = require('node:http');
const { readFile, mkdir } = require('node:fs/promises');
const { join } = require('node:path');
const files = new Map([['/','index.html'],['/start.mjs','start.mjs'],['/ui.mjs','ui.mjs'],['/ui.css','ui.css'],['/demo.mjs','demo.mjs']]);
(async()=>{
 const s=createServer(async(req,res)=>{const file=files.get(req.url);if(!file){res.statusCode=404;res.end();return;}res.setHeader('Content-Type',(file.endsWith('.mjs')?'text/javascript':file.endsWith('.css')?'text/css':'text/html')+'; charset=utf-8');res.end(await readFile(join(__dirname,file)));});
 await new Promise(ok=>s.listen(0,'127.0.0.1',ok));
 const origin='http://127.0.0.1:'+s.address().port;
 const browser=await chromium.launch();
 try{
 for(const width of [360,1280]){
  const ctx=await browser.newContext({viewport:{width,height:860}});
  await ctx.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
  const p=await ctx.newPage();p.on('pageerror',err=>console.error(err));await p.goto(origin);
  const button=name=>p.getByRole('button',{name,exact:true});
  const msg=()=>p.getByRole('status');
  const settle=async value=>await msg().getByText(value,{exact:true}).waitFor();
  const text=value=>p.getByText(value,{exact:true});
  const ingredient=(name)=>p.getByLabel(name,{exact:true});
  const layout=async()=>assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  await layout();
  await ingredient('Sữa (mẫu) · ml').fill('1000');await ingredient('Trân châu (mẫu) · g').fill('500');
  await button('Lưu nhập kho').click();await settle('Đã nhập kho tổng.');
  await button('Chuyển kho').click();await ingredient('Sữa (mẫu) · ml').fill('600');await ingredient('Trân châu (mẫu) · g').fill('200');
  await button('Xuất hàng').click();await settle('Đã xuất; chưa cộng vào kho nhận.');
  await text('Đang giao').waitFor();
  await p.getByLabel('Vai trò thử').selectOption('CN2');await button('Chuyển kho').click();
  assert.equal(await p.getByText('PX-001',{exact:false}).count(),0);
  await p.getByLabel('Vai trò thử').selectOption('CN1');await button('Chuyển kho').click();
  if(width===360 && process.env.WAREHOUSE_QA_IMAGES){await mkdir(process.env.WAREHOUSE_QA_IMAGES,{recursive:true});await p.screenshot({path:join(process.env.WAREHOUSE_QA_IMAGES,'nhan-hang-360.png'),fullPage:true});}
  await ingredient('Tốt · Sữa (mẫu)').fill('500');await ingredient('Hư · Sữa (mẫu)').fill('50');await ingredient('Tốt · Trân châu (mẫu)').fill('150');await ingredient('Hư · Trân châu (mẫu)').fill('20');
  await button('Xác nhận nhận hàng').click();await settle('Đã ghi nhận số tốt, hư và thiếu.');await p.getByText('tốt 500 · hư 50 · thiếu 50',{exact:false}).waitFor();
  await button('Thử đơn').click();await button('Xác nhận chuyển pha').click();await settle('Đã trừ tồn cho đơn chuyển pha.');
  await button('Xác nhận chuyển pha').click();await settle('Đơn đã ghi nhận, không trừ tồn lần hai.');
  await button('Hủy đơn mẫu').click();await settle('Đã ghi hủy theo tình trạng pha.');await text('Hủy trước pha · đã hoàn tồn').waitFor();
  await ingredient('Mã đơn mẫu').fill('DEMO-02');await ingredient('Size').selectOption('L');await ingredient('Phần trân châu mỗi ly').fill('2');
  await button('Xác nhận chuyển pha').click();await settle('Đã trừ tồn cho đơn chuyển pha.');await button('Báo đã pha').click();await settle('Đã xác nhận pha.');
  await button('Hủy đơn mẫu').click();await settle('Đã ghi hủy theo tình trạng pha.');await text('Hủy sau pha · hao hụt').waitFor();
  await button('Kiểm tồn').click();await ingredient('Sữa (mẫu) · ml').fill('290');await button('Lưu kiểm tồn').click();await settle('Đã lưu số đếm, chưa điều chỉnh tồn.');
  await text('Sữa (mẫu) · Sổ 300 · Đếm 290 · Lệch -10 ml').waitFor();await layout();
  await p.getByLabel('Vai trò thử').selectOption('OWNER');assert.equal(await p.getByLabel('Kho đang xem').locator('option').count(),5);
  if(width===1280 && process.env.WAREHOUSE_QA_IMAGES){await button('Kiểm tồn').click();await p.screenshot({path:join(process.env.WAREHOUSE_QA_IMAGES,'chu-kiem-ton-1280.png'),fullPage:true});}
  await ctx.close();
 }
 console.log('Warehouse browser: receiving, role scope, idempotent sale, both cancellation paths and variance on mobile and desktop passed.');
 }finally{await browser.close();await new Promise(ok=>s.close(ok));}
})().catch(err=>{console.error(err);process.exitCode=1});