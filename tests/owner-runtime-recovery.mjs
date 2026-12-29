import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source=readFileSync(new URL('../public/insight-owner-actions-runtime-v2.js',import.meta.url),'utf8');
const article='n123456789abc', other='n000000000001', magazine='m000000000001';
const picker='/api/v3/magazines/add_to_magazines', legacy='/api/v1/my/magazines';
const batch=key=>({action:'magazine-batch',article:key,changes:[{magazine,added:true}]});
const pause=()=>new Promise(resolve=>setImmediate(resolve));

// Standalone receiver, deterministic timers, in-memory note/account/transport only.
function fixture(opts={}) {
  const rows=Array.from({length:166},(_,i)=>({key:'m'+String(i+1).padStart(12,'0'),name:'fixture-'+i,
    owner:{urlname:opts.foreign?'another':'ss_yr'},can_edit:!opts.denied}));
  const calls=[], timers=new Map(), inside=new Set(), sessionStorage={};
  const window=new EventTarget(); window.top=window.self=window;
  let now=100000, sequence=0, api, late, bytes=0, aborts=0, writes=0, liked=!!opts.liked, user='ss_yr', login='mock';
  const setTimeout=(fn,ms)=>{timers.set(++sequence,{fn,due:now+ms});return sequence;};
  const clearTimeout=id=>timers.delete(id);
  class Clock extends Date {
    constructor(...args){super(...(args.length ? args : [now]));}
    static now(){return now;}
  }
  function serve(url,method,body) {
    const u=new URL(url), p=u.pathname;
    assert.equal(u.origin,'https://note.com');
    calls.push([method,p]);
    let data, status=200;
    if(method!=='GET'){
      writes++;
      if(p.endsWith('/likes')) liked=method==='POST';
      else if (p.includes('/magazines/')) inside.add(JSON.parse(body).note_key);
      else if(p.endsWith('/following')) liked=method==='POST';
      else throw Error('unexpected write');
      data={};
    } else if (p.endsWith('/current_user')) {
      if (opts.offline) throw new TypeError('offline');
      data={user:{urlname:user}};
    } else if (p.endsWith('/lookup')) {
      if (opts.failReadback && writes) throw Error('readback unavailable');
      data=[{key:article,is_liked:liked}];
    } else if (p.startsWith('/api/v2/creators/')) data={id:2,urlname:'reader',is_following:liked};
    else if (p.startsWith('/api/v3/notes/')) {
      const key=p.split('/').pop();
      data={key,user:{urlname:'reader'},is_liked:liked,...(!opts.unknown && {
        belonging_magazine_keys:inside.has(key) && !opts.stale ? [magazine] : []
      })};
    } else if (p===picker) {
      status=404;data={};
    } else if (p===legacy) {
      const key=u.searchParams.get('note_key');
      data={magazines:key ? rows.map(r=>({...r,is_added:r.key===magazine && inside.has(key),
        ...(opts.scopedOnly ? {owner:{urlname:'ss_yr'}} : {}),
        ...(opts.deniedOn===key ? {can_edit:false} : {})})) : rows};
    } else throw Error('unexpected read '+p);
    const responseText=JSON.stringify({data});
    bytes+=Buffer.byteLength(body||'')+Buffer.byteLength(responseText);
    return {status,finalUrl:url,responseText};
  }
  const GM={xmlHttpRequest(req) {
    let response;
    try {response=serve(req.url,req.method,req.data);} catch {req.onerror();return;}
    if(opts.drop && req.method!=='GET'){
      late=()=>req.onload(response);
      const pending=new Promise(()=>{});
      pending.abort=()=>{aborts++;req.onabort();};
      return pending;
    }
    req.onload(response);
    return Promise.resolve(response);
  }};
  const fetch=async(url,init)=>{
    const r=serve(url,init.method,init.body);
    if(opts.drop && init.method!=='GET')return {status:r.status,text:()=>new Promise(()=>{})};
    return new Response(r.responseText,{status:r.status});
  };
  vm.runInNewContext(source+'\nInsightOwnerActions.install("notification")',{
    location:new URL(opts.native?'https://note.com/notifications':'https://mumei-s.github.io/note-insight/'),
    window,document:Object.assign(new EventTarget(),{cookie:''}),URL,URLSearchParams,AbortController,fetch,GM,
    sessionStorage,localStorage:{getItem:k=>k==='mumei-insight-access-token'?login:null},
    Date:Clock,setTimeout,clearTimeout,InsightOwnerDevice:{install(v){api=v;return {};}}
  });
  return {
    act:(q,reclaimed=false)=>api.act(q,async()=>{},async()=>{},undefined,reclaimed),
    user:value=>{user=value;}, login:value=>{login=value;}, rotate:()=>api.resetPermissions(),
    calls,inside,late:()=>late?.(),events:()=>JSON.parse(sessionStorage['insight-owner-note-events-v1']||'[]'),
    stats:()=>({calls:calls.length,bytes,writes,aborts}),
    async tick(ms) {
      await pause();
      const until=now+ms;
      for(let n=0;n<100;n++) {
        const entry=[...timers].filter(([,v])=>v.due<=until).sort((a,b)=>a[1].due-b[1].due)[0];
        if(!entry){now=until;return;}
        timers.delete(entry[0]);now=entry[1].due;entry[1].fn();await pause();
      }
      throw Error('timer loop');
    }
  };
}

