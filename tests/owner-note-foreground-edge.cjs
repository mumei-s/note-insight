// Dedicated local fixture. Run in the isolated Edge CI runner; never calls note
// or Supabase and never uses real account credentials or real pending IDs.
const assert=require('node:assert/strict');
const { chromium }=require('playwright-core');
const { readFileSync }=require('node:fs');
const { execFileSync }=require('node:child_process');
const { setTimeout:delay }=require('node:timers/promises');
const source=readFileSync('public/insight-owner-device-v1.js','utf8');
const base=execFileSync('git',['show','32f254de9f18e413c90e815039bbd29aead0a8b7:public/insight-owner-device-v1.js'],{encoding:'utf8'});
const origin='https://fixture.invalid';
const lockName='insight-owner-cloud-device-v1';
async function run(browser,variant,mode) {
  const context=await browser.newContext();
  await context.route('**/*',route=>route.request().url().startsWith(origin+'/')?
    route.fulfill({contentType:'text/html',body:'<!doctype html><html><body>Isolated fixture</body></html>'}):route.abort());
  let worker,holder;
  const rows=[],mutations=[],rpcCalls=[];
  const now=()=>performance.now();
  try {
    async function start(){
      worker=await context.newPage();
      await worker.exposeFunction('fixtureRpc',async b=>{
        rpcCalls.push(b.op);
        if(b.op==='claim'){
          const row=rows.find(r=>r.status==='queued');
          if(!row)return {job:null,wake:{}};
          if(mode==='closed-return')assert.equal(b.writesOnly,true);
          row.status='running';row.claimedAt=now();return {job:{id:row.id,lease:row.lease,request:row.request},wake:{}};
        }
        if(b.op==='renew')return {};
        assert.equal(b.op,'finish');
        const row=rows.find(r=>r.id===b.id);assert.equal(row.status,'running');assert.equal(row.lease,b.lease);
        row.status='done';row.finishedAt=now();row.result=b.result;return {};
      });
      await worker.exposeFunction('fixtureMutation',q=>{mutations.push(q);return null;});
      await worker.goto(origin+'/worker');
      await worker.addScriptTag({content:variant==='before'?base:source});
      await worker.evaluate(()=>{
        window.InsightOwnerWake={listen(_event,callback){window.fixtureWake=callback;return {update(){},stop(){},connected:()=>true};}};
        window.fixtureEngine=window.InsightOwnerDevice.start({
          prefetch:false,batchMagazines:true,async token(){return 'fixture-worker';},async ready(){},
          rpc:(_key,body)=>window.fixtureRpc(body),
          async act(q,current,authorize){await current();await authorize();await window.fixtureMutation(q);
            await new Promise(r=>setTimeout(r,25));
            return q.action==='like'?{verified:true,already:false}:{changes:q.changes.map(c=>({...c,verified:true})),added:true};}
        });
      });
      await worker.bringToFront();
    }
    if(mode==='open'){await start();await delay(150);}
    else {
      // A separate real tab owns the actual origin-scoped Web Lock. No worker
      // exists during submission; reopening must not steal that lock.
      holder=await context.newPage();await holder.goto(origin+'/lock');
      await holder.evaluate(name=>new Promise(ready=>navigator.locks.request(name,()=>new Promise(resolve=>{window.releaseFixtureLock=resolve;ready();}))),lockName);
      const held=await holder.evaluate(()=>navigator.locks.query());
      assert.ok(held.held.some(l=>l.name===lockName));
    }
    const submit=(id,request)=>rows.push({id,lease:'lease-'+id,request,status:'queued',acceptedAt:now()});
    submit('fixture-like',{action:'like',article:'n000000000001'});
    submit('fixture-magazine',{action:'magazine-batch',article:'n000000000001',changes:[{magazine:'m000000000001',added:true}]});
    if(mode==='closed-return'){await delay(100);assert.equal(mutations.length,0);await start();}
    let resumedAt=now();
    await worker.evaluate(()=>{
      // Exercise the documented lifecycle wake directly even on headless Edge.
      window.dispatchEvent(new Event('focus'));window.fixtureWake?.();
    });
    const deadline=now()+2000;
    while(rows.some(r=>r.status!=='done')&&now()<deadline)await delay(20);
    if(variant==='before'&&mode==='closed-return'){
      assert.deepEqual(rows.map(r=>r.status),['queued','queued']);assert.equal(mutations.length,0);
      console.log(JSON.stringify({variant,mode,claimed:0,observationMs:2000}));
      return;
    }
    assert.deepEqual(rows.map(r=>r.status),['done','done']);
    assert.deepEqual(mutations.map(q=>q.action).sort(),['like','magazine-batch']);
    assert.ok(rows[0].result.verified);assert.equal(rows[1].result.changes[0].verified,true);
    assert.ok(!rpcCalls.includes('publish')&&!rpcCalls.includes('enqueue'));
    console.log(JSON.stringify({variant,mode,measurements:rows.map(r=>({action:r.request.action,
      acceptanceToClaimMs:Math.round(r.claimedAt-r.acceptedAt),
      resumeToClaimMs:mode==='closed-return'?Math.max(0,Math.round(r.claimedAt-resumedAt)):null,
      claimToFinishMs:Math.round(r.finishedAt-r.claimedAt)}))}));
  } finally {
    await worker?.evaluate(()=>window.fixtureEngine?.stop()).catch(()=>{});
    await holder?.evaluate(()=>window.releaseFixtureLock?.()).catch(()=>{});
    await context.close();
  }
}
(async()=>{const browser=await chromium.launch({headless:true,channel:'msedge'});
try{for(const variant of ['before','after'])for(const mode of ['open','closed-return'])await run(browser,variant,mode);}
finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
