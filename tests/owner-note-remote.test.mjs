import test from "node:test";
import assert from "node:assert/strict";
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {sceneFixture} from "./react-scene-fixture.mjs";

const token="private-owner-session",article="naaaaaaaaaaaa",magazine="mbbbbbbbbbbbb";
const ok=data=>Response.json({ok:true,...data});
async function fixture(t,handler,dependencies={}) {
  const calls=[];
  const env=await sceneFixture(t,{dependencies,fetch:async(url,init)=>{
    assert.equal(new URL(url).pathname,"/functions/v1/insight-owner-actions");
    assert.equal(init.headers["X-Insight-Token"],token);
    const request=JSON.parse(init.body);calls.push(request);return handler(request);
  }});
  const keys=env.load("src/insight-account-store.ts");
  env.w.localStorage.setItem(keys.INSIGHT_TOKEN_KEY,token);env.w.localStorage.setItem(keys.ACTIVE_ACCOUNT_KEY,"ss_yr");
  return {...env,...env.load("src/owner-note-remote.ts"),calls,keys,signal:new AbortController().signal};
}
test("cached magazine selection is read from INSIGHT with no write or device connection",async t=>{
  const h=await fixture(t,()=>ok({result:{magazines:[{key:magazine,added:true,owned:true}]}}));
  const result=await h.callOwnerRelay("magazines",{article},token,h.signal);
  assert.equal(result.magazines[0].added,true);
  assert.deepEqual(h.calls,[{op:"read",request:{article,action:"magazines"}}]);
  h.w.localStorage.setItem(h.keys.ACTIVE_ACCOUNT_KEY,"other");
  await assert.rejects(h.callOwnerRelay("magazines",{article},token,h.signal),/ログイン/);
  assert.equal(h.calls.length,1);
});
test("a saved like is a complete liked-only read, and a full status request keeps its own receipt",async t=>{
  const h=await fixture(t,r=>r.op==="read" ? ok({result:{states:[{key:article,liked:false}]}}) :
    ok({id:r.id,status:"queued"}));
  const args={articles:[article],fields:["liked"]};
  const saved=await h.callOwnerRelay("status",args,token,h.signal);
  assert.equal(saved.states[0].liked,false);assert.equal(h.calls.length,1);
  const first=await h.requestOwnerRefresh("status",args,token,h.signal);
  const second=await h.requestOwnerRefresh("status",{articles:[article]},token,h.signal);
  assert.notEqual(first.jobId,second.jobId);
  assert.deepEqual(h.calls.filter(r=>r.op==="enqueue").map(r=>r.request.fields),[["liked"],undefined]);
});
test("a lost receipt is retried with the original id, then confirmed after the gallery is closed",async t=>{
  let attempt=0;
  const h=await fixture(t,body=>{
    if (body.op==="enqueue" && !attempt++) throw Error("response lost");
    if (body.op==="enqueue") return ok({id:body.id,status:"queued"});
    return ok({id:body.id,status:"done",result:{changes:[{magazine,added:true,verified:true}],added:true}});
  });
  const args={article,changes:[{magazine,added:true}]};
  await assert.rejects(h.callOwnerRelay("magazine-batch",args,token,h.signal),/response lost/);
  const receipt=await h.callOwnerRelay("magazine-batch",args,token,h.signal);
  assert.equal(receipt.pending,true);assert.equal(receipt.verified,undefined);
  assert.equal(h.calls[0].id,h.calls[1].id);assert.equal(receipt.jobId,h.calls[0].id);
  const confirmed=new Promise(resolve=>h.w.addEventListener(h.ownerSyncEvent,e=>resolve(e.detail),{once:true}));
  const stop=h.observeOwnerQueue(token);t.after(stop);
  const result=await confirmed;
  assert.equal(result.result.changes[0].verified,true);
  assert.equal(result.jobId,receipt.jobId);assert.equal(result.article,article);
  assert.equal(h.pendingOwnerRequests(token).length,0);
  assert.equal(h.calls.filter(r=>r.op==="enqueue").length,2);
});
test("terminal failure is reported without retaining an active entry",async t=>{
  const h=await fixture(t,r=>ok({id:r.id,status:"failed",error:"マガジンが削除されました。"}));
  await assert.rejects(h.callOwnerRelay("magazine-batch",{article,changes:[{magazine,added:true}]},token,h.signal),/削除/);
  assert.equal(h.pendingOwnerRequests(token).length,0);
});
test("a local wake sends only the accepted id and completion verifies just that receipt",async t=>{
  let reads=0;
  const h=await fixture(t,body=>body.op==="enqueue" ? ok({id:body.id,status:"queued"}) :
    (++reads,ok({id:body.id,status:"done",result:{verified:true,already:false}})));
  const sent=[];
  h.w.document.addEventListener("insight-owner-job-ready",e=>sent.push(JSON.parse(e.detail)));
  const stop=h.observeOwnerQueue(token);t.after(stop);
  const batch=await h.callOwnerRelay("magazine-batch",{article,changes:[{magazine,added:true}]},token,h.signal);
  const like=await h.callOwnerRelay("like",{article},token,h.signal);
  assert.deepEqual(sent,[{id:batch.jobId},{id:like.jobId}]);
  const verified=new Promise(resolve=>h.w.addEventListener(h.ownerSyncEvent,e=>resolve(e.detail),{once:true}));
  const hint=id=>h.w.document.dispatchEvent(new h.w.CustomEvent("insight-owner-job-updated",{detail:JSON.stringify({id})}));
  hint("unknown");assert.equal(reads,0);
  hint(like.jobId);
  assert.equal(reads,1,"a local completion starts the server read without a polling tick");
  const result=await verified;
  assert.equal(result.jobId,like.jobId);assert.equal(result.result.verified,true);
  assert.deepEqual(h.calls.filter(row=>row.op==="job").map(row=>row.id),[like.jobId]);
  assert.equal(h.pendingOwnerRequests(token)[0].jobId,batch.jobId);
});

