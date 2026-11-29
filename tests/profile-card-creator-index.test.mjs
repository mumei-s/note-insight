import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { dependencies, runtime } from './fixtures/profile-card-quality-runtime.mjs';

const require = createRequire(import.meta.url);
let katex;
try { katex = require(process.env.KATEX_TEST_MODULE || 'katex'); } catch {}

const period = { fromDate: '2026-11-24', toDate: '2026-11-25', articleKey: '', timezone: 'Asia/Tokyo' };
const plain = value => JSON.parse(JSON.stringify(value));
const historyOptions = { creatorIndex: true, mode: 'all', count: 0, target: Infinity, choice: 'latest', historyFilter: period };
const creatorNames = ['Beta', 'アオ', 'あかり', 'Alpha'];
const profiles = ["日本語と記号 {猫} 50% #旅 $100・S's / `code` -- 文", 'A_B & C^2 \\ Z ~ 空', '一行目です。\n二行目です。', '四季の写真を撮ります。'];

const scriptPath = 'public/note-profile-card-likes300-fix-v220.user.js';
const headingWithSpaces = 'ケンジ.Ｓ  |  note副業で収益化に挑戦中';
let release274;
try {
  release274 = execFileSync('git', ['show', '2fe188433af049fd072c34038c102ffc7a3d21d4:' + scriptPath], {
    encoding: 'utf8', maxBuffer: 3_000_000, stdio: ['ignore', 'pipe', 'ignore'],
  });
} catch {}

function withRealFormulaRenderer(r, transform = formula => formula) {
  const dom = new JSDOM('<!doctype html><main></main>');
  r.c.katex = katex;
  r.page.katex = katex;
  const article = dom.window.document.querySelector('main');
  r.view.dom = article;
  r.view.nodeDOM = position => {
    const block = r.view.state.doc.nodeAt(position);
    if (!block) return null;
    const node = dom.window.document.createElement(block.type.name === 'image' ? 'figure' : 'p');
    if (block.textContent.startsWith('$$')) {
      node.innerHTML = katex.renderToString(transform(block.textContent.slice(2, -2)), { displayMode: true, throwOnError: false, strict: 'ignore' });
    } else {
      node.textContent = block.textContent;
    }
    article.append(node);
    return node;
  };
  return dom;
}

async function creatorRuntime(t, names = creatorNames, { requestMutator, ...options } = {}) {
  const r = await runtime({ ...options, count: names.length, requestMutator(url, payload) {
    const match = new URL(url).pathname.match(/\/creators\/quality_person_(\d+)$/);
    if (match) {
      payload.data.creator.nickname = names[Number(match[1])];
      payload.data.creator.profile = profiles[Number(match[1])];
    }
    return requestMutator ? requestMutator(url, payload) : payload;
  } });
  t.after(() => r.close());
  if (names.some(name => /\p{Script=Han}/u.test(name))) {
    Object.assign(r.c, { AbortController, Blob, DecompressionStream, Response, fetch: async url => {
      assert.equal(new URL(url).pathname, '/mumei-s/note-insight/main/public/note-profile-card-paster-kana-readings-v1.txt.gz');
      return new Response(readFileSync('public/note-profile-card-paster-kana-readings-v1.txt.gz'));
    } });
  }
  const people = r.people.slice(0, names.length).map((person, index) => ({ ...person,
    creator: names[index], likedArticleKey: 'n123456789abc', likedAt: '2026-11-24T02:00:00.000Z' }));
  people.push({ ...people[0], likedArticleKey: 'n987654321abc', likedAt: '2026-11-25T09:30:00.000Z' });
  const bridge = { creatorIndex: true, historyFilter: period, scope: 'filtered-likes', choice: 'latest', at: 1000, people };
  r.page.__MUMEI_PROFILE_CARD_PREP_STORE__.write({ creatorIndex: true, creatorIndexBridge: bridge, historyFilter: period, choice: 'latest' });
  await r.page.__MUMEI_PROFILE_CARD_PREP_STORE__.flush();
  return r;
}

function checkDocument(r, run, expectedNames = ['アオ', 'あかり', 'Alpha', 'Beta']) {
  assert.equal(run.stage, 'images_ready', r.state.statuses.at(-1)?.text);
  assert.equal(run.creatorIndex, true);
  assert.equal(run.items.length, expectedNames.length);
  assert.deepEqual(Array.from(run.rows, row => row.creator), expectedNames);
  const document = r.doc().content;
  const headings = document.map((node, index) => ({ node, index })).filter(({ node }) => node.type === 'heading');
  assert.deepEqual(headings.map(({ node }) => node.content[0].text), Array.from(run.rows, row => row.creator));
  assert.equal(document.filter(node => node.type === 'image').length, headings.length);
  assert.equal(document.filter(node => node.type === 'horizontal_rule').length, headings.length);
  for (const [i, { index }] of headings.entries()) {
    const row = run.rows[i];
    const [profile, image, divider] = document.slice(index + 1, index + 4);
    assert.equal(profile.type, 'paragraph');
    const literal = profile.content[0].text;
    assert.ok(literal.startsWith('$$') && literal.endsWith('$$') && literal.includes('\\boxed'));
    const html = katex.renderToString(literal.slice(2, -2), { throwOnError: true, strict: 'ignore' });
    assert.ok(html.includes('class="katex-html"'));
    assert.equal(image.type, 'image');
    assert.equal(image.attrs.link, row.url);
    assert.equal(image.content?.length || 0, 0);
    assert.equal(divider.type, 'horizontal_rule');
    if (i + 1 < headings.length) assert.equal(headings[i + 1].index, index + 4);
  }
}

test('creator index preset starts the exact JST range independent of other panel choices', { skip: !dependencies }, async t => {
  const r = await runtime();
  t.after(() => r.close());
  const dom = new JSDOM('<section id="mumei-profile-card-paster-v1"><select data-mode><option selected value="number">number</option></select><input data-count value="1"><button class="on" data-choice="oldest"></button><details><div class="special-actions"></div></details></section>');
  t.after(() => dom.window.close());
  r.c.document = dom.window.document;
  const panel = r.c.document.querySelector('section');
  r.c.panel = panel;
  r.editor.patch(`restartFixed300 = options => globalThis.started = options; patchHistoryFilterPanel(panel, panel.querySelector('details'));`);
  panel.querySelector('[data-a="history-nov-index"]').click();
  assert.deepEqual(plain(r.c.started.historyFilter), period);
  assert.equal(r.c.started.target, Infinity);
  assert.equal(r.c.started.choice, 'latest');
  assert.equal(r.c.started.creatorIndex, true);
  assert.equal(panel.querySelector('[data-count]').value, '1');
  assert.equal(panel.querySelector('[data-history-period]').value, 'all');
});

test('creator index keeps unique accounts over 300 and sorts on readings, then Latin names', { skip: !dependencies }, async t => {
  const r = await runtime();
  t.after(() => r.close());
  r.editor.patch('globalThis.namesApi = { sortCreatorIndexRows, uniquePeople };');
  const { uniquePeople, sortCreatorIndexRows } = r.c.namesApi;
  const many = Array.from({ length: 341 }, (_, i) => ({ urlname: 'account_' + i, likerKey: 'id-' + i }));
  many.push({ ...many[0], urlname: 'ACCOUNT_0' }, { ...many[1], urlname: 'renamed_account' });
  assert.equal(uniquePeople(many, true).length, 341);
  const names = [ ['aa', '日本', 'にほん'], ['bb', 'Zelda'], ['cc', '愛', 'あい'], ['dd', 'アオ'], ['ee', 'Apple'], ['ff', 'うみ'] ];
  const rows = names.map(([urlname, creator, creatorReading]) => ({ urlname, creator, creatorReading }));
  assert.deepEqual(Array.from(sortCreatorIndexRows(rows), row => row.creator), ['愛', 'アオ', 'うみ', '日本', 'Apple', 'Zelda']);
  assert.equal(rows[0].creator, '日本');
});

test('creator headings, escaped boxed profile, linked captionless image and native divider survive pause/reload', { skip: !dependencies || !katex }, async t => {
  const r = await creatorRuntime(t);
  const dom = withRealFormulaRenderer(r);
  t.after(() => dom.window.close());
  r.state.pauseAt = 1;
  await r.editor.createFixed300(historyOptions);
  const paused = r.editor.readRun();
  assert.equal(paused?.paused, true, r.state.statuses.at(-1)?.text);
  assert.equal(paused.count, creatorNames.length);
  const fresh = await r.reload();
  t.after(() => fresh.close());
  const freshDom = withRealFormulaRenderer(fresh);
  t.after(() => freshDom.window.close());
  await fresh.editor.createFixed300();
  checkDocument(fresh, fresh.editor.readRun());
  const copied = fresh.doc();
  await fresh.editor.createFixed300();
  assert.deepEqual(fresh.doc(), copied);
});

