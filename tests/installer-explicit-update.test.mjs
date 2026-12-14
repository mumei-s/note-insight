import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';

const BASE='https://mumei-s.github.io/note-insight/';
const ACTIVE='mumei-insight-active-account-v3';
const shared=readFileSync('public/insight-update-return.js','utf8');
const release=JSON.parse(readFileSync('public/insight-release.json','utf8'));
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function settle(check,message){for(let i=0;i<80&&!check();i++)await wait(10);assert.ok(check(),message)}
function fixture(t,{tool='dm',current='3.6.57',manifest=release,fail=false,returnTo='',extra={},pendingRecord,prepareWindow,page='notification-update-now.html',ua='Mozilla/5.0 (Linux; Android 15) Chrome/130.0.0.0 Mobile Safari/537.36 EdgA/130.0.0.0'}={}){
 const params=new URLSearchParams({tool,account:'tester',...extra});if(returnTo)params.set('return',returnTo);
 const html=readFileSync('public/'+page,'utf8');
 const dom=new JSDOM(html,{url:BASE+page+'?'+params,runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window,nav=[],fetches=[],errors=[];t.after(()=>w.close());
 Object.defineProperty(w.navigator,'userAgent',{configurable:true,value:ua});
 w.localStorage.setItem(ACTIVE,'tester');
 if(pendingRecord)w.sessionStorage.setItem('mumei-insight-update-pending-v1:'+tool,JSON.stringify(pendingRecord));
 if(prepareWindow)prepareWindow(w);
 if(current)w.document.documentElement.setAttribute('data-mumei-'+tool+'-live-version',current);
 w.addEventListener('error',e=>errors.push(e.error||e.message));
 w.fetch=async(url,options)=>{fetches.push({url:String(url),options});if(fail)throw Error('OFFLINE');assert.match(String(url),/insight-release\.json/);return{ok:true,json:async()=>manifest}};
 const loc=new URL(w.location.href);w.__location={href:loc.href,origin:loc.origin,pathname:loc.pathname,search:loc.search,hash:loc.hash,replace:url=>nav.push(url)};
 if(page==='notification-update-now.html'){
  w.eval('(()=>{const location=window.__location;'+shared+'})()');
  w.eval('(()=>{const location=window.__location;'+readFileSync('public/insight-browser-guide.js','utf8')+'})()');
  for(const match of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi))if(match[1].trim())w.eval('(()=>{const location=window.__location;'+match[1]+'})()');
  w.MumeiInsightBrowserGuide.mount(w.document.getElementById('insightBrowserGuide'),tool);
 }else{
  // Real global script evaluation preserves the existing page's manifest binding.
  w.eval('(()=>{const location=window.__location;'+shared+'})()');
  for(const match of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi))if(match[1].trim())w.eval(match[1].replace(/\blocation\.replace\(/g,'window.__location.replace('));
 }
 const click=id=>{const node=w.document.getElementById(id);node.addEventListener('click',e=>e.preventDefault(),{once:true});node.click()};
 return{w,nav,fetches,errors,click,el:id=>w.document.getElementById(id)};
}

for(const tool of ['notification','dm'])test(`${tool}: an older installed tool has an explicit update button, not only a return button`,async t=>{
 const expected=release[tool==='dm'?'dmVersion':'notificationVersion'];
 const h=fixture(t,{tool,current:'1.0.0',page:tool==='dm'?'dm-browser-install.html':'notification-browser-install.html'});
 await settle(()=>h.el('verifiedUpdateAction')?.textContent.includes(expected),'old installation exposes the actual update path');
 const action=h.el('verifiedUpdateAction'),status=h.el(tool==='dm'?'dmEasyStatus':'easyStatus');
 assert.equal(action.hidden,false);assert.notEqual(action.style.display,'none');
 assert.match(status.textContent,/未更新/);assert.match(status.textContent,/1\.0\.0/);assert.ok(status.textContent.includes(expected));
 const next=new URL(action.href);
 if(tool==='dm'){
  assert.equal(next.origin,new URL(BASE).origin);assert.equal(next.pathname,'/note-insight/notification-update-now.html');assert.equal(next.searchParams.get('tool'),tool);
 }else{
  const handoff=BASE+'note-insight-notification-v3.user.js';
  assert.equal(next.href,handoff);
  for(const id of ['easyInstall','install'])assert.equal(h.el(id).href,handoff);
  assert.equal(h.el('managerRecovery').hidden,false);
  assert.ok(!h.el('managerRecovery').querySelector('a[download],a[href*=".user.js"]'));
  for(const id of ['verifiedUpdateAction','easyInstall','install']){
   assert.equal(h.el(id).target,'_blank');
   assert.ok(h.el(id).relList.contains('noopener'));
  }
  assert.equal(action.hasAttribute('download'),false);
  assert.equal(h.el('managerRecovery').open,false);
  h.click('verifiedUpdateAction');
  assert.equal(h.el('managerRecovery').open,false);
  assert.equal(h.el('edgeUpdateStatus').hidden,false);
  assert.match(h.el('edgeUpdateStatus').textContent,/最新版の起動をまだ確認できません/);
  const pending=JSON.parse(h.w.sessionStorage.getItem('mumei-insight-update-pending-v1:notification'));
  assert.equal(pending.targetVersion,expected);assert.equal(pending.account,'tester');
  const history=new URL(h.el('openHistory').href);
  assert.equal(history.searchParams.get('insightMode'),'notifications');assert.equal(history.searchParams.get('notificationAccount'),'tester');
  assert.doesNotMatch(h.el('easyStart').textContent,/ZIP/);
  assert.equal(h.el('recoveryZip').closest('details').open,false);
 }
 assert.equal(h.w.document.documentElement.getAttribute('data-mumei-'+tool+'-live-version'),'1.0.0','UI cannot forge the runtime version');
 if(tool==='dm'){
  status.textContent='導入済み。普段は自動更新を利用できます。';
  await settle(()=>status.textContent.includes('未更新'),'subsequent old-page repaint cannot hide the mismatch');
 }
 assert.equal(h.errors.length,0);
});

for(const releaseState of ['delayed','offline'])test('Android Edge opens the installed notification update in one tap when the release lookup is '+releaseState,async t=>{
 let finishRelease;
 const manifest=new Promise(resolve=>{finishRelease=resolve});
 t.after(()=>finishRelease(release));
 const h=fixture(t,{tool:'notification',current:'1.0.0',page:'notification-browser-install.html',manifest,fail:releaseState==='offline'});
 if(releaseState==='offline')await wait(0);
 const action=h.el('verifiedUpdateAction');
 assert.equal(action.hidden,false);
 assert.equal(action.href,BASE+'note-insight-notification-v3.user.js');
 assert.equal(action.target,'_blank');
 let allowed;
 action.addEventListener('click',event=>{allowed=!event.defaultPrevented;event.preventDefault()},{once:true});
 action.click();
 assert.equal(allowed,true,'a delayed or failed manifest lookup must not consume the tap');
 assert.equal(h.el('easyReady').hidden,false);
 assert.equal(h.w.document.documentElement.getAttribute('data-mumei-notification-live-version'),'1.0.0');
 assert.equal(h.nav.length,0);
 assert.doesNotMatch(h.el('easyStatus').textContent,/最新版.*の起動を確認しました/);
});

test('Android Edge keeps the extension store optional on first install and tracks only the running version',async t=>{
 const h=fixture(t,{tool:'notification',current:'',page:'notification-browser-install.html'});
 await settle(()=>h.el('verifiedUpdateAction').textContent.includes(release.notificationVersion),'current release loaded');
 assert.equal(h.el('easyFirst').hidden,false);
 assert.equal(h.el('edgeExtensionHelp').open,false);assert.equal(h.el('easyExtension').parentElement,h.el('edgeExtensionHelp'));
 assert.doesNotMatch(h.el('easyInstall').href,/tampermonkey\.net/);
 h.click('easyInstall');
 h.w.dispatchEvent(new h.w.Event('focus'));
 await wait(200);
 assert.equal(h.el('easyReady').hidden,true);assert.equal(h.el('edgeUpdateStatus').hidden,false);
 assert.equal(h.el('managerRecovery').open,false);
 assert.ok(h.w.sessionStorage.getItem('mumei-insight-update-pending-v1:notification'));
 h.w.document.documentElement.setAttribute('data-mumei-notification-live-version',release.notificationVersion);
 h.w.dispatchEvent(new h.w.Event('mumei-insight-tool-ready'));
 await settle(()=>h.nav.length===1,'new running version confirms and returns to INSIGHT');
 assert.equal(h.w.sessionStorage.getItem('mumei-insight-update-pending-v1:notification'),null);
 assert.equal(new URL(h.nav[0]).searchParams.get('notificationAccount'),'tester');
});

const notificationPending='mumei-insight-update-pending-v1:notification';
const liveAttribute='data-mumei-notification-live-version';
async function pendingFrame(t){
 const h=fixture(t,{tool:'notification',current:'1.0.0',page:'notification-browser-install.html',
  prepareWindow(w){
   // Keep the ordering of real asynchronous checks, without adding the
   // manager-confirmation waiting period to every test.
   const setTimer=w.setTimeout.bind(w);
   w.setTimeout=(handler,ms,...args)=>setTimer(handler,ms===1200?15:ms,...args);
  }
 });
 await settle(()=>h.el('verifiedUpdateAction').textContent.includes(release.notificationVersion),'release loaded');
 assert.equal(h.w.document.querySelector('iframe'),null,'no background probe before a requested update');
 h.click('verifiedUpdateAction');
 let frame;
 await settle(()=>Boolean(frame=h.w.document.querySelector('iframe[src*="notification-runtime-check.html"]')),'pending update created its fresh runtime document');
 const checkUrl=new URL(frame.src);
 assert.equal(checkUrl.origin,new URL(BASE).origin);
 assert.equal(checkUrl.pathname,'/note-insight/notification-runtime-check.html');
 assert.doesNotMatch(frame.src,/account|tester|token|return=/i);
 return {h,frame};
}
function frameLoaded(w, frame, version){
 const doc=frame.contentDocument;
 if(!doc.documentElement)doc.appendChild(doc.createElement('html'));
 if(version)doc.documentElement.setAttribute(liveAttribute,version);
 frame.dispatchEvent(new w.Event('load'));
}

test('a no-focus manager update reloads the installer only after a fresh document runs the new wrapper',async t=>{
 const {h,frame}=await pendingFrame(t);
 frameLoaded(h.w,frame,release.notificationVersion);
 await settle(()=>h.nav.length>0,'verified child caused top-level installer refresh');
 const next=new URL(h.nav[0]);
 assert.equal(next.pathname,'/note-insight/notification-browser-install.html');
 assert.ok(next.searchParams.get('verifyTs'));
 assert.equal(h.w.document.documentElement.getAttribute(liveAttribute),'1.0.0','child evidence cannot overwrite the top runtime');
 const record=JSON.parse(h.w.sessionStorage.getItem(notificationPending));
 assert.ok(record,'top runtime still needs to confirm before returning to INSIGHT');
 assert.equal(record.awayCycle,0,'no blur, focus or visibility transition was required');
 const fresh=fixture(t,{tool:'notification',current:release.notificationVersion,page:'notification-browser-install.html',extra:{verifyTs:next.searchParams.get('verifyTs')},pendingRecord:record});
 await settle(()=>fresh.nav.length===1,'the actually updated top-level runtime finishes the pending update');
 assert.equal(fresh.nav[0],record.returnTo);
 assert.equal(fresh.w.sessionStorage.getItem(notificationPending),null);
});

for(const condition of ['unloaded frame','no marker','old version','below pending target','expired request','cancelled request','replacement request','other account','hidden tab'])
 test('runtime probe leaves the current installer alone for '+condition,async t=>{
  const {h,frame}=await pendingFrame(t);
  const w=h.w,store=w.sessionStorage,record=JSON.parse(store.getItem(notificationPending));
  if(condition==='below pending target')store.setItem(notificationPending,JSON.stringify({...record,targetVersion:'99.0.0'}));
  if(condition==='expired request')store.setItem(notificationPending,JSON.stringify({...record,at:0}));
  if(condition==='cancelled request')store.removeItem(notificationPending);
  if(condition==='replacement request')store.setItem(notificationPending,JSON.stringify({...record,id:'replacement'}));
  if(condition==='other account')w.localStorage.setItem(ACTIVE,'other_creator');
  if(condition==='hidden tab')Object.defineProperty(w.document,'visibilityState',{configurable:true,value:'hidden'});
  const version=condition==='no marker'?'':condition==='old version'?'1.0.0':release.notificationVersion;
  if(condition!=='unloaded frame')frameLoaded(w,frame,version);
  await wait(40);
  assert.deepEqual(h.nav,[]);
  assert.equal(w.document.documentElement.getAttribute(liveAttribute),'1.0.0');
  assert.doesNotMatch(h.el('easyStatus').textContent,/最新版.*の起動を確認しました/);
 });

test('legacy notification bookmarks go straight to the installer and preserve the account, return tab and manager',t=>{
 const back=BASE+'?insightMode=notifications&insightTab=notifications&loginToken=SECRET#owner-insight';
 const h=fixture(t,{tool:'notification',returnTo:back,extra:{browserRoute:'android-edge',scriptManager:'tampermonkey',token:'SECRET'}});
 assert.equal(h.nav.length,1);
 const target=new URL(h.nav[0]);
 assert.equal(target.origin,new URL(BASE).origin);assert.equal(target.pathname,'/note-insight/notification-browser-install.html');
 assert.equal(target.searchParams.get('notificationAccount'),'tester');assert.equal(target.hash,'#easyStart');
 assert.equal(target.searchParams.get('browserRoute'),'android-edge');assert.equal(target.searchParams.get('scriptManager'),'tampermonkey');
 const returned=new URL(target.searchParams.get('return'));
 assert.equal(returned.searchParams.get('insightMode'),'notifications');assert.equal(returned.searchParams.get('insightTab'),'notifications');assert.equal(returned.hash,'#owner-insight');
 assert.doesNotMatch(target.href,/SECRET|\.user\.js/);assert.equal(h.el('installNow').getAttribute('href'),'#');
 assert.equal(h.w.sessionStorage.getItem('mumei-insight-update-pending-v1:notification'),null);
});

test(`DM update action lets the extension intercept a stable userscript URL without opening its intermediate page`,async t=>{
 const tool='dm',expected=release.dmVersion,h=fixture(t,{tool,current:'1.0.0'});
 await settle(()=>h.el('latest').textContent==='v'+expected,'published release is loaded');
 const action=h.el('installNow'),url=new URL(action.href);
 assert.equal(action.hidden,false);assert.equal(action.getAttribute('aria-disabled'),'false');
 assert.equal(url.origin,new URL(BASE).origin);assert.equal(url.pathname,'/note-insight/note-insight-dm.user.js');
 assert.equal(h.el('manualHelp').open,true,'fallback is available before pressing update');
 assert.equal(url.search,'');assert.equal(url.hash,'');
 assert.doesNotMatch(readFileSync('public/notification-update-now.html','utf8'),/https:\/\/www\.tampermonkey\.net\/script_installation\.php/);
 h.click('installNow');await wait(30);
 assert.match(h.el('status').textContent,/まだ更新を確認できません/);assert.equal(h.nav.length,0);
 assert.equal(h.w.document.documentElement.getAttribute('data-mumei-'+tool+'-live-version'),'1.0.0');
 const pending=JSON.parse(h.w.sessionStorage.getItem('mumei-insight-update-pending-v1:'+tool));assert.equal(pending.targetVersion,expected);
 h.w.document.documentElement.setAttribute('data-mumei-'+tool+'-live-version',expected);
 await settle(()=>h.nav.length===1,'actual new runtime, not a button click, confirms update');
 assert.equal(h.w.sessionStorage.getItem('mumei-insight-update-pending-v1:'+tool),null);
 assert.equal(new URL(h.nav[0]).origin,new URL(BASE).origin);
 assert.equal(h.errors.length,0);
});

test('Safari Userscripts keeps its same-origin DM update route',async t=>{
 const h=fixture(t,{current:'1.0.0',extra:{browserRoute:'ios-safari',scriptManager:'userscripts'},ua:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'});
 await settle(()=>h.el('latest').textContent==='v'+release.dmVersion,'published release is loaded');
 assert.equal(h.el('installNow').href,BASE+'note-insight-dm.user.js');
 assert.equal(h.el('manualHelp').hidden,true);
 assert.equal(h.errors.length,0);
});

test(`DM URL import fallback copies the stable source but requires actual updated runtime`,async t=>{
 const tool='dm',expected=release.dmVersion,h=fixture(t,{tool,current:'1.0.0'}),copied=[];
 Object.defineProperty(h.w.navigator,'clipboard',{configurable:true,value:{writeText:async value=>copied.push(value)}});
 await settle(()=>h.el('latest').textContent==='v'+expected,'published release is loaded');
 h.click('copyUrl');
 await settle(()=>h.el('copyStatus').textContent.includes('URLをコピーしました'),'fallback reports copy');
 assert.deepEqual(copied,['https://raw.githubusercontent.com/mumei-s/note-insight/'+release.dmInstall.ref+'/public/note-insight-dm.user.js']);
 assert.equal(h.el('scriptUrl').value,copied[0]);assert.equal(h.el('manualHelp').open,true);
 assert.match(h.el('manualHelp').textContent,/ユーティリティ → URLからインポート/);
 assert.equal(h.el('manualHelp').querySelectorAll('li').length,3);
 assert.match(h.el('status').textContent,/まだ更新を確認できません/);assert.equal(h.nav.length,0);
 assert.equal(h.w.document.documentElement.getAttribute('data-mumei-'+tool+'-live-version'),'1.0.0');
 const pending=JSON.parse(h.w.sessionStorage.getItem('mumei-insight-update-pending-v1:'+tool));assert.equal(pending.targetVersion,expected);
 h.w.document.documentElement.setAttribute('data-mumei-'+tool+'-live-version',expected);
 await settle(()=>h.nav.length===1,'only the new running version completes the update');
 assert.equal(h.errors.length,0);
});

test('clipboard failure keeps the import URL selectable and never claims an update or successful copy',async t=>{
 const h=fixture(t,{current:'1.0.0'});
 Object.defineProperty(h.w.navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw Error('DENIED')}}});h.w.document.execCommand=()=>false;
 await settle(()=>h.el('latest').textContent.startsWith('v'),'published release is loaded');h.click('copyUrl');
 await settle(()=>h.el('copyStatus').textContent.includes('自動コピーができません'),'copy failure is explained');
 assert.match(h.el('copyStatus').textContent,/長押ししてコピー/);assert.equal(h.el('manualHelp').open,true);
 assert.equal(h.el('scriptUrl').value,'https://raw.githubusercontent.com/mumei-s/note-insight/'+release.dmInstall.ref+'/public/note-insight-dm.user.js');
 assert.match(h.el('status').textContent,/未更新/);assert.equal(h.el('readyBack').hidden,true);assert.equal(h.nav.length,0);
 assert.equal(h.w.sessionStorage.getItem('mumei-insight-update-pending-v1:dm'),null);
 assert.equal(h.errors.length,0);
});

