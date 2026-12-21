import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const file = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const source = await file('supabase/functions/insight-owner-actions/wake.ts');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022 } });
const { ownerWake } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));
const key = () => crypto.subtle.generateKey({ name:'HMAC', hash:'SHA-256' }, false, ['sign']);

test('one authenticated query reads a bounded group of receipts from this owner session',async()=>{
  const base='supabase/functions/insight-owner-actions/';
  const asModule=async name=>ts.transpileModule(await file(base+name),{compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022
  }}).outputText;
  const [entry,protocol,push]=await Promise.all([asModule('index.ts'),asModule('protocol.ts'),asModule('push.ts')]);
  const pushExports={}; runInNewContext(push,{exports:pushExports,TextEncoder,URL,crypto,btoa});
  const exports={}; runInNewContext(protocol,{exports});
  const pending=crypto.randomUUID(),complete=crypto.randomUUID(),missing=crypto.randomUUID();
  let handler,reads=0;
  const acceptedAt=new Date(Date.now()-1000).toISOString(),claimedAt=new Date(Date.now()-500).toISOString(),noteAt=new Date(Date.now()-250).toISOString(),finishedAt=new Date().toISOString();
  const db={from(table){
    const query={select(){return query;},is(){return query;},gt(){return query;},not(){return query;},
      eq(field,value){
        if(table==='insight_owner_action_jobs'){assert.equal(field,'session_id');assert.equal(value,'this-session');}
        return query;
      },
      maybeSingle(){return {data:{id:'this-session',application_id:'active-owner'}};},
      in(field,ids){
        reads++;assert.equal(table,'insight_owner_action_jobs');assert.equal(field,'id');
        assert.deepEqual([...ids],[pending,complete,missing]);
        return {data:[{id:complete,status:'done',result:{liked:true,noteConfirmedAt:noteAt},created_at:acceptedAt,first_claimed_at:claimedAt,last_claimed_at:claimedAt,finished_at:finishedAt},
          {id:pending,status:'queued',result:null,created_at:acceptedAt,expires_at:new Date(Date.now()+60000).toISOString()}]};
      }};
    return query;
  }};
  runInNewContext(entry,{exports:{},require(name){
    if(name==='./protocol.ts')return exports;
    if(name==='./wake.ts')return {ownerWake};
    if(name==='./push.ts')return pushExports;
    assert.match(name,/^npm:@supabase\/supabase-js@/);return {createClient:()=>db};
  },Deno:{env:{get:()=> 'sb_publishable_fixture'},serve:fn=>{handler=fn;}},crypto,TextEncoder,TextDecoder,Response,atob});
  const call=(ids,signed=true)=>handler(new Request('https://example.test',{method:'POST',
    headers:signed?{'X-Insight-Token':'fixture'}:{},body:JSON.stringify({op:'jobs',ids})}));
  assert.equal((await call([pending],false)).status,401);
  for(const invalid of [[],[pending,pending],['invalid'],Array.from({length:41},()=>crypto.randomUUID())]){
    assert.equal((await call(invalid)).status,400);
  }
  assert.equal(reads,0);
  const reply=await call([pending,complete,missing]);
  assert.equal(reply.status,200);assert.equal(reply.headers.get('Cache-Control'),'no-store');
  const result=await reply.json();
  assert.deepEqual(result.jobs,[
    {id:complete,status:'done',result:{liked:true,noteConfirmedAt:noteAt},timing:{acceptedAt,firstClaimedAt:claimedAt,lastClaimedAt:claimedAt,finishedAt,noteConfirmedAt:noteAt}},
    {id:pending,status:'queued',timing:{acceptedAt,firstClaimedAt:null,lastClaimedAt:null,finishedAt:null,noteConfirmedAt:null}}
  ]);
  assert.equal(reads,1);assert.ok(result.wake.topic);
  const preflight=await handler(new Request('https://example.test',{method:'OPTIONS'}));
  assert.equal(preflight.headers.get('Access-Control-Max-Age'),'600');
});

test('wake hints carry no job data and rotate without granting access to the queue', async t => {
  const k = key(), helper = ownerWake('https://example.test','sb_publishable_test',k);
  const current = await helper.config(new Date('2026-12-02T10:00:00Z'));
  assert.match(current.topic,/^insight-owner-[a-f0-9]{64}$/);
  assert.equal((await helper.config(new Date('2026-12-02T22:00:00Z'))).topic,current.topic);
  assert.notEqual((await helper.config(new Date('2026-12-03T00:00:01Z'))).topic,current.topic);
  assert.equal(await ownerWake('https://example.test','sb_secret_hidden',k).config(),null);
  const elevated = 'header.' + Buffer.from('{"role":"service_role"}').toString('base64url') + '.signature';
  assert.equal(await ownerWake('https://example.test',elevated,k).config(),null);
  const send = t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:202}));
  for(const event of ['queued','settled']) {
    await helper.broadcast(event,current);
    const [url,init]=send.mock.calls.at(-1).arguments;
    assert.equal(url,'https://example.test/realtime/v1/api/broadcast');
    assert.deepEqual(JSON.parse(init.body),{messages:[{topic:current.topic,event,payload:{}}]});
    assert.equal(init.headers.apikey,'sb_publishable_test');
  }
});

