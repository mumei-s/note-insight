// This allowlist also drives the browser menu. Unknown future event names
// stay searchable in "other" without ever accepting a column from the client.
export const noticeGroups:Record<string,{label:string;icon:string;types:Record<string,string>}>={
 likes:{label:"スキ・評価",icon:"♥",types:{like:"記事にスキ",comment_like:"コメントにスキ",rating:"高評価"}},
 replies:{label:"コメント・返信",icon:"✎",types:{comment:"コメント",reply:"返信",reply_self:"自分の記事に返信",reply_other:"相手の記事に返信",reply_unknown:"返信先未確認"}},
 myAdd:{label:"自記事の追加",icon:"▤",types:{my_article_magazine_added:"自分の記事が追加"}},
 mag:{label:"マガジン",icon:"▥",types:{magazine_article_added:"マガジンに記事追加",magazine_join:"マガジン参加",magazine_follow:"マガジンフォロー"}},
 people:{label:"フォロー・新着",icon:"＋",types:{follow:"フォロー",creator_article_posted:"新しい記事",purchased_article_updated:"購入記事の更新"}},
 membership:{label:"メンバーシップ",icon:"♧",types:{membership_join:"参加",membership_started:"開設",membership_plan:"プラン",membership_article_added:"特典記事の追加",membership_article_updated:"特典記事の更新",membership_reaction_unknown:"反応の対象未確認"}},
 board:{label:"掲示板",icon:"☷",types:{membership_board:"掲示板の投稿",membership_board_reply:"掲示板の返信",membership_reaction:"掲示板のスキ",membership_reaction_self:"自分の掲示板のスキ",membership_reaction_joined:"参加掲示板のスキ"}},
 money:{label:"購入・チップ",icon:"¥",types:{purchase:"購入",tip:"チップ・サポート"}},
 exposure:{label:"掲載・紹介",icon:"☆",types:{buzz:"話題",quote:"引用・紹介",image_used:"画像の使用",stock_photo:"画像の使用"}},
 other:{label:"その他・未分類",icon:"◇",types:{points:"ポイント",badge:"バッジ",question_box_started:"質問箱の開設",other:"その他"}}
};
const known=Object.entries(noticeGroups).filter(([key])=>key!=="other").flatMap(([,v])=>Object.keys(v.types));
export function noticeInfo(code:string){
 const group=Object.values(noticeGroups).find(g=>Object.hasOwn(g.types,code))||noticeGroups.other;
 return {icon:group.icon,label:Object.hasOwn(group.types,code)?group.types[code]:code?"未分類":"本人通知"};
}
const iconUrl=(x:unknown)=>typeof x==="string"&&x.length<=700&&/^https:\/\/assets\.st-note\.com\//i.test(x)?x:"";
// Fixed projections only. No member identifier, field name or order from the client.
const sources = {
 likes:["insight_public_likes","liked_at","article_key,liker_key","actor_name,actor_url,actor_image_url","actor_name,actor_url,article_key,liker_key"],
 comments:["insight_public_comments","occurred_at","article_key,comment_key","actor_name,actor_url,actor_image_url,body","actor_name,actor_url,body,article_key,actor_key,comment_key"],
 notifications:["insight_notifications","captured_at","id","actor_name,actor_url,actor_image_url,raw_text,target_title,target_url,notification_type,occurred_at","actor_name,actor_url,raw_text,target_title,target_url"],
 social:["insight_relation_events","detected_at","id","actor_name,actor_url,actor_image_url,direction,event_type,change_count","actor_name,actor_url,event_type,person_key"],
 articles:["insight_public_articles","publish_at","article_key","title,url,like_count,comment_count","title,article_key,url"],
 dm:["insight_dm_messages","sent_at","id","sender_name,sender_url,sender_image_url,body,attachment_name,direction","sender_name,sender_url,body,attachment_name"],
 undated:["insight_dm_messages","captured_at","id","sender_name,sender_url,sender_image_url,body,attachment_name,direction","sender_name,sender_url,body,attachment_name"],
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
const actorId=(s:unknown)=>/^https:\/\/note\.com\/([a-z0-9_-]{1,80})\/?(?:[?#].*)?$/i.exec(safeLink(s))?.[1]?.toLowerCase();
const ownerArticle=(s:unknown)=>/^https:\/\/note\.com\/ss_yr\/n\/(n[0-9a-f]{12})(?:[/?#]|$)/i.exec(safeLink(s))?.[1]?.toLowerCase();
// Return bell evidence separately. A notice is not proof that the article is still liked.
async function recentBellLikes(db:any,application:string,head:any,publicRows:any[],from:number|null,to:number|null,pattern:string){
 let read=db.from("insight_notifications").select("id,actor_name,actor_url,actor_image_url,target_title,target_url,occurred_at")
  .in("member_id",["owner",application]).eq("notification_type","like")
  .not("fingerprint","like","public-like%").not("occurred_at","is",null);
 if(head)read=read.gt("occurred_at",head);
 if(from!=null)read=read.gte("occurred_at",new Date(from).toISOString());
 if(to!=null)read=read.lt("occurred_at",new Date(to+86400000).toISOString());
 if(pattern)read=read.or(["actor_name","actor_url","target_url"].map(k=>k+'.ilike."%'+pattern+'%"').join(","));
 const {data,error}=await read.order("occurred_at",{ascending:false}).order("id",{ascending:false}).range(0,39);
 if(error||!Array.isArray(data))return null;
 const seen=new Set(publicRows.flatMap(r=>{const actor=actorId(r.actor_url);return actor?[r.article_key+":"+actor]:[];}));
 return data.flatMap(r=>{
  const actor=actorId(r.actor_url),article=ownerArticle(r.target_url);
  if(!actor||actor==="ss_yr"||!article||!Number.isFinite(Date.parse(r.occurred_at)))return [];
  const key=article+":"+actor;
  if(seen.has(key))return [];
  seen.add(key);
  return [{at:r.occurred_at,actor,icon:iconUrl(r.actor_image_url),title:String(r.actor_name||actor).slice(0,300),
   detail:String(r.target_title||article).slice(0,500),url:"https://note.com/ss_yr/n/"+article}];
 });
}
export async function historyPage(db:any,application:string,body:any){
 if(!body||typeof body.kind!=="string"||!Object.hasOwn(sources,body.kind))throw Error("RANGE");
 const kind=body.kind as keyof typeof sources;
 const [table,time,ties,fields,search]=sources[kind];
 const from=day(body.from),to=day(body.to),q=String(body.query||"").normalize("NFKC").trim();
 if((from!==null&&to!==null&&from>to)||q.length>80||/[\p{Cc}]/u.test(q))throw Error("RANGE");
 const cursor=body.cursor,numbered=body.page!=null,number=numbered?body.page:1;
 if(numbered&&(!Number.isSafeInteger(number)||number<1||number>Math.floor(2147483647/SIZE)||cursor!=null))throw Error("RANGE");
 const anchor=body.anchor;
 if(anchor!=null&&(!numbered||number===1||typeof anchor!=="string"||!/^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:\d\d)$/.test(anchor)||!Number.isFinite(Date.parse(anchor))))throw Error("RANGE");
 // Keep the original microseconds. Skip only the already-seen records tied
 // at the boundary; a new row above the cursor cannot shift an older page.
 if(cursor!=null&&(!Number.isSafeInteger(cursor.skip)||cursor.skip<1||cursor.skip>1000000||
  typeof cursor.at!=="string"||!/^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:\d\d)$/.test(cursor.at)||!Number.isFinite(Date.parse(cursor.at))))throw Error("RANGE");
 let query=db.from(table).select([time,ties,fields].join(","),numbered?{count:"exact"}:undefined);
 query=kind==="notifications"?query.in("member_id",["owner",application]):query.eq("member_id","owner");
 if(body.group||body.subtype){
  if(kind!=="notifications"||typeof body.group!=="string"||!Object.hasOwn(noticeGroups,body.group))throw Error("RANGE");
  const types=noticeGroups[body.group].types;
  if(body.subtype){
   if(typeof body.subtype!=="string"||!Object.hasOwn(types,body.subtype))throw Error("RANGE");
   query=query.eq("notification_type",body.subtype);
  }else if(body.group==="other")query=query.or("notification_type.is.null,notification_type.not.in.("+known.join(",")+")");
  else query=query.in("notification_type",Object.keys(types));
 }
 if(kind==="dm"||kind==="undated")query=query.is("meta->>superseded_by",null);
 if(kind==="undated")query=query.is("sent_at",null);
 if(kind==="dashboard")query=query.eq("confirmed",true);
 query=query.not(time,"is",null);
 if(from!=null)query=query.gte(time,new Date(from).toISOString());
 if(to!=null)query=query.lt(time,new Date(to+86400000).toISOString());
 if(cursor)query=query.lte(time,cursor.at);
 if(anchor)query=query.lte(time,anchor);
 let pattern="";
 if(q){
  // Quote the PostgREST value and escape pattern wildcards. Literal * is
  // reserved by PostgREST even inside double quotes.
  if(q.includes("*"))throw Error("RANGE");
  pattern=q.replace(/[\\%_]/g,"\\$&").replace(/["\\]/g,"\\$&");
  const matches=search.split(",").map(key=>key+'.ilike."%'+pattern+'%"');
  if(kind==="comments"||kind==="likes"){
   // Titles are kept in a separate account-scoped catalog. Project IDs only
   // so matching comments remain paged and counted by the database.
   const part=q.replace(/[\\%_]/g,"\\$&");
   const titles=await db.from("insight_public_articles").select("article_key",{count:"exact"})
    .eq("member_id","owner").ilike("title","%"+part+"%").limit(500);
   if(titles.error||!Array.isArray(titles.data))throw Error("QUERY");
   if(titles.count!=null&&titles.data.length!==titles.count)throw Error("RANGE");
   const ids=titles.data.map((r:any)=>r.article_key);
   if(ids.some((id:unknown)=>typeof id!=="string"||!/^[A-Za-z0-9_-]{1,128}$/.test(id)))throw Error("QUERY");
   if(ids.length)matches.push("article_key.in.("+ids.join(",")+")");
  }
  const expression=matches.join(",");
  if(encodeURIComponent(expression).length>7000)throw Error("RANGE");
  query=query.or(expression);
 }
 for(const key of [time,...ties.split(",")])query=query.order(key,{ascending:false});
 const offset=numbered?(number-1)*SIZE:cursor?.skip||0;
 const {data,error,count}=await query.range(offset,offset+SIZE-(numbered?1:0));
 if(error||!Array.isArray(data)||numbered&&(!Number.isSafeInteger(count)||count<0))throw Error("QUERY");
 const page:Record<string,any>[]=data.slice(0,SIZE),last=page.at(-1)?.[time];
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
  // Pass only a canonical profile, never a destination or a name guessed from text.
  const actor=/^https:\/\/note\.com\/([a-z0-9_-]{1,80})\/?(?:[?#].*)?$/i.exec(safeLink(r.actor_url||r.sender_url))?.[1]?.toLowerCase();
  return {at:r[time],...(actor&&actor!=="ss_yr"?{actor}:{}),icon:iconUrl(r.actor_image_url||r.sender_image_url),
   ...(kind==="notifications"?{code:r.notification_type||"",occurred:r.occurred_at||"",target:String(r.target_title||"").slice(0,180)}:{}),
   title:String(title||"").slice(0,300),detail:String(detail||""),url:safeLink(r.target_url||r.url||article||r.actor_url)};
 });
 const bellLikes=kind==="likes"&&!cursor&&number===1?await recentBellLikes(db,application,page[0]?.[time],page,from,to,pattern).catch(()=>null):undefined;
 return {ok:true,rows,next,checkedAt:Date.now(),...(numbered?{page:number,pageSize:SIZE,total:count,anchor:anchor??page[0]?.[time]??null}:{}),...(bellLikes!==undefined?{bellLikes}:{})};
}

