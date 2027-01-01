(function(){
'use strict';
if(location.hostname!=='note.com')return;
if(window.__mumeiNotificationReturnV1Loaded)return;window.__mumeiNotificationReturnV1Loaded=true;
const VERSION='1.3.6',RETURN='mumei_insight_return_bell_tab_v2',ENTRY='__mumeiNotificationReturnV2',MAX_AGE=6*60*60*1000;
const JOURNEY=RETURN+'_journey',DEPARTURE_LIMIT=15000;
const featureOn=()=>window.__mumeiNotificationFeatureV1?.isEnabled?.()!==false;
const dm=()=>/^\/messages\/rooms(?:\/|$)/i.test(location.pathname);
const query=()=>new URLSearchParams(location.search);
const wants=()=>query().get('mumei_filter_return')==='bell'||query().get('mumei_fullread')==='1';
let cloakStyle=null;
function cloak(){if(!document.documentElement||dm()||(!wants()&&location.pathname!=='/notifications'))return;const root=document.documentElement;cloakStyle=[root.style.getPropertyValue('opacity'),root.style.getPropertyPriority('opacity')];root.style.setProperty('opacity','0','important');root.setAttribute('data-mumei-bell-return-cloak','1')}
function reveal(){const root=document.documentElement;if(!root||!cloakStyle)return;const[value,priority]=cloakStyle;value?root.style.setProperty('opacity',value,priority):root.style.removeProperty('opacity');root.removeAttribute('data-mumei-bell-return-cloak');cloakStyle=null}
function shown(el){if(!(el instanceof Element))return false;const r=el.getBoundingClientRect();if(r.width<=0||r.height<=0)return false;for(let p=el;p;p=p.parentElement){const style=getComputedStyle(p);if(p.hidden||p.getAttribute('aria-hidden')==='true'||style.display==='none'||style.visibility==='hidden')return false}return true}
const clean=v=>String(v||'').replace(/\s+/g,' ').trim();
function exactTabsOpen(){
 const visible=[...document.querySelectorAll('button,a,[role="tab"],[role="button"]')].filter(el=>/^(?:通知|お知らせ)(?:\s*\d+)?$/u.test(clean(el.textContent))&&shown(el));
 const notices=visible.filter(el=>/^通知(?:\s*\d+)?$/u.test(clean(el.textContent)));
 const news=visible.filter(el=>/^お知らせ(?:\s*\d+)?$/u.test(clean(el.textContent)));
 if(!notices.length||!news.length)return false;
 for(const n of notices)for(const o of news){
  let p=n.parentElement,d=0;
  while(p&&p!==document.body&&d++<10){if(p.contains(o)&&shown(p)&&(p.matches('[role="dialog"],[role="menu"],[popover],section,aside,.m-navbarNotice,[class*="notificationList" i],[class*="noticeList" i]')||p.querySelector('.m-navbarNoticeItem,[data-notification-id],[data-notice-id]')))return true;p=p.parentElement}
 }
 return false
}
function noticePanel(){
 for(const api of [window.__mumeiNotificationFilterV4,window.__mumeiNotificationReaderV4])try{const p=api?.findPanel?.();if(p&&shown(p))return p}catch{}
 for(const root of document.querySelectorAll('[role="dialog"],[role="menu"],[popover],section,aside')){
  if(!shown(root))continue;const tabs=[...root.querySelectorAll('button,a,[role="tab"],[role="button"]')].filter(el=>/^(?:通知|お知らせ)(?:\s*\d+)?$/u.test(clean(el.textContent))&&shown(el));
  if(tabs.some(el=>/^通知/u.test(clean(el.textContent)))&&tabs.some(el=>/^お知らせ/u.test(clean(el.textContent))))return root
 }
 return null
}
function openNotice(){return Boolean(noticePanel())||exactTabsOpen()}
function bellMeta(el){return el instanceof Element?clean([el.textContent,el.getAttribute('aria-label'),el.getAttribute('title'),el.getAttribute('data-testid'),el.id,typeof el.className==='string'?el.className:''].join(' ')):''}
function bellHit(el){const meta=bellMeta(el);return/(?:notification|notice|通知|お知らせ|bell)/iu.test(meta)&&!/setting|filter/i.test(meta)}
function notificationBellElement(panel=noticePanel()){
 // On the mobile header the bell can be a textless native /notifications
 // link. Prefer that verified route and header controls over unrelated
 // buttons in article content or our own toolbar.
 const interactive='button,a,[role="button"],[role="tab"]';
 const allowed=el=>el&&shown(el)&&!el.closest('[id^="mumei-"],[data-mumei-notification-controls]')&&!panel?.contains(el);
 const routeLinks=[...document.querySelectorAll('a[href*=\"/notifications\"]')].filter(el=>{try{const u=new URL(el.href,location.href);return u.origin===location.origin&&/^\/notifications\/?$/i.test(u.pathname)&&allowed(el)}catch{return false}});
 const direct='[aria-label*="通知"],[aria-label*="お知らせ"],[title*="通知"],[title*="お知らせ"],[data-testid*="notification" i],[data-testid*="notice" i],[data-testid*="bell" i],[aria-label*="notification" i],[title*="notification" i],[class*="navbarNotice" i]';
 const hits=[...document.querySelectorAll(direct)].map(el=>el.matches(interactive)?el:el.closest(interactive)).filter(Boolean);
 const headers='header,nav,[role="banner"],[role="navigation"]';
 for(const hit of hits)if(hit.closest(headers)&&allowed(hit)&&!routeLinks.includes(hit))return hit;
 for(const el of routeLinks)if(el.closest(headers))return el;
 for(const el of document.querySelectorAll('header button,header a,nav button,nav a,[role="banner"] button,[role="banner"] a'))if(allowed(el)&&bellHit(el))return el;
 for(const el of routeLinks)return el;
 for(const hit of hits)if(allowed(hit))return hit;
 for(const el of document.querySelectorAll('button,[role="button"],[role="tab"]'))if(allowed(el)&&bellHit(el))return el;
 for(const el of document.querySelectorAll('header button,header [role="button"],nav button,nav [role="button"]')){if(!allowed(el))continue;const r=el.getBoundingClientRect(),t=clean(el.textContent);if(r.top<180&&el.querySelector('svg')&&/^\d{1,3}$/.test(t))return el}
 return null
}
let ownClick=false;
const POSITION='mumei_insight_bell_position_v1',HANDOFF=POSITION+'_route',AUTO_ROUTE=HANDOFF+'_auto',NATIVE_ID='[data-notification-id],[data-notice-id]';
let manualTimer=0,positionTimer=0;
function savedPosition(){try{const saved=JSON.parse(sessionStorage.getItem(POSITION)||'null'),age=Date.now()-saved?.at;return age>=0&&age<MAX_AGE&&Array.isArray(saved?.scroll)?saved:null}catch{return null}}
function clearPosition(){clearTimeout(manualTimer);clearTimeout(positionTimer);manualTimer=positionTimer=0;clearJourney();try{sessionStorage.removeItem(POSITION);sessionStorage.removeItem(HANDOFF);sessionStorage.removeItem(AUTO_ROUTE)}catch{}}
const NATIVE_ROW='.m-navbarNoticeItem,[class*="navbarNoticeItem"],[class*="notificationItem" i],[class*="noticeItem" i],[data-testid*="notification-item" i],[data-testid*="notice-item" i]';
const TIME_SUFFIX=/\s*(?:たった今|昨日|\d+\s*(?:秒|分|時間|日|週|か月|ヶ月|月|年)前|\d{1,2}月\d{1,2}日|\d{4}[\/.年]\d{1,2}[\/.月]\d{1,2}日?)$/u;
function rowKey(row){
 const idNode=row.matches(NATIVE_ID)?row:row.querySelector(NATIVE_ID);
 const id=idNode?.getAttribute('data-notification-id')||idNode?.getAttribute('data-notice-id');
 if(id&&id.length<=160)return{type:'id',id};
 const label=clean(row.textContent).replace(TIME_SUFFIX,'').trim();
 const stamp=row.querySelector('[datetime]')?.getAttribute('datetime')||'';
 const links=[];
 for(const a of [row,...row.querySelectorAll('a[href]')])if(a.matches('a[href]')){
  try{
   const u=new URL(a.href,location.href);
   if(u.origin!==location.origin)continue;
   const event=['notification_id','notice_id','c','comment_id'].map(k=>u.searchParams.get(k)||'').join('|');
   links.push(u.pathname.replace(/\/$/,'')+'|'+event)
  }catch{}
 }
 if(!label||(!links.length&&!stamp))return null;
 // Keep only a compact, local row fingerprint, not notification text or links.
 const raw=JSON.stringify([label,stamp,links]);
 let a=2166136261,b=5381;
 for(let i=0;i<raw.length;i++){const code=raw.charCodeAt(i);a=Math.imul(a^code,16777619);b=Math.imul(b,33)^code}
 return{type:'row',id:(a>>>0).toString(36)+'.'+(b>>>0).toString(36)}
}
function positionRows(panel){
 const all=[...panel.querySelectorAll(NATIVE_ROW+','+NATIVE_ID)],selected=new Set(all);
 return all.filter(row=>{for(let p=row.parentElement;p&&p!==panel;p=p.parentElement)if(selected.has(p))return false;return true})
}
function anchorAt(node,rows){
 const rect=node.getBoundingClientRect(),top=rect.top+node.clientTop,bottom=Math.min(rect.bottom||top+node.clientHeight,window.innerHeight);
 for(const row of rows){
  if(!node.contains(row))continue;
  const r=row.getBoundingClientRect();
  if(r.height>0&&r.bottom>top&&r.top<bottom&&shown(row)){const key=rowKey(row);if(key)return{...key,offset:r.top-top}}
 }
 return null
}
function checkpoint(panel){
 const nodes=scrollNodes(panel),rows=positionRows(panel);
 return nodes.map(node=>({path:pathFor(panel,node),top:node.scrollTop,left:node.scrollLeft,anchor:anchorAt(node,rows)})).filter(x=>Array.isArray(x.path))
}
function savePosition(){const panel=noticePanel();if(!panel||!featureOn()||manualTimer||timer)return;const scroll=checkpoint(panel);if(!scroll.length)return;try{sessionStorage.setItem(POSITION,JSON.stringify({at:Date.now(),scroll}))}catch{}}
function applyPosition(panel,scroll,positioned){
 if(!panel)return false;
 let ready=filterReady(panel);const rows=scroll.some(item=>item?.anchor)?positionRows(panel).map(el=>({el,key:rowKey(el)})).filter(x=>x.key):[];
 for(const item of scroll){
  if(!Array.isArray(item?.path)||!Number.isFinite(item.top)){continue}
  const node=nodeAt(panel,item.path);if(!node?.isConnected){ready=false;continue}
  const anchor=item.anchor;
  if(anchor&&!positioned.has(node)){positioned.add(node);if(Math.abs(node.scrollTop-item.top)>1)node.scrollTop=Math.max(0,item.top)}
  const validAnchor=typeof anchor?.id==='string'&&Number.isFinite(anchor.offset);
  const matches=validAnchor?rows.filter(({el,key})=>key.type===(anchor.type||'id')&&key.id===anchor.id&&node.contains(el)&&shown(el)):[];
  const row=matches.length===1?matches[0].el:null;
  if(validAnchor&&!matches.length)ready=false;
  const top=Math.max(0,row?node.scrollTop+row.getBoundingClientRect().top-node.getBoundingClientRect().top-node.clientTop-anchor.offset:item.top);
  if(node.scrollHeight-node.clientHeight+1<top)ready=false;
  if(Math.abs(node.scrollTop-top)>1)node.scrollTop=top;
  const left=Math.max(0,Number(item.left)||0);if(node.scrollLeft!==left)node.scrollLeft=left;
 }
 return ready
}
function armHandoff(saved){try{sessionStorage.setItem(HANDOFF,JSON.stringify({at:Date.now(),positionAt:saved.at}))}catch{}}
function consumeHandoff(){
 try{const arm=JSON.parse(sessionStorage.getItem(HANDOFF)||'null');sessionStorage.removeItem(HANDOFF);const saved=savedPosition(),age=Date.now()-arm?.at;return saved&&age>=0&&age<30000&&arm.positionAt===saved.at?saved:null}catch{return null}
}
function restoreManualPosition(saved=savedPosition()){
 clearTimeout(manualTimer);manualTimer=0;if(!saved)return;
 const started=Date.now(),where=location.href,positioned=new WeakSet();let stable=0;
 const step=()=>{
  manualTimer=0;if(!featureOn()||location.href!==where)return;
  stable=applyPosition(noticePanel(),saved.scroll,positioned)?stable+1:0;
  if(stable<3&&Date.now()-started<6000)manualTimer=setTimeout(step,120)
 };
 manualTimer=setTimeout(step,120)
}
function clickBell(){const hit=notificationBellElement();if(!hit)return false;try{if(hit.matches('a[href]')&&/^\/notifications\/?$/i.test(new URL(hit.href,location.href).pathname)){
 const record=currentRecord()||readRecords().find(r=>r.id===recoveredId&&r.source===location.href),saved=record?{at:Date.now(),scroll:record.scroll}:savedPosition();
 if(saved){try{sessionStorage.setItem(POSITION,JSON.stringify(saved))}catch{}armHandoff(saved)}
 // A genuine native mobile notification route is a valid bell destination.
 // Do not redirect it to home and automatically click the same route again.
 try{sessionStorage.setItem(AUTO_ROUTE,JSON.stringify({at:Date.now(),source:location.href}))}catch{}
 }ownClick=true;hit.click();return true}catch{return false}finally{ownClick=false}}
function resumeNativeRoute(){if(!/^\/notifications\/?$/i.test(location.pathname))return false;try{const arm=JSON.parse(sessionStorage.getItem(AUTO_ROUTE)||'null'),age=Date.now()-arm?.at;sessionStorage.removeItem(AUTO_ROUTE);if(!(age>=0&&age<30000&&arm.source!==location.href))return false}catch{return false}cancel();reveal();restoreManualPosition(consumeHandoff()||savedPosition());return true}
function readRecords(){try{const records=JSON.parse(sessionStorage.getItem(RETURN)||'[]');return Array.isArray(records)?records.filter(r=>r&&typeof r.id==='string'&&typeof r.source==='string'&&Number.isFinite(r.at)&&Date.now()-r.at<MAX_AGE&&Date.now()>=r.at).slice(-12).map(r=>({...r,scroll:Array.isArray(r.scroll)?r.scroll.filter(s=>s&&Array.isArray(s.path)&&s.path.length<=24&&s.path.every(n=>Number.isInteger(n)&&n>=-24&&n<=10000)&&Number.isFinite(s.top)&&Number.isFinite(s.left)).slice(0,24):[],page:Array.isArray(r.page)&&r.page.length===2&&r.page.every(n=>Number.isFinite(n)&&n>=0)?r.page:[0,0]})):[]}catch{return[]}}
function writeRecords(records){try{sessionStorage.setItem(RETURN,JSON.stringify(records.slice(-12)))}catch{}}
function currentRecord(){const id=history.state&&typeof history.state==='object'?history.state[ENTRY]:null;return typeof id==='string'?readRecords().find(r=>r.id===id&&r.source===location.href)||null:null}
let journeyTimer=0,lastLocation=location.href,recoveredId='';
function entryKey(){try{return String(window.navigation?.currentEntry?.key||'')}catch{return''}}
function readJourney(){try{const j=JSON.parse(sessionStorage.getItem(JOURNEY)||'null');if(!j||typeof j.id!=='string'||!Number.isFinite(j.at)||Date.now()<j.at||Date.now()-j.at>MAX_AGE)return null;const record=readRecords().find(r=>r.id===j.id&&r.source===j.source);return record?{...j,record}:null}catch{return null}}
function writeJourney(j){try{const {record,...data}=j;sessionStorage.setItem(JOURNEY,JSON.stringify(data))}catch{}}
function clearJourney(){clearTimeout(journeyTimer);journeyTimer=0;recoveredId='';try{sessionStorage.removeItem(JOURNEY)}catch{}}
function sameRoute(a,b){try{const u=new URL(a),v=new URL(b);return u.origin===location.origin&&v.origin===u.origin&&u.pathname.replace(/\/$/,'')===v.pathname.replace(/\/$/,'')}catch{return false}}
function isArticle(url){try{const u=new URL(url,location.href);return u.origin===location.origin&&/^\/(?:[^/]+\/)?n\/n[a-z0-9]+\/?$/i.test(u.pathname)}catch{return false}}
function departureMatches(j,url){return Boolean(j.destination?sameRoute(j.destination,url):isArticle(url)&&!sameRoute(j.source,url))}
function observeJourney(){
 const j=readJourney();lastLocation=location.href;if(!j||location.href===j.source)return j;if(j.departed){if(departureMatches(j,location.href))return j;clearJourney();return null;}
 // A row can be a delegated React click without an anchor. Only confirm
 // the trip after the tab actually reaches the selected article.
 if(Date.now()-j.at<=DEPARTURE_LIMIT&&departureMatches(j,location.href)){j.departed=true;j.arrived=location.href;writeJourney(j);return j}
 clearJourney();return null;
}
function probeDeparture(started=Date.now()){
 clearTimeout(journeyTimer);journeyTimer=0;
 const j=observeJourney();if(!j||j.departed||Date.now()-started>=DEPARTURE_LIMIT)return;
 // No permanent poll: only while a proven notification tap is awaiting its
 // navigation. Modern browsers also report currententrychange immediately.
 journeyTimer=setTimeout(()=>probeDeparture(started),Math.min(2400,Math.max(100,Date.now()-started)));
}
function fallbackRecord(event){
 const j=readJourney();if(!j||!j.departed||j.source!==location.href)return null;
 const key=entryKey(),sameEntry=Boolean(j.entryKey&&key&&key===j.entryKey);
 const traversal=event?.type==='popstate'||event?.navigationType==='traverse';
 const from=event?.from?.url||lastLocation;
 const fromArticle=departureMatches(j,from);
 let browserBack=false;try{browserBack=performance.getEntriesByType('navigation')[0]?.type==='back_forward'}catch{}
 const actualBack=event?.type==='pageshow'&&event.persisted||(!event||event.type==='pageshow')&&browserBack;
 const explicitBack=Number.isFinite(j.returnAt)&&Date.now()-j.returnAt>=0&&Date.now()-j.returnAt<DEPARTURE_LIMIT;
 // Never reopen on a new, unrelated entry merely because the URL matches.
 // A matching navigation entry key, a verified traversal, or an explicitly
 // tapped Back control on the destination is required.
 if(!sameEntry&&!(traversal&&fromArticle)&&!actualBack&&!explicitBack)return null;
 if(j.entryKey&&key&&key!==j.entryKey&&!explicitBack)return null;
 return j.record;
}
function forget(){const record=currentRecord()||readRecords().find(r=>r.id===recoveredId&&r.source===location.href);if(!record)return;const trip=readJourney();const state={...history.state};delete state[ENTRY];try{history.replaceState(state,'',location.href)}catch{}writeRecords(readRecords().filter(r=>r.id!==record.id));if(trip?.id===record.id||recoveredId===record.id)clearJourney()}
function articleUrl(link){try{const url=new URL(link.href,location.href);return url.origin===location.origin&&/^\/(?:[^/]+\/)?n\/n[a-z0-9]+\/?$/i.test(url.pathname)?url:null}catch{return null}}
function scrollNodes(panel){const nodes=[];const add=el=>{if(el&&(el.scrollTop>0||el.scrollHeight>el.clientHeight&&/auto|scroll/.test(getComputedStyle(el).overflowY))&&shown(el)&&!nodes.includes(el))nodes.push(el)};add(panel);for(let p=panel?.parentElement;p&&p!==document.body;p=p.parentElement)add(p);if(panel)for(const el of [...panel.querySelectorAll('*')].slice(0,500))add(el);return nodes}
function pathFor(panel,node){if(node===panel)return[];if(panel.contains(node)){const path=[];for(let p=node;p&&p!==panel;p=p.parentElement)path.unshift([...p.parentElement.children].indexOf(p));return path}let steps=0;for(let p=panel;p;p=p.parentElement){if(p===node)return[-steps];steps++}return null}
function nodeAt(panel,path){if(!Array.isArray(path)||path.length>24)return null;let node=panel;if(path[0]<0){for(let i=0;i<-path[0]&&node;i++)node=node.parentElement;return node}for(const index of path){if(!Number.isInteger(index)||index<0)return null;node=node?.children[index]}return node||null}
function topOrDm(link){if(!link||link.hasAttribute('download')||link.target&&!/^_self$/i.test(link.target))return false;try{const u=new URL(link.href,location.href);return u.origin===location.origin&&u.pathname!==location.pathname&&(/^\/$/.test(u.pathname)||/^\/messages(?:\/|$)/i.test(u.pathname))}catch{return false}}
function noticeDestination(link,panel){if(articleUrl(link))return true;const row=link.closest(NATIVE_ROW+','+NATIVE_ID);if(!row||!panel.contains(row))return false;try{const u=new URL(link.href,location.href);return u.origin===location.origin&&u.pathname!==location.pathname&&/^\/(?:[a-z0-9_-]+(?:\/(?:m\/m[a-z0-9_-]+|membership(?:\/[^/]+)*))?|m\/m[a-z0-9_-]+)\/?$/i.test(u.pathname)&&!/^\/(?:notifications|settings|sitesettings|messages|login|signup|search|explore)\/?$/i.test(u.pathname)}catch{return false}}
let recordedClick=null,lastTapRecord=null,touchTap=null;
function remember(event){
 if(!featureOn()||ownClick||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
 const target=event.target instanceof Element?event.target:event.target?.parentElement,link=target?.closest('a[href]');
 if(link&&(link.hasAttribute('download')||link.target&&!/^_self$/i.test(link.target)))return;
 const panel=noticePanel();if(!panel||!target||target.closest('[id^="mumei-"],[data-mumei-notification-controls]'))return;
 const row=target.closest(NATIVE_ROW+','+NATIVE_ID)||target.closest('li,[role="listitem"]');
 const linked=Boolean(link&&(panel.contains(link)&&noticeDestination(link,panel)||topOrDm(link)));
 // Some native notification cards navigate via a delegated onClick. Record
 // the tap, but for a row without a link only confirm after article arrival.
 const delegated=!link&&row&&panel.contains(row);
 if(!linked&&!delegated)return;
 const destination=linked?new URL(link.href,location.href).href:'';
 if(destination===location.href)return;
 if(event.type==='click'&&lastTapRecord&&lastTapRecord.source===location.href&&lastTapRecord.destination===destination&&Date.now()-lastTapRecord.at<800){recordedClick=event;lastTapRecord=null;return}
 // A source entry marker survives both SPA Back and full-document Back. Keep
 // the breadcrumb tab-local; GM storage would also reopen other tabs' bells.
 const old=history.state,markable=old===null||typeof old==='object'&&!Array.isArray(old);
 const id=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2),record={id,at:Date.now(),source:location.href,scroll:checkpoint(panel),page:[scrollX,scrollY]},key=entryKey();
 // A direct anchor gets the existing history marker. A delegated click
 // may instead be an ordinary action, so it only gets a pending journey.
 if(linked&&markable)try{history.replaceState({...old,[ENTRY]:id},'',location.href)}catch{}
 const records=readRecords().filter(r=>r.id!==old?.[ENTRY]);records.push(record);writeRecords(records);
 writeJourney({id,at:record.at,source:record.source,destination,entryKey:key,departed:false});
 try{if(record.scroll.length)sessionStorage.setItem(POSITION,JSON.stringify({at:record.at,scroll:record.scroll}))}catch{}
 if(event.type!=='click')lastTapRecord={source:record.source,destination,at:record.at};else recordedClick=event;probeDeparture();
}
let timer=0,run=0,activeKey='';
function cancel(){run++;clearTimeout(timer);timer=0;activeKey='';reveal()}
function cleanFlags(){try{const url=new URL(location.href);url.searchParams.delete('mumei_filter_return');url.searchParams.delete('mumei_fullread');history.replaceState(history.state,'',url.pathname+url.search+url.hash)}catch{}}
function filterReady(panel){const api=window.__mumeiNotificationFilterV4;if(!api||typeof api.getState!=='function')return true;try{const root=api.findPanel?.();return Boolean(api.getState()&&root?.isConnected&&panel&&(root===panel||root.contains(panel)||panel.contains(root)))}catch{return false}}
function restore(event){
 const primary=currentRecord(),record=primary||fallbackRecord(event),explicit=wants(),key=(record?.id||'explicit')+'|'+location.href;if(timer&&key===activeKey)return;
 cancel();if(!featureOn()||dm()||!record&&!explicit)return;activeKey=key;if(record)recoveredId=record.id;if(record&&!primary){const old=history.state;try{if(old===null||typeof old==='object'&&!Array.isArray(old))history.replaceState({...old,[ENTRY]:record.id},'',location.href)}catch{}}
 const handoff=!record&&explicit?consumeHandoff():null;
 const source=location.href,epoch=run,started=Date.now(),positioned=new WeakSet();let clicks=0,nextClickAt=0,settled=0;
 const finish=()=>{try{sessionStorage.removeItem(AUTO_ROUTE)}catch{}if(explicit)cleanFlags();window.__mumeiNotificationReturnDone=true;reveal();window.dispatchEvent(new CustomEvent('mumei-notification-return-opened',{detail:{version:VERSION}}))};
 const step=()=>{
  timer=0;if(epoch!==run||location.href!==source||dm()){cancel();return}
  const panel=noticePanel();if(panel||exactTabsOpen()){
   const ready=applyPosition(panel,record?.scroll||handoff?.scroll||[],positioned);
   if(record?.page?.some(n=>n>0))window.scrollTo({left:record.page[0],top:record.page[1],behavior:'instant'});
   // Allow the router and filter to finish mounting before the final position.
   // Never keep forcing a position after the reader starts interacting.
   if(!ready)settled=0;
   if(panel&&(ready&&++settled>=3||Date.now()-started>=14400)){finish();return}
  }else if(clicks<5&&Date.now()>=nextClickAt){if(clickBell()){clicks++;nextClickAt=Date.now()+[1200,2000,3000,4000,4000][clicks-1]}}
  if(Date.now()-started>=14400){reveal();return}
  timer=setTimeout(step,120)
 };
 step();
}
// Android touch navigation may consume the native tap before the synthetic
// click is delivered. Capture a stationary primary touch only; a swipe
// never checkpoints or marks a return. A subsequent click reuses the record.
function tapTarget(event){const target=event.target instanceof Element?event.target:null;return target?.closest(NATIVE_ROW+','+NATIVE_ID+',a[href]')?target:null}
function validTap(event,tap){return tap&&event.pointerId===tap.id&&Math.abs(event.clientX-tap.x)<=10&&Math.abs(event.clientY-tap.y)<=10}
window.addEventListener('pointerdown',event=>{touchTap=null;if(!featureOn()||ownClick||event.pointerType!=='touch'||event.isPrimary===false||event.button!==0||!tapTarget(event))return;touchTap={id:event.pointerId,x:event.clientX,y:event.clientY,event,at:Date.now()}},{capture:true,passive:true});
window.addEventListener('pointermove',event=>{if(touchTap&&!validTap(event,touchTap))touchTap=null},{capture:true,passive:true});
window.addEventListener('pointercancel',()=>{touchTap=null},{capture:true,passive:true});
window.addEventListener('pointerup',event=>{const tap=touchTap;touchTap=null;if(validTap(event,tap)&&Date.now()-tap.at<1200&&tapTarget(event))remember(event)},{capture:true,passive:true});
try{window.navigation?.addEventListener('navigate',event=>{const tap=touchTap,url=event.destination?.url;if(!tap||Date.now()-tap.at>1200||!isArticle(url)||sameRoute(url,location.href))return;const link=tap.event.target?.closest?.('a[href]');if(link&&!sameRoute(url,link.href))return;touchTap=null;remember(tap.event)})}catch{}
window.addEventListener('click',remember,true);
window.addEventListener('click',event=>{
 if(ownClick||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
 const j=readJourney(),target=event.target instanceof Element?event.target:null,control=target?.closest('button,a,[role="button"]');if(!j?.departed||!departureMatches(j,location.href)||!control)return;
 const label=clean([control.getAttribute('aria-label'),control.getAttribute('title'),control.textContent].filter(Boolean).join(' '));
 if(/^(?:戻る|前へ戻る|前のページ(?:へ|に)?戻る|back|go back)(?:\s+.*)?$/i.test(label)){j.returnAt=Date.now();writeJourney(j);watchReturn(j.returnAt)}
},true);
let returnProbe=0;
function watchReturn(started){clearTimeout(returnProbe);returnProbe=0;const j=readJourney();if(!j||Date.now()-started>DEPARTURE_LIMIT)return;if(location.href===j.source){restore({type:'explicit-back'});return}returnProbe=setTimeout(()=>watchReturn(started),250)}
function navigationChanged(event){
 if(resumeNativeRoute()){observeJourney();return}
 const previous=event?.from?.url||lastLocation,j=readJourney();
 if(j&&!j.departed&&previous!==j.source&&departureMatches(j,previous)&&Date.now()-j.at<=DEPARTURE_LIMIT){j.departed=true;j.arrived=previous;writeJourney(j)}
 if(location.href!==previous||event?.type==='popstate'||event?.type==='pageshow'){
  // Restore before recording the new location, so a genuine Back can be
  // distinguished from a normal link to another entry with the same URL.
  restore(event);
 }
 observeJourney();
}
// Tab-local position for ordinary navigation, separate from automatic history Back.
window.addEventListener('scroll',event=>{if(manualTimer||timer)return;const node=event.target;if(!(node instanceof Element))return;if(positionTimer){clearTimeout(positionTimer);positionTimer=setTimeout(()=>{positionTimer=0;savePosition()},120);return}const panel=noticePanel();if(!panel||!panel.contains(node)&&!node.contains(panel))return;positionTimer=setTimeout(()=>{positionTimer=0;savePosition()},120)},{capture:true,passive:true});
window.addEventListener('click',event=>{
 if(ownClick||!featureOn()||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
 const target=event.target instanceof Element?event.target:null,link=target?.closest('a[href]'),panel=noticePanel(),bell=notificationBellElement(panel);
 const nativeRoute=link?.origin===location.origin&&/^\/notifications\/?$/.test(link.pathname)&&!link.hasAttribute('download')&&(!link.target||/^_self$/i.test(link.target));
 if(target&&(nativeRoute||bell&&(bell===target||bell.contains(target))&&!panel?.contains(bell))){
  if(panel){forget();clearPosition()}
  else{clearTimeout(positionTimer);positionTimer=0;const saved=savedPosition();if(saved){if(nativeRoute)armHandoff(saved);restoreManualPosition(saved)}}
  return
 }
 if(recordedClick===event)recordedClick=null;else if(panel)savePosition()
},{capture:true});
window.addEventListener('pagehide',()=>{clearTimeout(positionTimer);positionTimer=0;savePosition();clearTimeout(manualTimer);manualTimer=0});
function interaction(event){if(ownClick)return;if(event.type!=='click'){clearTimeout(manualTimer);manualTimer=0}cancel();if(event.type==='wheel'||event.type==='keydown'&&event.key!=='Escape'||!currentRecord()&&!recoveredId&&!readJourney())return;const panel=noticePanel(),target=event.target instanceof Element?event.target:null;if(panel&&(event.key==='Escape'||target&&!panel.contains(target)&&!topOrDm(target.closest('a[href]'))&&!target.closest('[id^="mumei-"],[data-mumei-notification-controls]'))){savePosition();forget();clearJourney()}}
for(const type of ['pointerdown','touchstart','wheel','keydown','click'])window.addEventListener(type,interaction,{capture:true,passive:true});
window.addEventListener('mumei-notification-feature-changed',()=>{if(!featureOn()){cancel();forget();clearPosition()}});
window.addEventListener('popstate',navigationChanged,true);
window.addEventListener('pageshow',navigationChanged);
try{window.navigation?.addEventListener('currententrychange',navigationChanged)}catch{}
window.addEventListener('pagehide',()=>{clearTimeout(journeyTimer);journeyTimer=0;clearTimeout(returnProbe);returnProbe=0;cancel()});
cloak();
observeJourney();
if(location.pathname==='/notifications'){if(!resumeNativeRoute())location.replace(location.origin+'/?mumei_filter_return=bell')}else restore();
})();


