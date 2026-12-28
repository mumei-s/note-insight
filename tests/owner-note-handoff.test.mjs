import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { JSDOM } from 'jsdom';
import ts from 'typescript';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const shared = read('public/insight-owner-handoff-v1.js');
const session = read('public/insight-owner-session-v1.js');
const runtime = read('public/insight-owner-actions-runtime-v2.js');
const installer = read('public/insight-owner-actions.user.js');
const combined = read('public/note-insight-notification-v3.user.js');
const compile = path => ts.transpileModule(read(path), { compilerOptions:{
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
} }).outputText;
const accountJs = compile('src/insight-account-store.ts');
const callerJs = compile('src/owner-note-handoff.ts');
const article = 'na11111111111', magazine = 'mb22222222222';
const sourceUrl = 'https://mumei-s.github.io/note-insight/';
const token = 'mock-active-owner-token';
const pause = () => new Promise(resolve => setTimeout(resolve, 2));

async function waitFor(f) {
  for (let i = 0; i < 200; i++) {
    const value = f();
    if (value) return value;
    await pause();
  }
  throw new Error('Fixture did not reach the expected UI state.');
}

// Runs the signed-in INSIGHT tab, the installed script and the first-party note
// tab in separate realms, joined only by the manager's private value storage.
function browser(t, packages = 'standalone') {
  const values = new Map(), listeners = new Map(), events = [], tabs = [];
  let seq = 0, panel, noteTab, noteUser = 'ss_yr', active = true;
  let addState = false, liked = false, following = false, reportMembership = true, sessionChecks = 0;
  const writes = [], urls = [];
  const gm = {
    async getValue(key, fallback) { return values.get(key) ?? fallback; },
    async setValue(key, value) {
      values.set(key, value); events.push([key, value]);
      for (const listener of [...listeners.values()]) if (listener.key === key) listener.callback(key,null,value,true);
    },
    async deleteValue(key) { values.delete(key); },
    addValueChangeListener(key,callback) { listeners.set(++seq, {key,callback}); return seq; },
    removeValueChangeListener(id) { listeners.delete(id); },
  };
  function realm(url) {
    const w = new JSDOM('<body></body>', {url, runScripts:'outside-only'}).window;
    tabs.push(w); w.GM = gm;
    Object.defineProperty(w.crypto,'randomUUID',{value:randomUUID});
    return w;
  }
  const w = realm(sourceUrl);
  const account = w.Function('exports',accountJs+'\nreturn exports')({});
  const {openOwnerNoteHandoff} = w.Function('exports','require',callerJs+'\nreturn exports')({},() => account);
  w.localStorage.setItem(account.INSIGHT_TOKEN_KEY,token); w.localStorage.setItem(account.ACTIVE_ACCOUNT_KEY,'ss_yr');
  w.fetch = async (url,init) => {
    assert.match(url,/\/insight-access$/);
    assert.equal(init.headers['X-Insight-Token'],token);
    assert.equal(init.credentials,'omit');
    sessionChecks++;
    return Response.json({ok:active,application:{status:'active',noteId:'ss_yr'}});
  };
  w.postMessage = (data,origin) => queueMicrotask(() => w.dispatchEvent(new w.MessageEvent('message',{source:w,data,origin})));
  function load(w) {
    w.eval(shared); w.eval(session); w.eval(runtime);
    if (packages !== 'notification') w.eval(installer);
    if (packages !== 'standalone') w.eval(combined);
  }
  function launchNote(url) {
    const nw = realm(url);
    noteTab = nw;
    const shadow = nw.Element.prototype.attachShadow;
    nw.Element.prototype.attachShadow = function(init) { panel = shadow.call(this,init); return panel; };
    nw.fetch = async (url,init) => {
      assert.equal(new URL(url).origin, 'https://note.com');
      assert.equal(init.credentials, 'same-origin');
      assert(!JSON.stringify(init).includes(token));
      const {pathname} = new URL(url);
      let data;
      if (init.method === 'POST' || init.method === 'DELETE') {
        const enabled = init.method === 'POST';
        writes.push({method:init.method,pathname,body:JSON.parse(init.body || '{}')});
        if (pathname === '/api/v3/notes/'+article+'/likes') liked = enabled;
        else if (pathname === '/api/v3/users/112/following') following = enabled;
        else if (pathname === '/api/v3/magazines/'+magazine+'/notes'+(enabled ? '' : '/'+article)) addState = enabled;
        else throw new Error('Unexpected note write '+url);
        data = {};
      } else if (pathname.endsWith('/current_user')) data = {user:{urlname:noteUser}};
      else if (pathname === '/api/v3/notes/'+article) data = {key:article,id:111,name:'選んだ読者の記事',isLiked:liked};
      else if (pathname === '/api/v3/notes/lookup') data = [{key:article,is_liked:liked}];
      else if (pathname === '/api/v3/magazines/add_to_magazines') data = {
        magazines:[{key:magazine,name:'企画のお気に入り',cover_image_url:'https://assets.st-note.com/fixture-cover.jpg'}],available_magazine_keys:[magazine],
        added_magazine_keys:reportMembership && addState ? [magazine] : [],
      };
      else if (pathname === '/api/v2/creators/reader') data = {urlname:'reader',id:112,followings:{actively:following}};
      else throw new Error('Unexpected note read '+url);
      return Response.json({data});
    };
    load(nw);
    return nw;
  }
  w.open = (url,target) => {
    assert.equal(url,'about:blank'); assert.equal(target,'_blank');
    const tab = {opener:w,close(){},location:{replace(url) {
      assert.equal(tab.opener,null); urls.push(url); launchNote(url);
    }}};
    return tab;
  };
  load(w);
  const controller = new w.AbortController();
  t.after(() => { controller.abort(); for (const tab of tabs) tab.close(); });
  return {w,urls,events,writes,controller,launchNote,
    owner(name){noteUser=name;}, session(value){active=value;}, showMembership(value){reportMembership=value;},
    get sessionChecks(){return sessionChecks;}, get panel(){return panel;}, get noteTab(){return noteTab;},
    existing(value){addState=value;},
    start(request,transport,wire){return openOwnerNoteHandoff(request,token,controller.signal,transport,wire);},
    submit(){return waitFor(() => panel?.querySelector('button[data-primary]'));},
  };
}

