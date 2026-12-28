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
