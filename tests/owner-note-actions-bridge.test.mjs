import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const script = readFileSync(new URL('../public/insight-owner-actions.user.js', import.meta.url), 'utf8');
const root = 'https://mumei-s.github.io/note-insight/';
const api = 'https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-access';
const article = 'n1234abcde567';
const magazine = 'ma123456789bc';
const creator = 'midori_group';

function storage(entries = []) {
  const map = new Map(entries);
  return {
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: key => map.delete(key),
  };
}

// Emulates the two independent sessions and records every note-side write.
function harness(options = {}) {
  const page = new URL(options.path || '', root);
  const localStorage = storage([
    ['mumei-insight-access-token', 'test-member-token'],
    ['mumei-insight-active-account-v3', 'ss_yr'],
    ['mumei-insight-saved-accounts-v3', JSON.stringify([{noteId: 'ss_yr', status: 'active', memberToken: 'test-member-token'}])],
  ]);
  const sessionStorage = storage();
  const listeners = [];
  const replies = new Map();
  const calls = [];
  let sessionChecks = 0;
  let sequence = 0;
  const state = {
    noteUser: 'ss_yr', member: 'ss_yr', status: 'active',
    liked: false, added: false, following: false, passive: true,
    ...options.state,
  };
  const window = {
    location: page, localStorage, sessionStorage,
    addEventListener(name, fn) { if (name === 'message') listeners.push(fn); },
    postMessage(value, origin) {
      assert.equal(origin, page.origin);
      if (value.type === 'insight-owner-response') replies.get(value.id)?.(structuredClone(value));
    },
  };
  window.top = window.self = window;

  async function fetch(url, init) {
    assert.equal(String(url), api);
    assert.equal(init.method, 'POST');
    assert.equal(JSON.parse(init.body).action, 'session');
    assert.equal(new Headers(init.headers).get('X-Insight-Token'), 'test-member-token');
    sessionChecks++;
    return Response.json({ok: true, application: {status: state.status, noteId: state.member}});
  }

  function note(request) {
    const url = new URL(request.url);
    const method = request.method || 'GET';
    assert.equal(url.origin, 'https://note.com');
    assert.equal(request.anonymous, url.pathname.endsWith('/contents'));
    assert.equal(new Headers(request.headers).get('X-Requested-With'), 'XMLHttpRequest');
    calls.push({method, path: url.pathname, body: request.data});
    const profile = {urlname: creator, id: 19, followings: {actively: state.following, passively: state.passive}};
    const post = {id: 83, key: article, name: 'みどりの記事', isLiked: state.liked, user: profile};
    const listEntry = {key: magazine, name: 'スキの記録', is_added: state.added};
    const paths = {
      '/api/v2/current_user': () => ({user: {urlname: state.noteUser}}),
      ['/api/v2/creators/' + creator]: () => profile,
      ['/api/v2/creators/' + creator + '/contents']: () => ({contents: [post], isLastPage: true}),
      ['/api/v3/notes/' + article]: () => post,
      '/api/v1/my/magazines': () => ({magazines: [listEntry]}),
    };
    let data;
    let status = 200;
    if (method === 'GET') {
      assert.ok(paths[url.pathname], method + ' ' + url.pathname);
      data = paths[url.pathname]();
      options.afterRead?.(url, state, localStorage, sessionStorage);
    } else {
      assert.equal(method, 'POST');
      status = options.writeStatus ?? 200;
      data = {};
      if (status === 200 && !options.skipVerification) {
        if (url.pathname === '/api/v3/notes/' + article + '/likes') state.liked = true;
        else if (url.pathname === '/api/v1/our/magazines/' + magazine + '/notes') state.added = true;
        else if (url.pathname === '/api/v3/users/19/following') state.following = true;
        else assert.fail('Unexpected note write to ' + url.pathname);
      }
    }
    const json = options.envelope?.(url, data, state) ?? {data};
    const result = {status, responseText: JSON.stringify(json), finalUrl: url.href};
    if (!options.promiseOnly) queueMicrotask(() => request.onload(result));
    return Promise.resolve(result);
  }
  const grant = options.legacy ? {GM_xmlhttpRequest: note} : {GM: {xmlHttpRequest: note}};
  vm.runInNewContext(script, {
    window, self: window, top: window, location: page, localStorage, sessionStorage,
    URL, URLSearchParams, Headers, AbortController, AbortSignal, fetch, console, crypto: globalThis.crypto,
    setTimeout: (fn, delay) => setTimeout(fn, delay < 5000 ? 0 : delay), clearTimeout, ...grant,
  });
  function event(data, overrides) {
    for (const fn of listeners) fn({origin: page.origin, source: window, data, ...overrides});
  }
  function run(action, args = {}) {
    const id = 'test-bridge-message-' + (++sequence);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('No response to ' + action)), 1000);
      replies.set(id, value => { clearTimeout(timer); replies.delete(id); resolve(value); });
      event({type: 'insight-owner-request', id, action, ...args});
    });
  }
  return {run, event, state, calls, localStorage, sessionStorage, listeners, sessionChecks: () => sessionChecks, writes: () => calls.filter(x => x.method !== 'GET')};
}

