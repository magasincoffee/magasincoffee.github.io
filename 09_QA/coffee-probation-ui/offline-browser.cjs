'use strict';
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {resolve}=require('node:path');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const ctx=await browser.newContext({offline:true,viewport:{width:360,height:800}});
  const page=await ctx.newPage(),external=[],errors=[];
  page.on('request',req=>{if(/^https?:/i.test(req.url()))external.push(req.url());});
  page.on('pageerror',err=>errors.push(err.message));
  await page.goto(pathToFileURL(resolve(process.argv[2])).href);
  await page.getByRole('heading',{name:'Theo dõi thử việc'}).waitFor();
  assert.equal(await page.getByRole('article').count(),2);
  await page.getByLabel('Xem theo vai trò').selectOption('hire');
  await page.getByRole('button',{name:'Báo hoàn thành: Bàn giao ca theo checklist'}).click();
  await page.getByText('Đã gửi người kèm xác nhận.',{exact:true}).waitFor();
  await page.getByLabel('Xem theo vai trò').selectOption('mentor');
  await page.getByRole('button',{name:'Xác nhận: Bàn giao ca theo checklist'}).click();
  await page.getByText('Đã xác nhận việc thực hành.',{exact:true}).waitFor();
  await page.getByLabel('Xem theo vai trò').selectOption('manager');
  await page.getByText('Việc thử và đánh giá',{exact:true}).click();
  assert.equal(await page.getByText('2/3 việc đã xác nhận',{exact:true}).isVisible(),true);
  await page.reload();
  await page.getByRole('heading',{name:'Theo dõi thử việc'}).waitFor();
  assert.equal(await page.getByRole('article').count(),2);
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  console.log('PASS: downloaded HTML opens offline from file://, local role flow and reset, no network assets.');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
