import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { dependencies, runtime } from './fixtures/profile-card-quality-runtime.mjs';

const draft = 'naaaaaaaaaaaa';
const firstRun = { articleKey: draft, createdAt: 1, stage: 'cards_building', rows: [], cardKeys: [] };
const nextRun = { ...firstRun, createdAt: 2 };
const stay = { stayInEditor: true };

async function editor(t) {
  const r = await runtime();
  t.after(() => r.close());
  r.editor.writeRun(firstRun);
  await r.page.__MUMEI_PROFILE_CARD_RUN_STORE__.flush();
  return r;
}

function saveButton(inHeader) {
  const attrs = new Map();
  return { textContent: '下書き保存', getClientRects: () => [{}], clicks: 0,
    closest(query) { return query === 'header,[role="banner"]' && inHeader ? this : null; },
    getAttribute: key => attrs.get(key) ?? null, hasAttribute: key => attrs.has(key),
    setAttribute: (key, value) => attrs.set(key, value), removeAttribute: key => attrs.delete(key),
    click() { assert.equal(attrs.get('type'), 'button'); this.clicks++; },
  };
}

test('card checkpoint saves remain in the editor and never click a same-label control outside the native header', { skip: !dependencies }, async t => {
  const r = await editor(t);
  delete r.page.noteEditor;
  const header = saveButton(true), elsewhere = saveButton(false);
  let candidates = [elsewhere], notice = null;
  r.c.document.querySelectorAll = selector => selector === 'button' ? candidates : notice ? [notice] : [];
  await assert.rejects(r.core.saveOnce('カードを保存', stay), /一意に確認/);
  assert.equal(elsewhere.clicks, 0);
  candidates = [elsewhere, header];
  const click = header.click.bind(header);
  header.click = () => { click(); notice = { textContent: '下書きを保存しました', getClientRects: () => [{}], closest: () => null }; };
  assert.equal(await r.core.saveOnce('カードを保存', stay), true);
  assert.equal(header.clicks, 1);
  assert.equal(elsewhere.clicks, 0);
  assert.equal(r.editor.readRun().draftSaveState, 'confirmed');
});

test('note’s reusable success flash confirms consecutive header saves only after the earlier flash leaves', { skip: !dependencies }, async t => {
  const r = await editor(t);
  delete r.page.noteEditor;
  const dom = new JSDOM('<header role="navigation"><button>一時保存</button></header><div data-visibility="visible"><div><div data-status="success">下書きを保存しました</div></div></div>');
  t.after(() => dom.window.close());
  const doc = dom.window.document, flash = doc.querySelector('[data-visibility]');
  const button = doc.querySelector('button');
  dom.window.HTMLElement.prototype.getClientRects = () => [{}];
  r.c.document.querySelectorAll = selector => doc.querySelectorAll(selector);
  const clicks = [];
  button.onclick = () => { clicks.push(r.state.clock); };
  let lastShow = r.state.clock;
  r.state.onSaveWait = () => {
    if (flash.dataset.visibility === 'visible' && r.state.clock - lastShow >= 3000) flash.dataset.visibility = 'leaving';
    if (clicks.length && clicks.at(-1) > lastShow) { flash.dataset.visibility = 'visible'; lastShow = r.state.clock; }
  };
  r.core.patch('sleep=async ms=>{await wait(ms);state.onSaveWait()}');
  const started = r.state.clock;
  assert.equal(await r.core.saveOnce('通知先頭カード', stay), true);
  assert.equal(await r.core.saveOnce('通知最後のカード', stay), true);
  assert.equal(clicks.length, 2);
  assert.ok(clicks[0] >= started + 3000);
  assert.ok(clicks[1] >= clicks[0] + 3000);
  assert.equal(r.editor.readRun().draftSaveState, 'confirmed');
});

