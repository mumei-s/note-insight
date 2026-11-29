import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { dependencies, runtime } from './fixtures/profile-card-quality-runtime.mjs';

const period = { fromDate: '2026-11-24', toDate: '2026-11-25', articleKey: '', timezone: 'Asia/Tokyo' };
const options = { creatorIndex: true, mode: 'all', count: 0, target: Infinity, choice: 'latest', historyFilter: period };
const script = readFileSync('public/note-profile-card-likes300-fix-v220.user.js', 'utf8');
const visibilityFixture = `
  const documentEvents = new EventTargetFixture();
  document.addEventListener = (...args) => documentEvents.addEventListener(...args);
  document.dispatchEvent = (...args) => documentEvents.dispatchEvent(...args);
  function EventTargetFixture() {
    const listeners = new Map();
    this.addEventListener = (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    };
    this.dispatchEvent = event => { for (const fn of listeners.get(event.type) || []) fn(event); };
  }
`;

function configure(r, session) {
  r.c.sessionStorage = {
    getItem: key => session.get(key) || null,
    setItem: (key, value) => session.set(key, String(value)),
  };
  const popups = [];
  r.page.open = raw => {
    const popup = { url: new URL(raw), close() {}, location: { replace(value) { popup.url = new URL(value); } } };
    popups.push(popup);
    return popup;
  };
  r.editor.patch('globalThis.auto = { start: restartFixed300, recover: recoverCreatorIndexIntent, read: readCreatorIndexIntent, stop: stopFix, pause: pauseFix };');
  return { ...r, auto: r.c.auto, popups, session };
}

async function openEditor(t, previous) {
  const r = previous ? await previous.reload() : await runtime({
    count: 2, moduleCode: visibilityFixture + script,
    requestMutator(url, payload) {
      const match = new URL(url).pathname.match(/\/creators\/quality_person_([01])$/);
      if (match) {
        payload.data.creator.nickname = ['あい', 'いお'][Number(match[1])];
        payload.data.creator.profile = '';
      }
      return payload;
    },
  });
  t.after(() => r.close());
  return configure(r, previous?.session || new Map());
}

function prepared(r) {
  const people = r.people.slice(0, 2).map(person => ({
    ...person, likedAt: '2026-11-24T04:00:00.000Z', likedArticleKey: 'n123456789abc',
  }));
  const bridge = { creatorIndex: true, choice: 'latest', scope: 'filtered-likes', historyFilter: period, at: 1100, people };
  const store = r.page.__MUMEI_PROFILE_CARD_PREP_STORE__;
  store.write({ creatorIndex: true, creatorIndexBridge: bridge, choice: 'latest', historyFilter: period });
  return store.flush();
}

