// Run with the same playwright-core, esbuild and OWNER_TEST_CHROMIUM as the
// other owner-gallery browser fixtures. Network requests never leave the test.
const assert = require("node:assert/strict");
const {build} = require("esbuild");
const {chromium, devices} = require("playwright-core");
const root = "https://gallery.test/";
const key = (prefix,n) => prefix+n.toString(16).padStart(12,"0");
const [dest,other] = [101,102].map(n=>key("m",n));
const catalog = [dest,other].map((key,i)=>({key,title:i?"Other":"Selected",editable:true,owned:true}));
const authors = ["open","closed","switched","neighbour","remove","unknown","failed","recover","away","legacy"];
const articles = Object.fromEntries(authors.map((author,n)=>[author,key("n",1000+n)]));

async function assets() {
  const bundle=await build({stdin:{loader:"tsx",resolveDir:process.cwd(),contents:`
    import {createRoot} from "react-dom/client";
    import {OwnerNoteActions,OwnerNoteActionProvider} from "./src/owner-note-actions";
    import {OwnerDelivery} from "./src/owner-note-delivery";
    import {ownerDeliveryTimings} from "./src/owner-note-remote";
    import {savedInsightViewKey} from "./src/insight-saved-view";
    import {ACTIVE_ACCOUNT_KEY,INSIGHT_TOKEN_KEY} from "./src/insight-account-store";
    const token=sessionStorage.getItem("test-login")||"fixture";
    localStorage.setItem(ACTIVE_ACCOUNT_KEY,"ss_yr");
    localStorage.setItem(INSIGHT_TOKEN_KEY,token);
    window.timings=()=>ownerDeliveryTimings(token);
    window.reviewKey=savedInsightViewKey("owner-write-review",{account:"ss_yr",token});
    window.paints={}; window.received={};
    window.addEventListener("insight-owner-sync",e=>{window.received[e.detail.jobId]=performance.now()});
    new MutationObserver(()=>{
      for(const card of document.querySelectorAll("[data-owner-status-key]")){
        const log=window.paints[card.dataset.ownerStatusKey]??={};
        const lamp=card.querySelector('button[aria-label="マガジン一覧"] i');
        log.first??=lamp?.dataset.state??"missing";
        if(lamp?.dataset.state==="on")log.litAt??=performance.now();
        const row=card.querySelector('input[value="${dest}"]');
        if(row)log.picker??=row.getAttribute("aria-description");
      }
    }).observe(document.body,{subtree:true,childList:true,attributes:true});
    createRoot(document.querySelector("#root")).render(<OwnerNoteActionProvider token={token}>
      <OwnerDelivery token={token}/>
      {${JSON.stringify(authors)}.map(author=><OwnerNoteActions key={author} creator={author}
        creatorName={author}>{author}</OwnerNoteActions>)}
    </OwnerNoteActionProvider>);`},write:false,bundle:true,outdir:"fixture",jsx:"automatic",
    define:{"process.env.NODE_ENV":'"production"'}});
  return ext=>bundle.outputFiles.find(f=>f.path.endsWith(ext)).text;
}

