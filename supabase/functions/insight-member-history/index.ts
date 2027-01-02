import { createClient } from "npm:@supabase/supabase-js@2.112.3";

const U=Deno.env.get("SUPABASE_URL")!;
const K=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db=createClient(U,K,{auth:{persistSession:false}});
const ORIGIN="https://mumei-s.github.io";
function H(req:Request){return{"Access-Control-Allow-Origin":ORIGIN,"Access-Control-Allow-Headers":"content-type,x-insight-token","Access-Control-Allow-Methods":"POST,OPTIONS","Content-Type":"application/json; charset=utf-8","Vary":"Origin, Accept-Encoding","Access-Control-Max-Age":"600","Cache-Control":"private, no-store"}}
function out(req:Request,x:unknown,s=200){
 const json=JSON.stringify(x),headers=H(req);
 // The browser negotiates compression. Keep small pages and errors as ordinary JSON.
 if(s===200 && json.length>=1024 && typeof CompressionStream==="function" &&
    req.headers?.get?.("accept-encoding")?.split(",").some(v=>/^gzip(?:\s*;\s*q=(?:1(?:\.0+)?|0\.\d*[1-9]\d*))?$/i.test(v.trim()))){
  try{
   const body=new Blob([json]).stream().pipeThrough(new CompressionStream("gzip"));
   return new Response(body,{status:s,headers:{...headers,"Content-Encoding":"gzip"}});
  }catch{/* older runtimes */}
 }
 return new Response(json,{status:s,headers});
}
async function sha(v:string){const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v));return[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("")}
class InsightAuthError extends Error {}
async function auth(req:Request){const raw=req.headers.get("X-Insight-Token")||"";if(!raw)throw new InsightAuthError("INSIGHT_LOGIN_REQUIRED");const {data:s,error:sessionError}=await db.from("insight_member_sessions").select("id,application_id,expires_at,revoked_at").eq("token_hash",await sha(raw)).maybeSingle();if(sessionError)throw sessionError;if(!s||s.revoked_at||Date.parse(s.expires_at)<=Date.now())throw new InsightAuthError("INSIGHT_SESSION_INVALID");const {data:a,error:applicationError}=await db.from("insight_access_applications").select("id,note_id,display_name,image_url,status").eq("id",s.application_id).maybeSingle();if(applicationError)throw applicationError;if(!a||a.status!=="active")throw new InsightAuthError("INSIGHT_MEMBER_INACTIVE");await db.from("insight_member_sessions").update({last_seen_at:new Date().toISOString()}).eq("id",s.id);const noteId=String(a.note_id).toLowerCase();return{id:String(a.id),noteId,displayName:String(a.display_name||noteId),imageUrl:a.image_url||null,scope:noteId==="ss_yr"?"owner":String(a.id)}}
const HISTORY_ACTIONS=new Set("summary like_completion likes supporters supporter_articles comments comment_thread comment_ranking commenter_comments social changes notifications magazines favorites favorite_toggle articles".split(" "));
const INPUT_ERRORS=new Set("INVALID_COMPLETION LIKE_NOT_FOUND LIKER_KEY_REQUIRED ROOT_KEY_REQUIRED COMMENT_THREAD_NOT_FOUND ACTOR_KEY_REQUIRED CREATOR_KEY_REQUIRED INVALID_FAVORITE".split(" "));
function historyFailure(error:unknown){
 const value=error&&typeof error==="object"?error as {code?:unknown;message?:unknown}:null;
 const rawCode=typeof value?.code==="string"?value.code:"",code=/^(?:[A-Z0-9]{5}|PGRST[0-9]{3})$/.test(rawCode)?rawCode:undefined;
 if(error instanceof InsightAuthError)return{error:error.message,status:401,reason:error.message,code:undefined};
 if(code==="57014")return{error:"保存先の集計に時間がかかりすぎました。もう一度お試しください。",status:500,reason:"DATABASE_QUERY_TIMEOUT",code};
 if(error instanceof Error&&INPUT_ERRORS.has(error.message))return{error:error.message,status:500,reason:error.message,code};
 // Database messages, details and hints can contain SQL or private input values.
 // Keep only a recognized code and a fixed reason in responses and logs.
 return{error:"保存先のデータを取得できませんでした。もう一度お試しください。",status:500,reason:code?"DATABASE_REQUEST_FAILED":"HISTORY_REQUEST_FAILED",code};
}
function pg(b:any,def=100,max=100){const page=Math.max(1,Number(b?.page||1)),size=Math.min(max,Math.max(20,Number(b?.pageSize||def)));return{page,size,offset:(page-1)*size}}
const txt=(v:any,d="")=>typeof v==="string"?v:d;
const favoriteUrl=(v:any)=>String(v||"").split(/[?#]/)[0].replace(/\/$/,"").toLowerCase();
async function withFavorites(m:any,rows:any[],keyField:string){if(!rows?.length)return rows||[];const{data,error}=await db.from("insight_favorite_creators").select("creator_key,actor_url").eq("member_id",m.scope);if(error)throw error;const keys=new Set((data||[]).map(x=>String(x.creator_key))),urls=new Set((data||[]).map(x=>favoriteUrl(x.actor_url)).filter(Boolean));return rows.map(x=>({...x,favorite:keys.has(String(x[keyField]||""))||urls.has(favoriteUrl(x.actor_url))}))}

async function summary(m:any,b:any={}){const navigation=b.view==="navigation";const [{data:fast,error:fe},{data:analysis,error:ae},{count:comments},{count:followers},{count:followings},{count:notifications},{data:arts}]=await Promise.all([
 db.rpc("insight_fast_summary",{p_member:m.scope}),
 navigation?Promise.resolve({data:null,error:null}):db.rpc("insight_fast_analysis_v2",{p_member:m.scope}),
 db.from("insight_public_comments").select("comment_key",{count:"exact",head:true}).eq("member_id",m.scope),
 db.from("insight_relations").select("person_key",{count:"exact",head:true}).eq("member_id",m.scope).eq("direction","followers").eq("active",true),
 db.from("insight_relations").select("person_key",{count:"exact",head:true}).eq("member_id",m.scope).eq("direction","followings").eq("active",true),
 db.from("insight_notifications").select("id",{count:"exact",head:true}).in("member_id",m.scope===m.id?[m.id]:[m.scope,m.id]),
 navigation?Promise.resolve({data:[]}):db.from("insight_public_articles").select("article_key,title,url,publish_at,like_count,comment_count,last_seen_at").eq("member_id",m.scope).order("publish_at",{ascending:false}).limit(1000)
 ]);if(fe)throw fe;if(ae)throw ae;return{ok:true,member:m,summary:fast||{},analysis:navigation?{uniqueSupporters:Number(fast?.supporterCount||0)}:analysis||{},...(navigation?{summaryMode:"navigation"}:{}),counts:{comments:comments||0,followers:followers||0,followings:followings||0,notifications:notifications||0},articles:arts||[]}}
async function likeCompletion(m:any,b:any){
 if(typeof b.completed!=="boolean")throw new Error("INVALID_COMPLETION");
 const article=txt(b.articleKey),liker=txt(b.likerKey);
 const{data:row,error}=await db.from("insight_public_likes").select("article_key").eq("member_id",m.scope).eq("article_key",article).eq("liker_key",liker).maybeSingle();if(error)throw error;if(!row)throw new Error("LIKE_NOT_FOUND");
 // The existing scoped status RPCs use this legacy creator value for all members.
 // Member isolation is enforced by member_id and the authenticated like lookup.
 const key={member_id:m.scope,creator_urlname:"ss_yr",item_type:"like",item_key:article+":"+liker};
 if(b.completed){
  const {error}=await db.from("insight_manual_completions").upsert({...key,completed_at:new Date().toISOString()},{onConflict:"member_id,creator_urlname,item_type,item_key"});
  if(error)throw error;
 }else{
  // Only an explicit undo clears the user's marks. An old client may send either ID.
  const field=/^[0-9]{1,31}$/.test(liker)?"numeric_key":/^[0-9a-f]{32}$/.test(liker)?"hex_key":null;
  const keys=[key.item_key];
  if(field){
   const {data:pair,error}=await db.from("insight_like_history_pairs").select("numeric_key,hex_key").eq("member_id",m.scope).eq("article_key",article).eq(field,liker).maybeSingle();
   if(error)throw error;
   if(pair)keys.push(article+":"+(field==="numeric_key"?pair.hex_key:pair.numeric_key));
  }
  const {error}=await db.from("insight_manual_completions").delete().match({member_id:key.member_id,creator_urlname:key.creator_urlname,item_type:key.item_type}).in("item_key",keys);
  if(error)throw error;
 }
 return{ok:true,completed:b.completed};
}
async function likes(m:any,b:any){const {page,size,offset}=pg(b);const q=txt(b.query),sort=txt(b.sort,"newest"),status=txt(b.status,"all"),from=b.dateFrom||null,to=b.dateTo||null;const [{data,error},{data:count,error:ce}]=await Promise.all([db.rpc("insight_fast_like_page_scoped_status",{p_member:m.scope,p_offset:offset,p_limit:size,p_query:q,p_sort:sort,p_from:from,p_to:to,p_status:status}),db.rpc("insight_fast_like_count_scoped_status",{p_member:m.scope,p_query:q,p_from:from,p_to:to,p_status:status})]);if(error)throw error;if(ce)throw ce;return{ok:true,page,pageSize:size,total:Number(count||0),rows:await withFavorites(m,data||[],"liker_key")}}
async function supporters(m:any,b:any){const {page,size,offset}=pg(b);const q=txt(b.query);const [{data,error},{data:count,error:ce}]=await Promise.all([db.rpc("insight_fast_ranking",{p_member:m.scope,p_offset:offset,p_limit:size,p_query:q}),db.rpc("insight_fast_ranking_count",{p_member:m.scope,p_query:q})]);if(error)throw error;if(ce)throw ce;return{ok:true,page,pageSize:size,total:Number(count||0),rows:await withFavorites(m,data||[],"liker_key")}}
async function rankHistory(member:string,actor:string,comments:boolean,query:string,page:number,size:number){
 if(!Number.isSafeInteger(page)||!Number.isSafeInteger(size)||page>1000000||query.length>80)throw Error("INVALID_RANK_PAGE");
 const {data,error}=await db.rpc("insight_rank_history_page",{p_member:member,p_actor:actor,p_comments:comments,p_query:query,p_page:page,p_size:size});
 if(error||!Array.isArray(data?.rows)||!Number.isSafeInteger(data.total))throw Error("RANK_DETAIL_UNAVAILABLE");
 return {ok:true,page,pageSize:size,rows:data.rows,total:data.total}
}
async function supporterArticles(m:any,b:any){const {page,size,offset}=pg(b,100,100);const likerKey=txt(b.likerKey);if(!likerKey)throw new Error("LIKER_KEY_REQUIRED");return rankHistory(m.scope,likerKey,false,txt(b.query).trim(),page,size)}
async function comments(m:any,b:any){const {page,size,offset}=pg(b);const q=txt(b.query),status=txt(b.status,"all");const [{data,error},{data:count,error:ce}]=await Promise.all([db.rpc("insight_fast_comment_threads",{p_member:m.scope,p_offset:offset,p_limit:size,p_query:q,p_status:status}),db.rpc("insight_fast_comment_thread_count",{p_member:m.scope,p_query:q,p_status:status})]);if(error)throw error;if(ce)throw ce;return{ok:true,page,pageSize:size,total:Number(count||0),rows:data||[]}}
async function commentThread(m:any,b:any){const key=txt(b.rootKey);if(!key)throw new Error("ROOT_KEY_REQUIRED");const {data:root,error}=await db.from("insight_public_comments").select("article_key,comment_key,parent_key,actor_key,actor_name,actor_url,actor_image_url,body,occurred_at,is_root,is_creator,is_creator_liked,like_count").eq("member_id",m.scope).eq("comment_key",key).maybeSingle();if(error)throw error;if(!root)throw new Error("COMMENT_THREAD_NOT_FOUND");const [{data:replies,error:re},{data:art}]=await Promise.all([db.from("insight_public_comments").select("article_key,comment_key,parent_key,actor_key,actor_name,actor_url,actor_image_url,body,occurred_at,is_root,is_creator,is_creator_liked,like_count").eq("member_id",m.scope).eq("parent_key",key).order("occurred_at",{ascending:true}),db.from("insight_public_articles").select("title,url").eq("member_id",m.scope).eq("article_key",root.article_key).maybeSingle()]);if(re)throw re;return{ok:true,articleTitle:art?.title||"記事",articleUrl:art?.url||null,rows:[root,...(replies||[])]}}
async function commentRanking(m:any,b:any){const {page,size,offset}=pg(b);const q=txt(b.query);const [{data,error},{data:count,error:ce}]=await Promise.all([db.rpc("insight_fast_commenter_ranking",{p_member:m.scope,p_offset:offset,p_limit:size,p_query:q}),db.rpc("insight_fast_commenter_ranking_count",{p_member:m.scope,p_query:q})]);if(error)throw error;if(ce)throw ce;return{ok:true,page,pageSize:size,total:Number(count||0),rows:data||[]}}
async function commenterComments(m:any,b:any){const {page,size,offset}=pg(b);const actorKey=txt(b.actorKey);if(!actorKey)throw new Error("ACTOR_KEY_REQUIRED");return rankHistory(m.scope,actorKey,true,txt(b.query).trim(),page,size)}
async function social(m:any,b:any){const {page,size,offset}=pg(b);const direction=txt(b.direction,"followers"),q=txt(b.query).trim();if(m.scope!==m.id){let query=db.from("insight_relations").select("person_key,actor_name,actor_url,actor_image_url,source_rank,last_seen_at",{count:"exact"}).eq("member_id",m.scope).eq("direction",direction).eq("active",true);if(q)query=query.or(`actor_name.ilike.%${q}%,actor_url.ilike.%${q}%`);const {data,error,count}=await query.order("source_rank",{ascending:true,nullsFirst:false}).range(offset,offset+size-1);if(error)throw error;return{ok:true,page,pageSize:size,total:count||0,rows:data||[]}}if(direction!=="followers")return{ok:true,page,pageSize:size,total:0,rows:[]};let query=db.from("insight_public_followers").select("person_key,actor_name,actor_url,last_seen_at",{count:"exact"}).eq("member_id",m.id);if(q)query=query.or(`actor_name.ilike.%${q}%,actor_url.ilike.%${q}%`);const {data,error,count}=await query.order("last_seen_at",{ascending:false}).range(offset,offset+size-1);if(error)throw error;return{ok:true,page,pageSize:size,total:count||0,rows:data||[]}}
async function changes(m:any,b:any){const {page,size,offset}=pg(b);if(m.scope===m.id)return{ok:true,page,pageSize:size,total:0,rows:[]};const direction=txt(b.direction,"followers"),kind=txt(b.change,"all");let q=db.from("insight_relation_events").select("id,event_type,person_key,actor_name,actor_url,actor_image_url,detected_at",{count:"exact"}).eq("member_id",m.scope).eq("direction",direction).gt("change_count",0);if(kind!=="all")q=q.eq("event_type",kind);const {data,error,count}=await q.order("detected_at",{ascending:false}).range(offset,offset+size-1);if(error)throw error;return{ok:true,page,pageSize:size,total:count||0,rows:data||[]}}
async function notifications(m:any,b:any){const {page,size,offset}=pg(b);const ids=m.scope===m.id?[m.id]:[m.scope,m.id],kind=txt(b.kind,"all");let q=db.from("insight_notifications").select("id,member_id,notification_type,raw_text,actor_name,actor_url,target_title,target_url,occurred_at,captured_at,is_read,meta",{count:"exact"}).in("member_id",ids);if(kind!=="all")q=q.eq("notification_type",kind);const {data,error,count}=await q.order("captured_at",{ascending:false}).range(offset,offset+size-1);if(error)throw error;return{ok:true,page,pageSize:size,total:count||0,rows:data||[]}}
async function magazines(m:any){const {data,error}=await db.from("insight_magazine_cache").select("payload,refreshed_at").eq("member_id",m.scope).maybeSingle();if(error)throw error;const payload=Array.isArray(data?.payload)?data.payload:[];return{ok:true,total:payload.length,refreshedAt:data?.refreshed_at||null,rows:payload.map((x:any)=>({...x,meNoteId:m.noteId}))}}
async function favorites(m:any){const {data,error}=await db.from("insight_favorite_creators").select("creator_key,actor_name,actor_url,actor_image_url,created_at").eq("member_id",m.scope).order("created_at",{ascending:false});if(error)throw error;return{ok:true,total:(data||[]).length,rows:data||[]}}
async function favoriteToggle(m:any,b:any){const inputKey=txt(b.creatorKey);if(!inputKey)throw new Error("CREATOR_KEY_REQUIRED");if(typeof b.favorite!=="boolean")throw new Error("INVALID_FAVORITE");const favorite=b.favorite,{data:existing,error:readError}=await db.from("insight_favorite_creators").select("creator_key,actor_url").eq("member_id",m.scope);if(readError)throw readError;const url=favoriteUrl(b.actorUrl),matches=(existing||[]).filter(x=>String(x.creator_key)===inputKey||url&&favoriteUrl(x.actor_url)===url),creatorKey=String(matches[0]?.creator_key||inputKey);if(!favorite){const{error}=await db.from("insight_favorite_creators").delete().eq("member_id",m.scope).in("creator_key",matches.length?matches.map(x=>x.creator_key):[creatorKey]);if(error)throw error;return{ok:true,favorite:false}}const{error}=await db.from("insight_favorite_creators").upsert({member_id:m.scope,creator_key:creatorKey,actor_name:b.actorName||null,actor_url:b.actorUrl||null,actor_image_url:b.actorImageUrl||null},{onConflict:"member_id,creator_key"});if(error)throw error;return{ok:true,favorite:true}}

async function articlesPage(m:any){const {data,error}=await db.from("insight_public_articles").select("article_key,title,url,publish_at,like_count,comment_count,last_seen_at").eq("member_id",m.scope).order("publish_at",{ascending:false}).limit(1000);if(error)throw error;return{ok:true,total:(data||[]).length,rows:data||[]}}
// Optional, backwards-compatible row delta for an already authenticated page.
const insightFingerprint = async (row: unknown) => {
 const bytes = new TextEncoder().encode(JSON.stringify(row));
 const digest = await crypto.subtle.digest("SHA-256", bytes);
 return Array.from(new Uint8Array(digest).slice(0, 12), b => b.toString(16).padStart(2, "0")).join("");
};
function insightKnown(value: unknown, limit:number): string[] {
 return Array.isArray(value) && value.length <= limit && value.every(k => typeof k === "string" && /^[0-9a-f]{24}$/.test(k)) ? value : [];
}
async function insightPageDelta<T extends {rows: unknown[]}>(payload: T, keys: unknown, limit:500|1000=500) {
 const known = insightKnown(keys,limit);
 if (!known.length || payload.rows.length > limit) return payload;
 const oldPositions = new Map(known.map((key, index) => [key, index]));
 const digests = await Promise.all(payload.rows.map(insightFingerprint));
 if (digests.length === known.length && digests.every((key, i) => key === known[i])) return {...payload, rows: [], rowOrder: null};
 const rows: unknown[] = [];
 const rowOrder = digests.map((key, index) => oldPositions.get(key) ?? -rows.push(payload.rows[index]));
 return {...payload, rows, rowOrder};
}

Deno.serve(async(req)=>{if(req.method==="OPTIONS")return new Response("ok",{headers:H(req)});let action="auth";try{if(req.method!=="POST")return out(req,{ok:false,error:"METHOD_NOT_ALLOWED"},405);const m=await auth(req),b=await req.json().catch(()=>({})),a=txt(b.action,"summary");action=HISTORY_ACTIONS.has(a)?a:"unknown";if(a==="summary")return out(req,await summary(m,b));if(a==="like_completion")return out(req,await likeCompletion(m,b));if(a==="likes")return out(req,await insightPageDelta(await likes(m,b),b.knownRows));if(a==="supporters")return out(req,await insightPageDelta(await supporters(m,b),b.knownRows));if(a==="supporter_articles")return out(req,await insightPageDelta(await supporterArticles(m,b),b.knownRows));if(a==="comments")return out(req,await comments(m,b));if(a==="comment_thread")return out(req,await insightPageDelta(await commentThread(m,b),b.knownRows));if(a==="comment_ranking")return out(req,await insightPageDelta(await commentRanking(m,b),b.knownRows));if(a==="commenter_comments")return out(req,await insightPageDelta(await commenterComments(m,b),b.knownRows));if(a==="social")return out(req,await insightPageDelta(await social(m,b),b.knownRows));if(a==="changes")return out(req,await changes(m,b));if(a==="notifications")return out(req,await notifications(m,b));if(a==="magazines")return out(req,await insightPageDelta(await magazines(m),b.knownRows));if(a==="favorites")return out(req,await insightPageDelta(await favorites(m),b.knownRows));if(a==="favorite_toggle")return out(req,await favoriteToggle(m,b));if(a==="articles")return out(req,await insightPageDelta(await articlesPage(m),b.knownRows,1000));return out(req,{ok:false,error:"UNKNOWN_ACTION"},400)}catch(e){const failure=historyFailure(e);console.error("insight-member-history",JSON.stringify({action,code:failure.code||null,reason:failure.reason}));return out(req,{ok:false,error:failure.error,...(failure.code?{code:failure.code}:{})},failure.status)}});

