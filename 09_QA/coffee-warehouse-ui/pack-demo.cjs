'use strict';
const fs=require('node:fs'), {join,resolve}=require('node:path');
const output=resolve(process.argv[2]||'.');
const read=file=>fs.readFileSync(join(__dirname,file),'utf8');
const state=read('demo.mjs').replace(/^export (?=(const|function))/gm,'');
const ui=read('ui.mjs').replace(/^export (?=async function)/m,'');
const start=read('start.mjs').replace(/^import .*\n/gm,'');
const html=read('index.html').replace('<link rel="stylesheet" href="./ui.css"><script type="module" src="./start.mjs"></script>','<style>'+read('ui.css')+'</style>').replace('</body>','<script>(async()=>{'+[state,ui,start].join('\n').replace(/<\/script/gi,'<\\/script')+'})();</script></body>');
if(/<(?:script|link)\b[^>]*(?:src|href)=/i.test(html))throw Error('external asset in offline demo');
fs.mkdirSync(output,{recursive:true});
fs.writeFileSync(join(output,'MAGASIN-Kho-Ban-Thu.html'),html);
fs.writeFileSync(join(output,'DOC-TRUOC.txt'),[
 'MAGASIN Coffee — Kho và nguyên liệu (dữ liệu giả)',
 'Giải nén và mở MAGASIN-Kho-Ban-Thu.html bằng Chrome, Edge hoặc Safari. Không cần tải thêm hay đăng nhập.',
 'Chủ nhập kho tổng, rồi xuất cho CN1 tại Chuyển kho. Đổi vai Quản lý CN1 và nhập số tốt/hư trong phiếu. Thử đơn mẫu và Kiểm tồn. Tải lại trang sẽ đặt lại dữ liệu.',
 'Không mở máy chủ, không nối WebApp, Sapo hay dữ liệu thật; các định lượng chỉ để minh họa.'
].join('\n')+'\n');