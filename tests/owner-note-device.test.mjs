import './owner-device-recovery.mjs';
import './owner-runtime-recovery.mjs';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const script=readFileSync(new URL('../public/insight-owner-device-v1.js',import.meta.url),'utf8');
const article='n1234abcde567', magazines=['m000000000001','m000000000002','m000000000003'];
function fixture(t,options={}) {
  const timers=new Map(), posts=[], actions=[], queue=[...(options.jobs || [])]; let seq=0;
  const window=new EventTarget(),document=new EventTarget();document.visibilityState=options.visibility || 'visible';
  const realm=vm.createContext({window,document,Promise,Map,Set,Date:options.clock || Date,InsightOwnerWake:options.wake,navigator:options.navigator,
    setTimeout(fn,ms){timers.set(++seq,{fn,ms});return seq;},clearTimeout(id){timers.delete(id);},
    setInterval(){return ++seq;},clearInterval(){}});
  vm.runInContext(script,realm);
  const api={async token(){return 'scoped-private-device';},async ready(){},
    async rpc(key,b) {
      assert.equal(key,'scoped-private-device'); posts.push(structuredClone(b));
      if (b.op==='claim') {
        const index=b.writesOnly?queue.findIndex(j=>j&&['like','unlike','add','remove','follow','unfollow','magazine-batch'].includes(j.request.action)):0;
        return {ok:true,job:(index<0?null:queue.splice(index,1)[0]) || null,wake:options.config};
      }
      if (options.failRenew && b.op==='renew') throw Object.assign(Error('lease lost'),{status:409});
      return {ok:true};
    },
    async act(r,current,authorize) {
      actions.push(structuredClone(r));
      await current();
      if (['like','add','remove','follow'].includes(r.action)) { await authorize(); return options.write?.(r) || {already:false}; }
      return options.read?.(r) || (r.action==='articles'?{articles:[],hasMore:false}:r.action==='status'?{states:[]}:{magazines:[]});
    },...options.api};
  const engine=realm.InsightOwnerDevice.start(api);
  t.after(()=>engine.stop());
  async function step() {
    const first=timers.entries().next().value; assert.ok(first,'a timer to run');
    timers.delete(first[0]);first[1].fn();
    for(let i=0;i<4;i++)await new Promise(resolve=>setImmediate(resolve));
  }
  return {step,posts,actions,engine,window,document,queue,flush:()=>new Promise(resolve=>setImmediate(resolve)),nextDelay:()=>timers.values().next().value?.ms};
}
function job(request){return {id:'job',lease:'lease',request};}
test('device commits each absolute magazine selection only with a live lease and returns partial verification',async t=>{
  const changes=magazines.map((magazine,i)=>({magazine,added:i!==1}));
  const h=fixture(t,{jobs:[job({action:'magazine-batch',article,changes})],
    write(r){if(r.magazine===magazines[2]) throw Error('マガジンが削除されました。');}});
  await h.step();
  assert.deepEqual(h.actions.filter(r=>['add','remove'].includes(r.action)).map(r=>[r.action,r.magazine]),[['add',magazines[0]],['remove',magazines[1]],['add',magazines[2]]]);
  assert.equal(h.posts.filter(r=>r.op==='renew').length,3);
  assert.deepEqual(h.posts.find(r=>r.op==='finish').result.changes,changes.map((row,i)=>({...row,verified:i!==2,...(i===2?{error:'マガジンが削除されました。'}:{})})));
});
test('worker rejects unconfirmed follow before calling note and never finishes an operation after losing its lease',async t=>{
  const h=fixture(t,{jobs:[job({action:'follow',creator:'sub'}),job({action:'like',article})],failRenew:true});
  await h.step();await h.step();
  assert.equal(h.actions.some(r=>r.action==='follow'),false);
  assert.equal(h.posts.filter(r=>r.op==='finish').length,1);
  assert.match(h.posts.find(r=>r.op==='finish').error,/確認/);
});