test('mobile gesture opens one note tab, displays the requested article and editable magazines, and confirms one add', async t => {
  const b = browser(t), result = b.start({action:'magazines',article});
  assert.equal(b.urls.length,1);
  const url = new URL(b.urls[0]); assert.equal(url.origin,'https://note.com');
  assert.deepEqual([...url.searchParams.keys()],['insight_owner_handoff']);
  const submit = await b.submit(), radio = b.panel.querySelector('input[type=radio]');
  assert.equal(radio.checked,false); assert.equal(submit.disabled,true);
  assert.equal(b.panel.querySelector('a').textContent,'選んだ読者の記事'); assert.equal(b.sessionChecks,1);
  assert.deepEqual(b.writes,[]);
  radio.click();
  submit.click(); submit.click();
  const completed = await result;
  assert.deepEqual({...completed},{already:false,pending:false,magazine,magazineTitle:'企画のお気に入り'});
  assert.deepEqual(b.writes,[{method:'POST',pathname:'/api/v3/magazines/'+magazine+'/notes',body:{note_key:article}}]);
  assert.equal(b.sessionChecks,2); assert(!JSON.stringify(b.events).includes(token));
  assert(!url.search.includes(token));
});

for (const [action, inverse, target, inversePath] of [
  ['like','unlike',{article},'/api/v3/notes/'+article+'/likes'],
  ['magazines','remove',{article,magazine},'/api/v3/magazines/'+magazine+'/notes/'+article],
  ['follow','unfollow',{creator:'reader'},'/api/v3/users/112/following'],
]) {
  test('first-party confirmation and verified undo for '+action, async t => {
    const b = browser(t,'notification');
    if (action === 'follow') b.w.sessionStorage.setItem('insight-owner-follow-enabled','1');
    const done = b.start({action,...target});
    const submit = await b.submit(); submit.click();
    assert.equal((await done).pending,false);
    const reversed = b.start({action:inverse,...target});
    const undo = await b.submit();
    assert.match(undo.textContent,/解除|削除/);
    assert.equal(b.writes.length,1);
    undo.click(); undo.click();
    assert.equal((await reversed).pending,false);
    assert.equal(b.writes.length,2);
    assert.equal(b.writes[1].method,'DELETE');
    assert.equal(b.writes[1].pathname,inversePath);
    const repeat = b.start({action:inverse,...target});
    if (inverse !== 'remove') (await b.submit()).click();
    assert.equal((await repeat).already,true);
    assert.equal(b.writes.length,2);
  });
}

