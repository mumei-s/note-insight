import {createClient} from "npm:@supabase/supabase-js@2.112.4";
import {load} from "npm:cheerio@1.0.0/slim";
const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
const C="insight_algorithm_collect_control",S="insight_algorithm_collect_surfaces",A="insight_algorithm_corpus",L="insight_algorithm_listing_observations",O="insight_algorithm_article_observations",G="insight_algorithm_collect_log";
const root="https://note.com";
const hash=async(s:string)=>[...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s)))].map(x=>x.toString(16).padStart(2,"0")).join("");
const iso=(ms=Date.now())=>new Date(ms).toISOString();
const later=(minutes:number)=>iso(Date.now()+minutes*60000);
const canonical=(h:string)=>{const m=(h.startsWith("/")?root+h:h).split(/[?#]/)[0].match(/^https:\/\/note\.com\/([a-z0-9_-]+)\/n\/(n[0-9a-f]{12})\/?$/i);return m?root+"/"+m[1].toLowerCase()+"/n/"+m[2].toLowerCase():"";};
const num=(v:unknown)=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0?v:null;
const delay=()=>new Promise(r=>setTimeout(r,500));
let blocked=false;
async function get(url:string){
 if(blocked)throw Error("PAUSED");
 const res=await fetch(url,{headers:{"Accept":"text/html","Accept-Language":"ja","User-Agent":"INSIGHT-Research/1.0"},signal:AbortSignal.timeout(8000),redirect:"manual"});
 if([403,429,503].includes(res.status)){blocked=true;throw Error("HTTP_"+res.status);}
 if(!res.ok)throw Error("HTTP_"+res.status);
 const html=await res.text();if(html.length>5000000)throw Error("TOO_LARGE");return load(html);
}
function check(r:any){if(r.error)throw Error("DB_"+r.error.code);return r.data;}
async function surface(x:any){
 const at=iso();
 try{
  const $=await get(root+(x.kind==="hashtag"?"/hashtag/":"/tag/")+encodeURIComponent(x.keyword));
  const main=$("main");if(main.length!==1)throw Error("MAIN_UNKNOWN");
  const urls:string[]=[],seen=new Set<string>();
  for(const a of main.find("a[aria-label][title][href]").toArray()){
   const node=$(a),wrap=node.parent(),url=canonical(node.attr("href")||"");
   if(!url||seen.has(url)||!wrap.find("h3").length||!wrap.find('a[data-name="avatar"]').length)continue;
   seen.add(url);urls.push(url);if(urls.length>=50)break;
  }
  if(!urls.length)throw Error("LIST_UNKNOWN");
  check(await db.from(A).upsert(urls.map(url=>({url,own:url.startsWith(root+"/ss_yr/")})),{onConflict:"url",ignoreDuplicates:true}));
  check(await db.from(L).insert({keyword:x.keyword,kind:x.kind,observed_at:at,status:"ok",urls}));
  check(await db.from(S).update({last_ok:at,failures:0,next_at:later(360)}).eq("keyword",x.keyword).eq("kind",x.kind));
  return true;
 }catch(e){
  check(await db.from(L).insert({keyword:x.keyword,kind:x.kind,observed_at:at,status:String((e as Error).message).slice(0,80),urls:[]}));
  check(await db.from(S).update({failures:x.failures+1,next_at:later(blocked?120:Math.min(720,15*2**Math.min(5,x.failures)))}).eq("keyword",x.keyword).eq("kind",x.kind));
  return false;
 }
}
function structured($:ReturnType<typeof load>){
 const all:any[]=[];
 for(const s of $('script[type="application/ld+json"]').toArray()){
  try{const x=JSON.parse($(s).text());const expand=(y:any)=>{if(Array.isArray(y))y.forEach(expand);else if(y&&typeof y==="object"){all.push(y);if(y["@graph"])expand(y["@graph"]);if(y.mainEntity)expand(y.mainEntity);}};expand(x);}catch{}
 }
 return all.find(x=>[x["@type"]].flat().some(t=>["Article","BlogPosting","NewsArticle","SocialMediaPosting"].includes(t)))||null;
}
async function article(x:any){
 const at=iso();
 try{
  const url=canonical(x.url);if(!url||url!==x.url)throw Error("URL_INVALID");
  const $=await get(url),main=$("main"),ld=structured($);
  if(main.length!==1)throw Error("MAIN_UNKNOWN");
  const title=(ld?.headline||$('meta[property="og:title"]').attr("content")||main.find("h1").first().text()).trim?.()||"";
  if(!title)throw Error("ARTICLE_UNKNOWN");
  const tags=new Set<string>();
  const kw=ld?.keywords;
  if(Array.isArray(kw))for(const k of kw)if(typeof k==="string"&&k.trim())tags.add(k.trim().replace(/^[#＃]/,""));
  for(const a of main.find('[data-name="hashtags"] a[href],[data-name="hashtag"] a[href],a[href^="/hashtag/"][data-name="hashtag"],a[href^="https://note.com/hashtag/"][data-name="hashtag"]').toArray()){
   if($(a).parents(".note-common-styles__textnote-body").length)continue;
   const t=$(a).text().trim().replace(/^[#＃]/,"");if(t&&t.length<=120)tags.add(t);
  }
  const body=main.find('[data-name="body"].note-common-styles__textnote-body,.note-common-styles__textnote-body').first();
  body.find("script,style,iframe,button,svg,noscript,[hidden],[aria-hidden=true]").remove();
  const bodyText=body.text().trim();
  const links=new Set(body.find("a[href]").toArray().map(a=>canonical($(a).attr("href")||"")).filter(Boolean));
  const interactions=Array.isArray(ld?.interactionStatistic)?ld.interactionStatistic:ld?.interactionStatistic?[ld.interactionStatistic]:[];
  const interaction=(name:string)=>{const v=interactions.find((r:any)=>JSON.stringify(r?.interactionType||"").includes(name));return num(v?.userInteractionCount);};
  const published=typeof ld?.datePublished==="string"&&Number.isFinite(Date.parse(ld.datePublished))?ld.datePublished:null;
  const modified=typeof ld?.dateModified==="string"&&Number.isFinite(Date.parse(ld.dateModified))?ld.dateModified:null;
  const metrics={titleChars:[...title].length,published,modified,likes:interaction("LikeAction"),comments:interaction("CommentAction"),ratings:null,tags:tags.size?[...tags].slice(0,100):null,bodyChars:bodyText?[...bodyText].length:null,headings:bodyText?body.find("h1,h2,h3,h4,h5,h6").length:null,linkedNotes:bodyText?links.size:null,images:bodyText?body.find("img").length:null,price:null,publicScope:"public_html_only",freeAccess:typeof ld?.isAccessibleForFree==="boolean"?ld.isAccessibleForFree:null};
  check(await db.from(O).insert({url,observed_at:at,status:"ok",metrics}));
  check(await db.from(A).update({last_ok:at,failures:0,next_at:later(720)}).eq("url",url));
  return true;
 }catch(e){
  check(await db.from(O).insert({url:x.url,observed_at:at,status:String((e as Error).message).slice(0,80),metrics:{}}));
  check(await db.from(A).update({failures:x.failures+1,next_at:later(blocked?120:Math.min(1440,30*2**Math.min(5,x.failures)))}).eq("url",x.url));
  return false;
 }
}
Deno.serve(async req=>{
 if(req.method!=="POST")return new Response(null,{status:405});
 const token=req.headers.get("x-collector-token")||"";
 if(!token||token.length>160)return new Response(null,{status:403});
 const started=iso();let listings=0,articles=0,failures=0,logged=false;
 try{
  const control=check(await db.from(C).select("secret_hash,lease_until,pause_until").eq("id","ss_yr").single());
  if(await hash(token)!==control.secret_hash)return new Response(null,{status:403});
  const lease=check(await db.from(C).update({lease_until:later(4)}).eq("id","ss_yr").lt("lease_until",started).lt("pause_until",started).select("id").maybeSingle());
  if(!lease)return Response.json({status:"paused_or_busy"});
  blocked=false;
  check(await db.from(G).insert({started_at:started,status:"running"}));logged=true;
  const surfaces=check(await db.from(S).select("keyword,kind,failures").lte("next_at",started).order("next_at").limit(2));
  for(const x of surfaces){if(blocked)break;if(await surface(x))listings++;else failures++;await delay();}
  for(const own of [false,true]){
   if(blocked)break;
   const rows=check(await db.from(A).select("url,failures").eq("own",own).lte("next_at",iso()).order("next_at").limit(own?2:4));
   for(const x of rows){if(blocked)break;if(await article(x))articles++;else failures++;await delay();}
  }
  check(await db.from(G).update({finished_at:iso(),listings,articles,failures,status:blocked?"paused":"complete"}).eq("started_at",started));
  check(await db.from(C).update({lease_until:iso(),...(blocked?{pause_until:later(120)}:{})}).eq("id","ss_yr"));
  return Response.json({status:blocked?"paused":"complete",listings,articles,failures});
 }catch{
  if(logged){await db.from(G).update({finished_at:iso(),listings,articles,failures,status:"error"}).eq("started_at",started);await db.from(C).update({lease_until:iso(),...(blocked?{pause_until:later(120)}:{})}).eq("id","ss_yr");}
  return Response.json({status:"error"},{status:500});
 }
});