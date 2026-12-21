// Run with the same esbuild, playwright-core and OWNER_TEST_CHROMIUM as
// owner-gallery-browser-matrix.cjs. Optional creator/key pairs replace the
// first three fixtures. Traffic is intercepted and no reference is clicked.
const assert = require("node:assert/strict");
const { build } = require("esbuild");
const { chromium, devices } = require("playwright-core");
const base = "https://fixture.test/";
const refs = JSON.parse(process.env.OWNER_PAINT_REFS || `[
  ["fixture_a","na00000000001"],["fixture_b","nb00000000002"],["fixture_c","nc00000000003"]
]`);
const [existing, written, delayed, native, removed, off, waiting, missing] =
  Array.from({length:8}, (_,i)=>"nf"+String(i+1).padStart(11,"0"));
const extra = "other_author";
const batch = Array.from({length:8}, (_,i)=>"ne"+String(i+1).padStart(11,"0"));
const pages = new Map(refs.map(([creator,key])=>[creator,[key]]));
pages.set("batch_author",batch);
pages.set(extra,[existing,written,delayed,native,removed,off,waiting]);

async function assets() {
  const result=await build({stdin:{loader:"tsx",resolveDir:process.cwd(),contents:`
    import React from "react";
    import { createRoot } from "react-dom/client";
    import { OwnerNoteActions, OwnerNoteActionProvider } from "./src/owner-note-actions";
    import { ACTIVE_ACCOUNT_KEY, INSIGHT_TOKEN_KEY } from "./src/insight-account-store";
    localStorage.setItem(ACTIVE_ACCOUNT_KEY,"ss_yr");
    localStorage.setItem(INSIGHT_TOKEN_KEY,"fixture");
    createRoot(document.getElementById("root")).render(<OwnerNoteActionProvider token="fixture">
      {${JSON.stringify([...pages.keys()])}.map(c=><OwnerNoteActions key={c} creator={c} creatorName={c}>{c}</OwnerNoteActions>)}
    </OwnerNoteActionProvider>);`},bundle:true,write:false,outdir:"fixture",jsx:"automatic",define:{"process.env.NODE_ENV":'"production"'}});
  return ext=>result.outputFiles.find(f=>f.path.endsWith(ext)).text;
}

// An isolated fake note page exercises the shipped click/response capture.
// Neither the note HTML nor its API ever reaches a network connection.
async function captureNative(browser,touch) {
  const note=await browser.newPage({serviceWorkers:"block",hasTouch:touch});
  const url="https://note.com/"+extra+"/n/"+native;
  const path="/api/v3/notes/"+native+"/likes";
  const activity=[];
  try {
    await note.route("**/*",route=>{
      const req=route.request(), target=new URL(req.url());
      if(req.url()===url)return route.fulfill({contentType:"text/html",body:
        `<button onclick="fetch('${path}',{method:'POST'}).then(r=>r.json())">Fixture</button>`});
      if(target.pathname==="/api/v2/current_user")return route.fulfill({json:{data:{user:{urlname:"ss_yr"}}}});
      activity.push([target.pathname,req.method()]);
      if(target.pathname===path)return route.fulfill({json:{data:{key:native,is_liked:true,user:{urlname:extra}}}});
      return route.abort();
    });
    await note.goto(url);
    await note.evaluate(()=>{
      window.unsafeWindow=window;
      window.InsightOwnerDevice={install:()=>({likePair:async()=>"inert",recordLike:async record=>{window.captured=record;}})};
    });
    for (const path of ["public/insight-own-like-capture-v1.js","public/insight-owner-actions-runtime-v2.js"])await note.addScriptTag({path});
    await note.evaluate(()=>window.InsightOwnerActions.install("notification"));
    const button=note.getByRole("button");
    await (touch?button.tap():button.click());
    await note.waitForFunction(()=>window.captured,null,{timeout:3000});
    const receipt=await note.evaluate(()=>window.captured);
    assert.deepEqual(activity,[[path,"POST"]]);
    assert.equal(receipt.article,native);
    assert.equal(receipt.liked,true);
    return Date.parse(receipt.event.at);
  } finally {await note.close();}
}

