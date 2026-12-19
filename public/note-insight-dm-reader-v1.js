(function(){
'use strict';
if(location.hostname!=='note.com')return;
if(window.__mumeiInsightDmReaderV1)return;window.__mumeiInsightDmReaderV1=true;
const VERSION='1.4.23';
const INGEST='https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-dm-ingest';
const TOKEN='mumei_insight_dm_sync_token_v1:';
const CHECK='mumei_insight_dm_checkpoint_v1:',QUEUE='mumei_insight_dm_queue_v1:',SAVED='mumei_insight_dm_saved_v1:',DONE='mumei_dm_just_completed_v1';
const MAX_ROOMS=500,MAX_SCROLL=1200,MAX_MESSAGES=5000;
const OUTBOX='mumei_dm_outbox_v140:';
let interrupted=false,manualPaused=false,roomRunning=false;
function stop(){interrupted=true;manualPaused=true;listReceipt=null}
function suspend(){interrupted=true}
window.addEventListener('pagehide',suspend,{capture:true});
window.addEventListener('popstate',()=>{if(!dmRoute())suspend()});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')suspend();else window.__mumeiInsightDmReaderV1Api?.schedule?.(180)});
function pending(id){try{return JSON.parse(localStorage.getItem(key(OUTBOX,id))||'[]')}catch{return[]}}
function retainMessages(id,rows){const map=new Map(pending(id).map(r=>[r.message_key,r]));for(const r of rows)map.set(r.message_key,r);localStorage.setItem(key(OUTBOX,id),JSON.stringify([...map.values()]))}

const modern=()=>(typeof GM!=='undefined'&&Boolean(GM)),key=(p,id)=>p+String(id||'').toLowerCase(),sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function get(k,d){try{if(modern()&&typeof GM.getValue==='function')return await GM.getValue(k,d);if(typeof GM_getValue==='function')return GM_getValue(k,d)}catch{}return d}
async function set(k,v){try{if(modern()&&typeof GM.setValue==='function')return await GM.setValue(k,v);if(typeof GM_setValue==='function')return GM_setValue(k,v)}catch{}}
function request(url,body,headers={}){return new Promise((resolve,reject)=>{const fn=modern()&&typeof GM.xmlHttpRequest==='function'?GM.xmlHttpRequest:typeof GM_xmlhttpRequest==='function'?GM_xmlhttpRequest:null;if(!fn)return reject(new Error('USERSCRIPT_REQUEST_UNAVAILABLE'));fn({method:'POST',url,headers:{'Content-Type':'application/json',...headers},data:JSON.stringify(body),timeout:60000,onload:r=>{let p={};try{p=JSON.parse(r.responseText||'{}')}catch{};r.status>=200&&r.status<300&&p.ok!==false?resolve(p):reject(new Error(p.error||('HTTP_'+r.status)))},onerror:()=>reject(new Error('NETWORK_ERROR')),ontimeout:()=>reject(new Error('TIMEOUT'))})})}
const clean=v=>String(v||'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
const dmRoute=()=>/^\/messages\/rooms(?:\/|$)/i.test(location.pathname)&&!notificationOpen();
const rootRoute=()=>/^\/messages\/rooms\/?$/i.test(location.pathname);
const shown=el=>{if(!el||el.nodeType!==1)return false;const doc=el.ownerDocument||document,w=doc.defaultView||window,r=el.getBoundingClientRect();if(r.width<1||r.height<1)return false;for(let p=el;p&&p!==doc.body;p=p.parentElement){const s=w.getComputedStyle(p);if(p.hidden||p.getAttribute('aria-hidden')==='true'||s.display==='none'||s.visibility==='hidden')return false}return true};
// note opens the bell over the DM page without changing the URL. This module
// must also work when the notification userscript is not installed.
function notificationOpen(){
 const labels=[...document.querySelectorAll('button,a,[role="tab"],[role="button"],div,span')].filter(el=>el.childElementCount<2&&/^(?:通知|お知らせ)(?:\s*\d+)?$/u.test(clean(el.textContent))&&shown(el));
 const notices=labels.filter(el=>/^通知/u.test(clean(el.textContent))),news=labels.filter(el=>/^お知らせ/u.test(clean(el.textContent)));
 for(const n of notices)for(const o of news){let p=n.parentElement,depth=0;while(p&&p!==document.body&&p!==document.documentElement&&depth++<8){if(p.contains(o)&&shown(p)&&!p.querySelector('textarea,[contenteditable="true"],[role="textbox"]'))return true;p=p.parentElement}}
 return [...document.querySelectorAll('.m-navbarNotice,[class*="notificationList" i],[class*="noticeList" i]')].some(el=>shown(el)&&Boolean(el.querySelector('[class*="noticeItem" i],[class*="notificationItem" i],[data-testid="notification-item"]')));
}
function reconcileSurface(){if(dmRoute())return true;interrupted=true;document.getElementById('mumei-dm-reader-status')?.remove();return false}
// Account/navigation menus can cover the DM page without changing its URL.
// This is a presentation guard only: do not pause reading or change checkpoints.
function statusMenuOpen(){
 const visible=el=>{if(!shown(el))return false;const r=el.getBoundingClientRect();if(r.bottom<=0||r.right<=0||r.top>=(innerHeight||document.documentElement.clientHeight)||r.left>=(innerWidth||document.documentElement.clientWidth))return false;for(let p=el;p&&p!==document.body;p=p.parentElement)if(getComputedStyle(p).opacity==='0')return false;return true};
 const overlay='[role="dialog"],[role="menu"],[aria-modal="true"],dialog[open]';
 for(const el of document.querySelectorAll(overlay))if(visible(el)&&!el.closest('#mumei-dm-reader-status,[data-mumei-dm-reader-frame]'))return true;
 // note's mobile account menu is not guaranteed to expose an ARIA role.
 // Require several distinct account actions inside one positioned overlay
 // surface, rather than hiding for a matching word in a message or page link.
 const labels=new Map();
 for(const el of document.querySelectorAll('a,button,[role="menuitem"]')){
  const value=clean(el.textContent);
  if(/^(?:自分の記事|下書き|購入した|スキした|最近見た)$/u.test(value)&&shown(el))labels.set(el,value);
 }
 if(new Set(labels.values()).size<3)return false;
 for(const el of labels.keys())for(let p=el.parentElement;p&&p!==document.body&&p!==document.documentElement;p=p.parentElement){
  if(!/^(?:fixed|absolute)$/u.test(getComputedStyle(p).position))continue;
  if(visible(p)&&new Set([...labels].filter(([node])=>p.contains(node)).map(([,label])=>label)).size>=3)return true;
  // A closed/offscreen menu must not borrow a visible positioned app ancestor.
  break;
 }
 return false;
}

const ROOM_ID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function roomKeyFromUrl(v){try{const u=new URL(String(v||''),location.href),m=u.pathname.match(/^\/messages\/rooms\/([^/?#]+)/i),id=m&&m[1]?m[1]:'';return ROOM_ID_RE.test(id)?id:''}catch{return''}}
function creatorId(v){try{const u=new URL(String(v||''),location.href),p=u.pathname.split('/').filter(Boolean),id=String(p[0]||'').toLowerCase();return u.hostname.endsWith('note.com')&&p.length===1&&/^[a-z0-9_-]+$/.test(id)&&!['messages','settings','notifications'].includes(id)?id:''}catch{return''}}
async function account(){
 const controller=new AbortController();let timer;
 const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new Error('DM_IDENTITY_TIMEOUT'))},12000)});
 try{return await Promise.race([(async()=>{const r=await fetch('/api/v2/current_user',{credentials:'include',cache:'no-store',signal:controller.signal});if(!r.ok)return null;const j=await r.json(),u=(j.data??j).user||(j.data??j),id=String(u.urlname||u.url_name||u.username||'').toLowerCase();return/^[a-z0-9_-]+$/.test(id)?{id}:null})(),deadline])}catch{return null}finally{clearTimeout(timer)}
}
function hash(v){let a=2166136261,b=2246822519;for(let i=0;i<v.length;i++){const c=v.charCodeAt(i);a=Math.imul(a^c,16777619);b=Math.imul(b^c,3266489917)}return((a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0'))}
function relativeTime(raw){const m=clean(raw).match(/(\d+)\s*(秒|分|時間|日|週)前/u);if(!m)return null;const u={'秒':1000,'分':60000,'時間':3600000,'日':86400000,'週':604800000};return new Date(Date.now()-Number(m[1])*u[m[2]]).toISOString()}
function roomAnchors(doc=document){const map=new Map(),base=doc.defaultView?.location?.href||location.href;for(const a of doc.querySelectorAll('a[href]')){if(!shown(a))continue;const href=a.getAttribute('href')||'',k=roomKeyFromUrl(href);if(!k)continue;const u=new URL(href,base);u.hash='';map.set(k,{a,url:u.href,key:k})}return[...map.values()]}
function roomData(x){const a=x.a,candidate=a.closest('li,[role="listitem"],article')||a.parentElement,box=candidate&&new Set([...candidate.querySelectorAll('a[href]')].map(el=>roomKeyFromUrl(el.getAttribute('href'))).filter(Boolean)).size===1?candidate:a;const text=clean((box&&box.textContent)||a.textContent),img=box&&box.querySelector?box.querySelector('img[src]'):null;let peerUrl=null,peerId=null;for(const l of (box&&box.querySelectorAll?box.querySelectorAll('a[href]'):[])){const id=creatorId(l.getAttribute('href'));if(id){peerId=id;peerUrl=new URL(l.getAttribute('href'),location.href).href;break}}const dt=box&&box.querySelector?box.querySelector('time[datetime],[datetime]'):null,timestamp=dt&&dt.getAttribute('datetime')||null;let name=clean((img&&img.getAttribute('alt'))||a.getAttribute('aria-label')||a.textContent).replace(/\s+(?:たった今|昨日|\d+\s*(?:秒|分|時間|日|週)前).*$/u,'').replace(/とのメッセージ(?:（未読のメッセージがあります）)?$/u,'').trim().slice(0,300)||null;
 const row={thread_key:x.key,room_url:x.url,peer_note_id:peerId,peer_name:name,peer_url:peerUrl,peer_image_url:img?String(img.currentSrc||img.src||''):null,last_message_at:timestamp,meta:{preview:text.slice(0,4000),source:'note-dm-room-list-v1'}};
 // Compare the displayed time label, not a new estimate derived from Date.now()
 // on every tick. Keep the absolute datetime when note supplies one.
 const signature=hash(JSON.stringify([row,text]));
 if(!timestamp)row.last_message_at=relativeTime(text);
 return {row,signature};
}
function previewMessage(t){let raw=clean(t?.meta?.preview||'');if(!raw)return null;const name=clean(t?.peer_name||'');let body=raw;if(name&&body.startsWith(name))body=body.slice(name.length).trim();body=body.replace(/とのメッセージ(?:（未読のメッセージがあります）)?/u,'').replace(/(?:たった今|昨日|約?\d+\s*(?:秒|分|時間|日|週)前)$/u,'').trim();if(!body)return null;return{thread_key:t.thread_key,message_key:'preview:'+t.thread_key+':'+hash(body),direction:'unknown',sender_name:t.peer_name||null,sender_url:t.peer_url||null,sender_image_url:t.peer_image_url||null,body,sent_at:t.last_message_at||null,raw_text:raw,attachment_name:null,attachment_url:null,attachment_type:null,meta:{source:'note-dm-room-preview-v130',preview:true}}}
const EDITOR='textarea,[contenteditable="true"],[contenteditable="plaintext-only"],[role="textbox"]';
function textbox(doc=document){return[...doc.querySelectorAll(EDITOR)].find(shown)||null}
function composing(){const el=document.activeElement;return Boolean(el&&el!==document.body&&(el.matches?.(EDITOR)||el.closest?.('[contenteditable="true"],[contenteditable="plaintext-only"],[role="textbox"]')))}
function candidateNodes(root){
 if(!root)return[];
 const selector='[class*="whitespace-pre-wrap"],[class*="whitespace-pre-line"],[class*="MessageContent" i] [class*="text" i],[class*="MessageBubble" i],[class*="message_body" i],[class*="message-content" i],[data-message-id],[data-testid*="message" i],[class*="messageItem" i],[class*="chatItem" i],[class*="bubble" i],[class*="messageBody" i],[class*="messageText" i],[class*="message_content" i],[class*="message_text" i],[class*="message-body" i],[class*="message-text" i]';
 const primary=[...root.querySelectorAll(selector)];
 let all=(primary.length?primary:[...root.querySelectorAll('p,li,[role="listitem"],article')]).filter(el=>{
  if(!shown(el)||el.closest(EDITOR)||el.closest('nav,header,form,button,aside,time,[role="button"]')||el.querySelector(EDITOR+',a[href*="/messages/rooms/"]'))return false;
  const text=clean(el.textContent);if(/^(?:既読|未読|送信|メッセージを入力|\d{1,2}:\d{2}|\d+\s*(?:秒|分|時間|日)前)$/.test(text))return false;return (text.length>0&&text.length<=12000)||Boolean(el.querySelector('a[download],img[src]'));
 });
 // A wrapper around several bubbles must not become one combined message.
 return all.filter(el=>!all.some(child=>child!==el&&el.contains(child)));
}
function conversationRoot(doc=document){const input=textbox(doc),win=doc.defaultView||window;if(input){let p=input.parentElement,best=null,d=0;while(p&&p!==doc.body&&p!==doc.documentElement&&d++<14){if(shown(p)){const xs=candidateNodes(p),roomLinks=p.querySelectorAll('a[href*="/messages/rooms/"]').length;if(xs.length&&roomLinks<3)best=p;const r=p.getBoundingClientRect();if(best&&r.height>(win.innerHeight||800)*.7)break}p=p.parentElement}if(best)return best}for(const root of doc.querySelectorAll('main,[role="main"],section,[class*="message" i],[class*="chat" i],[class*="conversation" i]')){if(!shown(root))continue;const xs=candidateNodes(root),roomLinks=root.querySelectorAll('a[href*="/messages/rooms/"]').length;if(xs.length&&roomLinks<3)return root}return null}
function scrollHost(root){
 if(!root)return null;const doc=root.ownerDocument||document,w=doc.defaultView||window;
 const scrollable=el=>el&&el.scrollHeight>el.clientHeight+12&&/(auto|scroll)/.test(w.getComputedStyle(el).overflowY);
 for(const node of candidateNodes(root)){for(let p=node;p&&p!==doc.documentElement;p=p.parentElement)if(scrollable(p))return p}
 for(const el of root.querySelectorAll('div,section,main'))if(shown(el)&&scrollable(el)&&candidateNodes(el).length)return el;
 const page=doc.scrollingElement||doc.documentElement;return page?.scrollHeight>page?.clientHeight+12?page:null;
}
function direction(el,root,me){const meta=clean([el.getAttribute('data-testid'),el.getAttribute('data-direction'),el.getAttribute('class'),el.getAttribute('aria-label')].join(' ')).toLowerCase();if(/(?:outgoing|sent|mine|my-message|from-me|self)/.test(meta))return'outbound';if(/(?:incoming|received|from-them|other)/.test(meta))return'inbound';for(const a of el.querySelectorAll('a[href]')){const id=creatorId(a.getAttribute('href'));if(id)return id===me?'outbound':'inbound'}const rr=root.getBoundingClientRect(),r=el.getBoundingClientRect(),center=r.left+r.width/2;if(center>rr.left+rr.width*.62)return'outbound';if(center<rr.left+rr.width*.38)return'inbound';return'unknown'}
function messageData(el,threadKey,root,me,duplicateFromNewest=0){const raw=String(el.innerText||el.textContent||'').replace(/\r\n?/g,'\n').trim(),dt=el.querySelector('time[datetime],[datetime]'),tm=dt&&dt.getAttribute('datetime')||relativeTime(raw),dir=direction(el,root,me),baseHref=el.ownerDocument?.defaultView?.location?.href||location.href;let senderUrl=null,senderName=null,senderImage=null;for(const a of el.querySelectorAll('a[href]')){const id=creatorId(a.getAttribute('href'));if(id){senderUrl=new URL(a.getAttribute('href'),baseHref).href;senderName=clean(a.textContent)||id;break}}const img=[...el.querySelectorAll('img[src]')].find(x=>!/emoji|stamp|attachment|upload/i.test(String(x.className||'')+' '+String(x.alt||'')));if(img)senderImage=String(img.currentSrc||img.src||'');let attachmentUrl=null,attachmentName=null,attachmentType=null;for(const a of el.querySelectorAll('a[href]')){const href=String(a.href||'');if(!href||creatorId(href)||/\/messages\/rooms/i.test(href))continue;attachmentUrl=href;attachmentName=clean(a.getAttribute('download')||a.textContent)||null;attachmentType=/\.(?:png|jpe?g|gif|webp|heic)(?:$|\?)/i.test(href)?'image':'file';break}if(!attachmentUrl){const ai=[...el.querySelectorAll('img[src]')].find(x=>x!==img);if(ai){attachmentUrl=String(ai.currentSrc||ai.src||'');attachmentName=clean(ai.alt)||null;attachmentType='image'}}let body=raw;if(senderName&&body.startsWith(senderName))body=body.slice(senderName.length).trim();body=body.replace(/\s*(?:既読|未読)?\s*(?:たった今|昨日|\d+\s*(?:秒|分|時間|日|週)前)?$/u,'').trim();const domId=el.closest('[data-message-id]')?.getAttribute('data-message-id')||el.getAttribute('data-message-id')||el.getAttribute('data-id')||el.getAttribute('id')||'',base=[threadKey,domId,dt?.getAttribute('datetime')||'',dir,body,attachmentUrl||'',duplicateFromNewest].join('|');return{thread_key:threadKey,message_key:domId?('dom:'+threadKey+':'+domId):('sig:'+hash(base)),direction:dir,sender_name:senderName,sender_url:senderUrl,sender_image_url:senderImage,body:body||null,sent_at:tm,raw_text:raw||null,attachment_name:attachmentName,attachment_url:attachmentUrl,attachment_type:attachmentType,meta:{source:'note-dm-dom-v1',room_url:baseHref,time_estimated:!dt}}}
async function save(a,threads,messages){const token=String(await get(key(TOKEN,a.id),'')||'');if(!token)throw new Error('DM_PAIR_REQUIRED');return request(INGEST,{noteId:a.id,threads,messages},{'X-Ingest-Token':token})}

// Only list metadata is deduplicated. Never use a receipt to skip a room scan,
// message save, identity check or checkpoint. No previews enter persistent cache.
const LIST_RECHECK_MS=5*60*1000;
let listReceipt=null;
async function saveRoomList(a,threads){
 if(!threads.length)return;
 const readToken=async()=>String(await get(key(TOKEN,a.id),'')||'');
 const token=await readToken();
 if(!token){listReceipt=null;throw new Error('DM_PAIR_REQUIRED')}
 if(listReceipt?.id!==a.id||listReceipt.token!==token)listReceipt={id:a.id,token,rows:new Map()};
 const receipt=listReceipt,now=Date.now(),visible=new Set(threads.map(t=>t.row.thread_key));
 for(const id of receipt.rows.keys())if(!visible.has(id))receipt.rows.delete(id);
 const dirty=threads.filter(({row,signature})=>{
  const prior=receipt.rows.get(row.thread_key);
  return !prior||prior.signature!==signature||now<prior.at||now-prior.at>=LIST_RECHECK_MS;
 });
 for(let i=0;i<dirty.length;i+=MAX_ROOMS){
  if(i>0&&(await readToken())!==token){listReceipt=null;throw new Error('DM_PAIR_CHANGED')}
  if(interrupted||manualPaused||listReceipt!==receipt)return;
  const batch=dirty.slice(i,i+MAX_ROOMS),part=batch.map(t=>t.row);
  // An interrupted upload may have partially committed. Even a later revert
  // must be retried until the complete thread-only batch has been confirmed.
  for(const row of part)receipt.rows.delete(row.thread_key);
  const reply=await request(INGEST,{noteId:a.id,threads:part,messages:[]},{'X-Ingest-Token':token});
  if(reply.ok===true&&reply.noteId===a.id&&reply.threadCount===part.length){
   const at=Date.now();
   for(const {row,signature} of batch)receipt.rows.set(row.thread_key,{signature,at});
  }
 }
}
function cloak(on){try{if(on){document.documentElement.style.setProperty('visibility','hidden','important');document.documentElement.setAttribute('data-mumei-dm-scan-cloak','1')}else if(document.documentElement.hasAttribute('data-mumei-dm-scan-cloak')){document.documentElement.style.removeProperty('visibility');document.documentElement.removeAttribute('data-mumei-dm-scan-cloak')}}catch{}}
async function scanRoom(a,threadKey,doc=document,roomUrl=location.href,alive=()=>true,rescue){
 const network=window.__mumeiDmNetworkV2;
 const roomAlive=()=>alive()&&roomKeyFromUrl(doc.defaultView?.location?.href||doc.location?.href||roomUrl)===threadKey;
 const progress=async p=>{if(!roomAlive()||interrupted)return;const prior=await get(key(CHECK,a.id),{});if(p.stage==='delta'&&!p.saved&&prior.lastRunComplete&&prior.lastThreadKey===threadKey)return;await updateCheck(a,{scope:'room',phase:p.stage,lastRunAt:Date.now(),lastReadCount:p.read,lastSavedCount:p.saved,storedMessageCount:p.stored,lastThreadKey:threadKey,lastRunComplete:false,lastError:'',lastRunMode:'automatic'})};
 const typing=()=>doc===document&&composing();
 const directRead=()=>typing()?null:network?.readHistory?.(threadKey,a.id,{shouldStop:()=>interrupted||typing()||!roomAlive()||!dmRoute(),onProgress:progress});
 if(!roomAlive())return{read:0,saved:0,complete:false,stopped:true};
 const direct=await directRead();
 if(direct)return direct;
 const structured=network?.fromDocument?.(doc,roomUrl,a.id)||[];
 // The hidden frame already downloaded the room HTML. Its embedded data uses
 // exactly the same parser as readRoom. A cached snapshot alone is not proof
 // that the current document supplied messages for the requested room.
 if(rescue&&!structured.some(row=>row.thread_key===threadKey&&row.message_key?.startsWith('api:'+threadKey+':'))){
  if(!roomAlive())return{read:0,saved:0,complete:false,stopped:true};
  await rescue();
  if(!roomAlive()||interrupted||composing()||!dmRoute())return{read:0,saved:0,complete:false,stopped:true};
 }
 let root=null;
 for(let i=0;i<60&&!interrupted&&roomAlive();i++){root=conversationRoot(doc);if(root||structured.length||network?.snapshot?.(threadKey)?.length)break;await sleep(180)}
 if(!root&&!structured.length&&!network?.snapshot?.(threadKey)?.length)throw new Error('DM_CONVERSATION_NOT_FOUND');
 const map=new Map(),knownRaw=await get(key(SAVED,a.id)+':'+threadKey,[]),confirmed=new Set(Array.isArray(knownRaw)?knownRaw:[]);
 let saved=0,read=0,stable=0,lastHeight=-1,lastCount=-1,reachedEnd=false;
 const capture=()=>{
  if(interrupted||!roomAlive())return;
  root=conversationRoot(doc)||root;
  const apiRows=[...structured,...(network?.snapshot?.(threadKey)||[])].filter(m=>m.thread_key===threadKey);
  if(apiRows.length){for(const row of apiRows)map.set(row.message_key,row)}
  else if(root){const repeats=new Map();for(const el of candidateNodes(root).slice().reverse()){const text=clean(el.textContent),index=repeats.get(text)||0;repeats.set(text,index+1);const m=messageData(el,threadKey,root,a.id,index);if(m.body||m.attachment_url)map.set(m.message_key,m)}}
  retainMessages(a.id,[...map.values()].filter(m=>!confirmed.has(m.message_key)));read=map.size;
 };

 const flush=async()=>{
  let rows=pending(a.id).filter(m=>m.thread_key===threadKey&&!confirmed.has(m.message_key));
  while(rows.length){
   const me=await account();if(me?.id!==a.id)throw new Error('NOTE_ACCOUNT_CHANGED');
   const part=rows.slice(0,50),p=await save(a,[],part),sent=new Set(part.map(m=>m.message_key)),ack=(p.confirmedMessageKeys||[]).filter(k=>sent.has(k));
   for(const k of ack)confirmed.add(k);saved+=ack.length;
   await set(key(SAVED,a.id)+':'+threadKey,[...confirmed].slice(-20000));
   localStorage.setItem(key(OUTBOX,a.id),JSON.stringify(pending(a.id).filter(m=>m.thread_key!==threadKey||!confirmed.has(m.message_key))));
   await updateCheck(a,{lastRunAt:Date.now(),lastSaveAt:Date.now(),lastRunComplete:false,scope:'room',phase:'history',lastThreadKey:threadKey,lastReadCount:read,lastSavedCount:saved,storedMessageCount:confirmed.size,lastError:''});
   if(ack.length!==part.length)throw new Error('DM_SAVE_UNCONFIRMED');
   rows=rows.slice(part.length);if(interrupted||!roomAlive())break;
  }
 };
 capture();await flush();
 if(!root)return{read,saved,complete:false,error:'DM_PAGINATION_UNVERIFIED'};
 let host=scrollHost(root);const w=doc.defaultView||window;
 for(let i=0;i<MAX_SCROLL&&!interrupted&&roomAlive()&&map.size<MAX_MESSAGES;i++){
  // Keep the person's draft/caret and scroll position while they type. Hidden
  // background rooms continue reading; already captured messages are saved.
  if(doc===document&&composing()){capture();await flush();return{read,saved,stored:confirmed.size,complete:false,pausedForInput:true}}
  host=scrollHost(root)||host;const reverse=host&&w.getComputedStyle(host).flexDirection==='column-reverse';
  if(host){host.scrollTop=reverse?-(host.scrollHeight-host.clientHeight):0;try{host.dispatchEvent(new w.Event('scroll',{bubbles:true}))}catch{}}
  await sleep(350);if(!roomAlive()||interrupted)break;const ready=await directRead();if(ready)return ready;capture();await flush();
  const height=host?host.scrollHeight:0,count=map.size;
  if(height===lastHeight&&count===lastCount&&host&&(host.scrollTop<=0))stable++;else stable=0;
  lastHeight=height;lastCount=count;
  if(!host||stable>=8)break; // A quiet DOM alone cannot prove API history is complete.
 }
 capture();await flush();
 const empty=/(?:メッセージはありません|まだメッセージがありません|会話を始め)/u.test(clean(root.textContent));
 if(!read&&!empty)throw new Error('DM_MESSAGE_BODY_NOT_FOUND');
 return{read,saved,stored:confirmed.size,complete:empty&&!interrupted&&roomAlive(),empty,domFallback:true};
}
let layoutTimer=0,composerResize=null,observedEditor=null,statusHeight=18;
function statusLayout(){
 const box=document.getElementById('mumei-dm-reader-status');if(!box)return;
 if(!reconcileSurface())return;
 const vv=window.visualViewport,layoutHeight=document.documentElement.clientHeight||innerHeight||0,viewTop=Number(vv?.offsetTop||0),viewBottom=vv?viewTop+Number(vv.height):layoutHeight;
 const editor=roomKeyFromUrl(location.href)?textbox():null;
 if(editor!==observedEditor){observedEditor=editor;composerResize?.disconnect();if(editor&&typeof ResizeObserver==='function'){composerResize= new ResizeObserver(scheduleStatusLayout);composerResize.observe(editor)}}
 const hide=()=>{if(!box.hidden)box.hidden=true;if(box.style.display!=='none')box.style.display='none'};
 // If the composer is not measurable, do not guess a fixed position over it.
 if(statusMenuOpen()||composing()||(roomKeyFromUrl(location.href)&&!editor)||(vv&&(layoutHeight-viewBottom>100||Number(vv.scale)>1.05))){hide();return}
 let boundary=viewBottom,composerBottom=0;
 if(editor){
  const r=editor.getBoundingClientRect();boundary=Math.min(boundary,r.top);composerBottom=r.bottom;
  let p=editor.parentElement;
  for(let i=0;p&&p!==document.body&&p!==document.documentElement&&i<4;i++,p=p.parentElement){
   const pr=p.getBoundingClientRect();
   if(pr.height<1||pr.height>Math.min(260,Math.max(120,(viewBottom-viewTop)*.45))||pr.top>r.top||pr.bottom<r.bottom)break;
   boundary=Math.min(boundary,pr.top);composerBottom=Math.max(composerBottom,pr.bottom);
  }
 }
 const height=box.getBoundingClientRect().height||statusHeight;
 const reveal=value=>{if(box.style.bottom!==value)box.style.bottom=value;if(box.hidden)box.hidden=false;if(box.style.display!=='flex')box.style.display='flex';const measured=box.getBoundingClientRect().height;if(measured>0)statusHeight=measured};
 // Prefer the actual gap below the composer; never cover its controls.
 if(editor&&viewBottom-composerBottom>=height+6){reveal(Math.max(3,Math.ceil(layoutHeight-viewBottom+3))+'px');return}
 if(boundary-viewTop<height+16){hide();return}
 const bottom=Math.max(8,Math.ceil(layoutHeight-boundary+8));
 const value=editor?bottom+'px':`max(${bottom}px,env(safe-area-inset-bottom))`;
 reveal(value);
}
function scheduleStatusLayout(){clearTimeout(layoutTimer);layoutTimer=setTimeout(statusLayout,16)}
document.addEventListener('focusin',statusLayout,true);
document.addEventListener('focusout',()=>{scheduleStatusLayout();setTimeout(()=>{if(!composing()&&dmRoute())window.__mumeiInsightDmReaderV1Api?.run()},180)},true);
document.addEventListener('input',scheduleStatusLayout,true);
document.addEventListener('compositionstart',statusLayout,true);
window.addEventListener('resize',scheduleStatusLayout,{passive:true});
window.addEventListener('orientationchange',scheduleStatusLayout,{passive:true});
window.addEventListener('scroll',scheduleStatusLayout,{passive:true});
window.visualViewport?.addEventListener('resize',scheduleStatusLayout,{passive:true});
window.visualViewport?.addEventListener('scroll',scheduleStatusLayout,{passive:true});
let statusHideTimer=0;
function showStatus(state){
 if(!reconcileSurface()||window.top!==window.self||!document.body)return;
 let box=document.getElementById('mumei-dm-reader-status');
 if(!box){box=document.createElement('div');box.id='mumei-dm-reader-status';box.style.cssText='position:fixed;left:8px;right:8px;bottom:3px;z-index:2147483000;display:none;align-items:center;padding:1px 6px;background:#0b2231;color:#e9faff;border:1px solid #527d92;border-radius:5px;font:600 9px/14px system-ui;pointer-events:none';const line=document.createElement('span');line.style.cssText='flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis';line.setAttribute('role','status');box.append(line);document.body.append(box)}
 const complete=state.lastRunComplete===true&&!state.lastError,stored=Number(state.storedMessageCount||0),label=state.lastError?'再試行待ち':manualPaused?'一時停止':complete?'全件保存完了・新着待ち':state.phase==='delta'?'新着を保存中':'過去分を取得中';
 const message=rootRoute()?`${complete?'全会話保存完了':label} · ${Number(state.currentThread||0)}/${Number(state.threadCount||0)}人 · 本文保存 ${stored}件`:`DM ${label} · 本文保存 ${stored}件`;
 if(box.firstElementChild.textContent!==message)box.firstElementChild.textContent=message;
 const title=String(state.lastError||'');if(box.title!==title)box.title=title;statusLayout();
 clearTimeout(statusHideTimer); // Keep one stable status node while this DM surface is open.
}
async function updateCheck(a,patch){const prev=await get(key(CHECK,a.id),{}),value={...prev,...patch,version:VERSION};await set(key(CHECK,a.id),value);showStatus(value)}
async function reportRoom(a,threadKey,result){try{const token=String(await get(key(TOKEN,a.id),'')||'');if(token)await request(INGEST,{noteId:a.id,readerStatus:{threadKey,version:VERSION,read:Number(result.read||0),saved:Number(result.saved||0),complete:result.complete===true,stored:Number(result.stored||0),mode:String(result.mode||''),error:String(result.error||(result.timeout?'DM_FRAME_TIMEOUT':''))}},{'X-Ingest-Token':token})}catch{}}

let bgRunning=false,bgLastAt=0,bgWorkerDone=false;
function bgUrl(v){try{const u=new URL(v,location.href);u.searchParams.set('mumei_dm_parent','1');return u.href}catch{return String(v||'')}}
function syncFrame(a,url,threadKey,rescue){
 return new Promise(resolve=>{
  const frame=document.createElement('iframe');frame.setAttribute('data-mumei-dm-reader-frame','1');frame.setAttribute('aria-hidden','true');frame.tabIndex=-1;frame.style.cssText='position:fixed!important;width:390px!important;height:800px!important;opacity:0!important;pointer-events:none!important;left:0!important;top:0!important;z-index:-2147483000!important;border:0!important';
  let done=false;
  const finish=x=>{if(done)return;done=true;clearTimeout(timer);clearInterval(watch);try{frame.remove()}catch{}resolve(x)};
  const timer=setTimeout(()=>finish({threadKey,read:0,saved:0,timeout:true}),90000);
  const watch=setInterval(()=>{if(interrupted||composing()||!dmRoute())return finish({threadKey,read:0,saved:0,error:'途中保存'});try{const w=frame.contentWindow;if(roomKeyFromUrl(w.location.href)===threadKey)window.__mumeiDmNetworkV2?.observeWindow?.(w)}catch{}},100);
  frame.addEventListener('load',()=>{void (async()=>{try{const doc=frame.contentDocument;if(!doc)throw new Error('DM_FRAME_DOCUMENT_MISSING');if(roomKeyFromUrl(doc.location?.href)!==threadKey)throw new Error('DM_ROOM_REDIRECTED');window.__mumeiDmNetworkV2?.observeWindow?.(frame.contentWindow);const r=await scanRoom(a,threadKey,doc,url,()=>!done,rescue);finish({threadKey,...r,parentScan:true})}catch(e){finish({threadKey,read:0,saved:0,error:String(e?.message||e),parentScan:true})}})()},{once:true});
  frame.src=bgUrl(url);document.body.appendChild(frame)
 })
}
async function syncRoomsInBackground(a,rooms){
 if(document.visibilityState==='hidden'||manualPaused||composing()||bgRunning||!Array.isArray(rooms))return;
 const roomRegistry=key(QUEUE,a.id)+':rooms',previous=await get(key(QUEUE,a.id),null),remembered=await get(roomRegistry,[]);
 if(bgRunning||bgLastAt&&Date.now()-bgLastAt<15000)return;
 const discovered=new Map((Array.isArray(remembered)?remembered:[]).filter(r=>r&&typeof r.key==='string'&&typeof r.url==='string').map(r=>[r.key,r]));
 for(const room of rooms)discovered.set(room.key,{key:room.key,url:room.url});
 const list=[...discovered.values()];if(!list.length)return;
 bgRunning=true;bgLastAt=Date.now();interrupted=false;
 const keys=new Set(list.map(r=>r.key)),completed=new Set((previous?.completed||[]).filter(k=>keys.has(k))),errors=[],checkedAt={...(previous?.checkedAt||{})},roomTotals={...(previous?.roomTotals||{})};
 // Keep every discovered room in the checkpoint. Limit work per pass instead
 // of discarding the tail, and visit unconfirmed rooms before rechecking old ones.
 const work=list.filter(r=>!completed.has(r.key)||Date.now()-Number(checkedAt[r.key]||0)>=30000).sort((a,b)=>Number(completed.has(a.key))-Number(completed.has(b.key))||Number(checkedAt[a.key]||0)-Number(checkedAt[b.key]||0)).slice(0,MAX_ROOMS);
 let read=0,saved=0;const storedTotal=()=>list.reduce((n,r)=>n+Number(roomTotals[r.key]||0),0);
 const checkpoint=async()=>{
  const value={completed:[...completed],checkedAt,roomTotals,read,saved,at:Date.now()};await set(key(QUEUE,a.id),value);
  await updateCheck(a,{lastRunAt:Date.now(),scope:'all',phase:'history',lastRunMode:'background',lastRunComplete:list.every(r=>completed.has(r.key)),lastReadCount:read,lastSavedCount:saved,storedMessageCount:storedTotal(),threadCount:list.length,currentThread:completed.size,lastError:errors.join(' / '),navigationMode:'background-hidden'});
 };
 try{
  // Store room URLs once per discovered-list change, rather than on every
  // message checkpoint, so a reload with a partial list retains its tail.
  if(JSON.stringify(remembered)!==JSON.stringify(list))await set(roomRegistry,list);
  await checkpoint();
  for(const room of work){
   if(interrupted||composing()||!dmRoute())break;
   if(completed.has(room.key)&&Date.now()-Number(checkedAt[room.key]||0)<30000)continue;
   let result;
   try{
    result=await window.__mumeiDmNetworkV2?.readHistory?.(room.key,a.id,{shouldStop:()=>interrupted||composing()||!dmRoute(),onProgress:async p=>{roomTotals[room.key]=p.stored;const knownComplete=list.every(r=>completed.has(r.key));if(!knownComplete||p.saved)await updateCheck(a,{scope:'all',phase:p.stage,lastReadCount:read+p.read,lastSavedCount:saved+p.saved,storedMessageCount:storedTotal(),lastRunComplete:knownComplete&&!p.saved,lastError:''})}});
    if(!result){
     if(interrupted||composing()||!dmRoute())break;
     let attempted=false;
     const rescue=async()=>{
      if(attempted||interrupted||composing()||!dmRoute()||roomKeyFromUrl(room.url)!==room.key)return;
      attempted=true;
      try{await window.__mumeiDmNetworkV2?.readRoom?.(room.url,a.id)}catch{}
     };
     result=await syncFrame(a,room.url,room.key,rescue);
     // Preserve the standalone snapshot fallback on a broken frame. It never
     // establishes completion, so retries and pagination checks still run.
     if(result?.timeout||result?.error==='DM_FRAME_DOCUMENT_MISSING')await rescue();
    }
   }catch(e){result={read:0,saved:0,...(e?.dmProgress||{}),complete:false,error:String(e?.message||e)}}
   if(composing()||result?.stopped)break;
   await reportRoom(a,room.key,result);
   read+=Number(result.read||0);saved+=Number(result.saved||0);if(result.stored!=null)roomTotals[room.key]=result.stored;
   checkedAt[room.key]=Date.now();
   if(result.complete&&!result.error&&!result.timeout){completed.add(room.key)}
   else{completed.delete(room.key);const reason=result.error||(result.timeout?'TIMEOUT':'途中保存');errors.push(`${room.key}: ${reason}`);await updateCheck(a,{lastRunComplete:false,lastError:String(reason),lastThreadKey:room.key,lastStage:'message-body'});}
   await checkpoint();
  }
  const complete=list.length>0&&list.every(room=>completed.has(room.key));
  // Keep per-room completion and check times, including after all rooms finish.
  await checkpoint();
  await updateCheck(a,{lastRunAt:Date.now(),scope:'all',phase:complete?'complete':'history',storedMessageCount:storedTotal(),lastRunMode:complete?'full':'partial',lastRunComplete:complete,...(complete?{lastFullScanAt:Date.now()}:{}),lastReadCount:read,lastSavedCount:saved,threadCount:list.length,currentThread:completed.size,lastError:errors.join(' / '),navigationMode:'background-hidden'});
 }catch(e){errors.push(String(e?.message||e));await checkpoint()}
 finally{bgRunning=false;showStatus(await get(key(CHECK,a.id),{}));if(interrupted&&!manualPaused&&document.visibilityState!=='hidden'&&dmRoute())setTimeout(()=>window.__mumeiInsightDmReaderV1Api?.run(),0)}
}
async function clearLegacyQueue(a){try{sessionStorage.removeItem(DONE);cloak(false)}catch{}}
async function run(){
 if(document.visibilityState==='hidden'){interrupted=true;return}if(!dmRoute()){interrupted=true;document.getElementById('mumei-dm-reader-status')?.remove();return}if(bgRunning||manualPaused||composing())return;interrupted=false;
 const a=await account();if(!a||a.id!==listReceipt?.id)listReceipt=null;if(!a)return;
 if(!reconcileSurface()||interrupted||composing())return;
 await clearLegacyQueue(a);
 const qs=new URLSearchParams(location.search),isParentWorker=window.top!==window.self&&qs.get('mumei_dm_parent')==='1',isBg=window.top!==window.self&&qs.get('mumei_dm_bg')==='1';
 if(isParentWorker)return;
 if(rootRoute()&&!isBg){
  const rooms=roomAnchors(),threads=rooms.map(roomData);
  await saveRoomList(a,threads);
  if(interrupted||manualPaused)return;
  if(!bgRunning)await updateCheck(a,{threadCount:threads.length,navigationMode:'passive'});
  void syncRoomsInBackground(a,rooms);
  return
 }
 const threadKey=roomKeyFromUrl(location.href);if(!threadKey)return;
 if(isBg&&bgWorkerDone)return; if(isBg)bgWorkerDone=true;
 roomRunning=true;
 try{
  const r=await scanRoom(a,threadKey,document,location.href,dmRoute);if(composing()||r.stopped||r.pausedForInput)return;await reportRoom(a,threadKey,r);
  await set(key(SAVED,a.id),{lastThreadKey:threadKey,lastSavedAt:Date.now()});
  await updateCheck(a,{lastRunAt:Date.now(),scope:'room',phase:r.complete?'complete':'history',storedMessageCount:Number(r.stored??r.saved??0),lastRunMode:isBg?'background-room':'automatic',lastRunComplete:Boolean(r.complete),lastReadCount:r.read,lastSavedCount:r.saved,lastThreadKey:threadKey,lastError:r.error||'',navigationMode:isBg?'background-hidden':'passive'});
  if(isBg)parent.postMessage({source:'mumei-dm-bg-v130',threadKey,read:r.read,saved:r.saved},location.origin)
 }catch(e){
  await reportRoom(a,threadKey,{...(e?.dmProgress||{}),error:String(e?.message||e)});
  await updateCheck(a,{lastRunAt:Date.now(),lastRunComplete:false,lastRunMode:isBg?'background-room':'automatic',lastError:String(e&&e.message||e),navigationMode:isBg?'background-hidden':'passive'});
  if(isBg)parent.postMessage({source:'mumei-dm-bg-v130',threadKey,read:0,saved:0,error:String(e&&e.message||e)},location.origin);else cloak(false)
 }finally{roomRunning=false;showStatus(await get(key(CHECK,a.id),{}))}
}
function readerOutput(node){const el=node?.nodeType===1?node:node?.parentElement;return Boolean(el?.closest?.('#mumei-dm-reader-status,[data-mumei-dm-reader-frame]'))}
function ownMutation(record){if(readerOutput(record.target))return true;if(record.type==='childList'){const changed=[...record.addedNodes,...record.removedNodes];return changed.length>0&&changed.every(readerOutput)}return false}
{let timer=0,running=false;const done=()=>{running=false;if(interrupted&&!manualPaused&&document.visibilityState!=='hidden'&&dmRoute())schedule(100)};const schedule=(ms=180)=>{clearTimeout(timer);if(document.visibilityState==='hidden'||manualPaused||composing()||!reconcileSurface())return;timer=setTimeout(()=>{if(running||composing())return;running=true;Promise.resolve(run()).catch(()=>{}).finally(done)},ms)};schedule(220);setInterval(()=>{if(document.visibilityState!=='hidden'&&!manualPaused)schedule(0)},5000);const observe=()=>{if(!document.documentElement){document.addEventListener('DOMContentLoaded',observe,{once:true});return}new MutationObserver(records=>{if(document.visibilityState==='hidden')return;const native=records.filter(r=>!ownMutation(r));if(!native.length)return;const visible=reconcileSurface();scheduleStatusLayout();if(visible&&native.some(r=>r.type==='childList'||r.type==='characterData'))schedule(180)}).observe(document.documentElement,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['class','style','hidden','aria-hidden','open','role','aria-modal']})};observe();addEventListener('pageshow',()=>{scheduleStatusLayout();schedule(180)});addEventListener('focus',()=>{scheduleStatusLayout();schedule(180)});window.__mumeiInsightDmReaderV1Api={version:VERSION,stop,schedule,resume:()=>{manualPaused=false;schedule(0);return true},scanRoom,syncRoomsInBackground,candidateNodes,messageData,roomAnchors,run:()=>{if(document.visibilityState==='hidden'||composing()||!reconcileSurface()||running)return false;running=true;Promise.resolve(run()).catch(()=>{}).finally(done);return true}}}
})();