test("a cloud completion hint during an in-flight check retrieves the terminal result without resubmitting",async t=>{
  let hint,subscriptions=0,stops=0,polls=0,release;
  const config={topic:"owner-test",apiKey:"example"};
  const h=await fixture(t,body=>{
    if(body.op==="enqueue")return ok({id:body.id,status:"queued",wake:config});
    if (!polls++) return new Promise(resolve=>{release=()=>resolve(ok({id:body.id,status:"running",wake:config}))});
    return ok({id:body.id,status:"done",result:{changes:[{magazine,added:true,verified:true}]}});
  },{"./owner-note-wake":{listenForOwnerReceipts(cb){subscriptions++;hint=cb;return {
    update(value){assert.equal(value.topic,config.topic)},stop(){stops++}
  }}}});
  const stop=h.observeOwnerQueue(token);t.after(stop);
  const queued=await h.callOwnerRelay("magazine-batch",{article,changes:[{magazine,added:true}]},token,h.signal);
  const verified=new Promise(resolve=>h.w.addEventListener(h.ownerSyncEvent,e=>resolve(e.detail),{once:true}));
  hint();assert.equal(polls,1);hint();assert.equal(polls,1);
  release();const result=await verified;
  assert.equal(result.jobId,queued.jobId);assert.equal(result.result.changes[0].verified,true);
  assert.equal(polls,2);assert.equal(stops,0);
  assert.equal(h.calls.filter(row=>row.op==="enqueue").length,1);
  const next=await h.callOwnerRelay("like",{article},token,h.signal);
  assert.equal(subscriptions,1,"the next article reuses the joined receipt subscription");
  const finished=new Promise(resolve=>h.w.addEventListener(h.ownerSyncEvent,e=>resolve(e.detail),{once:true}));
  hint();assert.equal((await finished).jobId,next.jobId);
  stop();assert.equal(stops,1);
});

test("reopening INSIGHT restores a pending write after session storage is gone",async t=>{
  const h=await fixture(t,body=>ok({id:body.id,status:"queued"}));
  const queued=await h.callOwnerRelay("like",{article},token,h.signal);
  const reopened=await fixture(t,body=>ok({id:body.id,status:"done",result:{verified:true}}));
  for(const key of Object.keys(h.w.localStorage)) reopened.w.localStorage.setItem(key,h.w.localStorage.getItem(key));
  const jobs=reopened.pendingOwnerRequests(token);
  assert.equal(jobs.length,1);assert.equal(jobs[0].jobId,queued.jobId);
  assert.equal(jobs[0].acknowledged,true);
  const verified=new Promise(resolve=>reopened.w.addEventListener(reopened.ownerSyncEvent,e=>resolve(e.detail),{once:true}));
  const stop=reopened.observeOwnerQueue(token);t.after(stop);
  reopened.w.dispatchEvent(new reopened.w.Event("pageshow"));
  await verified;
  assert.equal(reopened.calls.filter(row=>row.op==="enqueue").length,0);
  assert.equal(Object.keys(reopened.w.localStorage).some(key=>key.endsWith(queued.jobId)),false);
});
test("stale positive lamps stay visible while a single refresh is queued on an offline device",async t=>{
  const old=JSON.stringify({ok:true,updatedAt:"2025-01-01T00:00:00Z",result:{following:true,states:[]}});
  const h=await fixture(t,body=>body.op==="read"?new Response(old):ok({id:body.id,status:"queued"}));
  for(let n=0;n<2;n++) {
    const result=await h.callOwnerRelay("status",{creator:"author"},token,h.signal);
    assert.equal(result.following,true); assert.equal(result.pending,undefined);
  }
  assert.equal(h.calls.filter(row=>row.op==="enqueue").length,1);
});


test("a write receipt is confirmed while a previous gallery read still has no response or realtime",async t=>{
  let started,release,timeout;
  const reading=new Promise(resolve=>{started=resolve});
  const h=await fixture(t,request=>{
    if (request.op==="enqueue") return ok({id:request.id,status:"queued"});
    if (request.id===read.jobId) {
      started();
      return new Promise(resolve=>{release=()=>resolve(ok({id:request.id,status:"done",result:{states:[]}}))});
    }
    return ok({id:request.id,status:"done",result:{changes:[{magazine,added:true,verified:true}]}});
  });
  const read=await h.requestOwnerRefresh("status",{articles:[article]},token,h.signal);
  const stop=h.observeOwnerQueue(token);
  t.after(()=>{clearTimeout(timeout);stop();release?.()});
  h.w.dispatchEvent(new h.w.Event("pageshow"));await reading;
  const confirmed=new Promise(resolve=>h.w.addEventListener(h.ownerSyncEvent,e=>resolve(e.detail),{once:true}));
  const write=await h.callOwnerRelay("magazine-batch",{article,changes:[{magazine,added:true}]},token,h.signal);
  const result=await Promise.race([confirmed,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error("write blocked by gallery read")),3000)})]);
  assert.equal(result.jobId,write.jobId);
  assert.equal(result.result.changes[0].verified,true);
  assert.equal(h.pendingOwnerRequests(token)[0].jobId,read.jobId);
});

