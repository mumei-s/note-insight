import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const read = file => readFileSync(new URL('../public/' + file, import.meta.url), 'utf8');
const script = read('insight-owner-actions-runtime-v2.js') + '\n' + read('insight-owner-actions.user.js');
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
      if (['insight-owner-response','insight-owner-bundled-response'].includes(value.type)) replies.get(value.id)?.(structuredClone(value));
    },
  };
  window.top = window.self = window;

  async function fetch(url, init) {
    if (options.nativeFetch && new URL(url).origin === 'https://note.com') return options.nativeFetch(url, init, state);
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
    calls.push({method, path: url.pathname, body: request.data, search: url.search});
    const profile = {urlname: creator, id: 19, followings: {actively: state.following, passively: state.passive}};
    const post = {id: 83, key: article, name: 'みどりの記事', isLiked: state.liked, user: profile};
    const listEntry = {key: magazine, name: 'スキの記録', is_added: state.added};
    const paths = {
      '/api/v3/magazines/add_to_magazines': () => options.catalog?.(url,state) || {},
      '/api/v2/current_user': () => ({user: {urlname: state.noteUser}}),
      '/api/v3/notes/lookup': () => [],
      ['/api/v2/creators/' + creator]: () => profile,
      ['/api/v2/creators/' + creator + '/contents']: () => ({contents: [post], isLastPage: true}),
      ['/api/v3/notes/' + article]: () => post,
      '/api/v1/my/magazines': () => ({magazines: [listEntry]}),
    };
    let data;
    let status = 200;
    if (method === 'GET') {
      if (options.networkError?.(url)) return Promise.reject(new Error('Connection failed'));
      assert.ok(paths[url.pathname], method + ' ' + url.pathname);
      status = options.readStatus?.(url) ?? (url.pathname === '/api/v3/magazines/add_to_magazines' && !options.catalog ? 404 : 200);
      data = paths[url.pathname]();
      options.afterRead?.(url, state, localStorage, sessionStorage);
    } else {
      assert.ok(['POST','DELETE'].includes(method));
      status = options.writeStatus ?? 200;
      data = {};
      if (status === 200 && !options.skipVerification) {
        if (url.pathname === '/api/v3/notes/' + article + '/likes') state.liked = method === 'POST';
        else if (url.pathname === '/api/v3/magazines/' + magazine + '/notes' + (method === 'DELETE' ? '/' + article : '')) state.added = method === 'POST';
        else if (url.pathname === '/api/v3/users/19/following') state.following = method === 'POST';
        else assert.fail('Unexpected note write to ' + url.pathname);
      }
    }
    if (options.lostReply && method !== 'GET') return Promise.reject(new Error('Connection interrupted'));
    const json = options.envelope?.(url, data, state) ?? {data};
    const result = {status, responseText: JSON.stringify(json), finalUrl: url.href};
    if (!options.promiseOnly) queueMicrotask(() => request.onload(result));
    return Promise.resolve(result);
  }
  const grant = options.legacy ? {GM_xmlhttpRequest: note} : {GM: {xmlHttpRequest: note}};
  vm.runInNewContext(script + (options.both ? '\nInsightOwnerActions.install("notification");' : ''), {
    window, self: window, top: window, location: page, localStorage, sessionStorage, InsightOwnerHandoff: options.handoff, InsightOwnerSession: options.relay, InsightOwnerDevice:options.device, InsightOwnLikeCapture:options.capture, unsafeWindow:options.capture?window:undefined,
    URL, URLSearchParams, Headers, CustomEvent, AbortController, AbortSignal, fetch, console, crypto: globalThis.crypto, document:options.document,
    setTimeout: (fn, delay) => setTimeout(fn, delay < 5000 ? 0 : delay), clearTimeout, ...grant,
  });
  function event(data, overrides) {
    for (const fn of listeners) fn({origin: page.origin, source: window, data, ...overrides});
  }
  function run(action, args = {}, prefix = "insight-owner") {
    const id = 'test-bridge-message-' + (++sequence);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('No response to ' + action)), 1000);
      replies.set(id, value => { clearTimeout(timer); replies.delete(id); resolve(value); });
      event({type: prefix + '-request', id, action, ...args});
    });
  }
  return {run, event, state, calls, localStorage, sessionStorage, listeners, sessionChecks: () => sessionChecks, writes: () => calls.filter(x => x.method !== 'GET')};
}

