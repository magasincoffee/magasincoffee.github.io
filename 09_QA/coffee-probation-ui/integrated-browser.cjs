'use strict';
const { chromium }=require('playwright');
const { createServer }=require('node:http');
const { readFile, mkdir }=require('node:fs/promises');
const { execFile }=require('node:child_process');
const { join }=require('node:path');
const assert=require('node:assert/strict');
const localRepo=__dirname;
assert.equal(process.env.PGDATABASE,'coffee_probation_qa','test database only');
assert.equal(process.env.PGHOST,'127.0.0.1','loopback database only');
assert.equal(process.env.PGPORT,'5432','fixture postgres port only');
assert.equal(process.env.PGUSER,'postgres','fixture postgres bootstrap user');
const actors={owner:1,manager:2,manager2:3,hire:4,mentor:5,other:6,accountant:7};
const apiOps=new Set(['READ','READ_AUDIT','ASSIGN','READY','REVIEW_TASK','RECOMMEND','DECIDE']);
const actorId=actor=>'10000000-0000-0000-0000-'+String(actor).padStart(12,'0');
const calls=[];
const staticFiles={'/ui.css':['ui.css','text/css'],'/probation.mjs':['probation.mjs','text/javascript'],'/rpc-adapter.mjs':['rpc-adapter.mjs','text/javascript'],'/integrated-harness.mjs':['integrated-harness.mjs','text/javascript']};
const sql=String.raw`BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :'actor', true) AS claims \gset
SELECT public.coffee_probation_v1(:'op', :'payload'::jsonb);
COMMIT;
`;
function dbCall(actor,op,payload) {
 return new Promise((resolve,reject)=>{
  const p=execFile('psql',['-X','-qAt','-v','ON_ERROR_STOP=1','-v','actor='+actorId(actor),'-v','op='+op,'-v','payload='+JSON.stringify(payload)],{timeout:5000},(err,stdout)=>{
   if(err){reject(err);return;}
   try{resolve(JSON.parse(stdout));}catch(error){reject(error);}
  });
  p.stdin.end(sql);
 });
}
const server=createServer(async(req,res)=>{
 const url=new URL(req.url,'http://127.0.0.1');
 const json=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
 if(req.method==='POST'&&url.pathname.startsWith('/rpc/')){
  const role=url.pathname.slice(5);
  if(!Object.hasOwn(actors,role))return json(400,{error:'FIXTURE_ROLE'});
  let body='';
  try{
   for await(const chunk of req){
    body+=chunk; if(Buffer.byteLength(body)>8192){return json(400,{error:'FIXTURE_BODY'});}
   }
   const {name,args}=JSON.parse(body);const p=args?.p_payload;
   if(name!=='coffee_probation_v1'||!apiOps.has(args?.p_op)||!p||typeof p!=='object'||Array.isArray(p))return json(400,{error:'FIXTURE_INPUT'});
   const result=await dbCall(actors[role],args.p_op,p);
   calls.push([role,args.p_op,'ok']);return json(200,{data:result,error:null});
  }catch(e){
   console.error('Loopback RPC fixture rejected:',role,String(e?.stderr||e?.message||'unknown').split('\n').filter(line=>line.includes('ERROR')).map(line=>line.replace(/[^A-Z_ :]/g,'')).slice(0,1).join(' '));
   calls.push([role,'DENIED','error']);return json(403,{data:null,error:'FIXTURE_DB_REJECTED'});
  }
 }
 if(req.method==='GET'&&url.pathname==='/'){
  let source=await readFile(join(localRepo,'index.html'),'utf8');
  source=source.replace('./demo.mjs','./integrated-harness.mjs')
   .replace('Không kết nối tài khoản, không ghi dữ liệu WebApp.','Kiểm thử cơ sở dữ liệu riêng trên máy chạy kiểm thử; không ghi dữ liệu WebApp thật.')
   .replace('</select>','<option value="manager2">Quản lý CN 2</option><option value="other">Nhân viên khác</option><option value="accountant">Kế toán</option></select>');
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(source);return;
 }
 const asset=staticFiles[url.pathname];
 if(!asset||req.method!=='GET'){res.writeHead(404);res.end();return;}
 res.writeHead(200,{'Content-Type':asset[1]+'; charset=utf-8'});res.end(await readFile(join(localRepo,asset[0])));
});
const dateVN=offset=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'}).format(new Date(Date.now()+offset*864e5));
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({headless:true});
 const outside=[],errors=[];
 try{
  async function pageAt(width){
   const p=await browser.newPage({viewport:{width,height:880}});
   p.on('pageerror',error=>errors.push(error.message));
   await p.route('**/*',r=>{
    if(new URL(r.request().url()).origin!==origin){outside.push(r.request().url());return r.abort();}
    return r.continue();
   });
   await p.goto(origin+'/');await p.getByRole('heading',{name:'Theo dõi thử việc'}).waitFor();return p;
  }
  const p=await pageAt(360);
  const empty='Chưa có hồ sơ thử việc trong phạm vi này.';
  const next=async name=>{await p.getByLabel('Xem theo vai trò').selectOption(name);await p.getByRole('heading',{name:'Theo dõi thử việc'}).waitFor();};
  assert.equal(await p.getByLabel('Lọc theo chi nhánh').locator('option').count(),5,'owner sees four available stores');
  await p.getByText(empty).waitFor();
  await next('manager');
  await p.getByText('Giao lộ trình thử việc',{exact:true}).click();
  await p.getByLabel('Nhân viên thử việc').selectOption(actorId(4));
  await p.getByLabel('Người kèm',{exact:true}).selectOption(actorId(5));
  await p.getByLabel('Ngày đánh giá').fill(dateVN(10));
  await p.getByRole('button',{name:'Giao lộ trình',exact:true}).click();
  await p.getByText('Đã giao lộ trình thử việc.',{exact:true}).waitFor();
  const cId=await p.getByRole('article').getAttribute('data-case-id');
  await next('manager2');await p.getByText(empty).waitFor();
  await next('other');await p.getByText(empty).waitFor();
  await next('hire');
  const names=['Thực hành quy trình mở ca','Thực hành nhận order và kiểm tra phiếu','Thực hành vệ sinh và bàn giao cuối ca'];
  for(const name of names){
   await p.getByRole('button',{name:'Báo hoàn thành: '+name}).click();
   await p.getByText('Đã gửi người kèm xác nhận.',{exact:true}).waitFor();
  }
  await next('mentor');
  await p.getByRole('button',{name:'Yêu cầu làm lại: '+names[0]}).click();
  await p.getByText('Đã yêu cầu làm lại.',{exact:true}).waitFor();
  for(const name of names.slice(1)){
   await p.getByRole('button',{name:'Xác nhận: '+name}).click();
   await p.getByText('Đã xác nhận việc thực hành.',{exact:true}).waitFor();
  }
  await next('manager');
  await p.getByText('Việc thử và đánh giá',{exact:true}).click();
  await p.getByText('Chỉ chốt “Đạt” khi đã xác nhận mọi việc.',{exact:true}).waitFor();
  assert.equal(await p.getByLabel('Kết quả đề xuất').locator('option[value="PASS"]').evaluate(node=>node.disabled),true);
  await next('hire');
  await p.getByRole('button',{name:'Báo hoàn thành: '+names[0]}).click();
  await p.getByText('Đã gửi người kèm xác nhận.',{exact:true}).waitFor();
  await next('mentor');
  await p.getByRole('button',{name:'Xác nhận: '+names[0]}).click();
  await p.getByText('Đã xác nhận việc thực hành.',{exact:true}).waitFor();
  await next('manager');
  await p.getByText('Việc thử và đánh giá',{exact:true}).click();
  await p.getByLabel('Kết quả đề xuất').selectOption('PASS');
  await p.getByLabel('Ghi chú nội bộ').fill('Đã thử đủ việc; ghi chú nội bộ mẫu 01.');
  await p.getByRole('button',{name:'Gửi chủ cửa hàng duyệt'}).click();
  await p.getByText('Đã gửi đề xuất cho chủ cửa hàng.',{exact:true}).waitFor();
  await next('owner');
  await p.getByText('Việc thử và đánh giá',{exact:true}).click();
  await p.getByText(/ghi chú nội bộ mẫu 01/).waitFor();
  await p.getByLabel('Kết quả duyệt').selectOption('PASS');
  await p.getByLabel('Ghi chú nội bộ').fill('Quyết định nội bộ mẫu 02.');
  await p.getByRole('button',{name:'Chốt kết quả thử việc'}).click();
  await p.getByText('Đã ghi nhận quyết định thử việc.',{exact:true}).waitFor();
  await p.getByText('Lịch sử cập nhật',{exact:true}).click();
  await p.getByText(/Chốt kết quả · Tài khoản/).waitFor();
  assert.equal(await p.getByText(/Giao lộ trình · Quản lý hoặc chủ cửa hàng/).count(),1);
  await next('hire');
  await p.getByText('Quyết định: Đạt thử việc',{exact:true}).waitFor();
  assert.equal(await p.getByText(/mẫu 0[12]/).count(),0);
  await next('mentor');await p.getByText(empty).waitFor();
  const denied=await p.evaluate(async case_id=>{
   const a=await fetch('/rpc/manager2',{method:'POST',body:JSON.stringify({name:'coffee_probation_v1',args:{p_op:'READ_AUDIT',p_payload:{case_id}}})});
   return a.status;
  },cId);assert.equal(denied,403);
  const deniedRole=await p.evaluate(async ()=>{
   const a=await fetch('/rpc/accountant',{method:'POST',body:JSON.stringify({name:'coffee_probation_v1',args:{p_op:'READ',p_payload:{}}})});
   return a.status;
  });assert.equal(deniedRole,403);
  const desktop=await pageAt(1280);
  await desktop.getByText('Đã có quyết định',{exact:true}).waitFor();
  assert.equal(await desktop.getByRole('article').count(),1,'persisted decision survives a fresh browser context');
  assert.equal(await desktop.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if(process.env.PROBATION_SCREENSHOTS){
   const out=process.env.PROBATION_SCREENSHOTS;await mkdir(out,{recursive:true});
   await desktop.screenshot({path:join(out,'owner-desktop.png'),fullPage:true});
   await next('hire');await p.getByText('Quyết định: Đạt thử việc',{exact:true}).waitFor();
   await p.screenshot({path:join(out,'staff-mobile.png'),fullPage:true});
  }
  for(const op of ['ASSIGN','READY','REVIEW_TASK','RECOMMEND','DECIDE','READ_AUDIT'])assert.equal(calls.some(x=>x[1]===op&&x[2]==='ok'),true,op);
  assert.deepEqual(outside,[]);assert.deepEqual(errors,[]);
  console.log('PASS: browser -> authenticated RPC adapter -> loopback PostgreSQL 17; all role transitions, cross-branch denial, accountant denial, confidential notes, append-only history and persisted decision.');
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