test('a KaTeX parse error on the pasted profile prevents the next creator and completion', { skip: !dependencies || !katex }, async t => {
  const r = await creatorRuntime(t);
  const dom = withRealFormulaRenderer(r, () => '\\notARealKatexCommand{');
  t.after(() => dom.window.close());
  await r.editor.createFixed300(historyOptions);
  const run = r.editor.readRun();
  assert.ok(run);
  assert.notEqual(run.stage, 'images_ready');
  assert.ok(r.state.images.length <= 1);
  assert.equal(r.state.statuses.at(-1).bad, true);
  assert.match(r.state.statuses.at(-1).text, /KaTeX|数式|コード|プロフィール/);
  const savedImageId = r.doc().content.find(node => node.type === 'image')?.attrs.id;
  const fresh = await r.reload();
  t.after(() => fresh.close());
  const freshDom = withRealFormulaRenderer(fresh);
  t.after(() => freshDom.window.close());
  await fresh.editor.createFixed300();
  checkDocument(fresh, fresh.editor.readRun());
  assert.equal(fresh.doc().content.find(node => node.type === 'image')?.attrs.id, savedImageId);
  assert.equal(fresh.state.serial, creatorNames.length);
});


test('distinct accounts with the same name keep separate headings and changing a completed divider blocks resumption', { skip: !dependencies || !katex }, async t => {
  const r = await creatorRuntime(t, ['あお', 'あお']);
  const dom = withRealFormulaRenderer(r);
  t.after(() => dom.window.close());
  r.state.pauseAt = 1;
  await r.editor.createFixed300(historyOptions);
  const paused = r.editor.readRun();
  assert.equal(paused?.paused, true, r.state.statuses.at(-1)?.text);
  assert.equal(paused.rows.length, 2);
  assert.equal(paused.rows[0].creator, paused.rows[1].creator);
  assert.notEqual(paused.rows[0].urlname, paused.rows[1].urlname);
  let dividerPos;
  r.view.state.doc.forEach((node, pos) => { if (node.type.name === 'horizontal_rule') dividerPos = pos; });
  assert.equal(typeof dividerPos, 'number');
  r.view.dispatch(r.view.state.tr.replaceWith(dividerPos, dividerPos + 1, r.para('手書きの追記')));
  const edited = r.doc();
  r.state.pauseAt = 0;
  await r.editor.createFixed300();
  assert.equal(r.state.statuses.at(-1).bad, true);
  assert.match(r.state.statuses.at(-1).text, /区切り線/);
  assert.deepEqual(r.doc(), edited);
  assert.equal(r.state.serial, 1);
  r.view.dispatch(r.view.state.tr.replaceWith(dividerPos, dividerPos + r.view.state.doc.nodeAt(dividerPos).nodeSize, r.schema.nodes.horizontal_rule.create()));
  await r.editor.createFixed300();
  assert.equal(r.editor.readRun().stage, 'images_ready');
  assert.deepEqual(r.doc().content.filter(node => node.type === 'heading').map(node => node.content[0].text), ['あお', 'あお']);
});

test('a rendered formula is checked against note’s source annotation and visible padded text width', { skip: !dependencies || !katex }, async t => {
  const r = await runtime();
  t.after(() => r.close());
  r.editor.patch('globalThis.inspectFormula = inspectCreatorIndexRender;');
  const dom = new JSDOM('<!doctype html><main style="padding: 0 10px; border-width: 0"><p></p></main>');
  t.after(() => dom.window.close());
  const root = dom.window.document.querySelector('main');
  const p = root.querySelector('p');
  const formula = '$${\\boxed{\\text{青}}}$$';
  p.innerHTML = katex.renderToString(formula.slice(3, -3), { strict: 'ignore' });
  const html = p.querySelector('.katex-html');
  const rect = (left, right) => ({ left, right, top: 40, bottom: 72, width: right - left, height: 32 });
  root.getBoundingClientRect = () => rect(8, 312);
  html.getBoundingClientRect = () => rect(28, 282);
  const view = { dom: root, nodeDOM: () => p };
  assert.equal(r.c.inspectFormula(view, 1, formula), true);
  html.getBoundingClientRect = () => rect(28, 319);
  assert.throws(() => r.c.inspectFormula(view, 1, formula), /表示幅/);
  html.getBoundingClientRect = () => rect(28, 282);
  const annotation = p.querySelector('annotation');
  annotation.textContent = '他のプロフィール';
  assert.throws(() => r.c.inspectFormula(view, 1, formula), /一致/);
  annotation.remove();
  assert.throws(() => r.c.inspectFormula(view, 1, formula), /一致/);
});


function sectionNodes(doc, name) {
  const start = doc.findIndex(node => node.type === 'heading' && node.content[0].text === name);
  assert.ok(start >= 0, `missing creator heading ${name}`);
  const end = doc.findIndex((node, i) => i > start && node.type === 'horizontal_rule');
  assert.ok(end > start, `missing divider for ${name}`);
  return doc.slice(start, end + 1);
}

test('a verified blank bio and missing article artwork each keep their author through pause and reload, while a confirmed empty article list is excluded', { skip: !dependencies || !katex }, async t => {
  const r = await creatorRuntime(t, ['あい', 'いお', 'うみ', 'えま'], { noThumbIndex: 1, noArticleIndex: 3, requestMutator(url, payload) {
    if (new URL(url).pathname.endsWith('/creators/quality_person_0')) payload.data.creator.profile = '';
    return payload;
  } });
  const dom = withRealFormulaRenderer(r);
  t.after(() => dom.window.close());
  r.state.pauseAt = 1;
  await r.editor.createFixed300(historyOptions);
  const paused = r.editor.readRun();
  assert.equal(paused?.paused, true, r.state.statuses.at(-1)?.text);
  assert.deepEqual(Array.from(paused.rows, row => row.creator), ['あい', 'いお', 'うみ']);
  const before = r.doc().content;
  const short = sectionNodes(before, 'あい');
  assert.deepEqual(short.map(node => node.type), ['heading', 'image', 'horizontal_rule']);
  assert.equal(short[1].attrs.link, paused.rows[0].url);
  assert.equal(short[1].content?.length || 0, 0);
  const refreshed = await r.reload();
  t.after(() => refreshed.close());
  const freshDom = withRealFormulaRenderer(refreshed);
  t.after(() => freshDom.window.close());
  await refreshed.editor.createFixed300();
  const run = refreshed.editor.readRun();
  assert.equal(run.stage, 'images_ready', refreshed.state.statuses.at(-1)?.text);
  assert.equal(run.items.length, 3);
  assert.equal(refreshed.state.serial, 3);
  assert.deepEqual(sectionNodes(refreshed.doc().content, 'あい'), short);
  const noArt = sectionNodes(refreshed.doc().content, 'いお');
  assert.deepEqual(noArt.map(node => node.type), ['heading', 'paragraph', 'image', 'horizontal_rule']);
  assert.equal(noArt[2].attrs.link, 'https://note.com/quality_person_1/n/n000000000002');
  assert.equal(noArt[2].content?.length || 0, 0);
  assert.equal(run.rows[1].articleThumbnailMissing, true);
  assert.equal(run.rows[1].thumbUrl || '', '');
});

test('the newest accessible public article belongs to the creator when a more recent listed article was removed', { skip: !dependencies || !katex }, async t => {
  const removedKey = 'naaaaaaaaaab0';
  const olderKey = 'n000000000001';
  const r = await creatorRuntime(t, ['あい'], { requestMutator(url, payload) {
    const path = new URL(url).pathname;
    if (path.endsWith('/creators/quality_person_0/contents') && payload.data.contents.length) {
      const older = payload.data.contents[0];
      const removed = { ...older, key: removedKey, name: '消えた記事', publishAt: '2026-10-15T01:00:00Z', noteUrl: 'https://note.com/quality_person_0/n/' + removedKey };
      payload.data = { contents: [removed, older], totalCount: 2, isLastPage: true };
    }
    if (path.endsWith('/creators/quality_person_0')) payload.data.creator.noteCount = 2;
    if (path.endsWith('/notes/' + removedKey)) throw Object.assign(new Error('GET 404 ' + url), { status: 404 });
    return payload;
  } });
  await r.editor.createFixed300(historyOptions);
  const run = r.editor.readRun();
  assert.equal(run?.stage, 'images_ready', r.state.statuses.at(-1)?.text);
  assert.equal(run.rows.length, 1);
  assert.equal(run.rows[0].url, 'https://note.com/quality_person_0/n/' + olderKey);
  assert.equal(sectionNodes(r.doc().content, 'あい').find(node => node.type === 'image').attrs.link, run.rows[0].url);
  assert.ok(r.state.requests.some(url => url.includes(removedKey)));
});

