// Fixed projections only. No member identifier, field name or order from the client.
const sources = {
 likes:["insight_public_likes","liked_at","article_key,liker_key","actor_name,actor_url","actor_name,actor_url,article_key"],
 comments:["insight_public_comments","occurred_at","article_key,comment_key","actor_name,actor_url,body","actor_name,body,article_key"],
 notifications:["insight_notifications","captured_at","id","actor_name,raw_text,target_title,target_url,notification_type,occurred_at","actor_name,raw_text,target_title"],
 social:["insight_relation_events","detected_at","id","actor_name,actor_url,direction,event_type,change_count","actor_name,actor_url,event_type"],
 articles:["insight_public_articles","publish_at","article_key","title,url,like_count,comment_count","title,article_key"],
 dm:["insight_dm_messages","sent_at","id","sender_name,body,attachment_name,direction","sender_name,body,attachment_name"],
 undated:["insight_dm_messages","captured_at","id","sender_name,body,attachment_name,direction","sender_name,body,attachment_name"],
 dashboard:["insight_dashboard_snapshots","captured_at","id","period_type,period_start,period_end,total_impressions,total_page_views,total_likes","period_type"]
} as const;
export const SIZE=40;
function day(value:unknown){
 if(!value)return null;
 if(typeof value!=="string"||!/^20\d\d-\d\d-\d\d$/.test(value))throw Error("RANGE");
 const ms=Date.parse(value+"T00:00:00Z");
 if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==value)throw Error("RANGE");
 return ms-32400000;
}
const safeLink=(s:unknown)=>typeof s==="string"&&/^https:\/\/note\.com\//i.test(s)?s:"";
const value=(v:unknown)=>typeof v==="number"?v.toLocaleString("ja-JP"):"—";
export async function historyPage(db:any,application:string,body:any){
 if(!body||typeof body.kind!=="string"||!Object.hasOwn(sources,body.kind))throw Error("RANGE");
 const kind=body.kind as keyof typeof sources;
 const [table,time,ties,fields,search]=sources[kind];
 const from=day(body.from),to=day(body.to),q=String(body.query||"").normalize("NFKC").trim();
 if((from!==null&&to!==null&&from>to)||q.length>80||/[\p{Cc}]/u.test(q))throw Error("RANGE");
 const cursor=body.cursor;
 // Keep the original microseconds. Skip only the already-seen records tied
 // at the boundary; a new row above the cursor cannot shift an older page.
 if(cursor!=null&&(!Number.isSafeInteger(cursor.skip)||cursor.skip<1||cursor.skip>1000000||
  typeof cursor.at!=="string"||!/^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:\d\d)$/.test(cursor.at)||!Number.isFinite(Date.parse(cursor.at))))throw Error("RANGE");
 let query=db.from(table).select([time,ties,fields].join(","));
 query=kind==="notifications"?query.in("member_id",["owner",application]):query.eq("member_id","owner");
 if(kind==="dm"||kind==="undated")query=query.is("meta->>superseded_by",null);
 if(kind==="undated")query=query.is("sent_at",null);
 if(kind==="dashboard")query=query.eq("confirmed",true);
 query=query.not(time,"is",null);
 if(from!=null)query=query.gte(time,new Date(from).toISOString());
 if(to!=null)query=query.lt(time,new Date(to+86400000).toISOString());
 if(cursor)query=query.lte(time,cursor.at);
 if(q){
  // Quote the PostgREST value and escape pattern wildcards. Literal * is
  // reserved by PostgREST even inside double quotes.
  if(q.includes("*"))throw Error("RANGE");
  const pattern=q.replace(/[\\%_]/g,"\\$&").replace(/["\\]/g,"\\$&");
  query=query.or(search.split(",").map(key=>key+'.ilike."%'+pattern+'%"').join(","));
 }
 for(const key of [time,...ties.split(",")])query=query.order(key,{ascending:false});
 const offset=cursor?.skip||0;
 const {data,error}=await query.range(offset,offset+SIZE);
 if(error||!Array.isArray(data))throw Error("QUERY");
 const page=data.slice(0,SIZE),last=page.at(-1)?.[time];
 const next=data.length>SIZE?{at:last,skip:(cursor?.at===last?offset:0)+page.filter(r=>r[time]===last).length}:null;
 const titles=new Map<string,string>();
 if((kind==="likes"||kind==="comments")&&page.length){
  const keys=[...new Set(page.map(r=>r.article_key))];
  const catalog=await db.from("insight_public_articles").select("article_key,title").eq("member_id","owner").in("article_key",keys);
  for(const a of catalog.data||[])titles.set(a.article_key,a.title);
 }
 const rows=page.map(r=>{
  const article=/^n[0-9a-f]{12}$/i.test(r.article_key)?'https://note.com/ss_yr/n/'+r.article_key:"";
  let title=r.actor_name||r.sender_name||"名前未記録",detail=r.body||r.raw_text||r.attachment_name||"";
  if(kind==="likes"||kind==="comments")detail=[titles.get(r.article_key)||r.article_key,detail].filter(Boolean).join("\n");
  if(kind==="articles"){title=r.title;detail='スキ '+value(r.like_count)+'　コメント '+value(r.comment_count);}
  if(kind==="notifications"){title=r.actor_name||r.target_title||r.notification_type;detail=detail||r.target_title;}
  if(kind==="social")detail=[r.direction==="followers"?"フォロワー":"フォロー",r.event_type==="added"?"増加":r.event_type==="removed"?"減少":r.event_type,r.change_count].join("　");
  if(kind==="dashboard"){title=r.period_start+" 〜 "+r.period_end;detail='表示 '+value(r.total_impressions)+'　PV '+value(r.total_page_views)+'　スキ '+value(r.total_likes);}
  return {at:r[time],title:String(title||"").slice(0,300),detail:String(detail||""),url:safeLink(r.target_url||r.url||article||r.actor_url)};
 });
 return {ok:true,rows,next,checkedAt:Date.now()};
}