test('both userscript request grants resolve the current owner and creator articles', async () => {
  for (const legacy of [false, true]) {
    const h = harness({legacy});
    assert.deepEqual((await h.run('ping')).result, {owner: true});
    assert.deepEqual((await h.run('articles', {creator})).result.articles, [{key: article, author:creator, url:'https://note.com/'+creator+'/n/'+article, title: 'みどりの記事'}]);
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
  assert.equal(h.writes()[0].path, '/api/v3/magazines/' + magazine + '/notes');
  assert.deepEqual(JSON.parse(h.writes()[0].body), {note_key: article});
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

test('a delayed like stays pending after one POST and rate limits cannot trigger a replay', async () => {
  const delayed = harness({skipVerification:true});
  assert.deepEqual((await delayed.run('like',{article})).result,{already:false,verified:false});
  assert.equal(delayed.writes().length,1);
  const limited = harness({writeStatus:429});
  const refused = await limited.run('like',{article});
  assert.equal(refused.ok,false);
  assert.equal(refused.code,undefined);
  assert.equal(limited.writes().length,1);
});

test('the note like button uses the authenticated viewer projection, not another note or a changing total', async () => {
  const h = harness({envelope(url, data, state) {
    if (url.pathname === '/api/v3/notes/lookup') {
      assert.equal(url.searchParams.get('keys'),article);
      assert.equal(url.searchParams.get('fields'),'key,is_liked,like_count');
      return {data:[{key:'n000000000000',is_liked:true},{key:article,is_liked:state.liked,like_count:30}]};
    }
    if (url.pathname === '/api/v3/notes/'+article) return {data:{key:article,is_liked:false}};
    return {data};
  }});
  assert.deepEqual((await h.run('like',{article})).result,{already:false});
  assert.deepEqual((await h.run('like',{article})).result,{already:true});
  assert.equal(h.writes().length,1);
  assert.equal(h.writes()[0].body,undefined);
});

test('a missing viewer flag still allows an additive like; a duplicate never sends DELETE', async () => {
  const h = harness({writeStatus:422,envelope(url,data) {
    if (url.pathname === '/api/v3/notes/'+article) return {data:{key:article,like_count:30}};
    if (url.pathname.endsWith('/likes')) return {error:{code:'ALREADY_LIKED'}};
    return {data};
  }});
  assert.deepEqual((await h.run('like',{article})).result,{already:true});
  assert.deepEqual(h.writes().map(write=>write.method),['POST']);
});

test('a definite cross-site CSRF rejection can continue on note; an opaque 403 cannot replay a write',async()=>{
  for (const [error,expected] of [['InvalidAuthenticityToken','NOTE_FIRST_PARTY_REQUIRED'],['forbidden',undefined]]) {
    const h=harness({writeStatus:403,envelope:(url,data)=>url.pathname.endsWith('/likes')?{error}:{data}});
    const response=await h.run('like',{article});
    assert.equal(response.ok,false);assert.equal(response.code,expected);assert.equal(h.writes().length,1);
  }
});

test('a lost response to a committed like is recovered with reads alone',async()=>{
  const h=harness({lostReply:true});
  assert.deepEqual((await h.run('like',{article})).result,{already:false});
  assert.equal(h.writes().length,1);
  assert.equal(h.calls.at(-1).method,'GET');
});

test('first-party like mirrors the note XSRF cookie only to note and sends an empty-body POST',async()=>{
  const path='https://note.com/?insight_owner_handoff=90f45892-0c14-4a16-87b1-9d40063c2920';
  let bridge,liked=false,posts=0;
  harness({path,document:{cookie:'other=x; XSRF-TOKEN=fixture%2Fvalue'},handoff:{install(api){bridge=api}},nativeFetch(raw,init){
    const url=new URL(raw);assert.equal(url.origin,'https://note.com');
    assert.equal(init.credentials,'same-origin');assert.equal(init.redirect,'error');
    if (init.method==='POST') {
      assert.equal(url.pathname,'/api/v3/notes/'+article+'/likes');
      assert.equal(new Headers(init.headers).get('X-XSRF-Token'),'fixture/value');
      assert.equal(new Headers(init.headers).get('Content-Type'),null);assert.equal(init.body,undefined);
      posts++;liked=true;return new Response(null,{status:204});
    }
    assert.equal(new Headers(init.headers).get('X-XSRF-Token'),null);
    if(url.pathname==='/api/v2/current_user')return Response.json({data:{urlname:'ss_yr'}});
    if(url.pathname==='/api/v3/notes/lookup')return Response.json({data:[{key:article,is_liked:liked}]});
    assert.fail('unexpected first-party request '+url);
  }});
  assert.ok(bridge);
  assert.deepEqual(structuredClone(await bridge.act({action:'like',article},null,()=>{},()=>{})),{already:false});
  assert.deepEqual(structuredClone(await bridge.act({action:'like',article},null,()=>{},()=>{})),{already:true});
  assert.equal(posts,1);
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
  assert.deepEqual((await h.run('probe')).result, {installed: true, version: '1.5.6'});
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
    assert.deepEqual((await h.run('probe')).result, {installed: true, version: '1.5.6'});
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
      ([key, title, date]) => ({key, author:creator, url:'https://note.com/'+creator+'/n/'+key, title, publishedAt: Date.parse(date)})), hasMore: false,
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
    articles: [{key: article, author:creator, url:'https://note.com/'+creator+'/n/'+article, title: 'みどりの記事'}], hasMore: false,
  });
  assert.deepEqual(pages, [1, 2, 3]);
});

