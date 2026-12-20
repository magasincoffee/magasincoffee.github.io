import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createPosFixture} from './pos.mjs';

const B='qa1';
const lines=[{productId:"milk-tea",sizeId:"L",qty:2,toppingIds:["pearls"],note:"Ít đá"}];
const pay={branch:B,requestId:"test-00001",lines,method:"CASH",received:100000,expectedTotal:90000};
function qa(){let role="CASHIER",i=0,scopes=[B];const api=createPosFixture({
 products:[{id:"milk-tea",name:"Trà sữa mẫu",branches:[B,"qa2"],soldOut:["qa2"],sizes:[{id:"L",name:"L",price:40000}],toppings:[{id:"pearls",name:"Trân châu",price:5000}]}],
 actor:()=>({id:'fixture-actor',role,branches:scopes}),makeId:()=>String(++i),now:()=>"2026-12-20T01:00:00Z"
 });api.shiftOpen(B,200000);return {api,role:(r)=>role=r,scope:(v)=>scopes=v}}
test("size/topping reprices server-side and records change",()=>{const {api}=qa();const r=api.place(pay);assert.equal(r.total,90000);assert.equal(r.payment.change,10000);assert.equal(r.items[0].size,"L");assert.equal(r.items[0].note,"Ít đá");assert.equal(r.stage,"QUEUED");assert.throws(()=>api.place({...pay,requestId:"test-00002",expectedTotal:80000}),/PRICE_CHANGED_REVIEW/)});
test("retry cannot create a second sale; changing retry rejected",()=>{const {api}=qa();const first=api.place(pay);assert.equal(api.place(pay).id,first.id);assert.equal(api.active(B).length,1);assert.throws(()=>api.place({...pay,received:200000}),/REQUEST_CONFLICT/);assert.equal(api.active(B).length,1)});
test("barista sees preparation only and cannot cross branches",()=>{const q=qa();const id=q.api.place(pay).id;q.role("BARISTA");assert.throws(()=>q.api.receipt(B,id),/FORBIDDEN/);assert.throws(()=>q.api.active("qa2"),/FORBIDDEN/);assert.equal(q.api.active(B)[0].items[0].note,"Ít đá");assert.equal(q.api.advance(B,id,"QUEUED"),"MAKING");assert.throws(()=>q.api.advance(B,id,"QUEUED"),/ORDER_UPDATED/);q.api.advance(B,id,"MAKING");q.api.advance(B,id,"READY");assert.equal(q.api.active(B).length,0)});
test("transfer mismatch and sold-out item do not create orders",()=>{const q=qa();assert.throws(()=>q.api.place({...pay,method:"TRANSFER",received:80000}),/PAYMENT_AMOUNT_MISMATCH/);q.scope([B,"qa2"]);assert.throws(()=>q.api.quote("qa2",lines),/ITEM_UNAVAILABLE/);assert.equal(q.api.active(B).length,0)});
test("manager close separates cash from transfer",()=>{const q=qa();q.api.place(pay);q.api.place({...pay,method:"TRANSFER",received:90000,requestId:"test-00002"});assert.throws(()=>q.api.closeShift(B,290000),/FORBIDDEN/);q.role("MANAGER");const s=q.api.closeShift(B,289000);assert.equal(s.cashSales,90000);assert.equal(s.transferSales,90000);assert.equal(s.variance,-1000);assert.throws(()=>q.api.place({...pay,requestId:"test-00003"}),/SHIFT_NOT_OPEN/)});
test("only owner or branch-delegated manager edits menu; receipt snapshots stay original",()=>{
 let role="CASHIER",grants=[],n=0;
 const api=createPosFixture({products:[{id:"milk-tea",name:"Trà sữa mẫu",branches:[B,"qa2"],sizes:[{id:"L",name:"L",price:40000}],toppings:[{id:"pearls",name:"Trân châu",price:5000}]}],actor:()=>({id:"qa",role,branches:[B,"qa2"],menuEditBranches:grants}),makeId:()=>String(++n),now:()=>"2026-12-20T01:00:00Z"});
 api.shiftOpen(B,0);const old=api.place(pay);
 const edit={name:"Trà mới",prices:{L:42000},available:true};
 assert.throws(()=>api.catalogEdit(B,"milk-tea",edit),/FORBIDDEN/);
 role="MANAGER";assert.throws(()=>api.catalogEdit(B,"milk-tea",edit),/MENU_EDIT_NOT_GRANTED/);
 grants=[B];assert.throws(()=>api.catalogEdit("qa2","milk-tea",edit),/MENU_EDIT_NOT_GRANTED/);
 api.catalogEdit(B,"milk-tea",edit);assert.equal(api.quote(B,lines)[0].amount,94000);
 assert.equal(api.quote("qa2",lines)[0].amount,90000);assert.equal(api.receipt(B,old.id).items[0].name,"Trà sữa mẫu");
 role="OWNER";api.catalogEdit(B,"milk-tea",{...edit,available:false});
 assert.throws(()=>api.quote(B,lines),/ITEM_UNAVAILABLE/);
});