test('stored high version cannot hide the update when no runtime has reported',async t=>{
 const h=fixture(t,{current:''});h.w.localStorage.setItem('mumei-dm-tool-version','99.0.0');
 await settle(()=>h.el('latest').textContent.startsWith('v'),'release loaded');
 assert.equal(h.el('current').textContent,'起動未確認');assert.equal(h.el('readyBack').hidden,true);assert.equal(h.nav.length,0);
});

test('manifest failure remains unverified and never starts an install or marks it complete',async t=>{
 const h=fixture(t,{fail:true});await settle(()=>h.el('status').textContent.includes('確認に失敗'),'visible failure');
 assert.equal(h.el('installNow').getAttribute('aria-disabled'),'true');h.click('installNow');await wait(30);
 assert.equal(h.w.sessionStorage.getItem('mumei-insight-update-pending-v1:dm'),null);assert.equal(h.nav.length,0);
});

test('Edge launch stays explicit and return URLs never carry foreign hosts or login tokens',async t=>{
 const h=fixture(t,{returnTo:'https://outside.invalid/?token=secret'});await settle(()=>h.el('latest').textContent.startsWith('v'),'release loaded');
 const uri=h.w.document.querySelector('.ibg-edge').href;assert.match(uri,/^intent:\/\/mumei-s\.github\.io\/note-insight\/notification-update-now\.html\?/);assert.match(uri,/package=com\.microsoft\.emmx;/);assert.doesNotMatch(uri,/outside\.invalid|secret/);
 assert.equal(new URL(h.el('back').href).origin,new URL(BASE).origin);
 assert.equal(h.nav.length,0,'opening the helper must not automatically launch another app');
});