test('keeps editable destinations without membership flags and ignores unscoped membership flags', async () => {
  const second = 'm000000000002', blocked = 'm000000000003';
  const h = harness({envelope(url, data, state) {
    if (url.pathname === '/api/v1/my/magazines') {
      return {data: {magazines: url.searchParams.has('note_key')
        ? [{key: second, name: '共同編集', included: true}, {key: blocked, can_edit: false}]
        : [{key: magazine, title: '自分のマガジン', is_added: true}, {key: blocked}]}};
    }
    if (url.pathname === '/api/v3/notes/' + article && state.added) {
      return {data: {...data, belongingMagazineKeys: [magazine, second]}};
    }
    return {data};
  }});
  assert.deepEqual((await h.run('magazines', {article})).result.magazines, [
    {key: magazine, title: '自分のマガジン'}, {key: second, title: '共同編集', added: true},
  ]);
  assert.deepEqual((await h.run('add', {article, magazine})).result, {already: false});
  assert.deepEqual((await h.run('add', {article, magazine})).result, {already: true});
  assert.equal(h.writes().length, 1);
});

test('falls back to the base list when the article-scoped and editable queries are unsupported', async () => {
  const h = harness({readStatus(url) { if (url.pathname === '/api/v1/my/magazines' && url.search) return 404; }});
  assert.deepEqual((await h.run('magazines', {article})).result.magazines, [{key: magazine, title: 'スキの記録'}]);
  assert.ok(h.calls.some(call => call.path === '/api/v1/my/magazines' && !call.search));
  assert.deepEqual((await h.run('add', {article, magazine})).result, {already: false, verified: false});
  assert.equal(h.writes().length, 1);
});

test('reports a duplicate only for a confirmed conflict and never resends the POST', async () => {
  for (const [message, duplicate] of [['already_added', true], ['invalid note_id', false]]) {
    const h = harness({writeStatus: 422, envelope(url, data) {
      return url.pathname.endsWith('/notes') ? {error: {code: message}} : {data};
    }});
    const result = await h.run('add', {article, magazine});
    assert.equal(result.ok, duplicate);
    if (duplicate) assert.deepEqual(result.result, {already: true});
    else assert.match(result.error, /422/);
    assert.equal(h.writes().length, 1);
  }
});

test('accepts a matching added receipt while stale membership remains unverified', async () => {
  for (const receivedKey of [magazine, 'm000000000002']) {
    const h = harness({skipVerification: true, envelope(url, data) {
      return url.pathname.endsWith('/notes')
        ? {data: {magazine_key: receivedKey, note_key: article, is_added: true}} : {data};
    }});
    const result = await h.run('add', {article, magazine});
    assert.deepEqual(result.result, receivedKey === magazine ? {already: false} : {already: false, verified: false});
    assert.equal(h.writes().length, 1);
  }
});

test('returns HTTPS thumbnails for each verified article and strips unsafe image values', async () => {
  const image = 'https://assets.st-note.com/production/uploads/images/sample.png?width=300';
  const unsafe = 'https://password@images.example.org/path.png';
  const h = harness({state: {noteUser: ''}, envelope(url, data) {
    if (!url.pathname.endsWith('/contents')) return {data};
    const make = key => ({key, user: {urlname: creator}});
    return {data: {contents: [
      {...make(article), eyecatch: {url: image}},
      {content: {note: make('n000000000002')}, thumbnail_url: image},
      {...make('n000000000003'), eyecatchUrl: 'javascript:alert(1)', thumbnail: unsafe, imageUrl: 'http://plain.example/test'},
    ], isLastPage: true}};
  }});
  const result = await h.run('articles', {creator});
  assert.deepEqual(result.result.articles.map(row => row.thumbnail), [image, image, undefined]);
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.writes(), []);
});

test('offers first-party auth on a preflight session failure only', async () => {
  const own = harness({readStatus(url) { if (url.pathname === '/api/v2/current_user') return 401; }});
  assert.equal((await own.run('add', {article, magazine})).code, 'NOTE_FIRST_PARTY_REQUIRED');
  assert.deepEqual(own.writes(), []);
  const refused = harness({writeStatus: 403});
  const response = await refused.run('add', {article, magazine});
  assert.equal(response.ok, false);
  assert.equal(response.code, undefined);
  assert.equal(refused.writes().length, 1);
});

