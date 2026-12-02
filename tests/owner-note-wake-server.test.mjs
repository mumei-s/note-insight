import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const file = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const source = await file('supabase/functions/insight-owner-actions/wake.ts');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022 } });
const { ownerWake } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));
const key = () => crypto.subtle.generateKey({ name:'HMAC', hash:'SHA-256' }, false, ['sign']);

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
