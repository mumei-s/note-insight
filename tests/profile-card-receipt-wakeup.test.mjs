import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

const script = readFileSync('public/note-profile-card-likes300-fix-v220.user.js', 'utf8');
const source = script.slice(script.indexOf('async function waitNewCard('), script.indexOf('function deleteExtraWorkUrl('));
const url = 'https://note.com/fixture/n/n000000000001';

function fixture() {
  let now = 1000;
  const timers = new Map(), rows = [];
  const state = { notify: null, disconnected: false, checks: 0 };
  class Observer {
    constructor(callback) { state.notify = callback; }
    observe() {}
    disconnect() { state.disconnected = true; }
  }
  const view = { dom: { nodeType: 1, ownerDocument: { defaultView: { MutationObserver: Observer } } } };
  const ctx = {
    Date: { now: () => now }, stopRequested: false, embedNodes: () => rows,
    cardKey: row => row.key, genuineCard: (row, target) => row.url === target,
    setTimeout: (fn, ms) => { timers.set(fn, now + ms); return fn; },
    clearTimeout: fn => timers.delete(fn),
  };
  const wait = runInNewContext(source + '\nwaitNewCard', ctx);
  return { rows, state, timers, start(attempt = {}) {
    return wait(view, url, new Set(['preexisting']), attempt, 45000, row => { state.checks++; return row.receipt; });
  }, async tick(ms) {
    now += ms;
    for (const [fn, deadline] of timers) if (deadline <= now) fn();
    await Promise.resolve();
  } };
}

test('DOM updates wake verification immediately but foreign, pre-existing and unreceipted embeds cannot pass', async () => {
  const r = fixture(), pending = r.start();
  assert.equal(r.timers.size, 1);
  r.rows.push({ url, key: 'preexisting', receipt: true }, { url: 'other', key: 'foreign', receipt: true });
  const ours = { url, key: 'new', receipt: false };
  r.rows.push(ours);
  r.state.notify();
  await Promise.resolve();
  assert.equal(r.state.checks, 1);
  assert.equal(r.state.disconnected, false);
  ours.receipt = true;
  r.state.notify();
  assert.equal(await pending, ours);
  assert.equal(r.timers.size, 0);
  assert.equal(r.state.disconnected, true);
});

test('a receipt without a DOM mutation is found on the existing 60ms fallback', async () => {
  const r = fixture(), pending = r.start(), ours = { url, key: 'new', receipt: true };
  r.rows.push(ours);
  await r.tick(59);
  assert.equal(r.state.checks, 0);
  await r.tick(1);
  assert.equal(await pending, ours);
  assert.equal(r.state.disconnected, true);
});

test('the verification loop releases its observer when the originating editor is replaced', async () => {
  const r = fixture();
  let detached = false;
  const pending = r.start({ verifyView() { if (detached) throw Error('different editor'); } });
  detached = true;
  await r.tick(60);
  await assert.rejects(pending, /different editor/);
  assert.equal(r.state.disconnected, true);
  assert.equal(r.timers.size, 0);
});

test('HTTP 403 and 429 keep their original late-receipt grace and propagate without resubmission', async () => {
  for (const status of [403, 429]) {
    const r = fixture(), error = Object.assign(Error('HTTP ' + status), { status });
    const pending = r.start({ error });
    await r.tick(2499);
    assert.equal(r.state.disconnected, false);
    await r.tick(60);
    await assert.rejects(pending, reason => reason === error);
    assert.equal(r.state.disconnected, true);
  }
});