test('first-party note transport is limited to the dedicated URL and rechecks owner authorization before writing', async () => {
  const link = 'https://note.com/?insight_owner_handoff=90f45892-0c14-4a16-87b1-9d40063c2920';
  for (const path of ['https://note.com/', link + '#extra', link + '&another=yes', link.replace('90f45892', 'bad')]) {
    let installed = false;
    harness({path, handoff: {install() { installed = true; }}});
    assert.equal(installed, false);
  }
  let bridge, added = false, account = 'ss_yr';
  const calls = [];
  const h = harness({path: link, handoff: {install(api) { bridge = api; }}, nativeFetch(raw, init) {
    const url = new URL(raw);
    assert.equal(init.credentials, 'same-origin');
    assert.equal(init.redirect, 'error');
    calls.push([init.method, url.pathname]);
    if (init.method === 'POST') {
      assert.equal(url.pathname, '/api/v3/magazines/' + magazine + '/notes');
      assert.deepEqual(JSON.parse(init.body), {note_key: article});
      added = true;
      return Response.json({data: {}});
    }
    if (url.pathname === '/api/v2/current_user') return Response.json({data: {urlname: account}});
    if (url.pathname === '/api/v3/magazines/add_to_magazines') return Response.json({}, {status:404});
    if (url.pathname === '/api/v1/my/magazines') return Response.json({data: {magazines: [{key: magazine, title: '追加先'}]}});
    if (url.pathname === '/api/v3/notes/' + article) return Response.json({data: {key: article, id: 83, belonging_magazine_keys: added ? [magazine] : []}});
    assert.fail('Unexpected first-party request ' + url);
  }});
  assert.ok(bridge);
  assert.equal(h.listeners.length, 0);
  await assert.rejects(bridge.act({action: 'add', article, magazine}, null, () => {}, () => { throw Error('source expired'); }), /source expired/);
  assert.equal(calls.filter(([method]) => method === 'POST').length, 0);
  await assert.rejects(bridge.act({action: 'add', article, magazine}, null, () => {}, () => { account = 'other'; }), /ss_yr/);
  assert.equal(calls.filter(([method]) => method === 'POST').length, 0);
  account = 'ss_yr';
  const result = await bridge.act({action: 'add', article, magazine}, null, () => {}, () => {});
  assert.deepEqual(structuredClone(result), {already: false});
  assert.equal(calls.filter(([method]) => method === 'POST').length, 1);
  assert.equal(h.calls.length, 0);
});

test('an empty primary array cannot hide a shared magazine or a wrapped canonical key', async () => {
  const second = 'm000000000003', blocked = 'm000000000004';
  const h = harness({envelope(url, data) {
    if (url.pathname !== '/api/v1/my/magazines') return {data};
    const forArticle = url.searchParams.has('note_key');
    return {
      data: {magazines: [], editableMagazines: {items: [
        {magazine: {magazine_key: magazine, name: '共同編集できるマガジン'}, ...(forArticle ? {isAdded: true} : {})},
        {magazine: {key: blocked, title: '編集不可'}, canEdit: false},
      ]}},
      magazines: [{magazineKey: second, title: '自分のマガジン'}],
    };
  }});
  assert.deepEqual((await h.run('magazines',{article})).result.magazines,[
    {key:magazine,title:'共同編集できるマガジン',added:true},{key:second,title:'自分のマガジン'},
  ]);
  const denied=await h.run('add',{article,magazine:blocked});
  assert.equal(denied.ok,false);assert.equal(denied.code,undefined);
  assert.equal((await h.run('add',{article,magazine:'m000000000009'})).code,'NOTE_FIRST_PARTY_REQUIRED');
  assert.equal(h.writes().length,0);
});

test('editable destinations include later note pages and stop on a repeated page', async () => {
  const second='m000000000002';
  const h = harness({envelope(url,data) {
    if(url.pathname !== '/api/v1/my/magazines')return {data};
    if(url.searchParams.has('note_key'))return {data:{magazines:[]}};
    const page=Number(url.searchParams.get('page') || 1);
    return {data:{magazines:[page===1?{key:magazine,name:'先頭'}:{key:second,name:'次の共同マガジン'}],isLastPage:false}};
  }});
  const reply=await h.run('magazines',{article});assert.equal(reply.ok,true);
  assert.deepEqual(reply.result.magazines,[{key:magazine,title:'先頭'},{key:second,title:'次の共同マガジン'}]);
  assert.equal(h.calls.filter(c=>c.path==='/api/v1/my/magazines').length,4);
  assert.equal(h.writes().length,0);
});

