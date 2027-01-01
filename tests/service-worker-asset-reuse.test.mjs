import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync('public/sw.js', 'utf8');
const scope = 'https://mumei-s.github.io/note-insight/';

function worker() {
  const handlers = new Map(), entries = new Map(), calls = [];
  let network = async () => new Response('downloaded');
  let storageFailure = false;
  vm.runInNewContext(source, {
    URL, Response,
    self: { registration: { scope }, addEventListener: (type, handler) => handlers.set(type, handler) },
    caches: { open: async () => {
      if (storageFailure) throw new Error('cache unavailable');
      return {
        match: async key => entries.get(key)?.clone(),
        put: async (key, response) => { entries.set(key, response.clone()); },
      };
    } },
    fetch: async (request, options) => { calls.push({ request, options }); return network(request); },
  });
  return {
    calls, entries,
    network: value => { network = value; },
    storageFailure: () => { storageFailure = true; },
    async request(path, options = {}) {
      let result;
      const pending = [];
      handlers.get('fetch')({
        request: { url: new URL(path, scope).href, method: 'GET', mode: 'cors', ...options },
        respondWith: promise => { result = promise; }, waitUntil: promise => pending.push(promise),
      });
      const response = await result;
      await Promise.all(pending);
      return response;
    },
  };
}

test('an already downloaded fingerprinted bundle uses zero further network requests', async () => {
  const w = worker();
  for (const path of ['assets/index-qUlhhYsX.js', 'assets/index-BTGEb3Vh.css', 'assets/scene-A1b2C3d4.js']) {
    const start = w.calls.length;
    assert.equal(await (await w.request(path)).text(), 'downloaded');
    assert.equal(w.calls.length, start + 1);
    w.network(async () => { throw new Error('offline'); });
    assert.equal(await (await w.request(path)).text(), 'downloaded');
    assert.equal(w.calls.length, start + 1, 'opening again does not even attempt a fetch');
    w.network(async () => new Response('downloaded'));
  }
});

test('new release HTML and a changed asset fingerprint fetch the new files', async () => {
  const w = worker();
  w.entries.set(scope + 'index.html', new Response('old HTML'));
  w.entries.set(scope + 'assets/index-AAAAAAAA.js', new Response('old JS'));
  w.network(async request => new Response(request.url.includes('BBBBBBBB') ? 'new JS' : 'new HTML'));
  assert.equal(await (await w.request('./', { mode: 'navigate' })).text(), 'new HTML');
  assert.equal(await (await w.request('./?v=next', { mode: 'navigate' })).text(), 'new HTML');
  assert.equal(await (await w.request('index.html', { mode: 'navigate' })).text(), 'new HTML');
  assert.equal(await (await w.request('assets/index-BBBBBBBB.js')).text(), 'new JS');
  assert.equal(w.calls.length, 4);
  assert.ok(w.calls.every(call => call.options.cache === 'no-store'));
});

test('release checks, installers and mutable files never use a warmed response instead of the network', async () => {
  const w = worker();
  for (const path of ['insight-release.json', 'notification-update.html', 'note-insight-dm.user.js', 'assets/runtime.js', 'manifest.webmanifest']) {
    w.entries.set(scope + path, new Response('old'));
    assert.equal(await (await w.request(path)).text(), 'downloaded');
  }
  assert.equal(w.calls.length, 5);
});

test('cross-origin, out-of-scope and write requests are left to the browser', async () => {
  const w = worker();
  assert.equal(await w.request('https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-notification-feed-final'), undefined);
  assert.equal(await w.request('/other/assets/index-AAAAAAAA.js'), undefined);
  assert.equal(await w.request('assets/index-AAAAAAAA.js', { method: 'POST' }), undefined);
  assert.equal(w.calls.length, 0);
});

test('notification install navigation reaches the browser while explicit source reads require the network', async () => {
  const w = worker();
  const path = 'note-insight-notification-v3.user.js';
  w.entries.set(scope + path, new Response('old script'));
  assert.equal(await w.request(path, { mode: 'navigate' }), undefined);
  assert.equal(w.calls.length, 0, 'the worker does not fetch the wrapper on behalf of the tab');

  assert.equal(await (await w.request(path + '?_script=123')).text(), 'downloaded');
  assert.equal(w.calls[0].options.cache, 'no-store');
  w.network(async () => { throw new Error('offline'); });
  assert.equal((await w.request(path)).status, 503);

  const dm = 'note-insight-dm.user.js';
  w.entries.set(scope + dm, new Response('existing DM fallback'));
  assert.equal(await (await w.request(dm, { mode: 'navigate' })).text(), 'existing DM fallback');
});