test('the selected DOM-only bridge can confirm and reverse a first-party action', async t => {
  const b = browser(t,'both');
  b.w.postMessage = () => { throw Error('window message is not available'); };
  for (const action of ['like','unlike']) {
    const done = b.start({action,article},'standalone','dom');
    const submit = await b.submit();
    assert.equal(b.urls.at(-1).includes('source=notification'),false);
    submit.click(); assert.equal((await done).pending,false);
  }
  assert.deepEqual(b.writes.map(row => row.method),['POST','DELETE']);
});

test('unverified accepted add is reported as pending after one POST and readbacks', async t => {
  const b = browser(t); b.showMembership(false);
  const done = b.start({action:'magazines',article}), submit = await b.submit();
  b.panel.querySelector('input[type=radio]').click(); submit.click();
  assert.equal((await done).pending,true); assert.equal(b.writes.length,1);
  await waitFor(() => b.panel.querySelector('[role=status]').textContent.includes('送信済み'));
});

test('revoking the active INSIGHT login before first-party confirmation prevents the POST', async t => {
  const b = browser(t), done = b.start({action:'like',article}), submit = await b.submit();
  b.session(false); submit.click();
  await assert.rejects(done,/ss_yr|INSIGHT/); assert.deepEqual(b.writes,[]);
  await waitFor(() => !b.panel.querySelector('section > button').disabled);
});

test('the note follow handoff names the target and cancellation closes it without a write', async t => {
  const b = browser(t);
  b.w.sessionStorage.setItem('insight-owner-follow-enabled','1');
  const done = b.start({action:'follow',creator:'reader'});
  await b.submit();
  assert.equal(b.panel.querySelector('h1').textContent,'本当にフォローしますか？');
  assert.match(b.panel.textContent,/@reader/);
  const cancel = b.panel.querySelector('section > button');
  assert.equal(cancel.textContent,'キャンセル');
  assert.equal(b.panel.activeElement,cancel);
  const rejected = assert.rejects(done,/閉じました/);
  cancel.click(); await rejected; assert.deepEqual(b.writes,[]);
});

test('turning off follow after opening its confirmation prevents the POST', async t => {
  const b = browser(t);
  b.w.sessionStorage.setItem('insight-owner-follow-enabled','1');
  const done = b.start({action:'follow',creator:'reader'}), submit = await b.submit();
  b.w.sessionStorage.removeItem('insight-owner-follow-enabled'); submit.click();
  await assert.rejects(done,/フォロー/); assert.deepEqual(b.writes,[]);
});

test('a different note account is refused without rendering write controls', async t => {
  const b = browser(t); b.owner('different_owner');
  await assert.rejects(b.start({action:'like',article}),/ss_yr/);
  assert(!b.panel.querySelector('[data-primary]')); assert.deepEqual(b.writes,[]);
});

test('leaving the note confirmation finishes the caller without writing', async t => {
  const b = browser(t), done = b.start({action:'like',article});
  await b.submit(); b.noteTab.dispatchEvent(new b.noteTab.Event('pagehide'));
  await assert.rejects(done,/閉じ/); assert.deepEqual(b.writes,[]);
});