async function exercise(browser,bundle,touch) {
  const context=await browser.newContext({serviceWorkers:"block",
    ...(touch?devices["Pixel 7"]:{viewport:{width:1280,height:860}})});
  const writes=[], reads=[], checks=[], errors=[], jobs=new Map(), views=[];
  const old=Date.now()-45000, previous=article=>article===articles.remove;
  const snapshot=article=>({key:article,liked:true,fresh:true,observedAt:old,added:previous(article)});
  const rows=article=>catalog.map(m=>({...m,added:previous(article)&&m.key===dest}));
  function relay({op,request:q,id,ids,article,magazine,since}) {
    if(op==="membership-recovery")return {ok:true,targets:[]};
    if(op==="job")return jobs.get(id);
    if(op==="jobs")return {ok:true,jobs:ids.map(id=>jobs.get(id))};
    if(op==="membership"){
      checks.push(article);
      assert.equal(magazine,dest);
      assert.ok([articles.recover,articles.away,articles.unknown,articles.legacy].includes(article));
      assert.ok(Number.isFinite(since));
      return {ok:true,article,magazine,...(article===articles.unknown?{}:{added:true,observedAt:Date.now()})};
    }
    if(op==="enqueue" && q.action==="magazine-batch") {
      assert.ok(!jobs.has(id),"no write retry");
      writes.push({id,...q});
      jobs.set(id,{ok:true,id,status:"queued"});
      return jobs.get(id);
    }
    reads.push({op,...q});
    const saved=result=>({ok:true,result,updatedAt:new Date(old).toISOString()});
    if(op==="read" && q.action==="status")
      return saved({following:false,states:(q.articles||[]).map(snapshot)});
    if(op==="read" && q.action==="catalog")return saved({magazines:catalog});
    if(op==="read" && q.action==="magazines")
      return saved({added:previous(q.article),magazines:rows(q.article),observedAt:old});
    throw new Error("unexpected request "+JSON.stringify({op,q}));
  }
  const headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"POST,OPTIONS"};
  await context.routeWebSocket("**/*",ws=>{errors.push("unexpected websocket");ws.close();});
  await context.route("**/*",async route=>{
    const req=route.request(),url=new URL(req.url());
    try {
      if(url.href===root)return route.fulfill({contentType:"text/html",body:
        '<meta name="viewport" content="width=device-width,initial-scale=1"><style>'+bundle(".css")+'</style><div id="root"></div><script src="/bundle.js"></script>'});
      if(url.href===root+"bundle.js")return route.fulfill({contentType:"text/javascript",body:bundle(".js")});
      if(req.method()==="OPTIONS")return route.fulfill({headers,status:204});
      const body=req.postDataJSON();
      if(url.pathname.endsWith("/insight-owner-actions"))return route.fulfill({headers,json:relay(body)});
      if(url.pathname.endsWith("/insight-owner-patrol")){
        const {creator,action}=body,article=articles[creator];
        assert.ok(article);assert.equal(action,"list");
        views.push(creator);
        return route.fulfill({headers,json:{ok:true,page:1,pages:1,hasMore:false,checkedAt:new Date().toISOString(),
          articles:[{key:article,title:creator,author:creator,url:"https://note.com/"+creator+"/n/"+article}],
          ownerStatus:{states:[snapshot(article)]}}});
      }
      throw Error("unexpected resource "+url.pathname);
    } catch(error){errors.push(error.message);return route.abort();}
  });
  const page=await context.newPage();
  page.on("pageerror",e=>errors.push(e.message));
  page.setDefaultTimeout(4000);
  const press=loc=>touch?loc.tap():loc.click();
  const button=name=>page.getByRole("button",{name,exact:true});
  const click=name=>press(button(name));
  const lamp=()=>button("マガジン一覧").locator("i").getAttribute("data-state");
  const chosen=page.locator('input[value="'+dest+'"]');
  const frames=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
  const close=()=>click("閉じる");
  let opens=0,pickers=0;
  async function open(name){
    opens++;
    await page.evaluate(()=>{window.paints={};});
    await click(name+"の記事と操作");
    await button("スキ済み").waitFor();
    await button("マガジン一覧").waitFor();
  }
  async function picker(){
    pickers++;
    await click("マガジン一覧");
    await chosen.waitFor();
  }
  async function send(name){
    await open(name);await picker();
    const article=articles[name], adding=!previous(article);
    await page.locator('input[value="'+dest+'"][aria-description="'+(adding?"未追加":"追加済み")+'"]').waitFor();
    await press(chosen);
    await click(adding?"このマガジンに追加":"このマガジンから外す");
    if(!adding)await click("外す");
    await page.locator('button[aria-label="マガジン一覧"][data-syncing="true"]').waitFor();
    const write=writes.at(-1);
    assert.equal(write?.article,article);
    assert.deepEqual(write.changes,[{magazine:dest,added:adding}]);
    assert.equal(await chosen.isDisabled(),true);
    return write;
  }
  async function finish(write,how="verified"){
    const {id,changes}=write;
    const date=new Date().toISOString();
    const timing={acceptedAt:date,firstClaimedAt:date,finishedAt:date};
    const result={observedAt:Date.now(),changes:changes.map(m=>({...m,verified:how==="verified"})),
      ...(how==="verified"?{added:changes[0].added}:{})};
    jobs.set(id,how==="failed"?{ok:true,id,status:"failed",error:"Fixture failure",timing}:
      {ok:true,id,status:"done",result,timing});
    await page.evaluate(id=>document.dispatchEvent(new CustomEvent("insight-owner-job-updated",
      {detail:JSON.stringify({id})})),id);
    await page.waitForFunction(id=>!!window.received[id],id);
    await frames();
  }
  async function checkTiming({id},shown){
    const timing=await page.evaluate(id=>window.timings().find(row=>row.jobId===id),id);
    assert.equal(timing.firstClaimedAt,jobs.get(id).timing.firstClaimedAt);
    assert.ok(Number.isFinite(timing.receivedAt)&&timing.receiptAppliedAt>=timing.receivedAt);
    if(shown)assert.ok(timing.cardCommittedAt>=timing.receiptAppliedAt,"visible card recorded after receipt");
    else assert.equal(timing.cardCommittedAt,undefined,"receiving with an unmounted card is not display");
  }
  async function check(name,first=true){
    const state=name==="remove"?"off":"on",membership=name==="remove"?"未追加":"追加済み";
    if(first){await open(name);await picker();}
    await frames();
    const initial=await page.evaluate(key=>window.paints[key],articles[name]);
    const observed=[await lamp(),await chosen.getAttribute("aria-description")];
    if(first)observed.push(initial.first,initial.picker);
    const expected=[state,membership];
    if(first)expected.push(...expected);
    if(JSON.stringify(observed)!==JSON.stringify(expected))errors.push({name,observed,expected});
    await page.locator('input[value="'+other+'"][aria-description="未追加"]').waitFor();
  }
  try{
    await page.goto(root);
    const live=await send("open");
    await finish(live);await check("open",false);
    await checkTiming(live,true);
    const renderMs=await page.evaluate(({id,article})=>window.paints[article].litAt-window.received[id],live);
    assert.ok(Number.isFinite(renderMs)&&renderMs>=0,"the lamp turned on after receipt while still mounted");
    // The same card receives a late read that started before the confirmed write.
    await page.evaluate(({article,old,magazines})=>window.dispatchEvent(new CustomEvent("insight-owner-sync",
      {detail:{jobId:"older",action:"magazines",article,requestedAt:old,result:{added:false,magazines}}})),
      {article:live.article,old,magazines:rows(live.article)});
    await check("open",false);
    await page.evaluate(({article,dest,old})=>{
      const changes=[{magazine:dest,added:false}];
      window.dispatchEvent(new CustomEvent("insight-owner-sync",{detail:{
        jobId:"older-removal",action:"magazine-batch",article,requestedAt:old,changes,
        result:{added:false,observedAt:old,changes:[{...changes[0],verified:true}]}
      }}));
    },{article:live.article,dest,old});
    await check("open",false);await close();
    const closed=await send("closed");
    await close();await finish(closed);await checkTiming(closed,false);
    await check("closed");await checkTiming(closed,true);await close();
    const switched=await send("switched");
    await close();await open("neighbour");await finish(switched);
    await checkTiming(switched,false);
    assert.equal(await lamp(),"off","no cross-article update");
    await close();await check("switched");await checkTiming(switched,true);await close();
    const removal=await send("remove");
    await close();await finish(removal);await check("remove");await close();
    // All preceding checks ran without reloading. Test durable per-article
    // state separately with stale server rows and a different last picker.
    await page.reload();await check("closed");await close();await check("remove");await close();
    await page.evaluate(()=>sessionStorage.setItem("test-login","different-session"));
    await page.reload();await open("closed");
    assert.equal(await lamp(),"off","a different session cannot inherit the previous owner's override");
    await close();
    await page.evaluate(()=>sessionStorage.removeItem("test-login"));
    await page.reload();await check("closed");await close();
    // A read of this destination alone can retire an uncertain result. Neither
    // an expanded picker nor a mounted article is required to receive it.
    const recovered=await send("recover");
    await finish(recovered,"unknown");
    await page.locator('input[value="'+dest+'"][aria-description="追加済み"]').waitFor();
    await check("recover",false);
    assert.equal(await page.locator(".insight-owner-review").count(),0);
    assert.equal(await chosen.isChecked(),false,"a resolved addition must not select it for removal");
    assert.equal(await chosen.isDisabled(),false);
    assert.doesNotMatch(await page.locator("dialog").textContent(),/要確認|反映未確認|再確認が必要/);
    assert.equal(await button("追加状況を再確認").count(),0);
    await close();
    const away=await send("away");
    await close();await open("neighbour");await finish(away,"unknown");
    await page.waitForFunction(()=>!document.querySelector(".insight-owner-review"));
    assert.equal(await lamp(),"off");
    await close();await check("away");await close();
    const unknown=await send("unknown");
    await finish(unknown,"unknown");
    await checkTiming(unknown,false);
    assert.equal(await chosen.getAttribute("aria-description"),"要確認");
    assert.equal(await lamp(),"unknown");
    assert.equal(await chosen.isDisabled(),true);
    await close();
    const failed=await send("failed");
    await finish(failed,"failed");await close();
    const reviews=await page.locator(".insight-owner-review").textContent();
    assert.match(reviews,/unknown.*?未確認/);
    assert.match(reviews,/failed.*?失敗/);
    // Upgrade from an unresolved review without jobId or the new checked flag.
    // Reload twice to catch accidental polling or repeated startup checks.
    await page.evaluate(({article,magazine})=>{
      const rows=JSON.parse(localStorage.getItem(window.reviewKey));
      rows.push({article,magazine,at:Date.now(),title:"legacy",state:"unknown",wanted:true});
      localStorage.setItem(window.reviewKey,JSON.stringify(rows));
    },{article:articles.legacy,magazine:dest});
    await page.reload();
    await page.waitForFunction(()=>document.querySelector(".insight-owner-review")?.children.length===2);
    await check("legacy");await close();
    await page.reload();await check("legacy");await close();
    assert.equal(writes.length,8);
    assert.deepEqual(checks,[articles.recover,articles.away,articles.unknown,articles.legacy],
      "one targeted read per uncertain change, including the pre-upgrade review");
    assert.equal(views.length,opens,"no implicit article reload");
    const full=reads.filter(r=>r.action==="magazines"&&!r.magazine);
    assert.ok(full.length<=pickers,"no full membership scans outside the picker");
    console.log(touch?"touch":"desktop",{writes:writes.length,opens,pickers,full:full.length,
      targeted:checks.length,receiptToLampMs:Math.round(renderMs),errors});
    assert.deepEqual(errors,[]);
  }catch(error){console.error({checks,errors,views});throw error;}
  finally{await context.close();}
}

(async()=>{
  const bundle=await assets();
  const executablePath=process.env.OWNER_TEST_CHROMIUM;
  const browser=await chromium.launch(executablePath?{executablePath}:{channel:process.env.BROWSER_CHANNEL||"chrome"});
  try{for(const touch of [false,true])await exercise(browser,bundle,touch);}
  finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