test('a persistent stale note success flash cannot confirm a fresh header save', { skip: !dependencies }, async t => {
  const r = await editor(t);
  delete r.page.noteEditor;
  const button = saveButton(true);
  const flash = { textContent: '下書きを保存しました', getClientRects: () => [{}], closest: () => null };
  r.c.document.querySelectorAll = selector => selector === 'button' ? [button] : [flash];
  const result = await r.core.saveOnce('保存確認', stay);
  assert.equal(result.confirmed, false);
  assert.equal(button.clicks, 1);
  assert.equal(r.editor.readRun().draftSaveState, 'pending');
});

for (const swap of ['draft', 'run', 'view']) {
  test('a changed ' + swap + ' while the pending receipt is being stored cannot send a native save', { skip: !dependencies }, async t => {
    const r = await editor(t);
    const store = r.page.__MUMEI_PROFILE_CARD_RUN_STORE__, flush = store.flush;
    let changed = false;
    store.flush = async () => {
      await flush();
      if (changed) return;
      changed = true;
      if (swap === 'draft') r.page.location.pathname = '/notes/nbbbbbbbbbbbb/edit';
      if (swap === 'run') r.editor.writeRun(nextRun);
    };
    const options = { ...stay, verify() { if (swap === 'view' && changed) throw Error('editor view changed'); } };
    await assert.rejects(r.core.saveOnce('カードを保存', options), /変わりました|view changed/);
    assert.equal(r.state.saves, 0);
    if (swap === 'run') assert.equal(r.editor.readRun().draftSaveState, undefined);
    if (swap === 'draft') assert.equal(r.editor.readRun(), null);
  });
}

test('a positive response from a previous save cannot mark its replacement run confirmed', { skip: !dependencies }, async t => {
  const r = await editor(t);
  r.page.noteEditor.registerNoteDraft = () => {
    r.state.saves++;
    r.editor.writeRun({ ...nextRun, createdAt: firstRun.createdAt });
    return Promise.resolve({ result: true });
  };
  await assert.rejects(r.core.saveOnce('カードを保存', stay), /変わりました/);
  assert.equal(r.state.saves, 1);
  assert.equal(r.editor.readRun().draftSaveState, undefined);
});

test('a newer save receipt owns confirmation when two saves overlap on the same run', { skip: !dependencies }, async t => {
  const r = await editor(t);
  const store = r.page.__MUMEI_PROFILE_CARD_RUN_STORE__, flush = store.flush;
  let release;
  const firstCheckpoint = new Promise(resolve => { release = resolve; });
  let count = 0;
  store.flush = async () => { await flush(); if (++count === 1) await firstCheckpoint; };
  const first = r.core.saveOnce('前の保存', stay);
  while (!count) await new Promise(resolve => setImmediate(resolve));
  const second = await r.core.saveOnce('続きの保存', stay);
  assert.equal(second, true);
  const receipt = r.editor.readRun().draftSaveRequestId;
  release();
  await assert.rejects(first, /変わりました/);
  assert.equal(r.state.saves, 1);
  assert.equal(r.editor.readRun().draftSaveState, 'confirmed');
  assert.equal(r.editor.readRun().draftSaveRequestId, receipt);
});

test('the update button cannot save a shorter reopened draft over a certified card prefix', { skip: !dependencies }, async t => {
  const r = await editor(t);
  const url = 'https://note.com/someone/n/n0123456789ab', key = 'embcertified';
  r.editor.writeRun({ ...firstRun, rows: [{url}], cardKeys: [{url,key}], creatorIndexCardSaved: {count:1,key,proof:'draft-readback-v1'} });
  await r.page.__MUMEI_PROFILE_CARD_RUN_STORE__.flush();
  const before = r.state.saves, doc = r.doc();
  await assert.rejects(r.editor.patch('profileCardUpdateOptions().save()'), /配布URL/);
  assert.equal(r.state.saves,before);
  assert.deepEqual(r.doc(),doc);
  assert.equal(r.editor.readRun().creatorIndexCardSaved.key,key);
});
