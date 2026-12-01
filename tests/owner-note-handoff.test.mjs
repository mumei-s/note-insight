import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { JSDOM } from 'jsdom';
import ts from 'typescript';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const shared = read('public/insight-owner-handoff-v1.js');
const installer = read('public/insight-owner-actions.user.js');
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
function browser(t) {
  const values = new Map(), listeners = new Map(), events = [], tabs = [];
  let seq = 0, panel, noteTab, noteUser = 'ss_yr', active = true;
  let addState = false, reportMembership = true, sessionChecks = 0;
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
  function load(w) { w.eval(shared); w.eval(installer); }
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
      if (init.method === 'POST') {
        writes.push({pathname,body:JSON.parse(init.body || '{}')}); addState = true; data = {};
      } else if (pathname.endsWith('/current_user')) data = {user:{urlname:noteUser}};
      else if (pathname === '/api/v3/notes/'+article) data = {key:article,id:111,name:'選んだ読者の記事',isLiked:false};
      else if (pathname === '/api/v1/my/magazines') data = {magazines:[{key:magazine,name:'企画のお気に入り',...(reportMembership ? {is_added:addState} : {})}]};
      else if (pathname === '/api/v2/creators/reader') data = {urlname:'reader',id:112,followings:{actively:false}};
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
    start(request){return openOwnerNoteHandoff(request,token,controller.signal);},
    submit(){return waitFor(() => panel?.querySelector('button[data-primary]'));},
  };
}

test('mobile gesture opens one note tab, displays the requested article and editable magazines, and confirms one add', async t => {
  const b = browser(t), result = b.start({action:'magazines',article});
  assert.equal(b.urls.length,1);
  const url = new URL(b.urls[0]); assert.equal(url.origin,'https://note.com');
  assert.deepEqual([...url.searchParams.keys()],['insight_owner_handoff']);
  const submit = await b.submit(), select = b.panel.querySelector('select');
  assert.equal(select.value,''); assert.equal(submit.disabled,true);
  assert.equal(b.panel.querySelector('a').textContent,'選んだ読者の記事'); assert.equal(b.sessionChecks,1);
  assert.deepEqual(b.writes,[]);
  select.value = magazine; select.dispatchEvent(new b.noteTab.Event('change'));
  submit.click(); submit.click();
  const completed = await result;
  assert.deepEqual({...completed},{already:false,pending:false,magazineTitle:'企画のお気に入り'});
  assert.deepEqual(b.writes,[{pathname:'/api/v1/our/magazines/'+magazine+'/notes',body:{note_id:111,note_key:article}}]);
  assert.equal(b.sessionChecks,2); assert(!JSON.stringify(b.events).includes(token));
  assert(!url.search.includes(token));
});

test('unverified accepted add is reported as pending after one POST and readbacks', async t => {
  const b = browser(t); b.showMembership(false);
  const done = b.start({action:'magazines',article}), submit = await b.submit();
  const select = b.panel.querySelector('select'); select.value=magazine;
  select.dispatchEvent(new b.noteTab.Event('change')); submit.click();
  assert.equal((await done).pending,true); assert.equal(b.writes.length,1);
  await waitFor(() => b.panel.querySelector('[role=status]').textContent.includes('送信済み'));
});

test('revoking the active INSIGHT login before first-party confirmation prevents the POST', async t => {
  const b = browser(t), done = b.start({action:'like',article}), submit = await b.submit();
  b.session(false); submit.click();
  await assert.rejects(done,/ss_yr|INSIGHT/); assert.deepEqual(b.writes,[]);
  await waitFor(() => !b.panel.querySelector('section > button').disabled);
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