test("repeated realtime hints batch 30 pending writes and retrieve each terminal result once",async t=>{
  let hint,release,checks=0;
  const queued=[];
  const config={topic:"owner-test",apiKey:"example"};
  const h=await fixture(t,body=>{
    if (body.op==="enqueue") return ok({id:body.id,status:"queued",wake:config});
    assert.equal(body.op,"jobs");
    assert.deepEqual(new Set(body.ids),new Set(queued));
    if (++checks===1) return new Promise(resolve=>{release=()=>resolve(ok({jobs:body.ids.map(id=>({id,status:"running"}))}))});
    return ok({jobs:body.ids.filter(id=>id!==queued[0]).map(id=>id===queued[1] ?
      {id,status:"failed",error:"保存失敗"} : {id,status:"done",result:{verified:true}})});
  },{"./owner-note-wake":{listenForOwnerReceipts(cb){hint=cb;return {update(){},stop(){}}}}});
  for(let i=0;i<30;i++) {
    const receipt=await h.callOwnerRelay("like",{article:"n"+i.toString(16).padStart(12,"0")},token,h.signal);
    queued.push(receipt.jobId);
  }
  const stop=h.observeOwnerQueue(token);t.after(stop);
  const events=new Map();
  const done=new Promise(resolve=>h.w.addEventListener(h.ownerSyncEvent,e=>{
    const detail=e.detail;
    assert.ok(!events.has(detail.jobId));events.set(detail.jobId,detail);if(events.size===29)resolve();
  }));
  hint();hint();hint();assert.equal(checks,1);
  release();await done;
  assert.equal(checks,2);
  assert.equal(h.calls.filter(({op})=>op==="job").length,0);
  assert.equal(events.get(queued[1]).error,"保存失敗");
  assert.equal(h.pendingOwnerRequests(token)[0].jobId,queued[0],"a newly missing receipt remains recoverable");
});

test("an older endpoint falls back to individual receipt checks without replaying the writes",async t=>{
  let active=0,peak=0,probes=0;
  const h=await fixture(t,async body=>{
    if(body.op==="enqueue")return ok({id:body.id,status:"queued"});
    if(body.op==="jobs"){
      probes++;
      return Response.json({ok:false,error:"UNKNOWN_OPERATION"},{status:400});
    }
    assert.equal(body.op,"job");
    active++;peak=Math.max(active,peak);await new Promise(r=>setImmediate(r));active--;
    return ok({id:body.id,status:"done",result:{verified:true}});
  });
  const ids=[];
  for(let i=0;i<5;i++)ids.push((await h.callOwnerRelay("like",{article:"n"+i.toString(16).padStart(12,"0")},token,h.signal)).jobId);
  const stop=h.observeOwnerQueue(token);t.after(stop);
  let terminal=0;
  const done=new Promise(resolve=>h.w.addEventListener(h.ownerSyncEvent,()=>{
    if(++terminal===ids.length)resolve();
  }));
  h.w.dispatchEvent(new h.w.Event("pageshow"));await done;
  assert.equal(probes,1);assert.equal(peak,1);
  assert.deepEqual(h.calls.filter(row=>row.op==="job").map(row=>row.id),ids);
  assert.equal(h.calls.filter(row=>row.op==="enqueue").length,ids.length);
});

test("staggered submissions share a fallback status request when realtime is unavailable",async t=>{
  const h=await fixture(t,body=>{
    if (body.op==="enqueue") return ok({id:body.id,status:"queued"});
    assert.equal(body.op,"jobs");
    return ok({jobs:body.ids.map(id=>({id,status:"done",result:id===second.jobId?{changes:[{magazine,added:true,verified:true}]}:{verified:true}}))});
  });
  const stop=h.observeOwnerQueue(token);t.after(stop);
  const first=await h.callOwnerRelay("like",{article},token,h.signal);
  await new Promise(resolve=>setTimeout(resolve,200));
  const second=await h.callOwnerRelay("magazine-batch",{article,changes:[{magazine,added:true}]},token,h.signal);
  const confirmed=[];
  await new Promise(resolve=>h.w.addEventListener(h.ownerSyncEvent,e=>{
    confirmed.push(e.detail.jobId);if(confirmed.length===2)resolve();
  }));
  assert.deepEqual(confirmed,[first.jobId,second.jobId]);
  assert.deepEqual(h.calls.filter(row=>row.op!=="enqueue"),[{op:"jobs",ids:confirmed}]);
});

