import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';

const script=readFileSync(new URL('../public/insight-owner-device-v1.js',import.meta.url),'utf8');
const id=i=>'n'+i.toString(16).padStart(12,'0');
const page=(start,count)=>Array.from({length:count},(_,i)=>({key:id(start+i)}));
const initialized=()=>({now:Date.UTC(2026,11,20),token:'private-worker',checkpoint:null});

function fixture(t,state=initialized(),options={}) {
  const tasks=new Map(), jobs=[], reads=[], published=[];
  let seq=0;
  class Clock extends Date {
    constructor(...args) { super(...(args.length?args:[state.now])); }
    static now(){return state.now;}
  }
  const context=vm.createContext({
    window:new EventTarget(),document:Object.assign(new EventTarget(),{visibilityState:'visible'}),Date:Clock,
    setTimeout(fn){tasks.set(++seq,fn);return seq;},clearTimeout(key){tasks.delete(key);},
    setInterval(){return ++seq;},clearInterval(){}
  });
  vm.runInContext(script,context);
  const engine=context.InsightOwnerDevice.start({
    async ready(){}, async token(){return state.token;}, catalog:false, statusPublishesMagazines:true,
    async checkpointScope(token){return token==='private-worker'?'scope-a':'scope-b';},
    loadCheckpoint:()=>structuredClone(state.checkpoint),
    saveCheckpoint:value=>{state.checkpoint=structuredClone(value);},
    async rpc(token,body) {
      if (body.op==='claim') return {job:jobs.shift() || null};
      if (body.op==='publish') {
        if (body.request.action==='status' && options.failOnce) {options.failOnce=false;throw Error('offline');}
        published.push(structuredClone(body));
      }
      return {ok:true};
    },
    async act(request,current,authorize) {
      reads.push(structuredClone(request));
      await current();
      if (request.action==='articles') {
        if (request.creator==='ss_yr' && options.archive) return options.archive(request.page);
        return {articles:options.own || [],hasMore:false};
      }
      if (request.action==='like') {await authorize();return {verified:true,already:false};}
      if (request.action!=='status') return {magazines:[]};
      const states=[];
      for (const key of request.articles || []) {
        if (key===options.partial) {states.push({key,liked:true});continue;}
        states.push({key,liked:false,added:true});
        if (!request.fields) await engine.observe({action:'magazines',article:key},{magazines:[],added:true});
      }
      return {states,...(request.creator?{following:false}:{})};
    }
  });
  t.after(()=>engine.stop());
  const step=async(n=1)=>{
    while (n-- > 0) {
      const [key,fn]=tasks.entries().next().value;
      tasks.delete(key);fn();
      await new Promise(resolve=>setImmediate(resolve));
    }
  };
  return {state,engine,reads,published,step,
    claim(request){jobs.push({id:'job-'+seq,lease:'lease-'+seq,request});},
    observe(articles,creator='author'){return engine.observe({action:'articles',creator,page:1},{articles,hasMore:false});},
    statusKeys:()=>reads.filter(r=>r.action==='status').flatMap(r=>r.articles || []),
    pickers:()=>published.filter(p=>p.request.action==='magazines').map(p=>p.request.article)
  };
}

test('shifted gallery pages prime each full picker once and hydrate the new key',async t=>{
  const h=fixture(t);
  await h.step();
  await h.observe(page(1,12));
  await h.step(3);
  await h.observe(page(0,12));
  await h.step(3);
  assert.deepEqual(h.pickers(),[...page(1,12).map(r=>r.key),id(0)]);
  assert.deepEqual(h.statusKeys(),h.pickers());
  assert.equal(h.reads.filter(r=>r.creator==='author').length,1);
  await h.observe(page(0,12),'second');
  await h.step(2);
  assert.ok(h.reads.some(r=>r.action==='status' && r.creator==='second' && !r.articles));
  assert.equal(h.pickers().length,13);
});

test('only acknowledged complete rows survive reopening, scoped to the same worker and under five minutes',async t=>{
  const state=initialized();
  const first=fixture(t,state,{partial:id(2)});
  await first.step();await first.observe(page(1,3));await first.step(2);
  first.engine.stop();
  assert.doesNotMatch(JSON.stringify(state.checkpoint),/private-worker|liked|added|following/);
  state.now+=10_000;
  const second=fixture(t,state);
  await second.step();await second.observe(page(1,3));await second.step(2);
  assert.deepEqual(second.statusKeys(),[id(2)]);
  state.now+=290_000;
  await second.observe(page(1,3));await second.step(4);
  assert.deepEqual(second.statusKeys(),[id(2),id(1),id(3)]);
  second.engine.stop();
  state.token='different';
  const third=fixture(t,state);
  await third.step();await third.observe(page(1,3));await third.step(3);
  assert.deepEqual(third.statusKeys(),[id(1),id(2),id(3)]);
});

test('a write or explicit recheck bypasses prefetch reuse and invalidates only its target',async t=>{
  const h=fixture(t);
  await h.step();await h.observe(page(1,3));await h.step(2);
  h.claim({action:'like',article:id(1)});
  await h.step(2);
  assert.ok(h.reads.some(r=>r.action==='like'));
  h.claim({action:'status',articles:[id(3)],fields:['liked']});
  await h.step(2);
  assert.deepEqual(h.statusKeys(),[id(1),id(2),id(3),id(3)]);
  await h.observe(page(1,3));await h.step(2);
  assert.deepEqual(h.pickers(),[id(1),id(2),id(3),id(1),id(3)]);
});