test('ordinary note pages and extra parameters never install the confirmation panel', t => {
  const b = browser(t), id = randomUUID();
  for (const url of ['https://note.com/', 'https://note.com/reader/n/'+article+'?insight_owner_handoff='+id,
    'https://note.com/?insight_owner_handoff='+id+'&anything=1','https://note.com/?insight_owner_handoff='+id+'#extra']) {
    const w = b.launchNote(url);
    assert.equal(w.document.body.children.length,0);
  }
  assert.deepEqual(b.writes,[]);
});

test('a destination selected in INSIGHT is verified on note and preserved until the explicit confirmation', async t => {
  const b = browser(t), done = b.start({action:'magazines',article,magazine});
  const submit = await b.submit(), radio = b.panel.querySelector('input[type=radio]');
  assert.equal(radio.value,magazine); assert.equal(radio.checked,true); assert.equal(radio.disabled,true);
  assert.equal(radio.closest('label').querySelector('.name').textContent,'企画のお気に入り');
  assert.equal(submit.disabled,false); assert.deepEqual(b.writes,[]);
  submit.click(); await done;
  assert.equal(b.writes.length,1); assert.equal(b.writes[0].pathname,'/api/v3/magazines/'+magazine+'/notes');
});

test('a stale saved destination cannot select a different editable magazine', async t => {
  const b = browser(t);
  await assert.rejects(b.start({action:'magazines',article,magazine:'m000000000009'}),/選択したマガジン/);
  assert.deepEqual(b.writes,[]); assert.equal(b.panel.querySelector('[data-primary]'),null);
});

for (const packages of ['notification','both']) {
  test('the combined notification install opens one account-bound magazine handoff: ' + packages, async t => {
    for (const required of ['insight-owner-handoff-v1.js?v=140','insight-owner-session-v1.js?v=121','insight-owner-wake-v1.js?v=102','insight-owner-device-v1.js?v=118','insight-owner-actions-runtime-v2.js?v=163']) {
      assert.ok(combined.includes('// @require      https://raw.githubusercontent.com/mumei-s/note-insight/main/public/'+required));
      assert.ok(installer.includes('// @require      https://mumei-s.github.io/note-insight/'+required));
    }
    assert.ok(combined.includes('// @require      https://raw.githubusercontent.com/mumei-s/note-insight/main/public/insight-own-like-capture-v1.js?v=102'));
    const b = browser(t,packages), done = b.start({action:'magazines',article});
    const url = new URL(b.urls[0]);
    assert.equal(url.searchParams.get('source'),'notification');
    const submit=await b.submit(), radio=b.panel.querySelector('input[type=radio]');
    assert.equal(b.w.document.documentElement.getAttribute('data-insight-owner-bridge'),'notification');
    assert.equal(b.noteTab.document.querySelectorAll('body > div').length,1);
    radio.click();
    submit.click(); submit.click();
    assert.equal((await done).magazineTitle,'企画のお気に入り');
    assert.equal(b.writes.length,1); assert.equal(b.sessionChecks,2);
  });
}


test('Edge first-party catalog returns existing lamps and covers to the original gallery without a mutation', async t => {
  const b = browser(t,'notification');
  b.existing(true);
  const result = await b.start({action:'magazine-list',article},'notification','dom');
  assert.equal(result.magazines.length,1);
  const choice = result.magazines[0];
  assert.equal(choice.key,magazine); assert.equal(choice.added,true);
  assert.equal(choice.thumbnail,'https://assets.st-note.com/fixture-cover.jpg');
  assert.equal(result.added,true);
  assert.equal(b.sessionChecks,1);
  assert.deepEqual(b.writes,[]);
  assert.ok(!b.events.some(([key])=>key.includes(':permit:')));
});

test('confirmation displays the existing article membership before a remove tap', async t => {
  const b=browser(t); b.existing(true);
  const done=b.start({action:'remove',article,magazine});
  const submit=await b.submit();
  const row=b.panel.querySelector('label.mag');
  assert.equal(row.querySelector('.state').dataset.state,'on');
  assert.equal(row.querySelector('img').src,'https://assets.st-note.com/fixture-cover.jpg');
  assert.deepEqual(b.writes,[]);
  submit.click();
  assert.equal((await done).pending,false);
  assert.equal(b.writes.length,1);
});

