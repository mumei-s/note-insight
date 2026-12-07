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
async function scan(topic:string,kind:string){
 let stopped="",requests=0;const start=Date.now(),at=iso();
 const cfg=checked(await db.from("insight_algorithm_lab_config").select("comparator_url").eq("owner_id","ss_yr").maybeSingle()),reference=canonical(cfg?.comparator_url||"");
 async function get(url:string,json=false){
  if(stopped||requests>=25||Date.now()-start>95000)throw Error("BATCH_LIMIT");
  if(requests)await new Promise(r=>setTimeout(r,750));requests++;
  const res=await fetch(url,{headers:{Accept:json?"application/json":"text/html","Accept-Language":"ja","User-Agent":"INSIGHT-Research/1.0"},redirect:"manual",signal:AbortSignal.timeout(5000)});
  if([403,429,503].includes(res.status))stopped="HTTP_"+res.status;
  if(!res.ok){const redirect=res.headers.get("location");if([301,302,303,307,308].includes(res.status)&&redirect){const dest=new URL(redirect,url);if(dest.origin===ROOT&&dest.pathname.startsWith("/tag/"))throw Error("REDIRECT_KEYWORD");if(dest.origin===ROOT&&dest.pathname.startsWith("/hashtag/"))throw Error("REDIRECT_HASHTAG");}throw Error("HTTP_"+res.status);}
  if(json)return await res.json();
  const t=await res.text();if(t.length>5_000_000)throw Error("PAGE_TOO_LARGE");return load(t);
 }
 async function surface(key:string,mode:string,url:string){
  try{
   const $=await get(url),main=$("main");if(main.length!==1)throw Error("MAIN_UNKNOWN");
   const urls:string[]=[],seen=new Set<string>();
   for(const a of main.find("a[aria-label][title][href]").toArray()){
    const node=$(a),u=canonical(node.attr("href")||""),wrap=node.parent();
    if(!u||seen.has(u)||!wrap.find("h3").length||!wrap.find('a[data-name="avatar"]').length)continue;
    if(mode==="profile"&&!u.startsWith(key+"/n/"))continue;
    seen.add(u);urls.push(u);if(urls.length>=50)break;
   }
   if(!urls.length)throw Error("LIST_UNKNOWN");
   return {kind:mode,status:"ok",at:iso(),urls,referenceRank:reference&&urls.includes(reference)?urls.indexOf(reference)+1:null,scope:"public DOM extraction order; sort not independently verified"};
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
 const articles:any[]=[];
 for(const [url,group] of urls){
  if(stopped||requests>=24||Date.now()-start>90000)break;
  const m:any={titleChars:null,published:null,modified:null,likes:null,comments:null,ratings:null,price:null,tags:null,bodyChars:null,headings:null,introChars:null,linkedNotes:null,externalLinks:null,images:null,publicScope:"public HTML only"};
  const errors:string[]=[],observedAt=iso();
  try{
   const res=await get(ROOT+"/api/v3/notes/"+url.split("/").pop(),true),d=res?.data?.note??res?.data;
   if(!d||d.key!==url.split("/").pop())throw Error("METADATA_UNKNOWN");
   const title=d.name??d.title;if(typeof title==="string")m.titleChars=[...title].length;
   m.likes=num(d.likeCount??d.like_count);m.comments=num(d.commentCount??d.comment_count);m.ratings=num(d.ratingCount??d.rating_count??d.highRatingCount??d.high_rating_count);m.price=num(d.price);
   for(const [k,v] of [["published",d.publishAt??d.publish_at],["modified",d.updatedAt??d.updated_at]])if(typeof v==="string"&&Number.isFinite(Date.parse(v)))m[k]=new Date(v).toISOString();
   const t=d.hashtag_notes??d.hashtagNotes??d.hashtags??d.hash_tags??d.tags;
   if(Array.isArray(t)){const values=t.map((v:any)=>typeof v==="string"?v:v?.name??v?.hashtag?.name??v?.hashtag?.hashtag??(typeof v?.hashtag==="string"?v.hashtag:undefined)??v?.tag?.name);if(values.every((v:unknown)=>typeof v==="string"&&v.length<=150&&v.trim()))m.tags=[...new Set(values.map((v:string)=>v.trim().replace(/^[#＃]/,"")))].slice(0,100);}
  }catch(e){errors.push("meta:"+((e as Error).message));}
  if(!stopped)try{
   const $=await get(url),main=$("main");if(main.length!==1)throw Error("MAIN_UNKNOWN");
   const body=main.find('[data-name="body"].note-common-styles__textnote-body,.note-common-styles__textnote-body').first();
   if(body.length){body.find("script,style,iframe,button,svg,noscript,[hidden],[aria-hidden=true]").remove();const t=body.text().trim();if(t){m.bodyChars=[...t].length;m.headings=body.find("h1,h2,h3,h4,h5,h6").length;m.introChars=[...body.find("p").first().text().trim()].length;m.images=body.find("img").length;const links=body.find("a[href]").toArray().map(a=>$(a).attr("href")||"");m.linkedNotes=new Set(links.map(canonical).filter(Boolean)).size;m.externalLinks=new Set(links.filter(h=>/^https?:\/\//i.test(h)&&!h.startsWith(ROOT+"/"))).size;}}
   if(m.tags===null){const tags=new Set<string>();for(const a of main.find('[data-name="hashtags"] a[href],[data-name="hashtag"] a[href],a[href^="/hashtag/"][data-name="hashtag"],a[href^="https://note.com/hashtag/"][data-name="hashtag"]').toArray()){if($(a).parents(".note-common-styles__textnote-body").length)continue;const v=$(a).text().trim().replace(/^[#＃]/,"");if(v&&v.length<=150)tags.add(v);}if(tags.size)m.tags=[...tags].slice(0,100);}
   if(m.titleChars===null){const t=main.find("h1").first().text().trim();if(t)m.titleChars=[...t].length;}
  }catch(e){errors.push("html:"+((e as Error).message));}
  const ok=Object.entries(m).some(([k,v])=>k!=="publicScope"&&v!==null);
  articles.push({url,group,observedAt,status:ok?"ok":"failed",metrics:m,errors});
 }
 return {version:1,at,topic:kind==="reference"?"研究対象A":topic,kind,surfaces,articles,stopped:stopped||null,requests,limits:"公開ページのみ。抽出順と公式人気順位を混同しない。PV・インプレッション・流入経路・非公開本文は未取得。第三者のURLは非公開アーカイブに限る。"};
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
  if(action==="collect"||action==="auto")return out({ok:false,error:"LOCAL_RESEARCH_ONLY"},409);
  if(action!=="collect"&&action!=="auto")return out({ok:false,error:"ACTION"},400);
  let topic=typeof b.topic==="string"?b.topic.normalize("NFKC").trim():"",kind=b.kind==="reference"?"reference":"topic";
  if(action==="collect"&&kind!=="reference"&&(!topic||topic.length>80||/[\p{Cc}/?#]/u.test(topic)))return out({ok:false,error:"TOPIC"},400);
  stage="list";const f=await files();if(f.length>=MAX_FILES)return out({ok:false,error:"ARCHIVE_CAP"},409);
  // Shared lease prevents concurrent batches, regardless of whether the legacy collector is paused.
  stage="lease";const now=iso(),lease=checked(await db.from("insight_algorithm_collect_control").update({lease_until:new Date(Date.now()+180000).toISOString()}).eq("id","ss_yr").lt("lease_until",now).select("id").maybeSingle());
  if(!lease)return out({ok:false,error:"BUSY"},409);
  try{
   // Persist a cooldown for remote throttling independently of the permanently paused legacy collector.
   const prior=[...f].sort((a:any,b:any)=>Date.parse(b.created_at||"")-Date.parse(a.created_at||""))[0];if(prior&&Date.now()-Date.parse(prior.created_at||"")<2*3600000){const p=await readFile(prior.name);if(p.stopped)return out({ok:false,error:"REMOTE_COOLDOWN"},429);}
   if(action==="auto"){
    const refHash=(await hash("研究対象A")).slice(0,16),ref=f.filter((x:any)=>x.name.startsWith(refHash+"_")).sort((a:any,b:any)=>b.name.localeCompare(a.name))[0];
    if(!ref||Date.now()-Number(ref.name.split("_")[1])>86400000)kind="reference";
    else{
     const old=await readFile(ref.name),refTags=(old.articles.find((x:any)=>x.group==="reference")?.metrics?.tags||[]).filter((t:unknown)=>typeof t==="string"&&t.length<=80&&!/[\p{Cc}/?#]/u.test(t as string));
     const registry=checked(await db.from("insight_algorithm_collect_surfaces").select("keyword").eq("kind","keyword").order("keyword").limit(150)).map((x:any)=>x.keyword);
     const base=["AI活用","副業","エッセイ","創作","家計","旅行","社会","収益化"];
     const keys=[...new Set<string>([...base,...refTags,...registry])];
     const seen=new Map<string,number>();for(const x of f){const [h,t]=x.name.split("_");seen.set(h,Math.max(seen.get(h)||0,Number(t)||0));}
     const queue=[];for(const k of keys)queue.push({key:k,last:seen.get((await hash(k)).slice(0,16))||0});queue.sort((x,y)=>x.last-y.last);topic=queue[0]?.key||"";if(!topic)return out({ok:false,error:"EMPTY_QUEUE"},409);
    }
   }
   stage="scan";const batch=await scan(topic,kind),name=(await hash(batch.topic)).slice(0,16)+"_"+Date.now()+"_"+crypto.randomUUID().slice(0,8)+".json.gz";
   stage="compress";const compressed=await new Response(new Blob([JSON.stringify(batch)]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
   if(compressed.size>MAX_BYTES)return out({ok:false,error:"ARCHIVE_SIZE"},409);
   stage="upload";checked(await db.storage.from(BUCKET).upload(PREFIX+"/"+name,await compressed.arrayBuffer(),{contentType:"application/gzip",upsert:false}));
   stage="verify";const verify=await readFile(name);if(verify.at!==batch.at)throw Error("VERIFY_FAILED");
   return out({ok:true,name,bytes:compressed.size,summary:summary(verify)});
  }finally{await db.from("insight_algorithm_collect_control").update({lease_until:iso()}).eq("id","ss_yr");}
 }catch(e){return out({ok:false,error:"COLLECTION_UNAVAILABLE",stage,code:/^BACKEND_[a-zA-Z0-9_-]+$/.test(String((e as Error).message))?(e as Error).message:"RUNTIME_ERROR"},502);}
});