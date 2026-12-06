import { createClient } from "npm:@supabase/supabase-js@2.112.4";
import { load } from "npm:cheerio@1.0.0/slim";
import { count, publicReport, writingPrompt, type Feature, type Snapshot, type Surface } from "./diagnosis.ts";
import { validGenre, inferGenre, evidenceSummary, studioPrompt, type StudioMode, type StudioEvidence } from "./studio.ts";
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
async function owner(req:Request){
 const raw=req.headers.get("x-insight-token")||"";
 if(!raw||raw.length>1024)return false;
 const {data:s,error:e}=await db.from("insight_member_sessions").select("application_id,expires_at,revoked_at").eq("token_hash",await sha(raw)).maybeSingle();
 if(e)throw e;
 if(!s||s.revoked_at||!(Date.parse(s.expires_at)>Date.now()))return false;
 const {data:a,error:f}=await db.from("insight_access_applications").select("note_id,status").eq("id",s.application_id).maybeSingle();
 if(f)throw f;
 return a?.status==="active"&&String(a.note_id).toLowerCase()==="ss_yr";
}
const aiAvailable=()=>Boolean(Deno.env.get("OPENAI_API_KEY"));
async function parallel<T,R>(items:T[],width:number,fn:(x:T)=>Promise<R>){const result:R[]=[];for(let i=0;i<items.length;i+=width)result.push(...await Promise.all(items.slice(i,i+width).map(fn)));return result;}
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
async function details(url:string,group:Feature["group"],saved?:any):Promise<Feature>{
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
 try{const p=await publicBody(url);result.tags=result.tags??p.tags;result.bodyChars=p.bodyChars;result.headings=p.headings;result.introChars=p.introChars;result.linkedNotes=p.linkedNotes;}catch{}
 return result;
}
async function listing(keyword:string,hashtag=false):Promise<{surface:Surface;urls:string[]}>{
 const source=ROOT+(hashtag?"/hashtag/":"/tag/")+encodeURIComponent(keyword);
 try{
  const response=await fetchPublic(source,"text/html");if(!response.ok)throw Error("HTTP");
  const $=load(await response.text()),main=$("main");if(main.length!==1)throw Error("MAIN");
  const urls:string[]=[],seen=new Set<string>();
  for(const node of main.find("a[aria-label][title][href]").toArray()){
   const link=$(node),wrap=link.parent(),href=link.attr("href")||"",url=canonical(href.startsWith("/")?ROOT+href:href);
   if(!url||seen.has(url)||!wrap.find("h3").length||!wrap.find('a[data-name="avatar"]').length)continue;
   seen.add(url);urls.push(url);if(urls.length>=50)break;
  }
  if(!urls.length)throw Error("LIST");
  return {surface:{keyword,ok:true,depth:urls.length,at:new Date().toISOString()},urls};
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
async function collect():Promise<Snapshot>{
 const {data:cfg,error:ce}=await db.from("insight_algorithm_lab_config").select("comparator_url").eq("owner_id","ss_yr").maybeSingle();
 if(ce)throw ce;
 const comparator=canonical(cfg?.comparator_url);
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
 for(let i=0;i<5;i++)for(const l of lists)if(l.urls[i]&&!l.urls[i].startsWith(ROOT+"/ss_yr/")&&l.urls[i]!==comparator)top.add(l.urls[i]);
 for(let i=15;i<30;i++)for(const l of lists)if(l.urls[i]&&!top.has(l.urls[i])&&!l.urls[i].startsWith(ROOT+"/ss_yr/")&&l.urls[i]!==comparator)lower.add(l.urls[i]);
 const sample=[...([...top].slice(0,12).map(url=>({url,group:"top" as const}))),...([...lower].slice(0,8).map(url=>({url,group:"control" as const}))),...(comparator?[{url:comparator,group:"reference" as const}]:[])];
 const benchmark=await parallel(sample,5,x=>details(x.url,x.group));
 function positions(f:Feature,url:string){for(const l of lists)if(l.surface.ok){const idx=l.urls.indexOf(url);f.positions[l.surface.keyword]=idx<0?null:idx+1;}}
 own.forEach((f,i)=>positions(f,canonical(ownRows[i].url)));
 benchmark.forEach((f,i)=>positions(f,sample[i].url));
 // All third-party titles/URLs stay out of the response and persisted snapshots.
 let official:Snapshot["official"]=null;
 try{
  const {data:snap,error:se}=await db.from("insight_dashboard_snapshots").select("id,captured_at,official_collected_at,period_start,period_end,content_sections,raw_data").eq("member_id","owner").eq("confirmed",true).order("captured_at",{ascending:false}).limit(1).maybeSingle();
  if(se)throw se;
  if(snap&&snap.content_sections?.article?.scope!=="partial-read"){
   const {data:rs,error:re}=await db.from("insight_dashboard_article_snapshots").select("article_key,page_views,impressions,extra").eq("snapshot_id",snap.id).in("article_key",own.map(x=>x.id));
   if(re)throw re;
   // Explicit availability flags are required; historical zero placeholders are not valid evidence.
   const rows=(rs||[]).map(x=>({id:x.article_key,views:x.extra?.availableMetrics?.pageViews===true?count(x.page_views):null,impressions:x.extra?.availableMetrics?.impressions===true?count(x.impressions):null}));
   official={at:snap.official_collected_at||snap.captured_at,start:snap.period_start,end:snap.period_end,rows};
  }
 }catch{/* Public research still works when official metrics are unavailable. */}
 const campaign=await collectCampaign(lists);
 return {at:new Date().toISOString(),own,benchmark,surfaces:lists.map(l=>l.surface),official,campaign};
}
async function history(){
 const {data,error}=await db.from("insight_algorithm_lab_runs").select("slot,created_at,payload").eq("owner_id","ss_yr").eq("state","complete").order("created_at",{ascending:false}).limit(20);
 if(error)throw error;
 return (data||[]).map(r=>({slot:r.slot,at:r.payload?.at||r.created_at,snapshot:r.payload as Snapshot}));
}
async function research(){
 const slot=Math.floor(Date.now()/WINDOW)*10+5,now=new Date().toISOString();
 const {error}=await db.from("insight_algorithm_lab_runs").insert({owner_id:"ss_yr",slot,created_at:now,state:"running"});
 if(error){
  if(error.code!=="23505")throw error;
  const {data:old,error:e}=await db.from("insight_algorithm_lab_runs").select("state,created_at").eq("owner_id","ss_yr").eq("slot",slot).single();
  if(e)throw e;
  if(old.state==="complete")return {ok:true,status:"cached",runs:await history(),aiAvailable:aiAvailable()};
  if(Date.now()-Date.parse(old.created_at)<15*60000)return {ok:true,status:"retry-later",runs:await history(),aiAvailable:aiAvailable()};
  const {data:claim,error:c}=await db.from("insight_algorithm_lab_runs").update({state:"running",created_at:now}).eq("owner_id","ss_yr").eq("slot",slot).eq("created_at",old.created_at).select("slot").maybeSingle();
  if(c)throw c;if(!claim)return {ok:true,status:"retry-later",runs:await history(),aiAvailable:aiAvailable()};
 }
 try{
  const snap=await collect();
  if(!snap.surfaces.some(s=>s.ok))throw Error("NO_SURFACES");
  const {error:e}=await db.from("insight_algorithm_lab_runs").update({state:"complete",payload:snap}).eq("owner_id","ss_yr").eq("slot",slot).eq("created_at",now);
  if(e)throw e;
  return {ok:true,status:"collected",runs:await history(),aiAvailable:aiAvailable()};
 }catch{
  await db.from("insight_algorithm_lab_runs").update({state:"failed"}).eq("owner_id","ss_yr").eq("slot",slot).eq("created_at",now);
  return {ok:true,status:"failed",runs:await history(),aiAvailable:aiAvailable()};
 }
}
async function generate(b:any){
 const key=Deno.env.get("OPENAI_API_KEY");
 if(!key)return out({ok:false,error:"AI_NOT_CONFIGURED"},409);
 if(b.consent!==true)return out({ok:false,error:"CONSENT_REQUIRED"},400);
 const mode=b.mode==="rewrite"?"rewrite":b.mode==="new"?"new":null,topic=text(b.topic),draft=text(b.draft);
 if(!mode||topic.length>1500||draft.length>20000||(!topic&&!draft)||(mode==="rewrite"&&!draft))return out({ok:false,error:"INVALID_DRAFT"},400);
 const runs=await history(),snap=runs[0]?.snapshot,report=snap?publicReport(snap,text(b.ownId)):null;
 if(!report)return out({ok:false,error:"RESEARCH_REQUIRED"},409);
 const prompt=writingPrompt(report,mode,topic,draft);
 const response=await fetch("https://api.openai.com/v1/responses",{method:"POST",headers:{"Authorization":"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify({model:"gpt-4.1-mini",input:prompt,store:false,max_output_tokens:3500}),signal:AbortSignal.timeout(55000)});
 if(!response.ok)return out({ok:false,error:"AI_REQUEST_FAILED"},502);
 const p=await response.json(),value=(p.output||[]).flatMap((x:any)=>x.content||[]).filter((x:any)=>x.type==="output_text").map((x:any)=>x.text).join("\n").trim();
 if(p.status!=="completed"||!value)return out({ok:false,error:"AI_OUTPUT_INCOMPLETE"},502);
 return out({ok:true,draft:value});
}
async function catalog(){
 const {data,error}=await db.from("insight_public_articles").select("article_key,title,url,publish_at,like_count,comment_count,last_seen_at").eq("member_id","owner").order("publish_at",{ascending:false}).limit(1000);
 if(error)throw error;
 return (data||[]).filter(x=>canonical(x.url).startsWith(ROOT+"/ss_yr/"));
}
async function studio(b:any){
 const mode:StudioMode|null=["new","published","draft"].includes(b.mode)?b.mode:null;
 if(!mode)return out({ok:false,error:"INVALID_MODE"},400);
 const ownRows=await catalog();
 let keyword="",source="",own:Feature|null=null,sourceScope="新規";
 if(mode==="new"){
  const genre=text(b.genre),sub=text(b.sub);if(!validGenre(genre,sub))return out({ok:false,error:"INVALID_GENRE"},400);
  keyword=sub;
 }else if(mode==="draft"){
  source=text(b.draft);if(!source||source.length>30000)return out({ok:false,error:"INVALID_DRAFT"},400);
  keyword=inferGenre(source)?.sub||"note";sourceScope="本人の下書き";
 }else{
  const row=ownRows.find(x=>x.article_key===b.articleId);
  if(!row)return out({ok:false,error:"ARTICLE_NOT_FOUND"},404);
  const url=canonical(row.url);
  own=await details(url,"own",row);
  const p=await publicBody(url);source=(row.title||"")+"\n\n"+p.markdown;
  if(!p.markdown)return out({ok:false,error:"PUBLIC_BODY_UNAVAILABLE"},409);
  if(source.length>30000)return out({ok:false,error:"ARTICLE_TOO_LONG"},400);
  keyword=inferGenre((row.title||"")+" "+(own.tags||[]).join(" ")+" "+p.markdown)?.sub||(own.tags||[]).find(t=>t.length<=80&&!/[\p{Cc}\s]/u.test(t)&&t!=="."&&t!=="..")||"note";
  sourceScope=own.price===0?"公開本文（無料記事）":"公開部分のみ（有料・限定部分は変更しない）";
 }
 const l=await listing(keyword);
 if(!l.surface.ok)return out({ok:false,error:"TOP_SAMPLE_UNAVAILABLE"},502);
 const peers=l.urls.filter(u=>!u.startsWith(ROOT+"/ss_yr/"));
 const topUrls=peers.slice(0,8),controlUrls=peers.slice(15,23);
 const top=await parallel(topUrls,4,u=>details(u,"top")),control=await parallel(controlUrls,4,u=>details(u,"control"));
 const evidence:StudioEvidence={keyword,at:l.surface.at,depth:l.surface.depth,top,control};
 const report=evidenceSummary(evidence);
 if(!report||top.filter(x=>x.metadataAt!==null||x.bodyChars!==null).length<3)return out({ok:false,error:"TOP_SAMPLE_INSUFFICIENT"},409);
 const runs=await history(),savedOwn=runs[0]?.snapshot?.own||[];
 const related=savedOwn.filter(a=>inferGenre((a.title||"")+" "+(a.tags||[]).join(" "))?.sub===keyword).slice(0,5).map(a=>({title:a.title||"",tags:a.tags}));
 const latest=runs[0]?.snapshot;const context=latest?campaignWritingContext(latest.own,latest.benchmark,latest.surfaces,latest.campaign):null;
 const prompt=studioPrompt(mode,keyword,report,source,own,related)+(context?"\n【企画とタグ面の観測・本人の反応履歴】\n"+JSON.stringify(context)+"\n関連する場合のみ記事制作に活用。企画参加やタグ流入を因果と断定しない。":"");
 const key=Deno.env.get("OPENAI_API_KEY");
 if(!key||b.consent!==true)return out({ok:true,status:"prepared",report,prompt,sourceScope,aiAvailable:Boolean(key)});
 try{
 const response=await fetch("https://api.openai.com/v1/responses",{method:"POST",headers:{"Authorization":"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify({model:"gpt-4.1-mini",input:prompt,store:false,max_output_tokens:6000}),signal:AbortSignal.timeout(55000)});
 if(!response.ok)throw Error("AI_REQUEST_FAILED");
 const p=await response.json(),value=(p.output||[]).flatMap((x:any)=>x.content||[]).filter((x:any)=>x.type==="output_text").map((x:any)=>x.text).join("\n").trim();
 if(p.status!=="completed"||!value)throw Error("AI_OUTPUT_INCOMPLETE");
 return out({ok:true,status:"generated",report,draft:value,sourceScope,aiAvailable:true});
 }catch{return out({ok:true,status:"prepared",report,prompt,sourceScope,aiAvailable:true,aiError:true});}
}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return out({ok:false,error:"METHOD_NOT_ALLOWED"},405);
 try{
  if(!await owner(req))return out({ok:false,error:"OWNER_ONLY"},403);
  const b=await req.json().catch(()=>({}));
  if(b.action==="catalog")return out({ok:true,articles:(await catalog()).map(x=>({id:x.article_key,title:x.title,at:x.publish_at}))});
  if(b.action==="studio")return await studio(b);
  if(b.action==="history")return out({ok:true,status:"history",runs:await history(),aiAvailable:aiAvailable()});
  if(b.action==="research")return out(await research());
  if(b.action==="generate")return await generate(b);
  return out({ok:false,error:"INVALID_ACTION"},400);
 }catch{return out({ok:false,error:"RESEARCH_UNAVAILABLE"},502);}
});
