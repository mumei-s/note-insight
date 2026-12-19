import test from 'node:test';
import assert from 'node:assert/strict';
import * as React from 'react';
import { sceneFixture } from './react-scene-fixture.mjs';

const source = 'https://assets.st-note.com/production/uploads/images/123/avatar.jpg';
test('アイコンは接近時に表示密度に合わせて取得し、縮小エラーなら原寸に戻す', async t => {
  const h = await sceneFixture(t);
  const seen = new Set();
  let fire;
  h.w.devicePixelRatio = 2;
  h.w.IntersectionObserver = class {
    constructor(callback) { fire = callback; }
    observe(target) { seen.add(target); }
    unobserve(target) { seen.delete(target); }
  };
  const {CreatorAvatar} = h.load('src/creator-avatar.tsx');
  const show = image => h.render(CreatorAvatar, {image, noteId:'author'});
  const img = () => h.w.document.querySelector('img');
  const original = source + '?width=1400&fit=bounds';
  await show(original);
  assert.equal(img(), null);
  const [target] = seen;
  assert.ok(target);
  await React.act(async () => fire([{target, isIntersecting:false}]));
  assert.equal(img(), null);
  await React.act(async () => fire([{target, isIntersecting:true, boundingClientRect:{width:48}}]));
  assert.equal(seen.size, 0);
  assert.equal(img().src, source + '?width=120&fit=bounds');
  await React.act(async () => { img().dispatchEvent(new h.w.Event('error')); });
  assert.equal(img().src, original);
  for (const url of [source + '?width=80', source + '?signature=sample', source + '?fit=crop', source + '?width=1000&width=400', source + '.gif', 'https://other.example/avatar.jpg']) {
    await show(url);
    assert.equal(img().src, url);
  }
});

test('画面範囲の監視が使えない環境でも画像を表示し、未送信の不要な照会を取り消す', async t => {
  let requests = 0;
  const h = await sceneFixture(t, {fetch: async () => { requests++; return Response.json({items:[]}); }});
  const {CreatorAvatar} = h.load('src/creator-avatar.tsx');
  await h.render(CreatorAvatar, {noteId:'old'});
  await h.render(CreatorAvatar, {noteId:'updated', image:source});
  assert.equal(h.w.document.querySelector('img').src, source);
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(requests, 0);
});
