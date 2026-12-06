import { createClient } from "npm:@supabase/supabase-js@2.112.4";
import { load } from "npm:cheerio@1.0.0/slim";
const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
const headers={"Access-Control-Allow-Origin":"https://mumei-s.github.io","Access-Control-Allow-Headers":"content-type,x-insight-token","Access-Control-Allow-Methods":"POST,OPTIONS","Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","Vary":"Origin"};
const out=(v:unknown,status=200)=>new Response(JSON.stringify(v),{status,headers});
const keywords=["note初心者","収益化","有料記事","アルゴリズム","インプレッション"];
const articlePattern=/^https:\/\/note\.com\/([a-z0-9_-]+)\/n\/(n[0-9a-f]{12})\/?$/i;
async function owner(req:Request){
 const raw=req.headers.get("x-insight-token")||"";
 if(!raw||raw.length>1024)return false;
 const hash=[...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(raw)))].map(x=>x.toString(16).padStart(2,"0")).join("");
 const {data:s,error:e}=await db.from("insight_member_sessions").select("application_id,expires_at,revoked_at").eq("token_hash",hash).maybeSingle();
 if(e)throw e;
 if(!s||s.revoked_at||!(Date.parse(s.expires_at)>Date.now()))return false;
 const {data:a,error:f}=await db.from("insight_access_applications").select("note_id,status").eq("id",s.application_id).maybeSingle();
 if(f)throw f;
 return a?.status==="active"&&String(a.note_id).toLowerCase()==="ss_yr";
}
async function observe(keyword:string){
 const source="https://note.com/tag/"+encodeURIComponent(keyword);
 try{
  const response=await fetch(source,{headers:{Accept:"text/html","Accept-Language":"ja"},signal:AbortSignal.timeout(7000),redirect:"manual"});
  if(!response.ok)throw Error("HTTP_"+response.status);
  const html=await response.text(),$=load(html);
  const main=$("main");
  if(main.length!==1)throw Error("MAIN_UNRECOGNIZED");
  const rows:{url:string;title:string}[]=[],seen=new Set<string>();
  for(const node of main.find("a[aria-label][title][href]").toArray()){
   const link=$(node),wrapper=link.parent(),href=link.attr("href")||"";
   const canonical=href.startsWith("/")?"https://note.com"+href:href;
   const m=canonical.split(/[?#]/)[0].match(articlePattern);
   if(!m||seen.has(m[2])||!wrapper.find("h3").length||!wrapper.find('a[data-name="avatar"]').length)continue;
   const title=wrapper.find("h3").first().text().trim();
   if(!title)continue;
   seen.add(m[2]);rows.push({url:"https://note.com/"+m[1]+"/n/"+m[2],title});
   if(rows.length===50)break;
  }
  if(!rows.length)throw Error("LIST_UNRECOGNIZED");
  return {ok:true,keyword,source,at:new Date().toISOString(),rows};
 }catch{return {ok:false,keyword,source,error:"NOTE_PAGE_UNAVAILABLE"};}
}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return out({ok:false,error:"METHOD_NOT_ALLOWED"},405);
 try{
  if(!await owner(req))return out({ok:false,error:"OWNER_ONLY"},403);
  const {data:cfg,error:ce}=await db.from("insight_algorithm_lab_config").select("comparator_url").eq("owner_id","ss_yr").maybeSingle();
  if(ce||typeof cfg?.comparator_url!=="string"||!articlePattern.test(cfg.comparator_url))throw Error("CONFIG_UNAVAILABLE");
  const target=cfg.comparator_url;
  const {data,error}=await db.from("insight_public_articles").select("article_key,title,url,publish_at,like_count,comment_count,last_seen_at").eq("member_id","owner").order("publish_at",{ascending:false}).limit(10);
  if(error)throw error;
  const own=(data||[]).filter(x=>typeof x.url==="string"&&articlePattern.test(x.url)&&x.url.startsWith("https://note.com/ss_yr/"));
  const lists=[];
  for(let i=0;i<keywords.length;i+=2)lists.push(...await Promise.all(keywords.slice(i,i+2).map(observe)));
  return out({ok:true,own,target,lists});
 }catch{return out({ok:false,error:"ALGORITHM_OBSERVATION_FAILED"},502);}
});
