import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
const source = fs.readFileSync(new URL('../public/note-insight-outgoing-comment-reader-v1.js', import.meta.url), 'utf8');
const core = fs.readFileSync(new URL('../public/note-insight-outgoing-comment-capture-v1.js', import.meta.url), 'utf8');
const device = 'mumei_insight_own_comment_device_used_v1';
const permission = 'mumei_insight_own_comment_enabled_v1:self';
const token = 'mumei_insight_notification_sync_token_v2:self';
const settle = async () => { for (let i=0;i<8;i++) await new Promise(resolve => setImmediate(resolve)); };
async function fixture(t, { opted = false, query = '', status = 200, hold = false, promiseOnly = false, listener = true, realCore = false, knownDevice = opted } = {}) {
  const dom = new JSDOM('<body><main>note</main></body>', { url: 'https://note.com/peer/n/n123' + query, runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const w = dom.window, values = new Map([[token, 'private-token']]), listeners = new Map(), rows = new Map(), calls = [];
  if (knownDevice) values.set(device, true);
  if (opted) values.set(permission, { enabled: true, pendingDisable: false });
  let reads=0, installs=0, drains=0, options, release;
  const posted = { data:{ key:'nc1', note_key:'n123', created_at:'2026-10-23T00:00:00Z', is_root:true,parent_key:null,user:{urlname:'self'},comment:{type:'root',children:[{type:'text',value:'保存された自分の本文'}]}}};
  const postedPromise = Promise.resolve({ok:true,status:200,clone:()=>({json:async()=>posted})});
  w.fetch = url => {
    if (url !== '/api/v2/current_user') return postedPromise;
    reads++; return Promise.resolve({ok:true,json:async()=>({data:{user:{urlname:'self'}}})});
  };
  const change = (key, value) => { const old=values.get(key); values.set(key,value); for(const fn of listeners.get(key)||[]) fn(key,old,value,true); };
  w.GM = { getValue:async(k,d)=>values.get(k)??d, setValue:async(k,v)=>values.set(k,v), xmlHttpRequest(args) {
    const body=JSON.parse(args.data); calls.push(body);
    const result={status, responseText:JSON.stringify(body.records ? {ok:true,acks:body.records.map(r=>({id:r.id,persisted:true}))} : {ok:status===200,enabled:true,account:'self'})};
    if(hold && body.action === 'own-comment-scope-status'){release=()=>args.onload(result);return;}
    if(promiseOnly)return Promise.resolve(result);
    queueMicrotask(()=>args.onload(result));
  } };
  if(listener) w.GM.addValueChangeListener=(k,fn)=>listeners.set(k,[...(listeners.get(k)||[]),fn]);
  const store={put:async row=>rows.set(row.id,row),pending:async a=>[...rows.values()].filter(r=>r.account===a&&r.state==='pending'),ack:async id=>{rows.get(id).state='archived';}};
  if(realCore){ w.eval(core); w.__mumeiOutgoingCommentCaptureV1.indexedStore=()=>store; }
  else w.__mumeiOutgoingCommentCaptureV1={indexedStore:()=>store,create:o=>{options=o;return{install:()=>{installs++;return true},drain:async()=>{drains++}}}};
  w.eval(source); await settle();
  return {w,values,rows,calls,change,postedPromise,release:()=>release(),get reads(){return reads},get installs(){return installs},get drains(){return drains},get options(){return options}};
}
test('note never adds any UI or grants consent, even for old handoff/settings URLs', async t=>{
  for(const query of ['','?mumei_own_comment_scope='+'a'.repeat(32)+'&mumei_account=self','?mumei_own_comment_settings=1']){
    const f=await fixture(t,{query});assert.equal(f.reads,0);assert.equal(f.calls.length,0);assert.equal(f.installs,0);
    assert.equal(f.w.document.body.innerHTML,'<main>note</main>');
  }
});
test('an existing opt-in silently installs one observer and verifies the matching account', async t=>{
  const f=await fixture(t,{opted:true});assert.equal(f.reads,1);assert.equal(f.installs,1);assert.equal(f.drains,1);
  assert.deepEqual(f.calls,[{action:'own-comment-scope-status',account:'self'}]);assert.equal(f.options.enabled(),true);
  assert.equal(f.w.document.body.innerHTML,'<main>note</main>');
});
test('fresh INSIGHT ON wakes an open note tab, OFF immediately stops it, and ON resumes the same observer', async t=>{
  const f=await fixture(t);f.change(permission,{enabled:true,pendingDisable:false});f.change(device,true);await settle();
  assert.equal(f.installs,1);assert.equal(f.options.enabled(),true);
  f.change(permission,{enabled:false,pendingDisable:true});assert.equal(f.options.enabled(),false);
  await f.options.store.put({id:'blocked'});assert.equal(f.rows.size,0);await assert.rejects(f.options.send({id:'blocked'}),/停止中/);
  f.change(permission,{enabled:true,pendingDisable:false});await settle();assert.equal(f.options.enabled(),true);assert.equal(f.installs,1);
});
test('permission is reread before recording or sending without GM change listeners', async t=>{
  const f=await fixture(t,{opted:true,listener:false});
  f.change(permission,{enabled:false,pendingDisable:true});await f.options.store.put({id:'blocked'});
  assert.equal(f.rows.size,0);await assert.rejects(f.options.send({id:'blocked'}),/停止中/);assert.equal(f.calls.length,1);
});
test('slow scope status stages immediately but OFF during verification stops uploads', async t=>{
  const f=await fixture(t,{opted:true,hold:true});assert.equal(f.installs,1);
  await f.options.store.put({id:'test'});await settle();assert.equal(f.rows.size,1);assert.equal(f.drains,0);
  f.change(permission,{enabled:false,pendingDisable:true});f.release();await settle();assert.equal(f.options.enabled(),false);assert.equal(f.drains,0);
});
test('Promise-only GM responses and expired scope fail closed',async t=>{
  const f=await fixture(t,{opted:true,status:403,promiseOnly:true});assert.equal(f.options.enabled(),false);assert.equal(f.values.get(permission).enabled,false);assert.equal(f.drains,0);
});
test('real core silently archives the exact successful response and records last confirmed acknowledgement', async t=>{
  const f=await fixture(t,{opted:true,realCore:true});
  assert.equal(f.w.fetch('https://note.com/api/v3/notes/n123/note_comments',{method:'POST',body:JSON.stringify({comment:{type:'root',children:[]}})}),f.postedPromise);
  await settle();assert.equal(f.rows.size,1);const [row]=f.rows.values();assert.equal(row.body,'保存された自分の本文');assert.equal(row.state,'archived');
  assert.ok(f.values.get('mumei_insight_own_comment_last_ack_v1:self')>0);assert.equal(f.calls.filter(c=>c.records).length,1);
  assert.equal(f.w.document.body.innerHTML,'<main>note</main>');f.change(permission,{enabled:false});assert.equal(f.rows.size,1);
});
test('published loader loads capture, settings bridge and silent reader with existing grants',()=>{
  const loader=fs.readFileSync(new URL('../public/note-insight-notification-v3.user.js',import.meta.url),'utf8');
  const pos=name=>loader.indexOf('/note-insight-outgoing-comment-'+name+'-v1.js');
  assert.ok(pos('capture')>0&&pos('settings')>pos('capture')&&pos('reader')>pos('settings'));assert.match(loader,/@run-at\s+document-start/);
  assert.equal((loader.match(/@connect/g)||[]).length,4);
});
