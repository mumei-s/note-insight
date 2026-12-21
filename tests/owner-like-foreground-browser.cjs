// Real same-origin tabs, isolated in-memory receipts. No production traffic.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {execFileSync}=require('node:child_process');
const {chromium}=require('playwright-core');
const path='public/insight-owner-device-v1.js';
const base=process.env.OWNER_TEST_BASE ? readFileSync(process.env.OWNER_TEST_BASE,'utf8') :
  execFileSync('git',['show','658c38877751781d4e0541d188c516594f9bb9a3:'+path],{encoding:'utf8'});
const source=readFileSync(path,'utf8');
const channel=process.env.BROWSER_CHANNEL || 'chrome';
const executablePath=process.env.OWNER_TEST_CHROMIUM;
const origin='https://fixture.invalid';
const lockName='insight-owner-cloud-device-v1';

async function run(browser,variant,locked){
  const context=await browser.newContext({serviceWorkers:'block'});
  const blocked=[];
  await context.route('**/*',route=>{
    const url=route.request().url();
    if(url===origin+'/worker'||url===origin+'/holder')
      return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Isolated check</title>'});
    blocked.push(url);
    return route.abort();
  });
  try {
    if(locked){
      const holder=await context.newPage();
      await holder.goto(origin+'/holder');
      await holder.evaluate(name=>new Promise(ready=>{
        navigator.locks.request(name,()=>new Promise(release=>{window.release=release;ready();}));
      }),lockName);
    }
    const worker=await context.newPage();
    await worker.goto(origin+'/worker');
    await worker.bringToFront();
    assert.equal(await worker.evaluate(()=>document.visibilityState),'visible');
    const held=()=>worker.evaluate(async name=>(await navigator.locks.query()).held.find(l=>l.name===name)?.clientId,lockName);
    const originalHolder=await held();
    assert.equal(!!originalHolder,locked);
    await worker.addScriptTag({content:variant==='before'?base:source});
    const expected=['n000000000001','n000000000002'].map(key=>({action:'status',articles:[key],fields:['liked']}));
    const stalled=locked && variant==='before';
    const result=await worker.evaluate(async({expected,stalled})=>{
      const calls=[],reads=[],finished=[],unexpected=[];
      const queue=expected.map((request,i)=>({id:'check-'+i,lease:'lease-'+i,request}));
      const start=performance.now();
      const engine=window.InsightOwnerDevice.start({
        prefetch:false,async token(){return 'fixture';},async ready(){},
        async rpc(_token,b){
          calls.push(b);
          if(b.op==='claim')return {job:b.writesOnly?null:queue.shift()};
          if(b.op==='finish')finished.push(b);
          else unexpected.push(b.op);
          return {};
        },
        async act(q,current){
          reads.push(q);
          await current();
          if(q.action!=='status'){unexpected.push(q.action);return {};}
          const key=q.articles[0];
          return {states:[{key,liked:key===expected[0].articles[0]}]};
        }
      });
      window.dispatchEvent(new Event('focus'));
      while(performance.now()-start<2000 && (stalled||finished.length<expected.length))
        await new Promise(r=>setTimeout(r,20));
      engine.stop();
      return {calls,reads,finished,unexpected,elapsedMs:Math.round(performance.now()-start)};
    },{expected,stalled});
    assert.deepEqual(blocked,[]);
    assert.deepEqual(result.unexpected,[]);
    const claims=result.calls.filter(c=>c.op==='claim');
    assert.ok(claims.length,'the foreground worker contacted its queue');
    if(locked)assert.equal(await held(),originalHolder,'the original tab still owns the Web Lock');
    if(stalled)assert.ok(claims.every(c=>c.writesOnly===true));
    assert.deepEqual(result.reads,stalled?[]:expected);
    assert.deepEqual(result.finished.map(b=>[b.id,b.lease,b.result]),stalled?[]:expected.map((q,i)=>
      ['check-'+i,'lease-'+i,{states:[{key:q.articles[0],liked:i===0}]}]));
    console.log(JSON.stringify({channel:executablePath?'local-chromium':channel,variant,locked,
      liked:result.finished.map(b=>b.result.states[0].liked),elapsedMs:result.elapsedMs}));
  } finally {await context.close();}
}
(async()=>{
  const browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:{channel})});
  try {for(const variant of ['before','after'])for(const locked of [false,true])await run(browser,variant,locked);}
  finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
