import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import {sceneFixture,pause} from "./react-scene-fixture.mjs";

async function setup(t,fetch){
 let user="ss_yr";
 const h=await sceneFixture(t,{fetch:(url,init)=>{
   if(String(url).endsWith("/insight-owner-actions") && JSON.parse(init.body).op==="membership-recovery")
     return Response.json({ok:true,targets:[]});
   return fetch(url,init);
 },dependencies:{"./insight-account-store":{INSIGHT_TOKEN_KEY:"token",EXPLICIT_LOGOUT_KEY_PREFIX:"logout:",currentStoredInsightAccount:()=>({noteId:user})}}});
 const {OwnerWorkspace}=h.load("src/owner-workspace.tsx");
 const doc=h.w.document,ls=h.w.localStorage;ls.setItem("token","current");
 const btn=value=>[...doc.querySelectorAll("button")].find(x=>x.textContent.startsWith(value));
 const mount=(open=()=>{})=>h.render(OwnerWorkspace,{token:"current",open});
 return {...h,doc,btn,ls,mount,switchUser:()=>{user="other";h.w.dispatchEvent(new h.w.Event("storage"));}};
}
const response=(at='2026-10-10T02:05:00Z')=>Response.json({ok:true,rows:[{at,title:"保存行",detail:"過去の内容",url:""}],next:{at,skip:1}});
test("restore classic mode, jump to each destination and exclude other accounts",async t=>{
 const h=await setup(t);const links=[];await h.mount(x=>links.push(x));
 for(const label of ["記事作成","プロンプト","横断研究","売上・PV"])await h.click(h.btn(label));
 assert.deepEqual(links,["studio","prompt","algorithm","dashboard"]);
 await h.click(h.btn("従来表示"));assert.ok(!h.btn("履歴"));
 await h.mount();await h.click(h.btn("新しいメニュー"));assert.ok(h.btn("履歴"));
 await React.act(async()=>h.switchUser());assert.equal(h.doc.querySelector(".ow"),null);
});
test("reopening or searching owner history does not display stale results",async t=>{
 let calls=0,finish;
 const h=await setup(t,async()=>{calls++;if(calls===1)return response();if(calls===2)return new Promise(resolve=>{finish=resolve});return Response.json({}, {status:403});});
 await h.mount();await h.click(h.btn("履歴"));await h.click(h.btn("本人通知などを期間指定"));assert.equal(calls,0);
 await h.click(h.btn("全期間"));assert.match(h.doc.body.textContent,/過去の内容/);
 await h.click(h.btn("履歴"));await h.click(h.btn("履歴"));await h.click(h.btn("本人通知などを期間指定"));
 assert.equal(calls,1);assert.equal(h.doc.querySelector(".ow-result-head"),null);
 assert.match(h.doc.body.textContent,/最近開いた履歴/);
 await h.click(h.btn("全期間"));assert.equal(calls,2);
 assert.match(h.doc.body.textContent,/保存先を確認中/);
 assert.doesNotMatch(h.doc.body.textContent,/過去の内容|先頭の記録/);
 await React.act(async()=>{finish(Response.json({ok:true,rows:[],next:null}));await pause();});
 assert.match(h.doc.body.textContent,/記録はありません/);
 assert.doesNotMatch(h.doc.body.textContent,/過去の内容/);
 await h.click(h.btn("再確認"));assert.equal(h.doc.querySelector(".ow-event"),null);
});
test("late results after account switch cannot populate previous session history",async t=>{
 let finish;const h=await setup(t,()=>new Promise(r=>finish=r));await h.mount();await h.click(h.btn("履歴"));await h.click(h.btn("本人通知などを期間指定"));await h.click(h.btn("今日"));
 await React.act(async()=>{h.switchUser();finish(response());await pause();});
 assert.equal(h.doc.querySelector(".ow"),null);assert.ok(!Object.keys(h.ls).some(k=>k.includes("owner-history")));
});