test('a temporary outage cannot finish the index with a missing author, and reopening continues the same likes period', { skip: !dependencies || !katex }, async t => {
  let unavailable = true;
  const r = await creatorRuntime(t, ['あい', 'いお'], { requestMutator(url, payload) {
    if (unavailable && url.includes('/creators/quality_person_1/contents')) throw Object.assign(new Error('GET 503 ' + url), { status: 503 });
    return payload;
  } });
  await r.editor.createFixed300(historyOptions);
  assert.notEqual(r.editor.readRun()?.stage, 'images_ready');
  assert.equal(r.state.serial, 0);
  assert.equal(r.state.statuses.at(-1).bad, true);
  const prep = r.page.__MUMEI_PROFILE_CARD_PREP_STORE__.read();
  assert.ok(prep.creatorIndexBridge.people.some(row => row.urlname === 'quality_person_1'));
  assert.ok(!prep.skipped?.some(row => row.urlname === 'quality_person_1'));
  const fresh = await r.reload();
  t.after(() => fresh.close());
  unavailable = false;
  fresh.editor.patch('globalThis.resumeIndex = resumeFixed300;');
  await fresh.c.resumeIndex();
  const run = fresh.editor.readRun();
  assert.equal(run?.stage, 'images_ready', fresh.state.statuses.at(-1)?.text);
  assert.deepEqual(plain(run.historyFilter), period);
  assert.deepEqual(Array.from(run.rows, row => row.creator), ['あい', 'いお']);
  assert.equal(fresh.state.serial, 2);
});

test('an empty first listing cannot exclude a creator whose owned profile still reports published articles', { skip: !dependencies }, async t => {
  const r = await creatorRuntime(t, ['あい', 'いお'], { noArticleIndex: 1, requestMutator(url, payload) {
    if (new URL(url).pathname.endsWith('/creators/quality_person_1')) payload.data.creator.noteCount = 4;
    return payload;
  } });
  await r.editor.createFixed300(historyOptions);
  const run = r.editor.readRun();
  const prep = r.page.__MUMEI_PROFILE_CARD_PREP_STORE__.read();
  if (run?.stage === 'images_ready') {
    const author = run.rows.find(row => row.urlname === 'quality_person_1');
    assert.ok(author, 'a previously nonzero creator can only complete with an actual owned article');
    assert.match(author.url, /^https:\/\/note\.com\/quality_person_1\/n\/n[a-f0-9]{12}$/);
  } else {
    assert.equal(r.state.statuses.at(-1).bad, true);
  }
  assert.ok(!prep.skipped?.some(row => row.urlname === 'quality_person_1'));
});

test('permanent artwork errors try the original image URL and retain a title card, and temporary artwork outages resume without duplicate uploads', { skip: !dependencies }, async t => {
  const r = await creatorRuntime(t, ['あい', 'いお']);
  r.c.imageAttempts = [];
  r.editor.patch(`
    const normalBitmap = bitmapFromUrl;
    bitmapFromUrl = async url => {
      const parsed = new URL(url);
      if (/\\/thumb[01]\\.png$/.test(parsed.pathname)) {
        imageAttempts.push(url);
        if (parsed.pathname.endsWith('/thumb0.png')) throw Error('GET 404 ' + url);
        if (parsed.pathname.endsWith('/thumb1.png')) throw Object.assign(Error('通信失敗 ' + url), { code: 'REQUEST_FAILED' });
      }
      return normalBitmap(url);
    };
  `);
  await r.editor.createFixed300(historyOptions);
  const run = r.editor.readRun();
  assert.ok(run, r.state.statuses.at(-1)?.text);
  assert.notEqual(run.stage, 'images_ready');
  assert.equal(run.items.length, 1);
  assert.equal(run.rows.length, 2);
  assert.equal(r.state.statuses.at(-1).bad, true);
  const card = sectionNodes(r.doc().content, 'あい').find(node => node.type === 'image');
  assert.equal(card.attrs.link, run.rows[0].url);
  const firstArtwork = Array.from(r.c.imageAttempts, value => new URL(value)).filter(url => url.pathname.endsWith('/thumb0.png'));
  assert.ok(firstArtwork.some(url => url.searchParams.has('width')));
  assert.ok(firstArtwork.some(url => !url.search));
  const fresh = await r.reload();
  t.after(() => fresh.close());
  await fresh.editor.createFixed300();
  assert.equal(fresh.editor.readRun().stage, 'images_ready', fresh.state.statuses.at(-1)?.text);
  assert.equal(fresh.state.serial, 2);
  assert.equal(sectionNodes(fresh.doc().content, 'あい').find(node => node.type === 'image').attrs.id, card.attrs.id);
  assert.equal(sectionNodes(fresh.doc().content, 'いお').find(node => node.type === 'image').attrs.link, run.rows[1].url);
});

test('a temporary article-detail failure recovers the same newest article from its canonical public page', { skip: !dependencies }, async t => {
  const canonical = 'https://note.com/quality_person_0/n/n000000000001';
  const r = await creatorRuntime(t, ['あい'], { requestMutator(url, payload) {
    if (new URL(url).pathname === '/api/v3/notes/n000000000001') throw Object.assign(Error('GET 503 ' + url), { status: 503 });
    return payload;
  } });
  r.c.canonical = canonical;
  r.c.publicPageReads = [];
  r.editor.patch(`
    const readOtherURL = xhr;
    xhr = async (url, ...args) => {
      if (url.split('?')[0] !== canonical) return readOtherURL(url, ...args);
      publicPageReads.push(url);
      return '<!doctype html><html><head><link rel="canonical" href="' + canonical + '"><meta property="og:title" content="公開中の作品"><meta property="og:image" content="https://assets.st-note.com/thumb0.png"></head><body><article><h1>公開中の作品</h1><p>季節の写真を紹介します。</p></article></body></html>';
    };
  `);
  await r.editor.createFixed300(historyOptions);
  const run = r.editor.readRun();
  assert.ok(r.c.publicPageReads.length > 0, r.state.statuses.at(-1)?.text);
  assert.equal(run?.stage, 'images_ready', r.state.statuses.at(-1)?.text);
  assert.equal(run.rows[0].url, canonical);
  assert.equal(sectionNodes(r.doc().content, 'あい').find(node => node.type === 'image').attrs.link, canonical);
});

async function completedLegacyIndex(t) {
  const r = await creatorRuntime(t, ['あい', 'いお', 'うみ'], { requestMutator(url, payload) {
    if (new URL(url).pathname.endsWith('/creators/quality_person_1')) payload.data.creator.profile = '';
    return payload;
  } });
  const storage = r.page.__MUMEI_PROFILE_CARD_PREP_STORE__;
  const original = storage.read();
  const fullBridge = original.creatorIndexBridge;
  const previouslySkipped = fullBridge.people[1];
  storage.write({ ...original, creatorIndexBridge: { ...fullBridge, people: fullBridge.people.filter(person => person.urlname !== previouslySkipped.urlname) } });
  await storage.flush();
  await r.editor.createFixed300(historyOptions);
  const run = r.editor.readRun();
  assert.equal(run?.stage, 'images_ready', r.state.statuses.at(-1)?.text);
  assert.equal(run.items.length, 2);
  const { creatorIndexCoverage: oldCoverage, ...legacyRun } = run;
  const { creatorIndexCoverage: oldPrepCoverage, ...legacyPrep } = storage.read();
  r.editor.writeRun({ ...legacyRun, version: '2.9.69' });
  storage.write({ ...legacyPrep, creatorIndexBridge: fullBridge, index: 3, signature: fullBridge.at + '|all|creator-index-v1|latest',
    skipped: [{ urlname: previouslySkipped.urlname, likerKey: previouslySkipped.likerKey, code: 'PROFILE_UNAVAILABLE', reason: 'プロフィール未設定' }] });
  await storage.flush();
  await r.page.__MUMEI_PROFILE_CARD_RUN_STORE__.flush();
  return r;
}

test('resuming a completed legacy index inserts the previously skipped creator between intact entries without re-uploading either original', { skip: !dependencies }, async t => {
  const r = await completedLegacyIndex(t);
  const before = r.doc().content;
  const fresh = await r.reload();
  t.after(() => fresh.close());
  fresh.editor.patch('globalThis.recoverIndex = resumeFixed300;');
  await fresh.c.recoverIndex();
  const run = fresh.editor.readRun();
  assert.equal(run?.stage, 'images_ready', fresh.state.statuses.at(-1)?.text);
  assert.equal(run.creatorIndexCoverage, 2);
  assert.deepEqual(Array.from(run.rows, row => row.creator), ['あい', 'いお', 'うみ']);
  const after = fresh.doc().content;
  assert.deepEqual(after.filter(node => node.type === 'heading').map(node => node.content[0].text), ['あい', 'いお', 'うみ']);
  for (const name of ['あい', 'うみ']) assert.deepEqual(sectionNodes(after, name), sectionNodes(before, name));
  assert.deepEqual(sectionNodes(after, 'いお').map(node => node.type), ['heading', 'image', 'horizontal_rule']);
  assert.equal(fresh.state.serial, 3);
  await fresh.c.recoverIndex();
  assert.equal(fresh.state.serial, 3);
  assert.deepEqual(fresh.doc().content, after);
});

