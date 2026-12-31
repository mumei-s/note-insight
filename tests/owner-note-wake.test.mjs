import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { pause, sceneFixture } from './react-scene-fixture.mjs';

const script = readFileSync(new URL('../public/insight-owner-wake-v1.js',import.meta.url),'utf8');
const config = {topic:'insight-owner-'+'a'.repeat(64),apiKey:'sb_publishable_fixture'};
const other = {...config,topic:'insight-owner-'+'b'.repeat(64)};
function fixture() {
  const sockets=[], timers=new Map();
  let id=0, now=0;
  function schedule(fn,delay,repeat) { timers.set(++id,{fn,delay,due:now+delay,repeat});return id; }
  function tick(duration) {
    const end=now+duration;
    while (timers.size) {
      const [key,task]=[...timers].sort((a,b)=>a[1].due-b[1].due)[0];
      if(task.due>end) break;
      now=task.due;
      if(task.repeat) task.due+=task.delay;
      else timers.delete(key);
      task.fn();
    }
    now=end;
  }
  class Socket {
    constructor(url) {this.url=url;this.sent=[];sockets.push(this);}
    send(frame) {this.sent.push(JSON.parse(frame));}
    close() {this.closed=true;}
    frame(frame) {this.onmessage?.({data:JSON.stringify(frame)});}
    join() {
      this.onopen();const join = this.sent[0];
      this.frame({topic:join.topic,event:'phx_reply',ref:join.ref,payload:{status:'ok'}});
      tick(0);return join;
    }
  }
  const world=vm.createContext({atob,WebSocket:Socket,Date:{now:()=>now},
    setTimeout:(fn,delay)=>schedule(fn,delay,false),setInterval:(fn,delay)=>schedule(fn,delay,true),
    clearTimeout:key=>timers.delete(key),clearInterval:key=>timers.delete(key)});
  vm.runInContext(script,world);
  return {listen:world.InsightOwnerWake.listen,sockets,tick,timers,park(ms){now+=ms;}};
}
test('only the joined opaque topic can hint; payloads never become application operations',()=>{
  const h=fixture(),calls=[];
  const sub=h.listen('queued',(...args)=>calls.push(args));
  sub.update(config);sub.update({...config});
  assert.equal(h.sockets.length,1);
  const ws=h.sockets[0],url=new URL(ws.url);
  assert.equal(url.origin,'wss://xxhaerjvrgmnadxjqetz.supabase.co');
  assert.equal(url.pathname,'/realtime/v1/websocket');
  assert.equal(url.searchParams.get('vsn'),'1.0.0');assert.equal(url.searchParams.get('apikey'),config.apiKey);
  const join=ws.join();
  assert.equal(join.event,'phx_join');
  assert.equal(join.join_ref,join.ref);
  assert.equal(join.topic,'realtime:'+config.topic);
  assert.equal(join.payload.config.presence.enabled,false);
  assert.deepEqual(calls,[[]]);
  const frame={topic:join.topic,event:'broadcast',payload:{event:'queued',payload:{action:'arbitrary'}}};
  ws.frame({...frame,topic:'realtime:'+other.topic});ws.frame({...frame,payload:{event:'settled'}});
  ws.frame({...frame,event:'postgres_changes'});h.tick(0);
  assert.deepEqual(calls,[[]]);
  ws.frame(frame);
  assert.deepEqual(calls,[[],[]],'an isolated push dispatches without a background timer');
  ws.frame(frame);ws.frame(frame);ws.frame(frame);
  assert.equal(calls.length,5,'subsequent queued pushes also reach the worker with all timers parked');
  sub.stop();sub.update(other);assert.equal(ws.closed,true);assert.equal(h.timers.size,0);
});

test('receipt hints coalesce until the next confirmation read',()=>{
  const h=fixture();let calls=0;
  const sub=h.listen('settled',()=>calls++);
  sub.update(config);
  const ws=h.sockets[0], join=ws.join(), frame={topic:join.topic,event:'broadcast',payload:{event:'settled'}};
  ws.frame(frame);ws.frame(frame);ws.frame(frame);
  assert.equal(calls,2);
  h.tick(99);assert.equal(calls,2);
  h.tick(1);assert.equal(calls,3);sub.stop();
});

test('heartbeat, missing replies and topic changes retire the old subscription',()=>{
  const h=fixture();let n=0;
  const sub=h.listen('settled',()=>n++);
  sub.update(config);const first=h.sockets[0];first.join();
  h.tick(25000);
  const beat=first.sent.at(-1);
  assert.equal(beat.event,'heartbeat');assert.equal(beat.topic,'phoenix');
  first.frame({topic:'phoenix',event:'phx_reply',ref:beat.ref,payload:{status:'ok'}});
  h.tick(50000);assert.equal(first.closed,true);
  h.tick(1000);assert.equal(h.sockets.length,2);
  h.sockets[1].join();assert.equal(n,2);
  sub.update(other);assert.equal(h.sockets[1].closed,true);assert.equal(h.sockets.length,3);
  sub.update(other);assert.equal(h.sockets.length,3);
  h.tick(10000);assert.equal(h.sockets[2].closed,true);
  sub.stop();h.tick(60000);assert.equal(h.sockets.length,3);
});

