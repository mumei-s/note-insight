(function(){
'use strict';
if(location.hostname!=='note.com')return;
if(window.__mumeiNotificationFilterV4Loaded)return;window.__mumeiNotificationFilterV4Loaded=true;
const VERSION='4.2.24';
const featureOn=()=>window.__mumeiNotificationFeatureV1?.isEnabled?.()!==false;
const EVT='mumei-insight-filter-refresh-v2939';
const LEGACY='mumei-muted-v2933';
const OWN='mumei-muted-v2939';
const EDGE='data-mumei-filter-page-edge',edgeState=new WeakMap(),nativeDisplay=new WeakMap(),ownAttributeValues=new WeakMap();
let classificationCache=new WeakMap(),latestRows=[],latestRevision=-1;
const FORCE='data-mumei-v2939-force-visible';
const FIL='mumei_insight_magazine_filter_enabled_v3:';
const GRP='mumei_insight_notification_groups_v1:';
const MUT='mumei_insight_magazine_mute_ids_v5:';
const PROFILE='mumei_insight_magazine_mute_profiles_v5:';
const ITEM='.m-navbarNoticeItem,[class*="navbarNoticeItem"],[class*="notificationItem" i],[class*="noticeItem" i],[data-testid*="notification-item" i],[data-testid*="notice-item" i]';
const FALLBACK_ITEM='li,[role="listitem"],article,a[href]';
const PANEL_HINT='.m-navbarNotice,[class*="notificationList" i],[class*="noticeList" i],[data-mumei-notice-shell-v2958],[role="dialog"],[role="menu"],[popover],'+ITEM;
const STYLE='mumei-v2939-filter-style';
const isDmRoute=()=>/^\/messages\/rooms(?:\/|$)/i.test(location.pathname)&&!shell();
const clean=v=>String(v||'').replace(/\s+/g,' ').trim();
const key=(p,id)=>p+String(id||'').toLowerCase();
const modern=()=>(typeof GM!=='undefined'&&Boolean(GM));
async function put(k,v){if(modern()&&typeof GM.setValue==='function')return GM.setValue(k,v);if(typeof GM_setValue==='function')return GM_setValue(k,v)}
let profileJob=null;const profileAttempt=new Map(),profileQueue=new Map(),profilePlans=new Map(),profileKey=(id,who)=>key(PROFILE,id)+'|'+who;
function canHydrate(id,who){const attempt=profileAttempt.get(profileKey(id,who));return!attempt||attempt.count<2&&attempt.manualReady&&!attempt.pending}
function hydrateProfiles(id,ids,profiles,recheck=[]){
 profilePlans.set(id,(profilePlans.get(id)||0)+1);
 const wanted=new Set(ids),force=new Set(recheck),resolvedIds=new Set(profiles.filter(p=>p.name&&clean(p.name).replace(/^@/,'').toLowerCase()!==p.id).map(p=>p.id));for(const[k,item]of profileQueue)if(item.id===id&&!wanted.has(item.who))profileQueue.delete(k);
 for(const who of ids){const resolved=resolvedIds.has(who);if((!resolved||force.has(who))&&canHydrate(id,who))profileQueue.set(profileKey(id,who),{id,who})}
 flushProfiles();
}
async function fetchProfile(who){
 const controller=new AbortController();let timer;
 try{return await Promise.race([(async()=>{const r=await fetch('/api/v2/creators/'+encodeURIComponent(who),{credentials:'include',cache:'no-store',signal:controller.signal});if(!r.ok)return null;const j=await r.json(),d=j.data||j,name=clean(d.nickname||d.name);return name?{id:who,name,image:d.profileImageUrl||d.profile_image_url||''}:null})(),new Promise(resolve=>{timer=setTimeout(()=>{controller.abort();resolve(null)},20000)})])}finally{clearTimeout(timer)}
}
function flushProfiles(){
 if(profileJob||!profileQueue.size)return;
 profileJob=(async()=>{
  while(profileQueue.size){
   if(!featureOn()||document.visibilityState==='hidden'||!root||!shown(root)){profileQueue.clear();break}
   const id=profileQueue.values().next().value.id,batch=[...profileQueue.values()].filter(item=>item.id===id&&canHydrate(id,item.who)).slice(0,4).map(item=>item.who);if(!batch.length){for(const[k,item]of profileQueue)if(item.id===id)profileQueue.delete(k);continue}for(const who of batch){const requestKey=profileKey(id,who);profileQueue.delete(requestKey);const previous=profileAttempt.get(requestKey);profileAttempt.set(requestKey,{count:(previous?.count||0)+1,manualReady:false,pending:true})}
   try{let writes=Promise.resolve();
    await Promise.all(batch.map(async who=>{try{const profile=await fetchProfile(who);if(!profile)return;
     // Apply a ready name without waiting for an unrelated slow response. Merge
     // into fresh account-owned storage serially, so concurrent replies do not
     // overwrite each other or profiles saved by the settings page meanwhile.
     writes=writes.catch(()=>{}).then(async()=>{const saved=await get(key(PROFILE,id),[]),next=new Map((Array.isArray(saved)?saved:[]).map(p=>[String(p.id||'').toLowerCase(),p]));next.set(who,profile);await put(key(PROFILE,id),[...next.values()]);if(accountId===id){invalidate();schedule(0,true)}});await writes;
    }catch{}}));
   }finally{for(const who of batch)profileAttempt.get(profileKey(id,who)).pending=false}
   // GM reads can be genuinely asynchronous. Wait for classification/pruning,
   // not just one timer tick, before starting another batch. If that pass was
   // superseded, only a later verified pass may enqueue work again.
   if(accountId===id&&profileQueue.size){const plan=profilePlans.get(id);if(!await refresh(true)&&profilePlans.get(id)===plan)for(const[k,item]of profileQueue)if(item.id===id)profileQueue.delete(k)}
  }
 })().catch(()=>{}).finally(()=>{profileJob=null;if(profileQueue.size)flushProfiles()})
}
async function get(k,d){if(modern()&&typeof GM.getValue==='function')return GM.getValue(k,d);if(typeof GM_getValue==='function')return GM_getValue(k,d);return d}
let accountId='',accountJob=null,cache=null,cacheAt=0,root=null,watchedPanel=null,obs=null,timer=0,pendingForce=false,revision=0,domRevision=0,run=0,retries=0;
const listened=new Set();
function invalidate(){cache=null;cacheAt=0;revision++}
function listenAccount(id){if(listened.has(id))return;const listen=modern()&&GM.addValueChangeListener||typeof GM_addValueChangeListener==='function'&&GM_addValueChangeListener;if(!listen)return;listened.add(id);for(const prefix of [FIL,GRP,MUT,PROFILE])try{listen(key(prefix,id),()=>{if(accountId!==id)return;invalidate();schedule(0,true)})}catch{}}
async function account(){if(accountId)return{id:accountId};if(accountJob)return accountJob;const activeRoot=root;const job=(async()=>{try{const r=await fetch('/api/v2/current_user',{credentials:'include',cache:'no-store'});if(!r.ok)return null;const j=await r.json(),u=(j.data??j).user||(j.data??j),id=String(u.urlname||u.url_name||u.username||'').toLowerCase();if(!/^[a-z0-9_-]+$/.test(id)||root!==activeRoot||accountJob!==job)return null;accountId=id;listenAccount(id);return{id}}catch{return null}})();accountJob=job;try{return await job}finally{if(accountJob===job)accountJob=null}}
function installStyle(){if(document.getElementById(STYLE))return;const s=document.createElement('style');s.id=STYLE;s.textContent=`.${LEGACY}[${FORCE}="1"]{display:var(--mumei-v2939-display,block)!important}.${OWN}{display:none!important}.${OWN}[${EDGE}="1"]{opacity:0!important;pointer-events:none!important;overflow-anchor:none}#mumei-notification-filter-continuation-v4{overflow-anchor:none}[data-mumei-filter-scroll-guard="1"]{overscroll-behavior-y:contain}`;document.documentElement.append(s)}
function shown(el){if(!el?.isConnected||!el.getBoundingClientRect)return false;for(let p=el;p;p=p.parentElement){const s=getComputedStyle(p);if(p.hidden||p.getAttribute('aria-hidden')==='true'||s.display==='none'||s.visibility==='hidden')return false}const r=el.getBoundingClientRect();return r.width>0&&r.height>0}
function exact(v){return[...document.querySelectorAll('button,a,[role="tab"],[role="button"],div,span')].find(el=>clean(el.textContent)===v&&shown(el))||null}
function commonShell(a,b){if(!a||!b)return null;let p=a;for(let i=0;i<10&&p&&p!==document.body;i++,p=p.parentElement){if(p.contains(b)&&shown(p)){const r=p.getBoundingClientRect();if(r.width>180&&r.height>0&&rows(p).length)return p}}return null}
function shell(){const native=window.__mumeiNotificationReaderV4?.findPanel?.();return native&&shown(native)?native:commonShell(exact('通知'),exact('お知らせ'))}
function fallbackRow(el){const t=clean(el.textContent),dated=!el.matches('a[href]')||el.querySelector('time[datetime]')||/(?:たった今|昨日|\d+\s*(?:秒|分|時間|日|週|か月|ヶ月|月|年)前|\d{1,2}月\d{1,2}日)/u.test(t);return t.length>5&&t.length<4000&&Boolean(leadName(t))&&Boolean(dated)}
function candidates(r){
 if(!r)return[];
 const known=[...new Set([...r.querySelectorAll('.m-navbarNoticeItem,[data-testid="notification-item"],[data-testid="notice-item"]'),...[...r.querySelectorAll(ITEM)].filter(el=>!String(el.className||'').includes('__'))])];
 const knownAncestors=new Set();for(const el of known)for(let parent=el.parentElement;parent&&parent!==r;parent=parent.parentElement)knownAncestors.add(parent);
 const fallback=[...r.querySelectorAll(FALLBACK_ITEM)].filter(el=>fallbackRow(el)&&!knownAncestors.has(el));
 return [...new Set([...known,...fallback])]
}
function collectionTree(r,xs){
 const ordered=xs.slice().sort((a,b)=>a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING?-1:1),members=new Set(ordered),widths=new Map(),collections=new Set();
 // Two independent leading descendants identify a list wrapper. A chain of
 // nested copies is still one notice. Propagate widths through nearest candidate
 // ancestors, rather than comparing every loaded row with every other row.
 for(let i=ordered.length-1;i>=0;i--){const el=ordered[i],descendants=widths.get(el)||0;if(descendants>1)collections.add(el);const width=Math.max(descendants,leadName(clean(el.textContent))?1:0);let parent=el.parentElement;while(parent&&parent!==r&&!members.has(parent))parent=parent.parentElement;if(parent)widths.set(parent,Math.min(2,(widths.get(parent)||0)+width))}
 if((widths.get(r)||0)>1)collections.add(r);return{ordered,collections};
}
function collection(el,xs){return collectionTree(el,xs.filter(child=>child!==el&&el.contains(child))).collections.has(el)}
function rows(r){const{ordered,collections}=collectionTree(r,candidates(r)),single=ordered.filter(el=>!collections.has(el)),members=new Set(single);return single.filter(el=>{for(let parent=el.parentElement;parent&&parent!==r;parent=parent.parentElement)if(members.has(parent))return false;return true})}
function restoreCollections(){for(const el of document.querySelectorAll('.'+OWN))if(!classificationCache.has(el)&&collection(el,candidates(el)))setHidden(el,false)}
function creatorIdFromUrl(v){try{const u=new URL(String(v||''),location.href),p=u.pathname.split('/').filter(Boolean);if(u.protocol!=='https:'||u.hostname!=='note.com'||u.username||u.password||u.port||p.length!==1)return'';const id=(p[0]||'').toLowerCase();return/^[a-z0-9_-]+$/.test(id)&&!['settings','sitesettings','membership'].includes(id)?id:''}catch{return''}}
function creatorLinks(el){return[...el.querySelectorAll('a[href]')].map(a=>({id:creatorIdFromUrl(a.getAttribute('href')),txt:clean(a.textContent),node:a})).filter(x=>x.id)}
function leadName(t){const m=clean(t).match(/^(.{1,180}?)\s*さん\s*(?:他\s*\d[\d,]*\s*名\s*)?(?:が|の|から|より|に)/u);return m?.[1]?.trim()||''}
function norm(v){return clean(v).toLowerCase().replace(/\s+/g,'').replace(/[.…⋯]+$/u,'')}
function nameMatch(lead,full){const a=norm(lead),b=norm(full);if(!a||!b)return false;if(a===b)return true;return /[.…⋯]$/u.test(clean(lead))&&a.length>=2&&b.startsWith(a)}
function magazineLink(v){try{const u=new URL(String(v||''),location.href);return u.protocol==='https:'&&u.hostname==='note.com'&&!u.username&&!u.password&&!u.port&&/^\/(?:[a-z0-9_-]+\/m\/|magazine\/|m\/)m[a-z0-9_-]+\/?$/i.test(u.pathname)}catch{return false}}
function magazineActionText(el){
 const summary=clean(el.textContent);
 const leading=node=>{const text=clean(node.textContent);return text&&summary.startsWith(text)&&Boolean(leadName(text))};
 const titleOnly=node=>{if(!magazineLink(node.getAttribute('href'))||leading(node)||/(?:ました|ません)/u.test(clean(node.textContent)))return false;const after=document.createRange();after.selectNodeContents(el);after.setStartAfter(node);return/^に(?:新しい)?記事を(?:\d+本)?追加しました/u.test(clean(after.toString()).replace(/\s+/g,''))};
 function text(node){
  if(node.nodeType===3)return clean(node.textContent);
  if(node.nodeType!==1)return'';
  if(node!==el){
   if(node.matches('time,[datetime]'))return'';
   if(node.matches('a[href]')){if(titleOnly(node))return'マガジン';let article=false;try{const url=new URL(node.getAttribute('href'),location.href);article=url.hostname==='note.com'&&/\/n\/n[a-f0-9]{12}(?:\/|$)/i.test(url.pathname)}catch{}if(article&&!leading(node))return'';}
   if(node.matches('[class*="preview" i],[class*="excerpt" i],h1,h2,h3,h4,h5,h6')&&!leading(node))return'';
  }
  const content=[...node.childNodes].map(text).join('');
  return node.matches('div,p,li,article,section,br,h1,h2,h3,h4,h5,h6')?'\u001e'+content+'\u001e':content;
 }
 return text(el);
}
function magazineNoise(t){
 const blocks=String(t||'').split('\u001e');let prefix='';
 for(let i=0;i<blocks.length;i++){
  prefix+=blocks[i];if(!magazineAction(prefix))continue;
  const rest=clean(blocks.slice(i+1).join(''));
  // A title can itself end in the addition phrase. Its following purchase,
  // like or introduction clause is still part of the notification action.
  const continuation = /^(?:という|といった|と題した|の記事|記事[にを]|[にをで](?:スキ|購入|返信|コメント|紹介|引用|埋め込))/u;
  // A separate article preview can start with a right double quote used
  // as an opening mark. Require a matching pair and keep action continuations.
  const quotedPreview = rest.match(/^”[A-Za-z][^“”]{0,180}”([^]*)$/u);
  if (quotedPreview) return !continuation.test(clean(quotedPreview[1]));
  return !continuation.test(rest) && !/^[」』】”"]/u.test(rest);
 }
 return false;
}
function magazineAction(t){
 const s=clean(t).replace(/\s+/g,'').replace(/(\d),(?=\d)/g,'$1').replace(/(?:たった今|昨日|\d+(?:秒|分|時間|日|週|か月|ヶ月|月|年)前|\d{1,2}月\d{1,2}日)$/u,''),lead=s.match(/^(.{1,180}?)さん(?:他\d+名)?(が|の|から|より|に)/u);
 if(!lead||lead[2]!=='が')return false;
 const action=s.slice(lead[0].length),pairs={'「':'」','『':'』','【':'】','（':'）','(' :')','“':'”','"':'"'},closing=new Set(Object.values(pairs)),quotes=[];
 // Native notices abbreviate a magazine title before the addition clause.
 // That can cut off its closing bracket. Accept only a title ending in an
 // actual ellipsis followed by the complete fixed action, never an earlier
 // completed action or a quoted article continuation.
 const truncated=()=>{const m=action.match(/^(.{1,180}(?:\.{3}|…+|⋯+))に(?:新しい)?記事を(?:\d+本)?追加しました$/u);return Boolean(m&&!/(?:ました|ません|という|といった|と題した|あなたの記事|あなたのコメント)/u.test(m[1]))};
 let ended=false;
 for(let i=0;i<action.length;i++){
  const char=action[i];
  if(quotes.at(-1)===char){quotes.pop();continue}
  if(pairs[char]){quotes.push(pairs[char]);continue}
  if(closing.has(char))return truncated();
  if(!quotes.length&&action.startsWith('ました',i)){if(i+3!==action.length)return false;ended=true;break}
 }
 return ended&&!quotes.length&&/^.+に(?:新しい)?記事を(?:\d+本)?追加しました$/u.test(action)||truncated();
}
async function state(force=false){if(!force&&cache&&Date.now()-cacheAt<3000)return cache;const rev=revision,a=await account();if(!a)return null;const enabled=Boolean(await get(key(FIL,a.id),false)),gs=await get(key(GRP,a.id),[]);let ids=[];if(Array.isArray(gs)&&gs.length)ids=[...new Set(gs.filter(g=>g?.enabled!==false).flatMap(g=>Array.isArray(g?.ids)?g.ids:[]).map(x=>String(x).toLowerCase()).filter(x=>/^[a-z0-9_-]+$/.test(x)))];else{const raw=await get(key(MUT,a.id),[]);ids=[...new Set((Array.isArray(raw)?raw:[]).map(x=>String(x).toLowerCase()).filter(x=>/^[a-z0-9_-]+$/.test(x)))]}const idSet=new Set(ids),ps=await get(key(PROFILE,a.id),[]),profiles=(Array.isArray(ps)?ps:[]).filter(p=>p?.id&&idSet.has(String(p.id).toLowerCase())).map(p=>({id:String(p.id).toLowerCase(),name:clean(p.name)}));if(rev!==revision||a.id!==accountId)return null;const names=new Map();for(const p of profiles){const n=norm(p.name);if(n&&!names.has(n))names.set(n,p)}cache={enabled,ids:idSet,profiles,names,prefixes:new Map()};cache.fingerprint=classificationState(cache);cacheAt=Date.now();return cache}
function startsText(el,node){const before=document.createRange();before.selectNodeContents(el);before.setEndBefore(node);return!clean(before.toString())}
function leadId(el,lead,st){const links=creatorLinks(el);
 // Multiple named actors are one native notice. Only a creator link at the
 // start of its text proves the leading identity; preview links do not.
 const summary=clean(el.textContent);for(const link of links){if(!link.txt||!startsText(el,link.node))continue;if(nameMatch(lead,link.txt)||summary.startsWith(link.txt)&&/^さん\s*(?:、|，|,|と)/u.test(clean(summary.slice(link.txt.length))))return link.id}
 const avatars=[...el.querySelectorAll('a[href]')].filter(a=>!clean(a.textContent)&&a.querySelector('img')&&startsText(el,a)),avatarIds=avatars.map(a=>creatorIdFromUrl(a.getAttribute('href')));if(avatarIds.length&&avatarIds.every(Boolean)&&new Set(avatarIds).size===1)return avatarIds[0];
 const n=norm(lead);if(!/[.…⋯]$/u.test(clean(lead)))return st.names.get(n)?.id||'';if(!st.prefixes.has(n))st.prefixes.set(n,st.profiles.find(p=>p.name&&nameMatch(lead,p.name))?.id||'');return st.prefixes.get(n)}
function profileIdsForRows(st,list){
 const unresolved=list.filter(el=>classificationCache.get(el)?.needsProfile);if(!st.enabled||!unresolved.length)return{ids:[],recheck:[]};
 const resolved=new Set(st.profiles.filter(p=>p.name&&clean(p.name).replace(/^@/,'').toLowerCase()!==p.id).map(p=>p.id)),missing=[...st.ids].filter(id=>!resolved.has(id)&&canHydrate(accountId,id)),wanted=new Set(),recheck=new Set();
 // Grouped avatars are hints for lookup priority, never proof that their
 // owner is the leading actor. A visible registered candidate may have changed
 // its name, so recheck just that ID under the existing per-account budget.
 for(const el of unresolved)for(const id of classificationCache.get(el)?.profileCandidates||[])if(st.ids.has(id)&&canHydrate(accountId,id)){wanted.add(id);if(resolved.has(id))recheck.add(id)}
 return{ids:[...wanted,...missing.filter(id=>!wanted.has(id))],recheck:[...recheck]};
}
function rememberOwnAttributes(el){ownAttributeValues.set(el,{style:el.getAttribute('style'),'aria-hidden':el.getAttribute('aria-hidden')})}
function forceVisible(el,on){if(!el)return;if(on){if(!el.style.getPropertyValue('--mumei-v2939-display'))el.style.setProperty('--mumei-v2939-display',el.tagName==='LI'?'list-item':'block');if(el.getAttribute(FORCE)!=='1')el.setAttribute(FORCE,'1')}else if(el.hasAttribute(FORCE))el.removeAttribute(FORCE);rememberOwnAttributes(el)}
function pageEdge(el,on){if(!el)return;if(on){if(!edgeState.has(el)){edgeState.set(el,{aria:el.getAttribute('aria-hidden'),inert:el.hasAttribute('inert'),display:el.style.getPropertyValue('display'),priority:el.style.getPropertyPriority('display')});el.style.setProperty('display',nativeDisplay.get(el)||(el.tagName==='LI'?'list-item':'block'),'important')}if(el.getAttribute(EDGE)!=='1')el.setAttribute(EDGE,'1');if(el.getAttribute('aria-hidden')!=='true')el.setAttribute('aria-hidden','true');if(!el.hasAttribute('inert'))el.setAttribute('inert','')}else{const old=edgeState.get(el);if(el.hasAttribute(EDGE))el.removeAttribute(EDGE);if(old){old.aria===null?el.removeAttribute('aria-hidden'):el.setAttribute('aria-hidden',old.aria);if(!old.inert)el.removeAttribute('inert');old.display?el.style.setProperty('display',old.display,old.priority):el.style.removeProperty('display');edgeState.delete(el)}}rememberOwnAttributes(el)}
function setHidden(el,want){if(!el)return;const hidden=el.classList.contains(OWN);if(hidden===Boolean(want)&&(want?!el.hasAttribute(FORCE):el.getAttribute(FORCE)==='1'&&!el.hasAttribute(EDGE)))return;if(!hidden){const display=getComputedStyle(el).display;if(display!=='none')nativeDisplay.set(el,display)}if(!want)pageEdge(el,false);forceVisible(el,!want);if(el.classList.contains(OWN)!==Boolean(want))el.classList.toggle(OWN,Boolean(want))}
// A native fixed/minimum-width notice panel can exceed a narrow layout viewport.
// Repair only that verified surface after measuring real overflow. Pinch zoom's
// smaller visualViewport must not reflow the notification content.
const nativeLayoutStyles=new Map();let nativeLayoutRoot=null,nativeLayoutShell=null,nativeLayoutValidation=null;
function nativeLayoutStyle(el,name,value){
 let saved=nativeLayoutStyles.get(el);if(!saved){saved=new Map();nativeLayoutStyles.set(el,saved)}
 if(!saved.has(name))saved.set(name,{value:el.style.getPropertyValue(name),priority:el.style.getPropertyPriority(name),written:value});else saved.get(name).written=value;
 if(el.style.getPropertyValue(name)!==value||el.style.getPropertyPriority(name)!=='important')el.style.setProperty(name,value,'important');rememberOwnAttributes(el);
}
function clearNativeLayout(){
 for(const[el,properties]of nativeLayoutStyles){for(const[name,old]of properties)if(el.style.getPropertyValue(name)===old.written&&el.style.getPropertyPriority(name)==='important'){old.value?el.style.setProperty(name,old.value,old.priority):el.style.removeProperty(name)}rememberOwnAttributes(el)}
 nativeLayoutStyles.clear();nativeLayoutRoot=null;nativeLayoutShell=null;nativeLayoutValidation=null;
}
function repairNativeLayout(r,list){
 const width=document.documentElement.clientWidth||innerWidth;if(!width||width>767){clearNativeLayout();return}
 if(nativeLayoutRoot&&nativeLayoutRoot!==r)clearNativeLayout();
 const rootRect=r.getBoundingClientRect(),previous=nativeLayoutValidation;
 if(!nativeLayoutRoot&&previous?.root===r&&previous.generation===domRevision&&previous.width===width&&previous.rowCount===list.length&&previous.rootWidth===rootRect.width&&previous.left===rootRect.left&&previous.right===rootRect.right)return;
 const overflows=el=>{const rect=el===r?rootRect:el.getBoundingClientRect();return rect.width>width+1||rect.right>width+1};
 if(!nativeLayoutRoot&&!overflows(r)&&!list.some(el=>overflows(el)&&shown(el))){nativeLayoutValidation={root:r,generation:domRevision,width,rowCount:list.length,rootWidth:rootRect.width,left:rootRect.left,right:rootRect.right};return}
 nativeLayoutValidation=null;
 if(!nativeLayoutRoot){const shared=commonShell(exact('通知'),exact('お知らせ'));nativeLayoutRoot=r;nativeLayoutShell=shared&&(shared===r||shared.contains(r))?shared:r}
 const shell=nativeLayoutShell;if(!shell?.isConnected){clearNativeLayout();return}
 const available=Math.max(1,width-Math.max(0,shell.getBoundingClientRect().left||0));
 const anchor=viewportAnchor(retainedSurface(list)||scrollSurface(r,list),list,true);
 for(let el=r;el&&el!==document.body&&el!==document.documentElement;el=el.parentElement){
  nativeLayoutStyle(el,'min-width','0px');nativeLayoutStyle(el,'max-width',el===shell?available+'px':'100%');nativeLayoutStyle(el,'box-sizing','border-box');if(el===shell)break;
 }
 for(const el of list)if(nativeLayoutStyles.has(el)||overflows(el)&&shown(el)){nativeLayoutStyle(el,'min-width','0px');nativeLayoutStyle(el,'max-width','100%');nativeLayoutStyle(el,'box-sizing','border-box')}
 restoreViewportAnchor(anchor);
}
function clearHides(){clearContinuation();for(const el of document.querySelectorAll(`.${OWN},.${LEGACY},[${EDGE}]`))setHidden(el,false)}
// Collapsing the entire loaded page must not collapse note's pagination surface.
// Leave the scroll runway BEFORE the final native notification and loader.
// Otherwise scrolling to the end pushes a row observed by note above the viewport.
// Preserve both pagination targets without exposing a muted row
// or moving the viewport. The next page is still loaded by note itself.
// note's public InfiniteLoader uses a 200px root margin and a 1px sentinel.
const NATIVE_LOAD_MARGIN=200, NATIVE_LOAD_WAIT=12000;
let continuation=null,scrollFallback=null,continuationSurface=null,continuationWait=0,continuationFrame=0,continuationAttempt=null;const scrollGuards=new Map();
function restoreScrollGuards(){for(const [el,{value,priority}]of scrollGuards){value?el.style.setProperty('overscroll-behavior-y',value,priority):el.style.removeProperty('overscroll-behavior-y');rememberOwnAttributes(el)}scrollGuards.clear()}
function nativeScrollGuard(surface,list){if(!surface)return;const wanted=new Map([[surface,'contain']]);for(let el=list.at(-1)?.parentElement;el&&el!==surface&&el!==document.body;el=el.parentElement)if(/auto|scroll/.test(getComputedStyle(el).overflowY)&&el.scrollHeight<=el.clientHeight+1)wanted.set(el,'auto');for(const [el,old]of scrollGuards)if(!wanted.has(el)){old.value?el.style.setProperty('overscroll-behavior-y',old.value,old.priority):el.style.removeProperty('overscroll-behavior-y');scrollGuards.delete(el);rememberOwnAttributes(el)}for(const [el,value]of wanted){if(!scrollGuards.has(el))scrollGuards.set(el,{value:el.style.getPropertyValue('overscroll-behavior-y'),priority:el.style.getPropertyPriority('overscroll-behavior-y')});if(el.style.getPropertyValue('overscroll-behavior-y')!==value||el.style.getPropertyPriority('overscroll-behavior-y')!=='important')el.style.setProperty('overscroll-behavior-y',value,'important');rememberOwnAttributes(el)}}
function clearContinuation(){clearTimeout(continuationWait);cancelAnimationFrame(continuationFrame);continuationWait=0;continuationFrame=0;continuationAttempt=null;continuationSurface=null;continuation?.remove();continuation=null;restoreScrollGuards();for(const el of document.querySelectorAll(`[${EDGE}]`))pageEdge(el,false);if(scrollFallback){const {el,styles}=scrollFallback;for(const [name,value,priority]of styles){if(value)el.style.setProperty(name,value,priority);else el.style.removeProperty(name)}rememberOwnAttributes(el);scrollFallback=null}}
function provideScroll(parent,surface){
 if(surface&&surface!==document.scrollingElement&&surface!==document.body&&surface!==document.documentElement)return surface;
 if(parent===document.body||parent===document.documentElement)return null;
 if(scrollFallback?.el!==parent){if(scrollFallback)clearContinuation();const names=['overflow-y','max-height','touch-action','overscroll-behavior-y'];scrollFallback={el:parent,styles:names.map(name=>[name,parent.style.getPropertyValue(name),parent.style.getPropertyPriority(name)])};}
 const top=Math.max(0,parent.getBoundingClientRect().top||0),height=Math.max(160,innerHeight-top-90);
 for(const [name,value,priority]of [['overflow-y','auto','important'],['max-height',height+'px','important'],['touch-action','pan-y','important'],['overscroll-behavior-y','contain','']])if(parent.style.getPropertyValue(name)!==value||parent.style.getPropertyPriority(name)!==priority)parent.style.setProperty(name,value,priority);rememberOwnAttributes(parent);return parent;
}
function scrollSurface(r,list=rows(r)){const last=list.at(-1),target=last&&nativePaginationTarget(last);if(target&&target!==last)for(let el=target.parentElement;el&&el!==document.body;el=el.parentElement)if(el.tagName==='UL'&&el.contains(last)&&/auto|scroll/.test(getComputedStyle(el).overflowY))return el;let fallback=null;for(let el=last?.parentElement||r;el&&el!==document.body&&el!==document.documentElement;el=el.parentElement){if(!/(?:auto|scroll)/.test(getComputedStyle(el).overflowY))continue;if(el.clientHeight>0&&el.scrollHeight>el.clientHeight+1)return el;fallback=el}return fallback}
function retainedSurface(list){const last=list.at(-1);return continuationSurface?.isConnected&&last&&continuationSurface.contains(last)?continuationSurface:null}
function nativePaginationTarget(last){for(let el=last.nextElementSibling,n=0;el&&n<5;el=el.nextElementSibling,n++){if(el.matches('div.h-px'))return el;const nested=el.querySelector?.('div.h-px');if(nested&&el.getBoundingClientRect().height<=64)return nested;if(el.getBoundingClientRect().height>64)break}return last}
function nativeViewport(surface){const top=surface===document.scrollingElement?0:surface.getBoundingClientRect().top+(surface.clientTop||0);return{top,bottom:top+(surface===document.scrollingElement?innerHeight:surface.clientHeight)}}
function positionNativeEnd(surface,last){
 const target=nativePaginationTarget(last).getBoundingClientRect(),next=last.nextElementSibling,after=next?.getBoundingClientRect(),bottom=after&&after.height<=64&&after.bottom>=target.bottom?after.bottom:target.bottom;
 const viewportBottom=nativeViewport(surface).bottom;
 const max=Math.max(0,surface.scrollHeight-(surface.clientHeight||innerHeight));
 surface.scrollTop=Math.max(0,Math.min(max,surface.scrollTop+bottom+16-viewportBottom));
}
function advanceContinuation(){
 if(!featureOn()||!root||!shown(root)||!continuation?.isConnected||continuationAttempt)return;
 const list=latestRevision===domRevision&&latestRows.at(-1)?.isConnected?latestRows:rows(root),last=list.at(-1),surface=retainedSurface(list)||scrollSurface(root,list)||scrollFallback?.el;if(!surface||!last)return;
 const current=continuation,attempt={last,text:last.textContent,total:list.length};continuationAttempt=attempt;current.querySelector('span').textContent='noteの追加読み込みを待っています…';current.querySelector('button').disabled=true;
 // A short inner list may acquire overflow only because of our runway. Keep
 // note's original scroll root, and reveal the native target through inner clips.
 const reveal=()=>{continuationFrame=0;if(continuation!==current||continuationAttempt!==attempt||!featureOn()||!root||!shown(root))return;for(let el=last.parentElement;el&&el!==surface&&el!==document.body;el=el.parentElement)if(/auto|scroll/.test(getComputedStyle(el).overflowY)&&el.scrollHeight>el.clientHeight+1)positionNativeEnd(el,last);positionNativeEnd(surface,last);surface.dispatchEvent(new Event('scroll',{bubbles:false}));if(surface===document.scrollingElement)window.dispatchEvent(new Event('scroll'))};
 const nativeTarget=nativePaginationTarget(last),rect=nativeTarget.getBoundingClientRect(),viewport=nativeViewport(surface);
 if((nativeTarget!==last||surface.scrollTop>1)&&rect.bottom>=viewport.top-NATIVE_LOAD_MARGIN&&rect.top<=viewport.bottom+NATIVE_LOAD_MARGIN){
  // The final native row can itself be the IO target. Moving within the same
  // intersection is not a new observer event. Exit the complete margin first.
  const exit=()=>{const box=nativeTarget.getBoundingClientRect(),view=nativeViewport(surface);surface.scrollTop=Math.max(0,surface.scrollTop+box.top-view.bottom-NATIVE_LOAD_MARGIN-40);};
  exit();
  const outside=nativeTarget.getBoundingClientRect(),bounds=nativeViewport(surface);
  if(outside.top<=bounds.bottom+NATIVE_LOAD_MARGIN){
   // Collapsed rows may leave too little real scroll range to exit the margin.
   // Enlarge only the existing local runway for this attempt, never the page.
   const extra=Math.max(0,bounds.bottom+NATIVE_LOAD_MARGIN+40-outside.top);
   const height=Math.max(current.getBoundingClientRect().height,parseFloat(current.style.minHeight)||0);
   current.style.minHeight=(height+extra)+'px';exit();
  }
  continuationFrame=requestAnimationFrame(()=>{continuationFrame=requestAnimationFrame(reveal)});
 }else reveal();
 continuationWait=setTimeout(()=>{continuationWait=0;if(continuation!==current||!current.isConnected)return;continuationAttempt=null;current.querySelector('button').disabled=false;current.querySelector('span').textContent='追加の通知はまだ表示されていません。もう一度「続きへ」で確認できます。'},NATIVE_LOAD_WAIT);
}
function continueFilteredPage(st,list,surface){
 const muted=list.filter(el=>el.classList.contains(OWN)),allHidden=muted.length===list.length;
 const ended=[...root.querySelectorAll('li,p')].some(el=>clean(el.textContent)==='最新の通知は以上です');
 if(!st.enabled||!muted.length||ended){clearContinuation();return}
 const last=list.at(-1),parent=last?.parentElement;if(!parent)return;
 if(!continuation?.isConnected||continuation.parentElement!==parent){clearContinuation();continuation=document.createElement(/^(UL|OL)$/.test(parent.tagName)?'li':'div');continuation.id='mumei-notification-filter-continuation-v4';continuation.style.cssText='box-sizing:border-box;display:block;padding:24px 16px;color:inherit;font:600 13px/1.7 system-ui;list-style:none';continuation.innerHTML='<span role="status"></span><button type="button" style="display:block;margin-top:12px;min-height:36px;padding:4px 16px;border:1px solid #496a80;border-radius:6px;background:#102534;color:#e9f8ff;font:700 12px system-ui">続きへ</button>';continuation.querySelector('button').onclick=e=>{e.preventDefault();e.stopPropagation();advanceContinuation()};parent.insertBefore(continuation,last)}
 if(continuation.nextElementSibling!==last)parent.insertBefore(continuation,last);
 const viewport=Math.min(innerHeight,surface?.clientHeight||innerHeight);let visibleHeight=0;for(const el of list){if(!el.classList.contains(OWN))visibleHeight+=el.getBoundingClientRect().height;if(visibleHeight>=innerHeight+NATIVE_LOAD_MARGIN+96)break}const height=Math.max(allHidden?160:96,viewport+NATIVE_LOAD_MARGIN+96-visibleHeight)+'px';
 if(!continuationAttempt&&continuation.style.minHeight!==height)continuation.style.minHeight=height;
 surface=provideScroll(parent,surface);continuationSurface=surface;
 nativeScrollGuard(surface,list);
 // note may observe the final notification itself, rather than a separate loader.
 // Preserve its native dimensions and descendants: note may observe an inner
 // link/body with a nonzero threshold. A 1px clipped row loses that intersection.
 for(const el of document.querySelectorAll(`[${EDGE}]`))if(el!==last)pageEdge(el,false);
 pageEdge(last,last.classList.contains(OWN));
 // A max-height UL can grow from its short pre-filter height after the runway
 // is inserted. Size against that final viewport too, so the sentinel can
 // actually leave note's 200px margin before the next manual re-entry.
 const finalViewport=Math.min(innerHeight,surface?.clientHeight||innerHeight);
 if(!continuationAttempt&&finalViewport>viewport)continuation.style.minHeight=Math.max(allHidden?160:96,finalViewport+NATIVE_LOAD_MARGIN+96-visibleHeight)+'px';
 const message=allHidden?`${muted.length}件をフィルターで非表示にしています。下へスクロールして続きを表示できます。`:'下へスクロールして続きを表示';
 if(continuationAttempt&&(continuationAttempt.last!==last||continuationAttempt.text!==last.textContent||list.length>continuationAttempt.total)){clearTimeout(continuationWait);cancelAnimationFrame(continuationFrame);continuationWait=0;continuationFrame=0;continuationAttempt=null;continuation.querySelector('button').disabled=false}
 const label=continuation.querySelector('span');if(!continuationAttempt&&label.textContent!==message)label.textContent=message;
}
let lastResult=null;
function clearResult(){if(lastResult===null)return;lastResult=null;window.dispatchEvent(new CustomEvent('mumei-notification-filter-status',{detail:null}))}
function reportResult(st,list){const result={version:VERSION,enabled:st.enabled,registered:st.ids.size,total:list.length,hidden:list.filter(el=>el.classList.contains(OWN)).length,magazineAdd:list.filter(el=>classificationCache.get(el)?.isMagazine).length,unresolved:list.filter(el=>classificationCache.get(el)?.needsProfile).length};if(JSON.stringify(result)===JSON.stringify(lastResult))return;lastResult=result;window.dispatchEvent(new CustomEvent('mumei-notification-filter-status',{detail:result}))}
function classificationState(st){return st.fingerprint||JSON.stringify([revision,st.enabled,[...st.ids].sort(),st.profiles.map(p=>[p.id,p.name]).sort((a,b)=>a[0].localeCompare(b[0]))])}
// A comment's own target ID outranks a notice ID: note may deliver the same
// comment in two notification records. Never use a mere article URL as an ID.
// If the native record has no identity, suppress only an exact visual echo
// (same article link, full text, one or more avatar URLs and time label).
// Unidentifiable replies stay separate; distinct comment targets always survive.
function duplicateKey(el,text,knownMagazine){
 const idNode=el.matches('[data-notification-id],[data-notice-id]')?el:el.querySelector('[data-notification-id],[data-notice-id]');
 const nativeId=idNode?.getAttribute('data-notification-id')||idNode?.getAttribute('data-notice-id')||'';
 const links=[...(el.matches('a[href]')?[el]:[]),...el.querySelectorAll('a[href]')],urls=[];
 let urlNoticeId='';
 for(const link of links){try{const url=new URL(link.getAttribute('href'),location.href);if(url.protocol!=='https:'||url.hostname!=='note.com')continue;if(!urlNoticeId)urlNoticeId=url.searchParams.get('notification_id')||url.searchParams.get('notice_id')||'';urls.push(url)}catch{}}
 const articleComment=/さん(?:が|から)\s*あなたの記事にコメントしました/u.test(text);
 const replyComment=/さん(?:が|から).{0,100}あなたのコメントに返信しました/u.test(text);
 const articles=urls.filter(url=>/^\/[^/]+\/n\/n[a-f0-9]{12}\/?$/i.test(url.pathname));
 const commentId=url=>url.searchParams.get('c')||url.searchParams.get('comment_id')||url.hash.match(/^#comment[-_\/=:]?([a-z0-9_-]+)$/i)?.[1]||'';
 const article=articles.find(url=>commentId(url))||articles[0];
 const needsAvatars=articleComment||replyComment||/さん\s*他\s*\d[\d,]*\s*名\s*が/u.test(text);
 const avatars=needsAvatars?[...el.querySelectorAll('img[src]')].map(img=>img.getAttribute('src')):[];
 if((articleComment||replyComment)&&article&&commentId(article)&&avatars.length&&leadName(text))return JSON.stringify(['comment-target-id',article.pathname,commentId(article),articleComment?'article':'reply',leadName(text),avatars[0]]);
 if(nativeId||urlNoticeId)return 'notice:'+(nativeId||urlNoticeId);
 if(knownMagazine!==false&&/追加しました/u.test(text)&&leadName(text)){
  const magazine=urls.find(url=>/^\/[^/]+\/m\/m[a-f0-9]{12}\/?$/i.test(url.pathname));
  const exact=el.querySelector('time[datetime],[datetime]')?.getAttribute('datetime')||'';
  const stamp=/(?:Z|[+-]\d{2}:?\d{2})$/.test(exact)?Date.parse(exact):NaN;
  // A relative label alone cannot distinguish two adds to the same magazine.
  if(magazine&&Number.isFinite(stamp)&&(knownMagazine??magazineNoise(magazineActionText(el)))){
   const magazineAvatars=[...el.querySelectorAll('img[src]')].map(img=>img.getAttribute('src'));
   if(magazineAvatars.length)return JSON.stringify(['exact-magazine-add',magazine.pathname.replace(/\/$/,''),text.replace(/\s*(?:たった今|昨日|\d+\s*(?:秒|分|時間|日|週|か月|ヶ月|月|年)前)$/u,''),magazineAvatars,stamp]);
  }
 }
 if(articleComment&&article&&avatars.length&&leadName(text)){
  const date=el.querySelector('time[datetime],[datetime]')?.getAttribute('datetime')||clean(el.querySelector('time')?.textContent)||text.match(/(?:たった今|昨日|\d+\s*(?:秒|分|時間|日|週|か月|ヶ月|月|年)前|\d{1,2}月\d{1,2}日)$/u)?.[0];
  if(date)return JSON.stringify(['exact-article-comment',article.href,text,avatars,date]);
 }
 // Grouped likes are a single native event even when no notice ID exists.
 const articleLike=/さん\s*他\s*\d[\d,]*\s*名\s*が\s*あなたの記事にスキしました/u.test(text);
 const commentLike=/さん\s*他\s*\d[\d,]*\s*名\s*が.{0,180}あなたのコメントにスキしました/u.test(text);
 if(!articleLike&&!commentLike)return '';
 const hasCommentTarget=url=>Boolean(commentId(url));
 const target=articles.find(url=>commentLike?hasCommentTarget(url):!hasCommentTarget(url)&&!/comment/i.test(url.hash));
 const date=el.querySelector('time[datetime],[datetime]')?.getAttribute('datetime')||text.match(/(?:たった今|昨日|\d+\s*(?:秒|分|時間|日|週|か月|ヶ月|月|年)前|\d{1,2}月\d{1,2}日)$/u)?.[0];
 return target&&avatars.length>=2&&date?JSON.stringify([commentLike?'grouped-comment-like':'grouped-article-like',commentLike?target.href:target.pathname,text,avatars,date]):'';
}
function classifyRow(el,st,fingerprint){
 const cached=classificationCache.get(el);if(cached&&cached.fingerprint===fingerprint)return cached.hide;
 const text=clean(el.textContent);
 const lead=leadName(text);let hide=false,needsProfile=false,isMagazine=false;
 if(st.enabled&&st.ids.size&&lead){isMagazine=magazineNoise(magazineActionText(el));if(isMagazine){const id=leadId(el,lead,st);hide=Boolean(id&&st.ids.has(id));needsProfile=!id}}
 const profileCandidates=needsProfile?[...new Set(creatorLinks(el).filter(link=>!link.txt&&link.node.querySelector('img')&&startsText(el,link.node)&&st.ids.has(link.id)).map(link=>link.id))]:[];
 classificationCache.set(el,{fingerprint,hide,needsProfile,isMagazine,profileCandidates,duplicateKey:st.enabled&&!hide?duplicateKey(el,text,st.ids.size&&lead?isMagazine:undefined):''});return hide;
}
function viewportAnchor(surface,list,includeUnclassified=false){
 if(!surface?.isConnected||continuationAttempt)return null;
 const viewport=nativeViewport(surface);
 for(const el of list){if(!includeUnclassified&&!classificationCache.has(el)||el.classList.contains(OWN))continue;const rect=el.getBoundingClientRect();if(rect.height>0&&rect.bottom>viewport.top&&rect.top<viewport.bottom&&shown(el))return{surface,el,top:rect.top-viewport.top}}
 return null;
}
function restoreViewportAnchor(anchor){
 if(!anchor||!anchor.surface.isConnected||!anchor.el.isConnected||anchor.el.classList.contains(OWN)||!anchor.surface.contains(anchor.el)||!shown(anchor.el)||continuationAttempt)return;
 const rect=anchor.el.getBoundingClientRect();if(!rect.height)return;
 const shift=rect.top-nativeViewport(anchor.surface).top-anchor.top;
 if(Math.abs(shift)>.5)anchor.surface.scrollTop=Math.max(0,anchor.surface.scrollTop+shift);
}
async function refresh(forceState=false){if(!document.documentElement)return;const activeRun=++run;if(!featureOn()){attach(null);clearHides();return}restoreCollections();if(isDmRoute()){attach(null);return}installStyle();const candidate=shell(),filteredRoot=Boolean(root?.isConnected&&root.querySelector?.('.'+OWN)),candidateRows=candidate?rows(candidate):[],candidateHasRows=Boolean(candidateRows.length),r=filteredRoot&&!candidateHasRows?root:candidate&&shown(candidate)?candidate:filteredRoot?root:null;attach(r);if(!r)return;const rev=revision,generation=domRevision;let st;try{st=await state(forceState)}catch{st=null}if(!featureOn()){clearHides();return}if(activeRun!==run||rev!==revision||root!==r)return;if(!shown(r)){clearContinuation();clearResult();return;}if(!st){clearResult();if(retries++<2)schedule(400*retries,true);return}retries=0;const list=r===candidate&&generation===domRevision?candidateRows:rows(r);latestRows=list;latestRevision=domRevision;repairNativeLayout(r,list);const surface=retainedSurface(list)||scrollSurface(r,list),anchor=continuation?.isConnected?viewportAnchor(surface,list):null,fingerprint=classificationState(st);const seen=new Set();for(const el of list){const hide=classifyRow(el,st,fingerprint),identity=classificationCache.get(el)?.duplicateKey,duplicate=Boolean(identity&&seen.has(identity));if(identity)seen.add(identity);setHidden(el,hide||duplicate)}for(const el of r.querySelectorAll(`.${LEGACY}`)){if(!el.classList.contains(OWN))forceVisible(el,true)}continueFilteredPage(st,list,surface);restoreViewportAnchor(anchor);reportResult(st,list);const profiles=profileIdsForRows(st,list);hydrateProfiles(accountId,profiles.ids,st.profiles,profiles.recheck);return true}
// Coalesce events without postponing forever while note appends incoming rows.
function schedule(ms=50,force=false){pendingForce=pendingForce||force;if(timer)return;timer=setTimeout(()=>{timer=0;const forced=pendingForce;pendingForce=false;void refresh(forced)},ms)}
function nativeClass(v){return String(v||'').split(/\s+/).filter(x=>x&&x!==OWN).sort().join(' ')}
function owned(el){return Boolean(el?.closest?.('[id^="mumei-"],[id^="miv5-"]'))}
function changed(m){if(owned(m.target.nodeType===1?m.target:m.target.parentElement))return false;if(m.type==='childList'){const nodes=[...m.addedNodes,...m.removedNodes];if(nodes.length&&nodes.every(node=>owned(node.nodeType===1?node:node.parentElement)))return false}if(m.type==='attributes'){const own=ownAttributeValues.get(m.target);if(own&&Object.hasOwn(own,m.attributeName)&&own[m.attributeName]===m.target.getAttribute(m.attributeName))return false;if(m.attributeName==='class')return nativeClass(m.oldValue)!==nativeClass(m.target.getAttribute('class'))||!m.target.classList.contains(OWN)&&String(m.oldValue||'').split(/\s+/).includes(OWN)}return true}
function releaseScrollGuard(r){if(!r||r.getAttribute('data-mumei-filter-scroll-guard')!=='1')return;r.removeAttribute('data-mumei-filter-scroll-guard')}
function attach(r){if(root===r)return;clearNativeLayout();const previous=root,sameSurface=Boolean(previous?.isConnected&&r?.isConnected&&(previous.contains(r)||r.contains(previous)));obs?.disconnect();obs=null;if(root){if(!sameSurface){clearContinuation();for(const el of root.querySelectorAll(`.${OWN}`))setHidden(el,false)}releaseScrollGuard(root)}root=r;latestRows=[];latestRevision=-1;classificationCache=new WeakMap();if(!sameSurface){clearResult();if(accountId)hydrateProfiles(accountId,[],[]);accountId='';accountJob=null}retries=0;invalidate();if(!r)return;watchedPanel=r;r.setAttribute('data-mumei-filter-scroll-guard','1');obs=new MutationObserver(ms=>{let dirty=false;for(const m of ms){if(!changed(m))continue;dirty=true;for(let el=m.target.nodeType===1?m.target:m.target.parentElement;el&&el!==r;el=el.parentElement)classificationCache.delete(el);if(m.type==='childList')for(const node of m.addedNodes){if(node.nodeType!==1)continue;classificationCache.delete(node);for(const el of node.querySelectorAll(ITEM+','+FALLBACK_ITEM))classificationCache.delete(el)}}if(dirty){domRevision++;schedule(50)}});obs.observe(r,{childList:true,characterData:true,attributes:true,attributeFilter:['href','class','src','datetime','data-notification-id','data-notice-id'],attributeOldValue:true,subtree:true})}
// Native touch and wheel gestures must reach note's actual scroll ancestor.
// A panel can be nested inside that ancestor or use the document viewport.
// Filtered pages may collapse while the native sentinel stays intersecting.
// A real downward gesture at the end rearms that same native observer once;
// programmatic scrolls and idle time never start another page traversal.
let gestureFrame=0,touchY=null,touchContinued=false;
function continueFromGesture(target){
 if(gestureFrame||!continuation?.isConnected||continuationAttempt||!root||!shown(root)||!root.contains(target)&&!continuationSurface?.contains(target))return;
 gestureFrame=requestAnimationFrame(()=>{gestureFrame=0;if(!continuation?.isConnected||continuationAttempt||!featureOn()||!root||!shown(root))return;const surface=continuationSurface?.isConnected?continuationSurface:scrollFallback?.el;if(!surface)return;const max=Math.max(0,surface.scrollHeight-(surface.clientHeight||innerHeight));const edge=continuation.getBoundingClientRect(),viewport=nativeViewport(surface);if(max>1&&(surface.scrollTop>=max-48||edge.top>=viewport.top&&edge.top<=viewport.bottom-48&&edge.bottom<=viewport.bottom+NATIVE_LOAD_MARGIN)){touchContinued=true;advanceContinuation()}});
}
document.addEventListener('wheel',event=>{if(event.deltaY>0)continueFromGesture(event.target)},{passive:true,capture:true});
document.addEventListener('touchstart',event=>{touchY=event.touches?.length===1?event.touches[0].clientY:null;touchContinued=false},{passive:true,capture:true});
document.addEventListener('touchmove',event=>{const y=event.touches?.length===1?event.touches[0].clientY:null;if(y!==null&&touchY!==null&&y<touchY-4&&!touchContinued)continueFromGesture(event.target);touchY=y},{passive:true,capture:true});
document.addEventListener('touchend',()=>{touchY=null},{passive:true,capture:true});
function discover(){nativeLayoutValidation=null;retries=0;schedule(40,true)}
function invalidateSetting(){for(const[k,attempt]of profileAttempt)if(accountId&&k.startsWith(key(PROFILE,accountId)+'|')&&attempt.count<2&&!attempt.pending)attempt.manualReady=true;invalidate();retries=0}
 window.addEventListener(EVT,()=>{invalidateSetting();schedule(0,true)});
 // A toolbar write must be followed by a completed fresh classification, not
 // merely a queued event. Native mutations can supersede an asynchronous pass.
 async function applySetting(enabled){invalidateSetting();for(let i=0;i<3;i++){clearTimeout(timer);timer=0;pendingForce=false;if(!featureOn())return false;const applied=await refresh(true);if(applied&&lastResult?.enabled===enabled)return true;if(i<2)await new Promise(resolve=>setTimeout(resolve,80*(i+1)))}schedule(0,true);return false}
window.addEventListener('mumei-notification-feature-changed',()=>{invalidate();clearTimeout(timer);timer=0;pendingForce=false;if(featureOn())schedule(0,true);else{attach(null);clearHides()}});
document.addEventListener('click',()=>schedule(80),true);
addEventListener('focus',discover);addEventListener('pageshow',discover);addEventListener('popstate',discover);document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')discover()});
let nativeLayoutWidth=document.documentElement?.clientWidth||innerWidth;
addEventListener('resize',()=>{const width=document.documentElement?.clientWidth||innerWidth;if(width===nativeLayoutWidth)return;nativeLayoutWidth=width;schedule(0)});
// Catch a panel mounted after the bell click, including a reused hidden panel.
// Observe only relevant mutations; no background polling or repeated API scan.
const discovery=new MutationObserver(ms=>{if(!featureOn())return;if(root&&(!root.isConnected||root.hidden)){schedule(0);return}for(const m of ms){const target=m.target,panel=root||watchedPanel;if(m.type==='attributes'){if(owned(target))continue;if((panel&&(target===panel||target.contains(panel)))||target.matches?.(PANEL_HINT)){if(changed(m)){nativeLayoutValidation=null;schedule();return}}}else{if(root?.contains(target))continue;if([...m.addedNodes].some(n=>n.nodeType===1&&!owned(n)&&(n.matches(PANEL_HINT)||n.querySelector(PANEL_HINT)||n.matches(FALLBACK_ITEM)&&fallbackRow(n)||[...n.querySelectorAll(FALLBACK_ITEM)].some(fallbackRow)))){schedule();return}}}});
window.__mumeiNotificationFilterV4={version:VERSION,refresh,applySetting,getState:()=>lastResult,findPanel:()=>featureOn()&&root?.isConnected?(shown(root)?root:commonShell(exact('通知'),exact('お知らせ'))):null};
// @run-at document-start can precede <html>. Publish the API immediately,
// then attach DOM work once a root exists so later @require modules still run.
function start(){
 if(!document.documentElement){document.addEventListener('DOMContentLoaded',start,{once:true});return}
 discovery.observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['class','style','hidden','aria-hidden'],attributeOldValue:true});
 installStyle();schedule(120);
}
start();
})();