test("reconnect retries only the failed owner search once and leaves other sessions idle",async t=>{
 const calls=[];
 const h=await setup(t,async(_url,init)=>{calls.push(init.body);throw Error('offline');});
 await h.mount();await h.click(h.btn("履歴"));await h.click(h.btn("本人通知などを期間指定"));await h.click(h.btn("30日"));
 const online=()=>React.act(async()=>{h.w.dispatchEvent(new h.w.Event("online"));await pause();});
 await online();await online();
 assert.equal(calls.length,2);assert.equal(calls[0],calls[1]);
 await h.click(h.btn("7日"));await React.act(async()=>h.switchUser());
 await online();assert.equal(calls.length,3);
});
test("notification facets search the whole range and never request a thumbnail unless clicked",async t=>{
 const calls=[];
 const row={at:'2026-12-12T10:00:00Z',occurred:'2026-12-12T09:00:00Z',title:'テスト',detail:'保存した記録',url:'https://note.com/demo/n/n000000000001',icon:'https://assets.st-note.com/test.png',code:'my_article_magazine_added'};
 const h=await setup(t,async(url,init)=>{
  calls.push(JSON.parse(init.body));
  if(url.endsWith("thumbnails"))return Response.json({ok:true,rows:[{key:"n000000000001",thumbnail:"https://assets.st-note.com/test-cover.png"}]});
  return Response.json({ok:true,rows:[row,{...row,at:"2026-12-12T10:00:01Z"},{...row,occurred:"2026-12-12T08:45:00Z"}],next:null});
 });
 const pick=async(i,v)=>React.act(async()=>{const x=h.doc.querySelectorAll("select")[i];x.value=v;x.dispatchEvent(new h.w.Event("change",{bubbles:true}));await pause();});
 await h.mount();await h.click(h.btn("履歴"));await h.click(h.btn("本人通知などを期間指定"));await pick(0,"notifications");await pick(1,"myAdd");
 assert.equal(calls.length,1);assert.equal(calls[0].group,"myAdd");assert.equal(calls[0].cursor,null);
 assert.equal(h.doc.querySelectorAll(".ow-event").length,2);
 assert.match(h.doc.body.textContent,/同じ内容の保存記録 2件/);
 assert.ok(h.doc.querySelector('img[src*="width=64"]'));
 await h.click(h.btn("▧ サムネ"));assert.equal(calls[1].articles.length,1);
 assert.ok(h.doc.querySelector('img[src*="width=144"]'));
 await h.click(h.btn("画像 ON"));assert.equal(h.doc.querySelectorAll("img").length,0);
 await pick(1,"money");await pick(2,"tip");assert.equal(calls.at(-1).subtype,"tip");
 await pick(0,"comments");await h.click(h.btn("全期間"));assert.equal(calls.at(-1).group,"");assert.equal(calls.at(-1).subtype,"");
});

test("history shortcuts are folded by default and choosing an item closes the menu",async t=>{
 const h=await setup(t);await h.mount();
 assert.equal(h.doc.querySelector(".ow-existing-nav"),null);
 assert.equal(h.btn("履歴").getAttribute("aria-expanded"),"false");
 await h.click(h.btn("履歴"));
 assert.equal(h.doc.querySelectorAll(".ow-existing-nav button").length,10);
 assert.equal(Boolean(h.doc.querySelector(".ow-history")),false);
 assert.equal(h.doc.querySelector(".ow-history-open"),null);
 assert.equal(h.doc.querySelector(".ow-existing-nav button[aria-pressed=true]").textContent,"スキ履歴");
 let selected="";h.w.addEventListener("mumei-insight-select-item",e=>selected=e.detail);
 await h.click(h.doc.querySelectorAll(".ow-existing-nav button")[1]);
 assert.equal(selected,"supporters");assert.equal(h.doc.querySelector(".ow-existing-nav"),null);
 assert.equal(h.btn("履歴").getAttribute("aria-expanded"),"false");
});

test("repeated explicit searches request fresh saved history and start on the newest page",async t=>{
 const calls=[];
 const h=await setup(t,async(_url,init)=>{
  calls.push(JSON.parse(init.body));
  return Response.json({ok:true,rows:[{at:"2026-12-17T09:00:00Z",title:calls.length===1?"以前の表示":"新しい履歴",detail:"保存した記録",url:""}],next:null});
 });
 await h.mount(); await h.click(h.btn("履歴"));await h.click(h.btn("本人通知などを期間指定"));
 await h.click(h.btn("全期間"));
 assert.match(h.doc.body.textContent,/以前の表示/);
 await h.click(h.btn("検索"));
 assert.equal(calls.length,2);
 assert.equal(calls[1].cursor,null);
 assert.match(h.doc.body.textContent,/新しい履歴/);
 assert.doesNotMatch(h.doc.body.textContent,/以前の表示/);
});

