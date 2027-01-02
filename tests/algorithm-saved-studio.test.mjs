import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import ts from "typescript";
import {PGlite} from "@electric-sql/pglite";
const get=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
const compilerOptions={module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022};
const load=async(source)=>import("data:text/javascript;base64,"+Buffer.from(ts.transpileModule(source,{compilerOptions}).outputText).toString("base64"));
const edge=await load(get("supabase/functions/insight-algorithm-research/saved-studio.ts").replace('import {load} from "npm:cheerio@1.0.0/slim";','const load=()=>{throw Error("No network in test")};'));
test("local observations are account scoped; foreign articles and invalid times are rejected",()=>{
 const at=new Date().toISOString(),articleUrl="https://note.com/alice/n/n0123456789ab";
 const row={kind:"paste",at,articleUrl,links:["https://note.com/bob/n/n123456789abc","https://note.com/bob/n/n123456789abc","https://evil.test/bob/n/n123456789abc"],cutoff:"2026-12-23T10:00:00Z"};
 assert.deepEqual(edge.normalizeObservation(row,"alice","member-a").payload.authors,["bob"]);
 assert.equal(edge.normalizeObservation(row,"carol","member-c"),null);
 assert.equal(edge.normalizeObservation({...row,at:"2099-01-01"},"alice","member-a"),null);
 assert.equal(edge.normalizeObservation({...row,cutoff:"2099-01-01"},"alice","member-a").payload.cutoff,null);
 const home=edge.normalizeObservation({kind:"home",at,positions:[{url:"https://note.com/bob/n/n123456789abc"},{url:articleUrl}]},"alice","member-a");
 assert.deepEqual(home.payload.positions,[{id:"n0123456789ab",position:2}]);assert.equal(home.member_id,"member-a");
});
test("account isolation, before/after, ambiguous time, duplicate actors and one shared lease in SQL",async()=>{
 const db=new PGlite();
 try{
 await db.exec("create role anon; create role authenticated; create role service_role; create table insight_public_likes(member_id text,article_key text,actor_url text,liked_at timestamptz); create table insight_notifications(member_id text,target_url text,notification_type text,occurred_at timestamptz,captured_at timestamptz,actor_url text); create table insight_public_articles(member_id text,article_key text,publish_at timestamptz);");
 await db.exec(get("supabase/migrations/20261224213000_algorithm_studio_saved_context.sql"));
 await db.exec(get("supabase/migrations/20261224213500_algorithm_studio_delta.sql"));
 const id="n0123456789ab",url="https://note.com/alice/n/"+id;
 for(const [member,actor,at] of [["a","bob","2026-12-23T10:00:00Z"],["a","cat","2026-12-23T11:00:00Z"],["a","dog",null],["b","cat","2026-12-23T12:00:00Z"]])await db.query("insert into insight_public_likes values($1,$2,$3,$4)",[member,id,"https://note.com/"+actor,at]);
 await db.query("insert into insight_notifications values ('a',$1,'like','2026-12-23T11:00:00Z',now(),'https://note.com/bob'),('a',$1,'rating',now(),now(),'https://note.com/bob'),('b',$1,'purchase',now(),now(),'https://note.com/cat')",[url]);
 const r=(await db.query("select insight_studio_article_reactions('a',$1,array['bob','cat'],'2026-12-23T10:30:00Z') as j",[id])).rows[0].j;
 assert.equal(r.savedLikeActors,3);assert.equal(r.before,1);assert.equal(r.after,1);assert.equal(r.matchedBefore,1);assert.equal(r.matchedAfter,1);assert.equal(r.unknownTime,1);assert.equal(r.notificationTypes.rating,1);assert.equal(r.notificationTypes.purchase,undefined);
 const n=(await db.query("select insight_studio_article_reactions('a',$1,array['bob'],null) as j",[id])).rows[0].j;assert.equal(n.before,null);assert.equal(n.matchedAfter,null);
 const claim=async()=> (await db.query("select insight_studio_claim_common() as b")).rows[0].b;
 assert.equal(await claim(),true);assert.equal(await claim(),false);
 const input=at=>JSON.stringify([{kind:"home",surface_key:"home",observed_at:at,payload:{positions:[]}}]);
 const delta=async at=>(await db.query("select insight_studio_save_delta('a',$1::jsonb) as n",[input(at)])).rows[0].n;
 assert.equal(await delta("2026-12-23T10:00:00Z"),1);assert.equal(await delta("2026-12-23T10:00:00Z"),0);assert.equal(await delta("2026-12-24T10:00:00Z"),1);assert.equal(await delta("2026-12-22T10:00:00Z"),0);
 const h=(await db.query("select payload from insight_studio_observations where member_id='a'")).rows[0].payload;assert.equal(h.history.length,1);
 assert.equal((await db.query("select has_table_privilege('authenticated','insight_studio_observations','select') as b")).rows[0].b,false);
 }finally{await db.close();}
});
test("tag candidates: stale evidence stays labeled, irrelevant terms and English substrings excluded, editor limit respected",async()=>{
 const stub='const GENRES={};const publicDraft=(v)=>v.split("【ここから有料】")[0];const isNarrativeTopic=()=>false;const stamp=x=>x;';
 const source=get("src/algorithm-lab-impact.tsx").split("\n").filter(l=>!l.startsWith("import ")).join("\n");
 // Extract pure tag logic, retaining helpers without rendering code.
 const pure=source.slice(source.indexOf("const fold="),source.indexOf("// Deliberately retain"))+source.slice(source.indexOf("function publicText("),source.indexOf("export function peerLines("));
 const {tagPlan}=await load(stub+pure);
 const at=new Date(Date.now()-3*86400000).toISOString(),entries=["入院生活","手術","無関係","AI","有料ネタ"].map(term=>({term,at,kind:"trend",category:"",source:"saved"}));
 const selected=tagPlan({keyword:"入院生活",tagEvidence:entries,tagLimit:2},"入院生活と手術、paid 【ここから有料】有料ネタ");
 assert.equal(selected.length,2);assert.deepEqual(new Set(selected.map(x=>x.term)),new Set(["入院生活","手術"]));assert.ok(selected.some(x=>x.reason.includes("古い保存分")));
});
test("tag evidence merges independent current surfaces and saved peer tags without unrelated or duplicate tags",async()=>{
 const stub='const GENRES={};const publicDraft=(v)=>v.split("【ここから有料】")[0];const isNarrativeTopic=()=>false;const stamp=x=>x;';
 const source=get("src/algorithm-lab-impact.tsx").split("\n").filter(l=>!l.startsWith("import ")).join("\n");
 const pure=source.slice(source.indexOf("const fold="),source.indexOf("// Deliberately retain"))+source.slice(source.indexOf("function publicText("),source.indexOf("export function peerLines("));
 const {tagPlan}=await load(stub+pure);
 const at=new Date(Date.now()-60000).toISOString(),row=(term,kind,category="")=>({term,kind,category,at,source:"public"});
 const entries=[row("入院生活","trend"),row("手術","category","健康"),row("手術","category","日記"),row("手術","category","日記"),row("手術","popular"),row("無関係","trend"),row("限定内容","category","健康")];
 const r=tagPlan({keyword:"入院生活",archive:{date:"2026-12-23",tagSample:5,commonTags:[{tag:"闘病生活",n:4},{tag:"無関係",n:5}]},tagEvidence:entries,tagLimit:30},"入院生活、手術、闘病生活【ここから有料】限定内容");
 assert.deepEqual(new Set(r.map(x=>x.term)),new Set(["入院生活","手術","闘病生活"]));
 assert.match(r.find(x=>x.term==="手術").reason,/複数カテゴリ2面/);assert.match(r.find(x=>x.term==="手術").reason,/掲載面2種/);
 assert.match(r.find(x=>x.term==="闘病生活").reason,/保存観測.*4\/5/);
});
test("saved maker uses a verified session, explicit maker lookup only and no timer poll",()=>{
 const ui=get("src/algorithm-saved-studio.tsx"),server=get("supabase/functions/insight-algorithm-research/index.ts"),capture=get("public/insight-studio-capture-v1.js");
 assert.match(server,/if\(b.action==="studio-context"\)\{[\s\S]*?await savedStudio\(db,identity,b,publicBody\)/);
 assert.match(server,/if\(identity.account!=="ss_yr"\)/);
 assert.ok(server.indexOf('if(identity.account!=="ss_yr")')<server.indexOf('if(b.action==="studio-context")'));
 assert.doesNotMatch(ui.slice(ui.indexOf("const prepare="),ui.indexOf("const p=context")),/fetch\(/);
 assert.match(ui,/if\(input.refreshResearch===true\)/);assert.match(ui,/await refresh\(true,selected,/);assert.match(ui,/comparison\?\.key===key/);assert.match(server,/b.includeComparison===true/);assert.match(server,/compressedTopic\(keyword,target,access\)/);
 assert.doesNotMatch(ui+capture,/setInterval\(/);
 assert.doesNotMatch(capture,/GM\.|fetch\(|addEventListener/);assert.doesNotMatch(ui,/insight-studio-request-observations/);assert.match(get("src/member-insight-analysis-hub.tsx"),/const canStudio=canLab/);
});
test("unlinked member receives public-only results and no private selected-article history",async()=>{
 const scopeCalls=[];
 const db={from(table){const state={table,filters:[]};scopeCalls.push(state);const q={};for(const method of ["select","eq","order","limit","in","or"]){q[method]=(...args)=>{state.filters.push([method,...args]);return q;};}q.maybeSingle=()=>q;q.then=(ok)=>Promise.resolve({data:table==="insight_studio_observations"?null:table==="insight_notification_profiles"?null:[],error:null}).then(ok);return q;},rpc(){throw Error("unlinked must not read private reaction history");}};
 const r=await edge.savedStudio(db,{account:"alice",member:"member-a"},{articleId:"n0123456789ab",observations:[],needKnowledge:true});
 assert.equal(r.linked,false);assert.equal(r.personal.reactions,null);assert.equal(r.knowledge,undefined);assert.equal(scopeCalls.length,6);
 for(const call of scopeCalls.filter(c=>c.table.startsWith("insight_dashboard")||c.table.startsWith("insight_public")||c.table==="insight_notification_profiles"))assert.ok(call.filters.some(f=>f[0]==="eq"&&f[1]==="member_id"&&f[2]==="member-a"));
});

test("standalone research hides even its heading until owner authorization and after an account switch",async()=>{
 const {JSDOM}=await import("jsdom"),mod=await import("../public/algorithm-research-local.mjs");
 const html=get("public/algorithm-research.html"),script=html.split('<script type="module">')[1].split("</script>")[0].replace(/import \{([^}]+)\} from "[^"]+";/,'const {$1}=window.__mod;');
 for(const scenario of ["loggedout","member","owner"]){
  const {window:w}=new JSDOM(html,{url:"https://mumei-s.github.io/note-insight/algorithm-research.html",runScripts:"outside-only"});
  try{
   w.__mod=mod;w.TextEncoder=TextEncoder;w.TextDecoder=TextDecoder;w.AbortSignal=AbortSignal;
   const key="mumei-insight-access-token";
   if(scenario!=="loggedout")w.localStorage.setItem(key,scenario);
   let requests=0;w.fetch=async()=>{requests++;return {status:scenario==="owner"?200:403,ok:scenario==="owner",json:async()=>({ok:scenario==="owner",files:[]})}};
   const hidden=()=>["research-heading","panel","manage"].every(id=>w.document.getElementById(id).hidden);
   assert.ok(hidden());assert.equal(w.document.title,"INSIGHT");
   w.eval(script);await new Promise(resolve=>setImmediate(resolve));
   if(scenario==="owner"){
    assert.equal(requests,1);assert.ok(["research-heading","panel","manage"].every(id=>!w.document.getElementById(id).hidden));assert.equal(w.document.title,"ALGORITHM RESEARCH");
    w.localStorage.setItem(key,"member");w.dispatchEvent(new w.StorageEvent("storage"));assert.ok(hidden());assert.equal(w.document.title,"INSIGHT");
   }else{assert.ok(hidden());assert.equal(w.document.title,"INSIGHT");assert.equal(requests,scenario==="member"?1:0);}
  }finally{w.close();}
 }
});

test("retired observations do not upload even from an older client",async()=>{
 const calls=[],db={from(table){const q={};for(const method of ["select","eq","order","limit","in","or","like"]){q[method]=()=>q;}q.maybeSingle=()=>q;q.then=(ok)=>Promise.resolve({data:table==="insight_studio_observations"||table==="insight_notification_profiles"?null:[],error:null}).then(ok);return q;},
 rpc(name,args){calls.push({name,args});if(name==="insight_studio_save_delta")return Promise.resolve({data:1,error:null});if(name==="insight_studio_participant_research")return Promise.resolve({data:null,error:null});throw Error(name);}};
 const at=new Date().toISOString(),row={kind:"home",at,surface:"home",positions:[{url:"https://note.com/ss_yr/n/n123456789abc"}]};
 const r=await edge.savedStudio(db,{account:"ss_yr",member:"owner"},{observations:[row,{kind:"bad",at}]});
 assert.deepEqual(r.observationReceipt,{received:2,accepted:0,advanced:0,latestAt:null});assert.equal(calls.length,1);assert.equal(calls[0].name,"insight_studio_participant_research");
});

test("compressed comparison reads only saved peer samples of the requested access, leaving mixed legacy mode intact",async()=>{
 const source=get("supabase/functions/insight-algorithm-research/index.ts"),fn=source.slice(source.indexOf("async function compressedTopic("),source.indexOf("async function archivedTopic("));
 const growthModule="data:text/javascript;base64,"+Buffer.from(get("public/algorithm-peer-growth.mjs")).toString("base64");
 const stub=`import {gzipSync} from "node:zlib";
 import {peerGrowthSummary} from "${growthModule}";
 const sha=async()=>"0123456789abcdef";const ARCHIVE_PREFIX="v1",ARCHIVE_BUCKET="archive",count=x=>typeof x==="number"?x:null;
 const canonical=x=>x;const sameAccess=(x,a)=>a==="free"?x.price===0:x.price>0;
 const urls=["https://note.com/peer1/n/n123456789abc","https://note.com/peer2/n/n123456789abd","https://note.com/peer3/n/n123456789abe","https://note.com/ss_yr/n/n123456789abf"];
 const batch={topic:"入院生活",at:"2026-12-23T00:00:00Z",surfaces:[{kind:"keyword",status:"ok",urls}],articles:urls.map((url,i)=>({url,group:i===3?"own":"peer",status:"ok",metrics:{price:[0,500,null,0][i],tags:[["手術"],["有料note"],["不明"],["本人"]][i]}}))};
 const db={storage:{from(){return {list:async()=>({data:[{name:"0123456789abcdef_1798000000000_abcd1234.json.gz"}]}),download:async()=>({data:new Blob([gzipSync(JSON.stringify(batch))])})}}}};
 const savedComparison=(e,urls,target,byUrl)=>({e,target,byUrl:[...byUrl.keys()]});`;
 const {compressedTopic}=await load(stub+fn+"\nexport {compressedTopic};");
 const free=await compressedTopic("入院生活","","free"),paid=await compressedTopic("入院生活","","paid"),mixed=await compressedTopic("入院生活");
 assert.deepEqual(free.e.top.map(x=>x.tags),[["手術"]]);assert.deepEqual(paid.e.top.map(x=>x.tags),[["有料note"]]);assert.equal(mixed.e.top.length,3);
});

test("maker uses selected article and topic in one explicit request, never transmits draft text, and ordinary account does not mount",async t=>{
 const {sceneFixture,pause}=await import("./react-scene-fixture.mjs");const React=await import("react");
 const calls=[];let props;
 const id="n0123456789ab",topic="入院生活",token="owner-test";
 const at=new Date().toISOString(),context={ok:true,account:"ss_yr",linked:true,at,entries:[],status:{},articles:[{id,title:"入院生活の記録"}],knowledge:[{id:"retained"}],personal:null};
 const h=await sceneFixture(t,{globals:{queueMicrotask},dependencies:{
 "./algorithm-article-studio":{AlgorithmArticleStudio:p=>{props=p;return React.createElement("div",{"data-maker":true})}},
 "./algorithm-lab-studio":{inferGenre:()=>({sub:topic}),publicDraft:s=>s.split("【ここから有料】")[0],studioPrompt:()=> "prompt"},
 "./insight-saved-view":{readSavedInsightView:()=>null,writeSavedInsightView:()=>{}},
 "./insight-account-store":{INSIGHT_TOKEN_KEY:"fixture-token"}
 },fetch:async(_url,init)=>{const b=JSON.parse(init.body);calls.push(b);return Response.json({...context,...(b.includeComparison?{personal:{articleId:id,publicBody:"入院生活の公開本文",publicBodyAt:at,positions:[]},comparison:{key:[topic,id,"unknown"].join("|"),archive:null,available:true}}:{})})}});
 h.w.localStorage.setItem("fixture-token",token);
 h.w.addEventListener("insight-studio-request-observations",e=>h.w.dispatchEvent(new h.w.CustomEvent("insight-studio-observations",{detail:{...e.detail,rows:[]}})));
 const {SavedArticleStudio:C}=h.load("src/algorithm-saved-studio.tsx");
 await h.render(C,{account:"participant",token});assert.equal(h.w.document.querySelector("[data-maker]"),null);assert.equal(calls.length,0);
 await h.render(C,{account:"ss_yr",token});await React.act(async()=>{await pause();await pause()});
 assert.equal(calls.length,1);assert.ok(props.library.articles.some(a=>a.id===id));assert.equal(props.contextLoading,false);
 let result;await React.act(async()=>{result=await props.prepare({mode:"published",articleId:id,topic,refreshResearch:true,draft:"PRIVATE_DRAFT"},new AbortController().signal)});
 assert.equal(calls.length,2);assert.equal(calls[1].topic,topic);assert.equal(calls[1].articleId,id);assert.equal(calls[1].readBody,true);assert.ok(!JSON.stringify(calls[1]).includes("PRIVATE_DRAFT"));
 assert.equal(result.original,"入院生活の公開本文");assert.equal(result.archiveAvailable,true);
 await React.act(async()=>{await props.prepare({mode:"published",articleId:id,topic,refreshResearch:false},new AbortController().signal)});
 assert.equal(calls.length,2);
});


test("tag traffic uses only explicit article tag referrers and same-period measured PV; no account totals, duplicate windows or foreign rows",()=>{
 const now=Date.parse("2026-12-28T04:00:00Z"),at=h=>new Date(now+h*3600000).toISOString();
 const snap=(id,h,period="week",start="2026-12-22")=>({id,official_collected_at:at(h),captured_at:at(h+0.1),period_type:period,period_start:start,period_end:"2026-12-28",dashboard_schema_version:5,available:{pageViews:true,impressions:true}});
 const a="n0123456789ab",b="n0123456789ac",c="n0123456789ad";
 const row=(id,k,pv,imp,traffic=[],account="ss_yr",type="article")=>({snapshot_id:id,url:"https://note.com/"+account+"/n/"+k,content_type:type,page_views:pv,impressions:imp,traffic_sources:traffic,extra:{availableMetrics:{pageViews:true,impressions:true}}});
 const sources=[{source:"note.com",pv:60},{source:"no referrer",pv:20},{source:"https://note.com/tag/手術",pv:12},{source:"https://note.com/tag/手術",pv:12},{source:"https://note.com/hashtag/未流入",pv:0},{source:"https://evil.test/tag/手術",pv:999}];
 const snaps=[snap(1,-4),snap(2,-1),snap(3,-1,"month","2026-12-01"),snap(4,-4,"week","2026-12-21")];
 const rows=[row(1,a,20,100),row(2,a,100,300,sources),row(3,a,500,900,[{source:"https://note.com/tag/手術",pv:100}]),row(1,b,50,100),row(2,b,60,200),row(4,c,50,100),row(2,c,70,200),row(2,"n0123456789ae",500,1000,sources,"other"),row(2,"n0123456789af",500,1000,sources,"ss_yr","membership")];
 const common=[{kind:"popular",term:"個人賞",at:at(-2),depth:50,positions:[{account:"ss_yr",id:a,position:1},{account:"ss_yr",id:b,position:2},{account:"ss_yr",id:c,position:1}]},{kind:"new",term:"会話が苦手",at:at(-2),depth:50,positions:[{account:"ss_yr",id:a,position:3}]}];
 const r=edge.summarizeTagTraffic("ss_yr",snaps,rows,common,[],now);
 assert.equal(r.articleCount,3);
 const direct=r.tags.find(x=>x.term==="手術");assert.equal(direct.directPv,12);assert.equal(direct.directArticles,1);
 assert.equal(r.tags.find(x=>x.term==="未流入").directPv,0);
 const assoc=r.tags.find(x=>x.term==="個人賞");assert.equal(assoc.directPv,null);assert.equal(assoc.matchedArticles,2);assert.equal(assoc.matchedWindows,2);assert.equal(assoc.medianPvPerDay,360);assert.equal(assoc.medianConcurrentTags,1.5);
 assert.ok(!r.tags.some(x=>x.term==="note.com"||x.term==="no referrer"));
 const empty=edge.summarizeTagTraffic("ss_yr",snaps,[row(2,a,100,300,[{source:"note.com",pv:100}])],common,[],now);
 assert.equal(empty.tags.length,0);
});
test("tag selection puts verified PV first, uses attention before easy ranks, and never fills all slots with unmeasured tags",async()=>{
 const stub='const GENRES={};const publicDraft=(v)=>v.split("【ここから有料】")[0];const isNarrativeTopic=()=>false;const stamp=x=>x;';
 const source=get("src/algorithm-lab-impact.tsx").split("\n").filter(l=>!l.startsWith("import ")).join("\n");
 const pure=source.slice(source.indexOf("const fold="),source.indexOf("// Deliberately retain"))+source.slice(source.indexOf("function publicText("),source.indexOf("export function peerLines("));
 const {tagPlan}=await load(stub+pure);
 const at=new Date(Date.now()-60000).toISOString(),row=(term,kind)=>({term,kind,category:"",at,source:"public",position:1});
 const mk=(term,fields)=>({term,directArticles:0,directPv:null,directPvPerDay:null,matchedArticles:0,matchedWindows:0,medianPvPerDay:null,medianImpressionsPerDay:null,medianConcurrentTags:null,at,...fields});
 const candidates=["個人賞","受賞発表","特別賞","受賞作品","結果発表","審査員","コミュ力","人付き合いが苦手","会話が苦手"];
 const r={keyword:"コミュ障",tagLimit:6,tagEvidence:[...candidates.map(k=>row(k,"popular")),row("人付き合いが苦手","trend"),row("限定内容","trend")],tagTraffic:{status:"ok",at,tags:[mk("会話が苦手",{directArticles:2,directPv:90,directPvPerDay:6}),mk("個人賞",{matchedArticles:2,matchedWindows:2,medianPvPerDay:100,medianConcurrentTags:9}),mk("限定内容",{directArticles:3,directPv:999,directPvPerDay:800})]}};
 const picked=tagPlan(r,"コミュ障 "+candidates.join(" ")+"【ここから有料】限定内容");
 assert.deepEqual(picked.slice(0,3).map(x=>x.term),["コミュ障","会話が苦手","人付き合いが苦手"]);
 assert.ok(picked.length<=5);
 assert.ok(!picked.some(x=>x.term==="限定内容"));
 assert.match(picked.find(x=>x.term==="会話が苦手").reason,/直接流入 90PV/);
 assert.match(picked.find(x=>x.term==="個人賞").reason,/帰属不可.*直接PV未計測/);
});

test("owner diagnosis uses only the newest compatible article reading and keeps missing outcomes unknown",async t=>{
 const {sceneFixture}=await import("./react-scene-fixture.mjs");
 const token="owner-measurements",id="n0123456789ab",date="2026-12-26",at=h=>date+"T"+h+":00:00Z";
 const base={period:"week",start:"2026-12-20",end:date,at:at("08"),impressions:20,pv:0,likes:6,salesYen:null};
 const current={...base,at:at("10"),impressions:35,pv:4,likes:5,salesYen:0,traffic:[{source:"note.com",pv:2}]};
 const other={...base,at:at("09"),period:"month",pv:999};
 const repeat={...current,at:date+"T19:00:00+09:00"};
 const metrics=[base,other,current,repeat,{...base,at:at("07"),pv:55}];
 const paste={cutoff:at("09"),at:at("10"),authors:3};
 let calls=0;
 const h=await sceneFixture(t,{globals:{queueMicrotask},dependencies:{
  "./algorithm-article-studio":{AlgorithmArticleStudio:()=>null},
  "./insight-saved-view":{readSavedInsightView:()=>null,writeSavedInsightView:()=>{}},
  "./insight-account-store":{INSIGHT_TOKEN_KEY:"owner-session"}
 },fetch:async()=>{calls++;return Response.json({ok:true,account:"ss_yr",linked:true,at:at("10"),entries:[],status:{},articles:[{id,title:"確認用"}],personal:{articleId:id,metrics,paste,positions:[]}})}});
 const {articleMetricHistory:history,SavedArticleStudio}=h.load("src/algorithm-saved-studio.tsx");
 const {change}=history(metrics,paste);
 assert.equal(change.previous.at,base.at);
 assert.equal(change.impressions,15);assert.equal(change.pv,4);assert.equal(change.likes,-1);assert.equal(change.salesYen,null);
 assert.equal(metrics[0],base);
 for(const alternate of [other,repeat,{...base,start:"2026-12-19"},{...base,end:"2026-12-25"},{...base,at:"invalid"}]){
  assert.equal(history([alternate,current]).change,null);
 }
 assert.equal(history([current,{...base,start:null}]).change,null);
 assert.equal(history([current,base,{...other,at:at("11")}]).change,null);
 assert.equal(history([current,{...base,salesYen:0}]).change.salesYen,0);
 assert.equal(history([current,base],{cutoff:at("11")}).change.pasteNote,"");
 h.w.localStorage.setItem("owner-session",token);
 await h.render(SavedArticleStudio,{account:"ss_yr",token,initialArticle:id});
 const text=h.w.document.body.textContent;
 assert.equal(calls,1);
 assert.match(text,/表示 \+15 ／ PV \+4 ／ スキ -1/);
 assert.match(text,/売上差額（円） 未比較.*加入件数は未確認/);
 assert.match(text,/比較中に紹介の貼付あり.*内訳は集計期間全体.*増減の理由は特定できません/);
});