test("leaving the gallery keeps one bounded receipt and a wake never resubmits it",async t=>{
 let ack;
 const h=await fixture(t,()=>new Promise(resolve=>{ack=resolve;}));
 const controller=new AbortController(),sent=[];
 h.w.document.addEventListener("insight-owner-job-ready",e=>sent.push(JSON.parse(e.detail)));
 const pending=h.callOwnerRelay("like",{article},token,controller.signal);
 controller.abort();
 ack(ok({id:h.calls[0].id,status:"queued"}));
 const result=await pending;
 assert.equal(result.pending,true);assert.equal(h.remindOwnerDevice(token),true);
 assert.deepEqual(sent,[{id:result.jobId},{id:result.jobId}]);
 assert.equal(h.calls.length,1);
 h.w.localStorage.setItem(h.keys.ACTIVE_ACCOUNT_KEY,"other");
 assert.equal(h.remindOwnerDevice(token),false);assert.equal(sent.length,2);
});
test("running writes are labelled and never woken as queued, repeated pending reads are not requeued",async t=>{
 const h=await fixture(t,r=>r.op==="read"?ok({result:null}):ok({id:r.id,status:r.request.action==="like"?"running":"queued"}));
 await h.callOwnerRelay("like",{article},token,h.signal);
 assert.equal(h.pendingOwnerRequests(token)[0].running,true);assert.equal(h.remindOwnerDevice(token),false);
 const one=await h.callOwnerRelay("status",{articles:[article]},token,h.signal);
 const two=await h.callOwnerRelay("status",{articles:[article]},token,h.signal);
 assert.equal(one.jobId,two.jobId);assert.equal(h.calls.filter(x=>x.op==="enqueue").length,2);
});

test("a different magazine or overall added flag cannot confirm this destination, and checking never resubmits",async t=>{
  const other="mcccccccccccc";
  let evidence={};
  const result={added:true,changes:[{magazine:other,added:true,verified:true},{magazine,added:true,verified:false}]};
  const h=await fixture(t,r=>r.op==="membership"?ok({article,magazine,...evidence}):ok({id:r.id,status:"done",result}));
  await h.callOwnerRelay("magazine-batch",{article,changes:[{magazine:other,added:true},{magazine,added:true}]},
    token,h.signal,{title:"確認対象",magazines:{[magazine]:"選んだ追加先"}});
  const [row]=h.ownerReviews(token);
  assert.equal(h.ownerReviews(token).length,1);
  assert.equal(row.destination,"選んだ追加先");
  assert.equal(row.state,"unknown");
  assert.equal(JSON.stringify(h.calls).includes("選んだ追加先"),false);
  await new Promise(resolve=>setTimeout(resolve,5));
  evidence={magazine:other,added:true,observedAt:Date.now()};
  await h.checkOwnerReview(token,row,h.signal);
  assert.equal(h.ownerReviews(token)[0].state,"unknown");
  evidence={added:false,observedAt:Date.now()};
  await h.checkOwnerReview(token,row,h.signal);
  assert.equal(h.ownerReviews(token)[0].state,"different");
  await new Promise(resolve=>setTimeout(resolve,5));
  evidence={added:true,observedAt:Date.now()};
  await h.checkOwnerReview(token,row,h.signal);
  assert.equal(h.ownerReviews(token).length,0);
  assert.equal(h.calls[0].request.action,"magazine-batch");
  assert.equal(h.calls.length,5);
  for(const call of h.calls.slice(1))assert.deepEqual(call,{op:"membership",article,magazine,since:call.since});
});

test("a failed like stays visible for the owner until the same article is confirmed",async t=>{
  let key="ncccccccccccc";
  const h=await fixture(t,r=>r.request.action==="like"? ok({id:r.id,status:"failed",error:"確認失敗"}) :
    ok({id:r.id,status:"done",result:{states:[{key,liked:true}]}}));
  await assert.rejects(h.callOwnerRelay("like",{article},token,h.signal,{title:"対象の記事"}),/確認失敗/);
  const [row]=h.ownerReviews(token);
  assert.equal(row.title,"対象の記事");
  assert.equal(row.state,"failed");
  assert.equal(h.ownerReviews("different-token").length,0);
  h.w.localStorage.setItem(h.keys.ACTIVE_ACCOUNT_KEY,"other");
  assert.equal(h.ownerReviews(token).length,0);
  h.w.localStorage.setItem(h.keys.ACTIVE_ACCOUNT_KEY,"ss_yr");
  await h.checkOwnerReview(token,row,h.signal);
  assert.equal(h.ownerReviews(token).length,1);
  key=article;
  await h.checkOwnerReview(token,row,h.signal);
  assert.equal(h.ownerReviews(token).length,0);
  assert.deepEqual(h.calls.map(r=>r.request.action),["like","status","status"]);
  assert.deepEqual(h.calls[1].request,{articles:[article],fields:["liked"],action:"status"});
});

test("return checks share a fresh read but cannot join a status queued before the visit",async t=>{
  const h=await fixture(t,r=>ok({id:r.id,status:"queued"}));
  const args={articles:[article],fields:["liked"]};
  const before=await h.requestOwnerRefresh("status",args,token,h.signal);
  const old=h.pendingOwnerRequests(token)[0].createdAt;
  await new Promise(resolve=>setTimeout(resolve,10));
  const next=await h.requestOwnerRefresh("status",args,token,h.signal,old+1);
  const same=await h.requestOwnerRefresh("status",args,token,h.signal,old+1);
  assert.notEqual(before.jobId,next.jobId);
  assert.equal(next.jobId,same.jobId);
  assert.deepEqual(h.calls.map(r=>r.request.action),["status","status"]);
});

