import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../public/insight-owner-device-v1.js',import.meta.url),'utf8');
const slot='insight-owner-device-v1', id='00000000-0000-4000-8000-000000000001';
const request={action:'like',article:'n123456789abc'};
const flush=()=>new Promise(resolve=>setImmediate(resolve));

// Isolated manager and owner endpoint. The VM has neither network access
// nor note credentials. Simulate the initial grant and renewed write lease.
function run(t,{stall,drop,offline,brokenSignal,locks,delayRenew=0}={}) {
  let now=Date.UTC(2026,11,29), seq=0, lease='', until=0, done=false, posts=0, attempts=0, late;
  const start=now, tasks=new Map(), ops=[], hints=[], values=new Map([[slot,{workerToken:'fake'}]]);
  const window=new EventTarget(), document=Object.assign(new EventTarget(),{visibilityState:'hidden'});
  class Clock extends Date {
    constructor(...args){super(...args.length?args:[now]);}
    static now(){return now;}
  }
  function schedule(fn,ms,period=0){tasks.set(++seq,{fn,at:now+ms,period});return seq;}
  const cancel=k=>tasks.delete(k);
  async function advance(ms){
    const end=now+ms;
    for(let i=0;i<100;i++){
      await flush();
      const next=[...tasks].filter(([,e])=>e.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];
      if (!next) {now=Math.max(now,end);return;}
      const [key,event]=next;
      tasks.delete(key); now=event.at;
      if(event.period)tasks.set(key,{...event,at:now+event.period});
      event.fn();
    }
    throw Error('unexpected retry loop');
  }
  const GM={
    async getValue(key,fallback){
      if(key===slot && ((stall==='afterClaim' && attempts) || (stall==='beforeFinish' && posts))){
        stall=''; return new Promise(resolve=>{late=()=>resolve(values.get(slot));});
      }
      return values.get(key)??fallback;
    },
    async setValue(key,v){values.set(key,v);if(key===slot+':signal')hints.push(v);},
    xmlHttpRequest(q){
      const body=JSON.parse(q.data), res={ok:true};
      ops.push({...body,at:now-start});
      if(offline===body.op){offline='';q.onerror();return;}
      if(body.op==='claim'){
        if(!done && (!lease || now>=until)){
          lease='lease'+(++attempts); until=now+35000;
          res.job={id,request,lease,reclaimed:attempts>1,queueEmpty:true};
        }
        if(brokenSignal)res.wake={};
      }else if(body.id!==id || body.lease!==lease || now>=until){
        q.onload({status:409,responseText:'{}'});return;
      }else if(body.op==='renew')until=now+45000;
      else if(body.op==='release')lease='';
      else if(body.op==='finish')done=true;
      const deliver=()=>q.onload({status:200,responseText:JSON.stringify(res)});
      if(drop===body.op){drop='';late=deliver;return;}
      // Timer dispatch pauses during suspension. Deliver the old reply first.
      if(body.op==='renew' && delayRenew){now+=delayRenew;delayRenew=0;}
      deliver();
    }
  };
  const context=vm.createContext({GM,Date:Clock,window,document,navigator:{locks},
    InsightOwnerWake:{listen(){throw Error('no socket');}},
    setTimeout:schedule,clearTimeout:cancel,setInterval:(fn,ms)=>schedule(fn,ms,ms),clearInterval:cancel});
  vm.runInContext(source,context);
  const engine=context.InsightOwnerDevice.install({
    appPage:false,async checkNoteAccount(){},
    async act(_,current,authorize){
      await current();await authorize();await current();
      posts++; return {already:false,verified:true};
    }
  });
  t.after(()=>engine.stop());
  return {advance,engine,document,window,ops,hints,late:()=>late(),
    online:()=>window.dispatchEvent(new Event('online')),posts:()=>posts,done:()=>done};
}

test('post-claim manager timeout releases one lease and retries the same ID on online',async t=>{
  const h=run(t,{stall:'afterClaim'});
  await h.advance(12200);
  assert.deepEqual(h.ops.map(x=>x.op),['claim','release']);
  assert.equal(h.posts(),0);
  h.online(); await h.advance(5); h.late(); await h.advance(1000);
  assert.equal(h.posts(),1);assert.equal(h.done(),true);
  assert.deepEqual(h.ops.filter(x=>x.op==='finish').map(x=>[x.id,x.lease]),[[id,'lease2']]);
});

