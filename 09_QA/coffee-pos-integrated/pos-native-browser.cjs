// Browser QA against the staged native POS. No real Supabase/Sapo calls.
const { chromium } = require('playwright');
const { createServer } = require('node:http');
const { readFile, stat } = require('node:fs/promises');
const assert = require('node:assert/strict');
const { join,resolve,extname }=require('node:path');
const root=resolve(process.env.QA_REPO_ROOT||join(__dirname,'../..'));
const actor='10000000-0000-0000-0000-000000000001',branch='20000000-0000-0000-0000-000000000001';
const fixture=(mode)=>`
  window.__requests=[];window.__stage='QUEUED';window.__shift=false;window.__menu=[];
  window.MAGASIN_CORE={roles:{hasRole:(p,allowed)=>allowed.includes(p.role)},supabase:{
   requireActive:async()=>{if(${JSON.stringify(mode)}==='signedout') throw Error('not signed in'); return {id:${JSON.stringify(actor)},role:${JSON.stringify(mode==='owner'?'OWNER':mode.startsWith('manager')?'STORE_MANAGER':'STAFF')},status:'ACTIVE'};},
   get:()=>({auth:{getUser:async()=>({data:{user:{id:${JSON.stringify(actor)}}}})},rpc:async(name,args)=>{
    if(name==='coffee_pos_my_access_v1') return {data:[{actor_id:${JSON.stringify(actor)},branch_id:${JSON.stringify(branch)},branch_name:'CN thử',permissions:${JSON.stringify(mode==="prepare"?["PREPARE"]:(mode==="manager"||mode==="owner")?["CLOSE_SHIFT","MANAGE_MENU"]:mode==="manager-seller"?["SELL","MANAGE_MENU"]:["SELL"])} },...(${JSON.stringify(mode==="multi")}? [{actor_id:${JSON.stringify(actor)},branch_id:"20000000-0000-0000-0000-000000000002",branch_name:"CN thứ hai",permissions:["SELL"]}]:[])]};
    if(name==='coffee_pos_catalog_v1'&&${JSON.stringify(mode)}==='manager-seller')return {data:JSON.parse(sessionStorage.getItem('test-menu')||'[]').map(r=>({...r,toppings:[]}))};
    if(name==='coffee_pos_catalog_v1')return {data:[{sku:'ts',label:'Trà sữa',size:'L',unit_price:45000,available:true,toppings:[{id:'pearl',name:'Trân châu',price:7000},...Array.from({length:10},(_,i)=>({id:'extra-'+i,name:'Topping '+i,price:5000}))]},...[["1L",55000],["M",39000]].map(([size,unit_price])=>({sku:'ts',label:'Trà sữa',size,unit_price,available:true,toppings:[{id:'pearl',name:'Trân châu',price:7000}]}))]};
    if(name==='coffee_pos_checkout_cash_v1'){window.__requests.push(args);if(window.__requests.length===1)throw Error('simulated lost response');return {data:{id:'TEST-001',branch:${JSON.stringify(branch)},total:52000,received:60000,change:8000,created_at:'2026-12-20T03:00:00Z',items:[{qty:1,name:'Trà sữa',size:'L',amount:52000,toppings:[{name:'Trân châu'}],note:'Ít đá'}]}};}
    if(name==='coffee_pos_prep_list_v1') return {data:{orders:window.__stage==='HANDED_OFF'?[]:[{order_id:'30000000-0000-0000-0000-000000000001',stage:window.__stage,created_at:'2026-12-20T03:00:00Z',items:[{name:'Trà sữa',size:'L',qty:1,toppings:['Trân châu'],note:'Ít đá'},{name:'Trà sữa',size:'L',qty:1,toppings:[],note:''},{name:'Trà sữa',size:'L',qty:1,toppings:['Trân châu ×2'],note:''}]}],overflow:false}};
    if(name==='coffee_pos_prep_step_v1'){if(args.p_expected!==window.__stage)throw Error('fixture stage');window.__stage=args.p_next;return {data:{stage:window.__stage}};}
    if(name==='coffee_pos_shift_v1'){
      const st={open:window.__shift,id:'80000000-0000-0000-0000-000000000001',opening_cash:200000,expected_cash:245000,sales:1};
      if(args.p_action==='OPEN'){if(args.p_amount!==200000) throw Error('BAD_OPEN');window.__shift=true;return {data:{...st,open:true}};}
      if(args.p_action==='CLOSE'){if(args.p_amount!==244000||args.p_note!=='Thử lệch') throw Error('BAD_CLOSE');window.__shift=false;return {data:{id:st.id,difference:-1000}};}
      return {data:st};
    }
    if(name==='coffee_pos_menu_manage_v1'){
      if(args.p_op==='SAVE'){window.__menu=[...window.__menu.filter(x=>x.sku!==args.p_sku||x.size!==args.p_size),{sku:args.p_sku,size:args.p_size,label:args.p_label,
        unit_price:args.p_price,group_name:args.p_group,available:args.p_available}];sessionStorage.setItem('test-menu',JSON.stringify(window.__menu));return {data:{saved:true}};}
      return {data:{items:window.__menu,overflow:false}};
    }
    if(name==='coffee_pos_photo_v1'){
      if(args.p_op==='SAVE'){if(typeof args.p_jpeg!=='string'||!args.p_jpeg.startsWith('/9j/'))throw Error('BAD_PHOTO');window.__menuPhoto=args.p_jpeg;return {data:{saved:true}};}
      const c=document.createElement('canvas');c.width=16;c.height=16;c.getContext('2d').fillRect(0,0,16,16);
      return {data:{jpeg:window.__menuPhoto||c.toDataURL('image/jpeg').split(',')[1]}};
    }
    throw Error('UNEXPECTED_RPC');
   }})
  }};
`;
const type={'.html':'text/html','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript'};
(async()=>{
 const server=createServer(async(req,res)=>{
  try{
   const path=new URL(req.url,'http://127.0.0.1').pathname;
   const file=resolve(root,'.'+path+(path.endsWith('/')?'index.html':''));
   if(!file.startsWith(root+'/')||!(await stat(file)).isFile())throw Error('file');
   res.setHeader('Content-Type',(type[extname(file)]||'text/plain')+'; charset=utf-8');
   res.end(await readFile(file));
  } catch{res.statusCode=404;res.end('not found');}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 const executablePath=process.env.CHROMIUM_PATH;
 let browser;
 try{
  browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:{}),args:['--no-sandbox']});
  async function make(mode,width,entry='/pos/') {
   const ctx=await browser.newContext({viewport:{width,height:780}});
   await ctx.route('**/*',async route=>{
    const u=new URL(route.request().url());
    if(u.origin!==origin){
      assert.equal(u.hostname,'cdn.jsdelivr.net');return route.fulfill({body:'',contentType:'text/javascript'});
    }
    if(u.pathname==='/menu-shell-fixture/')return route.fulfill({contentType:'text/html',body:`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/02_CORE/ui/magasin-ui-v2-shell.css"><script src="/02_CORE/shared/shared-core-v1.js"></script><script defer src="/02_CORE/ui/magasin-ui-v2-shell.js"></script></head><body data-magasin-shell-role="${mode==='owner'?'owner':'manager'}" data-magasin-shell-mode="standalone"><main id="overview"><h1>Tổng quan thử</h1></main></body></html>`});
    if(u.pathname==='/06_EMPLOYEE/runtime/employee-runtime-v1.html')return route.fulfill({body:'<!doctype html><title>Hồ sơ nhân viên thử</title><h1>Hôm nay</h1>',contentType:'text/html'});
    if(u.pathname==='/02_CORE/shared/shared-core-v1.js')return route.fulfill({body:fixture(mode),contentType:'text/javascript'});
    return route.continue();
   });
   const page=await ctx.newPage();await page.goto(origin+entry);return {ctx,page};
  }
  for(const [mode,width] of [['owner',1280],['manager',360],['manager-ungranted',1280]]){
   const {ctx,page}=await make(mode,width,'/menu-shell-fixture/');
   const entry=page.locator('[data-shell-key="coffee-menu"]');
   await entry.waitFor({state:'attached'});
   if(mode==='manager-ungranted'){
    await page.locator('[data-shell-key="coffee-menu"][data-permission-checked="true"]').waitFor({state:'attached'});
    assert.equal(await entry.isVisible(),false);
    assert.equal(await entry.getAttribute('hidden'),'');
    assert.equal(await page.locator('iframe.magasin-coffee-menu-frame').count(),0);
   }else{
    if(width<1024)await page.getByRole('button',{name:'Mở điều hướng',exact:true}).click();
    await entry.click();
    assert.equal(new URL(page.url()).pathname,'/menu-shell-fixture/');
    assert.equal(await entry.getAttribute('aria-current'),'page');
    const frame=page.frameLocator('.magasin-coffee-menu-frame');
    await frame.locator('#manage').waitFor();
    assert.equal(await frame.locator('body>header').isVisible(),false);
    assert.equal(await frame.locator('#menu-delegation').isVisible(),mode==='owner');
    assert.equal(await page.locator('#overview').evaluate(n=>n.inert),true);
    if(width<1024)await page.getByRole('button',{name:'Mở điều hướng',exact:true}).click();
    // Stop actual navigation on Owner; we are testing that the shell restores its previous pane before leaving.
    await page.evaluate(()=>window.MAGASIN_UI_V2_SHELL.role==='OWNER'&&document.querySelector('[data-shell-key="overview"]').addEventListener('click', e=>e.stopImmediatePropagation(),true));
    await page.locator('[data-shell-key="'+(mode==='owner'?'overview':'dashboard')+'"]').click();
    assert.equal(await page.locator('iframe.magasin-coffee-menu-frame').isVisible(),false);
    assert.equal(await page.locator('#overview').evaluate(n=>n.inert),false);
   }
   await ctx.close();
  }
  for(const width of [360,1280]){
   const {ctx,page}=await make('cashier',width);
   await page.locator('#products img:not([hidden])').first().waitFor();
   assert.equal(await page.getByLabel('Chi nhánh').isVisible(),true);
   await page.getByRole('button',{name:/Trà sữa/}).click();
   assert.deepEqual(await page.locator('#size-options button strong').allTextContents(),['M','L','1 lít']);
   await page.getByRole('button',{name:'Size M · 39.000 đ',exact:true}).click();
   assert.equal(await page.locator('#selected-total').textContent(),'39.000 đ');
   await page.getByRole('button',{name:'Size 1 lít · 55.000 đ',exact:true}).click();
   await page.getByRole('button',{name:'Tăng số lượng'}).click();
   assert.equal(await page.locator('#topping-list').isVisible(),false);
   await page.locator('#topping-title').click();
   await page.getByRole('button',{name:'Thêm Trân châu',exact:true}).click();
   assert.equal(await page.locator('#selected-total').textContent(),'124.000 đ');
   await page.getByRole('button',{name:'Quay lại'}).click();
   const category=page.getByRole('navigation',{name:'Nhóm món'});
   await category.getByRole('button',{name:'Khác'}).click();
   assert.equal(await category.getByRole('button',{name:'Khác'}).getAttribute('aria-pressed'),'true');
   const tile=page.getByRole('button',{name:/Trà sữa/});
   const geometry=await page.evaluate(()=>{
     const rail=document.querySelector('.category-rail').getBoundingClientRect();
     const tiles=document.querySelector('#products').getBoundingClientRect();
     const thumb=document.querySelector('.product-image').getBoundingClientRect();
     const dock=document.querySelector('.counter-dock');
     return {left:rail.right<=tiles.left,square:Math.abs(thumb.width-thumb.height)<2,
       cols:getComputedStyle(document.querySelector('#products')).gridTemplateColumns.split(' ').length,
       dock:getComputedStyle(dock).position==='fixed'&&Math.abs(dock.getBoundingClientRect().bottom-innerHeight)<2};
   });
   assert.deepEqual(geometry,{left:true,square:true,cols:2,dock:true});
   assert.equal(await page.getByRole('dialog',{name:'Giỏ hàng'}).count(),0);
   if(width===360){
     await tile.click();
     assert.equal(await page.locator('#topping-list').isVisible(),false);
     await page.locator('#topping-title').click();
     assert.equal(await page.locator('#topping-list .topping-row').count(),11);
     await page.getByRole('button',{name:'Thêm Trân châu',exact:true}).click();
     await page.getByRole('button',{name:'Tăng số lượng'}).click();
     await page.getByRole('button',{name:'Thêm vào giỏ'}).click();
     await page.getByText('Đã thêm 2 × Trà sữa').waitFor();
     assert.equal(await page.locator('#total').textContent(),'104.000 đ');
     assert.equal(await page.getByRole('dialog',{name:'Giỏ hàng'}).count(),0);
     await page.getByRole('button',{name:'Xem giỏ'}).click();
     await page.getByText('2 × Trà sữa · L').waitFor();
     await page.getByText('Trân châu: 1 phần/ly',{exact:true}).waitFor();
     await page.getByRole('button',{name:'Bỏ',exact:true}).click();
     await page.getByRole('button',{name:'Đóng',exact:true}).click();
     assert.equal(await page.locator('#total').textContent(),'0 đ');
   }
   await tile.click();
   await page.getByRole('button',{name:/Size L/}).click();
   await page.locator('#topping-title').click();
   await page.getByRole('button',{name:'Thêm Trân châu',exact:true}).click();
   await page.getByRole('button',{name:'Thêm Trân châu',exact:true}).click();
   assert.equal(await page.locator('#selected-total').textContent(),'59.000 đ');
   await page.getByRole('button',{name:'Bớt Trân châu',exact:true}).click();
   await page.locator('#topping-title').click();
   assert.equal(await page.locator('#topping-list').isVisible(),false);
   assert.equal(await page.locator('#topping-summary').textContent(),'1 phần/ly');
   await page.getByRole('button',{name:'Thêm vào giỏ'}).click();
   assert.equal(await page.locator('#total').textContent(),'52.000 đ');
   await page.getByRole('button',{name:'Thanh toán thử',exact:true}).click();
   assert.equal(await page.evaluate(()=>document.activeElement.id),'cash');
   await page.getByRole('button',{name:'Đủ tiền',exact:true}).click();
   assert.equal(await page.locator('#cash').inputValue(),'52000');
   await page.getByLabel(/Tiền khách đưa/).fill('60000');
   await page.getByRole('button',{name:'Lưu đơn tiền mặt thử'}).click();
   await page.getByRole('button',{name:'Kiểm tra lại đơn vừa gửi'}).click();
   await page.getByText('Tổng: 52.000 đ · Tiền thối: 8.000 đ').waitFor();
   const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Lưu ảnh phiếu thử'}).click()]);
   assert.match(download.suggestedFilename(),/\.png$/);
   const bytes=await readFile(await download.path());assert.equal(bytes.subarray(1,4).toString('ascii'),'PNG');
   const req=await page.evaluate(()=>window.__requests);
   assert.equal(req.length,2);assert.deepEqual(req[0],req[1]);assert.equal(req[0].p_branch,branch);
   assert.equal(req[0].p_lines[0].toppings[0],'pearl');
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
   await ctx.close();
  }
  for(const [mode,notice] of [['prepare','Tài khoản chưa được cấp quyền'],['signedout','Chưa xác minh được phiên']]){
   const {ctx,page}=await make(mode,360);await page.getByText(notice,{exact:false}).waitFor();
   assert.equal(await page.getByRole('button',{name:'Lưu đơn tiền mặt thử'}).count(),0);await ctx.close();
  }
  const sellerEntry=await make('multi',360,'/employee/');
  await sellerEntry.page.waitForURL(origin+'/pos/');
  await sellerEntry.page.getByLabel('Chi nhánh').selectOption({label:'CN thứ hai'});
  await sellerEntry.page.getByRole('button',{name:/Trà sữa/}).waitFor();
  await sellerEntry.page.getByRole('link',{name:'Nhân viên'}).click();
  const orderCta=sellerEntry.page.getByRole('link',{name:'Chuyển sang Order',exact:true});
  await orderCta.waitFor();
  assert.ok((await orderCta.boundingBox()).height>=42);
  await sellerEntry.page.frameLocator('#app').getByText('Hôm nay').waitFor();
  assert.equal(await sellerEntry.page.getByRole('link',{name:'Nhân viên',exact:true}).getAttribute('aria-current'),'page');
  await sellerEntry.page.getByRole('link',{name:'Chuyển sang Order',exact:true}).click();
  await sellerEntry.page.getByRole('button',{name:/Trà sữa/}).waitFor();
  assert.equal(await sellerEntry.page.getByLabel('Chi nhánh').inputValue(),'20000000-0000-0000-0000-000000000002');
  await sellerEntry.ctx.close();
  const prepEntry=await make('prepare',360,'/employee/');
  await prepEntry.page.waitForURL(origin+'/pos/pha-che/');
  assert.equal(await prepEntry.page.getByRole('link',{name:'Bán hàng'}).count(),0);
  await prepEntry.page.getByText('1 × Trà sữa · L · Trân châu: 1 phần/ly · Ít đá',{exact:true}).waitFor();
  await prepEntry.page.getByText('1 × Trà sữa · L · Không topping',{exact:true}).waitFor();
  await prepEntry.page.getByText('1 × Trà sữa · L · Trân châu: 2 phần/ly',{exact:true}).waitFor();
  await prepEntry.page.getByRole('button',{name:'Bắt đầu pha'}).click();
  await prepEntry.page.getByRole('button',{name:'Báo đã pha'}).click();
  await prepEntry.page.getByRole('button',{name:'Đã giao khách'}).click();
  await prepEntry.page.getByText('Chưa có đơn thử chờ pha.').waitFor();
  await prepEntry.ctx.close();
  const manager=await make('manager',360,'/pos/chot-ca/');
  await manager.page.getByLabel('Tiền đầu ca thử').fill('200000');
  await manager.page.getByRole('button',{name:'Mở ca thử'}).click();
  await manager.page.getByText(/Dự kiến trong quỹ: 245.000 đ/).waitFor();
  await manager.page.getByLabel('Tiền mặt thực đếm').fill('244000');
  await manager.page.getByLabel('Ghi chú chênh lệch').fill('Thử lệch');
  await manager.page.getByRole('checkbox',{name:'Tôi đã đếm tiền của ca thử.'}).check();
  await manager.page.getByRole('button',{name:'Chốt ca thử'}).click();
  await manager.page.getByText('Đã chốt ca thử · Chênh lệch: -1.000 đ').waitFor();
  await manager.ctx.close();
  const cashierShift=await make('cashier',360,'/pos/chot-ca/');
  await cashierShift.page.getByText('Tài khoản chưa có quyền mở/chốt ca thử.').waitFor();
  await cashierShift.ctx.close();
  const editor=await make('manager-seller',360,'/pos/cai-menu/');
  await editor.page.getByRole('button',{name:'Thêm món'}).click();
  await editor.page.getByLabel('Mã món').fill('tra-sua');
  await editor.page.getByLabel('Tên món').fill('Trà sữa thử');
  await editor.page.getByLabel('Nhóm món').fill('Trà sữa');
  await editor.page.getByLabel('Size',{exact:true}).fill('L');
  await editor.page.getByLabel('Giá (đ)').fill('45000');
  const png=await editor.page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=20;c.height=30;c.getContext('2d').fillRect(0,0,20,30);
    return c.toDataURL('image/png').split(',')[1];
  });
  await editor.page.locator('#image-file').setInputFiles({name:'photo-test.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await editor.page.getByAltText('Xem trước ảnh món').waitFor();
  await editor.page.getByRole('button',{name:'Lưu món thử'}).click();
  await editor.page.getByText('45.000 đ · Đang bán').waitFor();
  assert.equal(await editor.page.evaluate(()=>typeof window.__menuPhoto==='string'&&window.__menuPhoto.startsWith('/9j/')),true);
  for(const [name,price] of [['M','39000'],['1L','55000']]){
    await editor.page.getByRole('button',{name:'Thêm size',exact:true}).click();
    assert.equal(await editor.page.getByLabel('Mã món').inputValue(),'tra-sua');
    await editor.page.getByLabel('Size',{exact:true}).fill(name);
    await editor.page.getByLabel('Giá (đ)').fill(price);
    await editor.page.getByRole('button',{name:'Lưu món thử'}).click();
    await editor.page.getByText(Number(price).toLocaleString('vi-VN')+' đ · Đang bán',{exact:true}).waitFor();
  }
  assert.equal(await editor.page.locator('#items article').count(),1);
  assert.equal(await editor.page.locator('.menu-sizes li').count(),3);
  await editor.page.getByRole('button',{name:'Sửa size L của Trà sữa thử',exact:true}).click();
  await editor.page.getByLabel('Có bán').uncheck();
  await editor.page.getByRole('button',{name:'Lưu món thử'}).click();
  await editor.page.getByText('45.000 đ · Đã ẩn').waitFor();
  await editor.page.goto(origin+'/pos/');
  await editor.page.getByRole('button',{name:/Trà sữa thử/}).click();
  assert.deepEqual(await editor.page.locator('#size-options button strong').allTextContents(),['M','1 lít']);
  await editor.page.getByRole('button',{name:'Size 1 lít · 55.000 đ',exact:true}).click();
  assert.equal(await editor.page.locator('#selected-total').textContent(),'55.000 đ');
  await editor.ctx.close();
  const cashierMenu=await make('cashier',360,'/pos/cai-menu/');
  await cashierMenu.page.getByText('Tài khoản chưa có quyền sửa menu thử.').waitFor();
  await cashierMenu.ctx.close();
  console.log('PASS: native POS mobile and desktop, cash retry, prep denied, signed-out blocked, employee entry and exit');
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});