test('a confirmed reaction needs no second status job, an ambiguous one rereads only liked',async t=>{
  for (const verified of [true,false]) {
    const h=fixture(t,{jobs:[job({action:'like',article})],write:()=>({already:false,verified})});
    for(let i=0;i<6;i++)await h.step();
    const calls=h.actions.filter(q=>q.action==='status'&&q.articles?.includes(article));
    assert.deepEqual(calls,verified?[]:[{action:'status',articles:[article],fields:['liked']}]);
    const saved=h.posts.filter(p=>p.op==='publish'&&p.request?.articles?.includes(article));
    if (!verified) assert.deepEqual(saved[0].request.fields,['liked']);
  }
});

test('an interactive claim yields an in-flight warm read and resumes it after the click',async t=>{
  let releaseRead,releaseWrite,attempts=0;
  const paused=new Promise(resolve=>{releaseRead=resolve;}),writing=new Promise(resolve=>{releaseWrite=resolve;});
  const h=fixture(t,{jobs:[null,job({action:'like',article})],api:{catalog:false,async act(q,current,authorize){
    if(q.action==='articles'){if(++attempts===1)await paused;await current();return {articles:[],hasMore:false};}
    if(q.action==='like'){await writing;await authorize();return {already:false};}
    return {states:[]};
  }}});
  await h.step();assert.equal(attempts,1);h.engine.wake();await h.flush();
  assert.equal(h.posts.filter(p=>p.op==='claim').at(-1).writesOnly,true);
  releaseRead();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.posts.filter(p=>p.op==='publish').length,0,'the stale warm read stops before uploading');
  releaseWrite();await new Promise(resolve=>setImmediate(resolve));await h.step();
  assert.equal(attempts,2);
  assert.equal(h.posts.filter(p=>p.op==='publish'&&p.request.action==='articles').length,1);
});

test('an advisory wake claims promptly and a slow batch does not hold up an independent like',async t=>{
  let resume,wake,stops=0;
  const config={topic:'fixture',apiKey:'fixture'}, received=[], completed=[];
  const held=new Promise(resolve=>{resume=resolve;});
  const h=fixture(t,{config,visibility:'hidden',wake:{listen(kind,callback){assert.equal(kind,'queued');wake=callback;
      return {update(v){received.push(v.topic);},stop(){stops++;}};}},
    jobs:[null,{id:'batch',lease:'one',request:{action:'magazine-batch',article,changes:[{magazine:magazines[0],added:true}]}},
      {id:'like',lease:'two',request:{action:'like',article}}],
    api:{batchMagazines:true,prefetch:false,completed:id=>completed.push(id),async act(q,current,authorize){
      if(q.action==='magazine-batch')await held;
      await current();await authorize();return q.action==='like'?{already:false}:{changes:q.changes.map(c=>({...c,verified:true}))};
    }}});
  await h.step();assert.ok(h.nextDelay()>1000);wake();
  // No clock advance: hidden tabs can clamp timer callbacks for a minute.
  await h.flush();
  assert.deepEqual(completed,['like']);
  assert.equal(h.posts.filter(p=>p.op==='claim').at(-1).writesOnly,true);
  resume();await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(completed,['like','batch']);
  assert.ok(received.length>0);h.engine.stop();assert.equal(stops,1);
});

