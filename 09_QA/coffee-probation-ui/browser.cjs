'use strict';
const { chromium }=require('playwright');
const { createServer }=require('node:http');
const { readFile }=require('node:fs/promises');
const { join }=require('node:path');
const assert=require('node:assert/strict');
const assets={'/':'index.html','/ui.css':'ui.css','/demo.mjs':'demo.mjs','/probation.mjs':'probation.mjs'};
const types={'index.html':'text/html','ui.css':'text/css','demo.mjs':'text/javascript','probation.mjs':'text/javascript'};
const server=createServer(async(req,res)=>{
 const path=assets[new URL(req.url,'http://127.0.0.1').pathname];
 if(!path){res.writeHead(404);res.end();return;}
 try{res.writeHead(200,{'Content-Type':types[path]+'; charset=utf-8'});res.end(await readFile(join(__dirname,path)));}
 catch{res.end();process.exitCode=1;}
});
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({headless:true});
 const errors=[],external=[];
 try{
  for(const width of [360,1280]){
   const page=await browser.newPage({viewport:{width,height:830}});
   page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/*',r=> {if(new URL(r.request().url()).origin!==origin){external.push(r.request().url());return r.abort();}return r.continue();});
   await page.goto(origin+'/');
   await page.getByRole('heading',{name:'Theo dõi thử việc'}).waitFor();
   assert.equal(await page.getByRole('article').count(),2);
   assert.equal(await page.getByText('Quá hạn',{exact:true}).isVisible(),true);
   const fit=await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth);
   assert.equal(fit,true,'phone layout cannot require horizontal scrolling');
   async function role(value){
    await page.getByLabel('Xem theo vai trò').selectOption(value);
    await page.getByRole('heading',{name:'Theo dõi thử việc'}).waitFor();
   }
   await page.getByLabel('Lọc theo chi nhánh').selectOption('cn2');
   await page.getByRole('heading',{name:'Vy · Nhân viên mẫu'}).waitFor();
   assert.equal(await page.getByRole('article').count(),1);
   await page.getByText('Việc thử và đánh giá',{exact:true}).click();
   await page.getByLabel('Kết quả duyệt').selectOption('PASS');
   await page.getByLabel('Ghi chú nội bộ').fill('Đã đối chiếu thực hành tại quầy.');
   await page.getByRole('button',{name:'Chốt kết quả thử việc'}).click();
   await page.getByText('Đã ghi nhận quyết định thử việc.',{exact:true}).waitFor();
   await page.getByText('Lịch sử cập nhật',{exact:true}).click();
   await page.getByText(/Chốt kết quả · Tài khoản/).waitFor();
   await role('manager');
   assert.equal(await page.getByText('Vy · Nhân viên mẫu').count(),0);
   await page.getByText('Giao lộ trình thử việc',{exact:true}).click();
   await page.getByLabel('Nhân viên thử việc').selectOption('new');
   await page.getByLabel('Người kèm',{exact:true}).selectOption('mentor');
   await page.getByLabel('Ngày đánh giá').fill(new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'}).format(new Date(Date.now()+5*864e5)));
   await page.getByRole('button',{name:'Giao lộ trình',exact:true}).click();
   await page.getByText('Đã giao lộ trình thử việc.',{exact:true}).waitFor();
   await page.getByRole('heading',{name:'Nam · Nhân viên mẫu'}).waitFor();
   await role('mentor');
   assert.equal(await page.getByLabel('Ghi chú nội bộ').count(),0);
   await page.getByRole('button',{name:'Yêu cầu làm lại: Lên một đơn mẫu'}).click();
   await page.getByText('Đã yêu cầu làm lại.',{exact:true}).waitFor();
   await role('hire');
   assert.equal(await page.getByRole('article').count(),1);
   assert.equal(await page.getByText('Cần làm lại',{exact:true}).isVisible(),true);
   assert.equal(await page.getByText('Lịch sử cập nhật',{exact:true}).count(),0);
   for(const label of ['Lên một đơn mẫu','Bàn giao ca theo checklist']){
    await page.getByRole('button',{name:'Báo hoàn thành: '+label}).click();
    await page.getByText('Đã gửi người kèm xác nhận.',{exact:true}).waitFor();
   }
   await role('mentor');
   for(const label of ['Lên một đơn mẫu','Bàn giao ca theo checklist']){
    await page.getByRole('button',{name:'Xác nhận: '+label}).click();
    await page.getByText('Đã xác nhận việc thực hành.',{exact:true}).waitFor();
   }
   await role('manager');
   let a=page.getByRole('article').filter({hasText:'Minh · Nhân viên mẫu'});
   await a.getByText('Việc thử và đánh giá',{exact:true}).click();
   await a.getByLabel('Kết quả đề xuất').selectOption('PASS');
   await a.getByLabel('Ghi chú nội bộ').fill('Minh đã hoàn thành cả ba việc.');
   await a.getByRole('button',{name:'Gửi chủ cửa hàng duyệt'}).click();
   await page.getByText('Đã gửi đề xuất cho chủ cửa hàng.',{exact:true}).waitFor();
   await role('owner');
   a=page.getByRole('article').filter({hasText:'Minh · Nhân viên mẫu'});
   await a.getByText('Việc thử và đánh giá',{exact:true}).click();
   await a.getByLabel('Kết quả duyệt').selectOption('PASS');
   await a.getByLabel('Ghi chú nội bộ').fill('Đã đối chiếu đề xuất.');
   await a.getByRole('button',{name:'Chốt kết quả thử việc'}).click();
   await page.getByText('Đã ghi nhận quyết định thử việc.',{exact:true}).waitFor();
   await role('hire');
   await page.getByText('Quyết định: Đạt thử việc',{exact:true}).waitFor();
   assert.equal(await page.getByText(/Đã đối chiếu đề xuất/).count(),0);
   assert.equal(await page.getByRole('button',{name:/Báo hoàn thành/}).count(),0);
   await page.reload();
   await page.getByRole('heading',{name:'Theo dõi thử việc'}).waitFor();
   assert.equal(await page.getByRole('article').count(),2);
   await page.close();
  }
  assert.deepEqual(errors,[]);
  assert.deepEqual(external,[]);
  console.log('PASS: phone and laptop; branch scope, assignment, redo, mentor verification, manager recommendation, owner decision/audit, employee note privacy; no external requests.');
 }finally{await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
