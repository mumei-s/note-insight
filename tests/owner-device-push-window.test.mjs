import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ownerPushWindow} from '../supabase/functions/insight-owner-actions/wake.ts';
test('30 inserted writes, one isolate: wake checks share the same eight-second window, no dropped IDs',async t=>{
  let now=0;const timers=[],checks=[];
  const schedule=ownerPushWindow(async ids=>{checks.push(ids);},()=>new Promise(resolve=>timers.push({at:now+8000,resolve})));
  async function advance(to){
    while(timers.length&&timers[0].at<=to){now=timers[0].at;timers.shift().resolve();await new Promise(resolve=>setImmediate(resolve));}
    now=to;
  }
  const jobs=Array.from({length:30},(_,i)=>'job-'+i);
  for(const [i,id] of jobs.entries()){await advance(i*4000);void schedule(id);}
  await advance(128000);
  assert.deepEqual(checks.flat(),jobs);
  assert.equal(checks.length,15);
  t.diagnostic('supplied 30 write IDs; prior push due RPCs 30, grouped RPCs '+checks.length+' (one isolate; simulated 4s spacing)');
});
test('bounded groups retain all accepted IDs when more than 40 writes arrive together',async()=>{
  let releases=[];const checks=[];
  const schedule=ownerPushWindow(async ids=>{checks.push(ids);},()=>new Promise(resolve=>releases.push(resolve)));
  const tasks=Array.from({length:85},(_,i)=>schedule('job-'+i));
  for(const resolve of releases)resolve();
  await Promise.all(tasks);assert.deepEqual(checks.map(c=>c.length),[40,40,5]);
  assert.equal(new Set(checks.flat()).size,85);
});
