import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import vm from 'node:vm';
const script=readFileSync(new URL('../public/insight-owner-device-v1.js',import.meta.url),'utf8');
const epoch=Date.UTC(2026,11,27,1,37);
const article=i=>'n'+i.toString(16).padStart(12,'0');
const magazine=i=>'m'+i.toString(16).padStart(12,'0');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const fail=()=>Object.assign(Error('old lease'),{status:409});

// No external network. The timer queue models delays, freezes and independently
// scheduled operations; HTTP body bytes include the same synthetic request and
// response JSON in each run (not TLS, compression, header or socket bytes).
function scenario(source,enhanced=source===script) {
  let now=epoch,seq=0,leaseSeq=0;
  const tasks=new Map(),queue=[],calls=[],notes=[],committed=new Set(),duplicates=[];
  const contextGroup=[];
  const record=(kind,request,response)=>calls.push({kind,op:request.op,empty:request.op==='claim'&&!response.job,
    bytes:Buffer.byteLength(JSON.stringify(request))+Buffer.byteLength(JSON.stringify(response)),at:now});
  function schedule(fn,ms,owner,interval=0) {
    const id=++seq;tasks.set(id,{id,at:now+ms,fn,owner,interval});return id;
  }
  function start(visibility='visible') {
    const window=new EventTarget(),document=Object.assign(new EventTarget(),{visibilityState:visibility});
    const tab={window,document,closed:false,paused:false};
    const Clock=class extends Date{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}};
    const context=vm.createContext({window,document,Date:Clock,
      setTimeout:(fn,ms)=>schedule(fn,ms,tab),clearTimeout:id=>tasks.delete(id),
      setInterval:(fn,ms)=>schedule(fn,ms,tab,ms),clearInterval:id=>tasks.delete(id)});
    vm.runInContext(source,context);
    let hold;
    const waiting=()=>new Promise(resolve=>{hold=resolve;});
    const rpc=async(_token,body)=>{
      let res={ok:true};
      if(body.op==='claim') {
        const job=queue.find(j=>j.status!=='done' && (j.status==='queued'||j.until<=now) &&
          !queue.some(other=>other!==j&&other.status==='running'&&other.until>now&&other.request.article===j.request.article));
        if(job){
          const reclaimed=job.claims>0;
          job.status='running';job.until=now+90000;job.lease='l'+(++leaseSeq);job.claims++;
          job.first??=now;job.last=now;
          res.job={id:job.id,request:job.request,lease:job.lease,...(enhanced&&reclaimed?{reclaimed:true}:{}),
            ...(enhanced&&!queue.some(other=>other!==job&&other.status!=='done')?{queueEmpty:true}:{})};
        } else res.job=null;
      } else {
        const j=queue.find(x=>x.id===body.id);
        if(!j||j.lease!==body.lease||j.until<=now||!(j.status==='running'||j.status==='done'&&body.op==='finish')){
          record('worker',body,{ok:false,error:'LEASE_LOST'});throw fail();
        }
        if(body.op==='renew')j.until=now+90000;
        if(body.op==='release'){j.status='queued';j.lease=null;j.until=0;}
        if(body.op==='finish'){j.status='done';j.finish=now;j.error=body.error;}
      }
      record('worker',body,res);return res;
    };
    tab.engine=context.InsightOwnerDevice.start({reactive:true,prefetch:false,batchMagazines:true,
      token:async()=> 'worker',ready:async()=>{},rpc,
      async act(q,current,authorize,_owned,reclaimed){
        const isLike=q.action==='like';
        const targets=isLike?[q.article]:q.changes.map(c=>q.article+'/'+c.magazine);
        let held=false;
        for(const target of targets) {
          await current();
          notes.push({method:'GET',target,reclaimed:!!reclaimed});
          record('note',{op:'read',target},{ok:true,changed:committed.has(target)});
          // Five selected batch jobs stop before the first mutation. If the
          // operation is reclaimed, the exact same target state is checked.
          if(!held && tab.holdBefore===q.article && !isLike){
            held=true;tab.entered=true;await waiting();
          }
          if(committed.has(target))continue;
          await authorize();await current();
          if(committed.has(target))duplicates.push(target);
          committed.add(target);
          notes.push({method:'POST',target});
          record('note',{op:'write',target},{ok:true});
          if(tab.holdAfter===q.article && isLike){tab.entered=true;await waiting();}
        }
        return isLike?{already:false}:{changes:q.changes.map(c=>({...c,verified:true}))};
      }
    });
    tab.unhold=()=>hold?.();
    tab.stop=()=>{tab.engine.stop();tab.closed=true;};
    contextGroup.push(tab);return tab;
  }
  async function advance(ms) {
    const end=now+ms;
    for(let n=0;n<100000;n++){
      const next=[...tasks.values()].filter(t=>!t.owner?.closed&&!t.owner?.paused&&t.at<=end).sort((a,b)=>a.at-b.at||a.id-b.id)[0];
      if(!next)break;
      now=Math.max(now,next.at);tasks.delete(next.id);
      if(next.interval)tasks.set(next.id,{...next,at:now+next.interval});
      next.fn();await flush();
    }
    now=end;await flush();
  }
  const submit=(id,req)=>{queue.push({id,request:req,created:now,status:'queued',claims:0});};
  return {start,advance,submit,queue,calls,notes,duplicates,committed,get now(){return now;},
    stats(){
      const complete=queue.filter(j=>j.status==='done'&&!j.error);
      const lat=complete.map(j=>j.finish-j.created);
      return {finished:complete.length,workerCalls:calls.filter(c=>c.kind==='worker').length,
        noteCalls:calls.filter(c=>c.kind==='note').length,emptyClaims:calls.filter(c=>c.empty).length,
        jsonBytes:calls.reduce((total,c)=>total+c.bytes,0),maxFinishMs:Math.max(...lat),
        meanFinishMs:Math.round(lat.reduce((a,b)=>a+b,0)/lat.length),reclaims:queue.reduce((sum,j)=>sum+Math.max(0,j.claims-1),0),duplicates:duplicates.length};
    },
    close(){for(const tab of contextGroup)tab.stop();}
  };
}
const like=i=>({action:'like',article:article(i)});
const batch=i=>({action:'magazine-batch',article:article(i),changes:[1,2].map(m=>({magazine:magazine(m),added:true}))});