test('a silent empty or unrecognized private response offers note first-party before any POST', async () => {
  for (const payload of [{data:{magazines:[]}},{data:{unexpected:'shape'}},{data:{magazines:[{key:123}]}}]) {
    const h=harness({envelope(url,data){return url.pathname==='/api/v1/my/magazines'?payload:{data};}});
    const reply=await h.run('magazines',{article});
    assert.equal(reply.code,'NOTE_FIRST_PARTY_REQUIRED');assert.equal(h.writes().length,0);
  }
});

test('when installed together, only the selected package handles a normal owner request', async () => {
  const h=harness({both:true});
  await h.run('probe', {}, 'insight-owner-bundled');
  assert.equal(h.sessionChecks(),0);
  const result=await h.run('add',{article,magazine},'insight-owner-bundled');
  assert.equal(result.ok,true); assert.equal(h.writes().length,1);
  assert.equal(h.sessionChecks(),1);
});

test('native article picker limits editable targets and verifies explicit add/remove, unlike and unfollow', async () => {
  const blocked='m000000000001';
  const catalog=(_,state)=>({magazines:[{key:magazine,name:'自分用'},{key:blocked,name:'編集不可'}],
    available_magazine_keys:[magazine],added_magazine_keys:state.added?[magazine,blocked]:[blocked]});
  const h=harness({catalog});
  assert.equal((await h.run('add',{article,magazine:blocked})).ok,false);
  h.sessionStorage.setItem('insight-owner-follow-enabled','1');
  for (const [set,unset,target] of [['like','unlike',{article}],['follow','unfollow',{creator}],['add','remove',{article,magazine}]]) {
    assert.deepEqual((await h.run(set,target)).result,{already:false});
    assert.deepEqual((await h.run(unset,target)).result,{already:false});
    assert.deepEqual((await h.run(unset,target)).result,{already:true});
  }
  assert.deepEqual(h.writes().map(row=>row.method),['POST','DELETE','POST','DELETE','POST','DELETE']);
  assert.equal(h.writes().at(-1).path,'/api/v3/magazines/'+magazine+'/notes/'+article);
  assert.deepEqual(JSON.parse(h.writes()[2].body), {});
  assert.equal(h.calls.some(row=>row.path==='/api/v1/my/magazines'),false);
});

test('unknown viewer state cannot remove a like; an OFF follow switch blocks both directions',async()=>{
  const h=harness({envelope(url,data){return url.pathname==='/api/v3/notes/'+article?{data:{key:article}}:{data};}});
  assert.equal((await h.run('unlike',{article})).ok,false);
  assert.equal((await h.run('unfollow',{creator})).ok,false);
  assert.deepEqual(h.writes(),[]);
});

test('status returns per-article owner flags, no write, unknown flags are omitted',async()=>{
  const unknown='n000000000777';
  const h=harness({catalog:url=>url.searchParams.get('note_key')===article?
    {magazines:[{key:magazine,name:'編集先'}],available_magazine_keys:[magazine],added_magazine_keys:[magazine]}:
    {magazines:[]},envelope(url,data){
    if(url.pathname==='/api/v3/notes/lookup')return {data:[{key:article,is_liked:false}]};
    return {data};
  }});
  const response=await h.run('status',{creator,articles:[article,unknown]});
  assert.deepEqual(response.result,{following:false,states:[{key:article,liked:false,added:true},{key:unknown}]});
  assert.equal(h.calls.filter(row=>row.path==='/api/v3/notes/lookup').length,1);
  assert.equal((await h.run('status',{articles:Array(13).fill(article)})).ok,false);
  assert.equal(h.writes().length,0);
});

test('document JSON wire handles sandbox message isolation and enforces the same owner checks', async () => {
  const doc = new EventTarget(), h = harness({document:doc});
  const prefix = 'insight-owner', response = prefix+'-response', events = [];
  const request = (action, body={}) => {
    const id=globalThis.crypto.randomUUID();
    const answer = new Promise(resolve=>{
      const onReply = event => {
        const packet=JSON.parse(event.detail);
        if(packet.id!==id)return;
        doc.removeEventListener(response,onReply); events.push(event.detail); resolve(packet);
      };
      doc.addEventListener(response,onReply);
    });
    const type=prefix+'-request';
    doc.dispatchEvent(new CustomEvent(type,{detail:JSON.stringify({type,id,action,...body})}));
    return answer;
  };
  h.event({type:prefix+'-request',id:'lost',action:'like',article},{source:null});
  for (const detail of ['{',{},'x'.repeat(32769),JSON.stringify({type:'unrelated',id:'x',action:'like',article})]) {
    doc.dispatchEvent(new CustomEvent(prefix+'-request',{detail}));
  }
  assert.equal(h.calls.length,0);
  assert.equal((await request('probe')).result.version,'1.5.6');
  assert.equal(h.sessionChecks(),0);
  assert.deepEqual((await request('like',{article})).result,{already:false});
  assert.equal(h.writes().length,1);
  h.state.member='other';
  assert.equal((await request('unlike',{article})).ok,false);
  assert.equal(h.writes().length,1);
  assert.ok(events.every(data=>!data.includes('test-member-token')));
});