test('a manually edited old section blocks legacy gap insertion and preserves the entire draft', { skip: !dependencies }, async t => {
  const r = await completedLegacyIndex(t);
  let imagePos;
  r.view.state.doc.forEach((node, pos) => { if (imagePos === undefined && node.type.name === 'image') imagePos = pos; });
  const image = r.view.state.doc.nodeAt(imagePos);
  const edited = image.type.create(image.attrs, r.schema.text('自分で追記したキャプション'));
  r.view.dispatch(r.view.state.tr.replaceWith(imagePos, imagePos + image.nodeSize, edited));
  const before = r.doc();
  const fresh = await r.reload();
  t.after(() => fresh.close());
  fresh.editor.patch('globalThis.recoverIndex = resumeFixed300;');
  await fresh.c.recoverIndex();
  assert.equal(fresh.state.statuses.at(-1).bad, true);
  assert.equal(fresh.state.serial, 2);
  assert.deepEqual(fresh.doc(), before);
});

test('a verified newest unpinned post on the first newest-first page finishes without loading a creator’s older pages', { skip: !dependencies }, async t => {
  const r = await creatorRuntime(t, ['あい'], { requestMutator(url, payload) {
    const u = new URL(url);
    if (u.pathname.endsWith('/creators/quality_person_0/contents')) {
      if (Number(u.searchParams.get('page')) > 1) throw Error('unexpected older page');
      payload.data.contents = payload.data.contents.map(note => ({ ...note, isPinned: false }));
      payload.data.isLastPage = false;
      payload.data.totalCount = 600;
    }
    if (u.pathname.endsWith('/creators/quality_person_0')) payload.data.creator.noteCount = 600;
    return payload;
  } });
  await r.editor.createFixed300(historyOptions);
  assert.equal(r.editor.readRun()?.stage, 'images_ready', r.state.statuses.at(-1)?.text);
  assert.equal(sectionNodes(r.doc().content, 'あい').find(node => node.type === 'image').attrs.link, 'https://note.com/quality_person_0/n/n000000000001');
  assert.ok(!r.state.requests.some(value => { const u = new URL(value); return u.pathname.endsWith('/contents') && Number(u.searchParams.get('page')) > 1; }));
});

test('a held unpublished section can refresh its name and continue with a verified article lacking both bio and artwork', { skip: !dependencies || !katex }, async t => {
  let retry = false;
  const r = await creatorRuntime(t, ['A', 'B', 'C'], { requestMutator(url, payload) {
    const path = new URL(url).pathname;
    if (retry && path.endsWith('/creators/quality_person_1')) {
      payload.data.creator.nickname = 'Z';
      payload.data.creator.profile = '';
    }
    if (retry && path.endsWith('/notes/n000000000002')) {
      payload.data.eyecatch = null;
      payload.data.eyecatch_url = null;
      payload.data.user.profile = '';
    }
    return payload;
  } });
  const dom = withRealFormulaRenderer(r);
  t.after(() => dom.window.close());
  r.state.pauseAt = 1;
  await r.editor.createFixed300(historyOptions);
  const paused = r.editor.readRun();
  assert.equal(paused?.items?.length, 1, r.state.statuses.at(-1)?.text);
  const row = paused.rows[1];
  const identity = { account: row.urlname, key: row.key, url: row.url };
  r.editor.writeRun({ ...paused, qualityHold: {
    version: 1, kind: 'source', phase: 'images', index: 1, identity, articleKey: paused.articleKey, runId: paused.createdAt,
    reasons: [{ code: 'PROFILE_ACCOUNT', expected: row.urlname, actual: 'another_creator' }],
  } });
  retry = true;
  r.state.pauseAt = 0;
  await r.editor.createFixed300();
  const result = r.editor.readRun();
  assert.equal(result.stage, 'images_ready', r.state.statuses.at(-1)?.text);
  assert.ok(!result.qualityHold);
  assert.deepEqual(Array.from(result.rows, row => row.creator), ['A', 'C', 'Z']);
  assert.equal(result.items[0].id, paused.items[0].id);
  const refreshed = result.rows[2];
  assert.equal(refreshed.creatorIndexKey.display, 'Z');
  assert.equal(refreshed.creatorIndexProfileMissing, true);
  assert.equal(refreshed.articleThumbnailMissing, true);
  assert.equal(refreshed.thumbnailMissingEvidence.articleUrl, row.url);
  const blocks = r.doc().content;
  const heading = blocks.findIndex(block => block.type === 'heading' && block.content[0].text === 'Z');
  assert.deepEqual(blocks.slice(heading, heading + 3).map(block => block.type), ['heading', 'image', 'horizontal_rule']);
  assert.equal(blocks[heading + 1].attrs.link, row.url);
});

test('unavailable creator listings can recover from an RSS article and verify its author using the public article detail', { skip: !dependencies }, async t => {
  const canonical = 'https://note.com/quality_person_0/n/n000000000001';
  const r = await creatorRuntime(t, ['あい'], { requestMutator(url, payload) {
    if (new URL(url).pathname.endsWith('/creators/quality_person_0/contents')) throw Error('GET 503 ' + url);
    return payload;
  } });
  r.c.feedDocument = `<rss version="2.0"><channel><title>あい</title><item><title>写真日記</title><link>${canonical}</link><pubDate>Wed, 01 Jan 2025 00:00:00 GMT</pubDate></item></channel></rss>`;
  r.c.readFeeds = [];
  r.editor.patch(`
    const fetchOther = xhr;
    xhr = async (url, ...args) => {
      if (url !== 'https://note.com/quality_person_0/rss') return fetchOther(url, ...args);
      readFeeds.push(url);
      return feedDocument;
    };
  `);
  await r.editor.createFixed300(historyOptions);
  const run = r.editor.readRun();
  assert.equal(run?.stage, 'images_ready', r.state.statuses.at(-1)?.text);
  assert.equal(r.c.readFeeds.length, 1);
  assert.equal(run.rows[0].url, canonical);
  assert.ok(r.state.requests.some(value => new URL(value).pathname === '/api/v3/notes/n000000000001'));
});

test('switching drafts during a creator lookup preserves the original checkpoint and never writes into the new draft', { skip: !dependencies }, async t => {
  let moved = false;
  const r = await creatorRuntime(t, ['あい'], { requestMutator(url, payload) {
    if (!moved && new URL(url).pathname.startsWith('/api/v3/notes/')) {
      r.page.location.pathname = '/notes/nbbbbbbbbbbbb/edit';
      moved = true;
    }
    return payload;
  } });
  const original = r.page.location.pathname;
  const prep = r.page.__MUMEI_PROFILE_CARD_PREP_STORE__;
  await r.editor.createFixed300(historyOptions);
  assert.ok(moved);
  assert.match(r.state.statuses.at(-1).text, /元の下書き/);
  assert.equal(r.state.images.length, 0);
  assert.equal(prep.read(), null);
  assert.equal(r.editor.readRun(), null);
  r.page.location.pathname = original;
  assert.equal(prep.read().creatorIndexBridge.people[0].urlname, 'quality_person_0');
});

test('a long paste saves verified blocks when the tab goes into the background and periodically thereafter', { skip: !dependencies }, async t => {
  const r = await creatorRuntime(t);
  const saves = [];
  r.page.__MUMEI_PROFILE_CARD_SAVE_DRAFT__ = async () => {
    const run = r.editor.readRun();
    assert.equal(run.pendingCreatorIndex, null);
    const rules = r.doc().content.filter(node => node.type === 'horizontal_rule');
    assert.equal(rules.length, run.items.length);
    saves.push(rules.length);
    return true;
  };
  r.editor.patch(`
    nativeImageCommand = () => (...args) => {
      const accepted = upload(...args);
      document.hidden = true;
      if (state.images.length === 3) state.clock += 60001;
      return accepted;
    };
  `);
  await r.editor.createFixed300(historyOptions);
  checkDocument(r, r.editor.readRun());
  assert.deepEqual(saves, [1, 3, 4]);
});