test('late claim after lifecycle change releases the fenced lease without starting note work',async()=>{
  let resolveClaim;const calls=[],events=new EventTarget(),document=Object.assign(new EventTarget(),{visibilityState:'visible'});
  const realm=vm.createContext({document,window:events,setTimeout,clearTimeout,setInterval,clearInterval,Date});
  vm.runInContext(script,realm);
  const h=realm.InsightOwnerDevice.start({reactive:true,prefetch:false,token:async()=> 'worker',ready:async()=>{},
    rpc:async(_token,b)=>{calls.push(b);if(b.op==='claim')return new Promise(resolve=>{resolveClaim=resolve;});return {ok:true};},
    act:async()=>{assert.fail('late claim must not execute');}
  });
  h.wake();await flush();document.visibilityState='hidden';document.dispatchEvent(new Event('freeze'));
  resolveClaim({job:{id:'j',lease:'old',request:like(1)}});await flush();
  assert.deepEqual(calls.map(c=>c.op),['claim','release']);h.stop();
});

test('completed note response is finished with original lease even when receiver stops during the request',async()=>{
  const h=scenario(script);const tab=h.start();tab.holdAfter=article(1);
  h.submit('one',like(1));tab.engine.wake();await flush();assert.equal(tab.entered,true);
  tab.stop();tab.unhold();await flush();
  assert.equal(h.queue[0].status,'done');assert.equal(h.notes.filter(n=>n.method==='POST').length,1);
  assert.equal(h.calls.filter(c=>c.op==='finish').length,1);
  h.close();
});

test('stopped pre-write worker releases rather than holding a 90-second lease and cannot mutate after release',async()=>{
  const h=scenario(script);const tab=h.start();tab.holdBefore=article(1);
  h.submit('one',batch(1));tab.engine.wake();await flush();assert.equal(tab.entered,true);
  tab.stop();await flush();assert.equal(h.queue[0].status,'queued');assert.equal(h.calls.filter(c=>c.op==='release').length,1);
  const next=h.start();next.engine.wake();await flush();tab.unhold();await flush();
  assert.equal(h.queue[0].status,'done');assert.equal(h.notes.filter(n=>n.method==='POST').length,2);
  assert.equal(h.duplicates.length,0);h.close();
});

