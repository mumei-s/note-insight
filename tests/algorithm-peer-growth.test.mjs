import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {peerGrowthSummary} from "../public/algorithm-peer-growth.mjs";
const a="2026-12-24T00:00:00Z",b="2026-12-25T00:00:00Z";
const row=(id,author,at,likes,extra={})=>({id,author,at,likes,topic:"コミュ障",group:"peer",age:5,price:0,titleChars:25,introChars:90,bodyChars:900,headings:3,comments:2,tags:["会話","コミュ障"],...extra});
function pair(id,author,growth,extra={}){return [row(id,author,a,10,extra),row(id,author,b,10+growth,{...extra,age:(extra.age??5)+1})]}
test("actual other-author growth without own/paid/repeated-author leakage",()=>{
 const rows=[...pair("a","p1",80),...pair("b","p2",70),...pair("c","p3",60),...pair("d","p4",2),...pair("e","p5",3),...pair("f","p6",4),...pair("own","ss_yr",999),...pair("own2","x",999,{group:"own"}),...pair("paid","paid",999,{price:500}),...pair("wrong","wrong",999,{topic:"別テーマ"}),...pair("dup","p1",100)];
 const g=peerGrowthSummary(rows,"コミュ障","free");assert.equal(g.status,"ok");assert.equal(g.pairs,3);assert.equal(g.pairedArticles,7);assert.ok(g.top.growthPerDay.median>=60&&g.top.growthPerDay.median<999);assert.ok(g.control.growthPerDay.median<=4);assert.equal(g.commonTags.length,2);
 assert.doesNotMatch(JSON.stringify(g),/p1|ss_yr|https:\/\/note/);
 assert.equal(peerGrowthSummary(rows,"コミュ障","unknown").status,"insufficient");
 assert.equal(peerGrowthSummary(rows,"コミュ障","paid").status,"insufficient");
});
test("no inferred growth from one capture, same rank, incompatible ages or negative changes",()=>{
 const rows=[row("single","p",b,2000),...pair("too-old","o",70,{age:500}),...pair("a","a",90),...pair("b","b",10,{age:100}),...pair("negative","n",-5)];
 assert.equal(peerGrowthSummary(rows,"コミュ障","free").status,"insufficient");
});
test("client, edge share exact growth reducer and owner gate; no additional maker polling",()=>{
 const get=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
 assert.equal(get("public/algorithm-peer-growth.mjs"),get("supabase/functions/insight-algorithm-research/peer-growth.mjs"));
 const frontend=get("src/algorithm-saved-studio.tsx"),server=get("supabase/functions/insight-algorithm-research/index.ts");
 assert.match(frontend,/本人の記事を成功例に|本人の題名・タグ・反応を成功例に使わない/);
 assert.match(server,/author==="ss_yr"/);assert.match(server,/validArchives>=2/);assert.match(frontend,/comparison\?\.peerGrowth,localGrowth/);
 assert.doesNotMatch(frontend,/setInterval\(/);
});


test("dated historical cohorts remain useful but never masquerade as current",()=>{
 const rows=[...pair("a","p1",80),...pair("b","p2",70),...pair("c","p3",60),...pair("d","p4",2),...pair("e","p5",3),...pair("f","p6",4)];
 const fresh=peerGrowthSummary(rows,"コミュ障","free",Date.parse("2026-12-26T00:00:00Z"));
 const stale=peerGrowthSummary(rows,"コミュ障","free",Date.parse("2026-12-28T02:00:00Z"));
 assert.equal(fresh.freshness,"current");assert.equal(stale.status,"ok");assert.equal(stale.freshness,"historical");assert.equal(stale.oldestAt,b);assert.deepEqual(stale.top,fresh.top);
});
test("cache reclassification uses real clock and requires both cohort timestamps",async()=>{
 const ts=(await import("typescript")).default;
 const s=readFileSync(new URL("../src/algorithm-saved-studio.tsx",import.meta.url),"utf8");
 const f=s.slice(s.indexOf("export function refreshPeerGrowthFreshness"),s.indexOf("const time="));
 const {refreshPeerGrowthFreshness}=await import("data:text/javascript;base64,"+Buffer.from(ts.transpileModule(f,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText).toString("base64"));
 const g={status:"ok",freshness:"current",oldestAt:b,at:b};
 assert.equal(refreshPeerGrowthFreshness(g,Date.parse("2026-12-26")).freshness,"current");
 assert.equal(refreshPeerGrowthFreshness(g,Date.parse("2026-12-29")).freshness,"historical");
 assert.equal(refreshPeerGrowthFreshness({...g,oldestAt:null},Date.parse("2026-12-26")).freshness,"historical");
});
test("archive retrieval skips near-identical filenames before download and uses fourth eligible capture",async()=>{
 const ts=(await import("typescript")).default;
 const src=readFileSync(new URL("../supabase/functions/insight-algorithm-research/index.ts",import.meta.url),"utf8");
 const fn=src.slice(src.indexOf("async function compressedTopic("),src.indexOf("async function archivedTopic("));
 const growthModule="data:text/javascript;base64,"+Buffer.from(readFileSync(new URL("../public/algorithm-peer-growth.mjs",import.meta.url),"utf8")).toString("base64");
 const stub=`import {gzipSync} from "node:zlib";import {peerGrowthSummary} from "${growthModule}";
 const sha=async()=>"0123456789abcdef",ARCHIVE_PREFIX="v1",ARCHIVE_BUCKET="archive",count=x=>typeof x==="number"?x:null,canonical=x=>x,sameAccess=(x,a)=>a==="free"?x.price===0:x.price>0;
 const times=["2026-12-25T00:00:00Z","2026-12-24T23:50:00Z","2026-12-24T23:45:00Z","2026-12-23T00:00:00Z"].map(Date.parse);
 const names=times.map(t=>"0123456789abcdef_"+t+"_abcd1234.json.gz");const downloads=[];
 const urls=Array.from({length:6},(_,i)=>"https://note.com/peer"+i+"/n/n"+String(i).padStart(12,"0"));
 function batch(idx){const at=new Date(times[idx]).toISOString();return {topic:"コミュ障",at,surfaces:[{kind:"keyword",status:"ok",urls}],articles:urls.map((url,i)=>({url,group:"peer",status:"ok",observedAt:at,metrics:{published:"2026-12-18T00:00:00Z",price:0,likes:idx===3?10:10+[80,70,60,2,3,4][i],tags:["会話","コミュ障"]}}))};}
 const db={storage:{from(){return {list:async()=>({data:names.map(name=>({name}))}),download:async path=>{const idx=names.indexOf(path.split("/").at(-1));downloads.push(idx);return {data:new Blob([gzipSync(JSON.stringify(batch(idx)))])}}}}}};
 const savedComparison=(e)=>({e});export {downloads};`;
 const {compressedTopic,downloads}=await import("data:text/javascript;base64,"+Buffer.from(ts.transpileModule(stub+fn+"\nexport {compressedTopic};",{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText).toString("base64"));
 const x=await compressedTopic("コミュ障","","free");assert.deepEqual(downloads,[0,3]);assert.equal(x.peerGrowth.pairs,3);assert.equal(x.peerGrowth.status,"ok");
});