test('a confirmed partial save never confirms the completed body before its own save', { skip: !dependencies }, async t => {
  const r = await creatorRuntime(t, ['あい', 'いお']);
  r.c.document.hidden = true;
  let saves = 0;
  r.page.noteEditor.registerNoteDraft = () => {
    saves++;
    if (saves === 1) return { result: true };
    return undefined;
  };
  const save = r.page.__MUMEI_PROFILE_CARD_SAVE_DRAFT__;
  r.page.__MUMEI_PROFILE_CARD_SAVE_DRAFT__ = label => {
    if (r.editor.readRun().stage === 'images_ready') assert.equal(r.editor.readRun().draftSaveState, 'pending');
    return save(label);
  };
  await r.editor.createFixed300(historyOptions);
  assert.equal(saves, 2);
  assert.equal(r.editor.readRun().items.length, 2);
  assert.equal(r.editor.readRun().draftSaveState, 'pending');
  assert.match(r.state.statuses.at(-1).text, /下書き保存は未確認/);
});

// note can assign paragraph IDs from a ProseMirror appendTransaction after the
// userscript dispatches, so the applied node can differ from the inserted object.
function noteParagraphEditor(r, { paragraphs = [{ id: 'original-empty', text: '' }], cursor = 1, placement = 'before' } = {}) {
  const { Schema, EditorState, TextSelection } = dependencies;
  const { Plugin } = require(process.env.PM_STATE_TEST_MODULE || 'prosemirror-state');
  const base = r.schema.nodes.paragraph.spec;
  const nodes = r.schema.spec.nodes.update('paragraph', { ...base, attrs: { id: { default: null }, alignment: { default: 'left' } } });
  const schema = new Schema({ nodes, marks: r.schema.spec.marks });
  const controls = { attempts: 0, nextId: 0, assigned: 0, placement, block: null, throwAfterCall: false, filterEmptyInsert: false };
  const normalize = new Plugin({
    filterTransaction(tr, state) {
      if (!controls.filterEmptyInsert || tr.doc.childCount !== state.doc.childCount + 1) return true;
      let addedEmpty = false;
      tr.doc.forEach(node => { if (node.type === schema.nodes.paragraph && !node.content.size) addedEmpty = true; });
      return !addedEmpty;
    },
    appendTransaction(transactions, _old, state) {
      if (!transactions.some(tr => tr.docChanged)) return null;
      const tr = state.tr;
      state.doc.forEach((node, pos) => {
        if (node.type === schema.nodes.paragraph && !node.attrs.id) {
          controls.assigned++;
          tr.setNodeMarkup(pos, undefined, { ...node.attrs, id: 'note-generated-' + ++controls.nextId });
        }
      });
      return tr.steps.length ? tr : null;
    }
  });
  const doc = schema.nodes.doc.create(null, paragraphs.map(({ text, ...attrs }) => schema.nodes.paragraph.create(attrs, text ? schema.text(text) : null)));
  r.view.state = EditorState.create({ schema, doc, selection: TextSelection.create(doc, cursor), plugins: [normalize] });
  r.c.noteStyleUpload = (view, files, pos) => {
    controls.attempts++;
    assert.equal(files.length, 1);
    if (controls.block) return false;
    if (controls.throwAfterCall) throw Error('native uploader lost its response');
    const prior = view.state.doc.nodeAt(pos);
    assert.equal(prior.type, schema.nodes.paragraph);
    assert.equal(prior.content.size, 0);
    const id = 'uploaded-' + controls.attempts;
    const image = schema.nodes.image.create({ id, src: 'https://assets.st-note.com/' + id + '.png' });
    const tr = view.state.tr;
    if (controls.placement === 'consume') tr.replaceWith(pos, pos + prior.nodeSize, image);
    else tr.insert(pos + (controls.placement === 'after' ? prior.nodeSize : 0), image);
    view.dispatch(tr);
    return true;
  };
  r.editor.patch('nativeImageCommand = () => noteStyleUpload; globalThis.indexInstance = creatorIndexPage;');
  return controls;
}

for (const placement of ['before', 'after', 'consume']) {
  test(`the ${placement} native upload behavior preserves the existing editable paragraph in a zero-character article`, { skip: !dependencies }, async t => {
    const r = await creatorRuntime(t, ['あい']);
    const controls = noteParagraphEditor(r, { placement, paragraphs: [{id: 'typed-empty', alignment: 'center', text: ''}] });
    const empty = r.doc().content[0];
    assert.equal(r.view.state.doc.textContent, '');
    await r.editor.createFixed300(historyOptions);
    const run = r.editor.readRun();
    assert.equal(run?.stage, 'images_ready', r.state.statuses.at(-1)?.text);
    assert.equal(run.items.length, 1);
    assert.ok(controls.assigned > 0, 'the applied transaction assigned a paragraph ID');
    assert.equal(controls.attempts, 1);
    assert.deepEqual(r.doc().content.map(n => n.type), ['heading', 'paragraph', 'image', 'horizontal_rule', 'paragraph']);
    assert.deepEqual(r.doc().content.at(-1), empty);
    assert.equal(r.doc().content[2].attrs.link, run.rows[0].url);
  });
}

test('an inserted temporary paragraph can acquire a native ID between two existing blocks', { skip: !dependencies }, async t => {
  const r = await creatorRuntime(t, ['あい']);
  const controls = noteParagraphEditor(r, { paragraphs: [{ id: 'before', text: '大事な本文' }, { id: 'after', text: '末尾の本文' }], cursor: 1 });
  const body = r.doc().content;
  await r.editor.createFixed300(historyOptions);
  assert.equal(r.editor.readRun()?.stage, 'images_ready', r.state.statuses.at(-1)?.text);
  assert.ok(controls.assigned >= 2, 'both temporary and actual profile paragraphs received native IDs');
  assert.equal(controls.attempts, 1);
  assert.deepEqual([r.doc().content[0], r.doc().content.at(-1)], body);
  assert.deepEqual(r.doc().content.map(n => n.type), ['paragraph', 'heading', 'paragraph', 'image', 'horizontal_rule', 'paragraph']);
});

async function emptyIndexPlan(t) {
  const r = await creatorRuntime(t, ['あい']);
  const controls = noteParagraphEditor(r, { paragraphs: [{ text: '' }] });
  controls.block = true;
  await r.editor.createFixed300(historyOptions);
  const run = r.editor.readRun();
  assert.ok(run?.rows.length && !run.items.length, r.state.statuses.at(-1)?.text);
  controls.block = false;
  return { r, controls, run };
}

test('a reloaded 2.9.71 zero-image checkpoint with a stale position reanchors only an empty draft', { skip: !dependencies }, async t => {
  const { r, run } = await emptyIndexPlan(t);
  const row = run.rows[0];
  r.editor.writeRun({ ...run, version: '2.9.71', imageAnchorPos: 999,
    pendingCreatorIndex: { pos: 999, url: row.url, page: 'old-editor-instance', beforeIds: [], tail: null } });
  const fresh = await r.reload();
  t.after(() => fresh.close());
  const controls = noteParagraphEditor(fresh, { paragraphs: [{ text: '' }], placement: 'consume' });
  await fresh.editor.createFixed300();
  const recovered = fresh.editor.readRun();
  assert.equal(recovered.stage, 'images_ready', fresh.state.statuses.at(-1)?.text);
  assert.equal(recovered.imageAnchorPos, 0);
  assert.equal(recovered.items.length, 1);
  assert.equal(controls.attempts, 1);
  await fresh.editor.createFixed300();
  assert.equal(controls.attempts, 1);
});

test('an in-flight or unidentified native upload is never issued a second time', { skip: !dependencies }, async t => {
  const { r, controls, run } = await emptyIndexPlan(t);
  controls.throwAfterCall = true;
  await r.editor.createFixed300();
  const pending = r.editor.readRun().pendingCreatorIndex;
  assert.equal(pending.uploadStage, 'submitting');
  const started = controls.attempts;
  controls.throwAfterCall = false;
  await r.editor.createFixed300();
  assert.equal(controls.attempts, started);
  assert.equal(r.editor.readRun().items.length, 0);
  const orphan = r.view.state.schema.nodes.image.create({ id: 'unknown', src: 'https://assets.st-note.com/unknown.png' });
  r.view.dispatch(r.view.state.tr.insert(0, orphan));
  const changed = r.doc();
  r.editor.writeRun({ ...run, pendingCreatorIndex: { ...pending, page: 'older-instance', uploadStage: undefined } });
  await r.editor.createFixed300();
  assert.equal(controls.attempts, started);
  assert.equal(r.state.statuses.at(-1).bad, true);
  assert.deepEqual(r.doc(), changed);
});

test('a stale checkpoint on a nonempty draft never overwrites newly typed text', { skip: !dependencies }, async t => {
  const { r, controls, run } = await emptyIndexPlan(t);
  const pos = r.view.state.doc.content.size;
  r.view.dispatch(r.view.state.tr.insertText('ここは消さないで', 1));
  const persisted = r.doc();
  r.editor.writeRun({ ...run, imageAnchorPos: pos + 99, pendingCreatorIndex: { pos: pos + 99, url: run.rows[0].url, tail: null, page: 'old-editor-instance', beforeIds: [] } });
  const before = controls.attempts;
  await r.editor.createFixed300();
  assert.equal(controls.attempts, before);
  assert.equal(r.state.statuses.at(-1).bad, true);
  assert.deepEqual(r.doc(), persisted);
});

