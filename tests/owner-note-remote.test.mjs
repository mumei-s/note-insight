import test from "node:test";
import assert from "node:assert/strict";
import {sceneFixture} from "./react-scene-fixture.mjs";

const token="private-owner-session",article="naaaaaaaaaaaa",magazine="mbbbbbbbbbbbb";
const ok=data=>Response.json({ok:true,...data});
async function fixture(t,handler) {
  const calls=[];
  const env=await sceneFixture(t,{fetch:async(url,init)=>{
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
test("stale positive lamps stay visible while a single refresh is queued on an offline device",async t=>{
  const old=JSON.stringify({ok:true,updatedAt:"2025-01-01T00:00:00Z",result:{following:true,states:[]}});
  const h=await fixture(t,body=>body.op==="read"?new Response(old):ok({id:body.id,status:"queued"}));
  for(let n=0;n<2;n++) {
    const result=await h.callOwnerRelay("status",{creator:"author"},token,h.signal);
    assert.equal(result.following,true); assert.equal(result.pending,undefined);
  }
  assert.equal(h.calls.filter(row=>row.op==="enqueue").length,1);
});
