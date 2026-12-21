// BROWSER_CHANNEL=chrome|msedge node tests/owner-like-recheck-browser.cjs
// Every request, including requests made by the application bundle, stays in
// this isolated fixture. Edge uses a touch viewport, not an Android device.
const assert = require("node:assert/strict");
const { build } = require("esbuild");
const { chromium, devices } = require("playwright-core");

const base = "https://fixture.test/";
const channel = process.env.BROWSER_CHANNEL || "chrome";
const touch = channel === "msedge";
const cases = [
  { creator:"fixture_amber", mode:"saved", prefix:"a", liked:false },
  { creator:"fixture_blue", mode:"receipt", prefix:"b", liked:true },
  { creator:"fixture_coral", mode:"unknown", prefix:"c", liked:true },
  ...(touch ? [{ creator:"fixture_dawn", mode:"bridge", prefix:"d", liked:true }] : [])
];

async function assets() {
  const result = await build({
    stdin:{loader:"tsx",resolveDir:process.cwd(),contents:`
      import React from "react";
      import { createRoot } from "react-dom/client";
      import { OwnerNoteActions, OwnerNoteActionProvider } from "./src/owner-note-actions";
      import { ACTIVE_ACCOUNT_KEY, INSIGHT_TOKEN_KEY } from "./src/insight-account-store";
      import { pendingOwnerRequests } from "./src/owner-note-remote";
      localStorage.setItem(ACTIVE_ACCOUNT_KEY,"ss_yr");
      localStorage.setItem(INSIGHT_TOKEN_KEY,"fixture");
      window.pending = () => pendingOwnerRequests("fixture");
      window.first = {};
      new MutationObserver(() => {
        for (const row of document.querySelectorAll("article[data-owner-status-key]")) {
          const button = row.querySelector("button[aria-pressed]");
          window.first[row.dataset.ownerStatusKey] ??= [
            row.querySelector(".insight-like-state")?.textContent.trim(),
            button?.getAttribute("aria-pressed"),button?.querySelector("i")?.dataset.state
          ];
        }
      }).observe(document.body,{childList:true,subtree:true,attributes:true});
      createRoot(document.getElementById("root")).render(<OwnerNoteActionProvider token="fixture">
        {${JSON.stringify(cases.map(c=>c.creator))}.map(c=>
          <OwnerNoteActions key={c} creator={c} creatorName={c}>{c}</OwnerNoteActions>)}
      </OwnerNoteActionProvider>);`},
    bundle:true,write:false,outdir:"fixture",jsx:"automatic",define:{"process.env.NODE_ENV":'"production"'}
  });
  return ext=>result.outputFiles.find(f=>f.path.endsWith(ext)).text;
}

