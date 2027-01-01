// Isolated owner dashboard. No real subscription, session, note or server calls.
const {build}=require('esbuild'),{chromium,devices}=require('playwright-core');
const assert=require('node:assert/strict');
const origin='https://owner.invalid/', id='abcdefff-1111-4111-8111-123456789abc';
async function main(){
 const output=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
  import {createRoot} from "react-dom/client";
  import {OwnerNoteActionProvider} from "./src/owner-note-actions";
  import {OwnerDelivery} from "./src/owner-note-delivery";
  import {ACTIVE_ACCOUNT_KEY,INSIGHT_TOKEN_KEY} from "./src/insight-account-store";
  localStorage.setItem(ACTIVE_ACCOUNT_KEY,"ss_yr");localStorage.setItem(INSIGHT_TOKEN_KEY,"fixture");
  import {savedInsightViewKey} from "./src/insight-saved-view";
  if(window.seed){
    const key=savedInsightViewKey("owner-relay-receipts",{account:"ss_yr",token:"fixture"});
    if(!sessionStorage.getItem(key))sessionStorage.setItem(key,JSON.stringify([window.seed]));
  }
  window.logout=()=>localStorage.removeItem(INSIGHT_TOKEN_KEY);
  createRoot(document.querySelector("#root")).render(<OwnerNoteActionProvider token="fixture"><OwnerDelivery token="fixture"/></OwnerNoteActionProvider>);`},
  write:false,jsx:'automatic',outdir:'fixture',bundle:true,define:{'process.env.NODE_ENV':'"production"'}});
 const js=output.outputFiles.find(f=>f.path.endsWith('.js')).text;
 const browser=await chromium.launch({executablePath:process.env.OWNER_TEST_CHROMIUM});
 try{
  for(const mode of ['accept','deny','logout','reject','unsupported','queued','running']){
   const c=await browser.newContext({...devices['Pixel 7'],serviceWorkers:'block'});
   const calls=[],errors=[];
   await c.routeWebSocket('**/*',ws=>{errors.push('socket');ws.close()});
   await c.route('**/*',async route=>{
    const req=route.request();
    if(req.url()===origin)return route.fulfill({contentType:'text/html',body:'<meta name=viewport content="width=device-width"><main id=root></main><script src=/app.js></script>'});
    if(req.url()===origin+'app.js')return route.fulfill({contentType:'text/javascript',body:js});
    const headers={'access-control-allow-headers':'*','access-control-allow-origin':'*','access-control-allow-methods':'POST,OPTIONS'};
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
    if(!req.url().endsWith('/insight-owner-actions')||req.headers()['x-insight-token']!=='fixture'){
     errors.push('unexpected network');return route.abort();
    }
    const {op}=req.postDataJSON();
    if(op==='membership-recovery')return route.fulfill({headers,json:{ok:true,targets:[]}});
    if(mode==='queued'||mode==='running'){
     const body=req.postDataJSON();calls.push(body);
     const job={id,status:mode};
     if(op==='jobs')return route.fulfill({headers,json:{ok:true,jobs:[job]}});
     if(op==='job')return route.fulfill({headers,json:{ok:true,...job}});
     errors.push(op);return route.abort();
    }
    calls.push(op);
    if(mode==='reject'&&op==='push-enable')return route.fulfill({headers,status:403,json:{ok:false}});
    return route.fulfill({headers,json:{ok:true,enabled:true,publicKey:Buffer.from([4,...Array(64).fill(2)]).toString('base64url'),ready:id}});
   });
   await c.addInitScript(mode=>{
    const sw=new EventTarget(),ctrl={};let sub=null;
    window.stats={permissions:0,subscribe:0,unsubscribe:0,signals:[]};
    const manager={getSubscription:async()=>sub,async subscribe(options){
      if(!options.userVisibleOnly)throw Error('silent push');
      stats.subscribe++;
      return sub={endpoint:'https://fcm.googleapis.com/isolated',options,async unsubscribe(){stats.unsubscribe++;sub=null;return true}};
    }};
    Object.assign(sw,{controller:ctrl,getRegistration:async()=>({active:true,pushManager:manager})});
    Object.defineProperty(navigator,'serviceWorker',{value:sw});
    window.Notification={permission:'default',async requestPermission(){
      stats.permissions++;if(mode==='logout')window.logout();
      return this.permission=mode==='deny'?'denied':'granted';
    }};
    if(mode==='unsupported')delete window.PushManager;else window.PushManager=class{};
    window.hint=()=>sw.dispatchEvent(Object.assign(new Event('message'),{source:ctrl,data:{type:'insight-owner-action-waiting-v1'}}));
    document.addEventListener('insight-owner-job-ready',e=>stats.signals.push(JSON.parse(e.detail).id));
   },mode);
   if(['queued','running'].includes(mode))await c.addInitScript(({mode,id})=>{
    window.seed={id,createdAt:Date.now()-20000,acknowledged:true,running:mode==='running',
      request:{action:'status',fields:['liked'],articles:['naaaaaaaaaaaa','nbbbbbbbbbbbb','ncccccccccccc','ndddddddddddd']}};
    sessionStorage.setItem('insight-owner-events-v1',JSON.stringify([[Date.now(),'rpc-timeout']]));
   },{mode,id});
   const p=await c.newPage();p.setDefaultTimeout(4000);p.on('pageerror',e=>errors.push(e.message));
   await p.goto(origin);const button=name=>p.getByRole('button',{name,exact:true});
   await p.locator('summary').waitFor();
   const enable=button('この端末の通知をオン');
   assert.equal(await enable.count(),0);
   await p.evaluate(()=>document.documentElement.setAttribute('data-insight-owner-device','1'));
   if(['queued','running'].includes(mode)){
    const resume=button('この端末で状態確認の受信を再開');
    await p.getByText(/このタブの状態確認/).waitFor();
    await p.locator('summary').tap();await p.getByText(/通信応答なし/).waitFor();
    if(mode==='queued'){
     await resume.tap();await resume.tap();
     assert.deepEqual(await p.evaluate(()=>stats.signals),[id]);
    }else assert.equal(await resume.count(),0);
    await p.waitForTimeout(2000);
    assert.ok(calls.length>=2);
    assert.deepEqual(calls[0],mode==='queued'?{op:'jobs',ids:[id],wakeQueued:true}:{op:'job',id});
    for(const body of calls.slice(1))assert.deepEqual(body,{op:'job',id});
    if(mode==='queued'){
     await p.reload();await p.getByText(/このタブの状態確認/).waitFor();await p.waitForTimeout(900);
     assert.equal(calls.filter(x=>x.wakeQueued).length,1);
    }
    assert.equal(await p.evaluate(()=>stats.permissions),0);
    assert.deepEqual(errors,[]);console.log(mode,calls);await c.close();continue;
   }
   if(mode==='unsupported'){
    await p.locator('summary').tap();await p.getByText(/このブラウザでは端末通知/).waitFor();
    assert.equal(await enable.count(),0);
   }else{
    await enable.waitFor();assert.equal(await p.evaluate(()=>stats.permissions),0);assert.deepEqual(calls,[]);
    await enable.tap();
    if(mode==='accept'){
     await p.getByText(/通知登録済み/).waitFor();
     await p.evaluate(()=>{Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true});hint();hint()});
     await p.waitForFunction(()=>stats.signals.length===1);
     assert.deepEqual(await p.evaluate(()=>stats.signals),[id]);
     await p.evaluate(()=>delete document.visibilityState);
     await p.locator('summary').tap();await button('この端末の通知をオフ').tap();await enable.waitFor();
     assert.deepEqual(calls,['push-key','push-enable','push-wake','push-status','push-disable']);
    }else if(mode==='deny')await p.getByText(/サイト設定/).waitFor();
    else if(mode==='reject'){await p.getByText(/設定を確認できません/).waitFor();assert.equal(await p.evaluate(()=>stats.unsubscribe),1);}
   }
   if(!['accept','reject'].includes(mode))assert.deepEqual(calls,[]);
   assert.deepEqual(errors,[]);console.log(mode,calls,await p.evaluate(()=>stats));await c.close();
  }
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