test("cross-device open / closed-return: original IDs, confirmed flags and receipt timing without reload",async t=>{
  const workerSource=readFileSync(new URL('../public/insight-owner-device-v1.js',import.meta.url),'utf8');
  for(const closed of [false,true]){
    const rows=new Map(), writes=[], claimTimes=new Map(), noteTimes=new Map(), updates=new Map();
    let queuedHint, settledHint, worker, claimReady;
    const wake={listen(event,callback){assert.equal(event,'queued');queuedHint=callback;return {update(){},stop(){},connected:()=>true};}};
    const config={topic:'fixture',apiKey:'fixture'};
    const h=await fixture(t,body=>{
      if(body.op==='enqueue'){
        assert.ok(!rows.has(body.id),'duplicate enqueue');
        rows.set(body.id,{id:body.id,status:'queued',request:body.request,timing:{acceptedAt:new Date().toISOString()}});
        setImmediate(()=>queuedHint?.());
        return ok({id:body.id,status:'queued',wake:config});
      }
      const reply=id=>{const {request,...receipt}=rows.get(id);return receipt;};
      if(body.op==='job')return ok({...reply(body.id),wake:config});
      assert.equal(body.op,'jobs');return ok({jobs:body.ids.map(reply),wake:config});
    },{'./owner-note-wake':{listenForOwnerReceipts(cb){settledHint=cb;return {update(){},stop(){}};}}});
    const stop=h.observeOwnerQueue(token);t.after(stop);
    function startDevice(){
      const w=new EventTarget(),d=new EventTarget();d.visibilityState='visible';
      const realm=vm.createContext({window:w,document:d,Date,Promise,Map,Set,InsightOwnerWake:wake,
        navigator:closed?{locks:{async request(_name,options,cb){assert.equal(options.ifAvailable,true);await cb(null);}}}:undefined,
        setTimeout,clearTimeout,setInterval,clearInterval});
      vm.runInContext(workerSource,realm);
      worker=realm.InsightOwnerDevice.start({prefetch:false,batchMagazines:true,async token(){return 'fixture-worker';},async ready(){},
        async rpc(_token,b){
          if(b.op==='claim'){
            const row=[...rows.values()].find(r=>r.status==='queued');
            if(!row){claimReady?.();return {job:null,wake:config};}
            row.status='running';claimTimes.set(row.id,Date.now());row.timing.firstClaimedAt=new Date().toISOString();row.timing.lastClaimedAt=row.timing.firstClaimedAt;
            return {job:{id:row.id,lease:'lease-'+row.id,request:row.request},wake:config};
          }
          if(b.op==='renew')return {ok:true};
          assert.equal(b.op,'finish');const row=rows.get(b.id);
          assert.equal(row.status,'running');assert.equal(b.lease,'lease-'+b.id);
          row.status='done';row.result=b.result;row.timing.noteConfirmedAt=b.noteResultAt;row.timing.finishedAt=new Date().toISOString();
          assert.ok(Date.parse(b.noteResultAt)>=noteTimes.get(b.id));
          setImmediate(()=>settledHint?.());
          return {ok:true};
        },
        async act(q,current,authorize){
          await current();await authorize();writes.push(structuredClone(q));
          await new Promise(r=>setTimeout(r,25));
          const row=[...rows.values()].find(r=>r.request.action===q.action);
          noteTimes.set(row.id,Date.now());
          return q.action==='like'?{verified:true,already:false}:{changes:q.changes.map(c=>({...c,verified:true})),added:true};
        }});
      t.after(()=>worker?.stop());w.dispatchEvent(new Event('focus'));
    }
    if(!closed){const started=new Promise(r=>claimReady=r);startDevice();await started;}
    const confirmed=new Promise(resolve=>h.w.addEventListener(h.ownerSyncEvent,e=>{
      updates.set(e.detail.jobId,{at:Date.now(),detail:e.detail});if(updates.size===2)resolve();
    }));
    const like=await h.callOwnerRelay('like',{article},token,h.signal);
    const batch=await h.callOwnerRelay('magazine-batch',{article,changes:[{magazine,added:true}]},token,h.signal);
    assert.equal(like.pending,true);assert.equal(batch.pending,true);
    assert.equal(like.verified,undefined);assert.equal(batch.verified,undefined);
    if(closed){
      await new Promise(r=>setTimeout(r,80));assert.equal(writes.length,0);
      assert.equal(h.pendingOwnerRequests(token).length,2);
      assert.ok(h.pendingOwnerRequests(token).every(r=>r.acknowledged&&!r.running));
      startDevice();
    }
    const resumedAt=Date.now();
    let timer;
    try{await Promise.race([confirmed,new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('receipt not displayed within 2 seconds')),2000))]);}
    finally{clearTimeout(timer);worker.stop();stop();}
    assert.equal(h.pendingOwnerRequests(token).length,0);
    assert.equal(updates.get(like.jobId).detail.result.verified,true);
    assert.equal(updates.get(batch.jobId).detail.result.changes[0].verified,true);
    assert.equal(updates.get(batch.jobId).detail.result.changes[0].magazine,magazine);
    assert.deepEqual(writes.map(q=>q.action).sort(),['like','magazine-batch']);
    assert.equal(h.calls.filter(q=>q.op==='enqueue').length,2);
    assert.equal(h.calls.some(q=>!['enqueue','job','jobs'].includes(q.op)),false);
    const timings=h.ownerDeliveryTimings(token);
    assert.equal(timings.length,2);
    for(const id of [like.jobId,batch.jobId]){
      const timing=timings.find(row=>row.jobId===id),accepted=Date.parse(timing.acceptedAt);
      assert.ok(timing.receiptAppliedAt>=Date.parse(timing.finishedAt));
      t.diagnostic(JSON.stringify({scenario:closed?'closed-return/frozen-lock':'open',action:timing.action,
        acceptedToClaimMs:claimTimes.get(id)-accepted,resumeToClaimMs:closed?Math.max(0,claimTimes.get(id)-resumedAt):null,
        claimToNoteMs:noteTimes.get(id)-claimTimes.get(id),noteToAppliedMs:timing.receiptAppliedAt-noteTimes.get(id)}));
    }
  }
});

