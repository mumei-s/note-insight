import { createClient } from "npm:@supabase/supabase-js@2.112.4";

const U=Deno.env.get("SUPABASE_URL")!;
const K=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db=createClient(U,K,{auth:{persistSession:false}});
const ORIGIN="https://mumei-s.github.io";
const H={"Access-Control-Allow-Origin":ORIGIN,"Access-Control-Allow-Headers":"content-type,x-insight-token","Access-Control-Allow-Methods":"POST,OPTIONS","Content-Type":"application/json; charset=utf-8","Vary":"Origin"};
const out=(x:unknown,s=200)=>new Response(JSON.stringify(x),{status:s,headers:H});
const txt=(v:any,d="")=>typeof v==="string"?v:d;
const num=(v:any,d=0)=>Number.isFinite(Number(v))?Number(v):d;
async function sha(v:string){const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v));return[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("")}
async function auth(req:Request){const raw=req.headers.get("X-Insight-Token")||"";if(!raw)throw new Error("INSIGHT_LOGIN_REQUIRED");const{data:s,error:sessionError}=await db.from("insight_member_sessions").select("id,application_id,expires_at,revoked_at").eq("token_hash",await sha(raw)).maybeSingle();if(sessionError)throw new Error("AUTH_CHECK_UNAVAILABLE");if(!s||s.revoked_at||Date.parse(s.expires_at)<=Date.now())throw new Error("INSIGHT_SESSION_INVALID");const{data:a,error:accountError}=await db.from("insight_access_applications").select("id,note_id,status").eq("id",s.application_id).maybeSingle();if(accountError)throw new Error("AUTH_CHECK_UNAVAILABLE");if(!a||a.status!=="active")throw new Error("INSIGHT_MEMBER_INACTIVE");const noteId=String(a.note_id||"").toLowerCase();return{id:String(a.id),noteId,scope:noteId==="ss_yr"?"owner":String(a.id)}}
// Optional, backwards-compatible row delta for an already authenticated page.
const insightFingerprint = async (row: unknown) => {
 const bytes = new TextEncoder().encode(JSON.stringify(row));
 const digest = await crypto.subtle.digest("SHA-256", bytes);
 return Array.from(new Uint8Array(digest).slice(0, 12), b => b.toString(16).padStart(2, "0")).join("");
};
function insightKnown(value: unknown): string[] {
 return Array.isArray(value) && value.length <= 500 && value.every(k => typeof k === "string" && /^[0-9a-f]{24}$/.test(k)) ? value : [];
}
async function insightPageDelta<T extends {rows: unknown[]}>(payload: T, keys: unknown) {
 const known = insightKnown(keys);
 if (!known.length || payload.rows.length > 500) return payload;
 const oldPositions = new Map(known.map((key, index) => [key, index]));
 const digests = await Promise.all(payload.rows.map(insightFingerprint));
 if (digests.length === known.length && digests.every((key, i) => key === known[i])) return {...payload, rows: [], rowOrder: null};
 const rows: unknown[] = [];
 const rowOrder = digests.map((key, index) => oldPositions.get(key) ?? -rows.push(payload.rows[index]));
 return {...payload, rows, rowOrder};
}

// Escape SQL pattern characters, then the PostgREST quoted OR value separately.
// Keep member and date predicates outside the OR expression.
async function searchFilter(scope:string,query:string,articleKey:string){
 const pattern=query.replace(/[\\%_]/g,"\\$&");
 let titleQuery=db.from("insight_public_articles").select("article_key",{count:"exact"})
  .eq("member_id",scope).ilike("title","%"+pattern+"%");
 if(articleKey)titleQuery=titleQuery.eq("article_key",articleKey);
 const {data,error,count}=await titleQuery.limit(500);
 if(error||!Array.isArray(data)||count==null)throw Error("COMMENT_TITLE_LOOKUP_FAILED");
 if(data.length!==count)throw Error("COMMENT_QUERY_TOO_BROAD");
 const keys=data.map((row:any)=>String(row.article_key||""));
 if(keys.some((key:string)=>!/^[A-Za-z0-9_-]{1,128}$/.test(key)))throw Error("COMMENT_TITLE_LOOKUP_FAILED");
 const quoted=pattern.replace(/["\\]/g,"\\$&");
 const predicates=["actor_name","actor_url","body"].map(field=>field+'.ilike."%'+quoted+'%"');
 if(keys.length)predicates.push("article_key.in.("+keys.join(",")+")");
 const filter=predicates.join(",");
 // Do not silently truncate an IN list or exceed the database gateway URL budget.
 if(encodeURIComponent(filter).length>7000)throw Error("COMMENT_QUERY_TOO_BROAD");
 return filter;
}

Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:H});
 try{
  if(req.method!=="POST")return out({ok:false,error:"METHOD_NOT_ALLOWED"},405);
  const m=await auth(req),b=await req.json().catch(()=>({}));
  const page=Math.max(1,Math.floor(num(b.page,1))),pageSize=Math.min(500,Math.max(50,Math.floor(num(b.pageSize,500))));
  const offset=(page-1)*pageSize,articleKey=txt(b.articleKey),from=b.dateFrom||null,to=b.dateTo||null;
  const appliedQuery=txt(b.query).trim();
  if(!Number.isSafeInteger(offset)||offset>2147483000||appliedQuery.length>80||/[\p{Cc}*]/u.test(appliedQuery)||
    (b.query!=null&&typeof b.query!=="string"))return out({ok:false,error:"COMMENT_QUERY_INVALID"},400);
  const filter=appliedQuery?await searchFilter(m.scope,appliedQuery,articleKey):"";
  let q=db.from("insight_public_comments").select("article_key,comment_key,parent_key,actor_key,actor_name,actor_url,actor_image_url,body,occurred_at,is_root,is_creator,is_creator_liked,like_count",{count:"exact"}).eq("member_id",m.scope);
  if(articleKey)q=q.eq("article_key",articleKey);
  if(from)q=q.gte("occurred_at",from);
  if(to)q=q.lt("occurred_at",to);
  if(filter)q=q.or(filter);
  const {data,error,count}=await q.order("occurred_at",{ascending:false}).order("comment_key",{ascending:true})
   .order("article_key",{ascending:true}).range(offset,offset+pageSize-1);
  if(error||!Array.isArray(data)||count==null)throw Error("COMMENT_READ_FAILED");
  const keys=[...new Set(data.map((r:any)=>String(r.article_key||"")).filter(Boolean))];
  const amap=new Map<string,any>();
  for(let start=0;start<keys.length;start+=250){
   const {data:arts,error:ae}=await db.from("insight_public_articles").select("article_key,title,url")
    .eq("member_id",m.scope).in("article_key",keys.slice(start,start+250));
   if(ae)throw Error("COMMENT_ARTICLE_LOOKUP_FAILED");
   for(const article of arts||[])amap.set(String(article.article_key),article);
  }
  const rows=data.map((r:any)=>{const a=amap.get(String(r.article_key))||{};return{...r,article_title:a.title||"記事",article_url:a.url||null}});
  return out(await insightPageDelta({ok:true,page,pageSize,total:count,rows,noteId:m.noteId,appliedQuery},b.knownRows));
 }catch(e){
  const msg=e instanceof Error?e.message:String(e);
  if(msg==="COMMENT_QUERY_TOO_BROAD")return out({ok:false,error:msg},400);
  return out({ok:false,error:msg},/LOGIN|SESSION|INACTIVE/.test(msg)?401:500);
 }
});