test('same-page preparation can continue before sending, and a delayed accepted upload is only observed again', { skip: !dependencies }, async t => {
  const { r, controls, run } = await emptyIndexPlan(t);
  const tail = r.doc().content[0];
  r.editor.writeRun({ ...run, imageAnchorPos: 0, pendingCreatorIndex: {
    pos: 0, url: run.rows[0].url, beforeIds: [], tail, page: r.c.indexInstance, uploadStage: 'preparing'
  } });
  r.c.waitsForNative = 0;
  r.editor.patch(`const realWait = waitNewNoteImage; waitNewNoteImage = (...args) => {
    if (++waitsForNative === 1) throw Error('45秒以内に画像を確認できません');
    return realWait(...args);
  };`);
  const calls = controls.attempts;
  await r.editor.createFixed300();
  assert.equal(r.editor.readRun().stage, 'images_ready', r.state.statuses.at(-1)?.text);
  assert.equal(r.c.waitsForNative, 2);
  assert.equal(controls.attempts, calls + 1);
  assert.equal(r.doc().content.filter(node => node.type === 'image').length, 1);
});

test('index images use only declared CDN hosts for privileged reads, including redirects and external covers', { skip: !dependencies }, async t => {
  const r = await runtime();
  t.after(() => r.close());
  const gm = [], browser = [], bytes = { type: 'image/png' };
  r.c.AbortController = AbortController;
  r.c.indexImageGm = async (url, type, timeout, restrictRedirect) => {
    gm.push([url, type, timeout, restrictRedirect]);
    if (url.endsWith('/redirect')) throw Object.assign(Error('GET 302'), { status: 302 });
    return bytes;
  };
  r.c.fetch = async (url, options) => {
    browser.push([url, options]);
    return { ok: !url.endsWith('/deleted'), status: url.endsWith('/deleted') ? 404 : 200, blob: async () => bytes };
  };
  r.editor.patch('xhr=indexImageGm; globalThis.readIndexImage=creatorIndexImageBlob;');
  const cdn = 'https://d2l930y2yx77uc.cloudfront.net/photo.png', external = 'https://example.org/photo.png';
  assert.equal(await r.c.readIndexImage(cdn), bytes);
  assert.equal(await r.c.readIndexImage(external), bytes);
  assert.equal(await r.c.readIndexImage('https://assets.st-note.com/redirect'), bytes);
  await assert.rejects(r.c.readIndexImage('https://assets.st-note.com.example.org/deleted'), error => error.status === 404);
  await assert.rejects(r.c.readIndexImage('https://somebody@example.org/secret'), /HTTPSリンク/);
  assert.deepEqual(gm, [[cdn, 'blob', 45000, true], ['https://assets.st-note.com/redirect', 'blob', 45000, true]]);
  assert.deepEqual(browser.map(([url]) => url), [external, 'https://assets.st-note.com/redirect', 'https://assets.st-note.com.example.org/deleted']);
  for (const [, options] of browser) {
    assert.equal(options.mode, 'cors');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.referrerPolicy, 'no-referrer');
  }
});


test('a rejected placeholder transaction cannot send an image or damage the draft, and a later accepted retry sends once', { skip: !dependencies }, async t => {
  const r = await creatorRuntime(t, ['あい']);
  const controls = noteParagraphEditor(r, { paragraphs: [{ id: 'body', text: 'もとの本文' }, { id: 'tail', text: '手書きの続き' }] });
  controls.filterEmptyInsert = true;
  const before = r.doc();
  await r.editor.createFixed300(historyOptions);
  assert.equal(controls.attempts, 0);
  assert.deepEqual(r.doc(), before);
  assert.equal(r.editor.readRun().pendingCreatorIndex.uploadStage, 'preparing');
  controls.filterEmptyInsert = false;
  await r.editor.createFixed300();
  assert.equal(r.editor.readRun().stage, 'images_ready', r.state.statuses.at(-1)?.text);
  assert.equal(controls.attempts, 1);
  assert.deepEqual([r.doc().content[0], r.doc().content.at(-1)], before.content);
});

function shippedFormulaTools(r) {
  r.editor.patch('globalThis.formulaTools = { verify: verifyCreatorIndexFormula, katex: loadCreatorIndexKatex() };');
  return { ...r.c.formulaTools, content: r.page.__MUMEI_PROFILE_CARD_CONTENT__ };
}

function profileFormulaRow(text) {
  return { creatorIndex: true, urlname: 'formula_author', presentation: { status: 'available', size: 'thin', content: 'profile', text,
    source: { kind: 'profile', account: 'formula_author' } } };
}

const doubleStruckLetters = { C: 'ℂ', H: 'ℍ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' };

function renderedMathRows(dom, renderer, formula) {
  // Ignore the <annotation> echo. A source-only assertion would miss e.g. a
  // keycap whose variation selector the older renderer printed as ®.
  const markup = renderer.renderToString(formula.slice(2, -2), { output: 'mathml', throwOnError: true, trust: false, strict: 'ignore' });
  const doc = new dom.window.DOMParser().parseFromString(markup, 'text/html');
  for (const letter of doc.querySelectorAll('mi[mathvariant="double-struck"]')) {
    if (Object.hasOwn(doubleStruckLetters, letter.textContent)) letter.textContent = doubleStruckLetters[letter.textContent];
  }
  return Array.from(doc.querySelectorAll('mtable > mtr'), tr => tr.textContent.normalize('NFC').replace(/\u00a0/g, ' '));
}

test('a profile excerpt never ends halfway through a joined emoji, a keycap or a variation selector', { skip: !dependencies }, async t => {
  const r = await runtime();
  t.after(() => r.close());
  const { content } = shippedFormulaTools(r);
  for (const cluster of ['🙋🏼‍♀️', '1️⃣', '☺️', 'e\u0301']) {
    const start = 'あ'.repeat(116);
    const excerpt = content.excerpt(start + cluster + 'と続くプロフィール', 118);
    assert.equal(excerpt.truncated, true);
    assert.equal(excerpt.text, start + '…');
  }
});

test('the packaged KaTeX preserves full emoji, math symbols, accents, and literal TeX characters inside the creator’s framed profile', { skip: !dependencies }, async t => {
  const r = await runtime();
  t.after(() => r.close());
  const { content, katex: renderer, verify } = shippedFormulaTools(r);
  const dom = new JSDOM('<!doctype html>');
  t.after(() => dom.window.close());
  const cases = [
    '働く日々☺️\n\n「無理をしない」。noteで書いています。',
    '推しの1️⃣は🙋🏼‍♀️。‼️に注目。',
    'Beyoncé · ℤ ≠ ゼロ',
    'ℂℍℕℙℚℝℤ / CHNPQRZ',
    '( ´͈ ॢꇴ `͈ॢ)･*♡',
    '☺️ |¦ /!?+*- <> & 50% #旅 $${非数式} \\ ^ ~ -- `qa`',
    '文章の折り返しにかかるように、少し長めの行です。☺️次の一文に入ります。',
  ];
  for (const text of cases) {
    const row = profileFormulaRow(text);
    const layout = content.aboveLayout(row, 220, 20);
    assert.equal(verify(row, layout.text, layout), true, text);
    const rendered = renderedMathRows(dom, renderer, layout.text);
    assert.deepEqual(rendered, Array.from(layout.lines, line => line.normalize('NFC')), text);
    assert.equal(rendered.join(''), text.normalize('NFC').replace(/\n/g, ''), text);
    if (text.includes('\n\n')) assert.ok(rendered.includes(''), 'intentional empty line');
  }
});

test('ordinary Japanese profiles retain their previously saved boxed formula', { skip: !dependencies }, async t => {
  const r = await runtime();
  t.after(() => r.close());
  const { content, verify } = shippedFormulaTools(r);
  const row = profileFormulaRow('会社員の日々。\n\nnoteで書いています。');
  const layout = content.aboveLayout(row, 360, 20);
  const stored = '$${\\tiny\\boxed{\\begin{array}{l}\\text{会社員の日々。}\\\\\\text{}\\\\\\text{noteで書いています。}\\end{array}}}$$';
  assert.equal(layout.text, stored);
  assert.equal(verify(row, stored, layout), true);
});

