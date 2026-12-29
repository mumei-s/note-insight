import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';

// Offline replay of production device, note actions, cloud observer and receipt
// projection. Queue, network, note and clocks are fixtures. JSON counts exclude
// HTTP overhead, compression, endpoints, WebSockets, CORS and all live data.
const root=fileURLToPath(new URL('../',import.meta.url));
const base='60dcaecd92c368ea6719e495f4258d64dd45b113';
function source(path,old) {
  if(!old) return readFileSync(root+path,'utf8');
  if(existsSync(root+'before/'+path)) return readFileSync(root+'before/'+path,'utf8');
  try {return execFileSync('git',['show',base+':'+path],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']});}
  catch {return null;} // Shallow CI checkout, still run current assertions.
}
const compile=text=>ts.transpileModule(text,{compilerOptions:{
  target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS
}}).outputText;
function version(old){
  const device=source('public/insight-owner-device-v1.js',old);
  const remote=source('src/owner-note-remote.ts',old);
  const runtime=source('public/insight-owner-actions-runtime-v2.js',old);
  const server=source('supabase/functions/insight-owner-actions/index.ts',old);
  const protocol=source('supabase/functions/insight-owner-actions/protocol.ts',old);
  if(!device||!remote||!runtime||!server||!protocol)return null;
  const tree=ts.createSourceFile('index.ts',server,ts.ScriptTarget.Latest);
  const projection=tree.statements
    .filter(node=>ts.isFunctionDeclaration(node)&&['view','deviceDeliveryTiming'].includes(node.name?.text))
    .map(node=>node.getText(tree)).join('\n');
  const leases=old?[90000,90000]:[...source('supabase/migrations/20261229094015_owner_link_recovery.sql',false)
    .matchAll(/lease_until\s*=\s*clock_timestamp\(\)\s*\+\s*interval '(\d+) seconds'/gi)].map(m=>Number(m[1])*1000);
  assert.equal(leases.length,2,'model the claim and renewal periods of the matching SQL revision');
  return {runtime,device,leases,protocol:compile(protocol),projection:compile(projection),remote:compile(remote)};
}
const previous=version(true),current=version(false);
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const id=n=>'n'+String(n).padStart(12,'0');
const magazine='m111111111111';
const wake={topic:'fixture',apiKey:'local'};
const metrics=values=>{
  const a=values.slice().sort((x,y)=>x-y), i=a.length>>1;
  return {median:(a[i]+a[(a.length-1)>>1])/2,max:a.at(-1)};
};

async function replay({runtime,device,leases,remote,protocol,projection},scenario) {
  const start=Date.UTC(2026,11,29,8,45);
  let now=start,seq=0,serial=0,lease=100,settled;
  const jobs=new Map(),tasks=new Map(),signals=[],calls=[],posted=[],applied=new Set(),members=new Map();
  const schedule=(run,ms,period=0)=>{
    tasks.set(++seq,{run,at:now+Math.round(ms),period});return seq;
  };
  const wait=ms=>new Promise(resolve=>schedule(resolve,ms));
  const cancel=i=>tasks.delete(i);
  class Clock extends Date {
    constructor(...args){super(...(args.length?args:[now]));}
    static now(){return now;}
  }
  const clock={Date:Clock,setTimeout:schedule,clearTimeout:cancel,
    setInterval:(f,ms)=>schedule(f,ms,ms),clearInterval:cancel};
  const record=(side,req,res)=>calls.push({side,op:req.op,
    bytes:Buffer.byteLength(JSON.stringify(req))+Buffer.byteLength(JSON.stringify(res))});
  const ready=j=>j.status==='queued'||(j.status==='running'&&j.until<=now);
  const wire={};
  vm.runInNewContext(protocol,{exports:wire,Date:Clock,URL});
  const project=vm.runInNewContext(projection+'\n;({view,deviceDeliveryTiming})',{Date:Clock,reads:wire.reads});
  const iso=at=>at?new Date(at).toISOString():null;
  function view(j) {
    return project.view({id:j.id,status:j.status,request:j.request,result:j.result??null,
      lease_until:iso(j.until),created_at:iso(j.created),first_claimed_at:iso(j.first),
      last_claimed_at:iso(j.last),finished_at:iso(j.finished),expires_at:iso(start+3600000)});
  }
  // Same latency, queue wake, receipt hint and note cost in both runs.
  // No synthetic timer at lease expiry. Recovery needs a real engine wake,
  // an actual observer retry hint, the next queued job, or the safety timer.
  function notifyDevice(){schedule(()=>engine.hint(),100);}
  async function cloud(_url,init) {
    const q=JSON.parse(init.body);
    await wait(100);
    let response;
    if(q.op==='enqueue'){
      const j={id:q.id,request:q.request,status:'queued',created:now,claims:0};
      assert.ok(!jobs.has(j.id));
      jobs.set(j.id,j);
      notifyDevice();
      response={ok:true,...view(j),wake};
    } else {
      assert.ok(q.op==='job'||q.op==='jobs');
      const rows=(q.ids||[q.id]).map(k=>view(jobs.get(k)));
      if(q.wakeQueued&&rows.some(r=>r.status==='queued'))notifyDevice();
      response={ok:true,...(q.ids?{jobs:rows}:rows[0]),
        ...(rows.some(r=>r.status!=='done')?{wake}:{})};
    }
    record('cloud',q,response);
    await wait(100);
    return {ok:true,status:200,json:async()=>response};
  }
  const window=Object.assign(new EventTarget(),{crypto:{randomUUID:()=>uuid(++serial)},navigator:{}});
  const document=Object.assign(new EventTarget(),{hidden:false,documentElement:{getAttribute:()=>null}});
  const storage=()=>({getItem(k){return this[k]??null;},setItem(k,v){this[k]=v;},removeItem(k){delete this[k];}});
  const deps={
    './owner-note-membership':{memberships:(_,k)=>members.get(k)||{},recordMemberships:(_,k,v)=>members.set(k,v)},
    './owner-note-lamps':{ownerSessionActive:()=>true,saveLamps(){}},
    './insight-saved-view':{savedInsightViewKey:k=>k},
    './insight-view-lifecycle':{fetchInsightResource:cloud},
    './owner-note-wake':{listenForOwnerReceipts:fn=>{settled=fn;return {update(){},stop(){settled=null;}};}}
  };
  const client={};
  vm.runInNewContext(remote,{exports:client,require:k=>deps[k],window,document,
    localStorage:storage(),sessionStorage:storage(),AbortController,Event,CustomEvent,DOMException,...clock});
  window.addEventListener(client.ownerSyncEvent,({detail})=>{
    signals.push(detail.jobId);jobs.get(detail.jobId).received=now;
  });
  const stop=client.observeOwnerQueue('local');
  const realm=vm.createContext({window:new EventTarget(),
    document:Object.assign(new EventTarget(),{visibilityState:'visible'}),
    InsightOwnerWake:{listen:()=>({connected:()=>true,update(){},stop(){}})},...clock});
  vm.runInContext(device,realm);
  // Five interrupted jobs distributed across both operations. Neither the
  // article submission times nor the cost of a successful call changes.
  const drop=new Set([2,7,14,21,30].map(uuid));
  async function rpc(_,q){
    await wait(100);
    let response={ok:true},lost=false;
    if(q.op==='claim'){
      const pending=[...jobs.values()].filter(j=>j.status!=='done');
      const j=pending.filter(ready).sort((a,b)=>a.claims-b.claims||a.created-b.created)[0];
      response={ok:true,job:null,wake};
      if(j){
        j.first??=now;j.last=now;j.claims++;
        j.status='running';j.lease=uuid(++lease);j.until=now+leases[0];
        response.job={id:j.id,lease:j.lease,request:j.request,...(j.claims>1?{reclaimed:true}:{}),
          ...(pending.length===1?{queueEmpty:true}:{})};
        lost=scenario==='lost-claim'&&j.claims===1&&drop.has(j.id);
      }
    }else{
      const j=jobs.get(q.id);
      if(j.lease!==q.lease||j.until<=now){
        record('worker',q,{ok:false,error:'LEASE_LOST'});
        throw Object.assign(Error('lease lost'),{status:409});
      }
      if(q.op==='renew') j.until=now+leases[1];
      else {
        assert.equal(q.op,'finish');
        assert.ok(q.result&&!q.error);
        // The note mutation was applied, but none of this lease's completion
        // requests reached the queue. A later receiver must only reconcile.
        if(scenario==='lost-finish'&&j.claims===1&&drop.has(j.id)){
          calls.push({side:'worker',op:q.op,bytes:Buffer.byteLength(JSON.stringify(q))});
          throw Error('offline before acknowledgement');
        }
        j.status='done';j.finished=now;j.result=wire.observation(j.request,q.result).result;
        j.result.deliveryTiming=project.deviceDeliveryTiming(q.observedAt,q.noteResultAt);
        schedule(()=>settled?.(),100);
      }
    }
    record('worker',q,response);
    if(lost){await wait(11900);throw Error('claim reply lost');}
    await wait(100);
    return response;
  }
  const unknown=[];
  async function noteFetch(url,init){
    const {pathname,searchParams}=new URL(url);
    let data,ms=300;
    if(pathname==='/api/v2/current_user')data={urlname:'ss_yr'};
    else if(pathname==='/api/v3/notes/lookup'){
      const key=searchParams.get('keys');
      data=[{key,is_liked:applied.has('like/'+key)}];ms=700;
    } else if(pathname==='/api/v3/magazines/add_to_magazines'){
      data={magazines:[{key:magazine,title:'Magazine',is_owner:true}],
        added_magazine_keys:applied.has('magazine/'+searchParams.get('note_key'))?[magazine]:[],
        available_magazine_keys:[magazine]};ms=4500;
    } else if(init.method==='POST'&&pathname.endsWith('/likes')){
      const key=pathname.split('/')[4];
      data={key,is_liked:true,user:{urlname:'fixture'}};ms=600;
      posted.push('like/'+key);applied.add('like/'+key);
    } else if(init.method==='POST'&&pathname==='/api/v3/magazines/'+magazine+'/notes'){
      const key=JSON.parse(init.body).note_key;
      data={note_key:key,magazine_key:magazine,is_added:true};ms=600;
      posted.push('magazine/'+key);applied.add('magazine/'+key);
    } else {
      unknown.push(pathname);throw Error('unexpected note path');
    }
    calls.push({side:'note',op:init.method,bytes:Buffer.byteLength(init.body||'')+Buffer.byteLength(JSON.stringify({data}))});
    await wait(ms);
    return {status:200,text:async()=>JSON.stringify({data})};
  }
  let bridge;
  vm.runInNewContext(runtime+"\n;InsightOwnerActions.install('notification');",{
    window:{},document:{},sessionStorage:storage(),URL,
    location:new URL('https://note.com/'),AbortController,fetch:noteFetch,...clock,
    InsightOwnerDevice:{install(api){bridge=api;return {};}}
  });
  const engine=realm.InsightOwnerDevice.start({reactive:true,prefetch:false,batchMagazines:true,
    token:async()=>'fixture',ready:bridge.checkNoteAccount,rpc,act:bridge.act});
  const requests=[];
  for(let i=1;i<=15;i++){
    schedule(()=>{
      const article=id(i),signal=new AbortController().signal;
      requests.push(client.callOwnerRelay('like',{article},'local',signal));
      requests.push(client.callOwnerRelay('magazine-batch',{article,changes:[{magazine,added:true}]},'local',signal));
    },1000+(i-1)*30000);
  }
  const until=start+660000;
  for(let i=0;i<10000;i++){
    const [k,next]=[...tasks].sort((a,b)=>a[1].at-b[1].at||a[0]-b[0])[0]||[];
    if(!next||next.at>until)break;
    now=next.at;tasks.delete(k);
    if(next.period)tasks.set(k,{...next,at:now+next.period});
    next.run();
    await new Promise(resolve=>setImmediate(resolve));
  }
  await Promise.all(requests);
  const rows=[...jobs.values()];
  assert.deepEqual(unknown,[]);
  assert.equal(rows.length,30);
  assert.deepEqual(new Set(rows.filter(j=>j.claims===2).map(j=>j.id)),scenario==='normal'?new Set():drop);
  assert.ok(rows.every(j=>j.status==='done'&&j.received>=j.finished&&j.claims<=2));
  assert.ok(rows.every(j=>j.request.action==='like' ? j.result.verified===true :
    j.result.changes?.some(change=>change.magazine===magazine&&change.added&&change.verified)));
  assert.equal(client.ownerReviews('local').length,0);
  assert.equal(client.ownerDeliveryTimings('local').filter(r=>r.deviceReceivedAt&&r.deviceResultAt).length,30);
  assert.equal(posted.length,30);
  assert.deepEqual(new Set(posted),new Set(rows.map(j=>(j.request.action==='like'?'like/':'magazine/')+j.request.article)));
  assert.equal(signals.length,30);
  assert.equal(new Set(signals).size,30);
  assert.equal(client.pendingOwnerRequests('local').length,0);
  stop();engine.stop();
  const timings=list=>({
    receive:metrics(list.map(j=>j.first-j.created)),
    afterClaim:metrics(list.map(j=>j.finished-j.first)),
    total:metrics(list.map(j=>j.finished-j.created)),
    cloudApplied:metrics(list.map(j=>j.received-j.created))
  });
  return {all:timings(rows),like:timings(rows.filter(j=>j.request.action==='like')),
    magazine:timings(rows.filter(j=>j.request.action==='magazine-batch')),
    calls:calls.length,cloud:calls.filter(c=>c.side==='cloud').length,
    worker:calls.filter(c=>c.side==='worker').length,note:calls.filter(c=>c.side==='note').length,
    jsonBytes:calls.reduce((sum,c)=>sum+c.bytes,0)};
}

for(const scenario of ['normal','lost-claim','lost-finish'])test('owner link replay: '+scenario,async t=>{
  const after=await replay(current,scenario);
  t.diagnostic('after (ms) '+JSON.stringify(after));
  if(!previous){t.diagnostic('Baseline missing. Fetch '+base+' to include the historical comparison.');return;}
  const before=await replay(previous,scenario);
  t.diagnostic('before (ms) '+JSON.stringify(before));
  assert.ok(after.calls<=before.calls);
  assert.ok(after.jsonBytes<=before.jsonBytes);
  if(scenario==='normal')for(const kind of ['like','magazine']){
    assert.ok(after[kind].total.max<=before[kind].total.max);
    assert.ok(after[kind].total.median<=before[kind].total.median);
  }
  else assert.ok(after.all.total.max<before.all.total.max);
});
