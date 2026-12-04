import { createClient } from "npm:@supabase/supabase-js@2.112.4";
import { MAX_COUNT, parseTagApi, parseTagPage, validTag } from "./feed.ts";

const origin = "https://mumei-s.github.io";
const headers = {"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"content-type,x-insight-token","Access-Control-Allow-Methods":"POST,OPTIONS","Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","Vary":"Origin"};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {status, headers});
const db = createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
async function member(req: Request): Promise<boolean> {
  const raw = req.headers.get("x-insight-token") || "";
  if (!raw || raw.length > 1024) return false;
  const key = [...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(raw)))].map(v=>v.toString(16).padStart(2,"0")).join("");
  const {data:session,error:sessionError} = await db.from("insight_member_sessions").select("application_id,expires_at,revoked_at").eq("token_hash",key).maybeSingle();
  if (sessionError) throw sessionError;
  if (!session || session.revoked_at || !(Date.parse(session.expires_at) > Date.now())) return false;
  const {data:application,error:memberError} = await db.from("insight_access_applications").select("status").eq("id",session.application_id).maybeSingle();
  if (memberError) throw memberError;
  return application?.status === "active";
}
Deno.serve(async req=>{
  if (req.method === "OPTIONS") return new Response(null,{status:204,headers});
  if (req.method !== "POST") return json({ok:false,error:"METHOD_NOT_ALLOWED"},405);
  try {
    if (!await member(req)) return json({ok:false,error:"INSIGHT_LOGIN_REQUIRED"},401);
    const input = await req.json().catch(()=>null);
    const tag = validTag(input?.tag), count = input?.count;
    if (!tag || !Number.isInteger(count) || count < 1 || count > MAX_COUNT) return json({ok:false,error:"INVALID_TAG_OR_COUNT"},400);
    const url = new URL("/tag/"+encodeURIComponent(tag),"https://note.com");
    url.searchParams.set("mode","new");
    const signal=AbortSignal.timeout(10500);
    const response = await fetch(url, {headers:{Accept:"text/html","Accept-Language":"ja"},signal,redirect:"manual"});
    let rows: ReturnType<typeof parseTagPage> = [];
    if (response.ok) {
      try { rows = parseTagPage(await response.text(),count); } catch { /* older tag layout: use the public tag feed */ }
    } else {
      await response.body?.cancel();
    }
    if (rows.length < count) {
      const api = new URL("/api/v3/hashtags/"+encodeURIComponent(tag)+"/notes","https://note.com");
      api.searchParams.set("order","new");
      try {
        for (let page=1; page<=3 && rows.length<count; page++) {
          api.searchParams.set("page",String(page));
          const data = await fetch(api,{headers:{Accept:"application/json"},signal,redirect:"error"});
          if (data.status===404 && response.status===404) return json({ok:true,tag,rows:[],checkedAt:new Date().toISOString()});
          if (!data.ok) throw new Error("NOTE_FEED_UNAVAILABLE");
          const payload=await data.json(), fallback=parseTagApi(payload,MAX_COUNT);
          const present = new Set(rows.map(row=>row.key));
          const oldest = rows.length ? Date.parse(rows[rows.length-1].publishedAt) : NaN;
          rows = [...rows,...fallback.filter(row=>!present.has(row.key) && (!Number.isFinite(oldest) || Date.parse(row.publishedAt)<=oldest))].slice(0,count);
          if (payload.data?.is_last_page===true || !payload.data?.next_page) break;
        }
      } catch (error) {
        if (!rows.length) throw error;
      }
    }
    return json({ok:true,tag,rows,checkedAt:new Date().toISOString()});
  } catch {
    return json({ok:false,error:"TAG_FEED_UNAVAILABLE"},502);
  }
});