test("manual like check reuses one matching receipt and never turns untrusted or expired data into OFF",async t=>{
  const other="n111111111111";
  let saved, state="queued";
  const h=await fixture(t,b=>{
    if(b.op==="enqueue") return ok({id:b.id,status:"queued"});
    if(b.op==="read") return ok({result:saved});
    return ok({jobs:[{id:b.ids[0],status:state,result:state==="done"?{states:[{key:article,liked:true}]}:undefined}]});
  });
  await h.requestOwnerRefresh("status",{articles:[article],fields:["added"]},token,h.signal);
  const receipt=await h.requestOwnerRefresh("status",{articles:[other,article],fields:["liked"]},token,h.signal);
  const off={key:article,liked:false,observedAt:Date.now()};
  for (saved of [
    {states:[{key:article}]},{states:[{...off,key:other}]},{states:[{key:article,liked:false}]},
    {states:[{...off,observedAt:Date.now()-300001}]},{states:[{...off,observedAt:Date.now()+60000}]},
    {states:[off],pending:true},{states:[off],verified:false},{states:[off],fresh:false},
    {states:[{...off,verified:false}]},{states:[{...off,fresh:false}]}
  ]) {
    const result=await h.recheckOwnerLike(article,token,h.signal);
    assert.equal(result.pending,true);assert.equal(result.jobId,receipt.jobId);
    assert.deepEqual(h.calls.slice(-2),[
      {op:"read",request:{action:"status",articles:[article],fields:["liked"]}},
      {op:"jobs",ids:[receipt.jobId],wakeQueued:true}
    ]);
  }
  state="running";assert.equal((await h.recheckOwnerLike(article,token,h.signal)).pending,true);
  assert.equal(h.pendingOwnerRequests(token).find(r=>r.jobId===receipt.jobId).running,true);
  state="done";assert.equal((await h.recheckOwnerLike(article,token,h.signal)).states[0].liked,true);
  assert.equal(h.pendingOwnerRequests(token).length,1);
  assert.equal(h.calls.filter(b=>b.op==="enqueue").length,2);
});

test("a pending lookup cannot read into a different owner session",async t=>{
  let release;
  const h=await fixture(t,b=>b.op==="enqueue"?ok({id:b.id,status:"queued"}):
    new Promise(resolve=>{release=()=>resolve(ok({result:{states:[{key:article,liked:false,observedAt:Date.now()}]}}));}));
  await h.requestOwnerRefresh("status",{articles:[article],fields:["liked"]},token,h.signal);
  const response=h.recheckOwnerLike(article,token,h.signal);
  h.w.localStorage.setItem(h.keys.INSIGHT_TOKEN_KEY,"different-token");release();
  await assert.rejects(response,/ログイン/);
  assert.deepEqual(h.calls.map(r=>r.op),["enqueue","read"]);
});

test("a picker requested first can prove the write only when the device actually read it later",async t=>{
  let release, started;
  const waiting=new Promise(resolve=>{started=resolve;});
  const h=await fixture(t,r=>{
    if(r.op==="membership")return ok({article,magazine});
    if(r.request.action==="magazines")return new Promise(resolve=>{
      release=()=>resolve(ok({id:r.id,status:"done",timing:{firstClaimedAt:new Date(Date.now()-20000).toISOString(),lastClaimedAt:new Date().toISOString()},
        result:{magazines:[{key:magazine,added:true}]}}));
      started();
    });
    return ok({id:r.id,status:"done",result:{observedAt:Date.now(),changes:[{magazine,added:true,verified:false}]}});
  });
  const first=h.requestOwnerRefresh("magazines",{article},token,h.signal);
  await waiting;
  await new Promise(resolve=>setTimeout(resolve,8));
  await h.callOwnerRelay("magazine-batch",{article,changes:[{magazine,added:true}]},token,h.signal);
  const [row]=h.ownerReviews(token);
  assert.equal(row.state,"unknown");
  h.acceptMagazineRead(token,article,{observedAt:row.since-1,magazines:[{key:magazine,added:true}]});
  assert.equal(h.ownerReviews(token).length,1);
  release();await first;
  assert.equal(h.ownerReviews(token).length,0);
  const {memberships}=h.load("src/owner-note-membership.ts");
  assert.equal(memberships(token,article)[magazine].added,true);
  assert.deepEqual(h.calls.map(r=>r.request?.action||r.op),["magazines","magazine-batch","membership"]);
});

