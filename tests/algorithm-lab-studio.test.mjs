import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {GENRES,validGenre,inferGenre,evidenceSummary,studioPrompt} from "../src/algorithm-lab-studio.ts";
import {campaignSummary,overlapCount,periodMean,campaignWritingContext,CAMPAIGN_ARTICLES,ageWindows} from "../src/algorithm-lab-campaign.ts";
import {pairedGrowth,articleTrends} from "../src/algorithm-lab-growth.ts";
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
 assert.ok(server.includes('!u.startsWith(ROOT+"/ss_yr/")'));assert.ok(server.includes('const l=await listing(keyword)'));assert.ok(server.includes('if(!await owner(req))'));assert.doesNotMatch(server,/api\.openai\.com/);assert.ok(server.includes('PUBLIC_BODY_UNAVAILABLE'));assert.ok(ui.includes('AlgorithmLabChart runs={runs}'));assert.ok(ui.includes('action:"catalog"'));
});

test("campaign dates and cross-tag counts are not treated as actual referrals",()=>{
 const daily={id:CAMPAIGN_ARTICLES[0].id,label:"own",published:"2026-11-17",ok:true,complete:true,days:[{day:"2026-11-19",count:25},{day:"2026-11-20",count:12},{day:"2026-11-21",count:23},{day:"2026-11-22",count:12}]};
 assert.equal(periodMean(daily,"2026-11-19","2026-11-22"),18);
 assert.equal(periodMean(daily,"2026-11-19","2026-11-23"),null);
 assert.equal(periodMean({...daily,complete:false},"2026-11-19","2026-11-22"),null);
 assert.deepEqual(overlapCount(["a","b","b"],["b","c"]),{count:1,sizeA:2,sizeB:2});
 const c=campaignWritingContext([],[],[],{daily:[daily],overlap:[],hashtagSurfaces:[]});
 assert.equal(c.ownCase.before,18);assert.equal(c.ownCase.after,null);assert.ok(c.limits.includes("流入クリック数ではない"));
 assert.ok(campaignSummary([],[],[]).every(x=>!x.ok));
});
test("all article timelines preserve individual observations and anonymous comparison labels",()=>{
 const t1="2026-12-05T00:00:00Z",t2="2026-12-06T00:00:00Z";
 const a={...sample,id:"peer",group:"top",title:"PRIVATE_TITLE",url:"PRIVATE_URL",metadataAt:t1,positions:{x:1,y:2}};
 const old={at:t1,own:[],benchmark:[a],surfaces:[{keyword:"x",ok:true},{keyword:"y",ok:true}]};
 const next={at:t2,own:[],benchmark:[{...a,group:"control",metadataAt:t2,likes:25,positions:{x:null}}],surfaces:[{keyword:"x",ok:true}]};
 const runs=[{at:t2,snapshot:next},{at:t1,snapshot:old}];
 const result=articleTrends(runs,"likes");assert.equal(result.rows.length,1);assert.deepEqual(result.rows[0].points.map(x=>x.value),[10,25]);assert.ok(!JSON.stringify(result).includes("PRIVATE_"));
 assert.deepEqual(articleTrends(runs,"coverage").rows[0].points.map(x=>x.value),[1,0]);assert.equal(articleTrends(runs,"coverage").common,1);
});
test("campaign model parity and chart integration",async()=>{
 const read=p=>readFile(new URL("../"+p,import.meta.url),"utf8");
 assert.equal((await read("src/algorithm-lab-campaign.ts")).replace("./algorithm-lab-diagnosis","./diagnosis.ts"),await read("supabase/functions/insight-algorithm-research/campaign.ts"));
 const server=await read("supabase/functions/insight-algorithm-research/index.ts"),chart=await read("src/algorithm-lab-chart.tsx");
 assert.ok(server.includes("campaignWritingContext(latest.own"));assert.ok(server.includes("CAMPAIGN_ARTICLES.map(x=>x.id)"));assert.ok(chart.includes("articleTrends(runs,trendMetric)"));assert.ok(chart.includes("日別スキ履歴"));
});

test("age comparison excludes unfinished periods and documents card-history uncertainty",()=>{
 const d={id:CAMPAIGN_ARTICLES[0].id,label:"own",published:"2026-11-17",through:"2026-11-30",ok:true,complete:true,days:[{day:"2026-11-17",count:211},{day:"2026-11-20",count:113},{day:"2026-11-24",count:486}]};
 const x=ageWindows(d);assert.equal(x.total,810);assert.equal(x.late,486);assert.equal(x.lateShare,60);assert.equal(ageWindows({...d,through:"2026-11-29"}).late,null);assert.equal(ageWindows({...d,complete:false}).first,null);
 const ctx=campaignWritingContext([],[],[],{daily:[d],overlap:[],hashtagSurfaces:[],readerOverlap:[{id:CAMPAIGN_ARTICLES[1].id,shared:12,target:50,other:30,laterShared:5}]});
 assert.ok(ctx.cardHistoryNote.includes("変更日・過去の枚数は未確認"));assert.ok(ctx.limits.includes("クリックした証拠ではない"));assert.equal(ctx.readerOverlap[0].shared,12);
});

test("knowledge handoff references files, avoids paid generation and retains protected seed",async()=>{
 const read=p=>readFile(new URL("../"+p,import.meta.url),"utf8");
 const ui=await read("src/algorithm-lab.tsx"),kb=await read("src/algorithm-lab-knowledge.tsx"),server=await read("supabase/functions/insight-algorithm-research/index.ts");
 assert.ok(ui.includes('setTab("knowledge")'));assert.ok(ui.includes('AlgorithmKnowledge incoming={prompt} seed={seed}'));assert.ok(server.includes('select("knowledge_seed")'));assert.ok(server.indexOf('if(!await owner(req))')<server.indexOf('if(b.action==="history")'));
 assert.ok(kb.includes("CompressionStream"));assert.ok(kb.includes("DecompressionStream"));assert.ok(kb.includes("2_000_000"));assert.ok(kb.includes("最終プロンプトをコピー"));
 assert.ok(studioPrompt("new","note",null,"",null,[]).includes("note_algorithm_knowledge.md"));
 assert.doesNotMatch(server,/api\.openai\.com/);
});
