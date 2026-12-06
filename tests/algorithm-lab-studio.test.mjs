import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {GENRES,validGenre,inferGenre,evidenceSummary,studioPrompt} from "../src/algorithm-lab-studio.ts";
import {pairedGrowth} from "../src/algorithm-lab-growth.ts";
const sample={titleChars:20,bodyChars:1000,headings:3,introChars:50,likes:10,comments:0,ratings:null,price:0,tags:["note初心者"]};
test("genre selection and draft classification",()=>{assert.ok(validGenre("note運用","アルゴリズム"));assert.equal(validGenre("note運用","旅行"),false);assert.equal(validGenre("__proto__","note"),false);assert.equal(inferGenre("note初心者の収益化").sub,"note初心者");assert.ok(Object.keys(GENRES).length>=8);});
test("all modes include other-article evidence and ignore missing values and identities",()=>{
 const e=evidenceSummary({keyword:"note初心者",at:"2026-12-06T00:00:00Z",depth:30,top:[1,2,3].map(i=>({...sample,likes:i*10,url:"PRIVATE_URL",title:"PRIVATE_TITLE",id:"PRIVATE_ID"})),control:[{...sample,likes:null}]});
 assert.equal(e.top.metrics.likes.median,20);assert.equal(e.top.metrics.ratings.median,null);assert.equal(e.control.metrics.likes.median,null);assert.equal(e.commonTags[0].n,3);
 for(const m of ["new","published","draft"]){const prompt=studioPrompt(m,"note初心者",e,"本人原稿",null,[]);assert.ok(prompt.includes("他記事の匿名集計"));assert.ok(prompt.includes("本人原稿"));assert.ok(!prompt.includes("PRIVATE_"));}
});
test("growth uses only matched IDs and actual timestamps including decreases",()=>{
 const oldAt="2026-12-05T00:00:00Z",at="2026-12-06T00:00:00Z";
 const old=[1,2,3].map(i=>({...sample,id:String(i),group:"top",metadataAt:oldAt,likes:20}));
 const latest=[{...old[0],metadataAt:at,likes:10},{...old[1],metadataAt:at,likes:25},{...old[2],metadataAt:at,likes:15},{...old[0],id:"new",metadataAt:at,likes:1000}];
 const a={at:oldAt,own:[],benchmark:old,surfaces:[]},b={at,own:[],benchmark:latest,surfaces:[]};
 assert.deepEqual(pairedGrowth(a,b,"top","likes"),{n:3,value:-5});assert.deepEqual(pairedGrowth(a,{...b,benchmark:latest.slice(0,2)},"top","likes"),{n:2,value:null});
});
test("studio server uses owner-only catalog and fresh external peers, not just own archive",async()=>{
 const read=p=>readFile(new URL("../"+p,import.meta.url),"utf8");
 assert.equal(await read("src/algorithm-lab-studio.ts"),await read("supabase/functions/insight-algorithm-research/studio.ts"));
 const server=await read("supabase/functions/insight-algorithm-research/index.ts"),ui=await read("src/algorithm-lab.tsx");
 assert.ok(server.includes('!u.startsWith(ROOT+"/ss_yr/")'));assert.ok(server.includes('const l=await listing(keyword)'));assert.ok(server.includes('if(!await owner(req))'));assert.ok(server.includes('b.consent!==true'));assert.ok(server.includes('PUBLIC_BODY_UNAVAILABLE'));assert.ok(ui.includes('AlgorithmLabChart runs={runs}'));assert.ok(ui.includes('action:"catalog"'));
});