test("interrupted legacy membership checks leave outstanding destinations eligible, completed checks run once",async t=>{
  const pending=[];
  const h=await fixture(t,r=>new Promise(resolve=>pending.push(()=>resolve(ok({article:r.article,magazine:r.magazine})))));
  const key=h.load("src/insight-saved-view.ts").savedInsightViewKey("owner-write-review",{account:"ss_yr",token});
  const reviews=Array.from({length:7},(_,i)=>({article,magazine:"maaaaaaaaaaa"+i,title:"確認対象",wanted:true,at:Date.now()-2000,state:"unknown"}));
  h.w.localStorage.setItem(key,JSON.stringify(reviews));
  const waitFor=async fn=>{
    for(let i=0;i<100&&!fn();i++)await new Promise(resolve=>setTimeout(resolve,5));
    assert.ok(fn());
  };
  const stop=h.observeOwnerQueue(token);t.after(stop);
  await waitFor(()=>pending.length===2);
  const checked=()=>h.ownerReviews(token).filter(r=>r.checked).length;
  assert.equal(checked(),0);
  for(let i=0;i<reviews.length;i++){
    await waitFor(()=>pending.length>0);
    pending.shift()();
    await waitFor(()=>checked()===i+1);
  }
  stop();
  const stopAgain=h.observeOwnerQueue(token);t.after(stopAgain);
  await new Promise(resolve=>setTimeout(resolve,15));
  assert.equal(h.calls.length,7);
  assert.equal(new Set(h.calls.map(c=>c.magazine)).size,7);
  assert.ok(h.calls.every(r=>r.op==="membership"&&r.article===article));
});

test("one owner login recovers only missing destinations, even after the old session is gone",async t=>{
  const since=Date.now()-120000,requestedAt=since-2000;
  const record={article,magazine,wanted:true,since,requestedAt};
  const other="mcccccccccccc";
  const h=await fixture(t,r=>r.op==="membership-recovery"?
    ok({targets:[record,record,{...record,magazine:other},{...record,magazine:"invalid"}]}):
    ok({article,magazine,added:true,observedAt:Date.now()}));
  const {memberships,recordMemberships}=h.load("src/owner-note-membership.ts");
  recordMemberships(token,article,{[other]:{at:since+1000,requestedAt:since+200,added:false}});
  const received=new Promise(resolve=>h.w.addEventListener(h.ownerSyncEvent,e=>{
    if(e.detail.action==="membership")resolve();
  }));
  await Promise.all([h.recoverOwnerReviews(token),h.recoverOwnerReviews(token)]);
  await received;
  await h.recoverOwnerReviews(token);
  assert.deepEqual(h.calls,[{op:"membership-recovery"},{op:"membership",article,magazine,since}]);
  assert.equal(memberships(token,article)[magazine].added,true);
  assert.equal(memberships(token,article)[other].added,false);
  assert.equal(h.ownerReviews(token).length,0);
  h.w.localStorage.setItem(h.keys.ACTIVE_ACCOUNT_KEY,"other");
  assert.deepEqual(Object.keys(memberships(token,article)),[]);
  await h.recoverOwnerReviews(token);
  assert.equal(h.calls.length,2);
});

test("offline submission waits for a scoped miss and resumes once with the original ID",async t=>{
  let online=false,accepted=false;
  const h=await fixture(t,b=>{
    if(b.op==="enqueue"){
      assert.equal(accepted,false);accepted=true;
      return ok({id:b.id,status:"queued"});
    }
    assert.equal(b.op,"job");
    if(!accepted)return Response.json({ok:false,error:"JOB_NOT_FOUND"},{status:404});
    return ok({id:b.id,status:"done",result:{verified:true,already:false}});
  });
  Object.defineProperty(h.w.navigator,"onLine",{get:()=>online});
  const stop=h.observeOwnerQueue(token);t.after(stop);
  const r=await h.callOwnerRelay("like",{article},token,h.signal);
  assert.equal(h.calls.length,0);
  assert.equal(h.pendingOwnerRequests(token)[0].unsent,true);
  online=true;
  for(const event of ["online","focus","pageshow"])h.w.dispatchEvent(new h.w.Event(event));
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(h.calls.map(q=>q.op),["job","enqueue"]);
  assert.ok(h.calls.every(q=>q.id===r.jobId));
  const q=h.pendingOwnerRequests(token)[0];assert.equal(q.unsent,false);assert.equal(q.acknowledged,true);
  h.w.document.dispatchEvent(new h.w.CustomEvent("insight-owner-job-updated",{detail:JSON.stringify({id:q.jobId})}));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.pendingOwnerRequests(token).length,0);
  assert.deepEqual(h.calls.map(q=>q.op),["job","enqueue","job"]);
});