test('15 likes and 15 two-magazine groups: same 5 controlled stops, before/after traffic and delay',async t=>{
  let original;
  try { original=process.env.INSIGHT_BASELINE_DEVICE?readFileSync(process.env.INSIGHT_BASELINE_DEVICE,'utf8'):
    execFileSync('git',['show','a8bd3fc44bf5076a77203616f00bc2b566a21354:public/insight-owner-device-v1.js'],{encoding:'utf8',stdio:['ignore','pipe','ignore']});}
  catch {t.skip('baseline source unavailable');return;}
  async function run(source){
    const h=scenario(source);let tab=h.start();await h.advance(100);
    for(let i=1;i<=15;i++){
      h.submit('like-'+i,like(i));tab.engine.wake();await h.advance(500);
      if(i%3===0)tab.holdBefore=article(i);
      h.submit('batch-'+i,batch(i));tab.engine.wake();await h.advance(500);
      if(i%3===0){
        assert.equal(tab.entered,true);tab.stop();await flush();
        const old=tab;tab=h.start();await h.advance(100);tab.engine.wake();await h.advance(1000);
        old.unhold();await flush();
      }
      await h.advance(6500);
    }
    await h.advance(180000);const result=h.stats();h.close();return result;
  }
  const before=await run(original),after=await run(script);
  t.diagnostic(JSON.stringify({before,after}));
  assert.equal(before.finished,30);assert.equal(after.finished,30);
  assert.equal(before.duplicates,0);assert.equal(after.duplicates,0);
  assert.ok(after.maxFinishMs<before.maxFinishMs);
  assert.ok(after.workerCalls<=before.workerCalls,'no increased worker call count in the same stop scenario');
  assert.ok(after.jsonBytes<=before.jsonBytes,'no increased JSON body bytes in the same stop scenario');
});

test('queueEmpty stops trailing claim but a new wake still claims promptly',async()=>{
  const h=scenario(script),tab=h.start();
  h.submit('one',like(1));tab.engine.wake();await h.advance(1000);
  assert.equal(h.queue[0].status,'done');
  const count=h.calls.filter(c=>c.op==='claim').length;
  await h.advance(1000);assert.equal(h.calls.filter(c=>c.op==='claim').length,count);
  h.submit('two',like(2));tab.engine.wake();await flush();
  assert.equal(h.queue[1].status,'done');assert.equal(h.calls.filter(c=>c.op==='claim').length,count+1);
  h.close();
});
test('failed finish transport retries only the original receipt, not the note mutation',async()=>{
  let count=0,mutations=0;const posts=[],timers=new Map();let seq=0;
  const document=Object.assign(new EventTarget(),{visibilityState:'visible'}),window=new EventTarget();
  let now=epoch;
  const Clock=class extends Date{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}};
  const realm=vm.createContext({document,window,Date:Clock,setTimeout:(fn,ms)=>{timers.set(++seq,{fn,ms});return seq;},
    clearTimeout:id=>timers.delete(id),setInterval:()=>++seq,clearInterval:()=>{}});
  vm.runInContext(script,realm);
  const engine=realm.InsightOwnerDevice.start({reactive:true,prefetch:false,token:async()=> 'worker',ready:async()=>{},
    async rpc(_token,body){posts.push(structuredClone(body));
      if(body.op==='claim'){return {job:count?null:{id:'j',lease:'original',request:like(1),queueEmpty:true}};}
      if(body.op==='finish' && ++count===1)throw Error('receipt transport lost');
      return {ok:true};},
    async act(_q,current,authorize){await current();await authorize();mutations++;return {already:false};}
  });
  engine.wake();await flush();assert.equal(count,1);assert.equal(mutations,1);
  const retry=[...timers.entries()].find(([,v])=>v.ms===15000);assert.ok(retry);
  timers.delete(retry[0]);now+=15000;retry[1].fn();await flush();
  const finishes=posts.filter(p=>p.op==='finish');assert.equal(finishes.length,2);assert.deepEqual(finishes[0],finishes[1]);
  assert.equal(mutations,1);assert.equal(posts.filter(p=>p.op==='claim').length,1);engine.stop();
});
