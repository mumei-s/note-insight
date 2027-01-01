(function(){
'use strict';
if(location.hostname!=='note.com')return;
if(window.__mumeiNotificationReaderV4Loaded)return;window.__mumeiNotificationReaderV4Loaded=true;
const VERSION='3.6.40',PROTOCOL='3.6.4';
const featureOn=()=>window.__mumeiNotificationFeatureV1?.isEnabled?.()!==false;
const MAX_NOTICES=300;
const INGEST='https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-notification-ingest-v2';
const TOKEN='mumei_insight_notification_sync_token_v2:',SAVED='mumei_insight_notification_saved_v2919:',CHECK='mumei_insight_notification_checkpoint_v2922:',REPAIR='mumei_insight_notification_avatar_repair_v338:';
const SHELL='[data-mumei-notice-shell-v2958="1"]';
const ITEM='.m-navbarNoticeItem,[class*="navbarNoticeItem"],[class*="notificationItem" i],[class*="noticeItem" i],[class*="NotificationItem" i],[data-testid*="notification-item" i],[data-testid*="notice-item" i]';
const TIME_RE=/(?:たった今|昨日|\d+\s*(?:秒|分|時間|日|週|か月|ヶ月|月|年)前|\d{1,2}月\d{1,2}日|\d{4}[\/.年]\d{1,2}[\/.月]\d{1,2}日?)/u;
const NOTICE_RE=/(?:さん|通知|新しい記事|追加しました|フォロー|コメント|返信|スキ|いいね|リアクション|購入|チップ|サポート|支援|応援金|メンバー|メンバーシップ|メンシプ|プラン|加入|入会|マガジン|掲示板|話題|高評価|引用|紹介)/u;
const EXCLUDE=new Set(['settings','sitesettings','membership','memberships','notifications','messages','search','explore','login','signup']);
const isDmRoute=()=>/^\/messages\/rooms(?:\/|$)/i.test(location.pathname)&&!directPanel();
const clean=v=>String(v||'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
const stripTime=v=>clean(v).replace(/\s*(?:たった今|昨日|\d+\s*(?:秒|分|時間|日|週|か月|ヶ月|月|年)前|\d{1,2}月\d{1,2}日|\d{4}[\/.年]\d{1,2}[\/.月]\d{1,2}日?)$/u,'').trim();
const modern=()=>(typeof GM!=='undefined'&&Boolean(GM)),key=(p,id)=>p+String(id||'').toLowerCase(),sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function get(k,d){if(modern()&&typeof GM.getValue==='function')return GM.getValue(k,d);if(typeof GM_getValue==='function')return GM_getValue(k,d);return d}
async function set(k,v){if(modern()&&typeof GM.setValue==='function')return GM.setValue(k,v);if(typeof GM_setValue==='function')return GM_setValue(k,v)}
function request(url,body,headers={}){return new Promise((resolve,reject)=>{const fn=modern()&&typeof GM.xmlHttpRequest==='function'?GM.xmlHttpRequest:typeof GM_xmlhttpRequest==='function'?GM_xmlhttpRequest:null;if(!fn)return reject(new Error('USERSCRIPT_REQUEST_UNAVAILABLE'));fn({method:'POST',url,headers:{'Content-Type':'application/json',...headers},data:JSON.stringify(body),timeout:45000,onload:r=>{let p={};try{p=JSON.parse(r.responseText||'{}')}catch{};r.status>=200&&r.status<300&&p.ok!==false?resolve(p):reject(new Error(p.error||`HTTP_${r.status}`))},onerror:()=>reject(new Error('NETWORK_ERROR')),ontimeout:()=>reject(new Error('TIMEOUT'))})})}
function shown(el){if(!(el instanceof Element))return false;const r=el.getBoundingClientRect();if(r.width<1||r.height<1)return false;for(let p=el;p&&p!==document.body;p=p.parentElement){const s=getComputedStyle(p);if(p.hidden||p.getAttribute('aria-hidden')==='true'||p.hasAttribute('inert')||s.display==='none'||s.visibility==='hidden')return false}return true}
function panelEvidence(el){return shown(el)||Boolean(el?.classList?.contains('mumei-muted-v2939')&&shown(el.parentElement))}
function creatorId(v){try{const u=new URL(String(v||''),location.href),p=u.pathname.split('/').filter(Boolean),id=(p[0]||'').toLowerCase();return u.hostname.endsWith('note.com')&&p.length===1&&/^[a-z0-9_-]+$/.test(id)&&!EXCLUDE.has(id)?id:''}catch{return''}}
function accountFromDom(){const selectors=['header a[href]','nav a[href]','[class*="header" i] a[href]','[data-testid*="profile" i] a[href]'];for(const a of document.querySelectorAll(selectors.join(','))){if(!shown(a))continue;const id=creatorId(a.getAttribute('href'));if(!id)continue;const r=a.getBoundingClientRect();if(r.top<220||a.querySelector('img'))return{id}}return null}
async function account(){try{const r=await fetch('/api/v2/current_user',{credentials:'include',cache:'no-store'});if(r.ok){const j=await r.json(),u=(j.data??j).user||(j.data??j),id=String(u.urlname||u.url_name||u.username||'').toLowerCase();if(/^[a-z0-9_-]+$/.test(id))return{id}}}catch{}return null}
function rowish(el,trusted=false){if(!shown(el))return false;const t=clean(el.textContent);return t.length>=3&&t.length<=4000&&(trusted||TIME_RE.test(t))}
function outermostRows(candidates){const selected=new Set(candidates);return candidates.filter(el=>{for(let parent=el.parentElement;parent;parent=parent.parentElement)if(selected.has(parent))return false;return true})}
function rows(root){if(!root?.querySelectorAll)return[];const exact=[...root.querySelectorAll('.m-navbarNoticeItem,[data-testid="notification-item"],[data-testid="notice-item"]')].filter(el=>rowish(el,true));if(exact.length)return outermostRows(exact);const known=[...root.querySelectorAll(ITEM)].filter(el=>rowish(el,true)&&!String(el.className).includes('__'));if(known.length)return outermostRows(known);
 // The enclosing notification list is already verified. Keep unknown wording as well.
 const out=[];for(const el of root.querySelectorAll('li,[role="listitem"],a[href]')){if(!rowish(el))continue;if(out.some(x=>x.contains(el)))continue;for(let i=out.length-1;i>=0;i--)if(el.contains(out[i]))out.splice(i,1);out.push(el)}return out;
}
function tabLabel(el){return clean(el?.textContent||el?.getAttribute?.('aria-label')||el?.getAttribute?.('title')||'')}
function noticeTabs(root){if(!root?.querySelectorAll)return false;let notice=false,news=false,n=0;for(const el of root.querySelectorAll('button,a,[role="tab"],[role="button"]')){if(n++>160)break;const t=tabLabel(el);if(!/^(?:通知|お知らせ)(?:\s*\d+)?$/u.test(t)||!shown(el))continue;if(/^通知(?:\s*\d+)?$/u.test(t))notice=true;else if(/^お知らせ(?:\s*\d+)?$/u.test(t))news=true;if(notice&&news)return true}return false}
function noticeLikeRows(root){if(!root?.querySelectorAll)return 0;let n=0,seen=new Set();const candidates=[...root.querySelectorAll(ITEM),...root.querySelectorAll('li,[role="listitem"],a[href]')];for(const el of candidates){if(seen.has(el)||!panelEvidence(el))continue;seen.add(el);const t=clean(el.textContent);if(t.length<3||t.length>4000)continue;if(TIME_RE.test(t)){if(++n>=1)return n}}return n}
function directPanel(){
 const marked=document.querySelector(SHELL);if(marked&&shown(marked)&&marked!==document.body&&marked!==document.documentElement)return marked;
 if(autoPanel?.isConnected&&observedRevision===nativeRevision&&shown(autoPanel))return autoPanel;
 const exact=[...document.querySelectorAll('.m-navbarNoticeItem,[data-testid="notification-item"],[data-testid="notice-item"],[class*="navbarNoticeItem"],[class*="notificationItem" i],[class*="noticeItem" i]')];
 for(const item of exact){if(!panelEvidence(item))continue;
  let p=item.parentElement,d=0,best=null;
  while(p&&p!==document.body&&p!==document.documentElement&&d++<12){
   if(!shown(p)){p=p.parentElement;continue}
   const named=p.matches('[role="dialog"],[role="menu"],[popover],.m-navbarNotice,[class*="notificationList" i],[class*="noticeList" i]');
   if(named||noticeTabs(p))best=p;
   if(best&&noticeLikeRows(best)>=1)return best;
   const r=p.getBoundingClientRect();if(r.width>0&&r.height>0&&r.height>innerHeight*1.3)break;
   p=p.parentElement
  }
 }
 const controls=[...document.querySelectorAll('button,a,[role="tab"],[role="button"]')].filter(el=>/^(?:通知|お知らせ)(?:\s*\d+)?$/u.test(tabLabel(el))&&shown(el));
 const ns=controls.filter(el=>/^通知(?:\s*\d+)?$/u.test(tabLabel(el))),os=controls.filter(el=>/^お知らせ(?:\s*\d+)?$/u.test(tabLabel(el)));
 for(const n of ns)for(const o of os){
  let p=n.parentElement,d=0;
  while(p&&p!==document.body&&p!==document.documentElement&&d++<12){
   if(p.contains(o)&&shown(p)){
    let q=p,k=0;
    while(q&&q!==document.body&&q!==document.documentElement&&k++<7){
     if(shown(q)&&noticeLikeRows(q)>=1)return q;
     q=q.parentElement
    }
   }
   p=p.parentElement
  }
 }
 return null
}
function findPanel(){return directPanel()}
function scrollHost(panel){const xs=rows(panel);let p=xs[0]||panel;while(p&&panel.contains(p)){if(p.scrollHeight>p.clientHeight+20&&/(auto|scroll)/.test(getComputedStyle(p).overflowY))return p;if(p===panel)break;p=p.parentElement}return panel.scrollHeight>panel.clientHeight+20?panel:null}
function links(el){const out=[];for(const a of [...(el.matches('a[href]')?[el]:[]),...el.querySelectorAll('a[href]')]){try{const u=new URL(a.getAttribute('href'),location.href);if(u.hostname.endsWith('note.com'))out.push({a,u:u.href,t:clean(a.textContent)})}catch{}if(out.length>=18)break}return out}
function estimatedTime(raw){const m=clean(raw).match(/(\d+)\s*(秒|分|時間|日|週)前$/u);if(m){const unit={'秒':1000,'分':60000,'時間':3600000,'日':86400000,'週':604800000};return new Date(Date.now()-Number(m[1])*unit[m[2]]).toISOString()}return null}
function rowData(el){const raw=clean(el.textContent);if(!raw||raw.length>4000)return null;const ls=links(el),actor=ls.find(x=>creatorId(x.u))||null,target=ls.find(x=>/[?&]kind=/.test(x.u))||ls.find(x=>/\/n\/|\/m\/|\/membership|kind=|scrollpos=comment/i.test(x.u))||null,tm=el.querySelector('time[datetime]')?.getAttribute('datetime')||el.querySelector('[datetime]')?.getAttribute('datetime')||null,m=stripTime(raw).match(/^(.{1,180}?)\s*さん/u);let img=null;for(const x of el.querySelectorAll('img[src]')){const src=String(x.currentSrc||x.src||'');if(src&&!/cover|ogp|magazine/i.test(src)){img=src;break}}return{raw_text:raw,actor_name:actor?.t||m?.[1]||null,actor_url:actor?.u||null,actor_image_url:img,target_title:target?.t||null,target_url:target?.u||null,source_url:target?.u||actor?.u||'https://note.com/',occurred_at:tm||estimatedTime(raw),meta:{source:'note-notification-manual-sync-v2968',capture_source:'note-notification-reader-v4',userscript:VERSION,protocol:PROTOCOL,scan_mode:'isolated-reader-v4-bottom-to-top',event_identity:eventIdentity(el,raw,tm),verified_shell:true,time_estimated:!tm,article_url:ls.find(x=>/\/n\//.test(x.u))?.u||null,magazine_url:ls.find(x=>/\/m\//.test(x.u))?.u||null,links:ls.map(x=>({url:x.u,title:x.t}))}}}
function eventIdentity(el,raw,tm){
 const id=el.getAttribute('data-notification-id')||el.getAttribute('data-notice-id')||el.querySelector('[data-notification-id]')?.getAttribute('data-notification-id');
 if(id)return 'notice:'+id;
 for(const a of [...(el.matches('a[href]')?[el]:[]),...el.querySelectorAll('a[href]')]){try{const u=new URL(a.href);for(const k of ['notification_id','notice_id','c','comment_id'])if(u.searchParams.get(k))return 'notice:'+u.searchParams.get(k)}catch{}}
 if(tm&&!Number.isNaN(Date.parse(tm)))return 'time:'+new Date(tm).toISOString();
 // Relative labels are evidence of a date, never a durable event ID.
 const m=clean(raw).match(/(\d+)\s*(秒|分|時間|日|週)前$/u);
 if(m){const scale={'秒':1000,'分':60000,'時間':3600000,'日':86400000,'週':604800000};const at=Date.now()-Number(m[1])*scale[m[2]],bucket=Math.max(60000,scale[m[2]]);return 'estimated:'+Math.floor(at/bucket)+':'+bucket}
 return 'label:'+clean(raw).match(TIME_RE)?.[0];
}
const sig=r=>[stripTime(r.raw_text),String(r.target_url||'').split('#')[0],String(r.actor_url||'').split('?')[0],r.meta?.event_identity||r.occurred_at||'unknown'].join('|');
let scanning=false,stop=false,active=null,retryAt=0,retryFailures=0,autoComplete=false,traversalPending=false,rescanAfterCompletion=false;
const PAUSE_KEY='mumei-notification-read-paused-v1';
let lastProgress={},userPaused=false,backgroundPaused=false;window.addEventListener('mumei-notification-reader-status',e=>{lastProgress=e.detail||{}});try{userPaused=sessionStorage.getItem(PAUSE_KEY)==='1'}catch{}
function rememberPause(value){userPaused=value;try{value?sessionStorage.setItem(PAUSE_KEY,'1'):sessionStorage.removeItem(PAUSE_KEY)}catch{}}
function pauseReading(){rememberPause(true);clearTimeout(autoTimer);autoTimer=0;autoDueAt=0;pauseCapture();health(scanning?'一時停止中｜取得済み分の保存を確認しています':'一時停止しました','done',{scanning,stopping:true});return 0}
async function resumeReading(opts={}){if(scanning)return 0;rememberPause(false);stop=false;pausedPanel=null;retryAt=0;retryFailures=0;lastAutoAt=0;const result=await scan({...opts,forceNetwork:true});scheduleAuto();return result}
const OUTBOX='mumei-notification-outbox-v318:';
function readOutbox(id){try{const value=JSON.parse(localStorage.getItem(key(OUTBOX,id))||'[]');return Array.isArray(value)?value:[]}catch{throw new Error('未送信通知の保存データを確認できません')}}
function writeOutbox(id,rs){localStorage.setItem(key(OUTBOX,id),JSON.stringify(rs))}
function retain(id,rs){const pending=new Map(readOutbox(id).map(r=>[sig(r),r]));for(const r of rs)pending.set(sig(r),r);writeOutbox(id,[...pending.values()])}
function capturePending(){if(!active)return;const {a,panel,saved}=active;try{const rs=rows(panel).slice().reverse().map(rowData).filter(r=>r&&!saved.has(sig(r)));retain(a.id,rs)}catch(e){health(String(e?.message||e),'error')}}
function pauseCapture(){stop=true;window.__mumeiNotificationNetwork3300?.stop?.()}
function suspendCapture(){backgroundPaused=true;pauseCapture()}
window.addEventListener('pagehide',suspendCapture,{capture:true});
window.addEventListener('popstate',pauseCapture,{capture:true});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')suspendCapture();else resumeForeground()},{capture:true});
function health(msg,cls='',extra={}){
 try{window.dispatchEvent(new CustomEvent('mumei-notification-reader-status',{detail:{message:String(msg||''),state:String(cls||''),scanning:scanning||cls==='saving',stopping:stop,version:VERSION,...extra,userPaused}}))}catch{}
}
async function sendBatch(input,a,saved,force=false){
 if(!input.length)return 0;
 retain(a.id,input.filter(r=>force||!saved.has(sig(r))));
 const token=String(await get(key(TOKEN,a.id),'')||'');if(!token)throw new Error('PAIR_REQUIRED');
 let total=0;
 for(let i=0;i<input.length;i+=20){
  const part=input.slice(i,i+20).filter(r=>force||!saved.has(sig(r)));if(!part.length)continue;
  const current=await account();if(current?.id!==a.id)throw new Error('NOTE_ACCOUNT_CHANGED');
  const payload=part.map(r=>({...r,meta:{...(r.meta||{}),client_signature:sig(r)}}));
  const p=await request(INGEST,{noteId:a.id,notifications:payload},{'X-Ingest-Token':token});
  const sent=new Set(payload.map(sig)),confirmed=[...new Set(Array.isArray(p.confirmedClientSignatures)?p.confirmedClientSignatures.map(String).filter(s=>sent.has(s)):[])];
  for(const id of confirmed)saved.add(id);
  // Commit confirmations and checkpoint before removing anything from the outbox.
  await set(key(SAVED,a.id),[...saved]);
  if(confirmed.length){
   const last=part.filter(r=>confirmed.includes(sig(r))).at(-1),cp=await get(key(CHECK,a.id),{}),now=Date.now();
   await set(key(CHECK,a.id),{...cp,lastSaveAt:now,lastCheckAt:now,savedCount:saved.size,lastError:'',version:VERSION,boundarySignature:sig(last),boundaryEventIdentity:last.meta?.event_identity,boundaryLegacySignature:[stripTime(last.raw_text),String(last.target_url||'').split('#')[0],String(last.actor_url||'').split('?')[0]].join('|'),boundaryAt:now,boundarySource:'reader-confirmed-v318'});
   document.dispatchEvent(new Event('mumei-notification-checkpoint'));
  }
  writeOutbox(a.id,readOutbox(a.id).filter(r=>!saved.has(sig(r))));
  total+=confirmed.length;
  if(confirmed.length!==payload.length)throw new Error('一部の通知が未保存です。再読込で再試行します');
 }
 return total;
}
async function scan(opts={}){
 if(!featureOn()||isDmRoute()||(opts.automatic&&userPaused))return 0;
 if(scanning){if(opts.automatic)return 0;return pauseReading()}
 const net=window.__mumeiNotificationNetwork3300;
 if(!net?.syncCurrent){health('通信Readerを起動できません','error');return 0}
 if(!opts.automatic)rememberPause(false);
 scanning=true;stop=false;pendingCapture=false;
 if(!opts.automatic){retryAt=0;retryFailures=0;autoComplete=false}
 try{if(await get('mumei_insight_notification_feature_enabled_v1',true)===false||!featureOn())return 0;health('新着を確認中…','saving',{readCount:0,savedCount:0});const result=await net.syncCurrent(opts);retryAt=0;retryFailures=0;
  // Finish this open-panel session at the confirmed boundary. A newly rendered
  // notice, panel reopening, or explicit resume starts another delta.
  autoComplete=result?.historyComplete===true;
  traversalPending=result?.partial===true;
  if(autoComplete&&rescanAfterCompletion){rescanAfterCompletion=false;autoComplete=false;pendingCapture=true;lastAutoAt=0;}
  return Number(result?.saved||0)}
 catch(e){
  scanning=false;
  if(e?.code==='READ_STOPPED'){health('読込を停止しました','done',{scanning:false,stopping:true,partial:true,...e.progress});return 0}
  const delay=e?.retryable?Math.min(300000,30000*2**Math.min(retryFailures++,4)):0;
  retryAt=delay?Date.now()+delay:Infinity;
  health(`${String(e?.message||e)}｜${delay?Math.ceil(delay/1000)+'秒後に再試行':'再試行で続きから再開'}`,'error',{scanning:false,retryAt,errorCode:String(e?.code||''),...e.progress});return 0;
 }
 finally{scanning=false;if(userPaused&&lastProgress.state!=='error')health('一時停止しました','done',{...lastProgress,state:'done',scanning:false,stopping:true});else if(pendingCapture&&!stop)scheduleAuto(80)}
}
let autoTimer=0,autoDueAt=0,autoPanel=null,pausedPanel=null,lastAutoAt=0,panelMissingAt=0,lastIdleProbe=Date.now(),nativeRevision=0,observedRevision=-1;
const observedNoticeKeys=new Map();
let observedNoticeOrder=[];
function resetNoticeKeys(){observedNoticeKeys.clear();observedNoticeOrder=[];observedRevision=-1}
function noticeKeys(panel){
 const eligible=el=>panelEvidence(el)&&!el.closest('[data-mumei-notification-controls],#mumei-notification-filter-continuation-v4,#mumei-v3-saved-boundary-v3223,[data-mumei-checkpoint]');
 let candidates=[...panel.querySelectorAll(ITEM)].filter(eligible);
 if(!candidates.length)candidates=[...panel.querySelectorAll('li,[role="listitem"],a[href]')].filter(el=>eligible(el)&&TIME_RE.test(clean(el.textContent)));
 return outermostRows(candidates).slice(0,MAX_NOTICES).map(el=>[
  el.getAttribute('data-notification-id')||el.getAttribute('data-notice-id')||el.querySelector('[data-notification-id],[data-notice-id]')?.getAttribute('data-notification-id')||el.querySelector('[data-notice-id]')?.getAttribute('data-notice-id')||'',
  el.querySelector('time[datetime]')?.getAttribute('datetime')||'',stripTime(el.textContent),
  links(el).map(x=>x.u).join(' ')
 ].join('|'));
}
function watchNoticeKeys(panel,initial){
 const keys=noticeKeys(panel),counts=new Map();for(const key of keys)counts.set(key,(counts.get(key)||0)+1);
 const changed=!initial&&[...counts].some(([key,count])=>count>(observedNoticeKeys.get(key)||0));
 // The official list is newest first. After a confirmed full/delta read, an
 // unchanged prefix followed only by older tail rows is native pagination,
 // not a new head. Keep observing those identities without rereading page 1.
 // Prepends, changes to existing bodies and incomplete reads still recheck.
 // An ID-less repeated key cannot prove it is simply an older native page.
 const olderTail=autoComplete&&!pendingCapture&&!scanning&&!traversalPending&&observedNoticeOrder.length>0&&keys.length>observedNoticeOrder.length&&observedNoticeOrder.every((key,index)=>keys[index]===key)&&!keys.slice(observedNoticeOrder.length).some(key=>key.startsWith('|')&&observedNoticeKeys.has(key));
 for(const [key,count] of counts)observedNoticeKeys.set(key,Math.max(count,observedNoticeKeys.get(key)||0));
 observedNoticeOrder=keys;
 while(observedNoticeKeys.size>1200)observedNoticeKeys.delete(observedNoticeKeys.keys().next().value);
 if(changed&&!olderTail){if(scanning||traversalPending)rescanAfterCompletion=true;pendingCapture=true;autoComplete=false;lastAutoAt=0;}
}
// An explicit action while the panel is absent distinguishes a fast user reopen
// from a temporary empty render. No fetch hooks or diagnostic uploads are added.
function explicitPanelReopen(){if(autoPanel&&!findPanel()){autoPanel=null;panelMissingAt=0;autoComplete=false;lastAutoAt=0;resetNoticeKeys();if(scanning||traversalPending)rescanAfterCompletion=true;}}
document.addEventListener('pointerdown',explicitPanelReopen,true);
document.addEventListener('click',explicitPanelReopen,true);
let capturedSignature='',pendingCapture=false;
document.addEventListener('mumei-notification-captured',e=>{
 const next=String(e.detail?.signature||'');if(!next)return;
 // A native page 2+ response is older pagination. The network journal still
 // owns its normal page traversal/save; this event must not start over at 1.
 const page=Number(e.detail?.page);
 if(e.detail?.pagination===true||Number.isSafeInteger(page)&&page>1){scheduleAuto(80);return}
 if(next===capturedSignature)return;
 capturedSignature=next;
 if(scanning||traversalPending)rescanAfterCompletion=true;
 pendingCapture=true;lastAutoAt=0;autoComplete=false;scheduleAuto(80);
});
function scheduleAuto(delay=150){
 const wait=Math.max(0,Number(delay)||0),due=Date.now()+wait;
 // Keep the earliest due scan even when note redraws repeatedly.
 if(autoTimer&&wait>0&&autoDueAt<=due)return;
 clearTimeout(autoTimer);autoDueAt=due;
 autoTimer=setTimeout(()=>{
  autoTimer=0;autoDueAt=0;
  if(!featureOn()){pauseCapture();return}
  if(userPaused)return;
  const panel=isDmRoute()?null:findPanel();
  if(!panel){
   if(autoPanel){if(!panelMissingAt)panelMissingAt=Date.now();const wait=500-(Date.now()-panelMissingAt);if(wait>0){scheduleAuto(wait);return}}
   if(scanning){stop=true;window.__mumeiNotificationNetwork3300?.stop?.()}autoPanel=null;pausedPanel=null;panelMissingAt=0;resetNoticeKeys();if(!scanning)stop=false;return
  }
  // If the panel was genuinely absent across the grace interval, reopening
  // is a new session even when note reuses the same DOM node. A quick React
  // reparent/replacement with identical content keeps the confirmed boundary.
  if(autoPanel&&panelMissingAt&&Date.now()-panelMissingAt>=500){
   autoPanel=null;pausedPanel=null;autoComplete=false;lastAutoAt=0;resetNoticeKeys();
   if(scanning||traversalPending)rescanAfterCompletion=true;
  }
  panelMissingAt=0;
  const opening=!autoPanel;
  // Reopening the bell is automatic navigation, not an explicit retry. Keep
  // finite transport cooldowns (including their failure streak), so article Back
  // cannot hammer a rate-limited endpoint. Terminal errors may be cleared here:
  // the user can have switched note accounts or repaired pairing while away.
  if(opening){stop=false;pausedPanel=null;if(!Number.isFinite(retryAt)){retryAt=0;retryFailures=0}autoComplete=false;lastAutoAt=0;resetNoticeKeys()}
  if(opening||autoPanel!==panel||observedRevision!==nativeRevision){watchNoticeKeys(panel,opening);observedRevision=nativeRevision;window.__mumeiV3Checkpoint325?.mark?.()}autoPanel=panel;
  if(scanning||document.visibilityState==='hidden')return;
  if(stop){pausedPanel=panel;return}
  if(pausedPanel===panel)return;
  if(Date.now()<retryAt)return;
  if(autoComplete&&!pendingCapture)return;
  if(autoPanel===panel&&Date.now()-lastAutoAt<5000)return;
  autoPanel=panel;lastAutoAt=Date.now();void scan({automatic:true});
 },wait);
}
setTimeout(()=>scheduleAuto(),80);
const OWNED_NOTICE='[data-mumei-notification-controls],#mumei-notification-filter-continuation-v4,#mumei-v3-saved-boundary-v3223,[data-mumei-checkpoint]';
const NOTICE_SURFACE=SHELL+',.m-navbarNotice,.m-navbarNoticeItem,[class*="navbarNoticeItem"],[class*="notificationList" i],[class*="noticeList" i],[class*="notificationItem" i],[class*="noticeItem" i],[data-testid*="notification-item" i],[data-testid*="notice-item" i]';
function noticeMutation(record){
 const target=record.target instanceof Element?record.target:record.target.parentElement;
 if(target?.closest?.(OWNED_NOTICE))return false;
 if(record.type==='childList'){const nodes=[...record.addedNodes,...record.removedNodes];if(nodes.length&&nodes.every(node=>node instanceof Element&&node.matches(OWNED_NOTICE)))return false}
 if(autoPanel&&(!autoPanel.isConnected||target&&autoPanel.contains(target)))return true;
 if(target?.closest?.(NOTICE_SURFACE))return true;
 if(record.type==='characterData')return false;
 for(const node of [...record.addedNodes,...record.removedNodes]){
  if(!(node instanceof Element))continue;
  if(node.matches(NOTICE_SURFACE)||node.querySelector?.(NOTICE_SURFACE))return true;
 }
 return false;
}
function observe(){
 if(!document.documentElement){document.addEventListener('DOMContentLoaded',observe,{once:true});return}
 new MutationObserver(records=>{
  if(typeof document==='undefined'||!document.documentElement||document.visibilityState==='hidden'||/^\/messages\/rooms(?:\/|$)/i.test(location.pathname))return;
  if(records.some(noticeMutation)){nativeRevision++;scheduleAuto(150)}
 }).observe(document.documentElement,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['href','datetime','data-notice-id','data-notification-id']})
}observe();
// Native notification additions wake the reader immediately; a light fallback
// checks unknown layouts every 30 seconds instead of scanning all note pages.
const poll=setInterval(()=>{
 if(document.visibilityState==='hidden'||/^\/messages\/rooms(?:\/|$)/i.test(location.pathname))return;
 const now=Date.now(),active=Boolean(autoPanel&&autoPanel.isConnected)||Boolean(document.querySelector(SHELL))||/^\/notifications(?:\/|$)/i.test(location.pathname);
 if(now-lastIdleProbe>=30000){lastIdleProbe=now;if(!autoPanel?.matches(SHELL))nativeRevision++;scheduleAuto(200)}else if(active)scheduleAuto(200)
},5000);
window.addEventListener('pagehide',()=>{clearTimeout(autoTimer);autoTimer=0;autoDueAt=0;window.__mumeiNotificationNetwork3300?.stop?.()});
function resumeForeground(){
 if(document.visibilityState==='hidden')return;
 if(backgroundPaused){
  backgroundPaused=false;nativeRevision++;
  // Browser suspension is temporary; an explicit user pause remains in force.
  // The same DOM panel can survive an app switch, so it needs a fresh delta
  // even when note has not yet rendered its newest rows.
  if(userPaused||!featureOn())return;
  stop=false;pausedPanel=null;autoComplete=false;pendingCapture=true;lastAutoAt=0;
  scheduleAuto(0);return;
 }
 scheduleAuto();
}
window.addEventListener('pageshow',resumeForeground);
window.addEventListener('focus',resumeForeground);
window.addEventListener('mumei-notification-feature-changed',e=>{
 clearTimeout(autoTimer);autoTimer=0;autoDueAt=0;autoPanel=null;pausedPanel=null;lastAutoAt=0;panelMissingAt=0;resetNoticeKeys();
 if(e.detail?.enabled){stop=false;scheduleAuto(0)}else pauseCapture();
});
window.__mumeiNotificationReaderV4={version:VERSION,pause:pauseReading,resume:resumeReading,isPaused:()=>userPaused,scan,scheduleAuto,rowData,visibleRows:()=>rows(findPanel()),findPanel,directPanel,isDmRoute};
})();

