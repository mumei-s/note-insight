import test from "node:test";
import assert from "node:assert/strict";
import {sceneFixture,pause} from "./react-scene-fixture.mjs";

async function harness(t) {
  const calls=[], bridgeCalls=[];
  let active=true, options, stops=0;
  const h=await sceneFixture(t,{fetch:async (url,init) => {
    calls.push({url,headers:init.headers,body:JSON.parse(init.body)});
    return Response.json({ok:true,workerToken:"local-test-worker"});
  }});
  h.w.InsightOwnerDevice={start(api){options=api;return {stop(){stops++;}};}};
  const root=h.w.document.documentElement;
  const bridge=async (action,args) => {
    bridgeCalls.push([action,args]);
    if(action==="ping") throw Object.assign(new Error(),{code:"NOTE_FIRST_PARTY_REQUIRED"});
    if(action==="status") return {states:[]};
    return {already:false};
  };
  const {startLegacyOwnerDevice}=h.load("src/owner-note-legacy-device.ts");
  const stop=startLegacyOwnerDevice("session",()=>active,bridge);
  t.after(()=>stop?.());
  const mark=()=>{root.setAttribute("data-insight-owner-bridge","notification");root.setAttribute("data-mumei-notification-live-version","3.6.73");};
  const linked=()=>h.w.dispatchEvent(new h.w.MessageEvent("message",{source:h.w,origin:h.w.location.origin,
    data:{source:"mumei-notification-status-bridge-v1",type:"state",noteId:"ss_yr",status:{lastSaveAt:123456}}}));
  return {calls,bridgeCalls,mark,linked,root,get api(){return options;},get stops(){return stops;},logout(){active=false;}};
}
test("a fresh cloud browser never starts a collector or contacts note",async t=>{
  const x=await harness(t);await pause();
  assert.equal(x.api,undefined);x.mark();await pause();
  assert.equal(x.api,undefined);assert.deepEqual(x.calls,[]);assert.deepEqual(x.bridgeCalls,[]);
});
test("installed 3.6.73 pairs once, reuses an existing note tab, and yields to the updated collector",async t=>{
  const x=await harness(t);x.mark();x.linked();await pause();
  await x.api.ready();
  assert.deepEqual(x.bridgeCalls.map(([action])=>action),["ping","status"]);
  assert.equal(await x.api.token(),"local-test-worker");assert.equal(await x.api.token(),"local-test-worker");
  assert.equal(x.calls.length,1);assert.equal(x.calls[0].headers["X-Insight-Token"],"session");
  await x.api.rpc("local-test-worker",{op:"claim"});
  assert.equal(x.calls[1].headers["X-Owner-Worker"],"local-test-worker");
  assert.equal(x.calls[1].headers["X-Insight-Token"],undefined);
  x.root.setAttribute("data-insight-owner-device","1");await pause();
  assert.equal(x.stops,1);await assert.rejects(x.api.token());
});
test("switching the owner while a legacy job authorizes prevents the note operation",async t=>{
  const x=await harness(t);x.mark();x.linked();await pause();
  await assert.rejects(x.api.act({action:"add",article:"n123456789abc",magazine:"m123456789abc"},async()=>{},async()=>x.logout()));
  assert.deepEqual(x.bridgeCalls,[]);assert.deepEqual(x.calls,[]);
});
