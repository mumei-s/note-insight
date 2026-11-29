import assert from 'node:assert/strict';
import test from 'node:test';
import { dependencies, runtime } from './fixtures/profile-card-quality-runtime.mjs';

for(const outcome of ['ready','pagehide','stop','new draft'])test('one Resume while the editor is mounting: '+outcome,{skip:!dependencies},async t=>{
  const r=await runtime();t.after(()=>r.close());
  let wake,starts=0;
  r.c.waitUntilEditor=()=>new Promise(resolve=>{wake=resolve});
  r.c.startWorker=options=>{assert.equal(options.resume,true);starts++};
  r.core.patch('findView=()=>globalThis.mounted?view:null;sleep=waitUntilEditor;createCardsInDraft=startWorker');
  const resumed=r.core.createCardsAtTap({resume:true});
  assert.equal(typeof wake,'function');assert.equal(starts,0);
  await r.core.createCardsAtTap({resume:true});
  if(outcome==='pagehide')r.page.dispatchEvent(new Event('pagehide'));
  if(outcome==='stop')r.page.dispatchEvent(new Event('mumei-profile-card-stop'));
  if(outcome==='new draft')r.retarget({draft:2});
  r.c.mounted=true;wake();await resumed;
  assert.equal(starts,outcome==='ready'?1:0);
});

test('a second tab cannot start notification cards while the original draft is converting them', { skip: !dependencies }, async t => {
  const first = await runtime();
  const second = await runtime();
  t.after(() => { first.close(); second.close(); });
  const held = new Set();
  const locks = { async request(key, options, callback) {
    assert.equal(options.ifAvailable, true);
    if (held.has(key)) return callback(null);
    held.add(key);
    try { return await callback({ name: key }); }
    finally { held.delete(key); }
  } };
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  let starts = 0;
  for (const r of [first, second]) {
    r.page.navigator.locks = locks;
    r.c.worker = async () => { starts++; await pending; };
    r.core.patch('createCardsInDraft = globalThis.worker;');
  }
  const original = first.core.createCardsAtTap();
  await second.core.createCardsAtTap({ resume: true });
  assert.equal(starts, 1);
  assert.match(second.state.statuses.at(-1).text, /別のタブ/);
  release(); await original;
  await second.core.createCardsAtTap({ resume: true });
  assert.equal(starts, 2);
});

test('switching drafts before the card lock is granted does not start a worker in the new draft', { skip: !dependencies }, async t => {
  const r = await runtime();
  t.after(() => r.close());
  r.page.navigator.locks = { async request(key, _, callback) {
    r.retarget({ draft: 2 });
    return callback({ name: key });
  } };
  r.core.patch('createCardsInDraft = () => { globalThis.wrongDraft = true; };');
  await r.core.createCardsAtTap();
  assert.equal(r.c.wrongDraft, undefined);
  assert.match(r.state.statuses.at(-1).text, /元の下書き/);
});

test('a previously hydrated idle tab reloads the shared confirmed checkpoint before starting cards', { skip: !dependencies }, async t => {
  const localStorageMap = new Map(), gmStorageMap = new Map();
  const first = await runtime({ localStorageMap, gmStorageMap });
  const idle = await runtime({ localStorageMap, gmStorageMap });
  t.after(() => { first.close(); idle.close(); });
  const live = first.page.__MUMEI_PROFILE_CARD_RUN_STORE__, stale = idle.page.__MUMEI_PROFILE_CARD_RUN_STORE__;
  const plan = { articleKey: 'naaaaaaaaaaaa', creatorIndex: true, createdAt: 10, stage: 'images_ready',
    rows: [], items: [], cardKeys: [], cardAnchorPos: 0 };
  live.write(plan);
  await live.flush(); await stale.hydrate();
  const receipt = { count: 1, key: 'emboriginal', at: 20 };
  const newer = { ...plan, creatorIndexCardSaved: receipt, stage: 'complete', draftSaveState: 'confirmed' };
  live.write(newer); await live.flush();
  assert.equal(stale.read().stage, 'images_ready');
  idle.page.navigator.locks = { request: (key, options, cb) => cb({ name: key }) };
  // Observe the real post-lock read before an intentionally incomplete fixture
  // (no image entries) reaches quality inspection or any native conversions.
  idle.page.__MUMEI_PROFILE_CARD_ENSURE_CARDS_READY__ = async () => { throw Error('fixture signed off after refresh'); };
  await idle.core.createCardsAtTap({ resume: true });
  assert.equal(stale.read().stage, 'complete');
  assert.deepEqual(JSON.parse(JSON.stringify(stale.read().creatorIndexCardSaved)), receipt);
  assert.equal(idle.state.nativeCardRequests.length, 0);
  assert.equal(idle.state.saves, 0);

  live.write({ ...plan, createdAt: 20 }); await live.flush();
  await idle.core.createCardsAtTap({ resume: true });
  assert.match(idle.state.statuses.at(-1).text, /別のタブで下書きの作成記録/);
  assert.equal(stale.read().createdAt, 20);
  assert.equal(idle.state.nativeCardRequests.length, 0);
});