async function until(predicate, message) {
  const deadline = Date.now() + 5000;
  while (!predicate() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(predicate(), message);
}

async function startBeforeExport(t) {
  const r = await openEditor(t);
  const start = r.auto.start(options);
  t.after(() => { r.auto.stop(); return start; });
  await until(() => r.popups.some(popup => popup.url.searchParams.get('scope') === 'filtered-likes'), 'the first start requests its filtered INSIGHT history');
  return { r, start };
}

function wake(r) {
  r.page.dispatchEvent(new Event('online'));
  r.c.document.dispatchEvent(new Event('visibilitychange'));
  r.page.dispatchEvent(new Event('pageshow'));
}

test('the start click checkpoints its period before INSIGHT replies and stopping cancels it across reload', { skip: !dependencies }, async t => {
  const { r, start } = await startBeforeExport(t);
  assert.ok(r.auto.read(), 'start intent exists while the popup is pending');
  const before = r.doc();
  await r.auto.recover();
  assert.equal(r.popups.length, 1, 'no second acquisition while a request is pending');
  r.auto.stop();
  await start;
  assert.ok(!r.auto.read());
  const fresh = await openEditor(t, r);
  wake(fresh);
  await fresh.auto.recover();
  assert.equal(fresh.popups.length, 0);
  assert.deepEqual(fresh.doc(), before);
});

for (const signal of ['online', 'visibilitychange', 'pageshow']) {
  test('the original draft resumes a prepared index once on ' + signal, { skip: !dependencies }, async t => {
    const { r } = await startBeforeExport(t);
    await prepared(r);
    const originalDraft = r.page.location.pathname;
    const fresh = await openEditor(t, r);
    const before = fresh.doc();
    fresh.page.location.pathname = '/notes/nbbbbbbbbbbbb/edit';
    // Let the boot wakeup fire on the unrelated draft before testing each event independently.
    await new Promise(resolve => setTimeout(resolve, 10));
    await fresh.auto.recover();
    assert.deepEqual(fresh.doc(), before);
    assert.equal(fresh.popups.length, 0);
    fresh.page.location.pathname = originalDraft;
    fresh.page.navigator.onLine = false;
    await fresh.auto.recover();
    assert.deepEqual(fresh.doc(), before);
    fresh.page.navigator.onLine = true;
    const target = signal === 'visibilitychange' ? fresh.c.document : fresh.page;
    target.dispatchEvent(new Event(signal));
    target.dispatchEvent(new Event(signal));
    await until(() => fresh.editor.readRun()?.stage === 'images_ready', signal + ' must resume this draft without a second click');
    assert.equal(fresh.state.serial, 2);
    assert.deepEqual(fresh.doc().content.filter(node => node.type === 'heading').map(node => node.content[0].text), ['あい', 'いお']);
    assert.ok(!fresh.auto.read(), 'successful completion disarms the intent');
    const finished = fresh.doc();
    wake(fresh);
    await fresh.auto.recover();
    assert.deepEqual(fresh.doc(), finished);
    assert.equal(fresh.state.serial, 2);
    assert.equal(fresh.popups.length, 0);
  });
}

test('pending update blocks direct and event recovery, then resumes the original draft exactly once after release', { skip: !dependencies }, async t => {
  const { r } = await startBeforeExport(t);
  await prepared(r);
  const fresh = await openEditor(t, r);
  let pending = true;
  fresh.page.__MUMEI_PROFILE_CARD_UPDATE_RETURN__ = { hasPending: () => pending };
  const before = fresh.doc();
  const pendingIntent = JSON.parse(JSON.stringify(fresh.auto.read()));
  const requestsBefore = fresh.state.requests.length;

  wake(fresh);
  fresh.page.dispatchEvent(new Event('focus'));
  // A retry timer calls recover directly, bypassing the wake event guard.
  await fresh.auto.recover();
  await fresh.auto.recover();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(fresh.doc(), before, 'updates must not race with native editor changes');
  assert.equal(fresh.state.serial, 0, 'no image is uploaded while the update is pending');
  assert.equal(fresh.state.requests.length, requestsBefore, 'no creator or article fetch starts');
  assert.equal(fresh.popups.length, 0, 'no second history acquisition tab is opened');
  assert.deepEqual(JSON.parse(JSON.stringify(fresh.auto.read())), pendingIntent, 'the resumable intent stays intact');

  pending = false;
  wake(fresh);
  fresh.page.dispatchEvent(new Event('focus'));
  await fresh.auto.recover();
  await until(() => fresh.editor.readRun()?.stage === 'images_ready', 'releasing the pending update permits normal recovery');
  assert.equal(fresh.state.serial, 2);
  assert.deepEqual(fresh.doc().content.filter(node => node.type === 'heading').map(node => node.content[0].text), ['あい', 'いお']);
  assert.ok(!fresh.auto.read(), 'completion disarms the original intent');
  assert.equal(fresh.popups.length, 0, 'the saved history is reused');

  const finished = fresh.doc(), completedRequests = fresh.state.requests.length;
  wake(fresh);
  fresh.page.dispatchEvent(new Event('focus'));
  await fresh.auto.recover();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(fresh.doc(), finished);
  assert.equal(fresh.state.serial, 2, 'repeated wake signals cannot paste the images twice');
  assert.equal(fresh.state.requests.length, completedRequests, 'completed work is not fetched again');
});

test('an explicit pause survives reload and a late history response cannot start pasting', { skip: !dependencies }, async t => {
  const { r, start } = await startBeforeExport(t);
  const before = r.doc();
  r.auto.pause();
  assert.ok(!r.auto.read(), 'the pause button disarms automatic recovery');
  const popup = r.popups[0];
  r.page.dispatchEvent({
    type: 'message', origin: 'https://mumei-s.github.io', source: popup,
    data: {
      type: 'MUMEI_INSIGHT_LIKES_V1', requestId: popup.url.searchParams.get('request'),
      ok: true, apiVersion: 2, scope: 'filtered-likes', filter: period,
      rows: [{ ...r.people[0], likedAt: '2026-11-25T02:00:00.000Z', likedArticleKey: 'n123456789abc' }],
    },
  });
  await start;
  const fresh = await openEditor(t, r);
  wake(fresh);
  await fresh.auto.recover();
  assert.deepEqual(fresh.doc(), before);
  assert.equal(fresh.state.serial, 0);
  assert.equal(fresh.popups.length, 0);
});

for (const [label, savedRun] of [
  ['an unrelated mode', { coreImageRun: true, rows: [{ urlname: 'unrelated' }], stage: 'images_building' }],
  ['a quality hold', { creatorIndex: true, likesHistoryFix230: true, historyFilter: period, qualityHold: { kind: 'source' }, stage: 'images_building' }],
]) {
  test('automatic recovery preserves ' + label, { skip: !dependencies }, async t => {
    const { r } = await startBeforeExport(t);
    await prepared(r);
    r.editor.writeRun({ articleKey: 'naaaaaaaaaaaa', ...savedRun });
    const fresh = await openEditor(t, r);
    const before = fresh.doc();
    wake(fresh);
    await fresh.auto.recover();
    assert.deepEqual(fresh.doc(), before);
    assert.equal(fresh.state.serial, 0);
    assert.equal(fresh.popups.length, 0);
    assert.equal(fresh.state.requests.length, 0);
  });
}

test('an editor that is still mounting recovers on its own retry timer with no second click or wake event', { skip: !dependencies }, async t => {
  const r = await openEditor(t);
  await prepared(r);
  r.editor.patch('findView = () => null;');
  await r.auto.start(options);
  const intent = r.auto.read();
  assert.equal(intent.state, 'active');
  assert.equal(intent.attempts, 1);
  assert.ok(intent.retryAt > r.state.clock);
  assert.equal(r.state.serial, 0);
  t.after(() => r.auto.stop());
  r.editor.patch('findView = () => view;');
  r.state.clock = intent.retryAt;
  await until(() => r.editor.readRun()?.stage === 'images_ready', 'the scheduled retry must finish the index');
  assert.equal(r.state.serial, 2);
  assert.ok(!r.auto.read());
});

test('two open tabs for the same draft acquire history only once while a browser lock is held', { skip: !dependencies }, async t => {
  const r = await openEditor(t);
  let heldName;
  const locks = { async request(name, { ifAvailable }, use) {
    assert.ok(ifAvailable);
    if (heldName === name) return use(null);
    assert.equal(heldName, undefined);
    heldName = name;
    try { return await use({ name }); } finally { heldName = undefined; }
  } };
  r.page.navigator.locks = locks;
  const firstStart = r.auto.start(options);
  t.after(() => { r.auto.stop(); return firstStart; });
  await until(() => r.popups.some(popup => popup.url.searchParams.has('request')), 'first tab starts the history request');
  const other = await openEditor(t, r);
  other.page.navigator.locks = locks;
  await other.auto.start(options);
  await other.auto.recover();
  assert.equal(other.popups.filter(popup => popup.url.searchParams.has('request')).length, 0);
  assert.equal(other.state.requests.length, 0);
  assert.equal(other.state.serial, 0);
  assert.equal(r.popups.filter(popup => popup.url.searchParams.has('request')).length, 1);
});

test('same-draft generic resume finishes the paused notification cards and retries their final save without re-uploading images', { skip: !dependencies }, async t => {
  const r = await openEditor(t);
  await prepared(r);
  await r.auto.start(options);
  const originalImageCount = r.state.serial;
  assert.equal(originalImageCount, 2);
  r.core.patch(`const makeCardBeforePause = createNativeCard;
    createNativeCard = async (...args) => {
      const result = await makeCardBeforePause(...args);
      if (state.nativeCardRequests.length === 1) pauseCards();
      return result;
    };`);
  await r.core.createCardsAtTap();
  const paused = r.editor.readRun();
  assert.equal(paused.pauseStage, 'cards', r.state.statuses.at(-1)?.text);
  assert.equal(paused.cardKeys.length, 1);
  const blocks = r.doc().content.map(node => node.type);
  assert.equal(blocks[blocks.lastIndexOf('image') + 1], 'horizontal_rule');
  assert.equal(blocks[blocks.lastIndexOf('image') + 2], 'embed');
  const reopened = await openEditor(t, r);
  reopened.state.saveResult = { confirmed: false };
  await reopened.editor.patch('resumeFixed300()');
  const finished = reopened.editor.readRun();
  assert.equal(finished.cardKeys.length, 2, reopened.state.statuses.at(-1)?.text);
  assert.equal(reopened.state.serial, originalImageCount);
  assert.equal(new Set(reopened.state.nativeCardRequests).size, 2);
  assert.equal(reopened.state.nativeCardRequests.length, 2);
  assert.equal(finished.draftSaveState, 'pending');
  reopened.state.saveResult = true;
  await reopened.editor.patch('resumeFixed300()');
  assert.equal(reopened.editor.readRun().draftSaveState, 'confirmed');
  assert.equal(reopened.editor.readRun().stage, 'complete');
  assert.equal(reopened.state.nativeCardRequests.length, 2);
  assert.equal(reopened.state.serial, originalImageCount);
  assert.equal(reopened.auto.read(), null);
});

test('a stale automatic image intent yields to the saved card phase and a matching explicit preset resumes it', { skip: !dependencies }, async t => {
  const r = await openEditor(t);
  await prepared(r);
  await r.auto.start(options);
  r.editor.writeRun({ ...r.editor.readRun(), stage: 'cards_building', paused: true, pauseStage: 'cards' });
  r.c.periodForTest = period;
  r.editor.patch(`storeCreatorIndexIntent({ id:'stale-image-phase',articleKey:editorArticleKey(),historyFilter:periodForTest,state:'active',attempts:0,retryAt:0 });`);
  const before = r.doc();
  await r.auto.recover();
  assert.equal(r.auto.read(), null);
  assert.deepEqual(r.doc(), before);
  assert.equal(r.state.nativeCardRequests.length, 0);
  assert.equal(r.state.serial, 2);
  await r.auto.start(options);
  assert.equal(r.editor.readRun().stage, 'complete', r.state.statuses.at(-1)?.text);
  assert.equal(r.state.nativeCardRequests.length, 2);
  assert.equal(r.state.serial, 2);
});

async function legacySplitCardDraft(t) {
  const r = await openEditor(t);
  await prepared(r);
  await r.auto.start(options);
  // Version .76 audited the headings but left the cursor directly after the
  // last image, where note's native conversion put the first card before the rule.
  r.page.__MUMEI_PROFILE_CARD_ENSURE_CARDS_READY__ = () => {};
  r.core.patch(`const beforePause = createNativeCard;
    createNativeCard = async (...args) => {
      const result = await beforePause(...args);
      if (state.nativeCardRequests.length === 1) pauseCards();
      return result;
    };`);
  await r.core.createCardsAtTap();
  const run = r.editor.readRun();
  const blocks = r.doc().content.map(node => node.type);
  const lastImage = blocks.lastIndexOf('image');
  assert.deepEqual(blocks.slice(lastImage, lastImage + 3), ['image', 'embed', 'horizontal_rule']);
  const { creatorIndexCardOrigin, creatorIndexCardSaved, ...legacy } = run;
  r.editor.writeRun({ ...legacy, version: '2.9.76', cardKeys: run.cardKeys.map(({ key, url, creator }) => ({ key, url, creator })) });
  return r;
}

test('a .76 default card embedded before the original final divider is preserved when resuming', { skip: !dependencies }, async t => {
  const r = await legacySplitCardDraft(t);
  const original = r.doc().content;
  const firstCard = original.find(node => node.type === 'embed');
  const reopened = await openEditor(t, r);
  await reopened.editor.patch('resumeFixed300()');
  assert.equal(reopened.editor.readRun().stage, 'complete', reopened.state.statuses.at(-1)?.text);
  const current = reopened.doc().content;
  assert.deepEqual(current.filter(node => node.type !== 'embed'), original.filter(node => node.type !== 'embed'));
  assert.deepEqual(current.filter(node => node.type === 'embed')[0], firstCard);
  const types = current.map(node => node.type);
  assert.deepEqual(types.slice(types.lastIndexOf('image'), types.lastIndexOf('image') + 4), ['image', 'horizontal_rule', 'embed', 'embed']);
  assert.equal(reopened.state.nativeCardRequests.length, 2);
});

test('a manual paragraph between a .76 card and the original divider holds the entire draft unchanged', { skip: !dependencies }, async t => {
  const r = await legacySplitCardDraft(t);
  const pos = r.editor.readRun().cardAnchorPos;
  r.view.dispatch(r.view.state.tr.insert(pos + r.view.state.doc.nodeAt(pos).nodeSize, r.para('手動で書いた段落')));
  const reopened = await openEditor(t, r), original = reopened.doc();
  await reopened.editor.patch('resumeFixed300()');
  assert.deepEqual(reopened.doc(), original);
  assert.equal(reopened.state.nativeCardRequests.length, 1);
  assert.match(reopened.state.statuses.at(-1).text, /区切り線/);
});

test('a manual duplicate elsewhere in a .76 draft also prevents moving its final divider', { skip: !dependencies }, async t => {
  const r = await legacySplitCardDraft(t);
  const run = r.editor.readRun(), originalCard = r.view.state.doc.nodeAt(run.cardAnchorPos);
  const manual = r.schema.nodes.embed.create({ ...originalCard.attrs, embeddedContentKey: 'embmanualdifferent' });
  r.view.dispatch(r.view.state.tr.insert(r.view.state.doc.content.size, manual));
  const reopened = await openEditor(t, r), original = reopened.doc();
  await reopened.editor.patch('resumeFixed300()');
  assert.deepEqual(reopened.doc(), original);
  assert.equal(reopened.state.nativeCardRequests.length, 1);
});

test('the original .76 end-of-image anchor is recoverable when the unsaved card has vanished', { skip: !dependencies }, async t => {
  const r = await legacySplitCardDraft(t);
  const pos = r.editor.readRun().cardAnchorPos;
  r.view.dispatch(r.view.state.tr.delete(pos, pos + r.view.state.doc.nodeAt(pos).nodeSize));
  const original = r.doc().content;
  const reopened = await openEditor(t, r);
  await reopened.editor.patch('resumeFixed300()');
  assert.equal(reopened.editor.readRun().stage, 'complete', reopened.state.statuses.at(-1)?.text);
  const current = reopened.doc().content, types = current.map(node => node.type);
  assert.deepEqual(current.filter(node => node.type !== 'embed'), original);
  assert.deepEqual(types.slice(types.lastIndexOf('image'), types.lastIndexOf('image') + 4), ['image', 'horizontal_rule', 'embed', 'embed']);
  assert.equal(reopened.state.nativeCardRequests.length, 3);
});

test('a cursor between consecutive creators cannot split their audited sections', { skip: !dependencies }, async t => {
  const r = await openEditor(t);
  await prepared(r);
  await r.auto.start(options);
  let secondHeading;
  r.view.state.doc.forEach((node, pos) => { if (node.type.name === 'heading' && node.textContent === 'いお') secondHeading = pos; });
  const anchors = { tappedAnchor: secondHeading };
  await r.page.__MUMEI_PROFILE_CARD_ENSURE_CARDS_READY__(r.view, anchors);
  const lastImageEnd = r.editor.patch('ownedImagesForRun(view,readRun()).at(-1).pos + ownedImagesForRun(view,readRun()).at(-1).node.nodeSize');
  assert.equal(anchors.tappedAnchor, lastImageEnd + r.view.state.doc.nodeAt(lastImageEnd).nodeSize);
  const beforeIndex = { tappedAnchor: 0 };
  await r.page.__MUMEI_PROFILE_CARD_ENSURE_CARDS_READY__(r.view, beforeIndex);
  assert.equal(beforeIndex.tappedAnchor, 0);
});
