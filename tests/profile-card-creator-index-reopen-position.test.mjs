import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { dependencies, runtime } from './fixtures/profile-card-quality-runtime.mjs';

const path = 'public/note-profile-card-likes300-fix-v220.user.js';
const current = readFileSync(path, 'utf8');
let old;
try {
  old = execFileSync('git', ['show', '2fe1884:' + path], { encoding: 'utf8', maxBuffer: 3_000_000, stdio: ['ignore', 'pipe', 'ignore'] });
} catch {}
const skip = !dependencies || !old ? 'The released v2.9.74 script and ProseMirror fixture are required' : false;
const period = { fromDate: '2026-11-24', toDate: '2026-11-25', articleKey: '', timezone: 'Asia/Tokyo' };
const names = ['あい  |  ひかり', 'いろ  |  ひかり', 'うた'];

async function interrupted(t, phase) {
  const r = await runtime({ moduleCode: old, count: names.length, requestMutator(url, data) {
    const id = new URL(url).pathname.match(/\/creators\/quality_person_([012])$/);
    if (id) {
      data.data.creator.nickname = names[Number(id[1])];
      data.data.creator.profile = '写真を撮ります。';
    }
    return data;
  } });
  t.after(() => r.close());
  const people = r.people.slice(0, names.length).map(person => ({ ...person, likedAt: '2026-11-24T04:00:00Z', likedArticleKey: 'n123456789abc' }));
  const store = r.page.__MUMEI_PROFILE_CARD_PREP_STORE__;
  const bridge = { creatorIndex: true, scope: 'filtered-likes', choice: 'latest', historyFilter: period, at: 1870, people };
  store.write({ creatorIndex: true, creatorIndexBridge: bridge, choice: 'latest', historyFilter: period });
  await store.flush();
  const operation = phase === 'uploaded' ? 'finishCreatorIndexEntry' : 'assertCreatorIndexEntry';
  r.editor.patch(`const previous = ${operation}; ${operation} = (view, row, ...rest) => {
    if (row.urlname === 'quality_person_1') throw Error('fixture interrupted before checkpoint');
    return previous(view, row, ...rest);
  };`);
  await r.editor.createFixed300({ creatorIndex: true, mode: 'all', count: 0, target: Infinity, choice: 'latest', historyFilter: period });
  assert.ok(r.editor.readRun(), r.state.statuses.at(-1)?.text);
  const pending = r.editor.readRun().pendingCreatorIndex;
  assert.equal(pending.id, 'generated-2');
  assert.equal(r.editor.readRun().items.length, 1);
  const headings = [];
  r.view.state.doc.forEach((node, pos) => { if (node.type.name === 'heading') headings.unshift({ node, pos }); });
  for (const { node, pos } of headings) {
    const shorter = node.type.create(node.attrs, r.schema.text(node.textContent.replace(/ {2}/g, ' ')), node.marks);
    r.view.dispatch(r.view.state.tr.replaceWith(pos, pos + node.nodeSize, shorter));
  }
  return r;
}

for (const phase of ['uploaded', 'inserted']) {
  test('v2.9.74 recovers the ' + phase + ' image at the shifted position after HTML collapses previous heading spaces', { skip }, async t => {
    const r = await interrupted(t, phase);
    const resumed = await r.reload({ moduleCode: current });
    t.after(() => resumed.close());
    await resumed.editor.createFixed300();
    const result = resumed.editor.readRun();
    assert.equal(result.stage, 'images_ready', resumed.state.statuses.at(-1)?.text);
    assert.deepEqual(Array.from(result.items, entry => entry.id), ['generated-1', 'generated-2', 'generated-3']);
    assert.equal(resumed.state.serial, 3);
    const doc = resumed.doc();
    const headings = doc.content.filter(node => node.type === 'heading').map(node => node.content[0].text);
    assert.equal(headings[0], names[0].replace(/ {2}/g, ' '));
    assert.deepEqual(headings.map(value => value.replace(/ {2}/g, ' ')), names.map(value => value.replace(/ {2}/g, ' ')));
    assert.equal(doc.content.filter(node => node.type === 'horizontal_rule').length, names.length);
    await resumed.editor.createFixed300();
    assert.deepEqual(resumed.doc(), doc);
    assert.equal(resumed.state.serial, 3);
  });
}

test('changed prose after the interrupted section prevents adopting a shifted position', { skip }, async t => {
  const r = await interrupted(t, 'inserted');
  const positions = [];
  r.view.state.doc.forEach((node, pos) => { if (node.type.name === 'horizontal_rule') positions.push(pos + node.nodeSize); });
  r.view.dispatch(r.view.state.tr.insert(positions.at(-1), r.para('ここに手書きの追記')));
  const before = r.doc();
  const resumed = await r.reload({ moduleCode: current });
  t.after(() => resumed.close());
  await resumed.editor.createFixed300();
  assert.equal(resumed.state.statuses.at(-1).bad, true);
  assert.match(resumed.state.statuses.at(-1).text, /再開位置とアップロード記録/);
  assert.equal(resumed.editor.readRun().items.length, 1);
  assert.equal(resumed.state.serial, 2);
  assert.deepEqual(resumed.doc(), before);
});
