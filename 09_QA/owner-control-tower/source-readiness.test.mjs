import test from "node:test";
import assert from "node:assert/strict";
import { normalizeControlTowerSnapshot, summarizeSourceReadiness } from "../../04_OWNER/ControlTower/snapshot-v1.mjs";
const model=(...qualities)=>qualities.map(quality=>({quality}));
test("only all actual sources get ready; partial and estimated data remain explicit",()=>{
 assert.deepEqual(summarizeSourceReadiness(model("ACTUAL","GAP","NOT_CONNECTED")), {state:"partial",label:"Dữ liệu còn thiếu (1/3 nguồn có số liệu)"});
 assert.deepEqual(summarizeSourceReadiness(model("ACTUAL","ESTIMATE")), {state:"partial",label:"Đã tải dữ liệu (1 nguồn ước tính)"});
 assert.deepEqual(summarizeSourceReadiness(model("ACTUAL","ACTUAL")), {state:"ready",label:"Đã tải đủ nguồn dữ liệu"});
});
test("loading and missing sources cannot be shown as synchronized",()=>{
 assert.deepEqual(summarizeSourceReadiness(normalizeControlTowerSnapshot().dataQuality),{state:"partial",label:"Chưa có nguồn dữ liệu sẵn sàng"});
 assert.deepEqual(summarizeSourceReadiness([],{loading:true}),{state:"loading",label:"Đang tải dữ liệu"});
});