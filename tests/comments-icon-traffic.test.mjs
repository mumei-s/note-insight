import test from 'node:test';
import assert from 'node:assert/strict';
import * as React from 'react';
import { sceneFixture, pause } from './react-scene-fixture.mjs';

const page = Array.from({length: 500}, (_, index) => ({
  comment_key: 'comment_' + index, body: '本文 ' + index,
  actor_name: '相手 ' + index, actor_url: 'https://note.com/person_' + index,
  occurred_at: new Date(Date.UTC(2026, 9, 10) - index * 1000).toISOString(),
}));

async function fixture(t, rows, lowData = false) {
  const requests = [], snapshots = [], observed = new Map();
  class Observer {
    constructor(callback) { this.callback = callback; }
    observe(el) { observed.set(el, this); }
    unobserve(el) { observed.delete(el); }
    disconnect() { for (const [el, owner] of observed) if (owner === this) observed.delete(el); }
  }
  const h = await sceneFixture(t, {
    globals: {IntersectionObserver: Observer},
    dependencies: {
      './owner-note-actions': {OwnerNoteActions: ({children}) => children},
      './insight-persistent-cache': {
        readInsightSnapshot: async () => null,
        writeInsightSnapshot: async (_, value) => snapshots.push(value),
      },
    },
    fetch: async (url, init) => {
      if (url.endsWith('/insight-comment-refresh')) return Response.json({ok: true, configured: true});
      if (url.endsWith('/insight-comment-events')) return Response.json({ok: true, rows, total: rows.length});
      assert.ok(url.endsWith('/creator-icons'), url);
      const {noteIds} = JSON.parse(init.body);
      requests.push(Array.from(noteIds));
      return Response.json({items: noteIds.map(noteId => ({noteId, image: 'https://images.test/' + noteId + '.png'}))});
    },
  });
  h.w.IntersectionObserver = Observer;
  h.w.localStorage.setItem('mumei-insight-access-token', 'fixture-token');
  if (lowData) h.w.document.documentElement.dataset.insightLowData = '1';
  const Comments = h.load('src/member-insight-comments-final.tsx').MemberInsightCommentsFinal;
  const render = revision => h.render(Comments, {noteId: 'ss_yr', revision});
  const articles = () => [...h.w.document.querySelectorAll('.micf-event-list article')];
  const show = async (...indexes) => {
    await React.act(async () => {
      for (const index of indexes) {
        const item = articles()[index];
        for (const [target, observer] of [...observed]) {
          if (item.contains(target)) observer.callback([{target, isIntersecting: true, boundingClientRect: {width: 40}}], observer);
        }
      }
      await pause();
    });
    await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
  };
  await render(0);
  return {...h, requests, snapshots, articles, render, show};
}

test('500件の履歴を保持し、画面に近いコメントの相手だけを重複なく取得する', async t => {
  const h = await fixture(t, page);
  assert.equal(h.articles().length, 120);
  assert.equal(h.snapshots[0].rows.length, 500);
  await h.show(0, 1, 2, 3);
  t.diagnostic('avatar requests ' + h.requests.length + ', submitted IDs ' + h.requests.flat().length);
  assert.equal(h.requests.length, 1);
  assert.deepEqual(h.requests.flat().sort(), ['person_0', 'person_1', 'person_2', 'person_3']);
  assert.equal(h.articles()[3].querySelector('img').src, 'https://images.test/person_3.png');
  await h.click(h.w.document.querySelector('.micf-more button'));
  assert.equal(h.articles().length, 240);
  await h.show(120);
  assert.equal(h.articles()[120].querySelector('img').src, 'https://images.test/person_120.png');
  await h.render(1);
  await h.show(0, 120);
  assert.equal(h.requests.flat().length, 5);
  assert.equal(h.snapshots.at(-1).rows[0].actor_image_url, null);
});

test('別の行にある同一人物のアイコンは再利用し、別人や識別不能な行へ転用しない', async t => {
  const h = await fixture(t, [
    page[0], {...page[1], actor_url: 'https://note.com/PERSON_0', actor_image_url: 'https://images.test/saved.png'},
    {...page[2], actor_url: null}, {...page[3], actor_name: page[0].actor_name},
  ]);
  await h.show(0, 1, 2, 3);
  assert.equal(h.articles()[0].querySelector('img').src, 'https://images.test/saved.png');
  assert.equal(h.articles()[2].querySelector('img'), null);
  assert.equal(h.articles()[3].querySelector('img').src, 'https://images.test/person_3.png');
  assert.deepEqual(h.requests.flat(), ['person_3']);
});

test('節約モードではアイコン用の通信を発行せず本文を表示する', async t => {
  const h = await fixture(t, page.slice(0, 8), true);
  await h.show(0, 1);
  assert.deepEqual(h.requests, []);
  assert.match(h.articles()[0].textContent, /本文 0/);
});
