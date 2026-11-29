import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { dependencies, runtime } from './fixtures/profile-card-quality-runtime.mjs';

const path = 'public/note-profile-card-likes300-fix-v220.user.js';
const current = readFileSync(path, 'utf8');
let old;
try {
  old = execFileSync('git', ['show', 'c24bb21e8ca9f313dc09bee5aed5a4aff10d4eab:' + path], {
    encoding: 'utf8', maxBuffer: 3000000, stdio: ['ignore', 'pipe', 'ignore'],
  });
} catch {}

const cards = doc => doc.content.filter(node => node.type === 'embed');
const authored = doc => doc.content.filter(node => node.type !== 'embed');

function stopAfter(r, limit) {
  const store = r.page.__MUMEI_PROFILE_CARD_RUN_STORE__, flush = store.flush.bind(store), docs = [];
  store.flush = async () => {
    const out = await flush(), run = store.read();
    if (run?.stage === 'cards_building' && !run.pendingCard && run.cardKeys.length) {
      docs[run.cardKeys.length] = r.doc();
      if (run.cardKeys.length === limit) {
        store.flush = flush;
        throw Error('simulated renderer exit');
      }
    }
    return out;
  };
  return docs;
}

async function reopen(t, run, doc) {
  const value = run.schema.nodeFromJSON(doc);
  run.view.state = dependencies.EditorState.create({ schema: run.schema, doc: value });
  const next = await run.reload({ moduleCode: current });
  t.after(() => next.close());
  return next;
}

for (const flow of ['normal', 'history']) {
  test(flow + ' .78 native prefix survives a renderer exit and only missing URLs are pasted on resume', {skip: !dependencies || !old}, async t => {
    const r = await runtime({ moduleCode: old, count: 4 });
    t.after(() => r.close());
    await r[flow]();
    const untouched = authored(r.doc()), beforeSaves = r.state.saves, snapshots = stopAfter(r, 3);
    await r.core.createCardsAtTap();
    assert.equal(r.state.saves, beforeSaves, 'the released .78 ordinary run did not save its prefix');
    const run = r.editor.readRun();
    assert.equal(run.cardKeys.length, 3);
    assert.ok(run.cardKeys.every(record => !record.nativeNode));
    const next = await reopen(t, r, snapshots[2]), articles = Array.from(run.rows, row => row.url);
    await next.page.__MUMEI_PROFILE_CARD_CREATE_CARDS_AT_TAP__({resume:true});
    const state = next.editor.readRun();
    assert.equal(state.stage, 'complete', next.state.statuses.at(-1)?.text);
    assert.deepEqual(Array.from(next.state.nativeCardRequests).slice(3), articles.slice(2));
    assert.deepEqual(cards(next.doc()).slice(0,2), cards(snapshots[2]));
    assert.deepEqual(authored(next.doc()), untouched);
    assert.equal(state.creatorIndexCardSaved.count, articles.length);
    assert.equal(state.creatorIndexCardSaved.proof, 'draft-readback-v1');
    assert.deepEqual(Array.from(state.cardKeys, record=>record.key), cards(next.doc()).map(node=>node.attrs.embeddedContentKey));
  });
}

test('ordinary ② records a real partial draft before the renderer exits and resumes without sending its saved cards again', {skip: !dependencies}, async t => {
  const r = await runtime({ count: 13 });
  t.after(() => r.close());
  await r.normal();
  const snapshots = stopAfter(r, 12);
  await r.core.createCardsAtTap();
  const run = r.editor.readRun();
  assert.equal(run.creatorIndexCardSaved.count, 11);
  assert.equal(run.creatorIndexCardSaved.proof, 'draft-readback-v1');
  const next = await reopen(t, r, snapshots[11]);
  await next.core.createCardsAtTap({resume:true});
  assert.equal(next.editor.readRun().stage, 'complete', next.state.statuses.at(-1)?.text);
  assert.deepEqual(Array.from(next.state.nativeCardRequests), Array.from(run.rows,row=>row.url));
  assert.deepEqual(cards(next.doc()).slice(0,12), cards(snapshots[12]));
});

test('a manually inserted lookalike cannot become an ordinary recovery receipt', { skip: !dependencies || !old }, async t => {
  const r = await runtime({moduleCode:old,count:4});
  t.after(() => r.close());
  await r.history();
  const snapshots = stopAfter(r, 3);
  await r.core.createCardsAtTap();
  const shown = snapshots[2];cards(shown)[1].attrs.embeddedContentKey = 'embmanual';
  const next = await reopen(t, r, shown), requests = next.state.nativeCardRequests.length;
  await next.core.createCardsAtTap({resume:true});
  assert.equal(next.state.nativeCardRequests.length, requests);
  assert.deepEqual(next.doc(), shown);
  assert.match(next.state.statuses.at(-1).text,/手動カード|識別子/);
});
