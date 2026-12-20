const assert=require('node:assert/strict'), {chromium}=require('playwright'), {pathToFileURL}=require('node:url');
(async()=>{const b=await chromium.launch();try{
 const c=await b.newContext({offline:true,viewport:{width:360,height:850}});const p=await c.newPage(), hits=[];
 p.on('request',r=>{if(!r.url().startsWith('file:'))hits.push(r.url());});
 await p.goto(pathToFileURL(process.argv[2]).href);
 await p.getByLabel('Sữa (mẫu) · ml',{exact:true}).fill('100');
 await p.getByRole('button',{name:'Lưu nhập kho',exact:true}).click();
 await p.getByText('Đã nhập kho tổng.',{exact:true}).waitFor();
 await p.getByLabel('Kho đang xem',{exact:true}).selectOption('CN1');
 await p.getByRole('heading',{name:'Tồn tại Chi nhánh 1',exact:true}).waitFor();
 assert.deepEqual(hits,[]);
 await p.reload();assert.equal(await p.getByLabel('Kho đang xem',{exact:true}).inputValue(),'CENTRAL');
 console.log('Offline HTML opened from file offline; demo workflow and reset verified.');
 }finally{await b.close();}})().catch(err=>{console.error(err);process.exitCode=1;});