import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {diagnose,publicReport,writingPrompt,median} from "../src/algorithm-lab-diagnosis.ts";
const at="2026-12-06T00:00:00Z";
const base={published:"2026-12-01T00:00:00Z",likes:3,comments:0,ratings:null,price:0,tags:["note初心者"],titleChars:12,bodyChars:100,headings:0,introChars:20,metadataAt:at,positions:{"note初心者":1}};
const own={...base,id:"n123456789abc",group:"own",title:"note初心者向けの収益化",url:"https://note.com/ss_yr/n/n123456789abc"};
const top=[1,2,3].map(i=>({...base,id:"opaque"+i,group:"top",tags:["note初心者","収益化"],headings:3,titleChars:35,likes:i*10,title:"DO_NOT_EXPORT",url:"https://note.com/hidden_author/n/nabcdef123456"}));
const snapshot={at,own:[own],benchmark:[...top,{...base,id:"control",group:"control",likes:null},{...base,id:"reference",group:"reference",likes:9999}],surfaces:[{keyword:"note初心者",ok:true,depth:25,at},{keyword:"収益化",ok:false,depth:0,at}],official:null};
test("diagnoses matched articles and actionable single-change tests",()=>{
 const d=diagnose(snapshot,own.id);
 assert.equal(d.topCount,3);assert.equal(d.ageMatched,true);assert.equal(d.found,1);assert.equal(d.covered,1);
 assert.equal(d.metrics.find(m=>m.key==="likes").top,20);
 assert.equal(d.metrics.find(m=>m.key==="ratings").n,0);
 assert.equal(d.candidates[0].label,"収益化");
 assert.ok(d.actions.some(a=>a.title.includes("見出し")));
 assert.equal(d.referenceMetrics.find(m=>m.key==="likes").value,9999);
});
test("public output drops individual identities and small comparison values",()=>{
 const p=publicReport(snapshot,own.id),json=JSON.stringify(p);
 for(const secret of ["hidden_author","DO_NOT_EXPORT","opaque1","9999",own.url,own.title])assert.ok(!json.includes(secret));
 assert.equal(p.metrics.find(m=>m.key==="likes").control,null);
 assert.equal(median([null,0,2]),1);
 const prompt=writingPrompt(p,"rewrite","テーマ","本人の原稿");
 assert.ok(prompt.includes("本人の原稿"));assert.ok(prompt.includes("創作しない"));assert.ok(!prompt.includes("hidden_author"));
});
test("unknown and insufficient samples do not produce fabricated tag recommendations",()=>{
 const d=diagnose({...snapshot,own:[{...own,tags:null}],benchmark:top.slice(0,1)},own.id);
 assert.equal(d.topCount,0);assert.equal(d.candidates.length,0);
 assert.ok(d.actions.some(a=>a.title.includes("タグ情報")));
});
test("client and server share identical diagnosis and research stays owner authorized",async()=>{
 const read=p=>readFile(new URL("../"+p,import.meta.url),"utf8");
 assert.equal((await read("src/algorithm-lab-diagnosis.ts")).replace("./algorithm-lab-campaign","./campaign.ts"),await read("supabase/functions/insight-algorithm-research/diagnosis.ts"));
 const server=await read("supabase/functions/insight-algorithm-research/index.ts");
 assert.ok(server.includes('a?.status==="active"'));
 assert.ok(server.includes('s.revoked_at'));
 assert.ok(server.includes('Date.parse(s.expires_at)>Date.now()'));
 assert.ok(server.includes('if(identity.account!=="ss_yr")'));
 assert.ok(server.indexOf('if(identity.account!=="ss_yr")')<server.indexOf('if(b.action==="research")'));
 assert.doesNotMatch(server,/api\.openai\.com/);
 assert.doesNotMatch(server,/\.from\("insight_algorithm_lab_runs"\)\.(insert|update|upsert|delete)\(/);
});

