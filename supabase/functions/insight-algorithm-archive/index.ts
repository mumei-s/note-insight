import {createClient} from "npm:@supabase/supabase-js@2.112.4";
import {load} from "npm:cheerio@1.0.0/slim";
const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
const ROOT="https://note.com",BUCKET="insight-algorithm-archive",PREFIX="algorithm-research/ss_yr/v1",MAX_FILES=200,MAX_BYTES=262144;
const headers={"Access-Control-Allow-Origin":"https://mumei-s.github.io","Access-Control-Allow-Headers":"content-type,x-insight-token","Access-Control-Allow-Methods":"POST,OPTIONS","Cache-Control":"no-store","Content-Type":"application/json"};
const out=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
const hash=async(s:string)=>[...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s)))].map(x=>x.toString(16).padStart(2,"0")).join("");
const iso=()=>new Date().toISOString(),num=(x:unknown)=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=0?x:null;
const canonical=(x:string)=>{const m=(x.startsWith("/")?ROOT+x:x).split(/[?#]/)[0].match(/^https:\/\/note\.com\/([a-z0-9_-]+)\/n\/(n[0-9a-f]{12})\/?$/i);return m?ROOT+"/"+m[1].toLowerCase()+"/n/"+m[2].toLowerCase():"";};
function checked(r:any){if(r.error){const code=String(r.error.code??r.error.statusCode??r.error.status??"unknown").replace(/[^a-zA-Z0-9_-]/g,"").slice(0,40);throw Error("BACKEND_"+code);}return r.data;}
async function authorized(req:Request){
 const raw=req.headers.get("x-insight-token")||"";
 if(raw&&raw.length<=1024){
  const s=checked(await db.from("insight_member_sessions").select("application_id,expires_at,revoked_at").eq("token_hash",await hash(raw)).maybeSingle());
  if(s&&!s.revoked_at&&Date.parse(s.expires_at)>Date.now()){
   const a=checked(await db.from("insight_access_applications").select("note_id,status").eq("id",s.application_id).maybeSingle());
   if(a?.status==="active"&&String(a.note_id).toLowerCase()==="ss_yr")return true;
  }
 }
 const t=req.headers.get("x-collector-token")||"";
 if(!t||t.length>160)return false;
 const c=checked(await db.from("insight_algorithm_collect_control").select("secret_hash").eq("id","ss_yr").single());
 return await hash(t)===c.secret_hash;
}
async function files(){return checked(await db.storage.from(BUCKET).list(PREFIX,{limit:MAX_FILES+1,sortBy:{column:"name",order:"desc"}})).filter((x:any)=>x.name.endsWith(".json.gz"));}
async function readFile(name:string){
 if(!/^[a-f0-9]{16}_[0-9]{13}_[a-f0-9]{8}\.json\.gz$/.test(name))throw Error("INVALID_FILE");
 const f=checked(await db.storage.from(BUCKET).download(PREFIX+"/"+name));
 const s=f.stream().pipeThrough(new DecompressionStream("gzip")),r=s.getReader(),parts:Uint8Array[]=[];let n=0;
 for(;;){const p=await r.read();if(p.done)break;n+=p.value.byteLength;if(n>2_000_000){await r.cancel();throw Error("ARCHIVE_TOO_LARGE");}parts.push(p.value);}
 return JSON.parse(await new Blob(parts as BlobPart[]).text());
}
function summary(b:any){
 const fields=["likes","comments","ratings","bodyChars","titleChars","headings","linkedNotes","tags","price","published","externalLinks","images"];
 const rows=b.articles.filter((a:any)=>a.status==="ok").map((a:any,i:number)=>({label:a.group==="reference"?"研究対象A":a.group==="own"?"自記事 "+(i+1):a.group==="same_author"||b.kind==="reference"?"同一作者の別記事 "+(i+1):"匿名比較 "+(i+1),group:a.group,positions:b.surfaces.map((s:any)=>({kind:s.kind,position:s.urls.includes(a.url)?s.urls.indexOf(a.url)+1:null})),likes:num(a.metrics?.likes),comments:num(a.metrics?.comments),ratings:num(a.metrics?.ratings),price:num(a.metrics?.price),bodyChars:num(a.metrics?.bodyChars),titleChars:num(a.metrics?.titleChars),headings:num(a.metrics?.headings),linkedNotes:num(a.metrics?.linkedNotes),tags:Array.isArray(a.metrics?.tags)?a.metrics.tags.length:null,ageDays:typeof a.metrics?.published==="string"&&Number.isFinite(Date.parse(a.metrics.published))?Math.max(0,(Date.parse(a.observedAt)-Date.parse(a.metrics.published))/86400000):null}));
 return {at:b.at,topic:b.topic,kind:b.kind,surfaces:b.surfaces.map((s:any)=>({kind:s.kind,status:s.status,depth:s.urls.length,referenceRank:s.referenceRank??null})),articles:b.articles.length,observed:rows.length,coverage:Object.fromEntries(fields.map(k=>[k,b.articles.filter((x:any)=>x.metrics?.[k]!=null).length])),rows,stopped:b.stopped};
}
function parsePublicRatingCount(labels:string[]):number|null{
 const counts=new Set<number>();
 for(const label of labels){const m=label.normalize("NFKC").match(/^\s*([0-9][0-9,]*)\s*人が高評価\s*$/u);if(!m)continue;const v=Number(m[1].replace(/,/g,""));if(Number.isSafeInteger(v)&&v>=0)counts.add(v);}
 return counts.size===1?[...counts][0]:null;
}
async function scan(topic:string,kind:string,focus="balanced"){
 let stopped="",requests=0;const start=Date.now(),at=iso();const checks:any[]=[];
 const cfg=checked(await db.from("insight_algorithm_lab_config").select("comparator_url").eq("owner_id","ss_yr").maybeSingle()),reference=canonical(cfg?.comparator_url||"");
 async function get(url:string,json=false){
  if(stopped||requests>=25||Date.now()-start>95000)throw Error("BATCH_LIMIT");
  if(requests)await new Promise(r=>setTimeout(r,750));requests++;
  const res=await fetch(url,{headers:{Accept:json?"application/json":"text/html","Accept-Language":"ja","User-Agent":"INSIGHT-Research/1.0","Cache-Control":"no-cache, max-age=0",Pragma:"no-cache"},redirect:"manual",signal:AbortSignal.timeout(7000)});
  const received=Date.now(),d=res.headers.get("date"),ageHeader=res.headers.get("age"),age=ageHeader!==null&&/^\d+$/.test(ageHeader)?Number(ageHeader):null,dateMs=d?Date.parse(d):NaN,elapsed=Number.isFinite(dateMs)?Math.abs(received-dateMs)/1000:null;
  const freshness=age!==null&&age>120||elapsed!==null&&elapsed>300?"stale":elapsed!==null&&elapsed<=300&&(age===null||age<=120)?"recent_http_response":"unverified";
  checks.push({type:json?"metadata":"html",status:res.status,date:d,age,freshness,cache:res.headers.get("cf-cache-status")||res.headers.get("x-cache"),receivedAt:new Date(received).toISOString()});
  if([403,429,503].includes(res.status))stopped="HTTP_"+res.status;
  if(res.ok&&freshness==="stale")throw Error("STALE_HTTP");
  if(!res.ok){const redirect=res.headers.get("location");if([301,302,303,307,308].includes(res.status)&&redirect){const dest=new URL(redirect,url);if(dest.origin===ROOT&&dest.pathname.startsWith("/tag/"))throw Error("REDIRECT_KEYWORD");if(dest.origin===ROOT&&dest.pathname.startsWith("/hashtag/"))throw Error("REDIRECT_HASHTAG");}throw Error("HTTP_"+res.status);}
  if(json)return await res.json();
  const t=await res.text();if(t.length>5_000_000)throw Error("PAGE_TOO_LARGE");return load(t);
 }
 async function surface(key:string,mode:string,url:string){
  try{
   const $=await get(url),http=checks.at(-1),main=$("main");if(main.length!==1)throw Error("MAIN_UNKNOWN");
   const urls:string[]=[],seen=new Set<string>();
   for(const a of main.find("a[aria-label][title][href]").toArray()){
    const node=$(a),u=canonical(node.attr("href")||""),wrap=node.parent();
    if(!u||seen.has(u)||!wrap.find("h3").length||!wrap.find('a[data-name="avatar"]').length)continue;
    if(mode==="profile"&&!u.startsWith(key+"/n/"))continue;
    seen.add(u);urls.push(u);if(urls.length>=50)break;
   }
   if(!urls.length)throw Error("LIST_UNKNOWN");
   return {kind:mode,status:"ok",at:iso(),urls,referenceRank:reference&&urls.includes(reference)?urls.indexOf(reference)+1:null,scope:"public DOM extraction order; sort not independently verified",http};
  }catch(e){return {kind:mode,status:(e as Error).message,at:iso(),urls:[],referenceRank:null,scope:"unavailable"};}
 }
 const surfaces:any[]=[];
 if(kind==="reference"){
  if(reference){const profile=reference.split("/n/")[0];let s=await surface(profile,"profile",profile+"/portal");if(s.status!=="ok"&&!stopped){try{const data=(await get(ROOT+"/api/v2/creators/"+encodeURIComponent(profile.split("/").pop()!)+"/contents?kind=note&page=1",true))?.data;const rows=data?.contents;if(!Array.isArray(rows))throw Error("PROFILE_API_UNKNOWN");const urls=[...new Set<string>(rows.filter((x:any)=>x&&typeof x.key==="string"&&/^n[0-9a-f]{12}$/i.test(x.key)&&(!x.status||x.status==="published")).map((x:any)=>canonical(profile+"/n/"+x.key)).filter(Boolean))].slice(0,50);if(!urls.length)throw Error("PROFILE_EMPTY");s={kind:"profile",status:"ok",at:iso(),urls,referenceRank:reference&&urls.includes(reference)?urls.indexOf(reference)+1:null,scope:"public creator list API first page; sort not verified"};}catch(e){s={...s,status:(e as Error).message};}}surfaces.push(s);}
 }else{
  for(const k of ["keyword","hashtag"]){if(stopped)break;surfaces.push(await surface(topic,k,ROOT+(k==="keyword"?"/tag/":"/hashtag/")+encodeURIComponent(topic)));}
 }
 const urls=new Map<string,string>();
 if(kind==="reference"&&reference)urls.set(reference,"reference");
 for(const s of surfaces){
  if(s.status!=="ok")continue;
  const peers=(xs:string[])=>xs.filter(u=>u!==reference&&!u.startsWith(ROOT+"/ss_yr/")).slice(0,3);const picks=kind==="reference"?s.urls.slice(0,7):[...peers(s.urls.slice(0,8)),...peers(s.urls.slice(15,23)),...s.urls.filter((u:string)=>u===reference||u.startsWith(ROOT+"/ss_yr/")).slice(0,3)];
  for(const u of picks)if(!urls.has(u)&&urls.size<10)urls.set(u,u===reference?"reference":u.startsWith(ROOT+"/ss_yr/")?"own":kind==="reference"?"same_author":"peer");
 }
 const prefetched=new Map<string,{data:any;http:any}>();
 let bodyTargets:Set<string>|null=null;
 if(focus==="free"&&kind==="topic"){
  urls.clear();
  const surface=surfaces.find(s=>s.kind==="keyword"&&s.status==="ok");
  if(surface){
   const ranked=surface.urls as string[];
   // Fixed, bounded windows. First verify public price; prioritize low-reaction free examples for body analysis.
   const candidates=[...ranked.slice(0,10),...ranked.slice(15,21)].filter(u=>u!==reference&&!u.startsWith(ROOT+"/ss_yr/")).slice(0,16);
   for(const url of candidates){
    if(stopped||requests>=18||Date.now()-start>65000)break;
    try{
     const res=await get(ROOT+"/api/v3/notes/"+url.split("/").pop(),true),data=res?.data?.note??res?.data;
     if(data?.key!==url.split("/").pop()||num(data.price)!==0||num(data.likeCount??data.like_count)===null)continue;
     prefetched.set(url,{data,http:checks.at(-1)});urls.set(url,"peer");
    }catch{/* Unknown price is not free; do not include failed metadata. */}
   }
   const lowFirst=(a:string,b:string)=>(num(prefetched.get(a)?.data?.likeCount??prefetched.get(a)?.data?.like_count)??Infinity)-(num(prefetched.get(b)?.data?.likeCount??prefetched.get(b)?.data?.like_count)??Infinity);
   const top=[...urls.keys()].filter(u=>ranked.indexOf(u)<10).sort(lowFirst),lower=[...urls.keys()].filter(u=>ranked.indexOf(u)>=15).sort(lowFirst);
   const slots=Math.max(0,Math.min(7,24-requests));
   bodyTargets=new Set([...top.slice(0,Math.ceil(slots/2)),...lower.slice(0,Math.floor(slots/2)),...top,...lower].filter((u,i,a)=>a.indexOf(u)===i).slice(0,slots));
  }else bodyTargets=new Set();
 }
 const mentions=(value:string)=>kind==="topic"&&value.normalize("NFKC").toLowerCase().includes(topic.normalize("NFKC").toLowerCase());
 const articles:any[]=[];
 for(const [url,group] of urls){
  const cached=prefetched.get(url);
  if(!cached&&(stopped||requests>=24||Date.now()-start>90000))break;
  const m:any={titleChars:null,published:null,modified:null,likes:null,comments:null,ratings:null,price:null,tags:null,bodyChars:null,headings:null,introChars:null,linkedNotes:null,externalLinks:null,images:null,publicScope:"public HTML only"};
  const errors:string[]=[],observedAt=cached?.http?.receivedAt||iso();let metaHttp:any=null,bodyHttp:any=null;
  try{
   let d:any;
   if(cached){d=cached.data;metaHttp=cached.http;}
   else{const res=await get(ROOT+"/api/v3/notes/"+url.split("/").pop(),true);d=res?.data?.note??res?.data;metaHttp=checks.at(-1);}
   if(!d||d.key!==url.split("/").pop())throw Error("METADATA_UNKNOWN");
   const title=d.name??d.title;if(typeof title==="string"){m.titleChars=[...title].length;m.keywordInTitle=kind==="topic"?mentions(title):null;}
   m.likes=num(d.likeCount??d.like_count);m.comments=num(d.commentCount??d.comment_count);m.ratings=num(d.ratingCount??d.rating_count??d.highRatingCount??d.high_rating_count);m.price=num(d.price);
   for(const [k,v] of [["published",d.publishAt??d.publish_at],["modified",d.updatedAt??d.updated_at]])if(typeof v==="string"&&Number.isFinite(Date.parse(v)))m[k]=new Date(v).toISOString();
   const t=d.hashtag_notes??d.hashtagNotes??d.hashtags??d.hash_tags??d.tags;
   if(Array.isArray(t)){const values=t.map((v:any)=>typeof v==="string"?v:v?.name??v?.hashtag?.name??v?.hashtag?.hashtag??(typeof v?.hashtag==="string"?v.hashtag:undefined)??v?.tag?.name);if(values.every((v:unknown)=>typeof v==="string"&&v.length<=150&&v.trim()))m.tags=[...new Set(values.map((v:string)=>v.trim().replace(/^[#＃]/,"")))].slice(0,100);}
  }catch(e){errors.push("meta:"+((e as Error).message));}
  if(!stopped&&(!bodyTargets||bodyTargets.has(url))&&requests<24&&Date.now()-start<90000)try{
   const $=await get(url),main=$("main");bodyHttp=checks.at(-1);if(main.length!==1)throw Error("MAIN_UNKNOWN");
   // Only the explicit public rating count, never absence of a button or likes.
   if(m.price!==null&&m.price>0&&bodyHttp?.freshness==="recent_http_response"){
    const labels=$('button[aria-label="高評価したユーザー"]').toArray().map(a=>$(a).text().trim());
    const count=parsePublicRatingCount(labels);
    if(count!==null){m.ratings=count;m.ratingSource="public_html";}
   }
   const body=main.find('[data-name="body"].note-common-styles__textnote-body,.note-common-styles__textnote-body').first();
   if(body.length){body.find("script,style,iframe,button,svg,noscript,[hidden],[aria-hidden=true]").remove();const t=body.text().trim();if(t){m.bodyChars=[...t].length;m.headings=body.find("h1,h2,h3,h4,h5,h6").length;const intro=body.find("p").first().text().trim();m.introChars=[...intro].length;m.keywordInBody=kind==="topic"?mentions(t):null;m.keywordInIntro=kind==="topic"&&intro?mentions(intro):null;m.images=body.find("img").length;const links=body.find("a[href]").toArray().map(a=>$(a).attr("href")||"");m.linkedNotes=new Set(links.map(canonical).filter(Boolean)).size;m.externalLinks=new Set(links.filter(h=>/^https?:\/\//i.test(h)&&!h.startsWith(ROOT+"/"))).size;}}
   if(m.tags===null){const tags=new Set<string>();for(const a of main.find('[data-name="hashtags"] a[href],[data-name="hashtag"] a[href],a[href^="/hashtag/"][data-name="hashtag"],a[href^="https://note.com/hashtag/"][data-name="hashtag"]').toArray()){if($(a).parents(".note-common-styles__textnote-body").length)continue;const v=$(a).text().trim().replace(/^[#＃]/,"");if(v&&v.length<=150)tags.add(v);}if(tags.size)m.tags=[...tags].slice(0,100);}
   if(m.titleChars===null){const t=main.find("h1").first().text().trim();if(t){m.titleChars=[...t].length;m.keywordInTitle=kind==="topic"?mentions(t):null;}}
  }catch(e){errors.push("html:"+((e as Error).message));}
  const ok=Object.entries(m).some(([k,v])=>k!=="publicScope"&&v!==null);
  articles.push({url,group,observedAt,status:ok?"ok":"failed",metrics:m,metaHttp,bodyHttp,errors});
 }
 return {version:1,at,topic:kind==="reference"?"研究対象A":topic,kind,sampling:focus==="free"?"free-focused":"balanced",surfaces,articles,stopped:stopped||null,requests,checks,limits:"公開ページのみ。抽出順と公式人気順位を混同しない。PV・インプレッション・流入経路・非公開本文は未取得。第三者のURLは非公開アーカイブに限る。"};
}

/** Revalidate a fixed previously observed cohort; read only, no new archive objects. */
async function reobserve(name:string){
 const old=await readFile(name);
 const topic=String(old.topic||""),kind=old.kind==="reference"?"reference":"topic";
 if(kind==="topic"&&(!topic||topic.length>80||/[\p{Cc}/?#]/u.test(topic)))throw Error("TOPIC");
 const at=iso(),started=Date.now();let stopped:string|null=null,requests=0;
 const checks:any[]=[];
 async function get(url:string,accept:string){
  if(stopped||requests>=16||Date.now()-started>70000)throw Error(stopped||"REQUEST_LIMIT");
  if(requests)await new Promise(r=>setTimeout(r,850));requests++;
  const r=await fetch(url,{headers:{Accept:accept,"Accept-Language":"ja","Cache-Control":"no-cache, max-age=0",Pragma:"no-cache","User-Agent":"INSIGHT-Research/1.0"},redirect:"manual",signal:AbortSignal.timeout(7000)});
  const received=Date.now(),d=r.headers.get("date"),ageHeader=r.headers.get("age"),age=ageHeader!==null&&/^\d+$/.test(ageHeader)?Number(ageHeader):null;
  const dateMs=d?Date.parse(d):NaN,elapsed=Number.isFinite(dateMs)?Math.abs(received-dateMs)/1000:null;
  const freshness=age!==null&&age>120||elapsed!==null&&elapsed>300?"stale":elapsed!==null&&elapsed<=300&&(age===null||age<=120)?"recent_http_response":"unverified";
  const info={status:r.status,date:d,age,cache:r.headers.get("cf-cache-status")||r.headers.get("x-cache"),freshness,receivedAt:new Date(received).toISOString()};
  checks.push(info);
  if([403,429,503].includes(r.status))stopped="HTTP_"+r.status;
  if(!r.ok)throw Error("HTTP_"+r.status);
  if(freshness==="stale")throw Error("STALE_HTTP");
  return {r,info};
 }
 const prior=old.surfaces.find((x:any)=>x.kind==="keyword"&&x.status==="ok"&&Array.isArray(x.urls));
 let surface:any={kind:"keyword",status:"not_applicable",at,urls:[],referenceRank:null,scope:"public DOM order; active sort unverified",http:null};
 if(kind==="topic"&&prior)try{
  const {r,info}=await get(ROOT+"/tag/"+encodeURIComponent(topic),"text/html");
  const html=await r.text();if(html.length>5_000_000)throw Error("PAGE_LIMIT");const $=load(html),main=$("main");if(main.length!==1)throw Error("MAIN_UNKNOWN");
  const urls:string[]=[],seen=new Set<string>();
  for(const a of main.find("a[aria-label][title][href]").toArray()){
   const el=$(a),u=canonical(el.attr("href")||""),wrap=el.parent();
   if(!u||seen.has(u)||!wrap.find("h3").length||!wrap.find('a[data-name="avatar"]').length)continue;
   seen.add(u);urls.push(u);if(urls.length>=50)break;
  }
  if(!urls.length)throw Error("LIST_UNKNOWN");
  const ref=old.articles.find((x:any)=>x.group==="reference")?.url;
  surface={...surface,status:"ok",at:info.receivedAt,urls,referenceRank:ref&&urls.includes(ref)?urls.indexOf(ref)+1:null,http:info};
 }catch(e){surface={...surface,status:(e as Error).message};}
 const articles:any[]=[],pairs:any[]=[];
 for(const a of old.articles.slice(0,10)){
  if(stopped)break;
  const url=canonical(a.url||"");if(!url||a.status!=="ok")continue;
  const m:any={likes:null,comments:null,ratings:null,price:null,published:null,modified:null,tags:null,titleChars:null,bodyChars:null,headings:null,linkedNotes:null};
  let info:any=null,error:string|null=null;
  try{
   const result=await get(ROOT+"/api/v3/notes/"+url.split("/").pop(),"application/json");info=result.info;const payload=await result.r.json(),d=payload?.data?.note??payload?.data;
   if(d?.key!==url.split("/").pop())throw Error("METADATA_UNKNOWN");
   m.likes=num(d.likeCount??d.like_count);m.comments=num(d.commentCount??d.comment_count);m.ratings=num(d.ratingCount??d.rating_count??d.highRatingCount??d.high_rating_count);m.price=num(d.price);
   const title=d.name??d.title;if(typeof title==="string")m.titleChars=[...title].length;
   for(const [k,v] of [["published",d.publishAt??d.publish_at],["modified",d.updatedAt??d.updated_at]])if(typeof v==="string"&&Number.isFinite(Date.parse(v)))m[k]=new Date(v).toISOString();
   const raw=d.hashtag_notes??d.hashtagNotes??d.hashtags??d.hash_tags??d.tags;
   if(Array.isArray(raw)){const tags=raw.map((x:any)=>typeof x==="string"?x:x?.name??x?.hashtag?.name??x?.hashtag?.hashtag??(typeof x?.hashtag==="string"?x.hashtag:undefined)??x?.tag?.name);if(tags.every((x:unknown)=>typeof x==="string"&&x.length<=150&&x.trim()))m.tags=[...new Set(tags.map((x:string)=>x.trim().replace(/^[#＃]/,"")))].slice(0,100);}
  }catch(e){error=(e as Error).message;}
  const ok=error===null&&m.likes!==null,observedAt=info?.receivedAt||iso(),rank0=prior?.urls.indexOf(url)??-1,rank1=surface.status==="ok"?surface.urls.indexOf(url):-1;
  articles.push({url,group:a.group,observedAt,status:ok?"ok":"failed",metrics:m,http:info,errors:error?[error]:[]});
  pairs.push({label:a.group==="reference"?"研究対象A":a.group==="own"?"自記事":"匿名比較 "+(pairs.length+1),group:a.group,previousAt:a.observedAt,currentAt:observedAt,previousRank:rank0>=0?rank0+1:null,currentRank:rank1>=0?rank1+1:null,surfaceAvailable:surface.status==="ok",previousLikes:num(a.metrics?.likes),currentLikes:m.likes,previousComments:num(a.metrics?.comments),currentComments:m.comments,ratings:m.ratings,price:m.price,http:info,error});
 }
 const archive={version:1,at,topic,kind,surfaces:kind==="topic"?[surface]:[],articles,stopped,requests,limits:"固定標本の再取得。HTTP応答の鮮度と実データ生成時刻は別。公開本文未再取得。抽出順の公式ソート条件未検証。未取得は欠損。"};
 return {ok:true,archive,comparison:{topic,previousAt:old.at,currentAt:at,surfaceStatus:surface.status,surfaceHttp:surface.http,depth:surface.urls.length,pairs,checks,stopped}};
}

Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return out({ok:false,error:"METHOD"},405);
 let stage="auth";try{
  if(!await authorized(req))return out({ok:false,error:"OWNER_ONLY"},403);
  const b=await req.json().catch(()=>({})),action=b.action;
  if(action==="status"){const f=await files(),ordered=[...f].sort((a:any,b:any)=>Number(b.name.split("_")[1])-Number(a.name.split("_")[1]));const latest=[];for(const x of ordered.slice(0,8)){try{latest.push({name:x.name,summary:summary(await readFile(x.name))});}catch{}}return out({ok:true,files:ordered.map((x:any)=>({name:x.name,bytes:x.metadata?.size??null,at:x.created_at})),latest,cap:MAX_FILES,byteCap:MAX_FILES*MAX_BYTES});}
  if(action==="summary"){const f=await readFile(String(b.name));return out({ok:true,summary:summary(f)});}
  if(action==="export"){const f=await readFile(String(b.name));return out({ok:true,archive:f});}
  if(action==="observe"){
   const topic=typeof b.topic==="string"?b.topic.normalize("NFKC").trim():"";
   if(!topic||topic.length>80||/[\p{Cc}/?#]/u.test(topic))return out({ok:false,error:"TOPIC"},400);
   return out({ok:true,archive:await scan(topic,"topic",b.focus==="free"?"free":"balanced")});
  }
  if(action==="reobserve")return out(await reobserve(String(b.name)));
  if(action==="collect"||action==="auto")return out({ok:false,error:"LOCAL_RESEARCH_ONLY"},409);
  return out({ok:false,error:"ACTION"},400);
 }catch(e){return out({ok:false,error:"COLLECTION_UNAVAILABLE",stage,code:/^BACKEND_[a-zA-Z0-9_-]+$/.test(String((e as Error).message))?(e as Error).message:"RUNTIME_ERROR"},502);}
});