test('failed publishes retain full retry work and owner refresh still runs on schedule',async t=>{
  const h=fixture(t,initialized(),{failOnce:true,own:page(1,2)});
  await h.step();h.state.now+=2000;await h.step();
  assert.deepEqual(h.state.checkpoint.rows,[]);
  h.state.now+=30_001;await h.step();
  assert.deepEqual(h.statusKeys(),[id(1),id(2),id(1),id(2)]);
  h.state.now+=267_999;await h.step(3);
  assert.equal(h.reads.filter(r=>r.action==='articles').length,2);
  assert.equal(h.pickers().length,4, 'a successful retry is still fresh at the next feed check');
  h.state.now+=32_001;
  await h.observe(page(1,2),'ss_yr');await h.step(2);
  assert.equal(h.pickers().length,6,'check again when the successful retry expires');
});

test('restore the unchanged owner archive after viewing 16 other creators and still follow changes',async t=>{
  const state=initialized();
  let shift=0;
  const archive=n=>({articles:page((n-1)*12+1+shift,12),hasMore:n<10});
  const a=fixture(t,state,{archive});
  await a.step(34);
  assert.equal(a.pickers().length,120);
  for(let i=0;i<16;i++) await a.observe([],'guest'+i);
  await a.step(18);
  a.engine.stop();
  state.now+=310_000;
  const b=fixture(t,state,{archive});
  await b.step(34);
  const lists=()=>b.reads.filter(r=>r.action==='articles').map(r=>r.page);
  assert.deepEqual(lists(),[1]);
  assert.equal(b.pickers().length,12);
  shift=1;
  state.now+=310_000;
  await b.step(34);
  assert.deepEqual(lists(),[1,1,2,3,4,5,6,7,8,9,10]);
  assert.ok(b.pickers().includes(id(121)));
});

test('deep archives retain both the first-page boundary and the recent tail without dropping queued work', async t=>{
  const state=initialized();
  const chain=Array.from({length:360},(_,i)=>[i+1,id(i+1)]);
  state.checkpoint={at:state.now-310_000, savedAt:state.now-1000, scope:'scope-a', chains:[['ss_yr',chain]],requests:[{action:'articles',creator:'ss_yr',page:361}]};
  const h=fixture(t,state,{archive:n=>({articles:page(n,1),hasMore:n<361})});
  await h.step(10);
  assert.deepEqual(h.reads.filter(r=>r.action==='articles').map(r=>r.page),[361,1]);
  const saved=new Map(state.checkpoint.chains.find(([name])=>name==='ss_yr')[1]);
  assert.ok(saved.size<=352);
  assert.equal(saved.get(2),id(2));
  assert.equal(saved.get(361),id(361));
});

test('paired manager restores only its own recent proof and ignores evidence older than a native write',async t=>{
  const slot='insight-owner-device-v1', token='owner-device-private';
  const values=new Map([[slot,{workerToken:token}]]);
  const open=async()=>{
    const timers=new Map(), pickers=[];
    let seq=0;
    const context=vm.createContext({
      window:new EventTarget(),document:Object.assign(new EventTarget(),{visibilityState:'visible'}),
      crypto:webcrypto,TextEncoder,Date,
      GM:{
        getValue:async(k,d)=>structuredClone(values.get(k)??d),
        setValue:async(k,v)=>{values.set(k,structuredClone(v));},
        xmlHttpRequest({data,onload}) {
          const request=JSON.parse(data);
          if (request.op==='publish' && request.request.action==='magazines') pickers.push(request.request.article);
          onload({status:200,responseText:JSON.stringify({ok:true,job:null})});
        },
      },
      setTimeout(fn){timers.set(++seq,fn);return seq;},clearTimeout(key){timers.delete(key);},
      setInterval(){return ++seq;},clearInterval(){}
    });
    vm.runInContext(script,context);
    const engine=context.InsightOwnerDevice.install({
      appPage:false,async checkNoteAccount(){},
      async act(r) {
        if (r.action==='status') {
          const states=[];
          for (const key of r.articles) {
            await engine.observe({action:'magazines',article:key},{magazines:[]});
            states.push({key,liked:true,added:false});
          }
          return {states,following:false};
        }
        return r.action==='articles'?{articles:[],hasMore:false}:{magazines:[]};
      }
    });
    t.after(()=>engine.stop());
    async function step(){
      const [key,fn]=timers.entries().next().value;
      timers.delete(key);fn();
      // Let immediate GM replies cancel their deadlines before picking the next timer.
      await new Promise(resolve=>setImmediate(resolve));
      for(let n=0;n<100&&!timers.size;n++) await new Promise(resolve=>setTimeout(resolve,1));
      assert.ok(timers.size);
      await new Promise(resolve=>setImmediate(resolve));
    }
    await step();await step();
    await engine.observe({action:'articles',creator:'other',page:1},{articles:page(1,12),hasMore:false});
    await step();await step();
    engine.stop();
    return pickers.length;
  };
  assert.equal(await open(),12);
  assert.equal(JSON.stringify(values.get(slot+':progress')).includes(token),false);
  assert.equal(await open(),0);
  values.set(slot+':last-write',Date.now());
  assert.equal(await open(),12);
  values.set(slot,{workerToken:'another worker'});
  assert.equal(await open(),12);
});