test('native catalog preserves cover and existing membership even when the target is read-only', async () => {
  const fixed = 'm000000000111', absent = 'm000000000222', other = 'm000000000333';
  const cover = 'https://assets.st-note.com/production/uploads/images/mag-cover.jpg';
  const h = harness({catalog:() => ({magazines:[
    {key:magazine, name:'書き込み可', cover_image_url:'javascript:bad'},
    {key:fixed, name:'追加済み', coverImageUrl:cover},
    {key:other, name:'対象外'},
  ], available_magazine_keys:[magazine], added_magazine_keys:[fixed,absent]})});
  assert.deepEqual((await h.run('magazines',{article})).result, {added:true, magazines:[
    {key:magazine,title:'書き込み可',added:false},
    {key:fixed,title:'追加済み',added:true,editable:false,thumbnail:cover},
  ]});
  assert.equal((await h.run('status',{articles:[article]})).result.states[0].added,true);
  for (const op of ['add','remove']) assert.equal((await h.run(op,{article,magazine:fixed})).ok,false);
  assert.deepEqual(h.writes(),[]);
  const hidden = harness({catalog:() => ({magazines:[],available_magazine_keys:[],added_magazine_keys:[absent]})});
  assert.equal((await hidden.run('status',{articles:[article]})).result.states[0].added,true);
});

test('an Edge catalog transport failure reads the signed-in note tab without writing',async () => {
  const actions=[];
  const noteCatalog = {magazines:[{key:magazine,title:'本人のマガジン',added:true}],added:true};
  const h=harness({state:{liked:true},networkError:url=>url.pathname.endsWith('/add_to_magazines'),
    relay:{async run(channel,request) {
      actions.push(request.action);
      if (request.action==='magazines') return noteCatalog;
      if (request.action==='status') return {states:[{key:article,added:true}]};
      assert.fail('unexpected relay operation');
    }}});
  assert.deepEqual((await h.run('magazines',{article})).result,noteCatalog);
  assert.deepEqual((await h.run('status',{creator,articles:[article]})).result,{states:[{key:article,liked:true,added:true}],following:false});
  assert.deepEqual(actions,['magazines','status']);
  assert.deepEqual(h.writes(),[]);
});

test('when no note tab is available a failed field leaves other verified lamps intact',async () => {
  const h=harness({state:{liked:true,following:true},networkError:url=>url.pathname.endsWith('/add_to_magazines'),
    relay:{async run(){throw Object.assign(Error('利用できるnoteタブがありません。'),{code:'NOTE_FIRST_PARTY_REQUIRED'});}}});
  assert.deepEqual((await h.run('status',{creator,articles:[article]})).result,{states:[{key:article,liked:true}],following:true});
  assert.equal((await h.run('magazines',{article})).code,'NOTE_FIRST_PARTY_REQUIRED');
  const noLike = harness({networkError:url=>url.pathname.endsWith('/lookup') || url.pathname==='/api/v2/creators/'+creator,
    catalog:()=>({magazines:[],available_magazine_keys:[],added_magazine_keys:[magazine]})});
  assert.deepEqual((await noLike.run('status',{creator,articles:[article]})).result,{states:[{key:article,added:true}]});
  assert.deepEqual(h.writes(),[]);assert.deepEqual(noLike.writes(),[]);
});

test('a catalog rate limit does not switch transports or discard other visible indicators',async()=>{
  const h=harness({state:{liked:true,following:true}, readStatus:url=>url.pathname.endsWith('/add_to_magazines')?429:undefined,
    relay:{run(){assert.fail('must not retry a rate limit on another transport');}}});
  const picker = await h.run('magazines',{article}); assert.equal(picker.ok,false);assert.match(picker.error,/429/);
  assert.deepEqual((await h.run('status',{creator,articles:[article]})).result,{states:[{key:article,liked:true}],following:true});
});

