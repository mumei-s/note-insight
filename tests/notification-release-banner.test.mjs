import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { JSDOM } from 'jsdom';

const load = file => readFileSync(new URL('../public/' + file, import.meta.url), 'utf8');
const helper = load('insight-update-return.js');
const banner = load('insight-update-check.js');
const release = {appVersion:'2026.12.02.5',notificationVersion:'3.6.73',dashboardVersion:'1.7.9'};
const fp = [release.appVersion,release.notificationVersion,release.dashboardVersion].join('|');
const confirmedKey = 'mumei_insight_confirmed_release_v1';
const hiddenKey = 'mumei_insight_hidden_release_v1';
const home = 'https://mumei-s.github.io/note-insight/';
async function screen(t, {confirmed = '', hidden = '', marker = '', app = '', returned = false} = {}) {
  const url = new URL(home);
  url.searchParams.set('insightMode','notifications');
  url.searchParams.set('insightTab','notifications');
  url.searchParams.set('ignore','sensitive-test');
  if (returned) url.searchParams.set('insight_updated',fp);
  url.hash='dashboard';
  const dom = new JSDOM('<body></body>', {url:url.href,runScripts:'outside-only',pretendToBeVisual:true});
  t.after(()=>dom.window.close());
  const w=dom.window;
  let requests=0;
  w.fetch=async()=>{requests++;return {ok:true,json:async()=>release}};
  w.localStorage.setItem(confirmedKey,confirmed);
  w.localStorage.setItem('mumei-insight-active-account-v3','ss_yr');
  w.localStorage.setItem('mumei-notification-tool-version','3.6.71');
  w.localStorage.setItem('mumei-notification-v3-loader','3.6.71');
  w.sessionStorage.setItem(hiddenKey,hidden);
  const live=version=>{
    if(version)w.document.documentElement.setAttribute('data-mumei-notification-live-version',version);
    else w.document.documentElement.removeAttribute('data-mumei-notification-live-version');
    w.dispatchEvent(new w.Event('mumei-insight-tool-ready'));
  };
  const runningApp=version=>{
    if(version)w.document.documentElement.setAttribute('data-mumei-insight-live-app-version',version);
    else w.document.documentElement.removeAttribute('data-mumei-insight-live-app-version');
    w.dispatchEvent(new w.Event('mumei-insight-app-ready'));
  };
  live(marker);
  runningApp(app);
  w.eval(helper);
  w.eval(banner);
  await new Promise(resolve=>setImmediate(resolve));
  const actions=()=>[...w.document.querySelectorAll('#insight-release-banner-v1 .ir-actions > *')].map(n=>n.textContent);
  return {w,live,runningApp,actions,requests:()=>requests};
}

test('both updates have independent actions; notification returns to the active account and history',async t=>{
  const {w,actions}=await screen(t,{marker:'3.6.72'});
  assert.deepEqual(actions(),['本人通知を更新','本体を更新','あとで']);
  const link=new URL(w.document.querySelector('.ir-actions a').href);
  assert.equal(link.origin+link.pathname,home+'notification-browser-install.html');
  assert.equal(link.searchParams.get('notificationAccount'),'ss_yr');
  const back=new URL(link.searchParams.get('return'));
  assert.equal(back.searchParams.get('insightTab'),'notifications');
  assert.equal(back.searchParams.get('notificationAccount'),'ss_yr');
  assert.equal(back.hash,'#dashboard');
  assert.equal(back.searchParams.has('ignore'),false);
  assert.equal(w.localStorage.getItem(confirmedKey),'');
});

test('confirming or hiding a body update does not suppress a newly detected stale notification',async t=>{
  for (const flags of [{returned:true},{hidden:fp},{confirmed:fp}]) {
    const {w,live,actions}=await screen(t,flags);
    assert.deepEqual(actions(),[]);
    live('3.6.72');assert.deepEqual(actions(),['本人通知を更新','あとで']);
    w.document.querySelector('.ir-actions button').click();
    live('3.6.72');assert.deepEqual(actions(),[],'あとで suppresses that notice for the session');
  }
});

