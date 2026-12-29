import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {GENRES,relatedArticles,validGenre,inferGenre,evidenceSummary,studioPrompt} from "../src/algorithm-lab-studio.ts";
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
test("legacy research studio retains owner-only catalog and external peers",async()=>{
 const read=p=>readFile(new URL("../"+p,import.meta.url),"utf8");
 assert.equal(await read("src/algorithm-lab-studio.ts"),await read("supabase/functions/insight-algorithm-research/studio.ts"));
 const server=await read("supabase/functions/insight-algorithm-research/index.ts"),ui=await read("src/algorithm-lab.tsx");
 assert.ok(server.includes('!u.startsWith(ROOT+"/ss_yr/")'));assert.ok(server.includes('keyword?await listing(keyword):null'));assert.ok(server.includes('if(identity.account!=="ss_yr")'));assert.doesNotMatch(server,/api\.openai\.com/);assert.ok(server.includes('PUBLIC_BODY_UNAVAILABLE'));assert.ok(ui.includes('AlgorithmLabChart runs={runs}'));assert.ok(ui.includes('action:"studio-library"'));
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

test("owner-only research and portable backup stay gated after member context action",async()=>{
 const read=p=>readFile(new URL("../"+p,import.meta.url),"utf8");
 const server=await read("supabase/functions/insight-algorithm-research/index.ts"),kb=await read("src/algorithm-lab-knowledge.tsx");
 assert.ok(server.indexOf('if(identity.account!=="ss_yr")')<server.indexOf('if(b.action==="studio-library")'));
 assert.ok(server.includes('select("knowledge_seed")'));
 assert.match(kb,/new CompressionStream/);assert.match(kb,/new DecompressionStream/);
 assert.doesNotMatch(server,/api\.openai\.com/);
 const prompt=studioPrompt("draft","福祉",null,"もとの言葉",null,[],"メモ");
 for(const value of ["入口","関連記事","もとの言葉","メモ","標本は未取得","14日"])assert.ok(prompt.includes(value));
});

import {chooseKnowledge,decodeBackup,mergeImported,attachKnowledge} from "../src/algorithm-knowledge-model.ts";
test("old independent and INSIGHT backups retain provenance, and the final prompt contains the selected bodies",()=>{
 const old={id:"guide",title:"添える資料",body:"出典 https://note.com/example/n/nabcdef123456",status:"公式情報",tags:["福祉"],source:"研究原本",date:"2026-12-06",always:true};
 const entries=decodeBackup(JSON.stringify({items:[old]}));
 const [e]=entries;assert.equal(e.level,old.status);assert.equal(e.tags,"福祉");assert.equal(e.date,old.date);assert.equal(e.always,true);
 assert.deepEqual(decodeBackup(JSON.stringify({entries})),entries);
 assert.deepEqual(mergeImported(entries,entries),entries);
 const revised=mergeImported(entries,[{...e,body:"端末の編集"}]);assert.equal(revised.length,2);assert.notEqual(revised[0].id,revised[1].id);
 const picked=chooseKnowledge([...entries,{...e,id:"w",always:false,tags:"福祉",body:"相談メモ"},{...e,id:"g",always:false,tags:"ゲーム",body:"海賊"}],"福祉","相談");
 const result=attachKnowledge("執筆",picked);assert.deepEqual(result.used.map(x=>x.id),["guide","w"]);assert.match(result.text,/相談メモ/);
 assert.doesNotMatch(result.text,/https:\/\/note\.com\/example|海賊/);
 assert.equal(attachKnowledge("執筆",[{...e,body:"x".repeat(30001)},e]).used.length,1);
});
test("only real, relevant own links can be suggested, and the selected article is excluded",()=>{
 const own="https://note.com/ss_yr/n/",rows=[
  {article_key:"n000000000001",title:"福祉の相談",url:own+"n000000000001"},
  {article_key:"n000000000002",title:"病院で働く人たちへ",url:own+"n000000000002"},
  {article_key:"n000000000003",title:"福祉と介護",url:"https://note.com/example/n/n000000000003"},
  {article_key:"n000000000004",title:"旅行日記",url:own+"n000000000004"}];
 assert.deepEqual(relatedArticles(rows,"福祉","",rows[0].article_key),[{title:rows[1].title,url:rows[1].url}]);
 assert.deepEqual(relatedArticles(rows,"料理",""),[]);
});

test("independent archive keeps data private, bounded, and connected to article maker",async()=>{
 const read=p=>readFile(new URL("../"+p,import.meta.url),"utf8");
 const a=await read("supabase/functions/insight-algorithm-archive/index.ts"),s=await read("supabase/functions/insight-algorithm-research/index.ts"),p=await read("public/algorithm-research.html"),u=await read("src/algorithm-lab.tsx"),m=await read("src/member-insight-analysis-hub.tsx");
 assert.ok(a.includes("MAX_FILES=200,MAX_BYTES=262144"));
 assert.ok(a.includes("if(!await authorized(req))"));
 assert.ok(p.includes("CompressionStream"));assert.ok(a.includes("DecompressionStream"));assert.doesNotMatch(a,/\.upload\(|\.update\(/);
 assert.ok(a.includes("REDIRECT_KEYWORD"));assert.ok(a.includes('action==="observe"'));assert.ok(a.includes('action==="reobserve"'));assert.ok(a.includes('action==="collect"||action==="auto"'));
 assert.doesNotMatch(a+s,/comparator_url/);assert.ok(a.includes('old.kind==="reference"')&&a.includes('HISTORICAL_ONLY'));assert.ok(s.includes("compressedTopic(keyword)"));
 assert.ok(s.includes('a.group!=="peer"'));assert.ok(u.includes("ArchiveComparison token={token}"));
 assert.ok(m.includes("アルゴリズム研究"));assert.doesNotMatch(m,/\{ id:"researchArchive",title:/);assert.ok(p.includes("収集済み観測を取り込み・再解析"));assert.doesNotMatch(p,/action:"(?:auto|collect)"/);
 assert.doesNotMatch(a+p,/hidehito_n/);assert.doesNotMatch(a+s,/api\.openai\.com/);
});

test("official dashboard research reads only confirmed owner snapshots and normalizes URL article keys",async()=>{
 const read=p=>readFile(new URL("../"+p,import.meta.url),"utf8");
 const server=await read("supabase/functions/insight-algorithm-research/index.ts"),ui=await read("src/algorithm-lab.tsx"),graph=await read("src/algorithm-lab-dashboard.tsx");
 const helper=server.slice(server.indexOf("async function dashboardEvidence"),server.indexOf("async function collect():"));
 assert.ok(helper.includes('.eq("member_id","owner")'));assert.ok(helper.includes('.eq("confirmed",true)'));assert.ok(helper.includes('s.raw_data?.noteId!=="ss_yr"'));
 assert.ok(helper.includes('ids.flatMap(id=>[id,ROOT+"/ss_yr/n/"+id])'));assert.ok(helper.includes("v>0"));assert.ok(helper.includes("flag===false?null"));
 assert.ok(server.includes("本人公式ダッシュボード・期間別の実測"));assert.ok(server.includes('if(b.action==="dashboard-evidence")'));assert.ok(ui.includes("DashboardResearch token={token}"));assert.ok(graph.includes('action:"dashboard-evidence"'));
 assert.doesNotMatch(helper,/\.insert\(|\.upsert\(|\.update\(|\.delete\(/);
});

import {compactArchive,analyze,makeEntries,mergeKnowledge} from "../public/algorithm-research-local.mjs";
test("local engine deduplicates matched pairs, preserves unknown values and automatically makes knowledge",async()=>{
 const url=i=>"https://note.com/example"+i+"/n/n"+String(i).padStart(12,"0"),at="2026-12-06T09:00:00Z";
 const row=(i,likes,tags,days=10,price=0,group="peer")=>({url:url(i),group,status:"ok",observedAt:at,metrics:{likes,tags,published:new Date(Date.parse(at)-days*86400000).toISOString(),price,comments:0,bodyChars:100,titleChars:20,headings:1,linkedNotes:0}});
 const urls=Array.from({length:23},(_,i)=>url(i+1));
 const a=await compactArchive({at,topic:"AI活用",kind:"topic",surfaces:[{kind:"keyword",status:"ok",urls}],articles:[row(1,100,["AI活用"]),row(16,10,["a","b"]),row(17,50,null,40),row(2,900,["x"],10,0,"reference"),row(18,500,["x"],10,100)]});
 const report=analyze([a,a]);
 assert.equal(report.files,1);assert.equal(report.peerArticles,4);assert.equal(report.pairs,1);
 assert.equal(report.comparisons.find(x=>x.key==="likes").higher,1);
 assert.equal(report.comparisons.find(x=>x.key==="tags").lower,1);
 assert.equal(report.coverage.tags,4);assert.equal(report.topics[0].referenceBest,2);
 const entries=makeEntries(report);assert.equal(entries.length,2);assert.equal(entries[0].always,true);
 assert.doesNotMatch(JSON.stringify(entries),/example1|https:\/\/note\.com/);
 assert.equal(mergeKnowledge([{id:"existing",body:"keep"}],entries).length,3);
 assert.equal(chooseKnowledge(entries,"AI活用","")[0].id,"local-topic-v1-AI活用");
 assert.equal(chooseKnowledge(entries,"AI活用","")[1].id,"local-cross-v1");
});

test("research-first generation requires evidence beyond the owner, and syncs newly imported knowledge",async()=>{
 const read=p=>readFile(new URL("../"+p,import.meta.url),"utf8");
 const ui=await read("src/algorithm-lab.tsx"),studio=await read("src/algorithm-article-studio.tsx"),local=await read("public/algorithm-research-local.mjs");
 assert.ok(ui.includes("ensureExternalResearch(signal)"));assert.ok(ui.includes("!external&&!realPeer(p.report)&&!realPeer(p.archive)"));
 assert.ok(studio.includes('const latest=(savedContext&&account!=="ss_yr"?freshSeed:readEntries(freshSeed))'));
 assert.ok(local.includes("export async function syncSavedResearch"));
 assert.doesNotMatch(local,/action:"(?:collect|auto)"/);
 assert.match(attachKnowledge("本人原稿",[]).text,/他者の実測・公式情報・ジャンル横断研究を先に評価/);
});

test("priority topic observations track latest cross-surface presence without server writes",async()=>{
 const {priorityStudy}=await import("../public/algorithm-research-local.mjs");
 const now="2026-12-07T04:00:00Z",id="a".repeat(32),id2="b".repeat(32);
 const r={id,author:id2,group:"peer",at:now,rank:1,likes:60,comments:16,price:590,age:0.7,tags:53,bodyChars:2287,explicitTag:false};
 const b=["有料note","アルゴリズム","noteアルゴリズム","収益化","note有料記事","有料記事"].map(topic=>({topic,kind:"topic",at:now,depth:1,listingIds:[id],ownListed:0,httpFreshness:"recent_http_response",rows:[r]}));
 const p=priorityStudy(b);assert.equal(p.allPriority,1);assert.equal(p.uniqueListed,1);assert.equal(p.multi[0].likes,60);
 assert.equal(priorityStudy([{...b[0],httpFreshness:"stale"}]).details.length,0);
 const html=await readFile(new URL("../public/algorithm-research.html",import.meta.url),"utf8");
 assert.ok(html.includes('action:"observe",topic'));assert.ok(html.includes("metaHttp?.freshness"));
 const server=await readFile(new URL("../supabase/functions/insight-algorithm-archive/index.ts",import.meta.url),"utf8");
 assert.ok(server.includes('if(action==="observe")'));assert.doesNotMatch(server,/\.upload\(|\.update\(/);
});

test("all six priority surfaces are selectable with exact keyword values",async()=>{for(const topic of ["有料note","アルゴリズム","noteアルゴリズム","収益化","note有料記事","有料記事"])assert.ok(validGenre("note運用",topic));assert.equal(inferGenre("note収益化").sub,"収益化");assert.equal(inferGenre("noteアルゴリズム").sub,"noteアルゴリズム");assert.equal(inferGenre("note有料記事の書き方").sub,"note有料記事");const ui=await readFile(new URL("../src/algorithm-article-studio.tsx",import.meta.url),"utf8");assert.ok(ui.includes("note収益化（#収益化）"));assert.ok(ui.includes("key={g} value={g}"));});

test("all six research topics are distinct and selectable",async()=>{const {PRIORITY_TOPICS}=await import("../public/algorithm-research-local.mjs");assert.equal(PRIORITY_TOPICS.length,6);assert.equal(new Set(PRIORITY_TOPICS).size,6);for(const t of PRIORITY_TOPICS)assert.ok(validGenre("note運用",t));});

test("editorial contract turns actual comparison into a topic-specific writing and revision plan",()=>{
 const sample={titleChars:20,bodyChars:1511,headings:3,introChars:50,likes:508,comments:22,ratings:null,price:100,tags:["有料note"]};
 const report=evidenceSummary({keyword:"収益化",at:"2026-12-07T00:00:00Z",depth:48,top:Array(3).fill(sample),control:Array(3).fill({...sample,bodyChars:761,likes:177,comments:18,tags:["収益化"]})});
 const e={id:"local-topic-v1-収益化",title:"収益化：比較",body:"観測のみ",tags:"収益化",level:"実測",source:"test"};
 const p=attachKnowledge("元の指示",[e],{mode:"new",topic:"収益化",report});
 assert.match(p.plan,/公開本文字数 1511（3件）対761（3件）/);
 assert.match(p.plan,/公開スキ 508（3件）対177（3件）/);
 assert.match(p.plan,/一般的な料理・生活の架空例を主役にしない/);
 assert.match(p.text,/独立した記事タイトル必須/);assert.match(p.text,/不合格の項目があれば回答前に原稿を修正/);
 assert.doesNotMatch(p.plan,/高評価 0/);
 const other=attachKnowledge("本人原稿",[e],{mode:"draft",topic:"AIイラスト",report});
 assert.doesNotMatch(other.plan,/1511|3000〜5000/);assert.match(other.plan,/既存の題材・体験・主張・有料境界を保持/);assert.match(other.plan,/標本不足または未取得/);
 assert.match(attachKnowledge("本人原稿",[],{mode:"published",topic:"収益化",report:null}).plan,/同テーマの採用資料：なし/);
 const direct={...e,id:"R-PRIORITY-REVENUE-20261207"};
 assert.equal(chooseKnowledge([{...e,id:"always",always:true},direct],"収益化","")[0].id,direct.id);
});

test("experimental rank calculation handles comments, ratings, time and missing values",async()=>{
 const {rankScore,RANK_MODEL,rankModelEvidence}=await import("../public/algorithm-research-local.mjs");
 assert.deepEqual(RANK_MODEL,{commentWeight:0.2,ratingWeight:0.05,decay:0.9});
 const free={likes:100,comments:10,price:0,ratings:null,age:0};
 assert.equal(rankScore(free).score,102);
 assert.equal(rankScore({...free,price:100,ratings:10}).score,153);
 assert.equal(rankScore({...free,price:100,ratings:null}),null);
 assert.equal(rankScore({...free,comments:null}),null);
 assert.equal(rankScore({...free,age:-1}),null);
 assert.ok(Math.abs(rankScore({...free,age:9}).score-102/Math.pow(10,.9))<1e-10);
 // Anonymized four-article reproduction; only the ordering is fitted, not an official rule.
 const rows=[{likes:2867,comments:27,ratings:343,price:100,age:27.43},{likes:580,comments:26,ratings:50,price:500,age:13.07},{likes:153,comments:29,ratings:32,price:590,age:1.414},{likes:972,comments:0,ratings:null,price:0,age:20.83}];
 const scores=rows.map(r=>rankScore(r)).map(x=>x.score);
 assert.ok(scores.every((v,i)=>i===0||scores[i-1]>v));
 const at="2026-12-08T00:00:00Z",id=i=>String(i).padStart(32,"0");
 const row=(i,r,rank,group="peer")=>({id:id(i),author:id(i),at,rank,group,tags:2,titleChars:20,bodyChars:500,headings:2,linkedNotes:0,...r});
 const b={id:id(99),at,topic:"収益化",kind:"topic",depth:30,rows:[row(1,{...free,age:1},1),row(2,{...free,age:1,likes:80},16),row(3,{...free,price:100,ratings:null},2),row(4,{...free,price:100,ratings:5},17),row(5,free,3,"own")]};
 const e=rankModelEvidence([b,b],"収益化",id(5));
 assert.equal(e.freeArticles,2);assert.equal(e.paidArticles,2);assert.equal(e.paidRatingsMissing,1);
 assert.equal(e.free.n,1);assert.equal(e.free.modelWins,1);assert.equal(e.freeMatched.n,1);assert.equal(e.paid.n,0);
 assert.equal(e.sameTopicFree.n,1);assert.equal(e.selected.calculation.score,102);
 const output=attachKnowledge("元の指示",[],{mode:"new",topic:"収益化",rankEvidence:e,intent:"free"});
 assert.match(output.text,/暫定順位モデル/);assert.match(output.text,/無料記事を伸ばす/);assert.match(output.text,/高評価未取得 1記事/);assert.match(output.text,/無料・選択テーマ：1組/);
 assert.match(output.text,/公式式・最適係数・順位保証ではない/);
 assert.match(attachKnowledge("原稿",[],{mode:"published",topic:"収益化",rankEvidence:e}).plan,/暫定点 102.00/);
 assert.match(attachKnowledge("原稿",[],{mode:"new",topic:"収益化",intent:"paid"}).plan,/今回の制作目的：有料記事/);
 assert.doesNotMatch(attachKnowledge("原稿",[],{mode:"draft",topic:"収益化",intent:"paid"}).plan,/今回の制作目的：有料記事/);
});

test("research model trials compare mixed cohorts without changing the adopted coefficients",async()=>{
 const {rankScore,rankModelEvidence,RANK_MODEL}=await import("../public/algorithm-research-local.mjs");
 const at="2026-12-08T00:00:00Z",id=i=>String(i).padStart(32,"0");
 const row=(i,rank,price,ratings,likes,comments=0)=>({id:id(i),author:id(i),at,rank,group:"peer",age:5,price,ratings,likes,comments,tags:2,titleChars:20,bodyChars:100,headings:1,linkedNotes:0});
 const b={id:id(99),at,topic:"noteアルゴリズム",kind:"topic",depth:30,rows:[row(1,1,100,10,80,10),row(2,2,0,null,100),row(3,3,100,null,200),row(4,16,0,null,70)]};
 const model=rankModelEvidence([b],"noteアルゴリズム");
 assert.equal(model.mixed.n,2);assert.equal(model.mixed.modelWins,2);assert.equal(model.paid.n,0);assert.equal(model.paidRatingsMissing,1);
 assert.equal(model.byTopic[0].mixed.n,2);
 const trial=rankModelEvidence([b],"noteアルゴリズム",null,{commentWeight:0,ratingWeight:0,decay:0});
 assert.equal(trial.mixed.modelWins,1);assert.equal(RANK_MODEL.ratingWeight,.05);assert.equal(rankScore(b.rows[0]).rating,1.5);
 assert.equal(rankModelEvidence([b],"noteアルゴリズム").mixed.modelWins,2);
 const read=p=>readFile(new URL("../"+p,import.meta.url),"utf8");
 const ui=await read("src/algorithm-lab-archive.tsx"),html=await read("public/algorithm-research.html"),server=await read("supabase/functions/insight-algorithm-archive/index.ts");
 assert.ok(ui.includes("<RankResearch/>"));assert.ok(ui.includes("readLocalRankEvidence"));assert.ok(html.includes("rankModelEvidence(rows,"));
 assert.ok(server.includes('button[aria-label="高評価したユーザー"]'));assert.ok(server.includes('m.ratingSource="public_html"'));
 assert.ok(html.includes('a.metrics?.ratingSource==="public_html"?null'));
 const start=server.indexOf("function parsePublicRatingCount("),end=server.indexOf("async function scan(",start);
 const source=server.slice(start,end).replace("labels:string[]):number|null","labels)").replace("new Set<number>()","new Set()");
 const parse=Function(source+";return parsePublicRatingCount;")();
 assert.equal(parse(["32人が高評価"]),32);assert.equal(parse(["1,234人が高評価"]),1234);assert.equal(parse(["0人が高評価"]),0);
 assert.equal(parse([]),null);assert.equal(parse(["153スキ"]),null);assert.equal(parse(["32人が高評価","33人が高評価"]),null);
});

test("free-first research separates authors and time, keeps low-like samples and makes no unsupported coefficient adoption",async()=>{
 const {freeFirstStudy,rankModelEvidence,RANK_MODEL}=await import("../public/algorithm-research-local.mjs");
 const id=i=>String(i).padStart(32,"0");
 const batch=(i,topic,at,rows,sampling="balanced")=>({id:id(i),topic,kind:"topic",at,depth:40,httpFreshness:"recent_http_response",sampling,rows:rows.map(r=>({...r,at}))});
 const row=(i,rank,likes,age,extra={})=>({id:id(i),author:id(i),group:"peer",rank,likes,age,price:0,comments:0,ratings:null,tags:2,titleChars:20,bodyChars:100,headings:1,linkedNotes:0,...extra});
 const t1="2026-12-06T00:00:00Z",t2="2026-12-08T00:00:00Z";
 const old=batch(90,"読書",t1,[row(1,1,50,1),row(2,16,80,30)]);
 const recent=batch(91,"読書",t2,[row(3,1,30,1,{keywordInBody:true}),row(4,16,100,30),row(5,2,200,2,{price:500,ratings:20}),row(6,3,999,1,{group:"own"}),row(7,17,20,2,{author:id(3)})],"free-focused");
 const other=batch(92,"AIイラスト",t2,[row(8,1,60,1),row(9,16,100,30)]);
 const report=freeFirstStudy([old,recent,other],"読書");
 assert.equal(report.articles,7);assert.equal(report.low.le50,2);assert.equal(report.low.le200,3);assert.equal(report.low.sameTopic[0].likes,30);
 assert.equal(report.selected.status,"insufficient");assert.equal(report.selected.coefficients,null);
 assert.equal(report.focused,1);assert.equal(report.heldout.folds,0);assert.equal(report.structure.sameTopic.length,11);
 assert.ok(report.pairs>0);assert.equal(report.heldout.adopted.n,0);assert.equal(RANK_MODEL.decay,.9);
 const cohort=(start)=>Array.from({length:6},(_,i)=>row(start+i,i+1,100+i,5,{comments:6-i}));
 const train=batch(93,"創作",t1,cohort(100)),testBatch=batch(94,"創作",t2,cohort(200));
 const validated=freeFirstStudy([train,testBatch],"創作").selected;
 assert.equal(validated.train,15);assert.equal(validated.test,15);assert.equal(validated.status,"validated_candidate");assert.equal(validated.validation.wins,15);assert.ok(validated.coefficients.commentWeight>1);
 const leakage=freeFirstStudy([train,batch(95,"創作",t2,cohort(100))],"創作").selected;
 assert.equal(leakage.train,0);assert.equal(leakage.coefficients,null);
 const m=rankModelEvidence([old,recent,other],"読書");const p=attachKnowledge("原稿",[],{mode:"new",topic:"読書",rankEvidence:{...m,freeStudy:report},intent:"free"});
 assert.match(p.plan,/無料記事専用・ジャンル横断検証/);assert.match(p.plan,/選択テーマの匿名事例：1番目、スキ 30/);assert.match(p.plan,/選択テーマの係数は保留/);
 assert.doesNotMatch(p.plan,/選択テーマの検証候補：/);
 const html=await readFile(new URL("../public/algorithm-research.html",import.meta.url),"utf8"),server=await readFile(new URL("../supabase/functions/insight-algorithm-archive/index.ts",import.meta.url),"utf8");
 assert.ok(html.includes('action:"observe",topic,focus:"free"'));assert.ok(server.includes('num(data.price)!==0'));assert.ok(server.includes('m.keywordInBody'));assert.ok(server.includes('requests>=18'));assert.doesNotMatch(server,/\.upload\(|\.update\(/);
});

import {paidOrder,targetListing,yearHistory,sameAccess} from "../supabase/functions/insight-algorithm-research/papers.ts";
test("the primary public page distinguishes replacement, absence and missing data",()=>{
 const base="https://note.com/ss_yr/n/",target=base+"n000000000001";
 const page={surface:{keyword:"読書",at:"2026-12-15T00:00:00Z",ok:true,depth:1},urls:[base+"n000000000002"]};
 assert.equal(targetListing(page,target).position,null);
 assert.equal(targetListing(page,target).otherPosition,1);
 assert.equal(targetListing({...page,urls:[target]},target).position,1);
 assert.equal(targetListing({...page,urls:["https://note.com/other/n/n000000000003"]},target).otherPosition,null);
 assert.equal(targetListing(null,target),null);
});
test("paid pairs exclude free, unknown, missing and unmatched ages and retain real zeros",()=>{
 const rank=(rank,price,ratings,likes,published="2026-12-13")=>({rank,item:{price,ratings,likes,published}});
 const out=paidOrder([rank(1,150,12,10),rank(2,100,0,14),rank(3,100,null,10),rank(4,0,0,1),rank(5,null,12,20),rank(6,100,3,9,"2025-10-02")],"2026-12-15");
 assert.equal(out.pairs,1);assert.equal(out.missing,1);
 assert.deepEqual([out.likes,out.ratings,out.weighted],[0,1,1]);
 assert.ok(sameAccess({price:0},"free"));assert.ok(!sameAccess({price:null},"free"));
});
test("official 365-day series stay independent of recent and all-time snapshots",()=>{
 const source={period_start:"2025-12-16",period_end:"2026-12-15",period_type:"custom",captured_at:"2026-12-15T12:00:00Z",
  raw_data:{availableTotals:{impressions:true,pageViews:false},chartSeries:[{granularity:"MONTH",startDate:"2026-11-01",endDate:"2026-11-30",impressions:0,pageViews:40}]}};
 const annual=yearHistory(source);
 assert.equal(annual.rows.length,1);assert.equal(annual.rows[0].impressions,0);assert.equal(annual.rows[0].views,null);
 assert.equal(yearHistory({...source,period_start:"2026-12-09"}),null);
 assert.equal(yearHistory({...source,period_type:"all"}),null);
});


import {publicPeerSample} from "../src/algorithm-lab-growth.ts";
test("public comparison follows keyword positions with distinct peers and no owner anchor",()=>{
 const topic="読書",at="2026-12-29T01:00:00Z";
 const urls=Array.from({length:24},(_,i)=>"https://note.com/writer"+(i===15?0:i)+"/n/n"+String(i).padStart(12,"0"));
 const page={kind:"keyword",status:"ok",at,urls};
 const articles=urls.map((url,i)=>({url,status:"ok",group:"peer",observedAt:at,
   metrics:{...sample,likes:i,tags:["読書","読書",url,"@private",null],title:"PRIVATE_TITLE"}}));
 const archive={kind:"topic",topic,at,surfaces:[{...page,kind:"hashtag",urls:[...urls].reverse()},page],articles:[...articles].reverse()};
 const peers=publicPeerSample(archive,topic,"free");
 assert.deepEqual(peers.top.map(x=>x.likes),[0,1,2,3,4,5,6,7]);
 assert.deepEqual(peers.control.map(x=>x.likes),[16,17,18,19,20,21,22]);
 assert.deepEqual(evidenceSummary(peers).commonTags,[{tag:"読書",n:8}]);
 assert.doesNotMatch(JSON.stringify(peers),/https:|writer|PRIVATE_TITLE|@private/);
 urls[0]=articles[0].url=urls[0].replace("writer0","SS_YR");
 urls[1]=articles[1].url=urls[1].replace("note.com","note.com.example");
 articles[2].group="own";articles[3].status="failed";articles[4].observedAt="invalid";
 articles[5].metrics.price=500;articles[6].metrics.price="0";articles[7].metrics.comments=-1;
 const free=publicPeerSample(archive,topic,"free");
 assert.deepEqual(free.top.map(x=>x.likes),[7]);assert.equal(free.top[0].comments,null);
 assert.deepEqual(publicPeerSample(archive,topic,"paid").top.map(x=>x.likes),[5]);
 assert.deepEqual(publicPeerSample(archive,topic,"unknown").top.map(x=>x.price),[500,null,0]);
 assert.equal(publicPeerSample(archive,"旅行","free"),null);
 page.at="invalid";assert.equal(publicPeerSample(archive,topic,"free"),null);
 page.at=at;page.status="failed";assert.equal(publicPeerSample(archive,topic,"free"),null);
});