test('a passive read leaves the second claim exclusively for a click',async t=>{
  let resume;
  const held=new Promise(resolve=>{resume=resolve;}), seen=[];
  const h=fixture(t,{jobs:[{id:'read',lease:'one',request:{action:'articles',creator:'ss_yr',page:1}},
    {id:'further-read',lease:'two',request:{action:'status',articles:[article]}},{id:'click',lease:'three',request:{action:'like',article}}],
    api:{prefetch:false,async act(q,current,authorize){seen.push(q.action);
      if(q.action==='articles') {await held;return {articles:[],hasMore:false};}
      if(q.action==='like'){await current();await authorize();return {already:false};}
      return {states:[]};
    }}});
  await h.step();h.engine.wake();await h.flush();await h.step();
  assert.deepEqual(seen,['articles','like']);
  assert.ok(h.posts.filter(p=>p.op==='claim').length>=3);
  assert.ok(h.posts.filter(p=>p.op==='claim').slice(1).every(c=>c.writesOnly));
  resume();await new Promise(resolve=>setImmediate(resolve));await h.step();
  assert.deepEqual(seen,['articles','like','status']);
});
test('prefetch preserves sparse pages, stops repeated empties, and silently hydrates all fields',async t=>{
  const h=fixture(t,{read(r){return r.action==='articles'?{articles:r.page===2?[{key:article,title:'本人の記事'}]:[],hasMore:true}:r.action==='status'?{states:[]}:{magazines:[]};}});
  for(let i=0;i<18;i++)await h.step();
  assert.deepEqual(h.actions.filter(r=>r.action==='articles').map(r=>r.page),[1,2,3,4,5]);
  assert.ok(h.actions.some(r=>r.action==='catalog'));
  assert.ok(h.actions.some(r=>r.action==='status'&&r.articles?.includes(article)));
  assert.ok(h.posts.some(r=>r.op==='publish'&&r.request.action==='magazines'&&r.request.article===article));
});
test('device does not claim, fetch or write when the owner session is missing',async t=>{
  const h=fixture(t,{api:{async token(){return '';}}});
  await h.step();assert.deepEqual(h.posts,[]);assert.deepEqual(h.actions,[]);
});

test('picker recovery backs off, uploads captured rows with their read time, and refetches only a missing picker',async t=>{
  let now=Date.now();
  class Clock extends Date { static now(){return now;} }
  const capturedAt=new Date(now-5000).toISOString(), other='n000000000002';
  const saved={magazines:[{key:magazines[0],title:'履歴',added:true}]};
  const checkpoints=[];
  const h=fixture(t,{clock:Clock,api:{catalog:false,saveCheckpoint(value){checkpoints.push(structuredClone(value));}}});
  await h.step();
  h.engine.deferMagazines([{article,result:saved,observedAt:capturedAt},{article:other}]);
  h.engine.deferMagazines([{article:other}]);
  assert.deepEqual(checkpoints.at(-1).requests.filter(r=>r.action==='magazines').map(r=>r.article),[article,other]);
  await h.step();
  assert.equal(h.posts.filter(p=>p.request?.action==='magazines').length,0);
  now+=30001;
  for(let i=0;i<4;i++)await h.step();
  assert.deepEqual(h.actions.filter(q=>q.action==='magazines').map(q=>q.article),[other]);
  const uploads=h.posts.filter(p=>p.op==='publish'&&p.request.action==='magazines');
  assert.deepEqual(uploads.map(p=>p.request.article),[article,other]);
  assert.deepEqual(uploads[0].result,saved);
  assert.equal(uploads[0].observedAt,capturedAt);
});