test('hosted Realtime delivers both empty hints on an isolated diagnostic channel', {
  skip: process.env.INSIGHT_VERIFY_LIVE_WAKE !== '1', timeout:25000
}, async t => {
  const anon = (await file('src/insight-member-db-fallback.ts')).match(/const ANON="([^"]+)"/)[1];
  const host = 'xxhaerjvrgmnadxjqetz.supabase.co';
  const helper = ownerWake('https://'+host,anon,key());
  const config = await helper.config(), channel = 'realtime:'+config.topic;
  const ws = new WebSocket('wss://'+host+'/realtime/v1/websocket?vsn=1.0.0&apikey='+encodeURIComponent(anon));
  t.after(()=>ws.close());
  const completion = new Promise((resolve,reject)=>{
    let started=0, expected='queued';
    ws.onerror=()=>reject(new Error('Realtime connection failed'));
    ws.onopen=()=>ws.send(JSON.stringify({topic:channel,event:'phx_join',ref:'1',join_ref:'1',payload:{config:{
      broadcast:{ack:false,self:false},presence:{enabled:false},private:false
    }}}));
    ws.onmessage=({data})=>{
      const frame=JSON.parse(data);
      if(frame.topic!==channel)return;
      if(frame.event==='phx_reply' && frame.ref==='1'){
        if(frame.payload?.status!=='ok') {reject(new Error('Realtime subscription rejected'));return;}
        started=performance.now(); void helper.broadcast(expected,config);
      } else if(frame.event==='broadcast' && frame.payload?.event===expected){
        if(Object.keys(frame.payload.payload).length){reject(new Error('Unexpected data in wake'));return;}
        t.diagnostic(expected+' broadcast received in '+Math.round(performance.now()-started)+' ms');
        if(expected==='settled'){resolve();return;}
        expected='settled';started=performance.now();void helper.broadcast(expected,config);
      }
    };
  });
  await completion;
});

test("empty push resolves to one unclaimed write only for this owner's paired and registered device",async()=>{
 const base="supabase/functions/insight-owner-actions/";
 const compile=async name=>ts.transpileModule(await file(base+name+".ts"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const protocol={},push={};
 runInNewContext(await compile("protocol"),{exports:protocol});
 runInNewContext(await compile("push"),{exports:push,URL,TextEncoder,crypto,btoa});
 let handler,paired=false,registered=false,queries=0,broadcasts=0;
 const id=crypto.randomUUID(),endpoint="https://fcm.googleapis.com/test/only";
 const db={from(table){
   const query={select(k){if(table==="insight_owner_action_jobs")assert.equal(k,"id");return query;},is(){return query;},not(){return query;},gt(){return query;},limit(n){assert.equal(n,1);return query;},order(){return query;},
    in(k,v){assert.equal(k,"request->>action");assert.ok(v.includes("like"));assert.ok(!v.includes("status"));return query;},
    eq(k,v){if(table==="insight_owner_action_jobs")assert.deepEqual([k,v],["status","queued"]);if(k==="session_id")assert.equal(v,"owner-fixture");return query;},
    maybeSingle(){
     if(table==="insight_owner_action_jobs"){queries++;return {data:{id}};}
     if(table==="insight_owner_action_devices")return {data:paired?{}:null};
     if(table==="insight_owner_push_endpoints")return {data:registered?{}:null};
     return {data:{id:"owner-fixture",application_id:"a"}};
    }};
   return query;
 }};
 runInNewContext(await compile("index"),{exports:{},require(name){
  if(name==="./protocol.ts")return protocol;
  if(name==="./push.ts")return push;
  if(name==="./wake.ts")return {ownerWake:()=>({broadcast:async()=>{broadcasts++;}})};
  return {createClient:()=>db};
 },Deno:{env:{get:()=>"fixture"},serve:fn=>{handler=fn;}},crypto,TextEncoder,TextDecoder,Response,atob});
 const call=(value=endpoint)=>handler(new Request("https://example.invalid",{method:"POST",headers:{"X-Insight-Token":"test"},body:JSON.stringify({op:"push-wake",endpoint:value})}));
 assert.equal((await call()).status,403);paired=true;
 assert.equal((await call("https://example.invalid/unknown")).status,400);
 assert.equal((await (await call()).json()).ready,undefined);assert.equal(queries,0);
 registered=true;assert.deepEqual(await (await call()).json(),{ok:true,ready:id});
 assert.equal(queries,1);assert.equal(broadcasts,0);
});