test('both userscript request grants resolve the current owner and creator articles', async () => {
  for (const legacy of [false, true]) {
    const h = harness({legacy});
    assert.deepEqual((await h.run('ping')).result, {owner: true});
    assert.deepEqual((await h.run('articles', {creator})).result.articles, [{key: article, title: 'みどりの記事'}]);
    assert.deepEqual(h.writes(), []);
  }
});

test('every write requires the active owner both in INSIGHT and on note', async () => {
  for (const state of [{member: 'someone_else'}, {status: 'revoked'}, {noteUser: 'another_account'}]) {
    const h = harness({state});
    h.sessionStorage.setItem('insight-owner-follow-enabled', '1');
    for (const action of ['like', 'add', 'follow']) {
      assert.equal((await h.run(action, {article, magazine, creator})).ok, false);
    }
    assert.deepEqual(h.writes(), []);
  }
});

test('a note account switch during article resolution prevents the write', async () => {
  const h = harness({afterRead(url, state) {
    if (url.pathname === '/api/v3/notes/' + article) state.noteUser = 'another_account';
  }});
  assert.equal((await h.run('like', {article})).ok, false);
  assert.deepEqual(h.writes(), []);
});

test('a like is verified and a repeated click leaves the existing like in place', async () => {
  const h = harness();
  assert.deepEqual((await h.run('like', {article})).result, {already: false});
  assert.deepEqual((await h.run('like', {article})).result, {already: true});
  assert.equal(h.writes().length, 1);
  assert.equal(h.writes()[0].path, '/api/v3/notes/' + article + '/likes');
});

test('lists editable magazines and can only add once to an eligible magazine', async () => {
  const h = harness();
  assert.deepEqual((await h.run('magazines', {article})).result.magazines, [
    {key: magazine, title: 'スキの記録', added: false},
  ]);
  assert.equal((await h.run('add', {article, magazine: 'm333333333333'})).ok, false);
  assert.deepEqual(h.writes(), []);
  assert.deepEqual((await h.run('add', {article, magazine})).result, {already: false});
  assert.deepEqual((await h.run('add', {article, magazine})).result, {already: true});
  assert.equal(h.writes().length, 1);
  assert.equal(h.writes()[0].path, '/api/v1/our/magazines/' + magazine + '/notes');
  assert.deepEqual(JSON.parse(h.writes()[0].body), {note_key: article, note_id: 83});
});

test('follow is off by default, and outgoing and incoming relationships are independent', async () => {
  const h = harness({state: {passive: true, following: false}});
  assert.equal((await h.run('follow', {creator})).ok, false);
  assert.deepEqual(h.writes(), []);
  h.sessionStorage.setItem('insight-owner-follow-enabled', '1');
  assert.deepEqual((await h.run('follow', {creator})).result, {already: false});
  assert.deepEqual((await h.run('follow', {creator})).result, {already: true});
  assert.deepEqual(h.writes().map(x => [x.method, x.path]), [['POST', '/api/v3/users/19/following']]);
});

test('unconfirmed or failed writes do not report success or retry automatically', async () => {
  for (const options of [{skipVerification: true}, {writeStatus: 429}]) {
    const h = harness(options);
    assert.equal((await h.run('like', {article})).ok, false);
    assert.equal(h.writes().length, 1);
  }
});

test('concurrent requests to like the same article send one mutation', async () => {
  const h = harness();
  const replies = await Promise.all([h.run('like', {article}), h.run('like', {article})]);
  assert.ok(replies.some(reply => reply.ok));
  assert.equal(h.writes().length, 1);
});

test('messages from other origins or windows cannot initiate requests', async () => {
  const h = harness();
  const data = {type: 'insight-owner-request', id: 'test-bridge-message-foreign', action: 'like', article};
  h.event(data, {origin: 'https://example.org'});
  h.event(data, {source: {}});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.calls, []);
});

test('installation detection has no session or article side effects', async () => {
  const h = harness({state: {member: '', noteUser: ''}});
  assert.deepEqual((await h.run('probe')).result, {installed: true});
  assert.equal(h.sessionChecks(), 0);
  assert.deepEqual(h.calls, []);
});