test('installing the extension in a cloud controller never probes note without private local pairing',async t=>{
  const {webcrypto}=await import('node:crypto');
  const key='mumei_insight_notification_sync_token_v2:ss_yr', heart='insight-owner-device-v1:note-active';
  const fingerprint=Buffer.from(await webcrypto.subtle.digest('SHA-256',new TextEncoder().encode('owner-session'))).toString('hex');
  const values=new Map([['insight-owner-device-v1',{session:fingerprint,workerToken:'scoped-device'}]]);
  const timers=new Map(),posts=[],listeners=new Map(); let seq=0, noteProbes=0, nextJob=null, mutations=0, noteAlive=false;
  const window=new EventTarget(), document=new EventTarget();
  document.documentElement={setAttribute(){}};document.visibilityState='visible';
  let focused=false;document.hasFocus=()=>focused;
  const realm=vm.createContext({window,document,Map,Set,Promise,Date,crypto:{subtle:{async digest(){return Buffer.from(fingerprint,'hex');}}},TextEncoder,AbortController,
    GM:{async getValue(k,other){return values.get(k)??other;},async setValue(k,v){values.set(k,v);
      if(noteAlive&&k==='insight-owner-device-v1:receiver-probe')
        listeners.get('insight-owner-device-v1:receiver-ack')?.('ack',null,{nonce:v.nonce},true);
    },addValueChangeListener(k,fn){listeners.set(k,fn);return listeners.size;}},
    async fetch(url,init){
      assert.ok(String(url).endsWith('/functions/v1/insight-owner-actions'));
      const body=JSON.parse(init.body);posts.push(body);
      const job=body.op==='claim'?nextJob:null;if(job)nextJob=null;
      return Response.json({ok:true,job});
    },
    setTimeout(fn,ms){timers.set(++seq,{fn,ms});return seq;},clearTimeout(id){timers.delete(id);},
    setInterval(){return ++seq;},clearInterval(){}});
  vm.runInContext(script,realm);
  const engine=realm.InsightOwnerDevice.install({appPage:true,localToken:()=> 'owner-session',checkInsightAccount(){},
    async checkNoteAccount(){noteProbes++;},
    async act(r,current,authorize){
      if(r.action==='like'){
        // Switch back to a live note tab during preflight. This must not
        // turn an already fenced claim into a permanent failed receipt.
        focused=false;values.set(heart,{at:Date.now(),visible:true,tab:'other-note'});
        await current();await authorize();mutations++;
        return {already:false,verified:true};
      }
      return r.action==='articles'?{articles:[],hasMore:false}:{magazines:[]};
    }});
  t.after(()=>engine.stop());
  async function step(){
    const [id,task]=timers.entries().next().value;timers.delete(id);task.fn();
    for(let i=0;i<6;i++)await new Promise(resolve=>setImmediate(resolve));
  }
  for(let i=0;i<3;i++)await step();
  assert.equal(noteProbes,0);
  assert.equal(posts.length,0);
  values.set(key,'private-owner-pair');
  await step();
  assert.equal(noteProbes,1);
  assert.equal(posts.filter(b=>b.op==='claim').length,1);
  noteAlive=true;values.set(heart,Date.now());await step();
  assert.equal(posts.filter(b=>b.op==='claim').length,1,'unfocused INSIGHT yields to an active first-party device even when ready is cached');
  // A responding first-party note tab retains priority, even with INSIGHT focused.
  noteAlive=true;focused=true;window.dispatchEvent(new Event('focus'));
  for(let i=0;i<6;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(posts.filter(b=>b.op==='claim').length,1,'healthy note retains priority');
  // A fresh marker with no local liveness response must not block focused INSIGHT.
  noteAlive=false;values.set(heart,{at:Date.now(),visible:true,tab:'closed-note'});
  // Android may freeze/close note without sending an inactive marker.

  nextJob={id:'foreground-like',lease:'fenced',request:{action:'like',article},queueEmpty:true};
  focused=true;window.dispatchEvent(new Event('focus'));
  for(let i=0;i<6;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(posts.filter(b=>b.op==='claim').length,1,'no server claim during local probe');
  const timeout=[...timers.entries()].find(([,task])=>task.ms===400);
  assert.ok(timeout);timers.delete(timeout[0]);timeout[1].fn();
  for(let i=0;i<6;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(posts.filter(b=>b.op==='claim').length,2,'focused INSIGHT claims after stale note fails local probe');
  assert.equal(mutations,1,'the paired INSIGHT completes the authorized write with no note page');
  assert.equal(posts.filter(b=>b.op==='finish'&&b.id==='foreground-like'&&b.result?.verified===true).length,1);
  assert.equal(posts.filter(b=>b.op==='release'&&b.id==='foreground-like').length,0);
  focused=false;
  const claimsBeforeHidden=posts.filter(b=>b.op==='claim').length;
  const prior=values.get(heart), hidden={at:Date.now(),visible:false,tab:'hidden'};
  values.set(heart,hidden);listeners.get(heart)(heart,prior,hidden,true);
  for(let i=0;i<6;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(posts.filter(b=>b.op==='claim').length,claimsBeforeHidden+1,'a hidden note tab immediately permits a paired INSIGHT tab to claim');
  const next={...hidden,at:Date.now()+1};values.set(heart,next);
  listeners.get(heart)(heart,hidden,next,true);
  for(let i=0;i<6;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(posts.filter(b=>b.op==='claim').length,claimsBeforeHidden+1,'periodic hidden heartbeats do not trigger extra claims');
});

test('the batch receiver uses owner keys from the leased job envelope only',async t=>{
  const changes=[{magazine:magazines[0],added:true}], received=[];
  const untrusted={action:'magazine-batch',article,changes,ownedMagazines:[magazines[2]]};
  const h=fixture(t,{jobs:[{...job(untrusted),ownedMagazines:[magazines[0]]},job(untrusted)],
    api:{batchMagazines:true,prefetch:false,async act(q,current,authorize,ownedMagazines){
      await current(); await authorize(); received.push(ownedMagazines && [...ownedMagazines]);
      return {changes:q.changes.map(c=>({...c,verified:true}))};
    }}});
  await h.step();
  assert.deepEqual(received,[[magazines[0]],undefined]);
});

test('confirmed and partial batches finish once without fetching a picker or liked status',async t=>{
  for(const verified of [true,false]) {
    const changes=[{magazine:magazines[0],added:true},{magazine:magazines[1],added:false}];
    const expected=changes.map((r,i)=>({...r,verified:i===0||verified})), calls=[];
    const h=fixture(t,{jobs:[job({action:'magazine-batch',article,changes})],api:{batchMagazines:true,catalog:false,async act(q,current,authorize){
      calls.push(q.action);
      await current();if(q.action==='magazine-batch'){await authorize();return {changes:expected};}
      return q.action==='magazines'?{magazines:[]}:q.action==='articles'?{articles:[],hasMore:false}:{states:[]};
    }}});
    for(let i=0;i<6;i++)await h.step();
    assert.deepEqual(h.posts.filter(q=>q.op==='finish').map(q=>q.result.changes),[expected]);
    assert.deepEqual(calls.filter(action=>action!=='articles'),['magazine-batch']);
  }
});

test('idle polling backs off only for a confirmed subscription and wakes on push or loss',async t=>{
  let send, lost, connected=false;
  const wake={listen(kind,call,disconnect){
    send=call;lost=disconnect;
    return {update(){},stop(){},connected:()=>connected};
  }};
  const h=fixture(t,{config:{},wake,api:{prefetch:false}});
  for(let i=0;i<6;i++)await h.step();
  assert.ok(h.nextDelay()<=9500);
  connected=true;await h.step();assert.equal(h.nextDelay(),45000);
  const before=h.posts.length;
  send();await h.flush();assert.equal(h.posts.length,before+1);
  assert.ok(h.nextDelay()<=9500);
  for(let i=0;i<4;i++)await h.step();
  assert.equal(h.nextDelay(),45000);
  connected=false;lost();await h.flush();assert.ok(h.nextDelay()<=9500);
});

test('the two tabs send one scoped hint only after a matching saved native receipt',async t=>{
  const id='10000000-0000-4000-8000-000000000002',at=new Date().toISOString();
  const slot='insight-owner-device-v1', hints=[], bus=[], requests=[];
  let receive, matched=false, active=true;
  function setup(appPage) {
    const document=new EventTarget(),window=new EventTarget();
    document.documentElement={setAttribute(){}};
    document.addEventListener('insight-owner-native-like-saved',e=>hints.push(JSON.parse(e.detail)));
    const GM={
      getValue:k=>k===slot?{workerToken:'paired'}:null,
      setValue(k,v){if(k===slot+':signal'){bus.push(v);receive(k,null,v,true);}},
      addValueChangeListener(k,fn){if(appPage&&k===slot+':signal')receive=fn;return 1;},
      xmlHttpRequest(r){
        requests.push(JSON.parse(r.data).op);
        r.onload({status:200,responseText:JSON.stringify({ok:true,id:matched?id:'wrong'})});
      }
    };
    const realm=vm.createContext({window,document,GM,CustomEvent,Date,Promise,setTimeout:()=>1,clearTimeout});
    vm.runInContext(script,realm);
    const engine=realm.InsightOwnerDevice.install({appPage,localToken:()=>active?'session':''});
    t.after(()=>engine.stop());
    return engine;
  }
  setup(true);
  const device=setup(false), record={id,article,liked:true,event:{at,creator:'private-author',title:'private-title'}};
  await assert.rejects(device.recordLike(record,'paired'));
  assert.equal(hints.length,0);
  matched=true;
  await device.recordLike(record,'paired');
  assert.deepEqual(hints,[{article,observedAt:Date.parse(at)}]);
  assert.doesNotMatch(JSON.stringify(bus),/private|paired|session|liked"/);
  active=false;receive(slot+':signal',null,bus[0],true);
  assert.equal(hints.length,1);
  assert.deepEqual(requests,['record-like','record-like']);
});

test('foreground tab drains queued writes even if a frozen same-origin tab still owns the reader lock',async t=>{
  let lockRequests=0;
  const locks={async request(name,options,callback){lockRequests++;assert.equal(options.ifAvailable,true);await callback(null);}};
  const h=fixture(t,{navigator:{locks},visibility:'hidden',api:{prefetch:false}});
  await h.step();
  assert.equal(h.posts.length,0,'a hidden nonleader must not compete with the active worker');
  assert.equal(h.nextDelay(),12500);
  const queued=[{id:'like',lease:'l1',request:{action:'like',article}},
    {id:'magazine',lease:'l2',request:{action:'add',article,magazine:magazines[0]}}];
  h.queue.push(...queued);
  h.document.visibilityState='visible';
  h.document.dispatchEvent(new Event('visibilitychange'));
  await h.flush();
  assert.equal(h.posts.filter(p=>p.op==='claim').length>=1,true,'foreground wake must claim without waiting for another tab');
  for(let i=0;i<4;i++) {
    if(h.posts.filter(p=>p.op==='finish').length===2)break;
    await h.step();
  }
  assert.deepEqual(h.posts.filter(p=>p.op==='finish').map(p=>p.id).sort(),['like','magazine']);
  assert.deepEqual(h.actions.map(p=>p.action).sort(),['add','like']);
  assert.equal(h.posts.find(p=>p.op==='claim').writesOnly,undefined,'the idle slot accepts server-prioritized writes or reads');
  assert.equal(h.posts.some(p=>p.op==='enqueue'||p.op==='publish'),false);
  const count=h.posts.length;
  await h.step();await h.step();
  assert.equal(h.posts.length,count,'no extra idle network polling without a foreground or realtime hint');
  assert.ok(lockRequests>0);
});

test('foreground recovery reads only the queued liked flags while another tab holds the lock',async t=>{
  const locks={async request(_name,_options,callback){await callback(null);}};
  const other='n000000000002';
  const jobs=[article,other].map((key,i)=>({id:'read'+i,lease:'l'+i,request:{action:'status',articles:[key],fields:['liked']}}));
  let resume,checkpoints=0;
  const held=new Promise(resolve=>{resume=resolve;});
  const h=fixture(t,{navigator:{locks},visibility:'hidden',jobs,
    api:{loadCheckpoint(){checkpoints++;},saveCheckpoint(){checkpoints++;}},
    async read(q){
      const key=q.articles[0];
      if(key===article)await held;
      return {states:[{key,liked:key===other}]};
    }});
  await h.step();
  assert.deepEqual(h.posts,[]);
  h.document.visibilityState='visible';
  h.document.dispatchEvent(new Event('visibilitychange'));
  await h.flush();
  assert.deepEqual(h.actions,[jobs[0].request],'receive the pending check without another timer or click');
  h.engine.wake();await h.flush();
  const claims=h.posts.filter(p=>p.op==='claim');
  assert.ok(claims.length>=2 && claims.slice(1).every(p=>p.writesOnly),'one free slot remains reserved for writes');
  assert.equal(h.queue.length,1);
  resume();await h.flush();
  assert.deepEqual(h.actions,jobs.map(j=>j.request));
  assert.deepEqual(h.posts.filter(p=>p.op==='finish').map(p=>[p.id,p.lease,p.result.states]),[
    ['read0','l0',[{key:article,liked:false}]],['read1','l1',[{key:other,liked:true}]]
  ]);
  assert.ok(h.posts.every(p=>p.op==='claim'||p.op==='finish'));
  const count=h.posts.length;
  await h.step();await h.step();
  assert.equal(h.posts.length,count,'idle lock checks do no network work');
  assert.equal(checkpoints,0,'no background hydration in the foreground fallback');
});

test('a resumed former leader only finishes leased reads without changing the hydration queue',async t=>{
  let available=true,loads=0,saves=0;
  const locks={async request(_name,_options,callback){await callback(available?{}:null);}};
  const now=Date.now();
  const h=fixture(t,{navigator:{locks},api:{
    checkpointScope:()=>'session',loadCheckpoint(){loads++;return {at:now,scope:'session',rows:[[article,now]]};},
    saveCheckpoint(){saves++;}
  },read(q){return q.action==='articles'?{articles:[{key:article}],hasMore:true}:{states:[{key:article,liked:false}]};}});
  await h.step();
  assert.equal(loads,1);
  h.window.dispatchEvent(new Event('pagehide'));await h.flush();
  available=false;
  h.queue.push({id:'status',lease:'a',request:{action:'status',articles:[article],fields:['liked']}},
    {id:'page',lease:'b',request:{action:'articles',creator:'test_creator',page:1}});
  h.window.dispatchEvent(new Event('pageshow'));await h.flush();
  assert.deepEqual(h.posts.filter(p=>p.op==='finish').map(p=>p.id),['status','page']);
  assert.equal(saves,0,'do not overwrite the other tab’s checkpoint');
  available=true;
  await h.step();await h.step();
  assert.deepEqual(h.actions.map(q=>q.action),['status','articles'],'no new related reads when the lock is regained');
  assert.equal(saves,0);
});

test('reactive receiver catches a missed wake under a held lock on a bounded visible safety check',async t=>{
  let now=Date.now();
  class Clock extends Date { constructor(...args){super(...(args.length?args:[now]));} static now(){return now;} }
  const locks={async request(_name,_options,callback){await callback(null);}};
  const h=fixture(t,{clock:Clock,navigator:{locks},api:{reactive:true,prefetch:false}});
  await h.step();
  assert.equal(h.posts.filter(p=>p.op==='claim').length,1);
  assert.equal(h.nextDelay(),60000);
  const n=h.posts.length;
  await h.step();await h.step();assert.equal(h.posts.length,n,'no additional RPC inside the cooldown even without a socket');
  h.queue.push({id:'missed',lease:'once',request:{action:'status',articles:[article],fields:['liked']}});
  now+=60000;
  await h.step();
  assert.equal(h.posts.filter(p=>p.op==='finish'&&p.id==='missed').length,1);
  assert.equal(h.actions.length,1);
});

test('reactive quiet receiver does not start periodic gallery/catalog hydration',async t=>{
  let now=Date.now(),hint;
  class Clock extends Date { constructor(...args){super(...(args.length?args:[now]));} static now(){return now;} }
  const h=fixture(t,{clock:Clock,config:{},wake:{listen(_kind,callback){hint=callback;return {update(){},stop(){},connected:()=>true};}},api:{reactive:true}});
  await h.step();assert.equal(h.nextDelay(),90000);
  for(let i=0;i<8;i++){now+=90000;await h.step();}
  assert.equal(h.actions.length,0,'no periodic note read');
  assert.equal(h.posts.filter(p=>p.op==='publish').length,0);
  assert.equal(h.posts.filter(p=>p.op==='claim').length,9);
  h.queue.push({id:'manual',lease:'l',request:{action:'status',articles:[article],fields:['liked']}});
  hint();await h.flush();
  assert.equal(h.posts.filter(p=>p.op==='finish'&&p.id==='manual').length,1,'manual request still gets a receipt');
});

test('reactive receiver does not poll while frozen and resumes from a fresh event',async t=>{
  let wake;const h=fixture(t,{config:{},wake:{listen(_kind,callback){wake=callback;return {update(){},stop(){},connected:()=>true};}},api:{reactive:true,prefetch:false}});
  await h.step();const before=h.posts.length;
  h.document.visibilityState='hidden';
  h.document.dispatchEvent(new Event('freeze'));
  wake();await h.flush();assert.equal(h.posts.length,before,'frozen means no RPC');
  assert.equal(h.nextDelay(),undefined);
  h.queue.push({id:'resume',lease:'resume-lease',request:{action:'status',articles:[article],fields:['liked']}});
  h.document.visibilityState='visible';
  h.document.dispatchEvent(new Event('resume'));
  await h.flush();assert.equal(h.posts.filter(p=>p.op==='finish'&&p.id==='resume').length,1);
});

test('a delayed renew reply cannot authorize a magazine write after lease expiry',async t=>{
  let now=100,mutations=0;
  const posts=[];
  const h=fixture(t,{clock:class extends Date{static now(){return now;}},api:{
    reactive:true,prefetch:false,
    async rpc(_,body){
      posts.push(body.op);
      if(body.op==='claim'&&posts.length===1)return {job:job({action:'add',article,magazine:magazines[0]})};
      if(body.op==='renew')now+=90001;
      return {ok:true};
    },
    async act(_,current,authorize){await current();await authorize();mutations++;}
  }});
  await h.step();
  assert.equal(mutations,0);assert.deepEqual(posts,['claim','renew','release','claim']);
});

for(const overlap of [true,false])test('batch retires only the picker already revoked by SQL, overlap='+overlap,async t=>{
  let resolvePicker,resolveBatch;
  const picker=new Promise(r=>resolvePicker=r),batch=new Promise(r=>resolveBatch=r);
  const h=fixture(t,{jobs:[{id:'read',lease:'old',request:{action:'magazines',article}}],api:{
    reactive:true,prefetch:false,batchMagazines:true,async act(q,current,authorize){
      if(q.action==='magazines'){await picker;await current();return {magazines:[]};}
      await authorize();
      if(q.action==='magazine-batch')await batch;
      return {verified:true};
    }
  }});
  await h.step();
  h.queue.push({id:'batch',lease:'new',request:{action:'magazine-batch',article:overlap?article:'nbbbbbbbbbbbb',changes:[{magazine:magazines[0],added:true}]}});
  h.engine.hint();await h.flush();
  h.queue.push({id:'like',lease:'independent',request:{action:'like',article}});
  h.engine.hint();await h.flush();
  const finishes=id=>h.posts.filter(p=>p.op==='finish'&&p.id===id).length;
  assert.equal(finishes('like'),Number(overlap));
  resolvePicker();await h.flush();resolveBatch();await h.flush();
  assert.equal(finishes('read'),Number(!overlap));
  assert.equal(finishes('batch'),1);assert.equal(finishes('like'),1);
  assert.equal(h.posts.filter(p=>p.op==='release').length,0);
});