test("owner notification search follows an actual bell save, without polling or claiming check time is event time",async t=>{
 let calls=0;
 const h=await setup(t,async()=>{calls++;return Response.json({ok:true,rows:[{at:"2026-12-17T10:42:00Z",title:calls>1?"新しい保存行":"最初の保存行",detail:"記事",url:""}],bellLikes:calls>1?[{at:"2026-12-17T10:47:00Z",title:"通知のスキ",detail:"記事",url:""}]:[],next:null});});
 await h.mount();await h.click(h.btn("履歴"));await h.click(h.btn("本人通知などを期間指定"));await h.click(h.btn("全期間"));
 assert.equal(calls,1);
 await new Promise(resolve=>setTimeout(resolve,10));const stamp=Date.now();
 const announce=async(origin,at)=>React.act(async()=>{
  h.w.dispatchEvent(new h.w.MessageEvent("message",{source:h.w,origin,data:{source:"mumei-notification-status-bridge-v1",type:"state",noteId:"ss_yr",status:{lastSaveAt:at}}}));
  await pause();
 });
 await announce("https://note.com",stamp);assert.equal(calls,1);
 await announce(h.w.location.origin,stamp);assert.equal(calls,2);
 await announce(h.w.location.origin,stamp);assert.equal(calls,2);
 assert.match(h.doc.body.textContent,/新しい保存行/);
 assert.doesNotMatch(h.doc.body.textContent,/通知のスキ|本人通知の追加確認/);
 assert.match(h.doc.body.textContent,/先頭の記録：2026\/12\/17 19:42/);
});

test("owner history gives compact results a stable heading and keeps card actions together",async t=>{
 const row={at:"2026-12-18T12:23:00Z",actor:"sample_writer",icon:"https://assets.st-note.com/test.png",title:"確認用クリエイター",detail:"見出しが長い場合も、それぞれの操作は同じ記事のカードに置いたままにする",url:"https://note.com/ss_yr/n/n000000000001"};
 let calls=0;
 const next={at:row.at,skip:1};
 const h=await setup(t,async()=>{calls++;return Response.json({ok:true,rows:[row],bellLikes:[{...row,title:"通知の記録"}],next});});
 await h.mount();await h.click(h.btn("履歴"));await h.click(h.btn("本人通知などを期間指定"));await h.click(h.btn("全期間"));
 const head=h.doc.querySelector(".ow-result-head");
 assert.match(head.querySelector(".ow-result-title").textContent,/本人通知.*全期間.*1件/);
 assert.equal(head.querySelector("button").textContent,"再確認");
 assert.match(head.querySelector(".ow-result-times").textContent,/先頭の記録：2026\/12\/18 21:23/);
 const actions=h.doc.querySelector(".ow-event .ow-links");
 assert.equal(actions.querySelector("a").href,row.url);
 assert.match(actions.textContent,/記事を操作.*サムネ.*noteで開く/);
 assert.equal(h.doc.querySelector(".ow-card-guide").open,false);
 assert.doesNotMatch(h.doc.body.textContent,/本人通知の追加確認|通知の記録/);
 assert.equal(calls,1);
 await h.click(head.querySelector("button"));assert.equal(calls,2);
 assert.ok(h.btn("さらに過去へ"));
});

for(const kind of ["notifications"]){
 test(`confirmed ${kind} save during an in-flight read is replayed exactly once`,async t=>{
  let finish;
  const calls=[];
  const h=await setup(t,async(_url,init)=>{
   calls.push(JSON.parse(init.body));
   if(calls.length===1)return new Promise(resolve=>{finish=resolve});
   return Response.json({ok:true,rows:[{at:"2026-12-18T22:55:00Z",title:"読み込み中に届いた新着",detail:"記事",url:""}],bellLikes:[],next:null});
  });
  await h.mount();await h.click(h.btn("履歴"));await h.click(h.btn("本人通知などを期間指定"));
  if(kind==="notifications")await React.act(async()=>{const sel=h.doc.querySelector(".ow-filter select")||h.doc.querySelector("select");sel.value=kind;sel.dispatchEvent(new h.w.Event("change",{bubbles:true}));await pause()});
  if(!calls.length)await h.click(h.btn("全期間"));
  assert.equal(calls.length,1);assert.equal(calls[0].kind,kind);
  await new Promise(resolve=>setTimeout(resolve,10));
  const stamp=Date.now();
  const announce=()=>h.w.dispatchEvent(new h.w.MessageEvent("message",{source:h.w,origin:h.w.location.origin,data:{source:"mumei-notification-status-bridge-v1",type:"state",noteId:"ss_yr",status:{lastSaveAt:stamp}}}));
  await React.act(async()=>{announce();await pause()});assert.equal(calls.length,1);
  await React.act(async()=>{finish(response());await pause()});
  await React.act(async()=>{await pause()});
  assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);assert.match(h.doc.body.textContent,/読み込み中に届いた新着/);
  await React.act(async()=>{announce();await pause()});assert.equal(calls.length,2);
 });
}