async function exercise(browser,bundle,{creator,mode,prefix,liked}) {
  const context = await browser.newContext({serviceWorkers:"block",
    ...(touch ? devices["Pixel 7"] : {viewport:{width:1280,height:840}})});
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const errors=[], reads=[], enqueues=[], wakes=[];
  const [on,off,target,other] = [1,2,3,4].map(i=>"n"+prefix+String(i).padStart(11,"0"));
  // The saved result belongs to only one member of a pending batch.
  const missing = mode==="saved" ? [target,other] : [target];
  const keys = [on,off,...missing];
  const queued = mode==="saved" || mode==="receipt";
  let manual=false, lists=0, job;
  function observation(key,value) {
    return typeof value==="boolean" ? {key,liked:value,fresh:true,observedAt:Date.now()} : {key};
  }
  function relay({op,request:q,id,ids,wakeQueued}) {
    if (op==="jobs" || op==="job") {
      assert.ok(job);
      assert.deepEqual(ids || [id],[job.id]);
      if (wakeQueued) {
        assert.equal(manual,true);
        assert.equal(mode,"receipt");
        wakes.push(job.id);
        job={...job,status:"done",result:{states:[observation(target,liked)]}};
      }
      return op==="jobs" ? {ok:true,jobs:[job]} : job;
    }
    // Reject writes and any attempt to fetch magazines, history or images.
    assert.equal(q.action,"status");
    if (!q.articles?.length) {
      assert.equal(q.creator,creator);
      assert.equal(op,"read");
      return {ok:true,result:{following:false},updatedAt:new Date().toISOString()};
    }
    if (op==="enqueue") {
      if (manual) assert.equal(mode,"unknown","recheck must not duplicate a queued request");
      assert.deepEqual(q.fields,["liked"]);
      assert.deepEqual(q.articles,missing);
      enqueues.push({id,manual});
      job=queued ? {ok:true,id,status:"queued"} :
        {ok:true,id,status:"done",result:{states:[observation(target,manual?liked:undefined)]}};
      return job;
    }
    assert.ok(op==="read" || op==="snapshot");
    assert.deepEqual(q.articles,[target]);
    assert.deepEqual(q.fields,["liked"]);
    reads.push({manual,key:target});
    // An expired OFF cannot resolve a pending status. The same job will
    // deliver the real ON when the user asks to check this card.
    const row=manual && mode==="receipt"
      ? {key:target,liked:false,fresh:false,observedAt:Date.now()-600000}
      : observation(target,manual && mode==="saved" ? liked : undefined);
    return {ok:true,result:{states:[row]},updatedAt:new Date(row.observedAt??Date.now()).toISOString()};
  }
  const headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"POST,OPTIONS"};
  await context.route("**/*",async route=>{
    const req=route.request(), url=new URL(req.url());
    try {
      if (url.href===base) return route.fulfill({contentType:"text/html",body:
        '<meta name="viewport" content="width=device-width, initial-scale=1"><style>'+bundle(".css")+'</style><div id="root"></div><script src="/fixture.js"></script>'});
      if (url.href===base+"fixture.js") return route.fulfill({contentType:"text/javascript",body:bundle(".js")});
      if (req.method()==="OPTIONS") return route.fulfill({status:204,headers});
      if (url.pathname.endsWith("/insight-owner-actions")) return route.fulfill({headers,json:relay(req.postDataJSON())});
      if (url.pathname.endsWith("/insight-owner-patrol")) {
        assert.equal(manual,false,"a one-card check must not reload the list");
        assert.deepEqual(req.postDataJSON(),{action:"list",creator,page:1,likeCheck:mode==="bridge"?"device":"cloud"});
        lists++;
        return route.fulfill({headers,json:{ok:true,page:1,pages:1,hasMore:false,checkedAt:new Date().toISOString(),
          articles:keys.map(key=>({key,author:creator,title:key,url:"https://note.com/"+creator+"/n/"+key})),
          ownerStatus:{states:[observation(on,true),observation(off,false),...missing.map(key=>({key}))]}}});
      }
      throw Error("unexpected request "+url.pathname);
    } catch(error) { errors.push(error.message); return route.abort(); }
  });
  page.on("pageerror",error=>errors.push(error.message));
  const press=el=>touch ? el.tap() : el.click();
  const open=()=>press(page.getByRole("button",{name:creator+"の記事と操作",exact:true}));
  const card=key=>page.locator('article[data-owner-status-key="'+key+'"]');
  async function expectState(key,text,pressed) {
    await card(key).locator(".insight-like-state").filter({hasText:text}).waitFor();
    const button=card(key).locator("button[aria-pressed]");
    assert.equal(await button.getAttribute("aria-pressed"),pressed);
    if (pressed==="mixed") assert.notEqual(await button.locator("i").getAttribute("data-state"),"off");
  }
  try {
    await page.goto(base);
    if (mode==="bridge") await page.evaluate(key=>{
      document.documentElement.setAttribute("data-insight-owner-bridge","notification");
      window.direct=[];
      document.addEventListener("insight-owner-bundled-request",event=>{
        const q=JSON.parse(event.detail);
        const probe=q.action==="probe";
        if (!probe) window.direct.push([q.action,q.articles,q.fields]);
        const result=probe ? {installed:true,version:"1.5.6"} :
          {states:[window.manual ? {key,liked:true,fresh:true,observedAt:Date.now()} : {key}]};
        document.dispatchEvent(new CustomEvent("insight-owner-bundled-response",{detail:JSON.stringify({
          type:"insight-owner-bundled-response",id:q.id,ok:true,result
        })}));
      });
    },target);
    await open();
    if (queued) {
      await page.waitForFunction(()=>window.pending().some(r=>r.acknowledged && r.action==="status"));
      await page.reload();
      await page.reload();
      await open();
      assert.deepEqual(await page.evaluate(()=>window.pending().map(r=>r.jobId)),[job.id]);
    }
    await expectState(on,"スキ済み","true");
    await expectState(off,"未スキ","false");
    await expectState(target,queued?"連携端末待ち":"未確認","mixed");
    const first=await page.evaluate(()=>window.first);
    assert.deepEqual(first[on],["スキ済み","true","on"]);
    assert.deepEqual(first[off],["未スキ","false","off"]);
    assert.equal(first[target][1],"mixed");
    assert.deepEqual(enqueues.map(r=>r.manual),mode==="bridge"?[]:[false]);
    const lookup=card(target).locator(".insight-like-lookup");
    assert.equal((await lookup.innerText()).trim(),"スキ状態を確認");
    manual=true;
    await page.evaluate(()=>{window.manual=true;});
    await press(lookup);
    await expectState(target,liked?"スキ済み":"未スキ",String(liked));
    if (mode==="saved") await expectState(other,"連携端末待ち","mixed");
    if (mode==="bridge") {
      const query=["status",[target],["liked"]];
      assert.deepEqual(await page.evaluate(()=>window.direct),[query,query]);
    } else if (queued) {
      assert.deepEqual(reads.filter(r=>r.manual),[{manual:true,key:target}]);
      assert.deepEqual(wakes,mode==="receipt"?[job.id]:[]);
    }
    await expectState(on,"スキ済み","true");
    await expectState(off,"未スキ","false");
    assert.equal(lists,queued?2:1);
    assert.equal(enqueues.filter(r=>r.manual).length,mode==="unknown"?1:0);
    assert.deepEqual(errors,[]);
    console.log(creator,mode,"first ON/OFF, target",queued?"waiting":"unknown",
      "→",liked?"ON":"OFF","snapshot reads",reads.length,"status enqueues",enqueues.length,
      "existing job wakes",wakes.length,"direct status calls",await page.evaluate(()=>window.direct?.length || 0),"writes 0");
  } catch(error) {
    console.error(creator,{errors,reads,enqueues,wakes,lists},await page.locator("body").innerText());
    throw error;
  } finally {await context.close();}
}

(async()=>{
  assert.ok(["chrome","msedge"].includes(channel));
  const bundle=await assets();
  const executablePath=process.env.OWNER_TEST_CHROMIUM;
  const browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:{channel})});
  try {
    console.log(executablePath || channel,browser.version(),touch?"mobile emulation":"desktop");
    for (const test of cases) await exercise(browser,bundle,test);
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
