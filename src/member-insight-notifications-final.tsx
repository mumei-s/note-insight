import { HistoryPager, HistorySearch, matchesHistory } from "./insight-history-pager";
import { knownInsightRows, restoreInsightRows, watchInsightReturn } from "./insight-page-delta";
import { OwnerNoteActions } from "./owner-note-actions";
import { MemberInsightOutgoingComments } from "./member-insight-outgoing-comments";
import { CreatorAvatar, creatorNoteId, resolveCreatorIcons } from "./creator-avatar";
import { useEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { canRetainInsightView, fetchInsightResource, isFreshInsightView } from "./insight-view-lifecycle";
import { pendingCompletion, queueCompletion } from "./insight-completion-queue";
import { readSavedInsightView, writeSavedInsightView, removeSavedInsightView } from "./insight-saved-view";
import { INSIGHT_TOKEN_KEY, currentStoredInsightAccount } from "./insight-account-store";
import "./member-insight-notifications-final.css";

const FEED="https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-notification-feed-final";
const PAGE=100;
const CLASSIFIER_VERSION="action-v28-context:evidence-v2-articles";
type Row=Record<string,any>;
type CachedView={rows:Row[];statusCounts?:Record<string,number>;total:number;categoryCounts:Record<string,number>;updatedAt:string;syncAt:string;serverSync:{received:number;confirmed:number;source:string};cachedAt:number;complete?:boolean;needsCheck?:boolean;revision?:number;token?:string};
const NOTIFICATION_VIEW_CACHE=new Map<string,CachedView>();
const notificationQueryKey=(q?:string)=>q?"|"+JSON.stringify(q):"";
type NotificationSelection={query?:string;kind:string;handlingStatus:string;selectedDay:string;page:number};
type SavedNotificationView={selection:NotificationSelection;rows:Row[];statusCounts:Record<string,number>;total:number;categoryCounts:Record<string,number>;updatedAt:string;syncAt:string;serverSync:{received:number;confirmed:number;source:string}};
const NOTIFICATION_SCROLL = new Map<string,{id:string;top:number;y:number}>();
const notificationRowSelector="#minf-notifications .minf-list > [data-notification-row]";
const NOTIFICATION_SELECTION_CACHE=new Map<string,NotificationSelection>();
const selectionId=(selection:NotificationSelection)=>JSON.stringify([selection.kind,selection.handlingStatus,selection.selectedDay,selection.page,...(selection.query?[selection.query]:[])]);
function matchesNotificationSelection(row:Row,selection:Pick<NotificationSelection,"kind"|"handlingStatus"|"selectedDay">){return matchesHandling(row,selection.handlingStatus)&&(selection.kind==="all"||displayType(row)===selection.kind)&&(!selection.selectedDay||new Date(row.occurred_at||row.captured_at).toLocaleDateString("sv-SE",{timeZone:"Asia/Tokyo"})===selection.selectedDay)}
function savedNotificationView(account:string,token:string){
 const saved=readSavedInsightView<SavedNotificationView>("notifications",{account,token}),value=saved?.value,selection=value?.selection;
 const counts=(v:unknown)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.values(v).every(n=>typeof n==="number"&&Number.isFinite(n)&&n>=0);
 if(!saved||!value||!selection||(selection.query!==undefined&&(typeof selection.query!=="string"||selection.query.length>80))||!CATS.some(([id])=>id===selection.kind)||!["all","pending","completed"].includes(selection.handlingStatus)||typeof selection.selectedDay!=="string"||!/^$|^\d{4}-\d{2}-\d{2}$/.test(selection.selectedDay)||!Number.isSafeInteger(selection.page)||selection.page<1||!Array.isArray(value.rows)||value.rows.length>PAGE||!value.rows.every(row=>row&&typeof row==="object"&&!Array.isArray(row))||!Number.isFinite(value.total)||value.total<0||!counts(value.categoryCounts)||!counts(value.statusCounts)||!value.serverSync||typeof value.serverSync.received!=="number"||typeof value.serverSync.confirmed!=="number"||typeof value.serverSync.source!=="string"||typeof value.updatedAt!=="string"||typeof value.syncAt!=="string")return null;
 if(value.total>0&&!value.rows.length)return null;
 return saved;
}
const NOTIFICATION_RECENT_ALL=new Map<string,Row[]>();
type BoardMeta={serverCheckedAt:number;serverUpdatedAt:string;serverSyncAt:string};
function boardMetaKey(account:string){return `mumei-notification-board-meta:${account}`}
function markBoardFresh(account:string,updatedAt="",syncAt=""){if(!account)return;try{localStorage.setItem(boardMetaKey(account),JSON.stringify({serverCheckedAt:Date.now(),serverUpdatedAt:String(updatedAt||""),serverSyncAt:String(syncAt||"")}))}catch{}}
function accountKey(memberId=""){return (requestedNotificationAccount()||memberId||currentStoredInsightAccount()?.noteId||"").toLowerCase()}
function hasFreshBoard(account:string){try{return isFreshInsightView(JSON.parse(localStorage.getItem(boardMetaKey(account))||"null")?.serverCheckedAt)}catch{return false}}
function boardRow(r:Row){return r.meta?.noise_reason!=="non-notification-api-capture"&&r.notification_type!=="capture_noise"&&!(!r.target_url&&!r.meta?.kind&&/^(?:[\d,.万]+件){1,2}\d{1,2}月\d{1,2}日まで$/u.test(String(r.raw_text||"").replace(/\s+/g,"")))}
function notificationBoardOrder(a:Row,b:Row){return (Date.parse(b.captured_at)||0)-(Date.parse(a.captured_at)||0)||(Date.parse(b.occurred_at)||0)-(Date.parse(a.occurred_at)||0)||String(b.id||'').localeCompare(String(a.id||''))}
function readBoard(account:string):Row[]{if(!account)return[];const cached=NOTIFICATION_RECENT_ALL.get(account);if(cached)return cached.filter(boardRow).sort(notificationBoardOrder);try{const rows=JSON.parse(localStorage.getItem(`mumei-notification-board:${account}`)||"[]");if(Array.isArray(rows)){NOTIFICATION_RECENT_ALL.set(account,rows.filter(boardRow).sort(notificationBoardOrder));return rows.filter(boardRow).sort(notificationBoardOrder)}}catch{}return[]}
function retainBoard(account:string,rows:Row[]){if(!account||!rows.length)return readBoard(account);const map=new Map(readBoard(account).map(r=>[String(r.id||rowKey(r)),r]));for(const r of rows){const id=String(r.id||rowKey(r));map.set(id,keepIcon(r,map.get(id)))}const merged=[...map.values()].sort(notificationBoardOrder).slice(0,2000);NOTIFICATION_RECENT_ALL.set(account,merged);
 for(const [key,view] of NOTIFICATION_VIEW_CACHE){if(!key.startsWith(account+"|"))continue;if(key.split("|").length>5){NOTIFICATION_VIEW_CACHE.set(key,{...view,needsCheck:true});continue}const[,kind,day,page,status="all"]=key.split("|"),values=new Map(view.rows.map(r=>[String(r.id||rowKey(r)),r]));for(const r of rows){const id=String(r.id||rowKey(r));if(page!=="1"&&!values.has(id))continue;const match=boardRow(r)&&matchesHandling(r,status)&&(kind==="all"||displayType(r)===kind)&&(!day||new Date(r.occurred_at||r.captured_at).toLocaleDateString("sv-SE",{timeZone:"Asia/Tokyo"})===day);if(match)values.set(id,keepIcon(r,values.get(id)||map.get(id)));else values.delete(id)}NOTIFICATION_VIEW_CACHE.set(key,{...view,rows:[...values.values()].sort(notificationBoardOrder).slice(0,PAGE)})}
 try{const key=`mumei-notification-board:${account}`,value=JSON.stringify(merged);if(localStorage.getItem(key)!==value)localStorage.setItem(key,value)}catch{}return merged}
type RecentCheckpoint={watermark:string;known:string[];anchor:string};
const emptyRecentCheckpoint=():RecentCheckpoint=>({watermark:"",known:[],anchor:""});
function loadRecentCheckpoint(account:string,token:string,kind:string):RecentCheckpoint {
 const empty=emptyRecentCheckpoint();
 const saved=readSavedInsightView<RecentCheckpoint>(kind,{account,token})?.value;
 if(!saved||typeof saved.watermark!=="string"||!Number.isFinite(Date.parse(saved.watermark))||!saved.anchor||!Array.isArray(saved.known))return empty;
 try {
   const rows=JSON.parse(localStorage.getItem(`mumei-notification-board:${account}`)||"[]") as Row[];
   if(!Array.isArray(rows)||!rows.some(row=>String(row.id||rowKey(row))===saved.anchor))return empty;
 }catch{return empty}
 return saved;
}
function saveRecentCheckpoint(account:string,token:string,kind:string,prior:RecentCheckpoint,x:any,incoming:Row[]):RecentCheckpoint {
 const watermark=String(x.watermark||prior.watermark);
 const known=Array.isArray(x.recentKnown)?[...new Set<string>([...prior.known,...x.recentKnown.filter((key:unknown)=>typeof key==="string"&&/^[0-9a-f]{24}$/.test(key))])].slice(-300):prior.known;
 const anchor=incoming.length?String(incoming[0].id||rowKey(incoming[0])):prior.anchor;
 const next={watermark,known,anchor};
 if(anchor&&Number.isFinite(Date.parse(watermark))&&(watermark!==prior.watermark||known.join()!==prior.known.join()||anchor!==prior.anchor))writeSavedInsightView(kind,{account,token},next);
 return next;
}
function matchesHandling(r:Row,status:string){return status==="completed"?Boolean(r.confirmed):status==="pending"?!r.confirmed:true}
// A compact owner-only preview of already-synced notices, not another reader.
const LIVE_REACTION_NOTICES=new Set(["like","comment","reply","reply_self","reply_other","reply_unknown","comment_like"]);
const PERSONAL_FRESH_WINDOW=24*60*60*1000;
const PERSONAL_NOTICE_PAGE=300, PERSONAL_NOTICE_CACHE=2000;
type PersonalFilter={enabled:boolean;ids:string[];names:Record<string,string>};
function capturedActorId(row:Row){return noteId(row.action_actor_url||(!String(row.actor_name||"").startsWith("追加先の運営者 @")?row.actor_url:""))}
// Display aliases can look up a saved name, but must not choose an action target.
function personalActionCreator(row:Row,selfId:string){
  const candidates=[row.action_actor_url,metaActor(row).url,magazineOperatorProfile(row),
    row.action_actor_url===undefined&&!String(row.actor_name||"").startsWith("追加先の運営者 @")?row.actor_url:null];
  for(const value of candidates){
    if(typeof value!=="string")continue;
    try{
      const u=new URL(value),match=u.pathname.match(/^\/([a-z0-9_-]{1,80})\/?$/i);
      if(u.origin!=="https://note.com"||u.username||u.password||!match)continue;
      const id=noteId(u.href);
      if(id)return id===selfId?"":"https://note.com/"+id;
    }catch{/* Old saved rows may contain incomplete actor URLs. */}
  }
  return "";
}
function namedActor(row:Row){
  const raw=canonical(row.raw_text).match(/^(.{1,120}?)\s*さん(?:他[\d,]+名)?(?:が|の|から|より|に|、)/u)?.[1]?.trim()||"";
  const valid=(name:string)=>name&&name!=="note通知"&&!/^追加先の運営者 @/.test(name)&&name.replace(/^@/,"").toLowerCase()!==capturedActorId(row)&&!/^@[a-z0-9_-]+$/i.test(name);
  const name=actorName(row).trim();
  return valid(raw)?raw:valid(name)?name:"";
}
function hiddenByPersonalFilter(row:Row, filter:PersonalFilter|null){
  if(displayType(row)!=="magazine_article_added"||!filter?.enabled)return false;
  const id=capturedActorId(row);
  if(id)return filter.ids.includes(id);
  const name=namedActor(row);
  return Boolean(name&&filter.ids.some(id=>filter.names[id]===name));
}
function personalFreshAt(row:Row){
  return Date.parse(row.occurred_at||row.captured_at||"");
}
function personalNoticeId(row:Row){
  const event=String(row.meta?.event_identity||"");
  return event.startsWith("notice:")?event:String(row.id||"");
}
function mergePersonalFresh(previous:Row[],incoming:Row[],now=Date.now()){
  const found=new Map<string,Row>();
  for(const row of [...previous,...incoming]){
    if(!boardRow(row)||row.meta?.source==="canonical-public-comments")continue;
    if(LIVE_REACTION_NOTICES.has(String(row.notification_type))||LIVE_REACTION_NOTICES.has(displayType(row)))continue;
    const id=personalNoticeId(row);
    const at=personalFreshAt(row);
    if(!id||!Number.isFinite(at)||at>now+60000)continue;
    found.set(id,row);
  }
  let joins=0;
  return [...found.values()].sort((a,b)=>personalFreshAt(b)-personalFreshAt(a)||notificationBoardOrder(a,b))
    .filter(row=>displayType(row)!=="magazine_join"||++joins<=300).slice(0,PERSONAL_NOTICE_CACHE);
}
function personalNoticeIcon(row:Row){
  try{
    const u=new URL(safeActorImage(row.actor_image_url));
    if(u.origin!=="https://assets.st-note.com"||u.username||u.password||!u.pathname.startsWith("/production/uploads/images/"))return "";
    u.search="";u.hash="";u.searchParams.set("width","80");
    return u.href;
  }catch{return ""}
}
function personalFreshHref(row:Row){
  for(const value of [row.meta?.article_url,row.target_url,row.source_url,row.actor_url]){
    if(typeof value!=="string"||!value)continue;
    try{const u=new URL(value);if(u.origin==="https://note.com"&&!u.username&&!u.password)return u.href}catch{}
  }
  return "";
}
function notificationRevision(r:Row){return JSON.stringify([r.notification_type,displayType(r),r.raw_text,r.actor_name,r.actor_url,r.action_actor_url,magazineOperatorProfile(r),r.target_url,r.target_title,r.source_url,r.occurred_at,r.captured_at,Boolean(r.confirmed),Boolean(r.favorite),r.favorite_creator_key,r.context_label,r.article_context,r.article_owner,r.membership_owner,r.meta?.classification_status,r.meta?.comment_body||r.comment_body||"",r.meta?.reply_body||r.reply_body||"",r.meta?.source==="canonical-public-comments"?r.meta?.body||"":"",r.meta?.comment_key||"",r.meta?.comment_author||r.comment_author||"",r.meta?.comment_body_source||"",r.meta?.comment_resolved_at||"",r.comment_identity?.articleKey,r.comment_identity?.commentKey,r.comment_identity?.url,r.meta?.comment_conversation])}
function filterBoard(account:string,kind:string,day:string,status="all"){
 const token=localStorage.getItem(INSIGHT_TOKEN_KEY)||"",verified=new Map<string,{row:Row;checkedAt:number}>();
 // A check of one page cannot verify unseen rows retained from a previous launch.
 for(const [key,view] of NOTIFICATION_VIEW_CACHE)if(key.startsWith(account+"|")&&view.token===token&&canRetainInsightView(view.cachedAt))for(const row of view.rows){const id=String(row.id||rowKey(row)),prior=verified.get(id);if(!prior||view.cachedAt>=prior.checkedAt)verified.set(id,{row,checkedAt:view.cachedAt})}
 return [...verified.values()].map(value=>value.row).filter(r=>matchesHandling(r,status)&&(kind==="all"||displayType(r)===kind)&&(!day||new Date(r.occurred_at||r.captured_at).toLocaleDateString("sv-SE",{timeZone:"Asia/Tokyo"})===day)).sort(notificationBoardOrder).slice(0,PAGE)
}


const CATS=[["all","すべて"],["creator_article_posted","記事投稿・更新"],["badge","バッジ獲得"],["purchase_message","購入記事のメッセージ"],["my_article_magazine_added","自分の記事追加"],["comment_like","コメント♡"],["reply_self","自分の記事返信"],["reply_other","相手の記事返信"],["reply_unknown","返信先確認待ち"],["magazine_follow","マガジンフォロー"],["magazine_article_added","マガジン記事追加"],["magazine_join","マガジン参加"],["membership_board","メンシプ掲示板"],["membership_board_reply","掲示板返信"],["membership_reaction_self","自分のメンシプ反応"],["membership_reaction_joined","参加中のメンシプ反応"],["membership_reaction_unknown","メンシプ所有者確認待ち"],["membership_article_added","メンシプ記事追加"],["membership_article_updated","メンシプ記事更新"],["membership_magazine_added","メンシプ特典マガジン追加"],["membership_started","メンシプ開始"],["membership_plan","プラン追加"],["membership_join","メンシプ参加"],["question_box_started","質問箱開始"],["store_started","お店をはじめました"],["question_answer","質問への回答"],["purchased_article_updated","購入した記事の更新"],["purchase","購入"],["tip","チップ・サポート"],["buzz","話題"],["rating","高評価"],["points","ポイント"],["quote","引用・紹介"],["image_used","画像の使用"],["other","その他・未分類"]] as const;
const LABEL:Record<string,string>=Object.fromEntries(CATS);
const CATEGORY_SECTIONS=["すべて","マガジン","メンシプ","コメント・交流","その他"] as const;
function sectionForCategory(id:string):typeof CATEGORY_SECTIONS[number]{
 if(id==="all")return"すべて";
 if(id.startsWith("magazine_")||id==="my_article_magazine_added")return"マガジン";
 if(id.startsWith("membership_"))return"メンシプ";
 if(["comment_like","reply_self","reply_other","reply_unknown","tip","quote","image_used"].includes(id))return"コメント・交流";
 return"その他";
}
const ICON_FALLBACK:Record<string,string>={like:"♥",comment_like:"♡",comment:"💬",reply_self:"↩",reply_other:"↩",reply:"↩",follow:"＋",creator_article_posted:"📝",store_started:"🛍",magazine_follow:"📚",my_article_magazine_added:"📚",magazine_article_added:"📚",magazine_join:"📚",membership_board:"📌",membership_board_reply:"↩",membership_reaction_self:"♥",membership_reaction_joined:"♥",membership_reaction:"♥",membership_started:"🚀",membership_plan:"＋",membership_join:"👤",question_box_started:"？",purchase:"🛒",tip:"🎁",buzz:"🔥",rating:"🏆",points:"P",quote:"↗",image_used:"🖼",other:"🔔"};

async function post(body:Record<string,unknown>,signal?:AbortSignal,expectedToken?:string){const token=localStorage.getItem(INSIGHT_TOKEN_KEY)||"";if(!token)throw new Error("INSIGHT_LOGIN_REQUIRED");if(expectedToken!==undefined&&token!==expectedToken)throw new Error("INSIGHT_ACCOUNT_CHANGED");const c=new AbortController(),timer=window.setTimeout(()=>c.abort(),45000);const abort=()=>c.abort();signal?.addEventListener("abort",abort,{once:true});try{const r=await fetchInsightResource(FEED,{method:"POST",headers:{"Content-Type":"application/json","X-Insight-Token":token},body:JSON.stringify(body),cache:"no-store",signal:c.signal},45_000);const p=await r.json().catch(()=>{throw Object.assign(new Error("通知の応答内容を確認できませんでした"),{status:r.status})});if(localStorage.getItem(INSIGHT_TOKEN_KEY)!==token)throw new Error("INSIGHT_ACCOUNT_CHANGED");if(r.status===402)throw new Error("INSIGHT保存先がSupabaseの利用制限中です（HTTP 402）");if(!r.ok||p?.ok!==true)throw Object.assign(new Error(p?.error||"INSIGHT_API_ERROR"),{status:r.status});if((!body.action||body.action==="recent")&&(!Array.isArray(p.rows)||!p.noteId||(!body.action&&(!Number.isFinite(Number(p.total))||Number(p.total)<0))))throw new Error("通知一覧の応答が不完全です");return p}finally{window.clearTimeout(timer);signal?.removeEventListener("abort",abort)}}
const notificationDateFormat=new Intl.DateTimeFormat("ja-JP",{timeZone:"Asia/Tokyo",year:"numeric",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
const date=(v:any)=>{if(!v)return"—";const d=new Date(String(v));return Number.isNaN(d.getTime())?"—":notificationDateFormat.format(d)};
const dayLabel=(v:string)=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(v))return"全期間";const[y,m,d]=v.split("-").map(Number);return`${y}/${m}/${d}`};
const canonical=(v:any)=>String(v||"").replace(/保完(?=\s|$)/g," ").replace(/\s+/g," ").replace(/\s(?:たった今|昨日|\d+\s*(?:秒|分|時間|日|週|か月|ヶ月|月|年)前)$/u,"").trim();
const short=(v:any,n=170)=>{const s=canonical(v);return s.length>n?s.slice(0,n-1)+"…":s};
function noteId(url:any){try{const id=new URL(String(url||"")).pathname.split("/").filter(Boolean)[0]||"";return new URL(String(url||"")).hostname==="note.com"&&/^[A-Za-z0-9_-]+$/.test(id)&&!["m","n","messages","settings","membership"].includes(id)?id.toLowerCase():""}catch{return""}}
function requestedNotificationAccount(){try{return String(new URLSearchParams(window.location.search).get("notificationAccount")||sessionStorage.getItem("mumei-insight-notification-account")||"").trim().replace(/^@/,"").toLowerCase()}catch{return""}}
function creatorTop(url:any,selfId=""){const id=noteId(url);return id&&id!==String(selfId||"").toLowerCase()?`https://note.com/${id}`:""}
function safeActorImage(v:any){const s=String(v||"");return s&&!/magazine_cover|ogp|cover|\/assets\/notices\/|notices\/icon_|icon_(?:comment|magazine|notification|notice)/i.test(s)?s:""}
function metaActor(r:Row){const xs=Array.isArray(r?.meta?.action_users)?r.meta.action_users:Array.isArray(r?.meta?.actionUsers)?r.meta.actionUsers:[],a=xs.find((x:any)=>x&&typeof x==="object")||null;if(!a)return{};const id=String(a.urlname||a.username||a.screen_name||"").replace(/^@/,""),url=String(a.url||a.profile_url||a.profileUrl||a.href||a.link||""),image=safeActorImage(a.user_profile_image_path||a.userProfileImagePath||a.profile_image_url||a.profileImageUrl||a.image_url||a.imageUrl||a.avatar_url||a.avatarUrl||a.icon_url||a.iconUrl),name=String(a.name||a.display_name||a.displayName||a.nickname||a.urlname||a.username||"");return{name:name||null,url:url||(id?("https://note.com/"+id):null),image:image||null}}

// A magazine permalink in this notification identifies its operator, even in
// saved pages from before action_actor_url was stored. Article URLs name the author.
function magazineOperatorProfile(row:Row):string|null {
  if (displayType(row)!=="my_article_magazine_added") return null;
  const meta=row.meta;
  for (const value of [meta?.magazine_url,meta?.magazineUrl,row.target_url,row.source_url,meta?.all_area_url,meta?.featured_area_url]) {
    if (typeof value!=="string" || !value.includes("/m/")) continue;
    try {
      const url=new URL(value);
      if (url.origin!=="https://note.com" || !/^\/[a-z0-9_-]+\/m\/m[0-9a-f]+\/?$/i.test(url.pathname)) continue;
      const handle=noteId(value);
      if (handle) return "https://note.com/"+handle;
    } catch { /* Older records can contain partial links. */ }
  }
  return null;
}

function richness(r:Row){let n=0;if(r.actor_url)n+=8;if(safeActorImage(r.actor_image_url))n+=8;else if(r.actor_image_url)n+=1;if(r.target_url)n+=4;if(r.occurred_at)n+=2;if(r.target_title)n+=1;return n}
function mergePair(a:Row,b:Row){const p=richness(b)>richness(a)?b:a,o=p===b?a:b,pi=safeActorImage(p.actor_image_url)||safeActorImage(o.actor_image_url)||null;return{...o,...p,actor_name:p.actor_name||o.actor_name||null,actor_url:p.actor_url||o.actor_url||null,actor_image_url:pi,target_url:p.target_url||o.target_url||null,target_title:p.target_title||o.target_title||null,source_url:p.source_url||o.source_url||null,occurred_at:p.occurred_at||o.occurred_at||null,captured_at:(Date.parse(p.captured_at)||0)>=(Date.parse(o.captured_at)||0)?p.captured_at||o.captured_at||null:o.captured_at}}
function mergeActorIdentity(r:Row,known:Row):Row{return{...r,actor_name:r.actor_name||known.actor_name||null,actor_url:r.actor_url||known.actor_url||null,actor_image_url:safeActorImage(r.actor_image_url)||safeActorImage(known.actor_image_url)||null}}
function mergeMagazineJoinRows(rows:Row[]){const out:Row[]=[],map=new Map<string,number>();for(const r of rows){if(String(r.notification_type||"")!=="magazine_join"){out.push(r);continue}const day=String(r.captured_at||r.occurred_at||"").slice(0,10),k=`magazine_join|${canonical(r.raw_text)}|${day}`;const i=map.get(k);if(i==null){map.set(k,out.length);out.push(r)}else out[i]=mergePair(out[i],r)}return out}
function actorStem(r:Row){const raw=canonical(r.raw_text),type=String(r.notification_type||"");if(type==="my_article_magazine_added"){const end=raw.indexOf("に追加されました");return end>=0?raw.slice(0,end+8):""}if(type==="reply"){const token="さんがあなたのコメントに返信しました",end=raw.indexOf(token);return end>=0?raw.slice(0,end+token.length):""}if(type==="comment"){const token="さんがあなたの記事にコメントしました",end=raw.indexOf(token);return end>=0?raw.slice(0,end+token.length):""}return""}
function eventMs(r:Row){return Date.parse(String(r.captured_at||r.occurred_at||""))||0}
function savedCommentText(row:Row){for(const value of [row.meta?.comment_body,row.meta?.reply_body,row.comment_body,row.reply_body,row.meta?.source==="canonical-public-comments"?row.meta.body:""]){if(typeof value==="string"&&value.trim()&&!/^(?:削除済み|削除されたコメント|このコメントは削除されました[。.]?|\[deleted\]|\[removed\])$/i.test(value.trim()))return value}return ""}
function savedCommentLocator(row:Row){
 const articles=new Set<string>(),comments=new Set<string>();
 for(const value of [row.comment_identity?.articleKey,row.meta?.article_key,row.meta?.articleKey])if(value)articles.add(String(value));
 for(const value of [row.comment_identity?.commentKey,row.meta?.comment_key,row.meta?.commentKey,row.comment_key])if(value)comments.add(String(value));
 for(const value of [row.comment_identity?.url,row.target_url,row.source_url,row.meta?.all_area_url,row.meta?.featured_area_url]){const url=String(value||""),article=url.match(/^https:\/\/note\.com\/[^/?#]+\/n\/([^/?#]+)(?:[?#]|$)/i);if(article){articles.add(article[1]);const comment=url.match(/[?&]c=([^&#]+)/);if(comment)comments.add(comment[1])}}
 return {articles:[...articles],comments:[...comments]};
}
function retainComment(row:Row,prior?:Row):Row{
 if(!prior||!row.id||String(row.id)!==String(prior.id)||row.member_id&&prior.member_id&&row.member_id!==prior.member_id)return row;
 const current=savedCommentLocator(row),previousLocator=savedCommentLocator(prior);
 if(previousLocator.articles.length&&row.target_url&&String(row.target_url)!==String(prior.target_url||"")&&!/^https:\/\/note\.com\/[^/?#]+\/n\/[^/?#]+(?:[?#]|$)/i.test(String(row.target_url)))return row;
 for(const field of ["articles","comments"] as const){if(current[field].length>1||previousLocator[field].length>1||current[field].length&&previousLocator[field].length&&current[field][0]!==previousLocator[field][0])return row}
 const body=savedCommentText(row),previous=savedCommentText(prior);let next=row;
 if(!body&&previous){const meta={...row.meta};for(const field of ["comment_body","reply_body","comment_key","comment_author","comment_body_source","comment_resolved_at"])if(prior.meta?.[field])meta[field]=prior.meta[field];meta.comment_body=previous;next={...row,comment_body:previous,meta,comment_identity:row.comment_identity||prior.comment_identity}}
 const conversation=prior.meta?.comment_conversation,incoming=row.meta?.comment_conversation;
 const target=current.comments[0],sameTarget=Boolean(target&&target===previousLocator.comments[0]);
 const rootedDowngrade=conversation?.threadKey&&!incoming?.threadKey&&sameTarget&&conversation.articleKey===incoming?.articleKey&&commentConversation(conversation,conversation.articleKey,target)&&Array.isArray(incoming?.messages)&&incoming.messages.every((m:any)=>m.commentKey===target);
 if(conversation&&(!incoming||rootedDowngrade))next={...next,meta:{...next.meta,comment_conversation:conversation}};
 else if(conversation&&incoming&&conversation.articleKey===incoming.articleKey&&conversation.threadKey===incoming.threadKey&&Array.isArray(conversation.messages)&&Array.isArray(incoming.messages)){
 const messages=new Map<string,any>(conversation.messages.map((m:any)=>[m.commentKey,m]));for(const m of incoming.messages){const previous=messages.get(m.commentKey);messages.set(m.commentKey,{...previous,...m,body:savedCommentText({comment_body:m.body})||previous?.body||""})}next={...next,meta:{...next.meta,comment_conversation:{...incoming,messages:[...messages.values()]}}};
 }
 return next;
}
function keepIcon(row:Row,prior?:Row):Row{const retained=retainComment(row,prior);if(!prior||row.actor_url&&prior.actor_url&&row.actor_url!==prior.actor_url)return retained;return{...retained,actor_image_url:safeActorImage(row.actor_image_url)||safeActorImage(prior.actor_image_url)||null}}
function retainEnrichedIcons(account:string,enriched:Row[]){const icons=new Map(enriched.map(row=>[String(row.id||rowKey(row)),row])),changes:Row[]=[];for(const row of readBoard(account)){const updated=keepIcon(row,icons.get(String(row.id||rowKey(row))));if(updated.actor_image_url!==row.actor_image_url)changes.push(updated)}if(changes.length)retainBoard(account,changes)}
function repairActorRows(rows:Row[]){
 // The display may recover a missing profile from similar notifications below.
 // Only an actor identified in this notification can be selected for an action.
 const work:Row[]=rows.map((r:Row):Row=>{
   const m=metaActor(r), actor=r.actor_url||m.url, operator=actor ? null : magazineOperatorProfile(r);
   return {...r,action_actor_url:actor||operator,actor_name:r.actor_name||m.name||(operator ? "追加先の運営者 @"+noteId(operator) : null),actor_url:actor||operator,actor_image_url:safeActorImage(r.actor_image_url)||m.image||null};
 });const alias=new Map<string,Row>();for(const r of work){const name=canonical(r.actor_name).toLowerCase();if(name&&r.actor_url){const prev=alias.get(name);if(!prev||richness(r)>richness(prev))alias.set(name,r)}}for(let i=0;i<work.length;i++){let r:Row=work[i];if(displayType(r)==="my_article_magazine_added")continue;const type=String(r.notification_type||"");if(["buzz","quote","image_used"].includes(type)&&!r.actor_url){const id=noteId(r.target_url);if(id)r={...r,actor_url:`https://note.com/${id}`,actor_name:r.actor_name||`@${id}`}}const name=canonical(r.actor_name).toLowerCase(),known=name?alias.get(name):null;if(known)r=mergeActorIdentity(r,known);const stem=actorStem(r),at=eventMs(r);if(stem){let best:Row|null=null,bestGap=Infinity;for(let j=0;j<work.length;j++){if(i===j)continue;const q=work[j];if(String(q.notification_type||"")!==type||actorStem(q)!==stem)continue;const gap=Math.abs(at-eventMs(q));if(gap<=180000&&gap<bestGap&&(q.actor_url||q.target_url||safeActorImage(q.actor_image_url))){best=q;bestGap=gap}}if(best)r=mergeActorIdentity(r,best)}if(["buzz","quote","image_used"].includes(type)&&!r.actor_url){const id=noteId(r.target_url);if(id)r={...r,actor_url:`https://note.com/${id}`,actor_name:r.actor_name||`@${id}`}}work[i]=r}return work}
async function enrich(rows:Row[]):Promise<Row[]>{
  if(typeof document!=="undefined"&&document.documentElement.dataset.insightLowData==="1")return rows;
  // Prime the top of the list promptly. Further rows use the same resolver
  // when their avatar approaches the viewport, including on a restored scroll.
  const initial = typeof window !== "undefined" && window.IntersectionObserver ? rows.slice(0, 8) : rows;
  const ids=[...new Set(initial.filter(r=>!safeActorImage(r.actor_image_url)).map(r=>noteId(r.actor_url)).filter(Boolean))];
  const m=await resolveCreatorIcons(ids);
  return rows.map(r=>({...r,actor_image_url:safeActorImage(r.actor_image_url)||m.get(noteId(r.actor_url))||null}));
}
function actorName(r:Row){if(r.actor_name)return r.meta?.classification_status==="insufficient_evidence"?String(r.actor_name).replace(/(?:たった今|昨日|\d+\s*(?:秒|分|時間|日|週|か月|ヶ月|月|年)前)$/u,"").trim():String(r.actor_name);const m=canonical(r.raw_text).match(/^(.{1,120}?)\s*さん(?:他\d+名)?(?:が|の|から|より|に)/u);return m?.[1]?.trim()||"note通知"}
function displayType(r:Row){return String(r.display_category||r.notification_type||"other")}
function context(r:Row){if(r.context_label)return String(r.context_label);const u=String(r.target_url||r.source_url||"");const id=noteId(u);if(/\/n\//.test(u))return id?`@${id}の記事`:"記事";if(/\/m\//.test(u))return"マガジン";if(/\/membership/.test(u))return"メンシプ";return""}
function presentation(r:Row){const raw=canonical(r.raw_text),type=displayType(r),ctx=context(r);if(type==="other"&&r.meta?.classification_status==="insufficient_evidence")return{title:"通知本文が保存されていません",subject:"旧読込の人物名・時刻のみ",detail:"保存済み履歴では種別を特定できません。原記録は保持しています。"};if(type==="magazine_article_added"){const m=raw.match(/^(.+?)さん(?:他(\d+)名)?が\s*(.+?)\s*に新しい記事を(\d+)本追加しました\s*(.*)$/u);if(m)return{title:`新しい記事を${m[4]}本追加`,subject:m[3],detail:short(m[5]||"",120)}}if(type==="my_article_magazine_added")return{title:"自分の記事がマガジンに追加",subject:r.target_title||ctx||"追加先マガジン",detail:short(raw,130)};if(type==="creator_article_posted")return{title:/記事を更新しました/u.test(raw)?"記事更新":"記事投稿",subject:r.target_title||actorName(r),detail:short(raw,140)};if(type==="follow")return{title:"人物フォロー",subject:actorName(r),detail:short(raw,130)};if(type==="comment_like")return{title:"コメントに♡",subject:ctx||r.target_title||"コメントへのリアクション",detail:short(raw,150)};if(type==="comment")return{title:"コメント",subject:ctx||r.target_title||"記事へのコメント",detail:short(raw,150)};if(type==="reply_self")return{title:"自分の記事返信",subject:ctx||r.target_title||"自分の記事のコメントへの返信",detail:short(raw,150)};if(type==="reply_other")return{title:"相手の記事返信",subject:ctx||r.target_title||"相手の記事で自分のコメントへの返信",detail:short(raw,150)};if(type==="membership_board_reply")return{title:"メンシプ掲示板返信",subject:r.target_title||"メンシプ掲示板",detail:short(raw,150)};if(type==="membership_board")return{title:"メンシプ掲示板",subject:r.target_title||"掲示板への投稿",detail:short(raw,150)};if(type==="membership_reaction_self")return{title:"自分のメンシプ反応",subject:actorName(r),detail:short(raw,150)};if(type==="membership_reaction_joined")return{title:"参加中のメンシプ反応",subject:actorName(r),detail:short(raw,150)};if(type==="membership_join")return{title:"メンシプ参加",subject:actorName(r),detail:short(raw,150)};if(type==="membership_started")return{title:"メンバーシップ開始",subject:r.target_title||actorName(r),detail:short(raw,130)};if(type==="tip")return{title:"チップ・サポート",subject:ctx||r.target_title||actorName(r),detail:short(raw,150)};return{title:LABEL[type]||"通知",subject:ctx||r.target_title||"",detail:short(raw,160)}}
function href(r:Row){return String(r.target_url||r.source_url||r.actor_url||"")}
function targetLabel(r:Row){const u=String(r.target_url||"");if(/\/membership/.test(u))return"メンシプを開く ↗";if(/\/m\//.test(u))return"対象マガジン ↗";if(/\/n\//.test(u))return"対象記事 ↗";return u?"対象ページ ↗":r.actor_url?"相手ページ ↗":""}
function rowKey(r:Row){return`${displayType(r)}|${canonical(r.raw_text)}|${String(r.actor_url||"").split("?")[0]}|${String(r.occurred_at||"")}`}
function Avatar({row,selfId}:{row:Row;selfId:string}){
 const name=actorName(row),top=creatorTop(row.actor_url,selfId),image=safeActorImage(row.actor_image_url),visual=creatorNoteId(row)||image?<CreatorAvatar person={{...row,actor_image_url:image}} name={name} className="minf-avatar"/>:<span className="minf-avatar fallback" aria-label={name}>{ICON_FALLBACK[displayType(row)]||([...(name||"")][0]||"🔔")}</span>;
 const creator=row.action_actor_url || metaActor(row).url || magazineOperatorProfile(row);
 const type=displayType(row),target=href(row);
 const article=type!=="my_article_magazine_added" && (creator || type==="creator_article_posted")
   ? row.meta?.article_url || row.comment_identity?.url || row.meta?.article_key || target : null;
 return <OwnerNoteActions creator={creator} creatorName={name} article={article}
   articleTitle={row.meta?.article_title || (/\/n\//.test(target) ? row.target_title : undefined)}
   fallbackHref={top}>{visual}</OwnerNoteActions>;
}

export function NotificationFormatAlerts({ownerSession=false}:{ownerSession?:boolean}){
 const[alerts,setAlerts]=useState<Row[]>([]),[error,setError]=useState(""),[busy,setBusy]=useState("");
 const live=useRef(true);
 async function request(action="list",kind=""){
  const token=localStorage.getItem(ownerSession?"mumei-unified-owner-token":INSIGHT_TOKEN_KEY)||"";if(!token)return;
  try{const r=await fetchInsightResource(FEED.replace("feed-final","format-reviews"),{method:"POST",headers:{"Content-Type":"application/json",[ownerSession?"X-Owner-Token":"X-Insight-Token"]:token},body:JSON.stringify({action,kind}),cache:"no-store"});const p=await r.json();if(!r.ok||!p.ok)throw new Error("分類案内を確認できません");if(live.current){setAlerts(p.alerts||[]);setError("")}}catch(e){if(live.current)setError(e instanceof Error?e.message:String(e))}finally{if(live.current)setBusy("")}
 }
 useEffect(()=>{live.current=true;void request();const refresh=()=>{if(document.visibilityState!=="hidden")void request()},timer=window.setInterval(refresh,300000);window.addEventListener("focus",refresh);window.addEventListener("mumei-notification-classified",refresh);return()=>{live.current=false;window.clearInterval(timer);window.removeEventListener("focus",refresh);window.removeEventListener("mumei-notification-classified",refresh)}},[ownerSession]);
 if(!alerts.length&&!error)return null;
 return <details className="minf-owner-formats" aria-label="運営者向け分類案内"><summary>運営者用：未対応の通知形式 {alerts.length}種類</summary><small>全参加者の新しい通知形式を集約しています。ルールの対応後、保存済み通知も自動で再分類します。</small>{error?<p role="status">{error}</p>:null}{alerts.map(a=><div className="minf-category-alert" key={a.kind}><span>{a.read_at?"既読":"● 未読"} · {a.kind}</span><small>{Number(a.notification_count||0)}件をその他に保存済み</small><button disabled={Boolean(busy)} onClick={()=>{setBusy(a.kind);void request(a.read_at?"unread":"read",a.kind)}}>{busy===a.kind?"保存中…":a.read_at?"未読に戻す":"既読にする"}</button></div>)}</details>
}


type ArchiveActionPage={month:string;page:number};
type ArchiveActionContext={pageRef:ArchiveActionPage;token:string};
type SavePhase="pending"|"saved"|"rollback";
function NotificationCompletion({row,archive,onSaved,onError=()=>{}}:{row:Row;archive?:ArchiveActionContext;onSaved:(row:Row,phase?:SavePhase)=>void;onError?:(message:string)=>void}){
 const[busy,setBusy]=useState(false),[failure,setFailure]=useState("");
 function toggle(){const token=localStorage.getItem(INSIGHT_TOKEN_KEY),key=`${token}|notification|${row.id}`,before=Boolean(pendingCompletion(key)??row.confirmed),completed=!before;flushSync(()=>{setBusy(true);setFailure("");onSaved({id:row.id,confirmed:completed},"pending")});queueCompletion(key,Boolean(row.confirmed),completed,
  value=>post({action:"completion",id:row.id,completed:value,...(archive?{archive:archive.pageRef}:{})},undefined,archive?.token),
  ()=>localStorage.getItem(INSIGHT_TOKEN_KEY)===token,
  (value,failed)=>{onSaved({id:row.id,confirmed:value},"saved");setBusy(false);if(failed){const message="保存できなかったため、未保存の変更を元に戻しました。";setFailure(message);onError(message)}});}

 return <div className="minf-completion"><button className={busy?"is-saving is-flashing":""} aria-pressed={Boolean(row.confirmed)} aria-busy={busy} aria-label={row.confirmed?"未対応に戻す":"対応済みにする"} title={row.confirmed?"未対応に戻す":"対応済みにする"} onClick={()=>toggle()}>{row.confirmed?"✓ 対応済み":"対応済み"}</button>{failure?<small role="alert">{failure}</small>:null}</div>
}
function NotificationFavorite({row,archive,onSaved,onError}:{row:Row;archive?:ArchiveActionContext;onSaved:(row:Row,phase?:SavePhase)=>void;onError:(message:string)=>void}){
 const[busy,setBusy]=useState(false);
 if(!noteId(row.actor_url))return null;
 async function toggle(){if(busy||row.favorite_pending)return;const token=localStorage.getItem(INSIGHT_TOKEN_KEY),before=Boolean(row.favorite),favorite=!before;setBusy(true);onSaved({id:row.id,favorite},"pending");try{const x=await post({action:"favorite_toggle",id:row.id,favorite,...(archive?{archive:archive.pageRef}:{})},undefined,archive?.token);if(localStorage.getItem(INSIGHT_TOKEN_KEY)===token){onSaved({id:row.id,favorite:x.favorite,favorite_creator_key:x.creatorKey},"saved");window.dispatchEvent(new Event("mumei-insight-favorites-changed"))}}catch{if(localStorage.getItem(INSIGHT_TOKEN_KEY)===token){onSaved({id:row.id,favorite:before},"rollback");onError("お気に入りを保存できなかったため元に戻しました。")}}finally{setBusy(false)}}
 return <button className={`minf-star ${row.favorite?"active":""} ${busy?"is-flashing":""}`} aria-pressed={Boolean(row.favorite)} aria-label={row.favorite?"お気に入り解除":"お気に入り登録"} aria-busy={busy||Boolean(row.favorite_pending)} disabled={busy||Boolean(row.favorite_pending)} onClick={()=>void toggle()}>{row.favorite?"★":"☆"}</button>
}
function commentConversation(value:any,articleKey:string,commentKey:string){
 if(!value||!articleKey||value.articleKey!==articleKey||!Array.isArray(value.messages))return null;
 const seen=new Set<string>(),messages=value.messages.filter((m:any)=>m&&typeof m.commentKey==="string"&&typeof m.body==="string"&&savedCommentText({comment_body:m.body})&&!seen.has(m.commentKey)&&(seen.add(m.commentKey),true));
 if(!messages.some((m:any)=>m.commentKey===commentKey))return null;
 const root=String(value.threadKey||"");
 if(root&&messages.some((m:any)=>m.commentKey===root&&m.parentKey!==null))return null;
 // Multiple messages need explicit parent links to the same proven root, never actor matching.
 const linked=new Set(root?[root]:[commentKey]);for(let n=0;n<messages.length;n++)for(const m of messages)if(m.parentKey&&linked.has(m.parentKey))linked.add(m.commentKey);
 const safe=messages.filter((m:any)=>root?linked.has(m.commentKey)&&(m.commentKey!==root||m.parentKey===null):m.commentKey===commentKey);
 if(!safe.some((m:any)=>m.commentKey===commentKey))return null;
 return {...value,messages:safe.sort((a:any,b:any)=>(Date.parse(a.occurredAt)||0)-(Date.parse(b.occurredAt)||0)||a.commentKey.localeCompare(b.commentKey))};
}
function NotificationComment({row,onSaved}:{row:Row;onSaved:(row:Row)=>void}){
 const identity=row.comment_identity,key=String(identity?.commentKey||row.meta?.comment_key||""),liked=row.notification_type==="comment_like",board=["membership_board","membership_board_reply"].includes(String(row.display_category||row.notification_type)),reply=row.notification_type==="reply"||String(row.display_category||row.notification_type)==="membership_board_reply";
 const token=localStorage.getItem(INSIGHT_TOKEN_KEY)||"",supplied=savedCommentText(row),suppliedConversation=commentConversation(row.meta?.comment_conversation,String(identity?.articleKey||row.meta?.comment_conversation?.articleKey||""),key);
 const locator=JSON.stringify([token,row.member_id||"",row.id,identity?.articleKey||"",identity?.commentKey||"",identity?.url||"",row.comment_key||"",row.meta?.comment_key||"",row.target_url||"",row.source_url||"",row.meta?.all_area_url||"",row.meta?.featured_area_url||""]);
 const[state,setState]=useState({locator,body:supplied,conversation:suppliedConversation,busy:false,message:"",missing:false,attempted:false}),details=useRef<HTMLDetailsElement|null>(null),currentLocator=useRef(locator),request=useRef<{seq:number;controller:AbortController|null}>({seq:0,controller:null});currentLocator.current=locator;
 const same=state.locator===locator,body=supplied||(same?state.body:""),conversation=suppliedConversation||(same?state.conversation:null),busy=same&&state.busy,message=same?state.message:"",missing=same&&state.missing;
 useEffect(()=>{
  request.current.seq++;request.current.controller?.abort();request.current.controller=null;
  setState(previous=>({locator,body:supplied||(previous.locator===locator?previous.body:""),conversation:suppliedConversation||(previous.locator===locator?previous.conversation:null),busy:false,message:previous.locator===locator?previous.message:"",missing:previous.locator===locator&&previous.missing,attempted:previous.locator===locator&&previous.attempted}));
  if(details.current?.open&&!body)void resolve();
  return()=>{request.current.seq++;request.current.controller?.abort();request.current.controller=null};
 },[locator,supplied]);
 async function resolve(explicit=false){
  if((!explicit&&(body||same&&state.attempted))||missing||request.current.controller||!token||token!==(localStorage.getItem(INSIGHT_TOKEN_KEY)||""))return;
  const controller=new AbortController(),seq=++request.current.seq;request.current.controller=controller;
  const valid=()=>seq===request.current.seq&&!controller.signal.aborted&&currentLocator.current===locator&&token===(localStorage.getItem(INSIGHT_TOKEN_KEY)||"");
  setState(previous=>valid()?{locator,body,conversation,busy:true,message:"",missing:false,attempted:true}:previous);
  try{
   const x=await post({action:"comment_detail",id:row.id,includeConversation:explicit,...(explicit&&conversation?{refreshConversation:true}:{})},controller.signal);if(!valid())return;
   const text=savedCommentText({comment_body:x.body})||body,thread=commentConversation(x.conversation,String(x.articleKey||identity?.articleKey||""),String(x.commentKey||key))||conversation;
   const message=x.status==="missing_id"?(board?"掲示板の本文はまだ取得・保存されていません。対象掲示板から確認できます。":"この旧通知には対象コメントIDが保存されていないため、会話を特定できません。保存済みの本文は保持しています。"):
    !x.body?"対象本文を取得できませんでした。保存済みの内容は保持しています。":x.persisted===false?"本文は表示中ですが、保存を確認できていません。":"";
   setState(previous=>valid()?{locator,body:text,conversation:thread,busy:false,message,missing:x.status==="missing_id",attempted:true}:previous);
   if(text||thread)onSaved({id:row.id,comment_body:text,...(x.articleKey&&x.commentKey?{comment_identity:{articleKey:x.articleKey,commentKey:x.commentKey,url:x.url}}:{}),meta:{...(text?{comment_body:text}:{}),...(x.commentKey?{comment_key:x.commentKey}:{}),...(x.author?{comment_author:x.author}:{}),...(thread?{comment_conversation:thread}:{}),...(x.commentKey&&savedCommentText({comment_body:x.body})?{comment_body_source:"exact-comment-id"}:{})}});
  }catch{if(valid())setState(previous=>valid()?{...previous,busy:false,message:"会話を取得できませんでした。保存済みの内容は保持しています。"}:previous)}
  finally{if(request.current.controller===controller)request.current.controller=null;if(valid())setState(previous=>valid()?{...previous,busy:false}:previous)}
 }
 const messages=conversation?.messages?.length?conversation.messages:body?[{commentKey:key||String(row.id),body,author:row.meta?.comment_author||null,isSelf:false,occurredAt:null}]:[];
 return <details ref={details} className="minf-comment-context" onToggle={e=>{if(e.currentTarget.open)void resolve()}}><summary>{liked?"スキされたコメント本文":reply?"返信本文・会話":board?"掲示板本文":"コメント本文・会話"}{key?` · ${key}`:""}</summary><div>
 {messages.length?<><ol className="minf-conversation" aria-label="保存したコメントの会話">{messages.map((m:any)=><li key={m.commentKey} className={m.isSelf?"minf-message self":"minf-message other"}><small>{m.isSelf?"自分":m.author||"投稿者未確認"}{m.occurredAt?` · ${new Date(m.occurredAt).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo"})}`:""}</small><p>{m.body}</p></li>)}</ol><small>取得・保存できた範囲の履歴です。{messages.length===1?"会話全体はまだ確認できていません。":""}</small></>:null}
 {busy?<p role="status" aria-busy="true">本文を照合中…</p>:null}{message?<p role="status">{message}</p>:!messages.length&&!busy?<p>本文を読み込みます。</p>:null}
 {identity?.url||board&&href(row)?<a href={identity?.url||href(row)} target="_blank" rel="noreferrer">{board?"対象掲示板 ↗":"対象コメント ↗"}</a>:null}
 {!busy&&!missing?<button onClick={()=>void resolve(true)}>{conversation?"新しい返信を確認":body?"会話を確認":"本文を再読込"}</button>:null}</div></details>
}

export function MemberInsightNotificationsFinal({revision=0,noteId:memberNoteId="",primaryInbox=false,connectionHref=""}:{revision?:number;noteId?:string;primaryInbox?:boolean;connectionHref?:string}){
  const account=accountKey(memberNoteId),sessionToken=localStorage.getItem(INSIGHT_TOKEN_KEY)||"",selectionKey=`${account}|${sessionToken}`;
  const[initial]=useState(()=>{
    const saved=savedNotificationView(account,sessionToken),selection:NotificationSelection=NOTIFICATION_SELECTION_CACHE.get(selectionKey)||saved?.value.selection||{kind:"all",handlingStatus:"all",selectedDay:"",page:1},cached=NOTIFICATION_VIEW_CACHE.get(`${account}|${selection.kind}|${selection.selectedDay}|${selection.page}|${selection.handlingStatus}${notificationQueryKey(selection.query)}`),usable=cached?.token===sessionToken&&cached.complete&&canRetainInsightView(cached.cachedAt)?cached:undefined,matchingSaved=saved&&selectionId(saved.value.selection)===selectionId(selection)?saved:null;
    return{selection,cached:usable,saved:matchingSaved,rows:usable?.rows||matchingSaved?.value.rows||[]};
  });
  const [search,setSearch]=useState({scope:selectionKey,text:initial.selection.query||""}),[personalSearch,setPersonalSearch]=useState({scope:selectionKey,text:""});
  const query=search.scope===selectionKey?search.text:"",personalQuery=personalSearch.scope===selectionKey?personalSearch.text:"";
  const queryKey=notificationQueryKey(query);
  const initialView=initial.cached||initial.saved?.value;
  const[rows,setRows]=useState<Row[]>(initial.rows),[kind,setKind]=useState(initial.selection.kind),[handlingStatus,setHandlingStatus]=useState(initial.selection.handlingStatus),[statusCounts,setStatusCounts]=useState<Record<string,number>>(initialView?.statusCounts||{}),[selectedDay,setSelectedDay]=useState(initial.selection.selectedDay),[page,setPage]=useState(initial.selection.page),[total,setTotal]=useState(initialView?.total??initial.rows.length),[loading,setLoading]=useState(!initialView),[error,setError]=useState(""),[updatedAt,setUpdatedAt]=useState<string>(initialView?.updatedAt||""),[checkedAt,setCheckedAt]=useState<Date|null>(null),[syncAt,setSyncAt]=useState<string>(initialView?.syncAt||"");
  const[pendingRows,setPendingRows]=useState(0),pendingIds=useRef(new Set<string>());
  const ownerNoticeLayout=account==="ss_yr"&&String(memberNoteId||"").toLowerCase()==="ss_yr"&&Boolean(sessionToken);
  const ownerInbox=ownerNoticeLayout&&primaryInbox;
  const [personalPage,setPersonalPage]=useState(1);
  const [personalOpen,setPersonalOpen]=useState(primaryInbox);
  const [inboxStatus,setInboxStatus]=useState({checking:false,checkedAt:0,latestSavedAt:0,error:""});
  const inboxRequest=useRef<{controller:AbortController|null;queued:boolean;queuedForce:boolean;checkpoint:RecentCheckpoint|null}>({controller:null,queued:false,queuedForce:false,checkpoint:null});
  // Without a userscript bridge only show unfiltered magazine additions that
  // the signed-in INSIGHT server read has actually verified in this session.
  const verifiedInbox=useRef<{scope:string;ids:Set<string>}>({scope:selectionKey,ids:new Set()});
  function rememberInboxServer(incoming:Row[],replace=false){
    if(!ownerInbox||localStorage.getItem(INSIGHT_TOKEN_KEY)!==sessionToken)return;
    const previous=verifiedInbox.current,ids=replace||previous.scope!==selectionKey?new Set<string>():new Set(previous.ids);
    for(const row of incoming){const id=personalNoticeId(row);if(id){ids.delete(id);ids.add(id)}}
    verifiedInbox.current={scope:selectionKey,ids:new Set([...ids].slice(-PERSONAL_NOTICE_CACHE))};
    const latest=incoming.reduce((max,row)=>Math.max(max,Date.parse(row.captured_at||"")||0),0);
    setInboxStatus(v=>({...v,checkedAt:Date.now(),latestSavedAt:replace?latest:Math.max(v.latestSavedAt,latest),error:""}));
  }
  const recentStart=useRef(0),listStart=useRef(0),rawPage=useRef<{key:string;rows:Row[]}|null>(null);
  const personalScroll=useRef<HTMLOListElement>(null),personalFilterRef=useRef("");
  const [personalFilter,setPersonalFilter]=useState<{scope:string;value:PersonalFilter}|null>(null);
  const [personalPeople,setPersonalPeople]=useState<{scope:string;values:Map<string,{name:string;image:string}>}>({scope:"",values:new Map()});
  const [personalFresh,setPersonalFresh]=useState<{scope:string;rows:Row[]}>({scope:"",rows:[]});
  function rememberPersonalFresh(incoming:Row[],token:string){
    if(account!=="ss_yr"||memberNoteId.toLowerCase()!=="ss_yr"||!token||token!==sessionToken)return;
    setPersonalPeople(state=>{
      const before=state.scope===selectionKey?state.values:new Map<string,{name:string;image:string}>();
      const next=new Map(before);let changed=state.scope!==selectionKey;
      for(const row of incoming){
        const id=capturedActorId(row);if(!id)continue;
        const prior=next.get(id),name=prior?.name||namedActor(row),image=prior?.image||personalNoticeIcon(row);
        if((name||image)&&(name!==prior?.name||image!==prior?.image)){next.set(id,{name,image});changed=true}
      }
      return changed?{scope:selectionKey,values:next}:state;
    });
    setPersonalFresh(state=>{
      const before=state.scope===selectionKey?state.rows:[];
      const next=mergePersonalFresh(before,incoming);
      if(state.scope===selectionKey&&next.length===before.length&&next.every((row,i)=>notificationRevision(row)===notificationRevision(before[i])&&row.actor_image_url===before[i].actor_image_url))return state;
      return {scope:selectionKey,rows:next};
    });
  }
  const[visibleSelection,setVisibleSelection]=useState(initialView?selectionId(initial.selection):""),[visibleOwner,setVisibleOwner]=useState(selectionKey),[savedDisplayAt,setSavedDisplayAt]=useState(initial.cached?0:initial.saved?.savedAt||0);
  const [historyOpen, setHistoryOpen] = useState(!primaryInbox);
  const historyToggle = useRef<HTMLButtonElement>(null);
  const historyHeading = useRef<HTMLHeadingElement>(null);
  const historyJump = useRef(false);
  useEffect(()=>{
    if(!historyOpen||!historyJump.current)return;
    historyJump.current=false;
    historyHeading.current?.focus();
    historyHeading.current?.scrollIntoView?.({block:"start"});
  },[historyOpen]);
  function closeHistory() {
    setHistoryOpen(false); setCategoryDialogOpen(false);
    historyToggle.current?.focus();
    if(ownerInbox)historyToggle.current?.scrollIntoView?.({block:"nearest"});
  }
  const[categoryQuery,setCategoryQuery]=useState("");
  const[categoryDialogOpen,setCategoryDialogOpen]=useState(false);
  const categoryDialogRef=useRef<HTMLDialogElement|null>(null);
  useEffect(()=>{
    if(!categoryDialogOpen)return;
    const dialog=categoryDialogRef.current;
    if(!dialog)return;
    const y=window.scrollY,htmlOverflow=document.documentElement.style.overflow;
    const bodyOverflow=document.body.style.overflow,bodyPosition=document.body.style.position;
    const bodyTop=document.body.style.top,bodyWidth=document.body.style.width;
    document.documentElement.style.overflow="hidden";
    document.body.style.overflow="hidden";
    document.body.style.position="fixed";
    document.body.style.top="-"+y+"px";
    document.body.style.width="100%";
    if(typeof dialog.showModal==="function")dialog.showModal();else dialog.setAttribute("open","");
    return()=>{
      if(typeof dialog.close==="function"&&dialog.open)dialog.close();
      else dialog.removeAttribute("open");
      document.documentElement.style.overflow=htmlOverflow;
      document.body.style.overflow=bodyOverflow;
      document.body.style.position=bodyPosition;
      document.body.style.top=bodyTop;
      document.body.style.width=bodyWidth;
      window.scrollTo(0,y);
    };
  },[categoryDialogOpen]);
  useEffect(()=>{setCategoryDialogOpen(false);setCategoryQuery("")},[selectionKey]);
  useEffect(()=>{NOTIFICATION_SELECTION_CACHE.set(selectionKey,{kind,handlingStatus,selectedDay,page,...(query?{query}:{})})},[selectionKey,kind,handlingStatus,selectedDay,page,query]);
  const localEdits=useRef(new Map<string,Row>()),lastSnapshot=useRef("");
  const passiveDisplay=useRef({key:"",blocked:false});
  function overlayEdits(list:Row[],includeMissing=true):Row[]{const map=new Map(list.map(r=>[String(r.id),r]));for(const row of includeMissing&&!query?readBoard(accountKey(memberNoteId)):[])if(localEdits.current.has(String(row.id))&&!map.has(String(row.id)))map.set(String(row.id),row);return [...map.values()].map(r=>{const creator=noteId(r.actor_url),favorite=[...localEdits.current.values()].find(p=>"favorite" in p&&noteId(p.actor_url)===creator);return{...r,...(favorite?{favorite:favorite.favorite,favorite_pending:true}:{}),...localEdits.current.get(String(r.id))}})}
  function saveRow(patch:Row,phase:SavePhase="saved"){
    passiveDisplay.current.blocked=true;
    const handling="confirmed" in patch,favoriting="favorite" in patch;
    if(handling||favoriting){request.current.id++;request.current.controller?.abort();request.current.controller=null;recentRequest.current.controller?.abort();recentRequest.current.controller=null;setLoading(false)}
    const account=accountKey(memberNoteId),id=String(patch.id),saved=rows.find(r=>String(r.id)===id)||readBoard(account).find(r=>String(r.id)===id),prior={...saved,...localEdits.current.get(id)},row:Row={...prior,...patch,meta:{...prior?.meta,...patch.meta}};
    // Never revive a pre-mutation snapshot while an acknowledgement is pending.
    if(phase==="pending"){lastSnapshot.current="";removeSavedInsightView("notifications",{account,token:sessionToken});localEdits.current.set(id,{...localEdits.current.get(id),actor_url:row.actor_url,...patch})}
    else{const edits={...localEdits.current.get(id)};for(const key of Object.keys(patch))delete edits[key];if(Object.keys(edits).some(k=>k!=="id"&&k!=="actor_url"))localEdits.current.set(id,edits);else localEdits.current.delete(id)}
    if(phase==="saved"){
      const acknowledged={...saved,...patch,meta:{...saved?.meta,...patch.meta}};let changed:Row[]=[acknowledged];
      if(favoriting&&saved?.actor_url)changed=readBoard(account).filter(r=>noteId(r.actor_url)===noteId(saved.actor_url)).map(r=>({...r,favorite:patch.favorite,favorite_creator_key:patch.favorite_creator_key||r.favorite_creator_key}));
      retainBoard(account,changed);
      const current=view.current,matchesView=(current.kind==="all"||displayType(row)===current.kind)&&(!current.selectedDay||new Date(row.occurred_at||row.captured_at).toLocaleDateString("sv-SE",{timeZone:"Asia/Tokyo"})===current.selectedDay);
      if(handling&&matchesView&&Boolean(saved?.confirmed)!==Boolean(patch.confirmed)){
        const delta=patch.confirmed?1:-1;setStatusCounts(v=>({...v,pending:Math.max(0,(v.pending||0)-delta),completed:Math.max(0,(v.completed||0)+delta)}));
        const change=Number(matchesHandling(row,current.handlingStatus))-Number(matchesHandling(saved||{},current.handlingStatus));
        if(change){setTotal(v=>Math.max(0,v+change));setCategoryCounts(v=>({...v,all:Math.max(0,(v.all||0)+change),[displayType(row)]:Math.max(0,(v[displayType(row)]||0)+change)}))}
      }
      if(handling||favoriting)for(const key of NOTIFICATION_VIEW_CACHE.keys())if(key.startsWith(account+"|"))NOTIFICATION_VIEW_CACHE.delete(key);
    }
    setRows(v=>{const updated=v.map(r=>String(r.id)===id?{...row,favorite_pending:favoriting?phase==="pending":row.favorite_pending}:favoriting&&noteId(r.actor_url)===noteId(row.actor_url)?{...r,favorite:row.favorite,favorite_pending:phase==="pending"}:r);return updated.some(r=>String(r.id)===id)?updated:[row,...updated]});
  }

  const[serverSync,setServerSync]=useState(initialView?.serverSync||{received:0,confirmed:0,source:""});
  const[checking,setChecking]=useState(false),[loadFailed,setLoadFailed]=useState(false),pendingChecks=useRef(0);
  const visibleState=useRef({rows,total,selection:visibleSelection,failed:loadFailed});visibleState.current={rows,total,selection:visibleSelection,failed:loadFailed};
  const beginCheck=()=>{pendingChecks.current++;setChecking(true)},finishCheck=()=>{pendingChecks.current=Math.max(0,pendingChecks.current-1);if(!pendingChecks.current)setChecking(false)};
  const request=useRef<{id:number;controller:AbortController|null;repair:{id:number;selection:string;rows:Row[];needsReload:boolean}|null}>({id:0,controller:null,repair:null});
  const currentPageRepair=()=>request.current.repair;
  const recentRequest=useRef<{controller:AbortController|null;checkpoint:RecentCheckpoint|null}>({controller:null,checkpoint:null});
  const recentDeferred=useRef(false),pendingOwnerSave=useRef(false);
  const lastReaderRun=useRef(0),lastReaderStatusSignature=useRef(""),lastReaderRefreshAt=useRef(0),repairRunning=useRef(false),repairStop=useRef(false),repairRevision=useRef(0),lastRepairSync=useRef("");
  const repairScope=useRef(selectionKey),repairRequest=useRef<{id:number;controller:AbortController|null}>({id:0,controller:null});repairScope.current=selectionKey;
  const view=useRef({kind,selectedDay,handlingStatus,page,...(query?{query}:{})});view.current={kind,selectedDay,handlingStatus,page,...(query?{query}:{})};

  const[categoryCounts,setCategoryCounts]=useState<Record<string,number>>(initialView?.categoryCounts||{}),[reclassifying,setReclassifying]=useState(false),[repairStatus,setRepairStatus]=useState("");
  const[readerStatus,setReaderStatus]=useState<any>(null);
  const[unresolved,setUnresolved]=useState<{remaining:number;insufficient:number}|null>(null);
  function discardSavedDisplay(token:string){
    passiveDisplay.current.blocked=true;
    removeSavedInsightView("notifications",{account,token});removeSavedInsightView("notifications-raw-page",{account,token});removeSavedInsightView("notifications-owner-cursor",{account,token});removeSavedInsightView("notifications-history-cursor",{account,token});rawPage.current=null;inboxRequest.current.checkpoint=null;recentRequest.current.checkpoint=null;verifiedInbox.current={scope:selectionKey,ids:new Set()};NOTIFICATION_SELECTION_CACHE.delete(`${account}|${token}`);lastSnapshot.current="";
    for(const [key,cached] of NOTIFICATION_VIEW_CACHE)if(key.startsWith(account+"|")&&cached.token===token)NOTIFICATION_VIEW_CACHE.delete(key);
    pendingIds.current.clear();setPendingRows(0);setPersonalFresh({scope:"",rows:[]});setPersonalPage(1);setPersonalPeople({scope:"",values:new Map()});setRows([]);setTotal(0);setStatusCounts({});setCategoryCounts({});setUpdatedAt("");setSyncAt("");setServerSync({received:0,confirmed:0,source:""});setVisibleSelection("");setSavedDisplayAt(0);
  }
  const activeScrollKey=JSON.stringify([selectionKey,kind,selectedDay,handlingStatus,page,query]);
  const restoredScroll=useRef("");
  const keepScroll=()=>{
    const card=[...document.querySelectorAll<HTMLElement>(notificationRowSelector)].find(el=>{const r=el.getBoundingClientRect();return r.bottom>64&&r.top<window.innerHeight});
    if(!card?.dataset.notificationRow)return;
    if(NOTIFICATION_SCROLL.size>=32&&!NOTIFICATION_SCROLL.has(activeScrollKey)){const first=NOTIFICATION_SCROLL.keys().next().value;if(first)NOTIFICATION_SCROLL.delete(first)}
    NOTIFICATION_SCROLL.set(activeScrollKey,{id:card.dataset.notificationRow,top:card.getBoundingClientRect().top,y:window.scrollY});
  };
  useEffect(()=>{
    if(typeof window.requestAnimationFrame!=="function"||!historyOpen||!rows.length||restoredScroll.current===activeScrollKey)return;
    const anchor=NOTIFICATION_SCROLL.get(activeScrollKey);
    if(!anchor){restoredScroll.current=activeScrollKey;return}
    let inner=0;
    const frame=window.requestAnimationFrame(()=>{inner=window.requestAnimationFrame(()=>{
      const card=[...document.querySelectorAll<HTMLElement>(notificationRowSelector)].find(el=>el.dataset.notificationRow===anchor.id);
      if(!card&&loading)return;
      restoredScroll.current=activeScrollKey;
      window.scrollTo({top:card?window.scrollY+card.getBoundingClientRect().top-anchor.top:anchor.y,behavior:"instant"});
    })});
    return()=>{window.cancelAnimationFrame?.(frame);window.cancelAnimationFrame?.(inner)};
  },[activeScrollKey,rows,historyOpen,loading]);
  useEffect(()=>{
    if(!historyOpen||typeof window.requestAnimationFrame!=="function")return;
    let frame=0;
    const scrolled=()=>{if(!frame)frame=window.requestAnimationFrame(()=>{frame=0;if(restoredScroll.current===activeScrollKey)keepScroll()})};
    window.addEventListener("scroll",scrolled,{passive:true});
    window.addEventListener("pagehide",keepScroll);
    return()=>{window.removeEventListener("scroll",scrolled);window.removeEventListener("pagehide",keepScroll);window.cancelAnimationFrame?.(frame)};
  },[activeScrollKey,historyOpen]);
  async function load(p=1,k=kind,silent=false,day=selectedDay,force=false){
    if(silent&&request.current.controller&&!force)return;
    setLoadFailed(false);
    recentRequest.current.controller?.abort();recentRequest.current.controller=null;
    const cacheKey=`${accountKey(memberNoteId)}|${k}|${day||""}|${p}|${handlingStatus}${queryKey}`,cached=NOTIFICATION_VIEW_CACHE.get(cacheKey),token=localStorage.getItem(INSIGHT_TOKEN_KEY)||"",pageChanged=p!==view.current.page;
    const retained=cached?.complete&&cached.token===token&&canRetainInsightView(cached.cachedAt)?cached:null,reusable=Boolean(retained&&retained.revision===revision&&!retained.needsCheck);
    // Complete pages verified in this document stay reusable until a real
    // invalidation. Explicit checks can keep the target visible while running.
    if(retained){
      setRows(overlayEdits(retained.rows,p===1).filter(r=>(k==="all"||displayType(r)===k)&&(!day||new Date(r.occurred_at||r.captured_at).toLocaleDateString("sv-SE",{timeZone:"Asia/Tokyo"})===day)));setPage(p);setTotal(retained.total);setStatusCounts(retained.statusCounts||{});setCategoryCounts(retained.categoryCounts);setUpdatedAt(retained.updatedAt);setSyncAt(retained.syncAt);setServerSync(retained.serverSync);setVisibleSelection(selectionId({kind:k,selectedDay:day,handlingStatus,page:p,...(query?{query}:{})}));setSavedDisplayAt(!force&&reusable?0:retained.cachedAt);setLoading(false);setError("");
      if(pageChanged&&!silent)document.querySelector("#minf-notifications .minf-filter-panel")?.scrollIntoView?.({block:"start"});
    }
    if(!force&&reusable){request.current.id++;request.current.controller?.abort();request.current.controller=null;request.current.repair=null;return}
    request.current.controller?.abort();const controller=new AbortController(),id=++request.current.id;request.current.controller=controller;request.current.repair=null;
    const valid=()=>id===request.current.id&&!controller.signal.aborted&&localStorage.getItem(INSIGHT_TOKEN_KEY)===token;
    const visible=visibleState.current,retainingEmpty=!visible.failed&&visible.total===0&&visible.selection===selectionId({kind:k,selectedDay:day,handlingStatus,page:p,...(query?{query}:{})});
    beginCheck();if(!retained&&(!silent||!retainingEmpty&&!visible.rows.some(r=>matchesHandling(r,handlingStatus)&&(k==="all"||displayType(r)===k)&&(!day||new Date(r.occurred_at||r.captured_at).toLocaleDateString("sv-SE",{timeZone:"Asia/Tokyo"})===day))))setLoading(true);setError("");
    // Fetch the selected page only; unseen category previews delay it and repeat on every refresh.
    try{listStart.current=Date.now();const key=JSON.stringify([accountKey(memberNoteId),k,day,p,handlingStatus,repairRevision.current,...(query?[query]:[])]),scope={account:accountKey(memberNoteId),token};
       const saved=rawPage.current?.key===key?rawPage.current:readSavedInsightView<{key:string;rows:Row[]}>("notifications-raw-page",scope)?.value;
       const prior=saved?.key===key&&Array.isArray(saved.rows)&&saved.rows.every(row=>row&&typeof row==="object"&&!Array.isArray(row))?saved.rows:undefined;
       const knownRows=await knownInsightRows(prior);if(!valid())return;
       const x=await post({kind:k,page:p,pageSize:PAGE,day:day||null,includeCategoryPreview:false,classificationRevision:repairRevision.current,handlingStatus,historySearch:true,...(query?{query}:{}),...(knownRows?{knownRows}:{})},controller.signal);if(!valid())return;
       x.rows=restoreInsightRows<Row>(x,prior,knownRows);
      const feedId=String(x.noteId||"").toLowerCase(),expected=accountKey(memberNoteId).toLowerCase();
      if(expected&&feedId!==expected){discardSavedDisplay(token);setError(`通知アカウント不一致：@${expected} / @${feedId}。アカウント切替を確認してください。`);return}
      const lastPage=Math.max(1,Math.ceil(Number(x.total)/PAGE));if(p>lastPage){request.current.controller=null;await load(lastPage,k,silent,day,true);return}
      if(Number(x.total)>0&&!x.rows.length)throw new Error("通知一覧の応答が不完全です。件数を確認しましたが本文を取得できませんでした。");
      const stored=new Map(readBoard(accountKey(memberNoteId)).map(r=>[String(r.id||rowKey(r)),r]));const baseList=mergeMagazineJoinRows(repairActorRows(x.rows||[])).map(r=>keepIcon(r,stored.get(String(r.id||rowKey(r))))).sort(notificationBoardOrder);
      // Validate server rows before applying optimistic local completion changes.
      if(Number(x.total)>0&&!baseList.some(r=>matchesHandling(r,handlingStatus)&&(k==="all"||displayType(r)===k)&&(!day||new Date(r.occurred_at||r.captured_at).toLocaleDateString("sv-SE",{timeZone:"Asia/Tokyo"})===day)))throw new Error("通知一覧の応答が不完全です。指定した条件の本文を取得できませんでした。");
      const repair=currentPageRepair();
      if(repair?.id===id&&repair.selection===JSON.stringify({kind:k,selectedDay:day,handlingStatus,page:p,...(query?{query}:{})})){
        const authoritative=new Map(baseList.map(row=>[String(row.id||rowKey(row)),row]));
        repair.needsReload=!repair.rows.every(row=>{const verified=authoritative.get(String(row.id||rowKey(row)));return matchesNotificationSelection(row,{kind:k,selectedDay:day,handlingStatus})?verified&&notificationRevision(verified)===notificationRevision(row):!verified});
        // Do not replace a newer delta with an older in-flight page. Recheck
        // once after it finishes only when that page did not reflect the delta.
        if(repair.needsReload)return;
      }
      rawPage.current={key,rows:x.rows};if(x.rows!==prior&&JSON.stringify(x.rows).length<320000)writeSavedInsightView("notifications-raw-page",scope,rawPage.current);
      const list=overlayEdits(baseList,p===1).filter(r=>(k==="all"||displayType(r)===k)&&(!day||new Date(r.occurred_at||r.captured_at).toLocaleDateString("sv-SE",{timeZone:"Asia/Tokyo"})===day)).sort(notificationBoardOrder);if(!valid())return;
      const nextCounts=x.categoryCounts||{},nextStatusCounts=x.statusCounts||{},nextServer={received:Number(x.lastSyncReceived||0),confirmed:Number(x.lastSyncConfirmed??x.lastSyncInserted??0),source:String(x.lastSyncSource||"")},cacheAccount=feedId||expected||"current",cacheKey=`${cacheAccount}|${k}|${day||""}|${p}|${handlingStatus}${queryKey}`;
      passiveDisplay.current.blocked=true;pendingIds.current.clear();setPendingRows(0);setRows(list);setVisibleSelection(selectionId({kind:k,selectedDay:day,handlingStatus,page:p,...(query?{query}:{})}));setSavedDisplayAt(0);setStatusCounts(nextStatusCounts);if(x.unresolved)setUnresolved(x.unresolved);setTotal(Number(x.total||0));setCategoryCounts(nextCounts);setPage(p);setCheckedAt(new Date());setUpdatedAt(String(x.lastUpdatedAt||""));setSyncAt(String(x.lastSyncAt||""));setServerSync(nextServer);
      // A newer verified server snapshot invalidates other pages without discarding their saved rows.
      const serverUpdated=Date.parse(String(x.lastUpdatedAt||""))||0,serverSynced=Date.parse(String(x.lastSyncAt||""))||0;
      for(const [otherKey,otherView] of NOTIFICATION_VIEW_CACHE){if(otherKey===cacheKey||!otherKey.startsWith(cacheAccount+"|")||otherView.token!==token)continue;if(serverUpdated>(Date.parse(otherView.updatedAt)||0)||serverSynced>(Date.parse(otherView.syncAt)||0))NOTIFICATION_VIEW_CACHE.set(otherKey,{...otherView,needsCheck:true})}
      NOTIFICATION_VIEW_CACHE.set(cacheKey,{rows:baseList,statusCounts:nextStatusCounts,total:Number(x.total||0),categoryCounts:nextCounts,updatedAt:String(x.lastUpdatedAt||""),syncAt:String(x.lastSyncAt||""),serverSync:nextServer,cachedAt:Date.now(),complete:true,revision,token});
      const boardIncoming=[...baseList];
      for(const [category,preview] of Object.entries(x.categoryPreview||{})){
        const entries=mergeMagazineJoinRows(repairActorRows(preview as Row[])).sort(notificationBoardOrder);boardIncoming.push(...entries);
        const previewKey=`${cacheAccount}|${category}|${day||""}|1|${handlingStatus}${queryKey}`,prior=NOTIFICATION_VIEW_CACHE.get(previewKey);if(previewKey===cacheKey||prior?.complete&&prior.token===token)continue;
        NOTIFICATION_VIEW_CACHE.set(previewKey,{rows:entries,total:Number(nextCounts[category]||0),categoryCounts:nextCounts,updatedAt:String(x.lastUpdatedAt||""),syncAt:String(x.lastSyncAt||""),serverSync:nextServer,cachedAt:Date.now(),complete:entries.length>=Math.min(Number(nextCounts[category]||0),PAGE),revision,token});
      }
      const savedBoard=retainBoard(cacheAccount,boardIncoming);rememberPersonalFresh(savedBoard,token);markBoardFresh(cacheAccount,String(x.lastUpdatedAt||""),String(x.lastSyncAt||""));
      if(pageChanged&&!silent&&!retained)document.querySelector("#minf-notifications .minf-filter-panel")?.scrollIntoView?.({block:"start"});
      if(Number(x.reclassifyPending)>0&&!repairRunning.current&&lastRepairSync.current!==String(x.lastSyncAt||"initial")){lastRepairSync.current=String(x.lastSyncAt||"initial");void reclassify(true)}
      // Identity enrichment never delays the notification text.
      if(!primaryInbox||historyOpen)void enrich(baseList).then(enriched=>{if(!valid())return;setRows(previous=>previous.map(row=>keepIcon(row,enriched.find(e=>e.id===row.id))));retainEnrichedIcons(cacheAccount,enriched);const cached=NOTIFICATION_VIEW_CACHE.get(cacheKey);if(cached)NOTIFICATION_VIEW_CACHE.set(cacheKey,{...cached,rows:cached.rows.map(row=>keepIcon(row,enriched.find(icon=>icon.id===row.id)))})});
    }catch(e){if(valid()){
      const failedAuth=[401,403].includes(Number((e as {status?:number})?.status));
      if(failedAuth)discardSavedDisplay(token);else{const prior=NOTIFICATION_VIEW_CACHE.get(cacheKey);if(prior?.token===token)NOTIFICATION_VIEW_CACHE.set(cacheKey,{...prior,needsCheck:true});}
      const saved=failedAuth?null:savedNotificationView(account,token),selection={kind:k,selectedDay:day,handlingStatus,page:p,...(query?{query}:{})},fallback=saved&&selectionId(saved.value.selection)===selectionId(selection)?saved:null;
      if(fallback&&(!visibleState.current.rows.length||visibleState.current.selection!==selectionId(selection))){const value=fallback.value;setRows(value.rows);setVisibleSelection(selectionId(selection));setSavedDisplayAt(fallback.savedAt);setTotal(value.total);setPage(p);setCategoryCounts(value.categoryCounts);setStatusCounts(value.statusCounts);setUpdatedAt(value.updatedAt);setSyncAt(value.syncAt);setServerSync(value.serverSync)}
      const detail=e instanceof Error?e.message:"時間をおいて再試行してください",reason=/57014|statement timeout/i.test(detail)?"通知の取得が時間切れになりました。時間をおいて再試行してください。":detail;
      setLoadFailed(true);setError("通知履歴の読込に失敗しました："+reason+(fallback?"｜最新確認に失敗したため前回保存分を表示しています":""));
    }}
    finally{finishCheck();if(id===request.current.id){const repair=currentPageRepair(),reload=Boolean(repair?.id===id&&repair.needsReload&&valid());request.current.repair=null;request.current.controller=null;setLoading(false);if(reload)void load(p,k,true,day,true);else if(recentDeferred.current){recentDeferred.current=false;void refreshRecent()}}}
  }
  // The previous bundle may just have verified this inbox before the
  // one-time navigation. Reuse that exact session's fresh anchored cursor
  // only once. Magazine notices need a new server proof in each document.
  function upgradeCursor(){
    try{
      const version=document.documentElement.getAttribute("data-mumei-insight-live-app-version");
      if(!version||new URL(window.location.href).searchParams.get("insightAppVersion")!==version||
         sessionStorage.getItem("mumei-insight-owner-upgrade-v1:inbox")!==version)return null;
      sessionStorage.removeItem("mumei-insight-owner-upgrade-v1:inbox");
      const prior=loadRecentCheckpoint(account,sessionToken,"notifications-owner-cursor");
      const board=readBoard(account),at=Date.parse(prior.watermark);
      if(!prior.anchor||!prior.known.length||!Number.isFinite(at)||at>Date.now()||Date.now()-at>120000||
         !board.some(row=>row.id===prior.anchor&&Date.parse(row.captured_at||"")===at)||
         board.some(row=>displayType(row)==="magazine_article_added"))return null;
      return prior;
    }catch{return null}
  }
  async function refreshOwnerInbox(explicit=false,saveArrived=false,upgrading=false){
    if(!ownerInbox||document.visibilityState==="hidden"||localStorage.getItem(INSIGHT_TOKEN_KEY)!==sessionToken)return;
    const active=inboxRequest.current;
    if(active.controller){if(saveArrived||explicit)active.queued=true;if(explicit)active.queuedForce=true;return}
    const controller=new AbortController();active.controller=controller;recentStart.current=Date.now();
    const invalidate=()=>{
      active.queued=false;active.queuedForce=false;
      request.current.id++;request.current.controller?.abort();request.current.controller=null;
      recentRequest.current.controller?.abort();recentRequest.current.controller=null;
      discardSavedDisplay(sessionToken);setLoading(false);
    };
    const valid=()=>inboxRequest.current===active&&active.controller===controller&&!controller.signal.aborted&&localStorage.getItem(INSIGHT_TOKEN_KEY)===sessionToken;
    setInboxStatus(v=>({...v,checking:true,error:""}));
    try{
      // A manual refresh (and the first visible inbox check) must not trust a
      // stale browser cursor or its fingerprints. The existing RPC is bounded
      // to the newest 300 saved rows, not the entire history or a note crawl.
      const carried=upgrading&&!active.checkpoint?upgradeCursor():null;
      const replace=!carried&&(explicit||!active.checkpoint);
      const prior=carried||(replace?emptyRecentCheckpoint():active.checkpoint!);
      const x=await post({action:"recent",since:prior.watermark||null,recentKnown:prior.known,deltaRecent:true},controller.signal,sessionToken);
      if(!valid())return;
      if(String(x.noteId||"").toLowerCase()!==account){invalidate();setInboxStatus({checking:false,checkedAt:0,latestSavedAt:0,error:"通知のアカウントが一致しません"});return}
      const incoming=mergeMagazineJoinRows(repairActorRows(x.rows||[])).filter(boardRow);
      if(incoming.length){retainBoard(account,incoming);rememberPersonalFresh(incoming,sessionToken)}
      active.checkpoint=saveRecentCheckpoint(account,sessionToken,"notifications-owner-cursor",prior,x,incoming);
      if(carried)setInboxStatus(v=>({...v,latestSavedAt:Date.parse(carried.watermark)}));
      rememberInboxServer(incoming,replace);
      setInboxStatus(v=>({...v,checking:false}));
    }catch(e){
      if(!valid())return;
      const auth=[401,403].includes(Number((e as {status?:number})?.status));
      if(auth)invalidate();
      setInboxStatus(v=>({...v,...(auth?{checkedAt:0,latestSavedAt:0}:{}),error:auth?"通知の連携を確認してください":"更新できませんでした。保存分を表示中"}));
    }finally{
      if(valid()){
        active.controller=null;
        setInboxStatus(v=>v.checking?{...v,checking:false}:v);
        if(active.queued){const force=active.queuedForce;active.queued=false;active.queuedForce=false;void refreshOwnerInbox(force)}
      }
    }
  }
  async function refreshRecent(allowDuringFull=false){
    if(view.current.query)return;
    if(ownerInbox&&!historyOpen)return refreshOwnerInbox();
    if(view.current.page!==1||document.visibilityState==="hidden")return;
    if(recentRequest.current.controller){if(ownerInbox&&historyOpen)recentDeferred.current=true;return}
    if(request.current.controller&&!allowDuringFull){recentDeferred.current=true;return}
    const controller=new AbortController(),token=localStorage.getItem(INSIGHT_TOKEN_KEY),account=accountKey(memberNoteId),selection=JSON.stringify(view.current);recentRequest.current.controller=controller;recentStart.current=Date.now();beginCheck();let paginationChanged=false,changedRows:Row[]=[];
    try{
      const checkpoint=recentRequest.current.checkpoint??loadRecentCheckpoint(account,token||"","notifications-history-cursor");
      const x=await post({action:"recent",since:checkpoint.watermark||null,recentKnown:checkpoint.known,deltaRecent:true},controller.signal);
      if(controller.signal.aborted||localStorage.getItem(INSIGHT_TOKEN_KEY)!==token||view.current.page!==1||JSON.stringify(view.current)!==selection)return;
      if(String(x.noteId||"").toLowerCase()!==account){discardSavedDisplay(token||"");request.current.id++;request.current.controller?.abort();request.current.controller=null;setLoading(false);setError("通知アカウントが一致しないため前回表示分を閉じました。");if(ownerInbox)setInboxStatus({checking:false,checkedAt:0,latestSavedAt:0,error:"通知のアカウントが一致しません"});return}
      if(hasFreshBoard(account))markBoardFresh(account,String(x.lastUpdatedAt||""),String(x.lastSyncAt||""));
      const serverIncoming=mergeMagazineJoinRows(repairActorRows(x.rows||[])).filter(boardRow);
      if(ownerInbox)rememberInboxServer(serverIncoming);
       // A no-change recent response must not sort 2,000 cached notices,
       // rewrite the board, run image enrichment, or rerender every row.
       if(!serverIncoming.length){recentRequest.current.checkpoint=saveRecentCheckpoint(account,token||"","notifications-history-cursor",checkpoint,x,[]);setCheckedAt(new Date());return}
       rememberPersonalFresh(serverIncoming,token||"");
       const incoming=overlayEdits(serverIncoming),prior=new Map([...readBoard(account),...rows].map(row=>[String(row.id||rowKey(row)),row]));paginationChanged=serverIncoming.some(row=>{const before=prior.get(String(row.id||rowKey(row)));return !before||displayType(before)!==displayType(row)||Boolean(before.confirmed)!==Boolean(row.confirmed)||Boolean(request.current.controller)&&notificationRevision(before)!==notificationRevision(row)});if(paginationChanged){changedRows=serverIncoming.filter(row=>{const before=prior.get(String(row.id||rowKey(row)));return matchesNotificationSelection(row,view.current)||Boolean(before&&matchesNotificationSelection(before,view.current))});for(const [key,cached] of NOTIFICATION_VIEW_CACHE)if(key.startsWith(account+"|"))NOTIFICATION_VIEW_CACHE.set(key,{...cached,complete:false})}retainBoard(account,serverIncoming);
      recentRequest.current.checkpoint=saveRecentCheckpoint(account,token||"","notifications-history-cursor",checkpoint,x,serverIncoming);
      // Keep the visible row order during background delta checks. Existing
      // reply text and icons can still update, but new rows/page shifts wait.
      const visible=visibleState.current;
      // Keep older pages and an in-progress reading position stable. At the
      // top of the owner history, apply a confirmed delta without another tap.
      const historyTop=historyHeading.current?.getBoundingClientRect().top;
      const filterRect=document.querySelector("#minf-notifications .minf-filter-panel")?.getBoundingClientRect();
      const filterTop=filterRect?.height?filterRect.top:undefined;
      const atOwnerHistoryTop=historyOpen&&[ownerInbox?historyTop:undefined,filterTop].some(top=>top!==undefined&&top>=0&&top<=window.innerHeight);
      const hold=!atOwnerHistoryTop&&!request.current.controller&&visible.selection===selectionId(view.current)&&visible.rows.length>0;
      if(hold&&paginationChanged){for(const row of changedRows)pendingIds.current.add(String(row.id||rowKey(row)));setPendingRows(pendingIds.current.size);paginationChanged=false}
      if(incoming.length)setRows(previous=>{
        if(hold){const updates=new Map(incoming.map(r=>[String(r.id||rowKey(r)),r]));return previous.map(r=>{const next=updates.get(String(r.id||rowKey(r)));return next&&matchesNotificationSelection(next,view.current)?keepIcon(next,r):r})}
        const map=new Map(previous.map(r=>[String(r.id||rowKey(r)),r]));for(const r of incoming){const id=String(r.id||rowKey(r));map.set(id,keepIcon(r,map.get(id)))}
        return [...map.values()].filter(r=>matchesHandling(r,handlingStatus)&&(kind==="all"||displayType(r)===kind)&&(!selectedDay||new Date(r.occurred_at||r.captured_at).toLocaleDateString("sv-SE",{timeZone:"Asia/Tokyo"})===selectedDay)).sort(notificationBoardOrder).slice(0,PAGE);
      });
      if(!primaryInbox||historyOpen)void enrich(serverIncoming).then(enriched=>{if(controller.signal.aborted||localStorage.getItem(INSIGHT_TOKEN_KEY)!==token)return;retainEnrichedIcons(account,enriched);setRows(previous=>previous.map(row=>keepIcon(row,enriched.find(e=>e.id===row.id))))});
      setCheckedAt(new Date());
    }catch(e){
      if(!controller.signal.aborted&&localStorage.getItem(INSIGHT_TOKEN_KEY)===token&&[401,403].includes(Number((e as {status?:number})?.status))){discardSavedDisplay(token||"");request.current.id++;request.current.controller?.abort();request.current.controller=null;setLoading(false);setError("ログインを確認できないため前回表示分を閉じました。")}
      if(ownerInbox&&!controller.signal.aborted&&localStorage.getItem(INSIGHT_TOKEN_KEY)===token)setInboxStatus(v=>{const auth=[401,403].includes(Number((e as {status?:number})?.status));return {...v,...(auth?{checkedAt:0,latestSavedAt:0}:{}),error:auth?"通知の連携を確認してください":"更新できませんでした。保存分を表示中"}});
      // Network failures keep the explicitly labelled previous display.
    }
    finally{finishCheck();if(recentRequest.current.controller===controller)recentRequest.current.controller=null;if(paginationChanged&&!controller.signal.aborted&&localStorage.getItem(INSIGHT_TOKEN_KEY)===token&&JSON.stringify(view.current)===selection){if(request.current.controller){const prior=request.current.repair,rows=new Map((prior?.id===request.current.id?prior.rows:[]).map(row=>[String(row.id||rowKey(row)),row]));for(const row of changedRows)rows.set(String(row.id||rowKey(row)),row);request.current.repair={id:request.current.id,selection,rows:[...rows.values()],needsReload:false}}else void load(view.current.page,view.current.kind,true,view.current.selectedDay,true)}else if(recentDeferred.current&&!request.current.controller&&!controller.signal.aborted&&localStorage.getItem(INSIGHT_TOKEN_KEY)===token){recentDeferred.current=false;void refreshRecent()}}
  }
  async function reclassify(auto=true){
    if(repairRunning.current)return false;
    repairRunning.current=true;repairStop.current=false;setReclassifying(true);
    const account=accountKey(memberNoteId),progressKey=`mumei-notification-repair:${account}:${auto?"pending":"manual"}`,token=localStorage.getItem(INSIGHT_TOKEN_KEY)||"",id=++repairRequest.current.id,scope=selectionKey;
    const valid=()=>id===repairRequest.current.id&&repairScope.current===scope&&localStorage.getItem(INSIGHT_TOKEN_KEY)===token;
    let cursor:string|null=null,checked=0,moved=0,finished=false,remaining:{remaining:number;insufficient:number}|null=null;
    try{const saved=JSON.parse(localStorage.getItem(progressKey)||"null");if(auto&&saved?.version===CLASSIFIER_VERSION){cursor=saved.cursor;checked=saved.checked||0;moved=saved.moved||0}}catch{}
    setRepairStatus("その他・未分類の未処理分を確認中…");
    try{
      const seen=new Set<string>();
      do{
        if(!valid())return false;
        if(repairStop.current||document.visibilityState==='hidden')break;
        const ac=new AbortController(),timer=window.setTimeout(()=>ac.abort(),30000);
        repairRequest.current.controller=ac;
        let x:any;
        try{const r=await fetchInsightResource(FEED.replace("feed-final","reclassify"),{method:"POST",headers:{"Content-Type":"application/json","X-Insight-Token":token},body:JSON.stringify({cursor,onlyPending:auto}),signal:ac.signal});x=await r.json();if(!r.ok||!x.ok)throw new Error(x.error||"再分類失敗")}
        finally{window.clearTimeout(timer);if(repairRequest.current.controller===ac)repairRequest.current.controller=null}
        if(!valid())return false;
        checked+=Number(x.checked||0);moved+=Number(x.moved||0);if(x.unresolved){remaining=x.unresolved;setUnresolved(x.unresolved)}
        if(x.moved||Array.isArray(x.rows)&&x.rows.length)for(const [key,cached] of NOTIFICATION_VIEW_CACHE)if(key.startsWith(account+"|")&&cached.token===token)NOTIFICATION_VIEW_CACHE.set(key,{...cached,complete:false});
        const next=x.nextCursor||null;if(next&&(next===cursor||seen.has(next)))throw new Error("分類位置が進まないため停止しました");if(next)seen.add(next);cursor=next;finished=!next;
        try{localStorage.setItem(progressKey,JSON.stringify({version:CLASSIFIER_VERSION,cursor,checked,moved}))}catch{/* Server progress remains acknowledged even if browser storage is full. */}
        setRepairStatus(`${checked}件確認・${moved}件修正${cursor?"・続きあり":""}`);
        if(Array.isArray(x.rows)&&x.rows.length){
          const repaired=repairActorRows(x.rows),current=view.current;retainBoard(account,repaired);repairRevision.current++;
          setRows(previous=>{const map=new Map(previous.map(r=>[String(r.id),r]));for(const r of repaired)if(map.has(String(r.id)))map.set(String(r.id),keepIcon(r,map.get(String(r.id))));return [...map.values()].filter(r=>current.kind==="all"||displayType(r)===current.kind)});
        }
        if(x.moved){repairRevision.current++;if(cursor)void load(view.current.page,view.current.kind,true,view.current.selectedDay,true);}
        if(cursor)await new Promise(r=>window.setTimeout(r,50));
      }while(cursor);
      if(!valid())return false;
      if(!finished){setRepairStatus(`${checked}件まで確認・停止中（続きから再開できます）`);return false}
      try{localStorage.removeItem(progressKey);localStorage.setItem(`mumei-notification-reclassify-version:${account}`,CLASSIFIER_VERSION)}catch{}
      setRepairStatus(remaining?.remaining?`確認済み：今回${checked}件を確認・${moved}件を分類。未解決${remaining.remaining}件（本文不足${remaining.insufficient}件）。`:checked?`${checked}件を確認・${moved}件を分類。未解決はありません。`:"新たに再分類する通知はありません。");window.dispatchEvent(new Event("mumei-notification-classified"));
      void load(view.current.page,view.current.kind,true,view.current.selectedDay,true);return true;
    }catch(e){if(valid())setRepairStatus(`途中保存済み・再開できます：${e instanceof Error?e.message:String(e)}`);return false}
    finally{if(valid()){repairRunning.current=false;setReclassifying(false)}}
  }
  useEffect(()=>{
    repairRunning.current=false;repairStop.current=false;repairRevision.current=0;lastRepairSync.current="";
    lastReaderRun.current=0;pendingOwnerSave.current=false;lastReaderStatusSignature.current="";lastReaderRefreshAt.current=0;
    setReclassifying(false);setRepairStatus("");setUnresolved(null);setReaderStatus(null);personalFilterRef.current="";setPersonalFilter(null);setPersonalPage(1);
    return()=>{repairStop.current=true;repairRequest.current.id++;repairRequest.current.controller?.abort();repairRequest.current.controller=null;repairRunning.current=false}
  },[selectionKey]);
  useEffect(()=>{
    verifiedInbox.current={scope:selectionKey,ids:new Set()};
    setInboxStatus({checking:false,checkedAt:0,latestSavedAt:0,error:""});
    return()=>{inboxRequest.current.controller?.abort();inboxRequest.current={controller:null,queued:false,queuedForce:false,checkpoint:null};recentRequest.current.checkpoint=null;rawPage.current=null};
  },[selectionKey,ownerInbox]);
  const loadedSelection=useRef(""),loadedRevision=useRef(revision),loadedHistoryOpen=useRef(false);
  useEffect(()=>{
    const opening=!loadedSelection.current,account=accountKey(memberNoteId),selection=JSON.stringify([account,sessionToken,kind,selectedDay,handlingStatus,query]),changed=Boolean(loadedSelection.current&&loadedSelection.current!==selection),p=changed?1:page,force=loadedRevision.current!==revision||(ownerInbox&&historyOpen&&!loadedHistoryOpen.current);
    loadedSelection.current=selection;loadedRevision.current=revision;loadedHistoryOpen.current=historyOpen;if(opening||changed){pendingIds.current.clear();setPendingRows(0)}
    passiveDisplay.current={key:JSON.stringify([selectionKey,selectionId({kind,selectedDay,handlingStatus,page:p,...(query?{query}:{})}),revision]),blocked:false};
    if(opening&&account==="ss_yr"&&sessionToken)rememberPersonalFresh(readBoard(account),sessionToken);
    const identityChanged=visibleOwner!==selectionKey;if(identityChanged)localEdits.current.clear();
    const stored=NOTIFICATION_VIEW_CACHE.get(`${account}|${kind}|${selectedDay||""}|${p}|${handlingStatus}${queryKey}`),cached=stored?.token===sessionToken&&canRetainInsightView(stored.cachedAt)?stored:undefined,fresh=hasFreshBoard(account);
    const persisted=savedNotificationView(account,sessionToken),target={kind,selectedDay,handlingStatus,page:p,...(query?{query}:{})},saved=persisted&&selectionId(persisted.value.selection)===selectionId(target)?persisted:null,verified=!query&&fresh&&p===1?filterBoard(account,kind,selectedDay,handlingStatus):[],instant=overlayEdits(cached?.rows||saved?.value.rows||verified,p===1).filter(r=>(kind==="all"||displayType(r)===kind)&&(!selectedDay||new Date(r.occurred_at||r.captured_at).toLocaleDateString("sv-SE",{timeZone:"Asia/Tokyo"})===selectedDay)),display=cached||saved?.value;
    setRows(instant);setVisibleOwner(selectionKey);setPage(p);setLoading(!display&&!verified.length);setVisibleSelection(display?selectionId(target):"");setSavedDisplayAt(cached?(cached.needsCheck?cached.cachedAt:0):saved?.savedAt||0);
    if(display){setStatusCounts(display.statusCounts||{});setTotal(display.total);setCategoryCounts(display.categoryCounts);setUpdatedAt(display.updatedAt);setSyncAt(display.syncAt);setServerSync(display.serverSync)}else{setStatusCounts({});setTotal(identityChanged?instant.length:categoryCounts[kind]??instant.length);if(identityChanged){setCategoryCounts({});setUpdatedAt("");setSyncAt("");setServerSync({received:0,confirmed:0,source:""});setCheckedAt(null)}}
    if(ownerInbox&&!historyOpen){void refreshOwnerInbox(opening||force,false,opening)}else{void load(p,kind,true,selectedDay,force);if(opening&&!ownerInbox&&p===1)void refreshRecent(true)}
    return()=>{recentRequest.current.controller?.abort();recentRequest.current.controller=null;request.current.id++;request.current.controller?.abort();request.current.controller=null}
  },[kind,handlingStatus,selectedDay,query,revision,memberNoteId,sessionToken,ownerInbox,historyOpen]);
  useEffect(()=>{
    const target={kind,selectedDay,handlingStatus,page,...(query?{query}:{})},selected=selectionId(target),key=JSON.stringify([selectionKey,selected,revision]);
    const restore=()=>{
      const state=passiveDisplay.current;
      if(state.key!==key||state.blocked||visibleState.current.selection||localEdits.current.size||localStorage.getItem(INSIGHT_TOKEN_KEY)!==sessionToken)return;
      const saved=savedNotificationView(account,sessionToken);if(!saved||selectionId(saved.value.selection)!==selected)return;
      state.blocked=true;const value=saved.value;
      setRows(value.rows);setVisibleOwner(selectionKey);setVisibleSelection(selected);setSavedDisplayAt(saved.savedAt);setTotal(value.total);setStatusCounts(value.statusCounts);setCategoryCounts(value.categoryCounts);setUpdatedAt(value.updatedAt);setSyncAt(value.syncAt);setServerSync(value.serverSync);setLoading(false);
    };
    window.addEventListener("mumei-insight-storage-hydrated",restore);restore();
    return()=>window.removeEventListener("mumei-insight-storage-hydrated",restore);
  },[selectionKey,account,sessionToken,kind,selectedDay,handlingStatus,page,query,revision]);
  // Persist only the last displayed page. This copy never makes a view fresh and
  // therefore cannot suppress the selected-page/recent server checks on reopening.
  useEffect(()=>{
    const selection={kind,handlingStatus,selectedDay,page,...(query?{query}:{})};
    if(visibleOwner!==selectionKey||!visibleSelection||visibleSelection!==selectionId(selection)||localEdits.current.size||!sessionToken||localStorage.getItem(INSIGHT_TOKEN_KEY)!==sessionToken)return;
    const value={selection,rows:rows.filter(r=>matchesHandling(r,handlingStatus)).slice(0,PAGE),statusCounts,total,categoryCounts,updatedAt,syncAt,serverSync} satisfies SavedNotificationView,signature=JSON.stringify([selectionKey,savedDisplayAt,value]);
    if(signature===lastSnapshot.current)return;
    writeSavedInsightView("notifications",{account,token:sessionToken},value,savedDisplayAt||Date.now());lastSnapshot.current=signature;
  },[account,sessionToken,visibleOwner,visibleSelection,kind,handlingStatus,selectedDay,page,query,rows,statusCounts,total,categoryCounts,updatedAt,syncAt,serverSync,savedDisplayAt]);
  useEffect(()=>{
    const noteId=accountKey(memberNoteId);
    if(!noteId||!localStorage.getItem(INSIGHT_TOKEN_KEY))return;
    const key=`mumei-notification-reclassify-version:${noteId}`;
    let done="";
    try{done=localStorage.getItem(key)||""}catch{}
    if(done===CLASSIFIER_VERSION)return;
    const t=window.setTimeout(()=>{void reclassify(true)},700);
    return()=>window.clearTimeout(t)
  },[memberNoteId,revision]);

  useEffect(()=>watchInsightReturn(()=>{
    if(historyOpen&&view.current.query)return;
    if(ownerInbox&&(!historyOpen||view.current.page!==1)){void refreshOwnerInbox();return}
    if(view.current.page===1)void refreshRecent();
    else if(!request.current.controller)void load(view.current.page,view.current.kind,true,view.current.selectedDay,true);
  }),[kind,handlingStatus,selectedDay,page,memberNoteId,sessionToken,ownerInbox,historyOpen]);
  useEffect(()=>{
    const noteId=accountKey(memberNoteId);
    if(!noteId)return;
    const PAGE_SOURCE="mumei-notification-status-ui-v1",BRIDGE="mumei-notification-status-bridge-v1";
    const applyOwnerSave=()=>{
      if(!pendingOwnerSave.current||document.visibilityState!=="visible"||localStorage.getItem(INSIGHT_TOKEN_KEY)!==sessionToken)return;
      pendingOwnerSave.current=false;
      if(historyOpen&&view.current.page===1)void refreshRecent();else void refreshOwnerInbox(false,true);
    };
    const receive=(e:MessageEvent)=>{if(e.origin!==location.origin||e.data?.source!==BRIDGE||e.data?.type!=="state"||String(e.data?.noteId||"").toLowerCase()!==noteId)return;if(noteId==="ss_yr"&&e.data?.ownerInboxFilter&&typeof e.data.ownerInboxFilter.enabled==="boolean"&&Array.isArray(e.data.ownerInboxFilter.ids)){
      const raw=e.data.ownerInboxFilter,ids=(raw.ids as unknown[]).filter((id):id is string=>typeof id==="string"&&/^[a-z0-9_-]+$/.test(id)),names=Object.fromEntries(ids.filter(id=>typeof raw.names?.[id]==="string").map(id=>[id,String(raw.names[id])]));
      const value={enabled:raw.enabled,ids,names},key=JSON.stringify(value);
      if(personalFilterRef.current!==key){personalFilterRef.current=key;setPersonalFilter({scope:selectionKey,value});setPersonalPage(1);}
    }const next=e.data?.status||null,signature=JSON.stringify(next);if(signature!==lastReaderStatusSignature.current){lastReaderStatusSignature.current=signature;setReaderStatus(next)}const run=ownerInbox?Number(next?.lastSaveAt||0):Number(next?.lastRunAt||0);if(run&&(ownerInbox?run>lastReaderRun.current:run!==lastReaderRun.current)){lastReaderRun.current=run;if(ownerInbox){pendingOwnerSave.current=true;applyOwnerSave()}else if(next?.lastRunComplete||Date.now()-lastReaderRefreshAt.current>=30000){lastReaderRefreshAt.current=Date.now();void refreshRecent()}}};
    const ask=()=>{applyOwnerSave();if(!ownerInbox||document.visibilityState!=="hidden")window.postMessage({source:PAGE_SOURCE,type:"read",noteId,ownerInbox:noteId==="ss_yr"},location.origin);};
    window.addEventListener("message",receive);ask();window.addEventListener("focus",ask);
    if(ownerInbox){window.addEventListener("pageshow",ask);document.addEventListener("visibilitychange",ask);}
    return()=>{window.removeEventListener("message",receive);window.removeEventListener("focus",ask);window.removeEventListener("pageshow",ask);document.removeEventListener("visibilitychange",ask)}
  },[memberNoteId,revision,kind,selectedDay,sessionToken,ownerInbox,historyOpen]);
  const pages=Math.max(1,Math.ceil(total/PAGE)),selfId=String(memberNoteId||"").toLowerCase(),latest=syncAt||updatedAt;
  const ownerFilter=personalFilter?.scope===selectionKey?personalFilter.value:null;
  const personalRows=personalFresh.scope===selectionKey?personalFresh.rows.filter(row=>!(primaryInbox&&!ownerFilter&&displayType(row)==="magazine_article_added"&&!(verifiedInbox.current.scope===selectionKey&&verifiedInbox.current.ids.has(personalNoticeId(row))))&&!hiddenByPersonalFilter(row,ownerFilter)&&matchesHistory(personalQuery,row.actor_name,row.actor_url,row.target_title,row.target_url,row.raw_text,row.meta?.comment_body)):[];
  async function manualNotificationRefresh(){
    if(!ownerInbox){await load(pendingRows?1:page,kind,true,selectedDay,true);return}
    // Always verify the owner inbox, independently of the selected history page.
    setPersonalPage(1);if(personalScroll.current)personalScroll.current.scrollTop=0;
    const selection=JSON.stringify(view.current);
    await refreshOwnerInbox(true);
    if(historyOpen&&page===1&&localStorage.getItem(INSIGHT_TOKEN_KEY)===sessionToken&&JSON.stringify(view.current)===selection)
      await load(1,kind,true,selectedDay,true);
  }
  const personalPages=Math.max(1,Math.ceil(personalRows.length/PERSONAL_NOTICE_PAGE)),shownPersonalPage=Math.min(personalPage,personalPages),personalStart=(shownPersonalPage-1)*PERSONAL_NOTICE_PAGE;
  function turnPersonalPage(next:number){setPersonalPage(next);if(personalScroll.current)personalScroll.current.scrollTop=0;}
  const freshCount=personalRows.filter(row=>personalFreshAt(row)>=Date.now()-PERSONAL_FRESH_WINDOW).length;
  const hasNotificationFilters=kind!=="all"||handlingStatus!=="all"||Boolean(selectedDay)||Boolean(query);
  const notificationScopeLabel=[...(query?["「"+query+"」"]:[]),kind!=="all"?(LABEL[kind]||kind):"全分類",selectedDay?"日付 "+dayLabel(selectedDay):"全期間",handlingStatus==="pending"?"未対応のみ":handlingStatus==="completed"?"対応済みのみ":"対応状況すべて"].join("・");
  function showEveryNotification(){
    if(!hasNotificationFilters){void load(1,"all",false,"",true);return}
    setSearch({scope:selectionKey,text:""});setKind("all");setHandlingStatus("all");setSelectedDay("");setPage(1);
  }
  function selectNotificationKind(next:string){
    if(!historyOpen){
      historyJump.current=ownerInbox;
      setPage(1);setKind(next);setHistoryOpen(true);
      return;
    }
    if(next===kind){setPage(1);void load(1,kind,false,selectedDay,true);return}
    setPage(1);setKind(next);
  }
  const readerMode=String(readerStatus?.lastRunMode||"");
  const readerLabel=readerMode==="full"||readerMode==="window"?"取得範囲の保存完了":readerMode==="delta"?"差分完了":readerMode==="partial"?"途中保存":readerMode==="error"?"読取エラー":readerStatus?.historyComplete?"全履歴確認済み":"端末状態 未確認";
  const readerClass=readerMode==="error"?"error":readerMode==="partial"?"partial":readerMode==="full"||readerMode==="delta"?"done":"idle";
  const serverLabel=syncAt?"サーバー反映済み":"サーバー反映 未確認";
  const pageControls=()=> <HistoryPager className="minf-pager" choices label="本人通知のページ送り" page={page} pages={pages} total={total} busy={loading} onPage={p=>void load(p,kind,false,selectedDay)}/>;
  if(visibleOwner!==selectionKey)return <section id="minf-notifications" className="minf" aria-busy="true"><p className="minf-empty">通知を読み込み中…</p></section>;
  return <section id="minf-notifications" className={ownerInbox?"minf minf-owner-inbox":"minf"} aria-busy={!ownerInbox&&(loading||checking)}>
    <header className="minf-head"><div>{!ownerNoticeLayout&&<small>PRIVATE NOTIFICATION HISTORY</small>}<h2>本人通知</h2>{!ownerNoticeLayout&&<p>保存済み通知を即表示。分類・日付・精度確認は1パネルにまとめています。</p>}{ownerInbox&&<button type="button" className="minf-history-category" aria-haspopup="dialog" aria-expanded={categoryDialogOpen} onClick={()=>setCategoryDialogOpen(true)}>分類：{LABEL[kind]||"すべて"} ▾</button>}</div><div className="minf-actions"><button ref={historyToggle} type="button" className="minf-history-toggle" aria-expanded={historyOpen} onClick={() => {if(historyOpen)closeHistory();else{historyJump.current=ownerInbox;setHistoryOpen(true)}}}>{historyOpen ? "履歴を閉じる" : "履歴を開く"}</button><button type="button" disabled={ownerInbox&&inboxStatus.checking} onClick={()=>void manualNotificationRefresh()}>{(!ownerInbox||historyOpen&&page===1)&&pendingRows?`新着・変更 ${pendingRows}件を表示`:"今すぐ更新"}</button>{!ownerNoticeLayout&&<a className="minf-note" href="https://note.com/">🔔 note通知</a>}</div></header>
    {categoryDialogOpen ? createPortal(<dialog ref={categoryDialogRef} className="minf-category-dialog" aria-label="本人通知の分類を選ぶ" onCancel={e=>{e.preventDefault();setCategoryDialogOpen(false)}} onClose={()=>{setCategoryDialogOpen(false);setCategoryQuery("")}}>
      <header><strong>通知の分類を選ぶ</strong><button type="button" className="minf-category-close" aria-label="閉じる" onClick={()=>setCategoryDialogOpen(false)}>閉じる ×</button></header>
      <input type="search" value={categoryQuery} onChange={e=>setCategoryQuery(e.target.value)} placeholder="項目名で検索" aria-label="分類名で検索" autoComplete="off" />
      <div className="minf-category-dialog-list" tabIndex={0} aria-label="分類の一覧（この枠内だけをスクロール）">
        {CATEGORY_SECTIONS.map(section=>{
          const q=categoryQuery.trim().toLocaleLowerCase("ja-JP"),options=CATS.filter(([id,label])=>sectionForCategory(id)===section&&(!q||label.toLocaleLowerCase("ja-JP").includes(q)||id.includes(q)));
          return options.length?<section key={section}><h3>{section}</h3>{options.map(([id,label])=><button key={id} type="button" className={kind===id?"active":""} aria-pressed={kind===id} onClick={()=>{selectNotificationKind(id);setCategoryDialogOpen(false);setCategoryQuery("")}}><span>{label}</span>{categoryCounts[id]!==undefined?<b>{categoryCounts[id]}</b>:null}</button>)}</section>:null;
        })}
        {categoryQuery&&!CATS.some(([id,label])=>label.toLocaleLowerCase("ja-JP").includes(categoryQuery.trim().toLocaleLowerCase("ja-JP"))||id.includes(categoryQuery.trim().toLocaleLowerCase("ja-JP")))?<p>該当する分類はありません。</p>:null}
      </div>
      <footer>数字は保存済み通知の件数です。未取得の通知は含まれません。</footer>
    </dialog>,document.body) : null}
    {ownerInbox&&<p className="minf-inbox-check" role="status">{inboxStatus.checking?"保存済み通知を確認中…":inboxStatus.error|| (inboxStatus.checkedAt?`確認 ${date(new Date(inboxStatus.checkedAt).toISOString())}${inboxStatus.latestSavedAt?` ／ 保存時刻 ${date(new Date(inboxStatus.latestSavedAt).toISOString())}`:""}`:"保存分を表示中")}</p>}
    {ownerNoticeLayout && <details className="minf-personal-fresh" open={ownerInbox?personalOpen:undefined}>
      <summary className="minf-personal-fresh-head" onClick={ownerInbox?e=>{e.preventDefault();setPersonalOpen(v=>!v)}:undefined}><span>本人通知の新着・保存分</span><small role="status">{ownerInbox&&inboxStatus.checking?"確認中":ownerInbox&&inboxStatus.error?"新着未確認（保存分）":freshCount?"新着あり · "+freshCount+"件":error?"新着未確認":loading&&(!ownerInbox||!inboxStatus.checkedAt)?"確認中":"直近24時間の新着なし（保存分）"}</small></summary>
      <HistorySearch label="新着・保存分を検索" value={personalQuery} placeholder="名前・ID・記事名・通知文" onSearch={text=>{setPersonalSearch({scope:selectionKey,text});turnPersonalPage(1)}}/>
      {!personalRows.length&&<p className="minf-personal-fresh-empty">表示できる保存済み通知はありません。</p>}
      {primaryInbox&&!ownerFilter&&<p className="minf-personal-fresh-empty">{inboxStatus.checkedAt?"端末フィルター未確認：サーバーで確認できたマガジン追加通知も保存分として表示します（未フィルター）。":"端末フィルター未確認。最新の保存通知を確認しています。"}</p>}
      <ol ref={personalScroll}>{personalRows.slice(personalStart,personalStart+PERSONAL_NOTICE_PAGE).map(row=>{
        const type=displayType(row),notice=presentation(row),label=LABEL[type]||"その他",link=personalFreshHref(row);
        const id=capturedActorId(row),known=personalPeople.scope===selectionKey?personalPeople.values.get(id):undefined;
        const actor=namedActor(row)||known?.name||ownerFilter?.names[id]||(id?"表示名の保存なし":"");const icon=personalNoticeIcon(row)||known?.image||"";
        const raw=canonical(row.raw_text),hasText=row.meta?.classification_status!=="insufficient_evidence"&&Boolean(raw);
        const creator=personalActionCreator(row,selfId);
        const avatar=<span className="minf-personal-icon" aria-hidden="true"><span>{(actor&&actor!=="表示名の保存なし"?[...actor][0]:"")||ICON_FALLBACK[type]||"🔔"}</span>{icon&&<img key={icon} src={icon} alt="" width={34} height={34} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={e=>{e.currentTarget.hidden=true}}/>}</span>;
        return <li key={String(row.id||row.meta?.event_identity||rowKey(row))} data-notice-marker={primaryInbox&&type!=="magazine_article_added"?"yes":undefined}>
          <div className="minf-personal-avatar-slot">
            {creator?<OwnerNoteActions creator={creator} creatorName={actor==="表示名の保存なし"?"":actor} className="minf-personal-creator-trigger">{avatar}</OwnerNoteActions>:avatar}
          </div>
          <details className="minf-personal-fresh-entry">
          <summary>
            <span className="minf-personal-line"><strong>{actor||label}</strong><span>{notice.subject||row.target_title||notice.title}{actor&&notice.subject?" · "+label:""}</span></span>
            <time dateTime={new Date(personalFreshAt(row)).toISOString()}>{date(new Date(personalFreshAt(row)).toISOString())}</time>
          </summary>
          <div className="minf-personal-fresh-detail">
            {hasText?<p>{raw}</p>:<p>通知本文は保存されていません。</p>}
            {link&&<a href={link} target="_blank" rel="noopener noreferrer">noteで開く ↗</a>}
          </div>
        </details></li>
      })}
      </ol>
      <div className="minf-personal-pages"><span>{personalRows.length?personalStart+1:0}〜{Math.min(personalRows.length,personalStart+PERSONAL_NOTICE_PAGE)}件 / 保存分 {personalRows.length}件</span>
      <HistoryPager label="保存済み本人通知のページ" page={shownPersonalPage} pages={personalPages} onPage={turnPersonalPage}/></div>
    </details>}
    {ownerNoticeLayout?<details className="minf-detail minf-owner-tools">
      <summary>コメント保存・履歴ツール <span>開く ▾</span></summary>
      <div className="minf-detail-body">
        <MemberInsightOutgoingComments noteId={selfId} revision={revision}/>
        <OwnerMagazineArchive key={sessionToken} account={selfId} token={sessionToken}/>
        {connectionHref&&<a className="minf-owner-note-link" href={connectionHref}>通知の連携・フィルター設定</a>}
        <a className="minf-owner-note-link" href="https://note.com/">note通知を開く ↗</a>
      </div>
    </details>:<MemberInsightOutgoingComments noteId={selfId} revision={revision}/>}
    {historyOpen && <>
    {ownerInbox&&<div className="minf-history-heading"><h3 ref={historyHeading} tabIndex={-1}>保存した通知の履歴</h3><button type="button" onClick={closeHistory}>履歴を閉じる</button></div>}
    {!ownerNoticeLayout&&selfId==="ss_yr"?<OwnerMagazineArchive key={sessionToken} account={selfId} token={sessionToken}/>:null}
    <div className={`minf-quick ${readerClass}`} role="status">
      <div className="minf-quick-save"><span>最終保存</span><strong>{latest?date(latest):"確認中…"}</strong><i>{readerLabel}</i></div>
      <div className="minf-quick-progress"><b>読込 {readerStatus?Number(readerStatus.lastRunReadCount||0):0}</b><b>保存 {readerStatus?Number(readerStatus.lastRunSavedCount||0):0}</b></div>
    </div>
    <nav className="minf-handling-tabs" aria-label="本人通知の対応状況">{[["all","すべて"],["pending","未対応"],["completed","対応済み"]].map(([id,label])=><button key={id} className={handlingStatus===id?"active":""} aria-pressed={handlingStatus===id} onClick={()=>{setPage(1);setHandlingStatus(id)}}>{label}{statusCounts[id]!==undefined?<small>{statusCounts[id]}</small>:null}</button>)}<a href="?insightMode=favorites#dashboard">★ お気に入り</a></nav>
    {pendingRows>0&&<button type="button" onClick={()=>void load(1,kind,true,selectedDay,true)}>新着・変更 {pendingRows}件を表示</button>}
    <div className="minf-all-history-scope" role="status" aria-live="polite">
      <div><strong>{hasNotificationFilters?"絞り込み中":"全履歴の表示"}</strong><span>{notificationScopeLabel}</span><small>{visibleSelection===selectionId({kind,selectedDay,handlingStatus,page,...(query?{query}:{})})?Number(total).toLocaleString("ja-JP")+"件（"+page+" / "+pages+"ページ）":"件数確認中…"}</small></div>
      <button type="button" onClick={showEveryNotification}>{hasNotificationFilters?"全件に戻す":"全件を再確認"}</button>
    </div>
    <HistorySearch label="本人通知の履歴を検索" placeholder="名前・ID・記事名・通知文" value={query} onSearch={text=>{if(text!==query){setSearch({scope:selectionKey,text});setPage(1)}}}/>
    <div className="minf-filter-panel" aria-label="本人通知の表示条件">
      <div className="minf-category-field">
        <span>分類</span>
        <select className="minf-category-native" aria-label="本人通知の分類（互換用）" tabIndex={-1} aria-hidden="true" value={kind} onChange={e=>selectNotificationKind(e.target.value)}>{CATS.map(([id,label])=><option key={id} value={id}>{label}{categoryCounts[id]!==undefined?" ("+categoryCounts[id]+")":""}</option>)}</select>
        <button type="button" className="minf-category-launcher" aria-haspopup="dialog" aria-expanded={categoryDialogOpen} onClick={()=>setCategoryDialogOpen(true)}>
          <span>{LABEL[kind]||"項目を選ぶ"}</span><small>{categoryCounts[kind]!==undefined?"("+categoryCounts[kind]+")":""} ▾</small>
        </button>
      </div>
      <label><span>日付</span><input type="date" value={selectedDay} onChange={e=>{setPage(1);setSelectedDay(e.target.value)}}/></label>
      {selectedDay?<button type="button" onClick={()=>{setPage(1);setSelectedDay("")}}>全期間</button>:<span className="minf-filter-total">全期間</span>}
    </div>
    <details className="minf-detail">
      <summary>詳細・精度・再分類 <span>開く / 閉じる ▾</span></summary>
      <div className="minf-detail-body">
        <div className="minf-reader-server"><b>{serverLabel}</b><span>{syncAt?date(syncAt):"—"}</span></div>
        <dl>
          <div><dt>端末 最終読取</dt><dd>{readerStatus?.lastRunAt?date(new Date(Number(readerStatus.lastRunAt)).toISOString()):"—"}</dd></div>
          <div><dt>今回 読取</dt><dd>{readerStatus?Number(readerStatus.lastRunReadCount||0)+"件":"—"}</dd></div>
          <div><dt>今回 保存確認</dt><dd>{readerStatus?Number(readerStatus.lastRunSavedCount||0)+"件":"—"}</dd></div>
          <div><dt>サーバー 受信</dt><dd>{syncAt?serverSync.received+"件":"—"}</dd></div>
          <div><dt>サーバー 保存確認</dt><dd>{syncAt?serverSync.confirmed+"件":"—"}</dd></div>
          <div><dt>画面確認</dt><dd>{checkedAt?date(checkedAt.toISOString()):"—"}</dd></div>
        </dl>
        <p>取得条件やnote側表示により欠落・重複・時刻ずれが起こる場合があります。重要な確認はnote本体を優先してください。</p>
        <button onClick={()=>{if(reclassifying)repairStop.current=true;else void reclassify(false)}}>{reclassifying?"再分類を停止":"未分類を再分類"}</button>
        {repairStatus?<p role="status">{repairStatus}</p>:null}{unresolved?.remaining?<p className="minf-unresolved">未解決 {unresolved.remaining}件 · 本文不足 {unresolved.insufficient}件 · 形式確認待ち {unresolved.remaining-unresolved.insufficient}件。未処理0件でも、未解決が0件になった意味ではありません。</p>:null}
        {selfId==="ss_yr"?<NotificationFormatAlerts/>:null}
        {readerStatus?.lastError?<p className="minf-reader-error">⚠ {String(readerStatus.lastError)}</p>:null}
      </div>
    </details>
    {savedDisplayAt?<p className="minf-saved-status" role="status">{error?"前回表示分・最新確認に失敗":"前回表示分・最新確認中"}<small> · {date(new Date(savedDisplayAt).toISOString())}</small></p>:null}
    {error?<div className="minf-error" role="alert"><p>{error}</p>{loadFailed?<button type="button" style={{minHeight:44,padding:"6px 14px"}} disabled={loading} onClick={()=>void load(page,kind,false,selectedDay,true)}>再試行</button>:null}</div>:null}
    {pageControls()}
    {loading&&!rows.length?<p className="minf-empty">通知を読み込み中…</p>:rows.filter(r=>matchesHandling(r,handlingStatus)).length?<div className="minf-list" onClickCapture={keepScroll}>{rows.filter(r=>matchesHandling(r,handlingStatus)).map((r,i)=>{const h=href(r),actor=actorName(r),p=presentation(r),type=displayType(r),label=r.meta?.classification_status==="insufficient_evidence"?"本文不足・種別不明":LABEL[type]||"その他",actorTop=creatorTop(r.actor_url,selfId);return <article data-notification-row={String(r.id||rowKey(r))} key={r.id||`${rowKey(r)}-${i}`} className={`type-${type}`} data-comment-context-native={["reply","comment_like","comment","membership_board","membership_board_reply"].includes(r.notification_type)||["membership_board","membership_board_reply"].includes(type)?"true":undefined}><div className="minf-meta"><span>{label}</span>{r.context_label?<b>{r.context_label}</b>:null}<time>{date(r.occurred_at||r.captured_at)}</time></div><div className="minf-who"><Avatar row={r} selfId={selfId}/><div>{actorTop?<a className="minf-actor" href={actorTop} target="_blank" rel="noreferrer">{actor}</a>:<span className="minf-actor static">{actor}</span>}</div></div><div className="minf-row-actions"><NotificationFavorite row={r} onSaved={saveRow} onError={setError}/><NotificationCompletion row={r} onSaved={saveRow} onError={setError}/></div>{h?<a className="minf-main" href={h} target="_blank" rel="noreferrer"><strong>{p.title}</strong>{p.subject?<span>{p.subject}</span>:null}{p.detail?<small>{p.detail}</small>:null}</a>:<div className="minf-main static"><strong>{p.title}</strong>{p.subject?<span>{p.subject}</span>:null}{p.detail?<small>{p.detail}</small>:null}</div>}{type==="my_article_magazine_added"?<div className="minf-return-links">{r.meta?.article_url?<a href={r.meta.article_url} target="_blank" rel="noreferrer">追加された自分の記事 ↗</a>:null}{r.meta?.magazine_url?<a href={r.meta.magazine_url} target="_blank" rel="noreferrer">追加先マガジン ↗</a>:null}</div>:null}{["reply","comment_like","comment","membership_board","membership_board_reply"].includes(r.notification_type)||["membership_board","membership_board_reply"].includes(type)?<NotificationComment row={r} onSaved={saveRow}/>:null}
    {targetLabel(r)&&h?<a className="minf-target" href={h} target="_blank" rel="noreferrer">{targetLabel(r)}</a>:null}</article>})}</div>:loadFailed?<p className="minf-empty" role="status">この分類の通知はまだ確認できていません。「再試行」で読み込み直せます。</p>:<p className="minf-empty">{selectedDay?`${dayLabel(selectedDay)} のこの分類には通知がありません。`:"この分類の通知はありません。"}</p>}
    {pageControls()}
    {kind==="other"?<p className="minf-other-note">「その他・未分類」は、現在の既知ルールに一致しなかった通知だけです。本文が欠けた旧記録は「本文不足」と明記して保持します。分類ルール更新時に「その他」の未処理分だけを自動再分類します。推測だけで別カテゴリには入れません。</p>:null}
    <button className="minf-history-toggle minf-history-end" type="button" onClick={closeHistory}>履歴を閉じる</button>
    </>}
  </section>
}

function OwnerMagazineArchive({account,token}:{account:string;token:string}){
 const [query,setQuery]=useState("");
 const[open,setOpen]=useState(false),[months,setMonths]=useState<{month:string;total:number}[]>([]),[month,setMonth]=useState(""),[page,setPage]=useState(1),[rows,setRows]=useState<Row[]>([]),[total,setTotal]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState(""),[retry,setRetry]=useState(0),[actionError,setActionError]=useState(""),[loaded,setLoaded]=useState<ArchiveActionPage|null>(null);
 useEffect(()=>{if(!open||account!=="ss_yr"||!token)return;
  const c=new AbortController();setBusy(true);setError("");setActionError("");setRows([]);
  const body=month?{action:"archive_page",month,page,...(query?{query}:{})}:{action:"archive_months"};
  const stillCurrent=()=>!c.signal.aborted&&localStorage.getItem(INSIGHT_TOKEN_KEY)===token;
  void post(body,c.signal,token).then(x=>{
   if(!stillCurrent())return;
   if(x.noteId!=="ss_yr")throw Error("アーカイブのアカウントが一致しません。");
   if(!month){setMonths(Array.isArray(x.months)?x.months:[]);return}
   if(x.month!==month||x.page!==page||!Array.isArray(x.rows))throw Error("アーカイブのページを確認できません。");
   setLoaded({month,page});setRows(repairActorRows(x.rows));setTotal(Number(x.total)||0);
  }).catch(e=>{if(stillCurrent())setError(e instanceof Error?e.message:"圧縮履歴を取得できませんでした。")}).finally(()=>{if(stillCurrent())setBusy(false)});
  return()=>c.abort();
 },[account,token,open,month,page,retry,query]);
 if(account!=="ss_yr"||!token)return null;
 const max=Math.max(1,Math.ceil(total/PAGE));
 const onSaved=(r:Row,phase?:SavePhase)=>{
  setRows(old=>{
   const source=old.find(x=>String(x.id)===String(r.id));
   const creator=source&&"favorite" in r?noteId(source.actor_url):"";
   return old.map(x=>x===source?{...x,...r}:creator&&noteId(x.actor_url)===creator
    ?{...x,favorite:r.favorite,...("favorite_creator_key" in r?{favorite_creator_key:r.favorite_creator_key}:{})}:x);
  });
  if(phase==="pending")setActionError("");
 };
 const paging=()=>month&&total>0?<HistoryPager className="minf-pager" label="圧縮履歴のページ送り" page={page} pages={max} total={total} busy={busy} onPage={setPage}/>:null;
 return <details className="minf-detail" onToggle={e=>setOpen(e.currentTarget.open)}>
   <summary>月別の圧縮履歴 <span>マガジン記事追加のみ</span></summary>
   {open&&<div className="minf-detail-body" aria-busy={busy}>
    <label><span>開く月</span> <select aria-label="開く月" value={month} onChange={e=>{setMonth(e.target.value);setPage(1);setTotal(0);setRows([])}}><option value="">月を選択</option>{months.map((x)=><option key={x.month} value={x.month}>{x.month.replace("-","年")}月（{Number(x.total).toLocaleString("ja-JP")}件）</option>)}</select></label>
    {month&&<HistorySearch label="圧縮履歴を検索" placeholder="名前・ID・記事名・通知文" value={query} onSearch={q=>{if(query!==q){setQuery(q);setPage(1);setTotal(0);setRows([])}}}/>}
    {busy?<p role="status">圧縮履歴を読み込み中…</p>:null}
    {error?<p role="alert">{error} <button type="button" onClick={()=>setRetry(v=>v+1)}>再試行</button></p>:null}
    {actionError?<p role="alert">{actionError}</p>:null}
    {month&&!busy&&!error?<p role="status">{total.toLocaleString("ja-JP")}件の保存分</p>:null}
    {paging()}
    <div className="minf-list">{loaded?.month===month&&loaded.page===page?rows.map(r=>{const h=href(r),p=presentation(r),actorTop=creatorTop(r.actor_url,account);return <article key={String(r.id)} className="type-magazine_article_added">
     <div className="minf-meta"><span>マガジン記事追加</span><time>{date(r.occurred_at||r.captured_at)}</time></div>
     <div className="minf-who"><Avatar row={r} selfId={account}/><div>{actorTop?<a className="minf-actor" href={actorTop} target="_blank" rel="noreferrer">{actorName(r)}</a>:<span className="minf-actor static">{actorName(r)}</span>}</div></div>
     <div className="minf-row-actions"><NotificationFavorite row={r} archive={{pageRef:r.archivePage?{month,page:r.archivePage}:loaded,token}} onSaved={onSaved} onError={setActionError}/><NotificationCompletion row={r} archive={{pageRef:r.archivePage?{month,page:r.archivePage}:loaded,token}} onSaved={onSaved} onError={setActionError}/></div>
     {h?<a className="minf-main" href={h} target="_blank" rel="noreferrer"><strong>{p.title}</strong>{p.subject?<span>{p.subject}</span>:null}{p.detail?<small>{p.detail}</small>:null}</a>:<div className="minf-main static"><strong>{p.title}</strong>{p.subject?<span>{p.subject}</span>:null}{p.detail?<small>{p.detail}</small>:null}</div>}
     {h&&targetLabel(r)?<a className="minf-target" href={h} target="_blank" rel="noreferrer">{targetLabel(r)}</a>:null}
    </article>}):null}</div>
    {paging()}
   </div>}
 </details>;
}


