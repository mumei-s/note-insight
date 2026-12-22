import { createClient } from "npm:@supabase/supabase-js@2.112.4";
import { pageStatus } from "./status.ts";
import { ARTICLE_KEY, CREATOR, PAGE_SIZE, catalog, publicText } from "./article.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {auth:{persistSession:false}});
const origin = "https://mumei-s.github.io";
const headers = {"Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "POST,OPTIONS",
  "Access-Control-Allow-Headers": "content-type,x-insight-token", "Cache-Control":"no-store",
  "Vary":"Origin","Content-Type":"application/json; charset=utf-8"};
const out = (value:unknown, status=200) => new Response(JSON.stringify(value),{status,headers});
async function owner(req:Request) {
  const token = req.headers.get("x-insight-token") || "";
  if (!token || token.length > 512) return false;
  const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)))].map(b=>b.toString(16).padStart(2,"0")).join("");
  const {data:s,error:e} = await db.from("insight_member_sessions").select("application_id,expires_at,revoked_at").eq("token_hash",hash).maybeSingle();
  if (e) throw e;
  if (!s || s.revoked_at || !(Date.parse(s.expires_at)>Date.now())) return false;
  const {data:a,error:f} = await db.from("insight_access_applications").select("id").eq("id",s.application_id).eq("note_id","ss_yr").eq("status","active").is("revoked_at",null).not("verified_at","is",null).maybeSingle();
  if (f) throw f;
  return Boolean(a);
}
async function noteJson(path:string, timeout=6500, maxBytes=1024*1024) {
  const response = await fetch("https://note.com"+path,{credentials:"omit",redirect:"error",
    signal:AbortSignal.timeout(timeout),headers:{Accept:"application/json","Accept-Language":"ja"}});
  if (!response.ok || !response.body) throw Error("NOTE_UNAVAILABLE");
  const reader=response.body.getReader(), decoder=new TextDecoder();
  let size=0, content="";
  try {
    for (;;) {
      const {value,done}=await reader.read();
      if (done) break;
      size+=value.byteLength;
      if(size>maxBytes){await reader.cancel();throw Error("NOTE_RESPONSE_TOO_LARGE");}
      content+=decoder.decode(value,{stream:true});
    }
  } finally { reader.releaseLock(); }
  return JSON.parse(content+decoder.decode())?.data;
}
Deno.serve(async (req:Request) => {
  if(req.method==="OPTIONS") return new Response(null,{status:204,headers});
  if(req.method!=="POST") return out({ok:false,error:"METHOD_NOT_ALLOWED"},405);
  try {
    if(!await owner(req)) return out({ok:false,error:"OWNER_REQUIRED"},401);
    const b=await req.json().catch(()=>null);
    if(typeof b?.creator!=="string" || !CREATOR.test(b.creator)) return out({ok:false,error:"INVALID_CREATOR"},400);
    if(b.action==="list" && Number.isSafeInteger(b.page) && b.page>=1 && b.page<=500) {
      const d=await noteJson("/api/v2/creators/"+b.creator+"/contents?kind=note&page="+b.page+"&per="+PAGE_SIZE);
      const page=catalog(d,b.creator,b.page);
      // Keep the original list API compatible. One indexed projection replaces
      // the client's extra round trip. Edge can query its own signed-in session.
      if (b.likeCheck!=="device" && b.likeCheck!=="cloud") return out({ok:true,...page});
      // A cold database route can exceed 400 ms. Losing a completed lookup
      // forces an additional request after first paint. Keep the same one
      // indexed query and allow for that route before invoking the fallback.
      const ownerStatus=await pageStatus(page.articles,async keys=>{
        const {data,error}=await db.from("insight_owner_action_snapshots")
          .select("key,value,observed_at").in("key",keys).abortSignal(AbortSignal.timeout(1400));
        if (error || !data) throw Error("STATUS_UNAVAILABLE");
        return data;
      },b.likeCheck==="cloud" ? key=>noteJson("/api/v3/notes/"+key+"/likes?page=1&per=50",550,256*1024) : undefined);
      return out({ok:true,...page,ownerStatus});
    }
    if(b.action==="read" && typeof b.key==="string" && ARTICLE_KEY.test(b.key)) {
      const d=await noteJson("/api/v3/notes/"+b.key);
      return out({ok:true,key:b.key,creator:b.creator,...publicText(d,b.creator,b.key)});
    }
    return out({ok:false,error:"INVALID_REQUEST"},400);
  } catch { return out({ok:false,error:"NOTE_UNAVAILABLE"},502); }
});
