import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync('public/note-profile-card-likes300-fix-v220.user.js', 'utf8');
const dictionary = readFileSync('public/note-profile-card-paster-kana-readings-v1.txt.gz');
const loader = source.slice(source.indexOf('let creatorIndexReadings=null;'), source.indexOf('function creatorIndexRomaji('));
function runtime(fetch) {
  const ctx = { fetch, Blob, Response, DecompressionStream, AbortController, setTimeout, clearTimeout, stopRequested: false,
    xhr() { throw new Error('Do not use the extension permission-gated request for the public dictionary'); } };
  runInNewContext(loader + '\nglobalThis.load = prepareCreatorIndexReadings; globalThis.lookup = word => creatorIndexReadings?.get(word);', ctx);
  return ctx;
}

test('Japanese creator index uses a credential-free browser request, not the permission-gated extension', async () => {
  let calls = 0;
  const r = runtime(async (url, options) => {
    calls++;
    assert.equal(new URL(url).hostname, 'raw.githubusercontent.com');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.mode, 'cors');
    assert.equal(options.redirect, 'error');
    return new Response(dictionary);
  });
  await r.load([{ creator: 'アオ' }]);
  assert.equal(calls, 0);
  await r.load([{ creator: '日本' }]);
  assert.match(r.lookup('日本'), /ニホン/);
  await r.load([{ creator: '日本' }]);
  assert.equal(calls, 1);
});

test('the dictionary can retry after a network failure without falling back to a permission tab', async () => {
  let calls = 0;
  const r = runtime(async () => (++calls === 1 ? new Response(null, { status: 503 }) : new Response(dictionary)));
  await assert.rejects(r.load([{ creator: '日本' }]), { code: 'READING_NETWORK', message: /保存済みの位置から「再開」/ });
  assert.equal(r.lookup('日本'), undefined);
  await r.load([{ creator: '日本' }]);
  assert.match(r.lookup('日本'), /ニホン/);
});

test('a dropped connection can retry while a missing or damaged dictionary stops the batch', async () => {
  const creators = [{ creator: '日本' }];
  const disconnected = runtime(async () => { throw new TypeError('Failed to fetch'); });
  await assert.rejects(disconnected.load(creators), { code: 'READING_NETWORK' });
  for (const response of [new Response(null, { status: 404 }), new Response('broken gzip payload')]) {
    const r = runtime(async () => response);
    await assert.rejects(r.load(creators), error => error.code !== 'READING_NETWORK');
    assert.equal(r.lookup('日本'), undefined);
  }
});