test('token response lost after a successful action preserves its exact receipt',async t=>{
  const h=run(t,{stall:'beforeFinish'});
  await h.advance(12200);
  assert.equal(h.posts(),1);assert.equal(h.done(),false);
  h.online(); await h.advance(5); h.late(); await h.advance(1000);
  assert.equal(h.posts(),1);assert.equal(h.done(),true);
  assert.equal(h.ops.some(x=>x.op==='release'),false);
  const finishes=h.ops.filter(x=>x.op==='finish');
  assert.equal(finishes.length,1);assert.equal(finishes[0].result.verified,true);
  assert.equal(finishes[0].noteResultAt,finishes[0].observedAt);
});

test('receipt transport interruption is retried before the next claim',async t=>{
  const h=run(t,{offline:'finish'});
  await h.advance(100);
  assert.equal(h.done(),false);assert.equal(h.posts(),1);
  h.online();await h.advance(100);
  assert.deepEqual(h.ops.map(x=>x.op),['claim','renew','finish','finish','claim']);
  const bodies=h.ops.filter(x=>x.op==='finish').map(({at,...body})=>body);
  assert.deepEqual(bodies[0],bodies[1]);
  assert.equal(h.posts(),1);assert.equal(h.done(),true);
  assert.equal(h.hints.filter(v=>v.type==='done').length,1);
});

test('a failed release survives an offline interval without retrying a stale mutation',async t=>{
  const h=run(t,{stall:'afterClaim',offline:'release'});
  await h.advance(12200);assert.equal(h.posts(),0);
  h.online();await h.advance(1000);
  assert.deepEqual(h.ops.map(x=>x.op),['claim','release','release','claim','renew','finish']);
  assert.equal(h.posts(),1);assert.equal(h.done(),true);
});

test('a late claim callback gives its lease back once and never acts under it',async t=>{
  const h=run(t,{drop:'claim'});
  await h.advance(14000);assert.equal(h.posts(),0);
  h.late();h.late();await h.advance(100);
  assert.deepEqual(h.ops.filter(x=>x.lease).map(x=>[x.op,x.lease]),
    [['release','lease1'],['renew','lease2'],['finish','lease2']]);
  assert.equal(h.posts(),1);
});

test('an unrecoverable claim reply uses one expiry-aligned safety check',async t=>{
  const h=run(t,{drop:'claim'});
  await h.advance(35000);
  assert.equal(h.ops.length,1);assert.equal(h.posts(),0);
  await h.advance(13000);
  assert.equal(h.posts(),1);assert.equal(h.done(),true);
  assert.deepEqual(h.ops.map(x=>x.op),['claim','claim','renew','finish']);
});

test('broken wake transport cannot discard a grant and a pre-dispatch burst needs only one claim',async t=>{
  const h=run(t,{brokenSignal:true});
  h.engine.hint();h.engine.hint();h.engine.hint();await h.advance(1000);
  assert.equal(h.posts(),1);assert.equal(h.done(),true);
  assert.deepEqual(h.ops.map(x=>x.op),['claim','renew','finish']);
});

test('a stale lock callback cannot take ownership after pagehide and pageshow',async t=>{
  let old,requests=0;
  const h=run(t,{locks:{async request(name,opts,callback){
    if(++requests===1){old=callback;return;}
    return callback({name});
  }}});
  await h.advance(100);
  h.window.dispatchEvent(Object.assign(new Event('pagehide'),{persisted:true}));
  h.engine.hint();h.online();await h.advance(500);
  assert.equal(h.ops.length,0);
  h.window.dispatchEvent(new Event('pageshow'));await h.advance(100);
  void old({name:'stale'});await h.advance(100);
  assert.equal(h.posts(),1);assert.equal(h.done(),true);
  assert.equal(h.ops.filter(x=>x.op==='claim').length,1);
});

test('a renewal callback delayed beyond its safety window cannot authorize a POST',async t=>{
  const h=run(t,{delayRenew:21000});
  await h.advance(23000);
  assert.deepEqual(h.ops.filter(x=>x.lease).map(x=>[x.op,x.lease]),
    [['renew','lease1'],['release','lease1'],['renew','lease2'],['finish','lease2']]);
  assert.equal(h.posts(),1);assert.equal(h.done(),true);
});
