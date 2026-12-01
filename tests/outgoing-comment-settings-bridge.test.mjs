import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const code=readFileSync(new URL('../public/note-insight-outgoing-comment-settings-v1.js',import.meta.url),'utf8');
const origin='https://mumei-s.github.io', tokenKey='mumei_insight_notification_sync_token_v2:alice', permissionKey='mumei_insight_own_comment_enabled_v1:alice';
function fixture(options={}) {
  let receive;
  const values=new Map([[tokenKey,'device-secret']]), calls=[], replies=[], login=new Map([['mumei-insight-access-token','active-session'],['mumei-insight-active-account-v3','alice']]);
  const window={addEventListener:(_,fn)=>{receive=fn;},postMessage:data=>replies.push(data)};
  const GM={getValue:(k,v)=>values.has(k)?values.get(k):v,setValue:(k,v)=>values.set(k,v),xmlHttpRequest:r=>{
    const body=JSON.parse(r.data); calls.push({body,headers:r.headers,local:values.get(permissionKey)});
    if(options.offline || (body.code && body.code !== 'a'.repeat(32)))return r.onerror();
    r.onload({status:200,responseText:JSON.stringify({ok:true,account:'alice',enabled:body.action==='own-comment-scope-exchange'})});
  }};
  vm.runInNewContext(code,{window,location:{origin,pathname:'/note-insight/'},GM,localStorage:{getItem:k=>login.get(k)}});
  async function send(action,extra={},envelope={}) {
    receive({source:window,origin,data:{type:'insight-own-comment-settings',account:'alice',id:'id',action,...extra},...envelope});
    await new Promise(resolve=>setImmediate(resolve)); return replies.at(-1);
  }
  return {send,values,calls,replies,login};
}
test('comment consent is device- and account-bound, returns no credentials and stays on INSIGHT',async()=>{
  const f=fixture(); assert.equal((await f.send('status')).enabled,false); assert.equal(f.calls.length,0);
  assert.equal((await f.send('enable',{code:'invalid'})).ok,false); assert.equal(f.calls.length,0);
  const result=await f.send('enable',{code:'a'.repeat(32)}); assert.equal(result.enabled,true);
  assert.equal(f.calls[0].headers['X-Ingest-Token'],'device-secret'); assert.equal(f.calls[0].body.action,'own-comment-scope-exchange');
  assert.equal(f.values.get(permissionKey).enabled,true); assert.doesNotMatch(JSON.stringify(result),/secret|active-session|aaaaaaaa/);
  assert.equal((await f.send('disable')).enabled,false); assert.equal(f.calls[1].local.enabled,false);
  assert.equal(f.values.get(permissionKey).pendingDisable,false);
});
test('failed disable blocks local captures immediately and keeps a local OFF state until revocation is retried',async()=>{
  const options={offline:true}, f=fixture(options); f.values.set(permissionKey,{enabled:true});
  const stopped=await f.send('disable'); assert.equal(stopped.enabled,false); assert.equal(stopped.pendingDisable,true);
  assert.equal((await f.send('status')).pendingDisable,true); assert.equal(f.calls.length,1);
  options.offline=false;assert.equal((await f.send('disable')).pendingDisable,false);
  assert.equal(f.calls[1].body.action,'own-comment-scope-disable');
});
test('wrong source, origin and account cannot use this device pairing',async()=>{
  const f=fixture(); await f.send('enable',{code:'a'.repeat(32)},{origin:'https://other.test'});
  await f.send('status',{},{source:{}});await f.send('disable',{account:'other'});
  f.login.delete('mumei-insight-access-token'); await f.send('status');
  assert.equal(f.replies.length,0); assert.equal(f.calls.length,0);
});
