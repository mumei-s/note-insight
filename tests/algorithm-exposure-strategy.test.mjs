import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {chooseKnowledge,generalEvidence,attachKnowledge} from "../src/algorithm-knowledge-model.ts";
test("current cross-genre exposure policy is selected even with many always entries",()=>{
 const base={title:"一般資料",body:"比較条件",tags:"研究",source:"資料",level:"仮説",always:true};
 const entries=Array.from({length:30},(_,i)=>({...base,id:"other-"+i}));
 const strategy={...base,id:"R-20261215-EXPOSURE-STRATEGY-V1",body:"露出段階を分ける"};
 const priv={...base,id:"private",title:"研究対象 A：非公開",body:"個別観測"};
 const chosen=chooseKnowledge([...entries,strategy,priv].filter(generalEvidence),"日記","");
 assert.equal(chosen[0].id,strategy.id);
 assert.ok(!chosen.some(e=>e.id===priv.id));
 assert.match(attachKnowledge("原稿",chosen).text,/露出段階を分ける/);
});
test("research notes are fetched only on demand behind the existing owner gate",()=>{
 const s=readFileSync("src/algorithm-lab.tsx","utf8");
 assert.match(s,/if\(studio\|\|!showKnowledge\|\|!authorized\|\|!current\(token\)\)return/);
 assert.match(s,/R-20261215-EXPOSURE-STRATEGY-V1/);
 assert.match(s,/最新の仮説・結論・実行方針/);
});

test("private copy and public writing guidance remain separate",async()=>{
 const {METHOD_ID, DATA_ID, normalizeEntry,popularEstimate}=await import("../src/algorithm-knowledge-model.ts");
 const weights={offset:2,grace:3,halfLife:4,rating:0.25};
 const row={title:"比較",level:"仮説",source:"検証",tags:"順位",always:true};
 const method=normalizeEntry({...row,id:METHOD_ID,body:"編集の基準",weights});
 const data={...row,id:DATA_ID,body:"個別集計行"};
 assert.equal(chooseKnowledge([data,method],"記録","")[0].id,METHOD_ID);
 const brief=attachKnowledge("依頼",[data,method],{mode:"new",topic:"日記",intent:"free"});
 assert.ok(brief.text.includes(method.body));
 assert.ok(!brief.text.includes(data.body));
 assert.equal(popularEstimate(method.weights,8,3,"free",5),10);
 assert.equal(popularEstimate(weights,8,7,"paid",4),10);
 assert.equal(popularEstimate(weights,8,0,"paid",null),null);
 assert.equal(popularEstimate(weights,null,3,"free",null),null);
 assert.equal(popularEstimate(weights,8,3,"unknown",0),null);
});