test('reject unscoped topics and non-public keys; reconnect failures back off',()=>{
  const h=fixture();
  const sub=h.listen('queued',()=>{});
  sub.update({...config,topic:'owner'});sub.update({...config,apiKey:'sb_secret_fixture'});
  const jwt=role=>'header.'+Buffer.from(JSON.stringify({role})).toString('base64url')+'.sig';
  sub.update({...config,apiKey:jwt('service_role')});assert.equal(h.sockets.length,0);
  sub.update({...config,apiKey:jwt('anon')});
  for(const delay of [1000,2000,4000,8000,16000,30000,30000]) {
    const before=h.sockets.length;h.sockets.at(-1).onerror();
    h.tick(delay-1);assert.equal(h.sockets.length,before);h.tick(1);assert.equal(h.sockets.length,before+1);
  }
  sub.update(undefined);h.tick(60000);assert.equal(h.timers.size,0);
});

test('receipt listener loads once for an active owner and ignores stale loads or a changed login',async t=>{
  const h=await sceneFixture(t);
  const {listenForOwnerReceipts}=h.load('src/owner-note-wake.ts');
  const session='mumei-insight-access-token', me='mumei-insight-active-account-v3';
  const doc=h.w.document;
  const anonymous=listenForOwnerReceipts(()=>{});anonymous.update(config);
  assert.equal(doc.querySelectorAll('script').length,0);
  h.w.localStorage.setItem(session,'active');h.w.localStorage.setItem(me,'ss_yr');
  const updates=[],listeners=[];
  let hints=0,stops=0;
  const owner=listenForOwnerReceipts(()=>hints++);
  owner.update(null);assert.equal(doc.querySelectorAll('script').length,0);
  owner.update(config);owner.update(other);
  const script=doc.querySelector('script');
  assert.equal(doc.querySelectorAll('script').length,1);
  assert.equal(script.src,'https://mumei-s.github.io/note-insight/insight-owner-wake-v1.js?v=102');
  const closed=listenForOwnerReceipts(()=>{});closed.update(config);closed.stop();
  h.w.InsightOwnerWake={listen(event,callback){assert.equal(event,'settled');listeners.push(callback);
    return {update:value=>updates.push(value),stop(){stops++;}};}};
  script.onload();await pause();
  assert.equal(listeners.length,1);assert.ok(updates.every(value=>value===other));
  listeners[0]();assert.equal(hints,1);
  h.w.localStorage.setItem(session,'different');listeners[0]();assert.equal(hints,1);
  owner.stop();assert.equal(stops,1);
});

test('the worker sees live join status and reconnects without waiting for idle fallback',()=>{
  const h=fixture();let losses=0;
  const sub=h.listen('queued',()=>{},()=>losses++);
  sub.update(config);assert.equal(sub.connected(),false);
  h.sockets[0].join();assert.equal(sub.connected(),true);
  h.sockets[0].onclose();assert.equal(sub.connected(),false);assert.equal(losses,1);
  h.tick(1000);h.sockets[1].join();assert.equal(sub.connected(),true);
  sub.stop();assert.equal(sub.connected(),false);assert.equal(losses,1);
});

test("a joined socket with parked callbacks cannot veto takeover after the Android gap",()=>{
  const h=fixture();let wakes=0;
  const sub=h.listen("queued",()=>wakes++);
  sub.update(config);h.sockets[0].join();
  h.park(435852);
  assert.equal(sub.connected(),false);
  sub.update(config);sub.update(config);
  assert.equal(h.sockets.length,2);assert.equal(h.sockets[0].closed,true);
  h.sockets[1].join();assert.equal(wakes,2);
  sub.stop();
});
test("normal heartbeat replies keep the original receiver without additional wake calls",()=>{
  const h=fixture();let wakes=0;
  const sub=h.listen("queued",()=>wakes++);
  sub.update(config);const ws=h.sockets[0];ws.join();
  for(let i=0;i<18;i++){
    h.tick(25000);ws.frame({topic:"phoenix",event:"phx_reply",ref:ws.sent.at(-1).ref,payload:{status:"ok"}});
    sub.update(config);assert.equal(sub.connected(),true);
  }
  assert.equal(h.sockets.length,1);assert.equal(wakes,1);assert.equal(ws.sent.length,19);sub.stop();
});