test("lost acknowledgement is reconciled without replaying an accepted write or trusting a stored receipt",async t=>{
  const h=await fixture(t,b=>{
    if(b.op==="enqueue")throw Error("ack lost");
    return ok({id:b.id,status:"done",result:{already:true,verified:true}});
  });
  await assert.rejects(h.callOwnerRelay("like",{article},token,h.signal),/ack lost/);
  const stop=h.observeOwnerQueue(token);t.after(stop);
  h.w.dispatchEvent(new h.w.Event("online"));
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(h.calls.map(q=>q.op),["enqueue","job"]);
  assert.equal(h.pendingOwnerRequests(token).length,0);
  assert.equal(h.calls[0].id,h.calls[1].id);
});

test("unacknowledged stored data cannot create a new job in another tab",async t=>{
  const h=await fixture(t,()=>Response.json({ok:false,error:"JOB_NOT_FOUND"},{status:404}));
  const scope=h.load("src/insight-saved-view.ts").savedInsightViewKey("owner-relay-receipts",{account:"ss_yr",token});
  const id=h.w.crypto.randomUUID();
  h.w.localStorage.setItem(scope+":"+id,JSON.stringify({id,createdAt:Date.now(),unsent:true,request:{action:"like",article}}));
  const stop=h.observeOwnerQueue(token);t.after(stop);
  h.w.dispatchEvent(new h.w.Event("online"));
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(h.calls.map(q=>q.op),["job"]);
});

test("saved catalog opens immediately but a two-magazine write gets ahead of speculative reading",async t=>{
  const h=await fixture(t,r=>r.op==="read"?ok({result:{catalogOnly:true,magazines:[{key:magazine,owned:true,title:"A"},{key:"mcccccccccccc",title:"B"}]}}):ok({id:r.id,status:"queued"}));
  const timers=[],real=h.w.setTimeout;
  h.w.setTimeout=(fn,ms,...args)=>ms===9000?timers.push(fn):real(fn,ms,...args);
  const list=await h.callOwnerRelay("magazines",{article},token,h.signal);
  assert.equal(list.magazines.length,2);
  assert.equal(h.calls.length,1,"no competing lease when the saved choices are shown");
  const changes=list.magazines.map(m=>({magazine:m.key,added:true}));
  await h.callOwnerRelay("magazine-batch",{article,changes},token,h.signal);
  assert.equal(timers.length,1);
  await timers[0]();
  assert.deepEqual(h.calls.filter(x=>x.op==="enqueue").map(x=>x.request.action),["magazine-batch","magazines"]);
});
for(const mode of ["manual","logout","abort","idle"])test("catalog refresh remains bounded: "+mode,async t=>{
  const h=await fixture(t,r=>r.op==="read"?ok({result:{catalogOnly:true,magazines:[{key:magazine,title:"A"}]}}):ok({id:r.id,status:"queued"}));
  const timers=[],real=h.w.setTimeout,controller=new AbortController();
  h.w.setTimeout=(fn,ms,...args)=>ms===9000?timers.push(fn):real(fn,ms,...args);
  await h.callOwnerRelay("magazines",{article},token,controller.signal);
  if(mode==="manual")await h.requestOwnerRefresh("magazines",{article},token,h.signal);
  if(mode==="logout")h.w.localStorage.removeItem(h.keys.INSIGHT_TOKEN_KEY);
  if(mode==="abort")controller.abort();
  assert.equal(timers.length,1);
  await timers[0]();
  assert.equal(h.calls.filter(x=>x.op==="enqueue").length,["manual","idle"].includes(mode)?1:0);
});

test("one authenticated push lookup across concurrent hidden receivers, no polling or submission",async t=>{
  const id="deadbeef-ffff-4111-8000-123456789abc";
  const h=await fixture(t,r=>{assert.equal(r.op,"push-wake");return ok({ready:id})});
  const sw=new h.w.EventTarget(),controller={},received=[];
  Object.assign(sw,{controller,getRegistration:async()=>({pushManager:{getSubscription:async()=>({endpoint:"https://fcm.googleapis.com/fake"})}})});
  let held=false;
  Object.defineProperties(h.w.navigator,{serviceWorker:{value:sw},locks:{value:{async request(key,options,cb){
    assert.ok(options.ifAvailable);assert.ok(!key.includes(token));
    if(held)return cb(null);
    held=true;try{return await cb({});}finally{held=false;}
  }}}});
  Object.defineProperty(h.w.document,"visibilityState",{value:"hidden"});
  h.w.document.documentElement.setAttribute("data-insight-owner-device","1");
  h.w.document.addEventListener("insight-owner-job-ready",e=>received.push(JSON.parse(e.detail).id));
  const stop=[h.observeOwnerQueue(token),h.observeOwnerQueue(token)];
  const push=source=>sw.dispatchEvent(Object.assign(new h.w.Event("message"),{source,data:{type:"insight-owner-action-waiting-v1"}}));
  push({});assert.equal(h.calls.length,0);
  push(controller);push(controller);
  await new Promise(resolve=>setImmediate(resolve));
  stop.forEach(dispose=>dispose());
  assert.deepEqual(h.calls.map(c=>c.op),["push-wake"]);
  assert.deepEqual(received,[id]);
});
