import {peerGrowthSummary} from "./algorithm-peer-growth.mjs";
// Pure local research analysis. No network, private identifiers or server writes in its output.
export const DATA_KEY="insight-algorithm-local-observations:ss_yr:v1";
export const REPORT_KEY="insight-algorithm-local-report:ss_yr:v1";
export const KNOWLEDGE_KEY="insight-algorithm-knowledge:ss_yr:v1";
export const PRIORITY_TOPICS=["有料note","アルゴリズム","noteアルゴリズム","収益化","note有料記事","有料記事"];
const metrics=["likes","comments","tags","bodyChars","titleChars","headings","linkedNotes"];
export const labels={likes:"スキ",comments:"コメント",tags:"タグ数",bodyChars:"公開本文文字数",titleChars:"タイトル文字数",headings:"見出し数",linkedNotes:"本文内noteリンク数"};
const n=v=>typeof v==="number"&&Number.isFinite(v)&&v>=0?v:null;
const validDate=v=>typeof v==="string"&&Number.isFinite(Date.parse(v));
const hash=async s=>[...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s)))].slice(0,16).map(x=>x.toString(16).padStart(2,"0")).join("");
const med=xs=>{const v=xs.filter(x=>x!==null).sort((a,b)=>a-b);return !v.length?null:v.length%2?v[(v.length-1)/2]:(v[v.length/2-1]+v[v.length/2])/2;};
const norm=s=>String(s).normalize("NFKC").trim();
export async function compactArchive(b){
 if(!b||!validDate(b.at)||typeof b.topic!=="string"||b.topic.length>100||!Array.isArray(b.articles)||b.articles.length>100||!Array.isArray(b.surfaces))throw Error("観測ファイルの形式が違います");
 const topic=norm(b.topic),kind=b.kind==="reference"?"reference":"topic";
 const surface=b.surfaces.find(s=>s.kind==="keyword"&&s.status==="ok"&&Array.isArray(s.urls));
 const rows=[];
 for(const a of b.articles){
  if(a.status!=="ok"||typeof a.url!=="string"||!/^https:\/\/note\.com\/[a-z0-9_-]+\/n\/n[0-9a-f]{12}$/i.test(a.url))continue;
  const m=a.metrics||{},at=validDate(a.observedAt)?a.observedAt:b.at;
  const rank=surface?surface.urls.indexOf(a.url)+1:0;
  const group=a.url.toLowerCase().startsWith("https://note.com/ss_yr/n/")||a.group==="own"?"own":a.group==="reference"?"reference":kind==="reference"?"same_author":"peer";
  rows.push({id:await hash(a.url),author:await hash(a.url.split("/")[3]),group,at,rank:rank||null,explicitTag:Array.isArray(m.tags)?m.tags.some(t=>norm(t).toLowerCase()===topic.toLowerCase()):null,age:validDate(m.published)?n((Date.parse(at)-Date.parse(m.published))/86400000):null,price:n(m.price),ratings:n(m.ratings),introChars:n(m.introChars),images:n(m.images),keywordInTitle:typeof m.keywordInTitle==="boolean"?m.keywordInTitle:null,keywordInIntro:typeof m.keywordInIntro==="boolean"?m.keywordInIntro:null,keywordInBody:typeof m.keywordInBody==="boolean"?m.keywordInBody:null,...Object.fromEntries(metrics.map(k=>[k,k==="tags"?Array.isArray(m.tags)?m.tags.length:null:n(m[k])]))});
 }
 const listingIds=surface?await Promise.all(surface.urls.filter(u=>typeof u==="string"&&/^https:\/\/note\.com\/[a-z0-9_-]+\/n\/n[0-9a-f]{12}$/i.test(u)).slice(0,50).map(hash)):[];
 return {id:await hash(JSON.stringify([topic,b.at,rows])),at:b.at,topic,kind,sampling:b.sampling==="free-focused"?"free-focused":"balanced",depth:surface?surface.urls.length:0,listingIds,ownListed:surface?surface.urls.filter(u=>typeof u==="string"&&u.startsWith("https://note.com/ss_yr/n/")).length:null,httpFreshness:surface?.http?.freshness||"unverified",rows};
}
export function validCompact(b){
 return b&&typeof b.id==="string"&&/^[a-f0-9]{32}$/.test(b.id)&&validDate(b.at)&&typeof b.topic==="string"&&b.topic.length<=100&&["reference","topic"].includes(b.kind)&&Array.isArray(b.rows)&&b.rows.length<=100&&b.rows.every(r=>r&&/^[a-f0-9]{32}$/.test(r.id)&&/^[a-f0-9]{32}$/.test(r.author)&&["own","peer","reference","same_author"].includes(r.group)&&validDate(r.at)&&["rank","age","price","ratings",...metrics].every(k=>r[k]===null||n(r[k])!==null));
}