async function exercise(browser,touch,assets) {
  const context=await browser.newContext({serviceWorkers:"block",...(touch?devices["Pixel 7"]:{viewport:{width:1280,height:840}})});
  const errors=[], writes=[], lookups=[], jobs=new Map();
  const stale=Date.now()-600000;
  let restoring=false, catalogs=0, nativeAt, delayedId, initialReadId;
  const profile=touch?"mobile emulation":"desktop";
  // The initial session observes confirmed values on real React cards. The next
  // session receives an older page including OFF, missing and stale ON values.
  function listed(key) {
    if (key===delayed || (!restoring && key===written)) return {key};
    if (!restoring || batch.includes(key)) return {key,liked:![native,off,waiting].includes(key),fresh:true,observedAt:Date.now()-1000};
    if (key===missing || key===refs[2][1]) return {key};
    if (key===refs[0][1]) return {key,liked:false,fresh:false}; // pre-timestamp server
    if (key===refs[1][1]) return {key,liked:false,fresh:true,observedAt:Date.now()-60000};
    if (key===off || key===waiting) return {key,liked:false,fresh:true,observedAt:Date.now()-1000};
    return {key,liked:key===removed,fresh:false,observedAt:stale};
  }
  function relay({op,id,ids,request:q}) {
    if (op==="job") return jobs.get(id);
    if (op==="jobs") return {ok:true,jobs:ids.map(key=>jobs.get(key))};
    if (q.action==="catalog") {catalogs++;return {ok:true,result:{magazines:[]}};}
    if (q.action==="status") {
      const keys=q.articles||[];
      if(keys.length) lookups.push([op,keys,q.fields]);
      const result={following:false,states:keys.map(key=>key===native && !restoring?{key,liked:true}:listed(key))};
      if (op==="read") return {ok:true,result,updatedAt:new Date(restoring?stale:nativeAt||Date.now()).toISOString()};
      if (!restoring && keys.includes(written)) initialReadId=id;
      const job={ok:true,id,status:"queued"};
      jobs.set(id,job);
      return job;
    }
    assert.equal(op,"enqueue");
    assert.ok([written,removed,waiting,delayed].includes(q.article));
    writes.push([q.action,q.article]);
    if (q.article===delayed) delayedId=id;
    const job={ok:true,id,...([waiting,delayed].includes(q.article)?{status:"queued"}:
      {status:"done",result:{verified:true,liked:q.action==="like"}})};
    jobs.set(id,job);
    return job;
  }
  await context.route("**/*",async route=>{
    const req=route.request(), url=new URL(req.url());
    const headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"POST,OPTIONS"};
    const reply=json=>route.fulfill({headers,json});
    try {
      if(url.href===base)return route.fulfill({contentType:"text/html",body:'<meta name="viewport" content="width=device-width, initial-scale=1"><style>'+assets(".css")+'</style><div id="root"></div><script src="/fixture.js"></script>'});
      if(url.href===base+"fixture.js")return route.fulfill({contentType:"text/javascript",body:assets(".js")});
      if(req.method()==="OPTIONS")return route.fulfill({status:204,headers});
      if(url.pathname.endsWith("/insight-owner-actions"))return reply(relay(req.postDataJSON()));
      if(url.pathname.endsWith("/insight-owner-patrol")){
        const {creator,action}=req.postDataJSON();
        assert.equal(action,"list");
        const keys=[...pages.get(creator)];
        if(restoring && creator===extra)keys.unshift(missing);
        return reply({ok:true,checkedAt:new Date().toISOString(),page:1,pages:1,hasMore:false,
          articles:keys.map(key=>({key,title:key,author:creator,url:"https://note.com/"+creator+"/n/"+key})),
          ownerStatus:{states:keys.map(listed)}});
      }
      throw Error("unexpected request "+url.pathname);
    } catch(e) {errors.push(e.message);return route.abort();}
  });
  const page=await context.newPage();
  page.on("pageerror",e=>errors.push(e.message));
  page.setDefaultTimeout(5000);
  const press=el=>touch?el.tap():el.click();
  const card=key=>page.locator('article[data-owner-status-key="'+key+'"]');
  const button=(name,parent=page)=>parent.getByRole("button",{name,exact:true});
  const open=creator=>press(button(creator+"の記事と操作"));
  const close=()=>press(button("閉じる"));
  const expectLamp=(key,state)=>card(key).locator('button[aria-pressed] i[data-state="'+state+'"]').waitFor();
  async function finishJob(id,result) {
    assert.ok(id);
    await page.evaluate(id=>{
      window.addEventListener("insight-owner-sync",event=>{
        if(event.detail.jobId===id)window.synced=id;
      });
    },id);
    jobs.set(id,{ok:true,id,status:"done",result});
    await page.evaluate(id=>document.dispatchEvent(new CustomEvent("insight-owner-job-updated",
      {detail:JSON.stringify({id})})),id);
    await page.waitForFunction(id=>window.synced===id,id);
  }
  try {
    await page.goto(base);
    for(const [creator,key] of refs) {await open(creator);await expectLamp(key,"on");await close();}
    await open("batch_author");await expectLamp(batch[0],"on");await close();
    await open(extra);
    await expectLamp(existing,"on");
    // A visible card can be liked while its initial read is still queued.
    // Finish that older read with OFF only after its newer like is acknowledged.
    await press(button("スキする",card(written)));await expectLamp(written,"on");
    await finishJob(initialReadId,{states:[{key:written,liked:false}]});
    await expectLamp(written,"on");
    await press(button("スキ済み",card(removed)));await press(button("スキを取り消す",card(removed)));await expectLamp(removed,"off");
    nativeAt=await captureNative(browser,touch);
    // A native hint must use a targeted authenticated snapshot to light the row.
    await page.evaluate(detail=>document.dispatchEvent(new CustomEvent("insight-owner-native-like-saved",
      {detail:JSON.stringify(detail)})),{article:native,observedAt:nativeAt});
    await expectLamp(native,"on");
    assert.deepEqual(lookups.filter(([,keys])=>keys.includes(native)),[["read",[native],["liked"]]]);
    lookups.length=0;
    for(const key of [waiting,delayed]) {
      await press(button(key===delayed?"スキする":"スキ",card(key)));
      await card(key).locator('button[aria-busy=true][disabled]').waitFor();
    }
    await close();
    // Confirm the second queued action while no article cards are mounted.
    await finishJob(delayedId,{verified:true,liked:true});
    restoring=true;
    await page.reload();await page.reload();
    await page.evaluate(bridge=>{
      window.direct=[];
      if (bridge) {
        // A slow linked device must not delay the already confirmed cards.
        document.documentElement.setAttribute("data-insight-owner-bridge","notification");
        document.addEventListener("insight-owner-bundled-request",event=>{
          const req=JSON.parse(event.detail);
          if(req.action!=="probe"){window.direct.push([req.action,req.articles,req.fields]);return;}
          document.dispatchEvent(new CustomEvent("insight-owner-bundled-response",{detail:JSON.stringify({
            type:"insight-owner-bundled-response",id:req.id,ok:true,result:{installed:true,version:"1.5.6"}
          })}));
        });
      }
      window.first={};
      new MutationObserver(()=>{
        for(const row of document.querySelectorAll("article[data-owner-status-key]")){
          const button=row.querySelector('button[aria-pressed]');
          if(!button)continue;
          window.first[row.dataset.ownerStatusKey]??={
            pressed:button.getAttribute("aria-pressed"),desc:button.getAttribute("aria-description"),
            lamp:button.querySelector("i")?.dataset.state,disabled:button.disabled,label:button.textContent.trim()};
        }
      }).observe(document.body,{subtree:true,childList:true,attributes:true});
    },touch);
    const positives=[...refs.map(r=>r[1]),...batch,existing,written,delayed,native];
    const after={};
    for(const [creator,keys] of pages){
      await open(creator);await card(keys[0]).waitFor();
      // Deliver an old device reply after the page has been rendered.
      await page.evaluate(({keys,stale})=>window.dispatchEvent(new CustomEvent("insight-owner-sync",{detail:{
        action:"status",articles:keys,fields:["liked"],requestedAt:stale,jobId:"stale",
        result:{states:keys.map(key=>({key,liked:false}))}
      }})),{keys:keys.filter(k=>positives.includes(k)),stale});
      // A new request can itself contain an older saved observation.
      if (creator===extra) await page.evaluate(({key,stale})=>window.dispatchEvent(new CustomEvent("insight-owner-sync",{detail:{
        action:"status",articles:[key],fields:["liked"],requestedAt:Date.now(),jobId:"old-snapshot",
        result:{states:[{key,liked:false,fresh:false,observedAt:stale}]}
      }})),{key:written,stale});
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
      for(const key of keys) after[key]=await card(key).locator("button[aria-pressed]").getAttribute("aria-pressed");
      await close();
    }
    const first=await page.evaluate(()=>window.first);
    lookups.push(...await page.evaluate(()=>window.direct));
    console.log(profile,"first:",Object.values(first).map(s=>s.lamp||s.pressed).join(","),"lookups",lookups,"catalogs",catalogs);
    assert.deepEqual(errors,[]);
    for(const key of positives){
      assert.equal(first[key].lamp,"on",profile+" first render "+key);
      assert.equal(first[key].pressed,"true");
      assert.equal(first[key].label,"スキ済み");
      assert.equal(after[key],"true","late OFF for "+key+" cannot reverse a newer like");
    }
    for(const key of [off,removed]){
      assert.equal(first[key].lamp,"off");assert.equal(after[key],"false");
    }
    for(const key of [waiting,missing]){
      assert.equal(first[key].pressed,"mixed");assert.notEqual(first[key].desc,"確認済み・OFF");
    }
    assert.equal(first[waiting].disabled,true);
    assert.deepEqual(lookups,[[touch?"status":"enqueue",[missing],["liked"]]],"one narrow lookup while every confirmed row stays visible");
    assert.equal(catalogs,0);
    assert.deepEqual(writes,[["like",written],["unlike",removed],["like",waiting],["like",delayed]]);
  } finally {await context.close();}
}

(async()=>{
  const bundle=await assets();
  const browser=await chromium.launch({headless:true,...(process.env.OWNER_TEST_CHROMIUM?
    {executablePath:process.env.OWNER_TEST_CHROMIUM}:{channel:process.argv[2]||"chrome"})});
  try {for(const touch of [false,true])await exercise(browser,touch,bundle);}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