test('a failed bundle response is not cached, and storage failure still allows online startup', async () => {
  const w = worker(), path = 'assets/index-AAAAAAAA.js';
  w.network(async () => new Response('missing', { status: 404 }));
  assert.equal((await w.request(path)).status, 404);
  assert.equal(w.entries.has(scope + path), false);
  w.network(async () => new Response('working'));
  assert.equal(await (await w.request(path)).text(), 'working');
  assert.equal(w.calls.length, 2);
  w.storageFailure();
  assert.equal(await (await w.request(path)).text(), 'working');
});

test('offline navigation retains the saved shell fallback', async () => {
  const w = worker();
  w.entries.set(scope + 'index.html', new Response('offline shell'));
  w.network(async () => { throw new Error('offline'); });
  assert.equal(await (await w.request('./', { mode: 'navigate' })).text(), 'offline shell');
  assert.equal(w.calls.length, 1);
});


test('versioned static assets use HTTP revalidation but update resources remain uncached', async () => {
  const w = worker();
  await w.request('insight-update-check.js?v=20261209-1');
  await w.request('insight-update-return.js?v=20261026-1');
  await w.request('insight-release.json?v=1');
  await w.request('note-insight-dm.user.js?v=1');
  assert.deepEqual(w.calls.map(call => call.options.cache), ['no-cache','no-cache','no-store','no-store']);
});

test("empty device hint is generic, never forwards a payload and only focuses an existing INSIGHT app window",async()=>{
 const handlers=new Map(),alerts=[],hints=[],events=[];
 const app={url:scope+"?v=owner#dashboard",postMessage:v=>hints.push(v),focus:async()=>events.push("focus")};
 const other={url:"https://mumei-s.github.io/other/",postMessage:()=>events.push("other")};
 const list=[other,app];
 const self={registration:{scope,showNotification:(...args)=>alerts.push(args)},clients:{matchAll:async()=>list,openWindow:async url=>events.push(url)},addEventListener:(k,f)=>handlers.set(k,f)};
 vm.runInNewContext(source,{URL,Response,self});
 let wait;const waitUntil=p=>{wait=p;};
 handlers.get("push")({data:"untrusted",waitUntil});assert.equal(hints.length,0);
 handlers.get("push")({data:null,waitUntil});await wait;
 assert.equal(alerts.length,1);assert.equal(hints.length,1);assert.deepEqual(Object.keys(hints[0]),["type"]);
 assert.doesNotMatch(JSON.stringify(alerts),/ss_yr|untrusted|job|token/);
 const notification={tag:alerts[0][1].tag,close(){}};
 handlers.get("notificationclick")({notification,waitUntil});await wait;
 list.pop();
 handlers.get("notificationclick")({notification,waitUntil});await wait;
 assert.deepEqual(events,["focus",scope+"#dashboard"]);
});

test("a closed or discarded client cannot swallow the owner's notification tap",async()=>{
 for(const mode of ['discarded','closed','second','enumeration']){
  const handlers=new Map(),events=[];
  const stale={url:scope,visibilityState:'visible',focus:async()=>{throw Error('discarded');}};
  const live={url:scope+'index.html',focus:async()=>events.push("focused"),postMessage:m=>events.push(m.type)};
  const self={registration:{scope},clients:{matchAll:async()=>{
   if(mode==='enumeration')throw Error('unavailable');
   return mode==='closed'?[]:mode==='second'?[stale,live]:[stale];
  },openWindow:async url=>events.push(url)},addEventListener:(k,f)=>handlers.set(k,f)};
  vm.runInNewContext(source,{URL,Response,self});
  let wait;
  handlers.get("notificationclick")({notification:{tag:"insight-owner-action-waiting-v1",close(){}},waitUntil:p=>{wait=p;}});
  await wait;
  assert.deepEqual(events,mode==='second'?['focused','insight-owner-action-waiting-v1']:[scope+'#dashboard']);
 }
});
