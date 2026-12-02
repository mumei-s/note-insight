import test from "node:test";
import assert from "node:assert/strict";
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
  let hint,stops=0,polls=0,release;
  const config={topic:"owner-test",apiKey:"example"};
  const h=await fixture(t,body=>{
    if(body.op==="enqueue")return ok({id:body.id,status:"queued",wake:config});
    if (!polls++) return new Promise(resolve=>{release=()=>resolve(ok({id:body.id,status:"running",wake:config}))});
    return ok({id:body.id,status:"done",result:{changes:[{magazine,added:true,verified:true}]}});
  },{"./owner-note-wake":{listenForOwnerReceipts(cb){hint=cb;return {
    update(value){assert.equal(value.topic,config.topic)},stop(){stops++}
  }}}});
  const stop=h.observeOwnerQueue(token);t.after(stop);
  const queued=await h.callOwnerRelay("magazine-batch",{article,changes:[{magazine,added:true}]},token,h.signal);
  const verified=new Promise(resolve=>h.w.addEventListener(h.ownerSyncEvent,e=>resolve(e.detail),{once:true}));
  hint();assert.equal(polls,1);hint();assert.equal(polls,1);
  release();const result=await verified;
  assert.equal(result.jobId,queued.jobId);assert.equal(result.result.changes[0].verified,true);
  assert.equal(polls,2);assert.equal(stops,1);
  assert.equal(h.calls.filter(row=>row.op==="enqueue").length,1);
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