test("a save received in a hidden owner tab is applied on visibility without another bridge reply",async t=>{
 let calls=0,visibility="visible";
 const h=await setup(t,async()=>{calls++;return response()});
 Object.defineProperty(h.doc,"visibilityState",{configurable:true,get:()=>visibility});
 await h.mount();await h.click(h.btn("履歴"));await h.click(h.btn("本人通知などを期間指定"));await h.click(h.btn("全期間"));
 await new Promise(resolve=>setTimeout(resolve,10));
 visibility="hidden";
 await React.act(async()=>{h.w.dispatchEvent(new h.w.MessageEvent("message",{source:h.w,origin:h.w.location.origin,data:{source:"mumei-notification-status-bridge-v1",type:"state",noteId:"ss_yr",status:{lastSaveAt:Date.now()}}}));await pause()});
 assert.equal(calls,1);
 visibility="visible";
 await React.act(async()=>{h.doc.dispatchEvent(new h.w.Event("visibilitychange"));await pause()});
 assert.equal(calls,2);
});

test("custom date search only mounts explicitly and closing it drops its results",async t=>{
 let calls=0;
 const h=await setup(t,async()=>{calls++;return response()});
 await h.mount();
 await h.click(h.btn("履歴"));
 assert.equal(Boolean(h.doc.querySelector(".ow-history")),false);
 assert.equal(calls,0);
 const details=h.btn("本人通知などを期間指定");
 await h.click(details);
 assert.ok(h.doc.querySelector(".ow-history-open .ow-history"));
 assert.equal(Boolean(h.doc.querySelector(".ow-history select").querySelector("option[value=likes]")),false);
 await h.click(h.btn("今日"));
 assert.equal(calls,1);
 assert.match(h.doc.body.textContent,/過去の内容/);
 await h.click(h.btn("詳細検索を閉じる"));
 assert.equal(Boolean(h.doc.querySelector(".ow-history")),false);
 assert.doesNotMatch(h.doc.body.textContent,/過去の内容/);
 assert.ok(h.doc.querySelector(".ow-existing-nav"));
 assert.equal(calls,1);
});


test("owner detailed search jumps directly to last, keeps the range, and resets new searches",async t=>{
 const calls=[],anchor="2026-12-17T09:00:00.000003Z";
 const h=await setup(t,async(_url,init)=>{
  const b=JSON.parse(init.body);calls.push(b);
  const rows=Array.from({length:b.page===101?1:40},(_,i)=>({at:anchor,title:"page-"+b.page+"-"+i,detail:"本文",url:""}));
  return Response.json({ok:true,rows,page:b.page,pageSize:40,anchor,total:4001,next:null});
 });
 await h.mount();await h.click(h.btn("履歴"));await h.click(h.btn("本人通知などを期間指定"));
 await h.change(h.doc.querySelector('input[type="search"]'),"テスト");
 await h.click(h.btn("7日"));await h.click(h.btn("最後"));
 assert.deepEqual(calls.map(c=>c.page),[1,101]);
 assert.equal(calls[1].query,"テスト");assert.equal(calls[1].from,calls[0].from);
 assert.equal(calls[1].anchor,anchor);assert.equal(calls[1].cursor,null);
 assert.match(h.doc.querySelector(".ow-event").textContent,/page-101-0/);
 await h.click(h.btn("検索"));
 assert.equal(calls.at(-1).page,1);assert.equal(calls.at(-1).anchor,undefined);
});