export function priorityStudy(batches){
 const accepted=batches.filter(b=>PRIORITY_TOPICS.includes(b.topic)&&b.kind==="topic"&&b.httpFreshness==="recent_http_response"&&Array.isArray(b.listingIds)&&b.listingIds.length===b.depth&&b.depth>0).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
 const latest=PRIORITY_TOPICS.flatMap(topic=>{const b=accepted.filter(b=>b.topic===topic).at(-1);return b?[b]:[]});
 const sets=new Map();for(const b of latest)for(const id of new Set(b.listingIds)){const t=sets.get(id)||[];t.push(b.topic);sets.set(id,t);}
 const latestRows=latest.flatMap(b=>b.rows.map(r=>({...r,topic:b.topic})));
 const sampled=[...new Set(latestRows.map(r=>r.id))];
 const multi=sampled.filter(id=>sets.get(id)?.length===PRIORITY_TOPICS.length).map(id=>{const rr=latestRows.filter(r=>r.id===id).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)),last=rr[0];return {group:last.group,positions:Object.fromEntries(latest.map(b=>[b.topic,b.listingIds.indexOf(id)+1||null])),likes:last.likes,comments:last.comments,price:last.price,age:last.age,tags:last.tags,bodyChars:last.bodyChars};}).sort((a,b)=>(a.positions[PRIORITY_TOPICS[2]]??99)-(b.positions[PRIORITY_TOPICS[2]]??99));
 const details=latest.map(b=>{const old=accepted.filter(x=>x.topic===b.topic&&Date.parse(x.at)<Date.parse(b.at)).at(-1);const common=old?b.listingIds.filter(id=>old.listingIds.includes(id)).length:null;return {topic:b.topic,at:b.at,depth:b.depth,ownListed:b.ownListed,sampled:b.rows.length,top:b.rows.filter(r=>r.rank!==null&&r.rank<=4).map(r=>({group:r.group,rank:r.rank,likes:r.likes,comments:r.comments,price:r.price,age:r.age,tags:r.tags,bodyChars:r.bodyChars,explicitTag:r.explicitTag})),repeat:old?{previousAt:old.at,common,spanHours:(Date.parse(b.at)-Date.parse(old.at))/3600000}:null};});
 return {details,uniqueListed:sets.size,allPriority:latest.length===PRIORITY_TOPICS.length?[...sets.values()].filter(t=>t.length===PRIORITY_TOPICS.length).length:null,uniqueSampled:sampled.length,multi};
}