test('Unicode line and paragraph separators give the same boxed rows as native newlines', { skip: !dependencies }, async t => {
  const r = await runtime();
  t.after(() => r.close());
  const { content, katex: renderer, verify } = shippedFormulaTools(r);
  const dom = new JSDOM();
  t.after(() => dom.window.close());
  const text = '一行目には50% & $。\u2028二行目は写真です。\u2029\u2028次は三段目。\r\n最後は☺️';
  const lines = text.replace(/\r\n|[\u2028\u2029]/g, '\n');
  for (const width of [144, 288, 600]) {
    const row = profileFormulaRow(text);
    const layout = content.aboveLayout(row, width, 20);
    assert.equal(layout.text, content.aboveLayout(profileFormulaRow(lines), width, 20).text);
    assert.deepEqual(renderedMathRows(dom, renderer, layout.text), Array.from(layout.lines));
    assert.ok(layout.lines.includes(''));
    assert.equal(verify(row, layout.text, layout), true);
    assert.equal(row.presentation.text, text);
  }
});

test('a saved v2.9.75 Unicode profile hold resumes in place with the original thin section intact', { skip: !dependencies || !katex }, async t => {
  let oldCode;
  try {
    oldCode = execFileSync('git', ['show', 'a2a52d99f47ed77d8ade5a5418f0e399edfc3812:' + scriptPath], {
      encoding: 'utf8', maxBuffer: 3_000_000, stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch { return t.skip('Released v2.9.75 is unavailable'); }
  const old = await creatorRuntime(t, ['あい', 'いお'], { moduleCode: oldCode, requestMutator(url, payload) {
    if (new URL(url).pathname.endsWith('/creators/quality_person_1')) payload.data.creator.profile = '散歩の記録。\u2028今日の空。\nまた明日。\u2028ゆっくり。';
    return payload;
  } });
  await old.editor.createFixed300(historyOptions);
  assert.match(old.state.statuses.at(-1).text, /プロフィールの数式検査：KaTeXで表示できない式です/);
  assert.equal(old.state.serial, 1);
  const firstSection = sectionNodes(old.doc().content, 'あい');
  const fresh = await old.reload({ moduleCode: readFileSync(scriptPath, 'utf8') });
  t.after(() => fresh.close());
  fresh.editor.patch('globalThis.continueExisting = resumeFixed300;');
  await fresh.c.continueExisting();
  const run = fresh.editor.readRun();
  assert.equal(run.stage, 'images_ready', fresh.state.statuses.at(-1)?.text);
  assert.deepEqual(sectionNodes(fresh.doc().content, 'あい'), firstSection);
  checkDocument(fresh, run, ['あい', 'いお']);
  assert.deepEqual(Array.from(run.items, item => item.id), ['generated-1', 'generated-2']);
  await fresh.c.continueExisting();
  assert.equal(fresh.state.serial, 2);
});

test('corrupt rendered text stops the next native upload and its pending profile resumes without duplicating the preceding creator', { skip: !dependencies }, async t => {
  const target = '日記に赤い花を載せます。';
  const r = await creatorRuntime(t, ['あい', 'いお'], { requestMutator(url, payload) {
    if (new URL(url).pathname.endsWith('/creators/quality_person_1')) payload.data.creator.profile = target;
    return payload;
  } });
  const savedPrefixes = [];
  const nativeSave = r.page.noteEditor.registerNoteDraft;
  r.page.noteEditor.registerNoteDraft = (...args) => {
    const body = r.doc().content;
    savedPrefixes.push({ names: body.filter(node => node.type === 'heading').map(node => node.content[0].text),
      images: body.filter(node => node.type === 'image').length, dividers: body.filter(node => node.type === 'horizontal_rule').length });
    return nativeSave(...args);
  };
  // Fault after parsing, in rendered MathML only. Keep the expected formula,
  // inputs and renderer annotations intact to distinguish real text loss from
  // a safe encoding change.
  r.editor.patch(`const goodRenderer = loadCreatorIndexKatex(); creatorIndexKatex = {
    ...goodRenderer, renderToString(value, options) {
      return goodRenderer.renderToString(value, options).replace(/<mtext>([^<]*)<\\/mtext>/g,
        (_, value) => '<mtext>' + value.replace(/赤/g, '') + '</mtext>');
    }
  };`);
  await r.editor.createFixed300(historyOptions);
  const stopped = r.editor.readRun();
  assert.notEqual(stopped.stage, 'images_ready');
  assert.equal(r.state.serial, 1);
  assert.equal(r.state.statuses.at(-1).bad, true);
  assert.match(r.state.statuses.at(-1).text, /完成分は下書き保存済み/);
  assert.deepEqual(savedPrefixes.at(-1), { names: ['あい'], images: 1, dividers: 1 });
  const firstSection = sectionNodes(r.doc().content, 'あい');
  const fresh = await r.reload();
  t.after(() => fresh.close());
  await fresh.editor.createFixed300();
  assert.equal(fresh.editor.readRun().stage, 'images_ready', fresh.state.statuses.at(-1)?.text);
  assert.equal(fresh.state.serial, 2);
  assert.deepEqual(sectionNodes(fresh.doc().content, 'あい'), firstSection);
  assert.equal(sectionNodes(fresh.doc().content, 'いお')[2].attrs.link, fresh.editor.readRun().rows[1].url);
});


for (const layer of ['visible HTML', 'MathML']) {
  test(`a plain letter cannot pass as a double-struck profile glyph in ${layer}`, { skip: !dependencies }, async t => {
    const r = await runtime();
    t.after(() => r.close());
    const { content, verify } = shippedFormulaTools(r);
    let changed = false;
    r.c.corruptGlyphFont = markup => {
      const modified = layer === 'visible HTML'
        ? markup.replace(/class="mord mathbb"/g, 'class="mord texttt"')
        : markup.replace(/mathvariant="double-struck"/g, 'mathvariant="normal"');
      changed ||= modified !== markup;
      return modified;
    };
    r.editor.patch(`const delegate = loadCreatorIndexKatex(); creatorIndexKatex = {
      ...delegate, renderToString: (...args) => corruptGlyphFont(delegate.renderToString(...args))
    };`);
    const row = profileFormulaRow('集合 ℝ と R を区別する。');
    assert.throws(() => {
      const layout = content.aboveLayout(row, 290, 20);
      verify(row, layout.text, layout);
    }, error => error.code === 'CREATOR_INDEX_FORMULA');
    assert.equal(changed, true, `the fixture must have removed the ${layer} glyph evidence`);
  });
}

function headingSaveFixture(t) {
  const { DOMParser, Schema } = require(process.env.PM_MODEL_TEST_MODULE || 'prosemirror-model');
  const { Plugin } = require(process.env.PM_STATE_TEST_MODULE || 'prosemirror-state');
  const dom = new JSDOM('<article></article>');
  t.after(() => dom.window.close());
  const article = dom.window.document.querySelector('article');
  // The public note editor uses these block types and nullable IDs for
  // paragraphs, headings and horizontalRule. Its native TOC reads H2/H3.
  const id = { default: null }, align = { default: null };
  const schema = new Schema({ nodes: {
    doc: { content: 'block+' },
    paragraph: { content: 'inline*', group: 'block', attrs: { id, align }, marks: 'strong strike link',
      parseDOM: [{ tag: 'p' }], toDOM: node => ['p', { id: node.attrs.id }, 0] },
    heading: { content: 'inline*', group: 'block', marks: 'link', defining: true, attrs: { level: { default: 2 }, align, id },
      parseDOM: [2, 3].map(level => ({ tag: 'h' + level, attrs: { level } })),
      toDOM: node => ['h' + node.attrs.level, { id: node.attrs.id, name: node.attrs.id }, 0] },
    image: { content: 'inline*', group: 'block', marks: 'strong strike link',
      attrs: { id, src: { default: '' }, link: { default: '' } } },
    horizontalRule: { group: 'block', attrs: { id }, parseDOM: [{ tag: 'hr' }],
      toDOM: node => ['hr', { id: node.attrs.id, name: node.attrs.id }] },
    text: { group: 'inline' },
  }, marks: { strong: {}, strike: {}, link: {} } });
  const parser = DOMParser.fromSchema(schema);
  function roundTrip(text) {
    const heading = dom.window.document.createElement('h2');
    heading.textContent = text;
    article.replaceChildren(heading);
    return parser.parse(article).firstChild.textContent;
  }
  function rewrite(state, transform) {
    const tr = state.tr;
    state.doc.forEach((node, pos) => {
      if (node.type.name !== 'heading') return;
      const written = transform(node.textContent);
      if (written !== node.textContent) {
        tr.insertText(written, tr.mapping.map(pos + 1), tr.mapping.map(pos + node.nodeSize - 1));
      }
    });
    return tr.steps.length ? tr : null;
  }
  function onDispatch(r, transform) {
    let assigned = 0;
    r.view.state.doc.forEach(node => {
      assigned = Math.max(assigned, Number(String(node.attrs.id).match(/^note-block-(\d+)$/)?.[1] ?? 0));
    });
    const plugin = new Plugin({
      appendTransaction(transactions, _, state) {
        if (!transactions.some(tr => tr.docChanged)) return null;
        const tr = rewrite(state, transform) ?? state.tr;
        const ids = new Set();
        tr.doc.forEach((node, pos) => {
          if (!['heading', 'paragraph', 'horizontalRule'].includes(node.type.name)) return;
          let id = node.attrs.id;
          if (!id || ids.has(id)) {
            do { id = 'note-block-' + ++assigned; } while (ids.has(id));
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, id });
          }
          ids.add(id);
        });
        return tr.steps.length ? tr : null;
      },
    });
    r.view.state = r.view.state.reconfigure({ plugins: [...r.view.state.plugins, plugin] });
  }
  return { schema, roundTrip, rewrite, onDispatch };
}

function headingEntries(r) {
  const entries = [];
  r.view.state.doc.forEach((node, pos) => {
    if (node.type.name === 'heading') entries.push({ node, pos });
  });
  return entries;
}

function assertDraftPrefix(r, body, total) {
  const run = r.editor.readRun();
  assert.equal(run?.stage, 'images_ready', r.state.statuses.at(-1)?.text);
  assert.equal(run.items.length, total);
  assert.equal(run.pendingCreatorIndex, null);
  assert.equal(r.state.serial, total);
  const blocks = r.doc().content;
  const prefixLastRule = body.findLastIndex(node => node.type === 'horizontalRule');
  assert.deepEqual(blocks.slice(0, prefixLastRule + 1), body.slice(0, prefixLastRule + 1));
  const images = blocks.filter(node => node.type === 'image');
  assert.deepEqual(images.map(node => node.attrs.link), Array.from(run.rows, row => row.url));
  assert.deepEqual(images.map(node => node.attrs.id), Array.from(run.items, item => item.id));
  assert.equal(new Set(images.map(node => node.attrs.id)).size, total);
  assert.equal(blocks.filter(node => node.type === 'heading').length, total);
  assert.equal(blocks.filter(node => node.type === 'horizontalRule').length, total);
  for (const [i, node] of blocks.entries()) {
    if (node.type !== 'image') continue;
    assert.equal(node.content?.length ?? 0, 0);
    assert.equal(blocks[i + 1].type, 'horizontalRule');
  }
  const tail = body.slice(prefixLastRule + 1);
  if (tail.length) assert.deepEqual(blocks.slice(-tail.length), tail);
}

test('v2.9.74 visible H2 with collapsed spaces and an intact native rule resumes with every existing link intact', { skip: !dependencies || !release274 }, async t => {
  const save = headingSaveFixture(t);
  const r = await creatorRuntime(t, ['あい', headingWithSpaces, 'りん'], { moduleCode: release274, editorSchema: save.schema });
  save.onDispatch(r, text => text);
  r.state.pauseAt = 2;
  await r.editor.createFixed300(historyOptions);
  const run = r.editor.readRun();
  assert.equal(run?.items?.length, 2, r.state.statuses.at(-1)?.text);
  assert.equal(run.rows[1].creator, headingWithSpaces);
  const collapsed = save.roundTrip(headingWithSpaces);
  assert.equal(collapsed, 'ケンジ.Ｓ | note副業で収益化に挑戦中');
  r.view.dispatch(save.rewrite(r.view.state, save.roundTrip));
  const body = r.doc().content;
  assert.equal(headingEntries(r)[1].node.textContent, collapsed);
  assert.equal(body.filter(node => node.type === 'horizontalRule').length, 2);
  const old = await r.reload();
  t.after(() => old.close());
  await old.editor.createFixed300();
  assert.match(old.state.statuses.at(-1)?.text, /の見出し・区切り線を確認できません/);
  assert.equal(old.state.serial, 2);
  assert.deepEqual(old.doc().content, body);

  const fresh = await old.reload({ moduleCode: readFileSync(scriptPath, 'utf8') });
  t.after(() => fresh.close());
  save.onDispatch(fresh, save.roundTrip);
  await fresh.editor.createFixed300();
  assertDraftPrefix(fresh, body, 3);
  const finished = fresh.doc();
  await fresh.editor.createFixed300();
  assert.deepEqual(fresh.doc(), finished);
  assert.equal(fresh.state.serial, 3);
});

test('HTML whitespace normalization during the section transaction moves the new image without duplicating it', { skip: !dependencies }, async t => {
  const save = headingSaveFixture(t);
  const r = await creatorRuntime(t, ['あい', headingWithSpaces, 'りん'], { editorSchema: save.schema });
  save.onDispatch(r, save.roundTrip);
  await r.editor.createFixed300(historyOptions);
  const run = r.editor.readRun();
  assert.equal(run?.stage, 'images_ready', r.state.statuses.at(-1)?.text);
  const actual = headingEntries(r);
  assert.equal(actual[1].node.textContent, save.roundTrip(headingWithSpaces));
  assert.equal(run.rows[1].creator, headingWithSpaces);
  assert.equal(run.presentationPositions[run.rows[1].url], actual[1].pos + actual[1].node.nodeSize);
  assertDraftPrefix(r, r.doc().content, 3);
});

test('v2.9.74 uploaded section survives a shortened earlier heading on reload without sending either image again', { skip: !dependencies || !release274 }, async t => {
  const first = 'あい  |  旅';
  const save = headingSaveFixture(t);
  const r = await creatorRuntime(t, [first, headingWithSpaces, 'りん'], { moduleCode: release274, editorSchema: save.schema });
  save.onDispatch(r, text => text === headingWithSpaces ? save.roundTrip(text) : text);
  await r.editor.createFixed300(historyOptions);
  const journal = r.editor.readRun();
  assert.equal(journal?.items?.length, 1, r.state.statuses.at(-1)?.text);
  assert.equal(journal.pendingCreatorIndex.id, 'generated-2');
  assert.equal(r.state.serial, 2);
  assert.equal(journal.pendingCreatorIndex.pos, headingEntries(r)[1].pos);
  r.view.dispatch(save.rewrite(r.view.state, save.roundTrip));
  assert.equal(headingEntries(r)[1].pos, journal.pendingCreatorIndex.pos - 2);
  const body = r.doc().content;
  const fresh = await r.reload({ moduleCode: readFileSync(scriptPath, 'utf8') });
  t.after(() => fresh.close());
  save.onDispatch(fresh, save.roundTrip);
  await fresh.editor.createFixed300();
  assertDraftPrefix(fresh, body, 3);
});

test('native heading levels and HTML spacing preserve names while real edits hold the original draft', { skip: !dependencies }, async t => {
  const save = headingSaveFixture(t);
  const r = await creatorRuntime(t, [headingWithSpaces, 'りん'], { editorSchema: save.schema });
  save.onDispatch(r, text => text);
  r.state.pauseAt = 1;
  await r.editor.createFixed300(historyOptions);
  assert.equal(r.editor.readRun()?.items?.length, 1, r.state.statuses.at(-1)?.text);
  const freshDoc = r.doc(), original = headingEntries(r)[0];
  for (const [description, level, name, error] of [
    ['fullwidth glyph replaced', 2, headingWithSpaces.replace('Ｓ', 'S'), /見出し|掲載名/],
    ['separator removed', 2, headingWithSpaces.replace('|', ''), /見出し|掲載名/],
    ['fullwidth ideographic space inserted', 2, headingWithSpaces.replace('|', '　|'), /見出し|掲載名/],
    ['heading downgraded', 3, headingWithSpaces, /見出し/],
  ]) {
    const current = r.view.state.doc.nodeAt(original.pos);
    r.view.dispatch(r.view.state.tr.replaceWith(original.pos, original.pos + current.nodeSize,
      current.type.create({ level }, r.schema.text(name))));
    const modified = r.doc();
    await r.editor.createFixed300();
    assert.equal(r.state.statuses.at(-1)?.bad, true, description);
    assert.match(r.state.statuses.at(-1).text, error, description);
    assert.deepEqual(r.doc(), modified, description);
    assert.equal(r.editor.readRun()?.items?.length, 1, r.state.statuses.at(-1)?.text);
    assert.equal(r.state.serial, 1);
  }
  const current = r.view.state.doc.nodeAt(original.pos);
  const shown = save.roundTrip(headingWithSpaces).replaceAll(' ', '\u00a0');
  r.view.dispatch(r.view.state.tr.replaceWith(original.pos, original.pos + current.nodeSize,
    current.type.create({ level: '2' }, r.schema.text(shown))));
  const before = r.doc().content;
  assert.deepEqual(before.filter(node => node.type === 'image'), freshDoc.content.filter(node => node.type === 'image'));
  await r.editor.createFixed300();
  assertDraftPrefix(r, before, 2);
  assert.equal(headingEntries(r)[0].node.textContent, shown);
});