test('explicit logout and switching active account block stale tab actions', async () => {
  for (const [key, value] of [
    ['mumei-insight-explicit-logout:ss_yr', '1'],
    ['mumei-insight-active-account-v3', 'someone_else'],
  ]) {
    const h = harness();
    h.localStorage.setItem(key, value);
    assert.equal((await h.run('like', {article})).ok, false);
    assert.deepEqual(h.writes(), []);
  }
});

test('a follow response without an outgoing relationship flag cannot authorize a write', async () => {
  const h = harness({state: {following: undefined, passive: false}});
  h.sessionStorage.setItem('insight-owner-follow-enabled', '1');
  assert.equal((await h.run('follow', {creator})).ok, false);
  assert.deepEqual(h.writes(), []);
});

test('creator and article actions accept the alternative note response envelopes', async () => {
  const h = harness({promiseOnly: true, envelope(url, data, state) {
    switch (url.pathname) {
      case '/api/v3/notes/' + article:
        return {data: {note: {id: 83, slug: article}, hasLiked: state.liked}, belonging_magazine_keys: state.added ? [magazine] : []};
      case '/api/v1/my/magazines':
        return {data: {}, magazines: [{key: magazine, name: '追加先'}]};
      case '/api/v2/creators/' + creator:
        return {data: {user: {urlname: creator, id: 19}, isFollowing: state.following}};
      default: return {data};
    }
  }});
  h.sessionStorage.setItem('insight-owner-follow-enabled', '1');
  for (const [action, args] of [['like', {article}], ['add', {article, magazine}], ['follow', {creator}]]) {
    assert.deepEqual((await h.run(action, args)).result, {already: false});
    assert.deepEqual((await h.run(action, args)).result, {already: true});
  }
  assert.equal(h.writes().length, 3);
});

test('query and hash member routes load the bridge, unrelated Pages documents do not', async () => {
  for (const path of ['', '?tab=insight', '#member', 'index.html?tab=insight#member']) {
    const h = harness({path});
    assert.deepEqual((await h.run('probe')).result, {installed: true});
  }
  for (const path of ['boost-app/', 'notification-connection.html', '/another-project/']) {
    assert.equal(harness({path}).listeners.length, 0);
  }
});

test('public creator picker orders by publication time and filters drafts, shares and unverified authors', async () => {
  const old = 'n000000000001', recent = 'n000000000002', newer = 'n000000000003';
  const july = '2026-07-01T01:00:00Z', june = '2026-06-01T00:00:00Z', april = '2026-04-01T01:00:00Z';
  const profile = {urlname: creator};
  const entries = [
    {key: old, name: '固定済み', publishAt: april, user: profile, isPinned: true},
    {key: recent, name: '1本前', published_at: june, note_url: 'https://note.com/' + creator + '/n/' + recent},
    {key: 'n000000000004', name: '他の人', user: {urlname: 'other'}},
    {key: 'n000000000005', name: '作成者なし'},
    {key: 'n000000000006', name: '下書き', user: profile, status: 'draft'},
    {key: 'n000000000007', name: '非公開', user: profile, isPublic: false},
    {key: 'n000000000008', user: profile, url: 'https://note.com/other/n/n000000000008'},
    {content: {key: newer, name: '最新', publish_at: july, user: profile}},
  ];
  const h = harness({envelope(url, data) {
    return url.pathname.endsWith('/contents') ? {data: {contents: entries}, is_last_page: true} : {data};
  }});
  assert.deepEqual((await h.run('articles', {creator})).result, {
    articles: [[newer, '最新', july], [recent, '1本前', june], [old, '固定済み', april]].map(
      ([key, title, date]) => ({key, title, publishedAt: Date.parse(date)})), hasMore: false,
  });
});

test('an empty intermediate page does not hide later public articles', async () => {
  const pages = [];
  const h = harness({envelope(url, data) {
    if (!url.pathname.endsWith('/contents')) return {data};
    const page = Number(url.searchParams.get('page'));
    pages.push(page);
    if (page === 1) return {data: {contents: [{key: article, user: {urlname: 'other'}}], isLastPage: false}};
    if (page === 2) return {data: {contents: [], isLastPage: false}};
    return {data};
  }});
  for (const page of [1, 2]) {
    assert.deepEqual((await h.run('articles', {creator, page})).result, {articles: [], hasMore: true});
  }
  assert.deepEqual((await h.run('articles', {creator, page: 3})).result, {
    articles: [{key: article, title: 'みどりの記事'}], hasMore: false,
  });
  assert.deepEqual(pages, [1, 2, 3]);
});