export function analyze(batches){
 const bs=[...new Map(batches.filter(validCompact).map(b=>[b.id,b])).values()].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
 const rows=bs.flatMap(b=>b.rows.map(r=>({...r,topic:b.topic,kind:b.kind}))),peers=rows.filter(r=>r.group==="peer"&&r.kind==="topic"),unique=rs=>new Set(rs.map(r=>r.id)).size;
 const pairMap=new Map();
 for(const b of bs){if(b.kind!=="topic")continue;const top=b.rows.filter(r=>r.group==="peer"&&r.rank!==null&&r.rank>=1&&r.rank<=8),lower=b.rows.filter(r=>r.group==="peer"&&r.rank>=16&&r.rank<=23);
  for(const a of top)for(const c of lower)if(a.id!==c.id&&a.age!==null&&c.age!==null&&a.price!==null&&c.price!==null&&(a.price===0)===(c.price===0)&&Math.abs(a.age-c.age)<=Math.max(3,.25*Math.max(a.age,c.age)))pairMap.set(a.id+":"+c.id,{a,c,topic:b.topic});
 }
 const pairs=[...pairMap.values()];
 const comparisons=metrics.map(k=>{const p=pairs.filter(({a,c})=>a[k]!==null&&c[k]!==null);return {key:k,label:labels[k],n:p.length,higher:p.filter(({a,c})=>a[k]>c[k]).length,ties:p.filter(({a,c})=>a[k]===c[k]).length,lower:p.filter(({a,c})=>a[k]<c[k]).length,topics:new Set(p.map(x=>x.topic)).size};});
 const topics=[...new Set(bs.filter(b=>b.kind==="topic").map(b=>b.topic))].sort((a,b)=>a.localeCompare(b,"ja")).map(topic=>{
  const p=[...new Map(peers.filter(r=>r.topic===topic&&r.rank!==null&&(r.rank<=8||r.rank>=16&&r.rank<=23)).map(r=>[r.id,r])).values()];
  const group=rs=>({n:rs.length,metrics:Object.fromEntries(metrics.map(k=>[k,{n:rs.filter(r=>r[k]!==null).length,median:med(rs.map(r=>r[k]))}]))});
  const own=rows.filter(r=>r.topic===topic&&r.group==="own"&&r.rank!==null),ref=rows.filter(r=>r.topic===topic&&r.group==="reference"&&r.rank!==null);
  return {topic,top:group(p.filter(r=>r.rank<=8)),control:group(p.filter(r=>r.rank>=16)),ownBest:own.length?Math.min(...own.map(r=>r.rank)):null,referenceBest:ref.length?Math.min(...ref.map(r=>r.rank)):null};
 });
 const matchedPerDay=pairs.filter(({a,c})=>a.age>=1&&c.age>=1&&a.likes!==null&&c.likes!==null);
 const repeated=new Map();for(const r of peers){if(r.likes===null)continue;const a=repeated.get(r.id)||[];a.push(r);repeated.set(r.id,a);}
 const intervals=[...repeated.values()].filter(rs=>new Set(rs.map(r=>r.at)).size>=2).map(rs=>{const p=[...rs].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));return (Date.parse(p.at(-1).at)-Date.parse(p[0].at))/3600000;});
 return {version:1,priority:priorityStudy(bs),at:bs.at(-1)?.at||null,files:bs.length,observations:rows.length,uniqueArticles:unique(rows),peerArticles:unique(peers),peerCreators:new Set(peers.map(r=>r.author)).size,peerObservations:peers.length,topics,comparisons,pairs:pairs.length,pairTopics:new Set(pairs.map(p=>p.topic)).size,perDay:{n:matchedPerDay.length,higher:matchedPerDay.filter(({a,c})=>a.likes/a.age>c.likes/c.age).length},repeat:{articles:intervals.length,sixHours:intervals.filter(x=>x>=6).length,day:intervals.filter(x=>x>=24).length},coverage:{tags:rows.filter(r=>r.tags!==null).length,body:rows.filter(r=>r.bodyChars!==null).length,ratings:rows.filter(r=>r.ratings!==null).length}};
}
export function makeEntries(report){
 if(!report.files)return [];
 const date=report.at.slice(0,10),source="端末内の公開観測・"+report.files+"ファイル（最終観測 "+report.at+"）",level="実測相関・因果未確定";
 const general={id:"local-cross-v1",title:"全ジャンル横断・他者アルゴリズム比較",date,source,level,always:true,tags:"全ジャンル アルゴリズム 露出 スキ コメント タグ 記事制作 改稿",body:"他者"+report.peerCreators+"人・"+report.peerArticles+"記事、"+report.topics.length+"テーマ、延べ"+report.observations+"観測。上位1〜8位相当と比較16〜23位相当の同一掲載面、無料有料区分一致、公開後日数差が3日または長い方の25%以内の重複除外"+report.pairs+"組（"+report.pairTopics+"テーマ）。"+report.comparisons.map(m=>m.label+"：上位が大"+m.higher+"/"+m.n+"、同値"+m.ties+"、下位が大"+m.lower).join("。")+"。累計スキ/経過日数が上位側で高い組"+report.perDay.higher+"/"+report.perDay.n+"（日別の実測増加ではない）。24時間以上再観測の他者記事"+report.repeat.day+"件。サンプルは意図的抽出、相関のみ。各面の公式順位や重み、PV、因果は不明。関連性のないタグ増量、長文化、コメント要求を成功法則としない。新規制作はテーマ需要・対象読者・入口・独自性・回遊・関連タグを具体的に設計。改稿は表示不足と閲覧不足を切り分け、変更前後を同条件で検証。共同マガジンは研究対象外。"};
 const priority=report.priority?.details?.length?[{id:"local-priority-v1",title:"重点"+PRIORITY_TOPICS.length+"面・"+PRIORITY_TOPICS.join("／"),date,source,level,tags:PRIORITY_TOPICS.join(" ")+" note運用",body:"新しいHTTP応答を確認した最新観測のみ。"+JSON.stringify(report.priority)+"。抽出順は公式人気順位と断定しない。重点面の同時掲載・明示タグなし掲載・若い記事の上位例を区別する。価格やタグ数は因果ではない。本文の内容・実測と検証手順を優先し、単なる類似タグ列挙を避ける。売上・高評価・PVは未取得の場合推測しない。"}]:[];
 return [general,...priority,...report.topics.map((t,i)=>({id:"local-topic-v1-"+t.topic,title:t.topic+"：他者掲載面の比較",date,source,level,tags:t.topic+" アルゴリズム",body:"同テーマの重複除外上位群"+t.top.n+"、比較群"+t.control.n+"。"+metrics.map(k=>labels[k]+" 中央値 上位"+(t.top.metrics[k].median??"未取得")+"（"+t.top.metrics[k].n+"件）／比較"+(t.control.metrics[k].median??"未取得")+"（"+t.control.metrics[k].n+"件）").join("。")+"。公開後日数や価格は未調整の記述比較。3件未満なら判断材料不足。自記事の最良抽出位置 "+(t.ownBest??"未取得")+"。掲載面の抽出順は公式順位と断定しない。"}))];
}
export function mergeKnowledge(old,entries){
 if(!Array.isArray(old))throw Error("既存資料の形式を確認してください");
 const next=new Map(old.map(e=>[e.id,e]));for(const e of entries)next.set(e.id,e);return [...next.values()];
}