test('DM Safari Userscripts uses the script-page extension popup instead of Tampermonkey URL import',async t=>{
 const tool='dm',h=fixture(t,{tool,current:'1.0.0',ua:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'});
 await settle(()=>h.el('latest').textContent.startsWith('v'),'release loaded');
 assert.equal(h.el('manualHelp').hidden,true);
 assert.match(h.el('instruction').textContent,/文字列の画面は正常/);
 assert.match(h.el('instruction').textContent,/拡張機能 → Userscripts/);
 assert.doesNotMatch(h.el('instruction').textContent,/URLからインポート/);
 h.click('installNow');await wait(10);
 assert.equal(h.el('manualHelp').hidden,true);
 assert.ok(h.w.sessionStorage.getItem('mumei-insight-update-pending-v1:'+tool));
 assert.match(h.el('status').textContent,/まだ更新を確認できません/);
});

test('a ChatGPT Android webview cannot start pending update before moving into an extension browser',async t=>{
 const h=fixture(t,{current:'',ua:'Mozilla/5.0 (Linux; Android 15; wv) AppleWebKit/537.36 Version/4.0 Chrome/130.0.0.0 Mobile Safari/537.36 ChatGPT/1.0'});
 await settle(()=>h.el('latest').textContent.startsWith('v'),'release loaded');
 assert.equal(h.el('installNow').getAttribute('aria-disabled'),'true');
 h.click('installNow');assert.equal(h.w.sessionStorage.getItem('mumei-insight-update-pending-v1:dm'),null);
 assert.equal(h.nav.length,0);
 assert.match(h.w.document.querySelector('.ibg-copy-status').textContent,/普段のブラウザ/);
});

test('a changed account cannot be redirected by the old pending update',async t=>{
 const h=fixture(t,{current:'1.0.0'});await settle(()=>h.el('latest').textContent.startsWith('v'),'release loaded');h.click('installNow');
 h.w.localStorage.setItem(ACTIVE,'someone_else');h.w.document.documentElement.setAttribute('data-mumei-dm-live-version',release.dmVersion);
 await wait(50);assert.equal(h.nav.length,0);assert.match(h.el('status').textContent,/アカウントが変わった/);assert.equal(h.el('status').className,'status');
});

test('DM installer ignores a stale or invalid deploy pin',async t=>{
 for(const dmInstall of [{version:'1.4.20',ref:release.dmInstall.ref},{version:release.dmVersion,ref:'//foreign.invalid'},{version:release.dmVersion,ref:null}]){
  const h=fixture(t,{current:'1.0.0',manifest:{...release,dmInstall}});
  await settle(()=>h.el('latest').textContent==='v'+release.dmVersion,'release loaded');
  assert.equal(h.el('scriptUrl').value,'https://raw.githubusercontent.com/mumei-s/note-insight/main/public/note-insight-dm.user.js');
 }
});

test('DM update checks a clean runtime without a focus event and does not claim success on click',async t=>{
 const h=fixture(t,{current:'1.4.20'});
 await settle(()=>h.el('latest').textContent==='v'+release.dmVersion,'release loaded');
 assert.equal(h.w.document.querySelector('iframe'),null);
 h.click('installNow');assert.equal(h.nav.length,0);
 await wait(1320);
 const frame=h.w.document.querySelector('iframe');assert.ok(frame);
 const doc=frame.contentDocument;if(!doc.documentElement)doc.appendChild(doc.createElement('html'));
 doc.documentElement.setAttribute('data-mumei-dm-live-version',release.dmVersion);
 frame.dispatchEvent(new h.w.Event('load'));
 assert.equal(h.nav.length,1);assert.ok(new URL(h.nav[0]).searchParams.get('verify'));
 assert.equal(h.w.document.querySelector('iframe'),null);
});
