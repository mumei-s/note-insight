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

test("new rating evidence is prioritized without using identifiable raw observations",()=>{
 const base={title:"一般資料",body:"比較条件",tags:"研究",source:"資料",level:"仮説",always:true};
 const strategy={...base,id:"R-20261215-EXPOSURE-STRATEGY-V1"};
 const ratings={...base,id:"R-20261215-RATINGS-METHOD-V2",body:"無料では高評価は対象外"};
 const raw={...base,id:"R-20261215-PRIVATE-RATINGS-V2",title:"研究対象 C：個人別観測"};
 const chosen=chooseKnowledge([...Array.from({length:30},(_,i)=>({...base,id:"other-"+i})),strategy,ratings,raw].filter(generalEvidence),"日記","");
 assert.deepEqual(chosen.slice(0,2).map(e=>e.id),[strategy.id,ratings.id]);
 assert.ok(!chosen.some(e=>e.id===raw.id));
});
