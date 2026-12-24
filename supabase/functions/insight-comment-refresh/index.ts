import { authorizeCommentWorkflow } from "./github-oidc.ts";
import { recentArticles, comments, type Article } from "./public-note.ts";
import { checkedFetch, backgroundGate, rpcValue, quotaError } from "../_shared/egress-20260930.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const U=Deno.env.get("SUPABASE_URL")!,K=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,db=createClient(U,K,{auth:{persistSession:false},global:{fetch:checkedFetch}}),NOTE="https://note.com";
const HEADERS={"Content-Type":"application/json; charset=utf-8","Access-Control-Allow-Origin":"https://mumei-s.github.io","Access-Control-Allow-Headers":"content-type,x-cron-secret,x-insight-token","Access-Control-Allow-Methods":"POST,OPTIONS"};
const o=(v:any)=>v&&typeof v==="object"&&!Array.isArray(v)?v:{},a=(v:any)=>Array.isArray(v)?v:[],s=(v:any,d="")=>typeof v==="string"?v:d,n=(v:any,d=0)=>typeof v==="number"&&Number.isFinite(v)?v:d,sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms)),out=(x:unknown,status=200)=>new Response(JSON.stringify(x),{status,headers:HEADERS}),iso=(v:any)=>typeof v==="string"&&!Number.isNaN(Date.parse(v))?new Date(v).toISOString():null;
async function notificationMember(noteId:string,dataMember:string){
 // The owner has an application UUID but its canonical profile is "owner".
 // Use the same verified scope as comments instead of selecting an alias UUID
 // that has no profile FK target (and cannot share the unique note ID).
 const {data:profile,error}=await db.from("insight_notification_profiles").select("member_id,note_urlname").eq("member_id",dataMember).maybeSingle();if(error)throw error;
 if(profile&&String(profile.note_urlname||"").toLowerCase()===noteId)return String(profile.member_id);
 const {data:app,error:ae}=await db.from("insight_access_applications").select("id,note_id,display_name,verified_at").eq("id",dataMember).eq("note_id",noteId).eq("status","active").maybeSingle();if(ae)throw ae;
 if(!app?.verified_at)throw new Error("COMMENT_NOTIFICATION_PROFILE_MISSING");
 const {error:pe}=await db.from("insight_notification_profiles").upsert({member_id:String(app.id),note_urlname:noteId,note_nickname:String(app.display_name||noteId),role:"member",verified_at:app.verified_at,public_watch_enabled:false},{onConflict:"member_id",ignoreDuplicates:true});if(pe)throw pe;
 return String(app.id);
}
async function memberProfile(req:Request){
 const token=req.headers.get("X-Insight-Token")||"";if(!token)throw new Error("INSIGHT_LOGIN_REQUIRED");
 const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token)),hash=[...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,"0")).join("");
 const {data:session,error:se}=await db.from("insight_member_sessions").select("application_id,expires_at,revoked_at").eq("token_hash",hash).maybeSingle();if(se)throw se;
 if(!session||session.revoked_at||!Number.isFinite(Date.parse(session.expires_at))||Date.parse(session.expires_at)<=Date.now())throw new Error("INSIGHT_SESSION_INVALID");
 const {data:app,error:ae}=await db.from("insight_access_applications").select("id,note_id,status,verified_at").eq("id",session.application_id).maybeSingle();if(ae)throw ae;
 if(!app||app.status!=="active"||!app.verified_at)throw new Error("INSIGHT_MEMBER_INACTIVE");
 return{member_id:String(app.id),note_urlname:String(app.note_id||"").toLowerCase()};
}
async function pendingArticles(dataMember:string){const {data,error}=await db.rpc("insight_fast_comment_threads",{p_member:dataMember,p_offset:0,p_limit:8,p_query:"",p_status:"pending"});if(error)return[] as Article[];const keys=[...new Set((data||[]).map((r:any)=>String(r.article_key||"")).filter(Boolean))];if(!keys.length)return[];const {data:rows}=await db.from("insight_public_articles").select("article_key,title,url,publish_at,comment_count").eq("member_id",dataMember).in("article_key",keys);return(rows||[]).map((r:any)=>({key:String(r.article_key),title:String(r.title||"記事"),url:String(r.url||""),publishAt:r.publish_at?String(r.publish_at):null,commentCount:Number(r.comment_count||0)}))}
async function missingArticles(dataMember:string,rotationTick:number){
 const {data,error}=await db.rpc("insight_missing_comment_articles",{p_member:dataMember,p_limit:100});if(error)return[] as Article[];
 const pool=(data||[]).map((r:any)=>({key:String(r.article_key),title:String(r.title||"記事"),url:String(r.url||""),publishAt:r.publish_at?String(r.publish_at):null,commentCount:Number(r.comment_count||0)}));
 // Inaccessible old articles must not permanently occupy all six repair slots.
 const start=pool.length>6?rotationTick%pool.length:0;
 return [...pool.slice(start),...pool.slice(0,start)].slice(0,6) as Article[];
}
async function unarchivedNotificationArticles(dataMember:string){
 const rows=await rpcValue(db,"insight_comment_notification_backfill_candidates",{p_member:dataMember,p_limit:3});
 return a(rows).map((r:any):Article|null=>{
  const key=s(r.article_key);
  return /^n[0-9a-f]+$/i.test(key)?{key,title:s(r.title,"記事"),url:s(r.url),publishAt:s(r.publish_at)||null,commentCount:n(r.comment_count)}:null;
 }).filter(Boolean) as Article[];
}
type ArticleFailure={articleKey:string;title:string;url:string;stage:"note"|"save";code:string;retryable:boolean};
function articleSelection(body:any){
 const key=body.articleKey,keys=body.articleKeys,hasKey=key!==undefined&&key!==null,hasKeys=keys!==undefined;
 if(hasKey&&hasKeys)throw new Error("COMMENT_ARTICLE_SELECTION_INVALID");
 const selected=hasKeys?keys:hasKey?[key]:[];
 if(!Array.isArray(selected)||(hasKeys&&!selected.length)||selected.length>6||selected.some((value:any)=>typeof value!=="string"||value.length>64||!/^n[0-9a-f]+$/i.test(value)))throw new Error("COMMENT_ARTICLE_SELECTION_INVALID");
 return [...new Set<string>(selected)];
}
async function selectArticles(noteId:string,dataMember:string,hardDeadline:number,selectedKeys:string[]=[],manual=false,delta=false){
 const map=new Map<string,Article>(),notifyKeys=new Set<string>(),articleFailures:ArticleFailure[]=[],errors:string[]=[];let missing:Article[]=[];
 if(selectedKeys.length){
  // Resolve only authenticated scope rows. Retry keys never authorize another
  // member's articles or expand into the automatic recent/pending repair list.
  const {data,error}=await db.from("insight_public_articles").select("article_key,title,url,publish_at,comment_count").eq("member_id",dataMember).in("article_key",selectedKeys);if(error)throw error;
  const owned=new Map((data||[]).map((row:any)=>[String(row.article_key),row]));
  for(const key of selectedKeys){const row:any=owned.get(key);if(row)map.set(key,{key,title:String(row.title||"記事"),url:String(row.url||`${NOTE}/${noteId}/n/${key}`),publishAt:row.publish_at||null,commentCount:Number(row.comment_count||0)});else{articleFailures.push({articleKey:key,title:"記事",url:`${NOTE}/${noteId}/n/${key}`,stage:"note",code:"COMMENT_ARTICLE_NOT_FOUND",retryable:false});errors.push("COMMENT_ARTICLE_NOT_FOUND")}}
 }else if(delta){
  const [recent,unarchived]=await Promise.all([recentArticles(noteId,hardDeadline),unarchivedNotificationArticles(dataMember)]);
  const latest=recent.slice(0,20),keys=latest.map(x=>x.key);
  const {data,error}=await db.from("insight_public_articles").select("article_key,comment_count").eq("member_id",dataMember).in("article_key",keys.length?keys:["n0"]);if(error)throw error;
  const known=new Map((data||[]).map((row:any)=>[String(row.article_key),Number(row.comment_count||0)]));
  for(const art of unarchived){map.set(art.key,art);notifyKeys.add(art.key)}
  const fresh=latest.filter(art=>!known.has(art.key));
  if(fresh.length){const{error}=await db.from("insight_public_articles").upsert(fresh.map(art=>({member_id:dataMember,article_key:art.key,title:art.title,url:art.url,publish_at:art.publishAt,like_count:0,comment_count:0,last_seen_at:new Date().toISOString()})),{onConflict:"member_id,article_key",ignoreDuplicates:true});if(error)throw error;}
  for(const art of latest){if(art.commentCount!==(known.get(art.key)||0)){map.set(art.key,art);notifyKeys.add(art.key)}}
 }else{
  const [recent,pending,repair,unarchived]=await Promise.all([recentArticles(noteId,hardDeadline),pendingArticles(dataMember),missingArticles(dataMember,Math.floor(Date.now()/(manual?60000:900000))),unarchivedNotificationArticles(dataMember)]);missing=repair;
  // First comments must be discovered even when the cached catalog still says 0.
  // Missing comment anchors on older own articles must be collected before recent scans.
  for(const art of unarchived)map.set(art.key,art);
  for(const art of recent.slice(0,5)){map.set(art.key,art);notifyKeys.add(art.key)}
  for(const art of pending){map.set(art.key,art);notifyKeys.add(art.key)}
  for(const art of missing)map.set(art.key,art);
 }
 return{map,notifyKeys,articleFailures,errors,missing};
}
async function saveCollected(art:Article,collected:any[],noteId:string,dataMember:string,notifyMember:string,sendNotifications:boolean){
 let inserted=0,changed=0,unchanged=0,latest:string|null=null;
   const rows=collected.map((x:any)=>({member_id:dataMember,article_key:art.key,comment_key:x.key,parent_key:x.parent,actor_key:x.urlname||x.key,actor_name:x.name,actor_url:x.url,actor_image_url:x.image,body:x.body,occurred_at:iso(x.at),is_root:!x.parent,is_creator:String(x.urlname||"").toLowerCase()===noteId,is_creator_liked:x.liked,like_count:x.likeCount}));

   for(let i=0;i<rows.length;i+=400){
    const batch=rows.slice(i,i+400),events=sendNotifications?batch.filter((x:any)=>!x.is_creator).map((x:any)=>({member_id:notifyMember,fingerprint:"comment-refresh|"+art.key+"|"+x.comment_key,notification_type:x.parent_key?"reply":"comment",raw_text:x.actor_name+"さんが「"+art.title+"」に"+(x.parent_key?"返信":"コメント")+"しました",actor_name:x.actor_name,actor_url:x.actor_url,actor_image_url:x.actor_image_url,target_title:art.title,target_url:art.url,source_url:art.url,occurred_at:x.occurred_at,meta:{source:"comment-refresh",derived:true,articleKey:art.key,commentKey:x.comment_key,parentKey:x.parent_key}})):[];
    const result=await rpcValue(db,"insight_comment_refresh_batch",{p_member:dataMember,p_article:art.key,p_rows:batch,p_notifications:events});
    inserted+=Number(result.newNotifications||0);changed+=Number(result.changed||0);unchanged+=Number(result.unchanged||0);
    for(const row of batch)if(row.occurred_at&&(!latest||row.occurred_at>latest))latest=row.occurred_at;
   }
 return {inserted,changed,unchanged,latest};
}
async function refreshProfile(profile:any,hardDeadline:number,selectedKeys:string[]=[],manual=false,delta=false){
 const started=Date.now(),noteId=String(profile.note_urlname||"").toLowerCase();if(!noteId)return{ok:false,error:"NOTE_ID_REQUIRED"};
 const dataMember=noteId==="ss_yr"?"owner":String(profile.member_id);
 if(!await rpcValue(db,"insight_comment_refresh_claim",{p_member:dataMember}))return{ok:true,skipped:true,reason:"recent",retryAfterSeconds:60};
 const notifyMember=await notificationMember(noteId,dataMember);
 const {map,notifyKeys,articleFailures,errors,missing}=await selectArticles(noteId,dataMember,hardDeadline,selectedKeys,manual,delta);
 let inserted=0,scanned=0,changed=0,unchanged=0,latest:string|null=null,truncated=false,retryAfterMs=0;const pendingArticleKeys:string[]=[],articles=[...map.values()],checkedArticles:Article[]=[];
 for(const [index,art] of articles.entries()){
  if(Date.now()>hardDeadline-3000){truncated=true;pendingArticleKeys.push(...articles.slice(index).map(article=>article.key));break}
  let stage:"note"|"save"="note";
  try{
   const collected=await comments(art.key,hardDeadline);
   stage="save";
   const result=await saveCollected(art,collected,noteId,dataMember,notifyMember,notifyKeys.has(art.key));
   inserted+=result.inserted;changed+=result.changed;unchanged+=result.unchanged;
   if(result.latest&&(!latest||result.latest>latest))latest=result.latest;
   // Store confirmed article checkpoints in one RPC rather than one PATCH per article.
   checkedArticles.push(art);
   scanned++;
  }catch(error){
   if(quotaError(error))throw error;
   const detail=o(error),message=typeof detail.message==="string"?detail.message:"COMMENT_SAVE_FAILED",code=stage==="note"&&typeof detail.code==="string"?detail.code:stage==="note"?"NOTE_COMMENT_REFRESH_FAILED":"COMMENT_SAVE_FAILED";
   articleFailures.push({articleKey:art.key,title:art.title,url:art.url,stage,code,retryable:stage==="save"||detail.retryable!==false});errors.push(message);retryAfterMs=Math.max(retryAfterMs,Number(detail.retryAfterMs)||0);console.error("comment-refresh-article",code);
   if(Date.now()>=hardDeadline||code==="COMMENT_REFRESH_DEADLINE"){truncated=true;pendingArticleKeys.push(...articles.slice(index+1).map(article=>article.key));break}
  }
  await sleep(40);
 }
 for(let start=0;start<checkedArticles.length;start+=300){
  const batch=checkedArticles.slice(start,start+300);
  try{
   const updated=await rpcValue(db,"insight_comment_mark_articles_checked",{
    p_member:dataMember,
    p_articles:batch.map(a=>({article_key:a.key,comment_count:a.commentCount}))
   });
   if(Number(updated)!==batch.length)throw new Error("COMMENT_CHECKPOINT_MISMATCH");
  }catch(error){
   // The comment batch itself was already saved; only the article checkpoint
   // needs retry. Do not claim the scan was fully confirmed.
   for(const art of batch)articleFailures.push({articleKey:art.key,title:art.title,url:art.url,stage:"save",code:"COMMENT_CHECKPOINT_SAVE_FAILED",retryable:true});
   errors.push("COMMENT_CHECKPOINT_SAVE_FAILED");
   scanned-=batch.length;
  }
 }
 const failed=articleFailures.length,partial=failed>0||truncated;
 return{ok:failed===0,noteId,dataMember,articles:scanned,failedArticles:failed,errors:[...new Set(errors)],articleFailures,pendingArticleKeys,missingCandidates:missing.length,newNotifications:inserted,changedComments:changed,unchangedComments:unchanged,latestCommentAt:latest,truncated,partial,...(partial?{retryAfterSeconds:Math.max(0,Math.ceil((60000-(Date.now()-started))/1000),Math.ceil(retryAfterMs/1000))}:{}),elapsedMs:Date.now()-started};
}
// Only the owner's public-comment route is migrated. The old cron is a
// fallback until the new runner has a recent successful history write.
async function autoStatus(){
 const {data,error}=await db.from("insight_comment_auto_status").select("last_attempt_at,last_success_at,last_manual_success_at,last_state").eq("scope","owner").maybeSingle();
 if(error?.code==="42P01"||error?.code==="PGRST205")return null;
 if(error)throw error;
 return data;
}
const autoRecent=(state:any)=>Boolean(state?.last_state==="ok"&&state.last_success_at&&Date.now()-Date.parse(state.last_success_at)<25*60000);
async function autoSave(body:any){
 const targets=body.targets,packets=body.packets;
 if(!Array.isArray(targets)||!targets.length||targets.length>40||!Array.isArray(packets)||packets.length>targets.length
  ||new Set(targets).size!==targets.length||targets.some((k:any)=>typeof k!=="string"||!/^n[0-9a-f]{1,63}$/i.test(k)))throw new Error("COMMENT_AUTO_PAYLOAD_INVALID");
 const {data,error}=await db.from("insight_public_articles").select("article_key,title,url,publish_at,comment_count").eq("member_id","owner").in("article_key",targets);
 if(error)throw error;
 const rows=new Map<string,any>((data||[]).map((r:any)=>[r.article_key,r]));
 const seen=new Set<string>();
 for(const packet of packets){
  if(!packet||!targets.includes(packet.key)||seen.has(packet.key)||!Array.isArray(packet.comments)||packet.comments.length>4000
   ||typeof packet.notify!=="boolean"||packet.comments.some((x:any)=>!x||typeof x.key!=="string"||!x.key||x.key.length>128
    ||typeof x.body!=="string"||x.body.length>1000||typeof x.name!=="string"||x.name.length>255))
   throw new Error("COMMENT_AUTO_PAYLOAD_INVALID");
  seen.add(packet.key);
 }
 const ready=await rpcValue(db,"insight_comment_refresh_claim",{p_member:"owner"});
 if(!ready)return {ok:true,skipped:true};
 let successful=0;
 for(const packet of packets){
  const row=rows.get(packet.key);
  if(!row)continue;
  const art:Article={key:row.article_key,title:row.title||"記事",url:row.url||`${NOTE}/ss_yr/n/${row.article_key}`,publishAt:row.publish_at||null,commentCount:Number(row.comment_count||0)};
  try{
   if(!packet.comments.length&&art.commentCount>0)continue; // suspicious zero is never marked fully collected
   await saveCollected(art,packet.comments,"ss_yr","owner","owner",packet.notify);
   if(Number(await rpcValue(db,"insight_comment_mark_articles_checked",{p_member:"owner",p_articles:[{article_key:art.key,comment_count:art.commentCount}]}))!==1)continue;
   successful++;
  }catch(e){if(quotaError(e))throw e;console.error("comment-auto: save/checkpoint failed");}
 }
 const partial=successful!==targets.length,now=new Date().toISOString();
 const {error:stateError}=await db.from("insight_comment_auto_status").upsert({scope:"owner",last_attempt_at:now,last_state:partial?"partial":"ok",...(!partial?{last_success_at:now}:{})},{onConflict:"scope"});
 if(stateError)throw stateError;
 return{ok:true,articles:successful,partial};
}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:HEADERS});
 try{
  if(req.method!=="POST")return out({ok:false,error:"METHOD_NOT_ALLOWED"},405);
  const body=await req.json().catch(()=>({}));
  if(body.action==="status"){
   const profile=await memberProfile(req);
   if(profile.note_urlname!=="ss_yr")return out({ok:true,configured:false});
   const state=await autoStatus();
   return out({ok:true,configured:Boolean(state?.last_success_at),lastFetchedAt:[state?.last_success_at,state?.last_manual_success_at].filter(Boolean).sort().at(-1)||null,lastAttemptAt:state?.last_attempt_at||null,partial:state?.last_state==="partial",delayed:Boolean(state?.last_success_at)&&Date.now()-Date.parse(state?.last_success_at||"")>15*60000});
  }
  if(body.action==="auto-plan"||body.action==="auto-save"){
   await authorizeCommentWorkflow(req.headers.get("X-Insight-Workflow")||"");
   if(await rpcValue(db,"insight_background_maintenance"))return out({ok:true,paused:true});
   const {data:owner,error}=await db.from("insight_notification_profiles").select("member_id").eq("member_id","owner").eq("note_urlname","ss_yr").eq("public_watch_enabled",true).not("verified_at","is",null).maybeSingle();
   if(error)throw error;
   if(!owner)return out({ok:true,paused:true});
   if(body.action==="auto-save")return out(await autoSave(body));
   const {map,notifyKeys}=await selectArticles("ss_yr","owner",Date.now()+12000);
   // The worker receives only article identifiers; titles and profile data stay in INSIGHT.
   const keys=[...map.keys()].filter(k=>/^n[0-9a-f]{1,63}$/i.test(k));
   const {data,error:catalogError}=await db.from("insight_public_articles").select("article_key").eq("member_id","owner").in("article_key",keys.length?keys:["n0"]);
   if(catalogError)throw catalogError;
   const known=new Set((data||[]).map((row:any)=>row.article_key));
   return out({ok:true,targets:keys.filter(k=>known.has(k)).map(key=>({key,notify:notifyKeys.has(key)}))});
  }
  if(body.action==="refresh"){
   const profile=await memberProfile(req);
   if(await rpcValue(db,"insight_background_maintenance"))return out({ok:true,paused:true,reason:"maintenance"});
   const selected=articleSelection(body);
   const result=await refreshProfile(profile,Date.now()+25000,selected,true,body.delta===true);
   if(profile.note_urlname==="ss_yr"&&result.ok&&!result.skipped&&"partial" in result&&!result.partial&&"articles" in result&&(result.articles||0)>0){
    const fetchedAt=new Date().toISOString();
    try{
     const {error}=await db.from("insight_comment_auto_status").upsert({scope:"owner",last_manual_success_at:fetchedAt},{onConflict:"scope"});
     if(error)console.error("comment manual status not recorded");
    }catch{console.error("comment manual status not recorded")}
    return out({...result,fetchedAt});
   }
   return out(result);
  }
  if(await backgroundGate(db,req))return out({ok:true,paused:true,reason:"maintenance"});
  let profileQuery=db.from("insight_notification_profiles").select("member_id,note_urlname").eq("public_watch_enabled",true).not("verified_at","is",null);
  // A cron-authenticated repair may target one scope without crawling others.
  const requested=typeof body.memberId==="string"&&/^(?:owner|[0-9a-f-]{36})$/i.test(body.memberId)?body.memberId:"";if(requested)profileQuery=profileQuery.eq("member_id",requested);
  const {data:raw,error}=await profileQuery.limit(100);if(error)throw error;
  const profiles=raw||[],globalDeadline=Date.now()+85000,slot=Math.floor(Date.now()/900000),start=profiles.length?slot%profiles.length:0,ordered=profiles.length?[...profiles.slice(start),...profiles.slice(0,start)]:[],results=[] as any[];
  for(const p of ordered){
   if(Date.now()>globalDeadline-5000)break;
   try{if(p.note_urlname==="ss_yr"&&autoRecent(await autoStatus().catch(()=>null)))continue;results.push(await refreshProfile(p,Math.min(globalDeadline,Date.now()+30000)))}catch(error){if(quotaError(error))throw error;const message=error instanceof Error?error.message:"COMMENT_REFRESH_FAILED";console.error("comment-refresh-profile",message);results.push({ok:false,error:message})}
   await sleep(80);
  }
  return out({ok:results.every(r=>r.ok!==false),profiles:results.length,totalProfiles:profiles.length,rotatedStart:start,results});
 }catch(e){const msg=e instanceof Error?e.message:String(e);return out({ok:false,error:msg},quotaError(e)?402:/COMMENT_ARTICLE_SELECTION_INVALID|COMMENT_AUTO_PAYLOAD_INVALID/.test(msg)?400:/COMMENT_WORKFLOW_UNAUTHORIZED|CRON_SECRET|LOGIN_REQUIRED|SESSION_INVALID|MEMBER_INACTIVE/.test(msg)?401:500)}
});