test('a device retries only the missing article pickers and keeps a successfully read picker for another upload',async()=>{
  const keys=[article,'n000000000002','n000000000003'], published=[], deferred=[];
  let act;
  const h=harness({device:{install(api){
    act=api.act;
    return {async observe(q,value){
      published.push(q.article);
      if(q.article===keys[1]) throw Error('upload interrupted');
    },deferMagazines(rows){deferred.push(...structuredClone(rows));}};
  }},catalog:()=>({magazines:[{key:magazine,name:'所有'}],available_magazine_keys:[magazine],added_magazine_keys:[]}),
    envelope(url,data){return {data:url.pathname.endsWith('/lookup')?keys.map(key=>({key,is_liked:true})):data};},
    readStatus(url){if(url.pathname.endsWith('/add_to_magazines')&&url.searchParams.get('note_key')===keys[2])return 429;}});
  const state=await act({action:'status',articles:keys},()=>{},()=>{});
  assert.deepEqual(structuredClone(state.states),keys.map((key,i)=>({key,liked:true,...(i<2?{added:false}:{})})));
  assert.deepEqual(published.sort(),keys.slice(0,2).sort());
  assert.deepEqual(deferred.map(row=>row.article),keys.slice(1));
  assert.equal(deferred[0].result.magazines[0].key,magazine);
  assert.ok(Number.isFinite(Date.parse(deferred[0].observedAt)));
  assert.deepEqual(deferred[1],{article:keys[2]});
  assert.deepEqual(h.writes(),[]);
});

test('a scoped status reads the requested article fields and preserves independent creator following',async()=>{
  let act;
  const published=[], deferred=[], keys=[article,'n000000000002','n000000000003','n000000000004'];
  const h=harness({device:{install(api){act=api.act;return {
    observe(q){published.push(q.article);},deferMagazines(rows){deferred.push(...rows);}
  };}},state:{following:true},envelope(url,data){return {data:url.pathname.endsWith('/lookup')?keys.map(key=>({key,is_liked:true})):data};},
    catalog:()=>({magazines:[],available_magazine_keys:[],added_magazine_keys:[]})});
  const liked=await act({action:'status',creator,articles:keys,fields:['liked']},()=>{},()=>{});
  assert.deepEqual(structuredClone(liked),{following:true,states:keys.map(key=>({key,liked:true}))});
  assert.equal(h.calls.filter(c=>c.path.endsWith('/lookup')).length,1);
  assert.equal(h.calls.filter(c=>c.path.includes('magazines')).length,0);
  assert.deepEqual(published,[]);assert.deepEqual(deferred,[]);
  h.calls.length=0;
  const added=await act({action:'status',articles:[article],fields:['added']},()=>{},()=>{});
  assert.deepEqual(structuredClone(added),{states:[{key:article,added:false}]});
  assert.equal(h.calls.filter(c=>c.path.endsWith('/lookup')).length,0);
  assert.deepEqual(published,[article]);
  await assert.rejects(act({action:'status',articles:[article],fields:['anything']},()=>{},()=>{}));
});

test('paired device verifies an entire magazine batch with a shared preflight and readback',async()=>{
  const keys=[magazine,'m000000000002','m000000000003'], inside=new Set([keys[1]]), calls=[];
  let device;
  harness({path:'https://note.com/notifications',document:{cookie:''},device:{install(api){device=api;return {};}},
    async nativeFetch(address,options){
      const path=new URL(address).pathname;
      calls.push([options.method,path]);
      if(path.endsWith('/current_user')) return Response.json({data:{user:{urlname:'ss_yr'}}});
      if(path.endsWith('/add_to_magazines'))return Response.json({data:{magazines:keys.map(key=>({key,name:key})),
        available_magazine_keys:keys,added_magazine_keys:[...inside]}});
      const key=keys.find(k=>path.startsWith('/api/v3/magazines/'+k+'/notes'));
      assert.ok(key);
      if(options.method==='POST')inside.add(key);else if(options.method==='DELETE')inside.delete(key);else assert.fail();
      return Response.json({data:{}});
    }});
  const changes=keys.map((magazine,i)=>({magazine,added:i!==1}));
  let authorized=0;
  const result=await device.act({action:'magazine-batch',article,changes},()=>{},()=>{authorized++;});
  assert.equal(authorized,3);
  const {timings,...accepted}=structuredClone(result);
  assert.deepEqual(accepted,{added:true,changes:changes.map(c=>({...c,verified:true}))});
  for (const field of ['preflightMs','mutationMs','confirmationMs']) assert.ok(Number.isFinite(timings[field]));
  assert.equal(calls.filter(([,p])=>p.endsWith('/add_to_magazines')).length,2);
  assert.deepEqual(calls.filter(([m])=>m!=='GET').map(([m])=>m),['POST','DELETE','POST']);
});

