const errors = code => {throw Error(code)};
const methods = new Set(["CASH","TRANSFER"]);
const stages = Object.freeze({QUEUED:"MAKING",MAKING:"READY",READY:"HANDED_OFF"});
function cents(amount,code = "INVALID_AMOUNT") {
 if(!Number.isSafeInteger(amount)||amount<0)errors(code);
 return amount;
}
function immutable(obj){for(const v of Object.values(obj))if(v&&typeof v==="object"&&!Object.isFrozen(v))immutable(v);return Object.freeze(obj)}
export function createPosFixture({products,actor,makeId,now}){
 const map = new Map(products.map(x=>[x.id,structuredClone(x)]));
 const orders = new Map(), receipts = new Map(), attempts = new Map(), shifts = new Map();
 function permission(branch,roles){
  const a=actor();
  if(!a?.id||!a.branches?.includes(branch)||!roles.includes(a.role))errors("FORBIDDEN_BRANCH_OR_ROLE");
  return a;
 }

 function catalogEdit(branch,productId,input) {
  const a=permission(branch,["MANAGER","OWNER"]);
  if(a.role!=="OWNER"&&!a.menuEditBranches?.includes(branch))errors("MENU_EDIT_NOT_GRANTED");
  const x=map.get(productId);
  if(!x||!x.branches.includes(branch))errors("ITEM_UNAVAILABLE");
  const name=String(input.name??"").trim();
  if(!name||name.length>80||typeof input.available!=="boolean")errors("INVALID_PRODUCT_EDIT");
  const prices=input.prices;
  if(!prices||typeof prices!=="object"||Array.isArray(prices))errors("INVALID_PRICES");
  const checked=Object.fromEntries(x.sizes.map(t=>[t.id,cents(prices[t.id],"INVALID_PRICE")]));
  const photo=String(input.photo??"");
  if(photo&&(!/^data:image\/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/.test(photo)||photo.length>3000000))
    errors("INVALID_PHOTO");
  x.byBranch??={};
  x.byBranch[branch]={name,prices:checked,available:input.available,photo};
  return immutable(structuredClone(x.byBranch[branch]));
 }
 function effective(x,branch){
  const o=x.byBranch?.[branch];
  if(!o)return x;
  return {...x,name:o.name,photo:o.photo||"",soldOut:o.available?x.soldOut?.filter(id=>id!==branch):[branch],
   sizes:x.sizes.map(t=>({...t,price:o.prices[t.id]}))};
 }
 function listMenu(branch){
  permission(branch,["CASHIER","MANAGER","OWNER"]);
  return structuredClone([...map.values()].filter(x=>x.branches.includes(branch)).map(x=>effective(x,branch)));
 }
 function quote(branch,lines){
  if(!Array.isArray(lines)||!lines.length||lines.length>50)errors("INVALID_CART");
  return lines.map(input=>{
   const original=map.get(input.productId);const x=original&&effective(original,branch);
   if(!x||!x.branches.includes(branch)||x.soldOut?.includes(branch))errors("ITEM_UNAVAILABLE");
   const size=x.sizes.find(z=>z.id===input.sizeId);
   if(!size||!Number.isInteger(input.qty)||input.qty<1||input.qty>99)errors("INVALID_SIZE_OR_QUANTITY");
   const options=input.toppingIds??[];
   if(!Array.isArray(options)||new Set(options).size!==options.length)errors("INVALID_TOPPING");
   const toppings=options.map(id=>{
    const t=x.toppings.find(z=>z.id===id);if(!t)errors("INVALID_TOPPING");return t;
   }).sort((a,b)=>a.id.localeCompare(b.id));
   const unit=cents(size.price)+toppings.reduce((n,t)=>n+cents(t.price),0);
   return {sku:x.id,name:x.name,sizeId:size.id,size:size.name,toppings,qty:input.qty,unit,amount:cents(unit*input.qty),note:String(input.note??"").trim().slice(0,120)};
  });
 }
 function shiftOpen(branch,opening){
  const a=permission(branch,["CASHIER","MANAGER","OWNER"]);cents(opening);
  if(shifts.get(branch)?.endedAt==null&&shifts.has(branch))errors("SHIFT_ALREADY_OPEN");
  const s={id:makeId(),branch,openedAt:now(),operator:a.id,opening,endedAt:null};shifts.set(branch,s);
  return immutable(structuredClone(s));
 }
 function place({branch,requestId,lines,method,received,expectedTotal}){
  const a=permission(branch,["CASHIER","MANAGER","OWNER"]);
  if(!/^[a-zA-Z0-9_-]{8,80}$/.test(String(requestId??"")))errors("INVALID_REQUEST");
  const payload=JSON.stringify([lines,method,received,expectedTotal]);
  const key=branch+":"+a.id+":"+requestId;
  const prior=attempts.get(key);
  if(prior){if(prior.payload!==payload)errors("REQUEST_CONFLICT");return prior.order}
  const s=shifts.get(branch);if(!s||s.endedAt)errors("SHIFT_NOT_OPEN");
  if(!methods.has(method))errors("INVALID_METHOD");
  const items=quote(branch,lines),total=cents(items.reduce((n,t)=>n+t.amount,0));
  if(!total||cents(expectedTotal)!==total)errors("PRICE_CHANGED_REVIEW");
  cents(received);
  if((method==="TRANSFER"&&received!==total)||(method==="CASH"&&received<total))errors("PAYMENT_AMOUNT_MISMATCH");
  const id=makeId();if(orders.has(id))errors("ORDER_ID_EXISTS");
  const order=immutable({id,branch,shiftId:s.id,createdAt:now(),operator:a.id,items,total,payment:{method,received,change:received-total},stage:"QUEUED"});
  orders.set(id,order);
  receipts.set(id,immutable({id,branch,createdAt:order.createdAt,items,total,payment:order.payment}));
  attempts.set(key,{payload,order});
  return order;
 }
 function active(branch){
  permission(branch,["BARISTA","CASHIER","MANAGER","OWNER"]);
  return [...orders.values()].filter(x=>x.branch===branch&&x.stage!=="HANDED_OFF").map(x=>immutable({id:x.id,createdAt:x.createdAt,stage:x.stage,items:x.items.map(i=>({name:i.name,size:i.size,toppings:i.toppings.map(t=>t.name),note:i.note,qty:i.qty}))}));
 }
 function advance(branch,id,expect){
  permission(branch,["BARISTA","CASHIER","MANAGER","OWNER"]);
  const o=orders.get(id);if(!o||o.branch!==branch)errors("ORDER_NOT_FOUND");
  if(o.stage!==expect||!stages[o.stage])errors("ORDER_UPDATED");
  const next=immutable({...o,stage:stages[o.stage]});
  orders.set(id,next);return next.stage;
 }
 function listOrders(branch){
  permission(branch,["CASHIER","MANAGER","OWNER"]);
  return [...orders.values()].filter(x=>x.branch===branch).reverse();
 }
 function receipt(branch,id){
  permission(branch,["CASHIER","MANAGER","OWNER"]);
  const r=receipts.get(id);if(!r||r.branch!==branch)errors("ORDER_NOT_FOUND");
  return r;
 }
 function closeShift(branch,countedCash){
  permission(branch,["MANAGER","OWNER"]);cents(countedCash);
  const s=shifts.get(branch);if(!s||s.endedAt)errors("SHIFT_NOT_OPEN");
  const list=[...orders.values()].filter(x=>x.shiftId===s.id&&x.branch===branch);
  const sum=method=>list.filter(x=>x.payment.method===method).reduce((n,x)=>n+x.total,0);
  const cashSales=sum("CASH"), transferSales=sum("TRANSFER"), expectedCash=s.opening+cashSales;
  const closed=immutable({...s,endedAt:now(),cashSales,transferSales,expectedCash,countedCash,variance:countedCash-expectedCash,orderCount:list.length});
  shifts.set(branch,closed);
  return closed;
 }
 return Object.freeze({listMenu,catalogEdit,quote:(branch,lines)=>{permission(branch,["CASHIER","MANAGER","OWNER"]);return immutable(quote(branch,lines));},shiftOpen,place,active,advance,listOrders,receipt,closeShift});
}