test('only the running wrapper qualifies; updating it dismisses its prompt',async t=>{
  const {live,actions}=await screen(t,{confirmed:fp,marker:'3.6.72'});
  assert.deepEqual(actions(),['本人通知を更新','あとで']);
  for (const version of ['3.6.73','3.6.100','garbage','']) {
    live(version);assert.deepEqual(actions(),[]);
  }
});


test('an already running current or newer app never shows an app update, without any click record',async t=>{
  for (const app of [release.appVersion,'2026.12.02.10']) {
    const {live,actions}=await screen(t,{app,marker:'3.6.72'});
    assert.deepEqual(actions(),['本人通知を更新','あとで']);
    live(release.notificationVersion);
    assert.deepEqual(actions(),[]);
  }
});

test('late bundle initialization removes a stale body banner without extra network requests',async t=>{
  const {runningApp,actions,requests}=await screen(t);
  assert.deepEqual(actions(),['本体を更新','あとで']);
  const priorRequests=requests();
  runningApp(release.appVersion);
  assert.deepEqual(actions(),[]);
  assert.equal(requests(),priorRequests);
});

test('an old executing bundle still prompts despite a confirmed update click',async t=>{
  const {runningApp,actions}=await screen(t,{confirmed:fp,returned:true,app:'2026.12.02.4'});
  assert.deepEqual(actions(),['本体を更新','あとで']);
  runningApp(release.appVersion);
  assert.deepEqual(actions(),[]);
});

for(const scenario of ['old','current','wrong-build','offline','blocked','member','editor','stale-navigation','logout-in-flight','extension']){
 test('owner update guard '+scenario, async t=>{
  const next='2026.12.29.6',version=scenario==='current'?next:'2026.12.29.5';
  const dom=new JSDOM('<html><head><script type="module" src="/note-insight/assets/index-old.js"></script></head><body><section class="miv5-owner-hero"></section><div class="minf-inbox-check"></div></body></html>',
    {url:home+'?insightMode=notifications&insightTab=notifications#dashboard',runScripts:'outside-only',pretendToBeVisual:true});
  const w=dom.window;t.after(()=>w.close());
  const nav=[],requests=[];
  w.document.documentElement.setAttribute('data-mumei-insight-live-app-version',version);
  if(scenario==='extension')w.document.documentElement.setAttribute('data-mumei-notification-live-version','3.6.106');
  if(scenario==='offline')Object.defineProperty(w.navigator,'onLine',{value:false});
  if(scenario==='blocked')Object.defineProperty(w,'sessionStorage',{get(){throw Error('disabled');}});
  w.localStorage.setItem('mumei-insight-active-account-v3',scenario==='member'?'other':'ss_yr');
  w.localStorage.setItem('mumei-insight-access-token','private-fixture');
  if(scenario==='stale-navigation')w.sessionStorage.setItem('mumei-insight-owner-upgrade-v1',next);
  w.fetch=async(url,options)=>{
    const u=new URL(url);requests.push(u);
    assert.equal(options.cache,'no-store');
    if(u.pathname.endsWith('insight-release.json'))return Response.json({...release,appVersion:next});
    if(scenario==='logout-in-flight')w.localStorage.removeItem('mumei-insight-access-token');
    return new Response('<meta name="insight-build" content="'+(scenario==='wrong-build'?version:next)+'"><script type="module" src="/note-insight/assets/index-next.js"></script>');
  };
  w.captureUrl=v=>nav.push(v);w.eval(helper);
  w.eval(banner.replace('location.replace(url.href);\n      } finally','window.captureUrl(url.href);\n      } finally'));
  if(scenario==='editor')w.document.dispatchEvent(new w.Event('input'));
  await new Promise(resolve=>setImmediate(resolve));
  w.dispatchEvent(new w.Event('mumei-insight-app-ready'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(nav.length,scenario==='old'?1:0);
  if(nav.length){
    const target=new URL(nav[0]);assert.equal(target.origin+target.pathname,home+'index.html');
    assert.equal(target.searchParams.get('insightAppVersion'),next);
    assert.equal(target.searchParams.get('insightTab'),'notifications');
    assert.ok(!nav[0].includes('private-fixture'));assert.equal(requests.length,2);
  }
  assert.equal(w.localStorage.getItem('mumei-insight-access-token'),scenario==='logout-in-flight'?null:'private-fixture');
 });
}
