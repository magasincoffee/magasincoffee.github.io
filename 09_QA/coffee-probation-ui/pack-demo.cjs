'use strict';
const fs=require('node:fs');
const {join,resolve}=require('node:path');
const output=resolve(process.argv[2]||'.');
const read=file=>fs.readFileSync(join(__dirname,file),'utf8');
const app=read('probation.mjs').replace(/^export function mountProbation\b/m,'function mountProbation');
const demo=read('demo.mjs').replace(/^import .*\n/m,'').replace(/^export function startDemo\b/m,'function startDemo');
if(/(?:^|\n)(?:import |export )/.test(app+'\n'+demo))throw new Error('unexpected offline module dependency');
const script= 'const {mountProbation}=(()=>{'+app+'\nreturn {mountProbation};})();\n(()=>{'+demo+'\n})();';
const html=read('index.html')
 .replace('Không kết nối tài khoản, không ghi dữ liệu WebApp.','Không cần mạng. Mọi thay đổi chỉ ở trong bản thử và mất khi tải lại.')
 .replace('<link rel="stylesheet" href="./ui.css"><script type="module" src="./demo.mjs"></script>','<style>'+read('ui.css')+'</style>')
 .replace('</main></body>', '</main><script>'+script.replace(/<\/script/gi,'<\\/script')+'</script></body>');
if(/<(?:script|link)\b[^>]*(?:src|href)=/i.test(html))throw new Error('unexpected network asset');
fs.mkdirSync(output,{recursive:true});
fs.writeFileSync(join(output,'MAGASIN-Thu-Viec-Ban-Thu.html'),html);
fs.writeFileSync(join(output,'DOC-TRUOC.txt'),[
 'MAGASIN Coffee — bản thử luồng thử việc, dữ liệu giả',
 '1. Giải nén ZIP và mở MAGASIN-Thu-Viec-Ban-Thu.html bằng Chrome/Edge/Safari.',
 '2. Chọn vai trò ở đầu trang. Thử theo thứ tự: Quản lý → Nhân viên → Người kèm → Quản lý → Chủ cửa hàng.',
 '3. Ở vai Quản lý, hồ sơ Minh có sẵn; hoặc chọn Giao lộ trình thử việc để tạo hồ sơ Nam. Vai Nhân viên mẫu theo hồ sơ Minh.',
 '4. Các thay đổi được giữ khi đổi vai, nhưng tải lại trang sẽ đặt lại dữ liệu giả.',
 'Bản thử không cài đặt, không cần tài khoản/mạng, không nối Supabase, WebApp, đơn thật, chấm công, lương hoặc Sapo.'
].join('\n')+'\n');
