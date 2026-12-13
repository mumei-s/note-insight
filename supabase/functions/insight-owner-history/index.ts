import {createClient} from "npm:@supabase/supabase-js@2.112.4";
import {historyPage} from "./history.ts";
const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
const headers={"Access-Control-Allow-Origin":"https://mumei-s.github.io","Access-Control-Allow-Headers":"content-type,x-insight-token","Access-Control-Allow-Methods":"POST,OPTIONS","Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","Vary":"Origin"};
const reply=(v:unknown,status=200)=>new Response(JSON.stringify(v),{status,headers});
async function owner(req:Request){
 const raw=req.headers.get("x-insight-token")||"";
 if(!raw||raw.length>1024)return null;
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(raw));
 const hash=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
 const {data:s,error}=await db.from("insight_member_sessions").select("application_id,expires_at,revoked_at").eq("token_hash",hash).maybeSingle();
 if(error)throw error;
 if(!s||s.revoked_at||!(Date.parse(s.expires_at)>Date.now()))return null;
 const {data:a,error:e}=await db.from("insight_access_applications").select("id,note_id,status").eq("id",s.application_id).maybeSingle();
 if(e)throw e;
 return a?.status==="active"&&a.note_id?.toLowerCase()==="ss_yr"?a.id:null;
}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return reply({ok:false},405);
 try{
  const application=await owner(req);
  if(!application)return reply({ok:false},403);
  const body=await req.json().catch(()=>null);
  return reply(await historyPage(db,application,body));
 }catch(e){return reply({ok:false},e instanceof Error&&e.message==="RANGE"?400:503);}
});