// Read-only transfer from existing archives. No new collection or server storage.
export async function syncSavedResearch({token,signal,valid=()=>true,onProgress=()=>{}}){
 const check=()=>{if(signal?.aborted||!valid())throw Error("本人認証が変更されました");};
 const call=async body=>{check();const res=await fetch("https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-algorithm-archive",{method:"POST",headers:{"Content-Type":"application/json","X-Insight-Token":token},body:JSON.stringify(body),cache:"no-store",signal});const p=await res.json();check();if(!res.ok||p.ok!==true)throw Error("保存観測の読み出しに失敗");return p};
 let pack={version:1,batches:[],manifest:[]};
 const raw=localStorage.getItem(DATA_KEY);
 if(raw){
  let decoded=raw;
  if(raw.startsWith("gz:")){
   const bytes=Uint8Array.from(atob(raw.slice(3)),x=>x.charCodeAt(0));
   const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")).getReader();
   let size=0;const decoder=new TextDecoder();decoded="";
   for(;;){const p=await reader.read();if(p.done)break;size+=p.value.byteLength;if(size>12000000){await reader.cancel();throw Error("端末データの上限を超えています");}decoded+=decoder.decode(p.value,{stream:true});}decoded+=decoder.decode();
  }
  pack=JSON.parse(decoded);
  if(!Array.isArray(pack.batches)||!pack.batches.every(validCompact)||!Array.isArray(pack.manifest))throw Error("端末の観測資料を確認してください");
 }
 const state=await call({action:"manifest"}),seen=new Set(pack.manifest),next=[...pack.batches];
 const missing=(state.files||[]).filter(f=>!seen.has(f.name));let failures=0,done=0;
 for(let i=0;i<missing.length;i+=3){
  check();
  const results=await Promise.all(missing.slice(i,i+3).map(async f=>{try{const p=await call({action:"export",name:f.name});return {name:f.name,batch:await compactArchive(p.archive)}}catch{return null}}));
  check();
  for(const v of results){done++;if(v){next.push(v.batch);seen.add(v.name)}else failures++;}
  onProgress(done,missing.length);
 }
 const batches=[...new Map(next.map(b=>[b.id,b])).values()],report=analyze(batches),entries=makeEntries(report);
 if(!report.peerArticles)throw Error("他者の記事観測を取得できませんでした");
 const data=JSON.stringify({version:1,batches,manifest:[...seen]});
 if(new TextEncoder().encode(data).length>12000000)throw Error("端末の展開上限です");
 let stored=data;
 if(typeof CompressionStream!=="undefined"){
  const blob=await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
  const bytes=new Uint8Array(await blob.arrayBuffer());let binary="";
  for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
  stored="gz:"+btoa(binary);
 }
 const old=JSON.parse(localStorage.getItem(KNOWLEDGE_KEY)||"[]"),knowledge=JSON.stringify(mergeKnowledge(old,entries)),summary=JSON.stringify(report);
 if(stored.length>1500000||new TextEncoder().encode(knowledge).length>2000000||summary.length>500000)throw Error("端末保存上限。既存資料は保持します");
 check();
 // Store the knowledge last, so a partial write never reports an applied study.
 localStorage.setItem(DATA_KEY,stored);localStorage.setItem(REPORT_KEY,summary);localStorage.setItem(KNOWLEDGE_KEY,knowledge);
 return {report,entries,failures};
}


