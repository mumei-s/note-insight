import {peerGrowthSummary} from "./peer-growth.mjs";
import {savedStudio} from "./saved-studio.ts";
import {paidOrder,sameAccess,targetListing,chartBuckets,periodInfo,yearHistory,summarizePapers,compareImpact,higherOnPage,titleShape,type Papers,type PageSample,type Shape} from "./papers.ts";
import { createClient } from "npm:@supabase/supabase-js@2.112.4";
import { load } from "npm:cheerio@1.0.0/slim";
import { count, publicReport, type Feature, type Snapshot, type Surface } from "./diagnosis.ts";
import { summarizeCards, topicWindow, compareOrder } from "./panorama.ts";
import { GENRES, validGenre, inferGenre, publicDraft, discoveryTopics, evidenceSummary, studioPrompt, relatedArticles, type Sample, type StudioMode, type StudioEvidence } from "./studio.ts";
import { CAMPAIGN_KEYWORDS, CAMPAIGN_ARTICLES, campaignWritingContext, overlapCount, type CampaignDaily, type CampaignSnapshot } from "./campaign.ts";
const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
const headers={"Access-Control-Allow-Origin":"https://mumei-s.github.io","Access-Control-Allow-Headers":"content-type,x-insight-token","Access-Control-Allow-Methods":"POST,OPTIONS","Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","Vary":"Origin"};
const out=(v:unknown,status=200)=>new Response(JSON.stringify(v),{status,headers});
const ROOT="https://note.com",BASE_TAGS=["note初心者","収益化","有料記事","アルゴリズム","インプレッション"],WINDOW=6*3600000;
const articlePattern=/^https:\/\/note\.com\/([a-z0-9_-]+)\/n\/(n[0-9a-f]{12})\/?$/i;
const text=(v:unknown)=>typeof v==="string"?v.trim():"";
const date=(v:unknown)=>typeof v==="string"&&Number.isFinite(Date.parse(v))?new Date(v).toISOString():null;
const canonical=(v:unknown)=>{const m=text(v).split(/[?#]/)[0].match(articlePattern);return m?ROOT+"/"+m[1].toLowerCase()+"/n/"+m[2].toLowerCase():"";};
const sha=async(v:string)=>[...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v)))].map(x=>x.toString(16).padStart(2,"0")).join("");
async function studioIdentity(req:Request){
 const raw=req.headers.get("x-insight-token")||"";
 if(!raw||raw.length>1024)return null;
 const {data:s,error:e}=await db.from("insight_member_sessions").select("application_id,expires_at,revoked_at").eq("token_hash",await sha(raw)).maybeSingle();
 if(e)throw e;
 if(!s||s.revoked_at||!(Date.parse(s.expires_at)>Date.now()))return null;
 const {data:a,error:f}=await db.from("insight_access_applications").select("note_id,status").eq("id",s.application_id).maybeSingle();
 if(f)throw f;
 const account=String(a?.note_id||"").toLowerCase();
 return a?.status==="active"&&/^[a-z0-9_-]+$/.test(account)?{account,member:account==="ss_yr"?"owner":String(s.application_id)}:null;
}
const aiAvailable=()=>false;
async function parallel<T,R>(items:T[],width:number,fn:(x:T)=>Promise<R>){const result:R[]=[];for(let i=0;i<items.length;i+=width)result.push(...await Promise.all(items.slice(i,i+width).map(x=>fn(x))));return result;}
async function fetchPublic(url:string,accept:string){return fetch(url,{headers:{Accept:accept,"Accept-Language":"ja"},signal:AbortSignal.timeout(4500),redirect:"error"});}
function tagsOf(d:any):string[]|null{
 const a=d.hashtag_notes??d.hashtagNotes??d.hashtags??d.hash_tags??d.tags;
 if(!Array.isArray(a))return null;
 const values=a.map((v:any)=>text(typeof v==="string"?v:v?.name??v?.hashtag?.name??v?.hashtag?.hashtag??(typeof v?.hashtag==="string"?v.hashtag:undefined)??v?.tag?.name).replace(/^[#＃]/,"").trim());
 if(values.some((x:string)=>!x||x.length>150||/[\p{Cc}]/u.test(x)))return null;
 return [...new Set<string>(values)].slice(0,100);
}
async function publicBody(url:string){
 const response=await fetchPublic(url,"text/html");if(!response.ok)throw Error("PUBLIC_BODY_UNAVAILABLE");
 const $=load(await response.text()),main=$("main");
 if(main.length!==1)throw Error("PUBLIC_BODY_UNAVAILABLE");
 const body=main.find('[data-name="body"].note-common-styles__textnote-body,.note-common-styles__textnote-body').first();
 const tags:string[]=[];
 for(const a of main.find('[data-name="hashtags"] a[href],[data-name="hashtag"] a[href],a[href^="/hashtag/"][data-name="hashtag"],a[href^="https://note.com/hashtag/"][data-name="hashtag"]').toArray()){
  if($(a).parents(".note-common-styles__textnote-body").length)continue;
  const t=$(a).text().trim().replace(/^[#＃]/,"").trim();if(t&&t.length<=150&&!tags.includes(t))tags.push(t);
 }
 if(!body.length)return {tags:tags.length?tags:null,bodyChars:null,headings:null,introChars:null,linkedNotes:null,markdown:""};
 body.find("script,style,iframe,button,svg,noscript,[hidden],[aria-hidden=true]").remove();
 const linkedNotes=new Set(body.find("a[href]").toArray().map(a=>{const h=$(a).attr("href")||"";return canonical(h.startsWith("/")?ROOT+h:h);}).filter(Boolean)).size;
 const clean=body.text().trim(),first=body.find("p").first().text().trim(),headings=body.find("h1,h2,h3,h4,h5,h6").length;
 for(const a of body.find("a[href]").toArray()){const e=$(a),href=e.attr("href")||"";if(/^https?:\/\//i.test(href))e.replaceWith($("<span>").text("["+e.text()+"]("+href+")"));}
 for(const im of body.find("img").toArray()){const e=$(im),src=e.attr("src")||"";e.replaceWith($("<span>").text(/^https:\/\//i.test(src)?"![挿絵]("+src+")":"【挿絵】"));}
 body.find("br").replaceWith("\n");
 for(const el of body.find("h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,figure").toArray()){
  const e=$(el),tag=el.tagName;if(/^h[1-6]$/.test(tag))e.prepend(tag==="h1"?"# ":"## ");if(tag==="li")e.prepend("- ");if(tag==="blockquote")e.prepend("> ");e.append("\n\n");
 }
 return {tags:tags.length?tags:null,bodyChars:clean?[...clean].length:null,headings:clean?headings:null,introChars:first?[...first].length:null,linkedNotes,markdown:body.text().trim()};
}
// Only public observations may be shared across requests. Bound lifetime and size,
// retain observation times, and never cache a session, own row, draft or generated prompt.
function sharePublic<T>(max:number,usable:(x:T)=>boolean){
 const cache=new Map<string,{until:number;task:Promise<T>}>();
 return async(key:string,read:()=>Promise<T>)=>{
  let item=cache.get(key);
  if(!item||item.until<=Date.now()){
   if(cache.size>=max)cache.delete(cache.keys().next().value!);
   item={until:Date.now()+600000,task:read()};cache.set(key,item);
   const target=item;
   item.task.then(x=>{if(!usable(x))target.until=Date.now()+30000;},()=>{target.until=0;});
  }
  return structuredClone(await item.task);
 };
}
const publicSamples=sharePublic<Feature>(120,x=>!!x.metadataAt);
const publicLists=sharePublic<PageSample>(30,x=>x.surface.ok);
const trendsCache=sharePublic<Awaited<ReturnType<typeof officialTrends>>>(1,x=>x.status==="observed");
const papersCache=sharePublic<Papers>(1,x=>x.read>0);
async function scanPapers():Promise<Papers>{
 const at=new Date().toISOString();
 const topics=["noteアルゴリズム","インプレッション","note分析","ハッシュタグ","note研究","noteの書き方","note運用"];
 const topic=topics[Math.floor((Date.now()+9*3600000)/86400000)%topics.length];
 const response=await fetchPublic(ROOT+"/tag/"+encodeURIComponent(topic),"text/html");
 if(!response.ok||Number(response.headers.get("age"))>3600){await response.body?.cancel();throw Error("LIST");}
 const $=load(await response.text()),main=$("main"),seen=new Set<string>(),authors=new Set<string>(),urls:string[]=[];
 if(main.length!==1)throw Error("LAYOUT");
 for(const node of main.find("a[aria-label][title][href]").toArray()){
  const a=$(node),wrap=a.parent(),href=a.attr("href")||"",url=canonical(href.startsWith("/")?ROOT+href:href);
  const title=wrap.find("h3").first().text().trim().normalize("NFKC");
  if(!url||!title||seen.has(url)||!wrap.find('a[data-name="avatar"]').length||url.startsWith(ROOT+"/ss_yr/"))continue;
  seen.add(url);
  const author=url.split("/")[3];
  if(!authors.has(author)&&/(検証|実測|調査|分析|実験|データ|比較|推移|考察|研究|記録|公開|レポート)/.test(title)&&/(note|アルゴリズム|表示|クリック|インプレッション|PV|ビュー|スキ|おすすめ|タグ|アクセス|タイトル|読まれ)/i.test(title)){
   authors.add(author);urls.push(url);
  }
  if(seen.size>=50)break;
 }
 if(!seen.size)throw Error("LAYOUT");
 const selected=urls.slice(0,3);
 const texts=await parallel(selected,3,async u=>{try{return (await publicBody(u)).markdown;}catch{return "";}});
 if(selected.length&&!texts.some(Boolean))throw Error("BODIES");
 return {at,topic,screened:seen.size,attempted:selected.length,...summarizePapers(texts)};
}
function details(url:string,group:Feature["group"],saved?:any,metadataOnly=false):Promise<Feature>{
 const get=()=>readDetails(url,group,saved,metadataOnly);
 return group==="own"||saved?get():publicSamples([url,group,metadataOnly].join("|"),get);
}
async function readDetails(url:string,group:Feature["group"],saved?:any,metadataOnly=false):Promise<Feature>{
 const key=url.split("/").pop()!,id=group==="own"?key:(await sha(url)).slice(0,24);
 const result:Feature={id,group,...(group==="own"?{url,title:text(saved?.title)}:{}),published:date(saved?.publish_at),likes:null,comments:null,ratings:null,price:null,tags:null,titleChars:null,bodyChars:null,headings:null,introChars:null,metadataAt:null,positions:{},...(group==="own"?{archiveAt:date(saved?.last_seen_at),archiveLikes:count(saved?.like_count),archiveComments:count(saved?.comment_count)}:{})};
 try{
  const res=await fetchPublic(ROOT+"/api/v3/notes/"+key,"application/json");if(!res.ok)throw Error("META");
  const json=await res.json(),d=json?.data?.note??json?.data;
  if(!d||d.key!==key)throw Error("META");
  const title=text(d.name??d.title);
  if(group==="own"&&title)result.title=title;
  result.titleChars=title?[...title].length:null;
  result.published=date(d.publishAt??d.publish_at)??result.published;
  result.likes=count(d.likeCount??d.like_count);
  result.comments=count(d.commentCount??d.comment_count);
  result.ratings=count(d.ratingCount??d.rating_count??d.highRatingCount??d.high_rating_count);
  result.price=count(d.price);
  result.tags=tagsOf(d);
  result.metadataAt=new Date().toISOString();
 }catch{/* Keep missing fields null rather than inventing values. */}
 if(!metadataOnly)try{const p=await publicBody(url);result.tags=result.tags??p.tags;result.bodyChars=p.bodyChars;result.headings=p.headings;result.introChars=p.introChars;result.linkedNotes=p.linkedNotes;}catch{}
 return result;
}
function listing(keyword:string,hashtag=false){
 return publicLists((hashtag?"#":"~")+keyword,()=>readListing(keyword,hashtag));
}
async function readListing(keyword:string,hashtag=false):Promise<PageSample>{
 const source=ROOT+(hashtag?"/hashtag/":"/tag/")+encodeURIComponent(keyword);
 try{
  const response=await fetchPublic(source,"text/html");if(!response.ok)throw Error("HTTP");
  const $=load(await response.text()),main=$("main");if(main.length!==1)throw Error("MAIN");
  const urls:string[]=[],shapes:Shape[]=[],seen=new Set<string>();
  for(const node of main.find("a[aria-label][title][href]").toArray()){
   const link=$(node),wrap=link.parent(),href=link.attr("href")||"",url=canonical(href.startsWith("/")?ROOT+href:href);
   if(!url||seen.has(url)||!wrap.find("h3").length||!wrap.find('a[data-name="avatar"]').length)continue;
   seen.add(url);urls.push(url);shapes.push(titleShape(wrap.find("h3").first().text(),keyword));if(urls.length>=50)break;
  }
  if(!urls.length)throw Error("LIST");
  return {surface:{keyword,ok:true,depth:urls.length,at:new Date().toISOString()},urls,shapes};
 }catch{return {surface:{keyword,ok:false,depth:0,at:new Date().toISOString()},urls:[]};}
}
async function collectCampaign(lists:{surface:Surface;urls:string[]}[]):Promise<CampaignSnapshot>{
 const today=new Date(Date.now()+9*3600000).toISOString().slice(0,10);
 const through=new Date(Date.parse(today)-86400000).toISOString().slice(0,10);
 const readers=new Map<string,{all:Set<string>;later:Set<string>}>();
 const daily=await parallel([...CAMPAIGN_ARTICLES],2,async item=>{
  const days=new Map<string,number>(),all=new Set<string>(),later=new Set<string>();let complete=false,ok=false;
  try{
   for(let offset=0;offset<10000;offset+=500){
    const {data,error}=await db.from("insight_public_likes").select("liked_at,liker_key").eq("member_id","owner").eq("article_key",item.id).not("liked_at","is",null).order("liked_at").order("liker_key").range(offset,offset+499);
    if(error)throw error;
    ok=true;
    for(const row of data||[]){const n=Date.parse(row.liked_at);if(!Number.isFinite(n))continue;const day=new Date(n+9*3600000).toISOString().slice(0,10);if(day>=item.date&&day<today){days.set(day,(days.get(day)||0)+1);if(typeof row.liker_key==="string"&&row.liker_key){all.add(row.liker_key);if(day>="2026-11-23")later.add(row.liker_key);}}}
    if((data||[]).length<500){complete=true;break;}
   }
  }catch{ok=false;}
  // Do not silently interpret missing records as no reactions.
  if(ok&&complete)readers.set(item.id,{all,later});
  return {id:item.id,label:item.label,published:item.date,through,ok,complete,days:[...days].sort(([a],[b])=>a.localeCompare(b)).map(([day,count])=>({day,count}))};
 });
 const tags=await parallel(CAMPAIGN_KEYWORDS,3,k=>listing(k,true));
 const overlap=[];
 for(let i=0;i<tags.length;i++)for(let j=i+1;j<tags.length;j++)if(tags[i].surface.ok&&tags[j].surface.ok)overlap.push({a:tags[i].surface.keyword,b:tags[j].surface.keyword,...overlapCount(tags[i].urls,tags[j].urls)});
 const target=readers.get(CAMPAIGN_ARTICLES[0].id);
 const readerOverlap=target?[...readers].filter(([id])=>id!==CAMPAIGN_ARTICLES[0].id).map(([id,r])=>({id,shared:[...r.all].filter(k=>target.all.has(k)).length,target:target.all.size,other:r.all.size,laterShared:[...r.all].filter(k=>target.later.has(k)).length})):[];
 return {daily,overlap,readerOverlap,hashtagSurfaces:tags.map(t=>({keyword:t.surface.keyword,ok:t.surface.ok,depth:t.surface.depth,ownListed:t.urls.filter(u=>u.startsWith(ROOT+"/ss_yr/")).map(u=>u.split("/").pop()!)}))};
}
// Read existing confirmed dashboard snapshots; never duplicate dashboard data in research storage.
async function dashboardEvidence(selectedIds:string[]=[],all=false){
 const {data:s,error}=await db.from("insight_dashboard_snapshots").select("id,captured_at,official_collected_at,period_type,period_start,period_end,total_impressions,total_page_views,total_likes,traffic_sources,metric_series,content_sections,raw_data,dashboard_schema_version").eq("member_id","owner").eq("confirmed",true).eq("raw_data->>noteId","ss_yr").eq("content_sections->article->>scope","current-period-expanded").order("captured_at",{ascending:false}).order("id",{ascending:false}).limit(1).maybeSingle();
 if(error)throw error;
 if(!s||s.raw_data?.noteId!=="ss_yr"||s.content_sections?.article?.scope!=="current-period-expanded")return null;
 const avail=s.raw_data?.availableTotals||{};
 const idOf=(k:unknown)=>{const v=text(k);return /^n[0-9a-f]{12}$/i.test(v)?v.toLowerCase():canonical(v).startsWith(ROOT+"/ss_yr/")?canonical(v).split("/").pop()!:"";};
 const ids=[...new Set(selectedIds.map(idOf).filter(Boolean))];
 const rowsQuery=db.from("insight_dashboard_article_snapshots").select("article_key,title,impressions,page_views,likes,comments,extra").eq("snapshot_id",s.id);
 const {data:rs,error:re}=await (all?rowsQuery.order("impressions",{ascending:false,nullsFirst:false}).limit(1000):ids.length?rowsQuery.in("article_key",ids.flatMap(id=>[id,ROOT+"/ss_yr/n/"+id])):rowsQuery.limit(0));
 if(re)throw re;
 // Schema 5 connector stores nonzero measurements without per-article flags.
 // Do not turn historical zero placeholders into actual zeros unless explicitly flagged.
 const measured=(v:unknown,flag:unknown,enabled:unknown)=>flag===true?count(v):flag===false?null:s.dashboard_schema_version>=5&&enabled===true&&typeof v==="number"&&v>0?count(v):null;
 const rows=(rs||[]).flatMap(x=>{const id=idOf(x.article_key);if(!id)return [];const flags=x.extra?.availableMetrics||{};return [{id,title:text(x.title),impressions:measured(x.impressions,flags.impressions,avail.impressions),views:measured(x.page_views,flags.pageViews,avail.pageViews),likes:measured(x.likes,flags.likes,avail.likes),comments:measured(x.comments,flags.comments,avail.comments)}];});
 const metric=(x:unknown)=>typeof x==="number"&&Number.isFinite(x)&&x>=0?x:null;
 const asDay=(v:unknown)=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)?v:"";
 const readDaily=(source:any)=>{
  const official=source.official_collected_at||source.captured_at;
  const cutoff=new Date(Date.parse(official)+9*3600000).toISOString().slice(0,10);
  const flags=source.raw_data?.availableTotals||{};
  return (Array.isArray(source.metric_series)?source.metric_series:[]).filter((x:any)=>asDay(x?.date)&&x.date<cutoff&&(!source.period_start||x.date>=source.period_start)&&(!source.period_end||x.date<=source.period_end)).map((x:any)=>({date:x.date,impressions:flags.impressions===true?metric(x.impressions):null,views:flags.pageViews===true?metric(x.pageViews):null,likes:flags.likes===true?metric(x.likes):null})).filter((x:any)=>x.impressions!==null||x.views!==null||x.likes!==null).sort((a:any,b:any)=>a.date.localeCompare(b.date));
 };
 const daily=readDaily(s);
 const charts=chartBuckets(s);
 const currentYear=yearHistory(s);
 // Reuse the latest snapshot when possible. Only read the missing series,
 // selecting its timestamps and flags, not every article or the full payload.
 const history=()=>db.from("insight_dashboard_snapshots")
  .select("id,captured_at,official_collected_at,period_type,period_start,period_end,metric_series,raw_data->availableTotals,raw_data->chartSeries")
  .eq("member_id","owner").eq("confirmed",true).eq("raw_data->>noteId","ss_yr")
  .eq("content_sections->article->>scope","current-period-expanded")
  .order("captured_at",{ascending:false}).order("id",{ascending:false});
 const [prior,annual]=await Promise.all([
  all&&!daily.length?history().neq("metric_series","[]").limit(5):null,
  all&&!currentYear?history().neq("period_type","all").in("raw_data->chartSeries->0->>granularity",["MONTH","WEEK","YEAR"]).limit(5):null
 ]);
 let dailyHistory=daily.length?{...periodInfo(s),rows:daily}:null;
 for(const p of prior?.data||[]){
  const rows=readDaily({...p,raw_data:{availableTotals:p.availableTotals}});
  if(rows.length){dailyHistory={...periodInfo(p),rows};break;}
 }
 let annualHistory=currentYear;
 for(const p of annual?.data||[]){
  annualHistory=yearHistory({...p,raw_data:{availableTotals:p.availableTotals,chartSeries:p.chartSeries}});
  if(annualHistory)break;
 }
 const traffic=Array.isArray(s.traffic_sources)?s.traffic_sources.filter((x:any)=>typeof x?.source==="string"&&count(x.pv)!==null).map((x:any)=>({source:x.source,pv:count(x.pv)})):[];
 return {at:s.official_collected_at||s.captured_at,savedAt:s.captured_at,periodType:s.period_type,start:s.period_start,end:s.period_end,articleCount:count(s.content_sections.article.count),totals:{impressions:avail.impressions===true?count(s.total_impressions):null,views:avail.pageViews===true?count(s.total_page_views):null,likes:avail.likes===true?count(s.total_likes):null},rows,daily,charts,dailyHistory,annualHistory,traffic,limits:"本人の確認済み・記事展開済み最新スナップショット（期間区分："+s.period_type+"、保存："+s.captured_at+"）。長期グラフは公式の月・週等の区間で保存し、日別履歴は別の取得日時・期間として参照する。当日途中値と未来日は日別研究から除外。異なる集計期間を合算しない。全期間で開始・終了日がない場合は期間不明として扱う。公開スキ累計とは別。PV/表示はクリック率と断定しない。記事単位の流入経路は未取得。個別のゼロは明示フラグがない場合未確定。最終日は途中集計の可能性。"};
}
// One small, rotating public sample per field. Cache only numeric aggregates.
async function field({genre,keyword}:{genre:string;keyword:string}){
 const at=new Date().toISOString();
 try{
  const response=await fetchPublic(ROOT+"/tag/"+encodeURIComponent(keyword),"text/html");
  if(!response.ok||Number(response.headers.get("age"))>3600){await response.body?.cancel();throw Error("STALE");}
  const $=load(await response.text()),main=$("main");
  if(main.length!==1)throw Error("LAYOUT");
  const cards=[],seen=new Set<string>();
  for(const node of main.find('a[aria-label][title][href]').toArray()){
   const a=$(node),wrap=a.parent(),href=a.attr("href")||"",url=canonical(href.startsWith("/")?ROOT+href:href);
   if(!url||seen.has(url)||!wrap.find('a[data-name="avatar"]').length)continue;
   const title=wrap.find("h3").first().text().trim().normalize("NFKC");
   if(!title)continue;
   seen.add(url);
   const age=(Date.parse(at)-Date.parse(wrap.find("time").first().attr("datetime")||""))/86400000;
   cards.push({author:url.split("/")[3],key:url.split("/").pop()!,rank:seen.size,chars:[...title].length,digit:/[0-9]/.test(title),topic:title.toLowerCase().includes(keyword.toLowerCase()),age:Number.isFinite(age)&&age>=0?age:null});
   if(seen.size>=50)break;
  }
  const sample=summarizeCards(cards);
  return {genre,keyword,at,ok:sample.n>0,...sample};
 }catch{return {genre,keyword,at,ok:false,...summarizeCards([])};}
}
async function scanFields(){
 const at=new Date().toISOString(),baseline=topicWindow(GENRES,Date.parse(at));
 const official=await trendsCache("trend",officialTrends);
 const used=new Set(baseline.map(x=>x.keyword));
 // A rotating control is NOT a popularity list. Add only actually observed
 // official topics, independently of the fixed controls; bound per-run traffic.
 const trendTopics=official.status==="observed"?official.terms.filter(k=>!used.has(k)).slice(0,5).map(keyword=>({genre:"公式急上昇",keyword})):[];
 const topics=[...baseline,...trendTopics];
 const groups=await parallel(topics,3,field);
 return {at,groups,official,selection:{baseline:baseline.length,trend:trendTopics.length,availableTrend:official.status==="observed"?official.terms.length:0,totalTopics:Object.values(GENRES).flat().length,rule:"6時間ごとの分野別定点観測＋取得できた公式急上昇から最大5面。人気順位や将来の伸びとは別。"},observed:groups.filter(x=>x.ok).length,total:groups.reduce((n,x)=>n+x.n,0)};
}
let recent:Awaited<ReturnType<typeof scanFields>>|undefined,flight:ReturnType<typeof scanFields>|undefined;
function panorama(){
 if(recent&&Date.now()-Date.parse(recent.at)<600000)return Promise.resolve(recent);
 return flight??=scanFields().then(result=>{if(result.observed)recent=result;return result;}).finally(()=>{flight=undefined;});
}
function distinctPeers(urls:string[],authors=new Set<string>()){
 return urls.filter(u=>{
  const author=u.split("/")[3];
  if(!u.startsWith(ROOT+"/ss_yr/")&&author&&!authors.has(author)){authors.add(author);return true;}
  return false;
 });
}
async function collect():Promise<Snapshot>{
 const {data:catalog,error:ae}=await db.from("insight_public_articles").select("article_key,title,url,publish_at,like_count,comment_count,last_seen_at").eq("member_id","owner").order("publish_at",{ascending:false}).limit(20);
 if(ae)throw ae;
 const {data:success,error:he}=await db.from("insight_public_articles").select("article_key,title,url,publish_at,like_count,comment_count,last_seen_at").eq("member_id","owner").order("like_count",{ascending:false,nullsFirst:false}).limit(5);
 if(he)throw he;
 const {data:pinned,error:pe}=await db.from("insight_public_articles").select("article_key,title,url,publish_at,like_count,comment_count,last_seen_at").eq("member_id","owner").in("article_key",CAMPAIGN_ARTICLES.map(x=>x.id));
 if(pe)throw pe;
 const ownRows=[...new Map([...(catalog||[]).slice(0,10),...(success||[]),...(pinned||[])].filter(x=>canonical(x.url).startsWith(ROOT+"/ss_yr/")).map(x=>[x.article_key,x])).values()];
 const own=await parallel(ownRows,5,x=>details(canonical(x.url),"own",x));
 const ownTags=new Map<string,number>();
 for(const x of own)for(const t of x.tags||[]){if(t.length<=80&&!/[\p{Cc}\s]/u.test(t)&&t!=="."&&t!=="..")ownTags.set(t,(ownTags.get(t)||0)+1);}
 const keywords=[...new Set([...CAMPAIGN_KEYWORDS,...BASE_TAGS,...[...ownTags].sort((a,b)=>b[1]-a[1]).map(([t])=>t).filter(t=>!BASE_TAGS.includes(t)).slice(0,5)])];
 const lists=await parallel(keywords,5,listing);
 const top=new Set<string>(),lower=new Set<string>();
 // Round-robin across all successfully parsed surfaces: avoid using only the first topic.
 for(let i=0;i<5;i++)for(const l of lists)if(l.urls[i]&&!l.urls[i].startsWith(ROOT+"/ss_yr/"))top.add(l.urls[i]);
 for(let i=15;i<30;i++)for(const l of lists)if(l.urls[i]&&!top.has(l.urls[i])&&!l.urls[i].startsWith(ROOT+"/ss_yr/"))lower.add(l.urls[i]);
 const authors=new Set<string>();
 const upper=distinctPeers([...top]).slice(0,12);
 for(const url of upper)authors.add(url.split("/")[3]);
 const sample=[...upper.map(url=>({url,group:"top" as const})),...distinctPeers([...lower],authors).slice(0,8).map(url=>({url,group:"control" as const}))];
 const benchmark=await parallel(sample,5,x=>details(x.url,x.group));
 function positions(f:Feature,url:string){for(const l of lists)if(l.surface.ok){const idx=l.urls.indexOf(url);f.positions[l.surface.keyword]=idx<0?null:idx+1;}}
 own.forEach((f,i)=>positions(f,canonical(ownRows[i].url)));
 benchmark.forEach((f,i)=>positions(f,sample[i].url));
 // All third-party titles/URLs stay out of the response and persisted snapshots.
 let official:Snapshot["official"]=null;
 try{
  const d=await dashboardEvidence(own.map(x=>x.id));if(d)official={at:d.at,start:d.start,end:d.end,rows:d.rows.map(x=>({id:x.id,views:x.views,impressions:x.impressions}))};
 }catch{/* Public research still works when official metrics are unavailable. */}
 const campaign=await collectCampaign(lists);
 return {at:new Date().toISOString(),own,benchmark,surfaces:lists.map(l=>l.surface),official,campaign};
}
async function history(){
 const {data,error}=await db.from("insight_algorithm_lab_runs").select("slot,created_at,payload").eq("owner_id","ss_yr").eq("state","complete").order("created_at",{ascending:false}).limit(20);
 if(error)throw error;
 return (data||[]).filter(r=>Array.isArray(r.payload?.benchmark)).map(r=>({slot:r.slot,at:r.payload?.at||r.created_at,snapshot:{...r.payload,benchmark:r.payload.benchmark.filter((x:Feature)=>x.group==="top"||x.group==="control")} as Snapshot}));
}
async function research(){
 const saved=await history();
 try{
  const snap=await collect();
  const usable=snap.surfaces.some(s=>s.ok)||snap.campaign?.daily.some(d=>d.ok&&d.complete&&d.days.length);
  if(!usable)return {ok:true,status:"failed",runs:saved,aiAvailable:false};
  return {ok:true,status:"read-only",runs:[{slot:Date.parse(snap.at),at:snap.at,snapshot:snap},...saved].slice(0,20),aiAvailable:false};
 }catch{return {ok:true,status:"failed",runs:saved,aiAvailable:false};}
}
async function catalog(){
 const {data,error}=await db.from("insight_public_articles").select("article_key,title,url,publish_at,like_count,comment_count,last_seen_at").eq("member_id","owner").order("publish_at",{ascending:false}).limit(1000);
 if(error)throw error;
 return (data||[]).filter(x=>canonical(x.url).startsWith(ROOT+"/ss_yr/"));
}
async function studioLibrary(){
 const [config,articles,surfaces,own,others,listings,observations,runs]=await Promise.all([
  db.from("insight_algorithm_lab_config").select("knowledge_seed").eq("owner_id","ss_yr").single(),
  catalog(),
  db.from("insight_algorithm_collect_surfaces").select("keyword",{count:"exact",head:true}),
  db.from("insight_algorithm_corpus").select("url",{count:"exact",head:true}).eq("own",true),
  db.from("insight_algorithm_corpus").select("url",{count:"exact",head:true}).eq("own",false),
  db.from("insight_algorithm_listing_observations").select("status",{count:"exact",head:true}).eq("status","ok"),
  db.from("insight_algorithm_article_observations").select("status",{count:"exact",head:true}).eq("status","ok"),
  db.from("insight_algorithm_lab_runs").select("state",{count:"exact",head:true}).eq("owner_id","ss_yr").eq("state","complete")
 ]);
 if(config.error||!Array.isArray(config.data?.knowledge_seed))throw Error("LIBRARY_UNAVAILABLE");
 const counted=(r:{error:unknown;count:number|null})=>r.error?null:r.count;
 return out({ok:true,knowledge:config.data.knowledge_seed,articles:articles.map(a=>({id:a.article_key,title:a.title,at:a.publish_at})),
  inventory:{at:new Date().toISOString(),surfaces:counted(surfaces),own:counted(own),others:counted(others),
   listings:counted(listings),observations:counted(observations),runs:counted(runs)}});
}

const ARCHIVE_BUCKET="insight-algorithm-archive",ARCHIVE_PREFIX="algorithm-research/ss_yr/v1";
function savedComparison(e:StudioEvidence,urls:string[],target:string,byUrl:Map<string,Sample>){
 const page=higherOnPage({surface:{ok:true,depth:urls.length,at:e.at,keyword:e.keyword},urls},target);
 const used=page.urls.flatMap(key=>byUrl.has(key)?[byUrl.get(key)!]:[]);
 const top=evidenceSummary({...e,top:used,control:[]});
 return {aggregate:evidenceSummary(e),prior:page.summary.position&&top?.top.n?{...page.summary,sample:top.top,commonTags:top.commonTags,tagSample:top.tagSample}:null};
}
async function compressedTopic(keyword:string,target="",access="unknown"){
 const key=(await sha(keyword.normalize("NFKC"))).slice(0,16)+"_";
 const list=await db.storage.from(ARCHIVE_BUCKET).list(ARCHIVE_PREFIX,{search:key,limit:10,sortBy:{column:"name",order:"desc"}});
 if(list.error)throw list.error;
 let first:ReturnType<typeof savedComparison>|null=null,validArchives=0,firstTime=0,downloads=0;
 const growthRows:any[]=[];
 for(const file of (list.data||[]).filter(x=>x.name.startsWith(key)&&/^[a-f0-9]{16}_[0-9]{13}_[a-f0-9]{8}\.json\.gz$/.test(x.name)).slice(0,10)){
  try{
   // Filenames carry the capture timestamp; skip a redundant second download
   // when it cannot make a valid 24–168 hour growth pair.
   const fileTime=Number(file.name.split("_")[1]);
   if(first&&(firstTime-fileTime<24*3600000||firstTime-fileTime>168*3600000))continue;
   if(downloads>=3)break;downloads++;
   const res=await db.storage.from(ARCHIVE_BUCKET).download(ARCHIVE_PREFIX+"/"+file.name);
   if(res.error||!res.data)continue;
   const reader=res.data.stream().pipeThrough(new DecompressionStream("gzip")).getReader(),parts:Uint8Array[]=[];let size=0;
   for(;;){const q=await reader.read();if(q.done)break;size+=q.value.byteLength;if(size>2000000){await reader.cancel();throw Error("ARCHIVE_LIMIT");}parts.push(q.value);}
   const b=JSON.parse(await new Blob(parts as BlobPart[]).text());
   if(b.topic!==keyword.normalize("NFKC")||!Array.isArray(b.surfaces)||!Array.isArray(b.articles))continue;
   const s=b.surfaces.find((x:any)=>x.kind==="keyword"&&x.status==="ok"&&Array.isArray(x.urls));if(!s)continue;
   const e:StudioEvidence={keyword,at:s.at||b.at,depth:s.urls.length,top:[],control:[]};
   const byUrl=new Map<string,Sample>(),authors=new Set<string>();
   for(const a of [...b.articles].sort((x,y)=>s.urls.indexOf(x.url)-s.urls.indexOf(y.url))){if(a.group!=="peer"||a.status!=="ok"||!a.metrics)continue;
    const url=canonical(a.url),author=url.split("/")[3];
    if(!author||author==="ss_yr"||!url)continue;
    const observed=a.observedAt||b.at,m=a.metrics,age=Number.isFinite(Date.parse(m.published))?(Date.parse(observed)-Date.parse(m.published))/86400000:null;
    growthRows.push({...m,id:url,author,group:"peer",topic:keyword,at:observed,age});
    const rank=s.urls.indexOf(a.url)+1;if(!(rank>=1&&rank<=8)&&!(rank>=16&&rank<=23))continue;
    const sample:Sample={titleChars:count(m.titleChars),bodyChars:count(m.bodyChars),headings:count(m.headings),introChars:count(m.introChars),likes:count(m.likes),comments:count(m.comments),ratings:count(m.ratings),price:count(m.price),linkedNotes:count(m.linkedNotes),tags:Array.isArray(m.tags)&&m.tags.every((x:unknown)=>typeof x==="string")?m.tags:null};
    if(access!=="unknown"&&!sameAccess(sample,access))continue;
    if(authors.has(author))continue;authors.add(author);
    byUrl.set(url,sample);(rank<=8?e.top:e.control).push(sample);
   }
   if(e.top.length||e.control.length){
    if(!first){first=savedComparison(e,s.urls.map(canonical),target,byUrl);firstTime=fileTime;}
    validArchives++;if(validArchives>=2||access==="unknown")break;
   }
  }catch{/* A corrupt archive is not counted as evidence. */}
 }
 return first?{...first,peerGrowth:peerGrowthSummary(growthRows,keyword,access)}:null;
}
async function archivedTopic(keyword:string,target:string,access="unknown",skipCompressed=false){
 if(!skipCompressed)try{const compressed=await (!target&&access==="unknown"?compressedTopic(keyword):compressedTopic(keyword,target,access));if(compressed)return compressed;}catch{/* Preserve access to legacy observations. */}
 const l=await db.from("insight_algorithm_listing_observations").select("observed_at,urls").eq("keyword",keyword)
  .eq("kind","keyword").eq("status","ok").order("observed_at",{ascending:false}).limit(1).maybeSingle();
 if(l.error)throw l.error;
 if(!l.data||!Array.isArray(l.data.urls))return null;
 const urls=l.data.urls.map(canonical),at=l.data.observed_at;
 const ranked=urls.map((url:string,i:number)=>({url,rank:i+1})).filter((r:{url:string;rank:number})=>
  r.url&&!r.url.startsWith(ROOT+"/ss_yr/")&&(r.rank<=8||(r.rank>=16&&r.rank<=23)));
 const evidence:StudioEvidence={keyword,at,depth:urls.length,top:[],control:[]};
 const byUrl=new Map<string,Sample>(),authors=new Set<string>();
 if(ranked.length){
  const when=Date.parse(at),windowMs=86400000;
  const {data,error}=await db.from("insight_algorithm_article_observations").select("url,observed_at,metrics")
   .in("url",ranked.map((r:{url:string})=>r.url)).eq("status","ok")
   .gte("observed_at",new Date(when-windowMs).toISOString()).lte("observed_at",new Date(when+windowMs).toISOString())
   .order("observed_at",{ascending:false}).limit(500);
  if(error)throw error;
  for(const r of ranked){
   const nearest=data?.filter(x=>x.url===r.url&&x.metrics).sort((a,b)=>Math.abs(Date.parse(a.observed_at)-when)-Math.abs(Date.parse(b.observed_at)-when))[0];
   if(!nearest)continue;
   const m=nearest.metrics;
   const sample:Sample={titleChars:count(m.titleChars),bodyChars:count(m.bodyChars),headings:count(m.headings),introChars:count(m.introChars),
    likes:count(m.likes),comments:count(m.comments),ratings:count(m.ratings),price:count(m.price),linkedNotes:count(m.linkedNotes),
    tags:Array.isArray(m.tags)&&m.tags.every((t:unknown)=>typeof t==="string")?m.tags:null};
   if(access!=="unknown"&&!sameAccess(sample,access))continue;
   const author=r.url.split("/")[3];if(!author||author==="ss_yr"||authors.has(author))continue;authors.add(author);
   byUrl.set(r.url,sample);(r.rank<=8?evidence.top:evidence.control).push(sample);
  }
 }
 return savedComparison(evidence,urls,target,byUrl);
}

// Optional evidence cannot hold up the entire drafting request.
async function studioWithin<T>(work:Promise<T>,ms:number,fallback:T):Promise<T>{
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{return await Promise.race([work.catch(()=>fallback),new Promise<T>(resolve=>{timer=setTimeout(()=>resolve(fallback),ms);})]);}
 finally{if(timer!==undefined)clearTimeout(timer);}
}
async function officialTrends(){
 const at=new Date().toISOString();
 try{
  const res=await fetchPublic(ROOT+"/trend","text/html");if(!res.ok)throw Error("HTTP");
  const ageHeader=res.headers.get("age"),age=ageHeader===null?null:Number(ageHeader);
  const $=load(await res.text()),terms:string[]=[];
  for(const a of $("a[href]").toArray()){
   const href=$(a).attr("href")||"",label=$(a).text().trim();
   if(!/^\d{1,2}\s*\S/.test(label))continue;
   const u=new URL(href,ROOT);if(u.origin!==ROOT||!u.pathname.startsWith("/tag/"))continue;
   const k=decodeURIComponent(u.pathname.slice(5));if(k&&k.length<=80&&!terms.includes(k))terms.push(k);
   if(terms.length>=20)break;
  }
  return {at,status:terms.length?(age!==null&&age>3600?"cache_old":"observed"):"unparsed",cacheAgeSeconds:age,terms,source:ROOT+"/trend"};
 }catch{return {at,status:"unavailable",cacheAgeSeconds:null,terms:[] as string[],source:ROOT+"/trend"};}
}
async function studio(b:any){
 const mode:StudioMode|null=["new","published","draft"].includes(b.mode)?b.mode:null;
 if(!mode)return out({ok:false,error:"INVALID_MODE"},400);
 const ownRows=await catalog();
 let original="",keyword="",source="",own:Feature|null=null,sourceScope="新規";
 if(mode==="new"){
  const genre=text(b.genre),sub=text(b.sub);if(!validGenre(genre,sub))return out({ok:false,error:"INVALID_GENRE"},400);
  keyword=sub;
 }else if(mode==="draft"){
  source=text(b.draft);if(!source||source.length>30000)return out({ok:false,error:"INVALID_DRAFT"},400);
  const readable=b.draftAccess==="free"||publicDraft(source)!==source?publicDraft(source):"";
  keyword=inferGenre(readable,text(b.draftTitle))?.sub||"";sourceScope="本人の下書き";
 }else{
  const row=ownRows.find(x=>x.article_key===b.articleId);
  if(!row)return out({ok:false,error:"ARTICLE_NOT_FOUND"},404);
  const url=canonical(row.url);
  own=await details(url,"own",row,true);
  let body="";try{const article=await publicBody(url);body=article.markdown;own.tags??=article.tags;own.bodyChars=article.bodyChars;own.headings=article.headings;own.linkedNotes=article.linkedNotes;own.introChars=article.introChars;}catch{}
  original=body.length<=28000?body:"";
  source=(row.title||"")+"\n本人の公開記事URL："+url+"\n\n"+(body&&body.length<=28000?body:"公開本文は未取得または長文のため未同梱。ChatGPTで本人記事の公開範囲を確認してから改稿し、取得できない部分は創作しない。");
  keyword=inferGenre((row.title||"")+" "+body,row.title||"")?.sub||(own.tags||[]).find(t=>t.length<=80&&!/[\p{Cc}\s]/u.test(t)&&t!=="."&&t!=="..")||"";
  sourceScope=body&&body.length<=28000?"取得できた公開本文のみ（有料・限定部分は変更しない）":"本文未同梱・公開URL参照";
 }
 const custom=text(b.topic).normalize("NFKC").replace(/^#/,"");
 if(custom&&custom!=="."&&custom!==".."&&custom.length<=60&&!/[\p{Cc}\s/?#@]/u.test(custom))keyword=custom;
 const boundary=mode==="draft"?{intent:publicDraft(source)!==source||b.draftAccess==="paid"?"paid":b.draftAccess==="free"?"free":"unknown",marked:publicDraft(source)!==source}:mode==="published"?{intent:own?.price===0?"free":typeof own?.price==="number"&&own.price>0?"paid":"unknown",marked:false}:{intent:b.intent==="paid"?"paid":"free",marked:false};
 const access=boundary.intent;
 const subset=(row:Feature)=>access==="unknown"||sameAccess(row,access);
 const label=access==="paid"?"有料":access==="free"?"無料":"区分混在";
 let paidCheck:ReturnType<typeof paidOrder>|null=null;
 const requested=mode==="published"?b.articleId:text(b.compareId);
 const target=requested?canonical(ownRows.find(x=>x.article_key===requested)?.url):"";
 if(requested&&!target)return out({ok:false,error:"COMPARISON_ARTICLE_NOT_FOUND"},400);
 const widePending=panorama();
 const trendsPending=trendsCache("trend",officialTrends);
 const l=keyword?await listing(keyword):null;
 const trends=await trendsPending;
 let report:ReturnType<typeof evidenceSummary>=null;
 const pages:PageSample[]=l?.surface.ok?[l]:[];
 const samples=new Map<string,Feature>();
 let origin="同テーマの掲載面を未取得";
 let order:ReturnType<typeof compareOrder>|null=null;
 if(l?.surface.ok){
  const authors=new Set<string>();
  const topUrls=distinctPeers(l.urls.slice(0,8),authors);
  const lowerUrls=distinctPeers(l.urls.slice(15,23),authors);
  const tasks=[...topUrls.map((url,i)=>({url,group:"top" as const,metadataOnly:i>=3})),...lowerUrls.map((url,i)=>({url,group:"control" as const,metadataOnly:i>=3}))];
  const partial:{rank:number;item:Feature}[]=[];
  const collected=await studioWithin(parallel(tasks,5,async x=>{const row={rank:l.urls.indexOf(x.url)+1,item:await details(x.url,x.group,undefined,x.metadataOnly)};partial.push(row);return row;}),14000,partial);
  for(const x of collected)samples.set(l.urls[x.rank-1],x.item);
  if(access==="paid")paidCheck=paidOrder(collected,l.surface.at);
  if(access==="free")order=compareOrder(collected,l.surface.at);
  const top=collected.map(r=>r.item).filter(x=>x.group==="top"),control=collected.map(r=>r.item).filter(x=>x.group==="control");
  const observed=(x:Feature)=>x.metadataAt!==null||x.bodyChars!==null||x.tags!==null;
  report=evidenceSummary({keyword,at:l.surface.at,depth:l.surface.depth,top:top.filter(observed).filter(subset),control:control.filter(observed).filter(subset)});
  origin="今回取得したキーワード面・"+label;
 }
 const runs=await studioWithin(history(),2500,[]);
 const sameTopic=runs.find(r=>r.snapshot.surfaces.some(s=>s.ok&&s.keyword===keyword));
 if((!report||report.top.n<3)&&sameTopic){
  const s=sameTopic.snapshot, surface=s.surfaces.find(v=>v.ok&&v.keyword===keyword)!;
  const atRank=(x:Feature,a:number,b:number)=>{const rank=x.positions[keyword];return subset(x)&&typeof rank==="number"&&rank>=a&&rank<=b&&x.group!=="reference"&&(x.metadataAt!==null||x.bodyChars!==null);};
  const cached=evidenceSummary({keyword,at:surface.at,depth:surface.depth,top:s.benchmark.filter(x=>atRank(x,1,8)),control:s.benchmark.filter(x=>atRank(x,16,23))});
  if(cached&&cached.top.n>(report?.top.n??0)){report=cached;origin="保存済みの比較グラフ・"+label;}
 }
 let archive=null,prior=null,archiveAvailable=true;
 try{if(keyword){const v=await studioWithin(archivedTopic(keyword,target).then(value=>({value,ok:true})),2500,{value:null,ok:false});archive=v.value?.aggregate??null;prior=v.value?.prior??null;archiveAvailable=v.ok;}}catch{archiveAvailable=false;}
 const related=relatedArticles(ownRows,keyword,mode==="draft"&&access==="unknown"?text(b.draftTitle):publicDraft(source),mode==="published"?b.articleId:"");
 // Use the selected article only. A different article's graph never becomes this article's evidence.
 const graphRun=mode==="published"?runs.find(r=>r.snapshot.own.some(x=>x.id===b.articleId)):null;
 const graph=graphRun?publicReport(graphRun.snapshot,b.articleId):null;
 const topic=keyword||"テーマ未特定";
 const context=Array.isArray(b.publicTerms)?b.publicTerms.filter((x:unknown)=>typeof x==="string"&&Object.values(GENRES).flat().includes(x)).slice(0,8).join(" "):"";
 const publicSource=mode==="new"?topic+" "+context:mode==="draft"&&b.draftAccess!=="free"&&publicDraft(source)===source?text(b.draftTitle):publicDraft(source);
 const actualTags=(own?.tags||[]).filter(k=>k.length>=2&&k.length<=60&&!/[\p{Cc}\s/?#@]/u.test(k)&&k!=="."&&k!==".."&&publicSource.normalize("NFKC").toLowerCase().includes(k.normalize("NFKC").toLowerCase()));
 const candidates=discoveryTopics(topic,publicSource,trends.status==="observed"?trends.terms:[],actualTags);
 // Bounded extra traffic: six listings, at most three top peer metadata reads each. No body/image downloads.
 const partialOpportunities:{keyword:string;at:string;ok:boolean;depth:number;topSample:unknown[];pairedCount:number;limits:string}[]=[];
 const opportunities=await studioWithin<typeof partialOpportunities>(parallel(candidates,3,async k=>{
  const list=await listing(k);
  if(list.surface.ok&&publicSource.normalize("NFKC").toLowerCase().includes(k.normalize("NFKC").toLowerCase()))pages.push(list);
  const selected=distinctPeers(list.urls.slice(0,8)).map(url=>({url,rank:list.urls.indexOf(url)+1})).slice(0,3);
  const observations=await parallel(selected,3,async x=>{
   const a=await details(x.url,"top",undefined,true);
   const age=a.published?(Date.parse(list.surface.at)-Date.parse(a.published))/86400000:null;
   const previous=runs.flatMap(r=>{
    const surface=r.snapshot.surfaces.find(z=>z.ok&&z.keyword===k);
    const old=r.snapshot.benchmark.find(z=>z.id===a.id&&z.group!=="reference"&&typeof z.positions[k]==="number"&&z.metadataAt!==null&&z.likes!==null);
    if(!surface||!old||!a.metadataAt||!old.metadataAt||a.likes===null)return [];
    const hours=(Date.parse(a.metadataAt)-Date.parse(old.metadataAt))/3600000;
    if(hours<24||!Number.isFinite(hours))return [];
    return [{at:old.metadataAt,hours,likes:old.likes as number}];
   }).sort((x,y)=>x.hours-y.hours)[0];
   const pairedGrowth=previous&&a.likes!==null?{from:previous.at,hours:Math.round(previous.hours*10)/10,deltaLikes:a.likes-previous.likes}:null;
   return {position:x.rank,likes:a.likes,comments:a.comments,price:a.price,ageDays:age!==null&&age>=0?Math.round(age*10)/10:null,pairedGrowth};
  });
  const item={keyword:k,at:list.surface.at,ok:list.surface.ok,depth:list.surface.depth,topSample:observations,pairedCount:observations.filter(x=>x.pairedGrowth!==null).length,limits:"抽出順・最大3件の他者公開反応。同じ面の同一記事で24時間以上の保存観測がある場合のみ増減を表示。面全体の需要・PV・検索人数・公式人気順位ではない"};partialOpportunities.push(item);return item;
 }),10000,partialOpportunities);
 const exposure={official:trends,candidates:opportunities,limits:(opportunities.length<candidates.length?"関連面の取得が時間切れ。未取得の候補はChatGPTで再確認。":"")+"急上昇欄の取得時点とキャッシュ情報を確認。公式急上昇と隣接面の現況、将来の予測は別。本文に出ない有料語や無関係語は公開タグにしない。"};

 // One creator per sample. Do not call absence "below" or pool observations from different pages.
 const comparisons=pages.map(page=>higherOnPage(page,target)).sort((a,b)=>{
  const score=(x:typeof a)=>(x.urls.length>=3?100:x.urls.length?50:x.summary.position?10:0)+(x.summary.keyword===keyword?9:0)+x.urls.length;
  return score(b)-score(a)||a.summary.keyword.localeCompare(b.summary.keyword,"ja");
 });
 const best=comparisons[0];
 let above=null;
 if(best){
  // Reuse the primary comparison. Read at most three further public bodies on an adjacent surface.
  const chosen=best.urls.filter(u=>samples.has(u)).concat(best.urls.filter(u=>!samples.has(u)).slice(0,3));
  const extraPeers=chosen.filter(u=>!samples.has(u));
  const extraSamples=await studioWithin(parallel(extraPeers,3,async url=>({url,item:await details(url,"top")})),9500,[]);
  for(const x of extraSamples)samples.set(x.url,x.item);
  const peers=chosen.flatMap(u=>{const x=samples.get(u);return x&&(x.metadataAt!==null||x.bodyChars!==null)?[x]:[];});
  const summary=evidenceSummary({keyword:best.summary.keyword,at:best.summary.at,depth:best.summary.depth,top:peers.filter(subset),control:[]});
  above={...best.summary,otherPages:comparisons.slice(1).map(({summary:x})=>({keyword:x.keyword,position:x.position,above:x.positions.length,at:x.at})),sample:summary?.top,commonTags:summary?.commonTags||[],tagSample:summary?.tagSample||0,
   referenceTitle:best.anchor?text(ownRows.find(x=>canonical(x.url)===best.anchor)?.title):""};
 }
 const primary=studioPrompt(mode,topic,report,source,own,related,text(b.memo).slice(0,2000));
 const mainListing=mode==="published"?targetListing(l,target):null;

 const extra=["【集計対象】主題の上位・比較群は"+label+"。先行者の題名傾向・保存台帳・横断比較は区分混在の参考。区分別の実測に合算しない。",...(mode==="draft"&&text(b.draftTitle)?["【固定タイトル】",text(b.draftTitle),"本人指定タイトルは変更しない。"]:[]),"【露出候補の最新観測】",JSON.stringify(exposure),"【無料・有料区分】",JSON.stringify(boundary),"有料下書きで境界未指定の場合は無料稿へ機密・結末を移さない。境界を推測で確定せず確認対象にする。",origin,"【同テーマの収集台帳】",archive?JSON.stringify(archive)+"（同じキーワード面の保存観測。圧縮ファイルまたは従来の台帳。取得日時の違いに注意し、今回取得分と合算しない）":archiveAvailable?"該当する保存観測なし":"保存観測の読み込み未完了"];
 if(prior&&prior.sample.n>=3&&(!above||above.traits.n<3))extra.push("【過去に自記事より前にいた他者の匿名集計】今回の位置が未確認でも、保存時点の比較例として参考にできる。今回分とは合算しない。"+JSON.stringify(prior));
 if(above)extra.push("【最優先の比較】同じ掲載面で本人より前にいた他者だけを抽出。positionは本人の位置。positionsは他者の位置。frontはタイトルの先頭16字内にテーマ語、digitは数字、questionは疑問符を含む件数。3件未満は傾向を断定しない。本人の位置が不明なら優劣は未確認。一般の上位群や本人実績をこの比較の代用にしない。他者の表示回数は非公開で、掲載順は代替指標。"+JSON.stringify(above));
 if(graph)extra.push("【選択した本人記事の保存診断】",JSON.stringify(graph));
 const latest=runs[0]?.snapshot;
 const usesCampaign=latest?.campaign&&/タイミー|コンテスト|スキのお釣り/.test([keyword,text(b.memo),source].join(" "));
 if(usesCampaign)extra.push("【企画に関する保存グラフ・観測 "+latest.at+"】",JSON.stringify(campaignWritingContext(latest.own,latest.benchmark,latest.surfaces,latest.campaign)));
 let impact:ReturnType<typeof compareImpact>|null=null;
 let periods=null;
 try{
  const d=await studioWithin(dashboardEvidence([],true),2500,null);
  if(d){
   impact=compareImpact(d,keyword,target||best?.anchor||"");
   // Keep raw account traffic, related articles and graph rows in the owner's dashboard.
   const range=(h:NonNullable<typeof d.dailyHistory>|NonNullable<typeof d.annualHistory>|null)=>{
    if(!h)return null;
    const {rows,...scope}=h;
    return {...scope,count:rows.length};
   };
   periods={daily:range(d.dailyHistory),annual:range(d.annualHistory)};
   extra.push("【本人公式ダッシュボード・期間別の実測】",JSON.stringify({periods,articlePeriod:{start:d.start,end:d.end,at:d.at,savedAt:d.savedAt}}),
    "日別は途中日と未来日を除外。365日分の月別・週別から直近の増減を算出しない。アカウント全体の流入や売上を個別記事に配分しない。共同マガジンは順位要因に含めない。");
  }else extra.push("本人公式ダッシュボード：利用可能な確定観測なし");
 }catch{extra.push("本人公式ダッシュボード：取得未完了");}
 const wide=await widePending;
 const at=l?.surface.ok?l.surface.at:null;
 extra.push("【分野横断の公開面】"+JSON.stringify(wide),"各分野1テーマを6時間ごとに交代する定点観測と、取得できた公式急上昇面を別集計。1面につき同じ投稿者は1記事。1〜8番と16〜23番のタイトル字数中央値・数字あり件数・テーマ語あり件数・経過日数中央値。価格混在、3件未満は解釈しない。今回の同テーマ観測を優先し、異分野の集計をタイトルの目標にしない。公式急上昇、公開反応の大きさ、時系列で確認できた増分、将来仮説を別々に示す。");
 if(order)extra.push("【同テーマの無料記事での検証】"+JSON.stringify({at,order}),"公開日差が3日または長い側の経過日数の25%以内のペアに限定。暫定式とスキ単独の一致数・同点数を比較。ペア間に重複があるため独立標本と扱わない。");
 if(!at)extra.push("今回の同テーマ面は未取得。保存観測を最新と呼ばず、効果は仮説とする。");
 const prompt=[primary,...extra].join("\n\n");
 return out({ok:true,status:"prepared",above,prior,impact,boundary,listing:mainListing,paidCheck,periods,keyword:topic,report,archive,archiveAvailable,origin,related,prompt,wide,order,observedAt:at,original,campaignAt:usesCampaign?latest.at:null,graphAt:graphRun?.at??null,sourceScope,exposure,aiAvailable:false});
}

Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return out({ok:false,error:"METHOD_NOT_ALLOWED"},405);
 try{
  const identity=await studioIdentity(req);
  if(!identity)return out({ok:false,error:"AUTH_REQUIRED"},403);
  const b=await req.json().catch(()=>({}));
  if(identity.account!=="ss_yr")return out({ok:false,error:"OWNER_ONLY"},403);
  if(b.action==="studio-context"){
   const context=await savedStudio(db,identity,b,publicBody);
   const keyword=text(b.topic).normalize("NFKC").trim(),selected=text(b.articleId);
   const access=["free","paid"].includes(b.comparisonAccess)?b.comparisonAccess:"unknown";
   if(b.includeComparison===true&&keyword&&keyword.length<=35&&!/[\s/?#@\p{Cc}]/u.test(keyword)&&keyword!=="."&&keyword!==".."){
    const target=context.articles.some((a:{id:string})=>a.id===selected)?ROOT+"/ss_yr/n/"+selected:"";
    const v=await studioWithin(compressedTopic(keyword,target,access).catch(()=>null).then(async value=>({value:value||await archivedTopic(keyword,target,access,true),ok:true})).catch(()=>({value:null,ok:false})),5500,{value:null,ok:false});
    return out({...context,comparison:{key:[keyword,selected,access].join("|"),archive:v.value?.aggregate??null,prior:v.value?.prior??null,peerGrowth:v.value&&"peerGrowth" in v.value?v.value.peerGrowth:null,available:v.ok}});
   }
   return out(context);
  }
  if(b.action==="participant-research"){const r=await db.rpc("insight_studio_participant_research",{p_keyword:text(b.topic).slice(0,35),p_refresh:b.refresh===true});return r.error?out({ok:false,error:"PARTICIPANT_RESEARCH_UNAVAILABLE"},502):out({ok:true,participantResearch:r.data});}
  if(b.action==="papers")return out({ok:true,papers:await papersCache("public",scanPapers)});
  if(b.action==="panorama")return out({ok:true,wide:await panorama()});
  if(b.action==="dashboard-evidence")return out({ok:true,dashboard:await dashboardEvidence([],true)});
  if(b.action==="studio-library")return await studioLibrary();
  if(b.action==="catalog")return out({ok:true,articles:(await catalog()).map(x=>({id:x.article_key,title:x.title,at:x.publish_at}))});
  if(b.action==="studio")return await studio(b);
  if(b.action==="history")return out({ok:true,status:"history",runs:await history(),aiAvailable:false});
  if(b.action==="research")return out(await research());
  if(b.action==="generate")return out({ok:false,error:"USE_CHATGPT_PROMPT"},409);
  return out({ok:false,error:"INVALID_ACTION"},400);
 }catch{return out({ok:false,error:"RESEARCH_UNAVAILABLE"},502);}
});