for(const action of ['like','unlike','follow','unfollow']) test('lost '+action+' callback clears the lock and verifies without replay',async()=>{
  const q=action.endsWith('follow')?{action,creator:'reader',confirmed:true}:{action,article};
  const h=fixture({drop:true,liked:action.startsWith('un')});
  const first=h.act(q), joined=h.act(q);
  await h.tick(11999);
  assert.equal(h.stats().writes,1);
  await h.tick(1);
  const [result,second]=await Promise.all([first,joined]);
  assert.equal(result.already,false);assert.notEqual(result.verified,false);
  assert.equal(second.already,false);
  if(q.article)assert.equal(result.timings.mutationMs,12000);
  assert.ok(h.events().some(row=>row[3]==='timeout'));
  assert.equal(JSON.stringify(h.events()).includes(article),false);
  assert.equal(h.stats().aborts,1);
  const before=h.stats();h.late();await h.tick(60000);
  assert.deepEqual(h.stats(),before);
  assert.equal((await h.act(q,true)).already,true);
  assert.equal(h.stats().writes,1);
});

test('a suspended native fetch body that ignores abort still settles by readback',async()=>{
  const h=fixture({native:true,drop:true});
  const pending=h.act({action:'like',article});await h.tick(12001);
  const result=await pending;
  assert.equal(result.already,false);assert.equal(result.timings.mutationMs,12000);
  assert.equal(h.stats().writes,1);
});

test('failed readback leaves the like pending without a second writer',async()=>{
  const h=fixture({drop:true,failReadback:true});
  const pending=h.act({action:'like',article});await h.tick(12001);
  assert.equal((await pending).verified,false);assert.equal(h.stats().writes,1);
});

test('interrupted preflight can release the same claim without reporting a failed write',async()=>{
  const h=fixture({native:true,offline:true});
  await assert.rejects(h.act({action:'like',article}),{code:'OWNER_DEVICE_PAUSED',retryable:true});
  assert.equal(h.stats().writes,0);
});

test('verified legacy owner catalog avoids an unrelated 166-row reload for 60 seconds',async t=>{
  const h=fixture();
  await h.act({action:'magazines',article});
  const before=h.stats();
  const result=await h.act(batch(other));
  assert.equal(result.changes[0].verified,true);
  assert.equal(h.calls.slice(before.calls).some(([,p])=>[picker,legacy].includes(p)),false);
  const fast=h.stats();
  await h.tick(60001);
  const after=h.calls.length;
  assert.equal((await h.act(batch('n000000000002'))).changes[0].verified,true);
  assert.ok(h.calls.slice(after).some(([,p])=>p===legacy));
  t.diagnostic(JSON.stringify({fresh:{calls:fast.calls-before.calls,bytes:fast.bytes-before.bytes},
    expired:{calls:h.stats().calls-fast.calls,bytes:h.stats().bytes-fast.bytes}}));
});

for(const mode of ['foreign','scopedOnly','denied','reset','login','different user','unknown','denial on target','reclaim'])
  test('never borrow stale or incomplete permission and membership: '+mode,async()=>{
    const h=fixture({foreign:['foreign','scopedOnly'].includes(mode),scopedOnly:mode==='scopedOnly',
      denied:mode==='denied',unknown:mode==='unknown',deniedOn:mode==='denial on target'?other:'',stale:mode==='reclaim'});
    await h.act({action:'magazines',article});
    if (mode==='reset') h.rotate();
    if (mode==='login') h.login('new-session');
    if (mode==='different user') {
      h.user('different');await assert.rejects(h.act(batch(other)));h.user('ss_yr');
    }
    if (mode==='denial on target') await h.act({action:'magazines',article:other});
    if (mode==='reclaim') h.inside.add(other);
    const before=h.calls.length;
    const result=await h.act(batch(other),mode==='reclaim');
    assert.ok(h.calls.slice(before).some(([,p])=>p===picker));
    if (['reclaim','denied','denial on target'].includes(mode)) {
      assert.equal(h.stats().writes,0);
      assert.equal(result.changes[0].verified,mode==='reclaim');
    }
  });

test('a stale article omission cannot replay an earlier add, even for a fresh operation ID',async()=>{
  const h=fixture({stale:true});
  h.inside.add(other);
  await h.act({action:'magazines',article:other});
  const before=h.calls.length;
  assert.equal((await h.act(batch(other))).changes[0].verified,true);
  assert.equal(h.stats().writes,0);
  assert.ok(h.calls.slice(before).some(([,p])=>p===picker));
  await h.act(batch(article));
  assert.equal((await h.act(batch(article))).changes[0].verified,true);
  assert.equal(h.stats().writes,1);
});