// Experimental, not note's official scoring formula. Free means a confirmed public price of 0.
export const RANK_MODEL=Object.freeze({commentWeight:0.2,ratingWeight:0.05,decay:0.9});
export function rankScore(row,coefficients=RANK_MODEL){
 if(!row||[row.likes,row.comments,row.age,row.price].some(v=>n(v)===null))return null;
 if(row.price>0&&n(row.ratings)===null)return null;
 if([coefficients.commentWeight,coefficients.ratingWeight,coefficients.decay].some(v=>n(v)===null))return null;
 const base=row.likes+coefficients.commentWeight*row.comments;
 const rating=row.price===0?1:1+coefficients.ratingWeight*row.ratings;
 const time=Math.pow(1+row.age,-coefficients.decay),score=base*rating*time;
 return Number.isFinite(score)?{base,rating,time,score}:null;
}
export function rankModelEvidence(batches,topic,selectedId=null,coefficients=RANK_MODEL){
 const latest=new Map();
 for(const b of batches.filter(validCompact).filter(b=>b.kind==="topic"&&b.depth>0&&b.httpFreshness!=="stale").sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)))latest.set(b.topic+":"+(b.sampling||"balanced"),b);
 const free=new Set(),paid=new Set(),unknown=new Set(),freePairs=new Map(),paidPairs=new Map(),mixedPairs=new Map(),matched=new Map();
 let selected=null;
 for(const b of [...latest.values()].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at))){
  const peers=b.rows.filter(r=>r.group==="peer"&&r.rank!==null&&r.rank>0);
  for(const r of peers){
   if(r.price===0)free.add(r.id);
   else if(r.price>0){paid.add(r.id);if(r.ratings===null)unknown.add(r.id);}
  }
  const own=b.rows.find(r=>r.group==="own"&&r.id===selectedId);
  if(own&&(!selected||Date.parse(own.at)>Date.parse(selected.at))){
   selected={at:own.at,topic:b.topic,rank:own.rank,likes:own.likes,comments:own.comments,age:own.age,price:own.price,ratings:own.price===0?null:own.ratings,calculation:rankScore(own,coefficients)};
  }
  for(const a of peers)for(const z of peers){
   if(a.rank>=z.rank||a.id===z.id||a.price===null||z.price===null)continue;
   const sa=rankScore(a,coefficients),sz=rankScore(z,coefficients);if(!sa||!sz)continue;
   const v={topic:b.topic,model:Math.sign(sa.score-sz.score),likes:Math.sign(a.likes-z.likes)};
   const key=b.topic+":"+[a.id,z.id].sort().join(":");
   ((a.price===0)!==(z.price===0)?mixedPairs:a.price===0?freePairs:paidPairs).set(key,v);
   if(a.price===0&&z.price===0&&a.rank<=8&&z.rank>=16&&z.rank<=23&&Math.abs(a.age-z.age)<=Math.max(3,0.25*Math.max(a.age,z.age)))matched.set(key,v);
  }
 }
 const tally=vs=>{const a=[...vs];return {n:a.length,modelWins:a.filter(v=>v.model>0).length,modelTies:a.filter(v=>v.model===0).length,likesWins:a.filter(v=>v.likes>0).length,likesTies:a.filter(v=>v.likes===0).length,topics:new Set(a.map(v=>v.topic)).size};};
 const f=[...freePairs.values()],p=[...paidPairs.values()],m=[...matched.values()],mix=[...mixedPairs.values()];
 return {version:1,coefficients,at:[...latest.values()].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)).at(-1)?.at||null,freeArticles:free.size,paidArticles:paid.size,paidRatingsMissing:unknown.size,free:tally(f),freeMatched:tally(m),paid:tally(p),mixed:tally(mix),byTopic:[...new Set([...latest.values()].map(b=>b.topic))].map(topic=>({topic,free:tally(f.filter(v=>v.topic===topic)),paid:tally(p.filter(v=>v.topic===topic)),mixed:tally(mix.filter(v=>v.topic===topic))})),sameTopicFree:tally(f.filter(v=>v.topic===topic)),sameTopicPaid:tally(p.filter(v=>v.topic===topic)),selected};
}
export async function readLocalRankEvidence(topic,articleId,coefficients=RANK_MODEL,signal,access="unknown"){
 const raw=localStorage.getItem(DATA_KEY);if(!raw||signal?.aborted||typeof Worker==="undefined")return null;
 return await new Promise(resolve=>{let worker,timer;const finish=value=>{clearTimeout(timer);signal?.removeEventListener("abort",abort);worker?.terminate();resolve(value);};const abort=()=>finish(null);try{worker=new Worker(new URL(import.meta.url),{type:"module"});worker.onmessage=e=>finish(e.data?.result??null);worker.onerror=()=>finish(null);signal?.addEventListener("abort",abort,{once:true});timer=setTimeout(abort,8000);worker.postMessage({raw,topic,articleId,coefficients,access});}catch{finish(null);}});
}
// Diagnostic only. The public list's order does not identify its sort or the
// viewer. Select the latest capture *before* looking for another owner article.
function ownAlternative(batches,topic,selectedId,ownAuthor){
 const term=norm(topic||"");
 if(!term||term==="テーマ未特定")return null;
 const now=Date.now();
 let latest=null;
 for(const b of batches){
  if(b.kind!=="topic"||norm(b.topic)!==term||Date.parse(b.at)>now)continue;
  if(!latest||Date.parse(b.at)>=Date.parse(latest.at))latest=b;
 }
 if(!latest||latest.httpFreshness==="stale"||!Number.isSafeInteger(latest.depth)||latest.depth<1||latest.ownListed===0)return null;
 let position=null;
 for(const row of latest.rows){
  if(row.group!=="own"||row.author!==ownAuthor||row.id===selectedId||Date.parse(row.at)>now)continue;
  const rank=row.rank;
  if(!Number.isSafeInteger(rank)||rank<1||rank>latest.depth)continue;
  if(Array.isArray(latest.listingIds)&&rank<=50&&latest.listingIds[rank-1]!==row.id)continue;
  if(position===null||rank<position)position=rank;
 }
 return position===null?null:{term,at:latest.at,position,depth:latest.depth};
}
async function computeLocalRankEvidence(raw,topic,articleId,coefficients=RANK_MODEL,access="unknown"){
 let decoded=raw;
 if(raw.startsWith("gz:")){
  const bytes=Uint8Array.from(atob(raw.slice(3)),x=>x.charCodeAt(0)),reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")).getReader(),decoder=new TextDecoder();
  let size=0;decoded="";
  for(;;){const p=await reader.read();if(p.done)break;size+=p.value.byteLength;if(size>12000000){await reader.cancel();throw Error("端末研究の展開上限");}decoded+=decoder.decode(p.value,{stream:true});}decoded+=decoder.decode();
 }
 const pack=JSON.parse(decoded);
 if(!Array.isArray(pack.batches)||!pack.batches.every(validCompact))throw Error("端末の観測資料を確認してください");
 const key=String(articleId||"").match(/(?:^|\/)(n[0-9a-f]{12})\/?(?:[?#].*)?$/i)?.[1]?.toLowerCase();
 const selectedId=key?await hash("https://note.com/ss_yr/n/"+key):null;
 const evidence=rankModelEvidence(pack.batches,topic,selectedId,coefficients);
 const ownAuthor=await hash("ss_yr");
 const alternative=articleId&&!key?null:ownAlternative(pack.batches,topic,selectedId,ownAuthor);
 return {...evidence,ownAlternative:alternative,freeStudy:freeFirstStudy(pack.batches,topic),peerGrowth:peerGrowthSummary(pack.batches.filter(b=>b.kind==="topic").flatMap(b=>b.rows.filter(r=>r.author!==ownAuthor).map(r=>({...r,topic:b.topic}))),topic,access)};
}
if(typeof WorkerGlobalScope!=="undefined"&&self instanceof WorkerGlobalScope){self.onmessage=async e=>{try{const {raw,topic,articleId,coefficients,access}=e.data;self.postMessage({result:await computeLocalRankEvidence(raw,topic,articleId,coefficients,access)});}catch{self.postMessage({result:null});}};}


// Fit only on training observations, validate on different authors and later time/other topic.
// A fitted value is never a ranking guarantee and never automatically replaces RANK_MODEL.
export function freeFirstStudy(batches,topic=""){
 const bs=batches.filter(validCompact).filter(b=>b.kind==="topic"&&b.depth>0&&b.httpFreshness!=="stale").sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
 const latest=new Map();
 for(const b of bs)latest.set(b.topic+":"+(b.sampling||"balanced"),b);
 const all=[...latest.values()].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
 const freeRows=b=>b.rows.filter(r=>r.group==="peer"&&r.price===0&&r.rank>0&&n(r.likes)!==null&&n(r.comments)!==null&&n(r.age)!==null).sort((a,b)=>a.rank-b.rank).slice(0,24);
 function pairsFor(list){
  const out=new Map();
  for(const b of list){const rows=freeRows(b);
   for(let i=0;i<rows.length;i++)for(let j=i+1;j<rows.length;j++){const a=rows[i],z=rows[j];if(a.id===z.id||a.rank>=z.rank||a.author===z.author)continue;
    const key=b.topic+":"+[a.id,z.id].sort().join(":");
    out.set(key,{topic:b.topic,a,z,at:b.at});
   }
  }
  return [...out.values()];
 }
 const pairs=pairsFor(all), topics=[...new Set(all.map(b=>b.topic))];
 const candidates=[];
 for(const commentWeight of [0,.1,.2,.5,1,2,5])for(const decay of [0,.25,.5,.75,.9,1,1.25])candidates.push({commentWeight,decay,ratingWeight:.05});
 const base={commentWeight:0,decay:0,ratingWeight:.05};
 const evaluate=(ps,c)=>{let wins=0,ties=0;for(const {a,z} of ps){const d=rankScore(a,c).score-rankScore(z,c).score;if(d>1e-10)wins++;else if(Math.abs(d)<=1e-10)ties++;}return {n:ps.length,wins,ties};};
 const fit=ps=>candidates.map(c=>({c,...evaluate(ps,c)})).sort((a,b)=>(b.wins+.5*b.ties)-(a.wins+.5*a.ties)||Math.abs(a.c.decay-.9)-Math.abs(b.c.decay-.9)||Math.abs(a.c.commentWeight-.2)-Math.abs(b.c.commentWeight-.2))[0]?.c||RANK_MODEL;
 const heldout=[];
 for(const t of topics){
  const test=pairs.filter(p=>p.topic===t),authors=new Set(test.flatMap(p=>[p.a.author,p.z.author]));
  const train=pairs.filter(p=>p.topic!==t&&!authors.has(p.a.author)&&!authors.has(p.z.author));
  if(!test.length||train.length<12)continue;
  const c=fit(train);
  heldout.push({topic:t,train:train.length,test:test.length,coefficients:c,baseline:evaluate(test,base),adopted:evaluate(test,RANK_MODEL),learned:evaluate(test,c)});
 }
 const combine=k=>heldout.reduce((s,f)=>({n:s.n+f[k].n,wins:s.wins+f[k].wins,ties:s.ties+f[k].ties}),{n:0,wins:0,ties:0});
 const byTopic=topics.map(t=>{
  const recent=all.filter(b=>b.topic===t).at(-1),test=pairsFor(recent?[recent]:[]);
  const authors=new Set(test.flatMap(p=>[p.a.author,p.z.author]));
  const old=bs.filter(b=>b.topic===t&&Date.parse(recent?.at||"")-Date.parse(b.at)>=86400000);
  const train=pairsFor(old).filter(p=>!authors.has(p.a.author)&&!authors.has(p.z.author));
  const enough=train.length>=12&&test.length>=12&&authors.size>=6&&new Set(train.flatMap(p=>[p.a.author,p.z.author])).size>=6;
  const proposed=enough?fit(train):null,validation=proposed?evaluate(test,proposed):null,adopted=evaluate(test,RANK_MODEL),baseline=evaluate(test,base);
  const validated=!!validation&&validation.wins>=Math.max(adopted.wins,baseline.wins)+Math.max(2,Math.ceil(.05*validation.n));
  return {topic:t,train:train.length,test:test.length,authors:authors.size,coefficients:validated?proposed:null,trial:proposed,validation,adopted,baseline,status:validated?"validated_candidate":enough?"not_improved":"insufficient"};
 });
 const observed=new Map();
 for(const b of all)for(const r of freeRows(b))observed.set(b.topic+":"+r.id,{...r,topic:b.topic});
 const rows=[...observed.values()];
 const candidatesLow=rows.filter(r=>r.rank<=8&&r.likes<=200).sort((a,b)=>a.likes-b.likes||a.rank-b.rank);
 const publicExample=r=>({topic:r.topic,at:r.at,rank:r.rank,likes:r.likes,comments:r.comments,age:r.age,bodyChars:r.bodyChars,headings:r.headings,titleChars:r.titleChars,tags:r.tags,explicitTag:r.explicitTag??null,keywordInTitle:r.keywordInTitle??null,keywordInIntro:r.keywordInIntro??null,keywordInBody:r.keywordInBody??null,images:r.images??null});
 const matched=pairs.filter(({a,z})=>a.rank<=8&&z.rank>=16&&z.rank<=23&&Math.abs(a.age-z.age)<=Math.max(3,.25*Math.max(a.age,z.age)));
 const compare=ps=>["bodyChars","titleChars","headings","introChars","images","tags","linkedNotes","explicitTag","keywordInTitle","keywordInIntro","keywordInBody"].map(key=>{
  const value=r=>typeof r[key]==="boolean"?Number(r[key]):n(r[key]);
  const valid=ps.filter(p=>value(p.a)!==null&&value(p.z)!==null);
  return {key,n:valid.length,higher:valid.filter(p=>value(p.a)>value(p.z)).length,ties:valid.filter(p=>value(p.a)===value(p.z)).length,lower:valid.filter(p=>value(p.a)<value(p.z)).length};
 });
 const selected=byTopic.find(x=>x.topic===topic)||null;
 return {version:1,articles:new Set(rows.map(r=>r.id)).size,creators:new Set(rows.map(r=>r.author)).size,topics:topics.length,pairs:pairs.length,focused:all.filter(b=>b.sampling==="free-focused").length,baseline:evaluate(pairs,base),adopted:evaluate(pairs,RANK_MODEL),heldout:{folds:heldout.length,baseline:combine("baseline"),adopted:combine("adopted"),learned:combine("learned")},byTopic,selected,low:{upperSample:rows.filter(r=>r.rank<=8).length,le50:candidatesLow.filter(r=>r.likes<=50).length,le100:candidatesLow.filter(r=>r.likes<=100).length,le200:candidatesLow.length,examples:candidatesLow.slice(0,20).map(publicExample),sameTopic:candidatesLow.filter(r=>r.topic===topic).slice(0,8).map(publicExample)},structure:{all:compare(matched),sameTopic:compare(matched.filter(p=>p.topic===topic))}};
}