test('only an exact liked-state receipt from note can skip a separate verification read',async()=>{
  for(const key of [article,'n000000000002']){
    const h=harness({envelope(url,data,state){
      if (url.pathname.endsWith('/lookup')) return {data:[{key:article,is_liked:state.liked}]};
      if (url.pathname.endsWith('/likes')) return {data:{note_key:key,is_liked:true}};
      return {data};
    }});
    assert.deepEqual((await h.run('like',{article})).result,{already:false});
    assert.equal(h.calls.filter(r=>r.path.endsWith('/lookup')).length,key===article?1:2);
    assert.equal(h.writes().length,1);
  }
});

test('owned magazine source order survives mixed editable groups and canonical magazine links',async()=>{
  const first='m000000000001', second='m000000000002', shared='m000000000003';
  const h=harness({envelope(url,data){
    if(url.pathname!=='/api/v1/my/magazines')return {data};
    return {data:{magazines:[
      {key:shared,name:'共同',url:'https://note.com/another/m/'+shared},
      {key:second,name:'所有2',url:'https://note.com/ss_yr/m/'+second},
    ],ownedMagazines:[{key:first,name:'所有1'},{key:second,name:'所有2'}]}};
  }});
  const r=await h.run('magazines',{article});
  assert.equal(r.ok,true);
  assert.deepEqual(r.result.magazines.map(m=>[m.key,m.owned]),[[first,true],[second,true],[shared,false]]);
});


test('Edge article capture reads the exact viewer flag when article metadata omits it or lags behind', async () => {
  for (const [lane, accepted] of [['exact',true],['other',false],['wrong-account',false],['negative',false],['known',true],['lagging',true]]) {
    let capture;
    const reads=[];
    harness({path:'https://note.com/'+creator+'/n/'+article,both:true,
      device:{install(){return {recordLike(){}}}}, capture:{install(_window,opts){capture=opts;}},
      nativeFetch(raw,init){
        const u=new URL(raw);
        assert.equal(init.method,'GET');
        reads.push(u.pathname);
        if(u.pathname==='/api/v2/current_user')return Response.json({data:{user:{urlname:lane==='wrong-account'?'other':'ss_yr'}}});
        if(u.pathname==='/api/v3/notes/'+article)return Response.json({data:{key:article,user:{urlname:creator},...(lane==='known'?{is_liked:true}:lane==='lagging'?{is_liked:false}:{})}});
        assert.equal(u.pathname,'/api/v3/notes/lookup');
        assert.equal(u.searchParams.get('keys'),article);
        return Response.json({data:[{key:lane==='other'?'n111111111111':article,is_liked:lane!=='negative'}]});
      }});
    assert.ok(capture);
    const result=await capture.confirm({article,creator,liked:true},{}).catch(()=>null);
    assert.equal(Boolean(result),accepted,lane);
    if(lane==='known')assert.equal(reads.length,2);
  }
});

test('existing likes survive a missing or malformed batch projection via exact authenticated read-only fallback', async () => {
  for (const options of [
    {readStatus: url => url.pathname.endsWith('/lookup') ? 404 : undefined},
    {envelope: (url,data) => ({data: url.pathname.endsWith('/lookup') ? {entries:[]} : data})},
  ]) {
    const h=harness({...options,state:{liked:true}});
    const r=await h.run('status',{articles:[article],fields:['liked']});
    assert.deepEqual(r.result,{states:[{key:article,liked:true}]});
    assert.equal(h.calls.filter(c=>c.path==='/api/v3/notes/'+article).length,1);
    assert.equal(h.calls.some(c=>c.path.includes('/magazines')),false);
    assert.deepEqual(h.writes(),[]);
  }
});

test('a lookup rate limit does not trigger a per-article request or assume unliked', async () => {
  const h=harness({readStatus:url=>url.pathname.endsWith('/lookup') ? 429 : undefined,state:{liked:true}});
  assert.deepEqual((await h.run('status',{articles:[article],fields:['liked']})).result,{states:[{key:article}]});
  assert.equal(h.calls.filter(c=>c.path==='/api/v3/notes/'+article).length,0);
  assert.deepEqual(h.writes(),[]);
});

test('a single viewer lookup returns the exact count with no extra reads or writes',async()=>{
  const h=harness({envelope(url,data){return {data:url.pathname.endsWith('/lookup')?[{key:article,is_liked:false,like_count:25}]:data};}});
  const response=await h.run('status',{articles:[article],fields:['liked']});
  assert.deepEqual(response.result,{states:[{key:article,liked:false,likeCount:25}]});
  assert.deepEqual(h.writes(),[]);
  assert.equal(h.calls.filter(row=>row.path.startsWith('/api/v3/notes')).length,1);
});
