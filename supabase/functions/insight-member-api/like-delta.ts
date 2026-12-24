import {db} from "./auth.ts";
import {articles,recentLikes,type Article} from "./note.ts";

const asDate=(s:unknown)=>typeof s==="string"&&Number.isFinite(Date.parse(s))?s:null;
const CAP=6;
type Check={article_key:string;notice_at:string|null;official_count:number|null;frontier:string|null;next_page:number};
type Task={article:Article;noticeAt:string|null;actual:number|null;check?:Check};
function stamp(at:string|null){
 if(!at)return "";
 const m=/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:?\d{2})$/.exec(at);
 if(!m)return "";
 const t=Date.parse(m[1]+m[3]);return Number.isFinite(t)?t+"."+(m[2]||"").replace(/0+$/,""):"";
}
function latestTask(art:Article,old:any,check:Check|undefined,knownCount:number|null){
 const prior=check?.official_count??(old?Number(old.like_count):0);
 return art.likes>prior||(!check&&knownCount!=null&&art.likes>knownCount)||Number(check?.next_page||1)>1;
}
export async function likeDelta(m:any,dataMember:string){
 const started=Date.now(),profile=await articles(m.noteId,1),latest=profile.rows.slice(0,20);
 const {data:noticeRows,error:noticeError}=await db.rpc("insight_like_delta_notice_targets",{p_member:dataMember,p_note_id:m.noteId,p_limit:20});
 if(noticeError)throw noticeError;
 const targets:any[]=noticeRows||[];
 const keys=[...new Set([...latest.map(x=>x.key),...targets.map(x=>String(x.article_key))])];
 if(!keys.length)return{ok:true,complete:true,scannedArticles:0,newLikes:0,pendingArticles:0};
 const [existing,checkResult]=await Promise.all([
  db.from("insight_public_articles").select("article_key,title,url,publish_at,like_count,comment_count").eq("member_id",dataMember).in("article_key",keys),
  db.from("insight_like_delta_checks").select("article_key,notice_at,official_count,frontier,next_page").eq("member_id",dataMember).in("article_key",keys)
 ]);
 if(existing.error)throw existing.error;if(checkResult.error)throw checkResult.error;
 const saved=new Map((existing.data||[]).map((r:any)=>[String(r.article_key),r])),checks=new Map<string,Check>((checkResult.data||[]).map((r:any)=>[r.article_key,r]));
 const newArticles=latest.filter(x=>!saved.has(x.key));
 if(newArticles.length){const{error}=await db.from("insight_public_articles").upsert(newArticles.map(x=>({member_id:dataMember,article_key:x.key,title:x.title,url:x.url,publish_at:asDate(x.published),like_count:0,comment_count:0,last_seen_at:new Date().toISOString()})),{onConflict:"member_id,article_key",ignoreDuplicates:true});if(error)throw error}
 const latestMap=new Map(latest.map(x=>[x.key,x])),tasks=new Map<string,Task>();
 // Notification targets are first; these can be older than the latest 20 articles.
 for(const item of targets){
  const key=String(item.article_key),art=latestMap.get(key)||{key,title:String(item.title||"記事"),url:String(item.url||""),published:item.publish_at||null,likes:Number(item.like_count||0),comments:0};
  tasks.set(key,{article:art,noticeAt:item.notice_at,actual:latestMap.has(key)?art.likes:null,check:checks.get(key)});
 }
 // Bootstrap only the identities of the latest 20 when a saved catalog count
 // may have advanced without saving the people. Later checks use a count delta.
 const first=latest.filter(x=>!checks.has(x.key)&&x.likes>0&&!tasks.has(x.key));
 const knownCounts=new Map<string,number>();
 if(first.length){
  const {data,error}=await db.rpc("insight_like_delta_saved_counts",{p_member:dataMember,p_keys:first.map(x=>x.key)});
  if(error)throw error;
  for(const r of data||[])knownCounts.set(String(r.article_key),Number(r.saved_count));
 }
 const unchanged:any[]=[];
 for(const art of latest){
  if(tasks.has(art.key))continue;
  const check=checks.get(art.key);
  if(latestTask(art,saved.get(art.key),check,first.some(x=>x.key===art.key)?knownCounts.get(art.key)||0:null)){tasks.set(art.key,{article:art,noticeAt:null,actual:art.likes,check});continue}
  // Remember a lower count too, so the next rise is not silently skipped.
  if(!check||check.official_count!==art.likes)unchanged.push({member_id:dataMember,article_key:art.key,notice_at:check?.notice_at||null,official_count:art.likes,frontier:null,next_page:1,checked_at:new Date().toISOString()});
 }
 if(unchanged.length){const{error}=await db.from("insight_like_delta_checks").upsert(unchanged,{onConflict:"member_id,article_key"});if(error)throw error}
 let done=0,inserted=0,partial=0;const failures:string[]=[];
 for(const task of [...tasks.values()].slice(0,CAP)){
  if(Date.now()-started>20000)break;
  const {article:art,check,actual,noticeAt}=task;
  try{
   const previous=Number(check?.next_page||1)>1;
   const newest=previous?null:await db.from("insight_public_likes").select("liked_at").eq("member_id",dataMember).eq("article_key",art.key).not("liked_at","is",null).order("liked_at",{ascending:false}).limit(1).maybeSingle();
   if(newest?.error)throw newest.error;
   const frontier=previous?check?.frontier||null:newest?.data?.liked_at||null;
   // A newly observed count or notice restarts the newest page. Keep the
   // original frontier until all intervening pages have been checked.
   const restart=previous&&((actual!==null&&actual!==check?.official_count)||(noticeAt&&noticeAt!==check?.notice_at));
   const start=restart?1:Math.min(100,check?.next_page||1);
   const result=await recentLikes(art.key,frontier,start,started+20000);
   const ids=result.rows.map(x=>x.key),urls=[...new Set(result.rows.map(x=>x.url).filter(Boolean))];
   const known:any[]=[];
   if(ids.length){const{data,error}=await db.from("insight_public_likes").select("liker_key,actor_url,liked_at").eq("member_id",dataMember).eq("article_key",art.key).in("liker_key",ids);if(error)throw error;known.push(...(data||[]))}
   if(urls.length){const{data,error}=await db.from("insight_public_likes").select("liker_key,actor_url,liked_at").eq("member_id",dataMember).eq("article_key",art.key).in("actor_url",urls);if(error)throw error;known.push(...(data||[]))}
   const knownKeys=new Set(known.map(x=>String(x.liker_key)));
   const rows=result.rows.filter(x=>!knownKeys.has(x.key)&&!known.some(y=>x.url&&x.url===y.actor_url&&stamp(x.at)&&stamp(x.at)===stamp(y.liked_at)&&/^(?:[0-9]{1,31}|[0-9a-f]{32})$/.test(x.key)&&/^(?:[0-9]{1,31}|[0-9a-f]{32})$/.test(String(y.liker_key))&&(x.key.length===32)!==(String(y.liker_key).length===32))).map(x=>({member_id:dataMember,article_key:art.key,liker_key:x.key,actor_name:x.name,actor_url:x.url,actor_image_url:x.image,liked_at:asDate(x.at)}));
   if(rows.length){const{data,error}=await db.from("insight_public_likes").upsert(rows,{onConflict:"member_id,article_key,liker_key",ignoreDuplicates:true}).select("liker_key");if(error)throw error;inserted+=(data||[]).length}
   const complete=result.complete;const {error}=await db.from("insight_like_delta_checks").upsert({member_id:dataMember,article_key:art.key,notice_at:noticeAt||check?.notice_at||null,official_count:actual??check?.official_count??null,frontier:complete?null:frontier,next_page:complete?1:result.nextPage,checked_at:new Date().toISOString()},{onConflict:"member_id,article_key"});if(error)throw error;
   if(complete){if(actual!==null&&actual!==saved.get(art.key)?.like_count){const{error}=await db.from("insight_public_articles").update({like_count:actual}).eq("member_id",dataMember).eq("article_key",art.key);if(error)throw error;}done++;}
   else partial++;
  }catch(e){failures.push(art.key);console.error("like-delta",art.key,e instanceof Error?e.message:"failed")}
 }
 const remaining=Math.max(0,tasks.size-done);
 return {ok:true,complete:remaining===0,scannedArticles:done+partial,newLikes:inserted,pendingArticles:remaining,failedArticles:failures.length};
}
