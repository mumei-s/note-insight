import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { dependencies, runtime } from './fixtures/profile-card-quality-runtime.mjs';

const path = 'public/note-profile-card-likes300-fix-v220.user.js';
const current = readFileSync(path, 'utf8');
function releasedScript(commit) {
  try {
    return execFileSync('git', ['show', commit + ':' + path], {
      encoding: 'utf8', maxBuffer: 3_000_000, stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch { return null; }
}
const release276 = releasedScript('3e843245d31a997da0dc0b612596a823838d70b7');
const release277 = releasedScript('7fd98def4689768d2650a79e51aa8e0fadf78337');
const period = { fromDate: '2026-11-24', toDate: '2026-11-25', articleKey: '', timezone: 'Asia/Tokyo' };
const manualKey = 'emboriginal';
const isGenerated = node => node.type === 'embed' && node.attrs.embeddedContentKey !== manualKey;
const generated = doc => doc.content.filter(isGenerated);
const outsideCards = doc => doc.content.filter(node => !isGenerated(node));

async function draft(t, moduleCode, count = 4, { rawLink, editorSchema } = {}) {
  const r = await runtime({ moduleCode, count, editorSchema, requestMutator(url, payload) {
    const match = new URL(url).pathname.match(/\/creators\/quality_person_(\d+)$/);
    if (match) {
      payload.data.creator.nickname = 'あお' + match[1].padStart(2, '0');
      payload.data.creator.profile = '今朝の空の写真です。';
    }
    return payload;
  } });
  t.after(() => r.close());
  const original = r.schema.nodes.embed.create({
    embeddedContentKey: manualKey, src: 'https://note.com/original/n/nffffffffffff', htmlForEmbed: '<div class="note-embed"></div>',
  });
  const authored = [original, r.para('著者が残した終わりの文章')];
  if (rawLink) authored.push(r.para(rawLink));
  r.view.dispatch(r.view.state.tr.insert(r.view.state.doc.content.size, authored));
  const people = r.people.slice(0, count).map(person => ({ ...person, likedAt: '2026-11-24T04:00:00Z', likedArticleKey: 'n123456789abc' }));
  const bridge = { creatorIndex: true, scope: 'filtered-likes', choice: 'latest', historyFilter: period, at: 1760, people };
  const prep = r.page.__MUMEI_PROFILE_CARD_PREP_STORE__;
  prep.write({ creatorIndex: true, creatorIndexBridge: bridge, historyFilter: period, choice: 'latest' });
  await prep.flush();
  await r.editor.createFixed300({ creatorIndex: true, mode: 'all', count: 0, target: Infinity, choice: 'latest', historyFilter: period });
  const run = r.editor.readRun();
  assert.equal(run?.stage, 'images_ready', r.state.statuses.at(-1)?.text);
  assert.equal(run.items.length, count);
  return r;
}

function afterVerifiedCard(r, count, action) {
  const store = r.page.__MUMEI_PROFILE_CARD_RUN_STORE__;
  const flush = store.flush.bind(store);
  store.flush = async () => {
    const result = await flush();
    const run = store.read();
    if (run?.stage === 'cards_building' && !run.pendingCard && run.cardKeys.length === count) {
      store.flush = flush;
      action();
    }
    return result;
  };
}

function watchNativeCards(r, stopAfter = 0, onConvert = () => {}) {
  const documents = [r.doc()];
  r.c.cardWasConverted = () => { documents.push(r.doc()); onConvert(documents.length - 1); };
  if (stopAfter) afterVerifiedCard(r, stopAfter, () => { throw Error('fixture interrupted between native cards'); });
  r.core.patch(`
    const nativeFactory = noteUrlCommandFactory;
    noteUrlCommandFactory = () => (url, onError) => {
      const convert = nativeFactory()(url, onError);
      return (state, dispatch, view) => convert(state, (...args) => {
        dispatch(...args); cardWasConverted();
      }, view);
    };
  `);
  return documents;
}

async function beginCards(r) {
  const doc = r.view.state.doc;
  // The note editor's tap selected the boundary immediately after the first
  // authored paragraph. The reload fixture deliberately puts the cursor elsewhere.
  await r.core.createCardsAtTap({ clickedAnchor: { view: r.view, doc, pos: doc.firstChild.nodeSize } });
}

for (const damage of ['wrong link', 'changed order', 'missing divider']) {
  test('the save check refuses ' + damage + ' in the real body even with a complete local card journal', { skip: !dependencies }, async t => {
    const r = await draft(t, current, 2);
    r.c.damageCardDraft = view => {
      const cards = [], rules = [];
      view.state.doc.forEach((node, pos) => {
        if (node.type.name === 'embed' && node.attrs.embeddedContentKey !== manualKey) cards.push({ node, pos });
        if (node.type.name === 'horizontal_rule') rules.push({ node, pos });
      });
      const [first, second] = cards;
      if (damage === 'wrong link') {
        view.dispatch(view.state.tr.setNodeMarkup(first.pos, undefined, { ...first.node.attrs, src: 'https://note.com/other/n/n000000000000' }));
      } else if (damage === 'changed order') {
        view.dispatch(view.state.tr.replaceWith(first.pos, second.pos + second.node.nodeSize, [second.node, first.node]));
      } else {
        const last = rules.at(-1);
        view.dispatch(view.state.tr.delete(last.pos, last.pos + last.node.nodeSize));
      }
    };
    r.core.patch(`const realPrefixSave = saveCreatorCardPrefix;
      saveCreatorCardPrefix = (view, run, count, label) => {
        if (count === 2) damageCardDraft(view);
        return realPrefixSave(view, run, count, label);
      };`);
    await beginCards(r);
    const run = r.core.readRun();
    assert.equal(run.cardKeys.length, 2);
    assert.equal(run.creatorIndexCardSaved.count, 1);
    assert.notEqual(run.stage, 'complete');
    assert.match(r.state.statuses.at(-1).text, /検閲|区切り線/);
  });
}

async function reopen(t, r, noteSavedDocument, moduleCode = current) {
  const doc = r.schema.nodeFromJSON(noteSavedDocument);
  r.view.state = dependencies.EditorState.create({ schema: r.schema, doc, selection: dependencies.TextSelection.create(doc, 1) });
  const fresh = await r.reload({ moduleCode });
  t.after(() => fresh.close());
  return fresh;
}

function completed(r, originalBody, retained = []) {
  const run = r.editor.readRun();
  assert.equal(run.stage, 'complete', r.state.statuses.at(-1)?.text);
  const cards = generated(r.doc());
  const urls = Array.from(run.rows, row => row.url);
  assert.deepEqual(cards.map(node => node.attrs.src), urls);
  assert.deepEqual(Array.from(run.cardKeys, rec => rec.url), urls, 'journal contains exactly the live row records');
  assert.deepEqual(Array.from(run.cardKeys, rec => rec.key), cards.map(node => node.attrs.embeddedContentKey));
  assert.deepEqual(cards.slice(0, retained.length), retained);
  assert.deepEqual(outsideCards(r.doc()), originalBody, 'preserve the whole authored draft and creator sections');
  assert.equal(r.doc().content[0].content[0].text, '元の文章です。');
  assert.deepEqual(r.doc().content.slice(1, 1 + cards.length), cards, 'preserve the selected insertion boundary');
  assert.equal(r.state.serial, urls.length, 'no more creator images uploaded in the card phase');
}

test('v2.9.76 journal ahead of the reopened note keeps the surviving native card and rebuilds just the missing suffix', { skip: !dependencies || !release276 }, async t => {
  const old = await draft(t, release276);
  const docs = watchNativeCards(old, 3);
  await beginCards(old);
  assert.match(old.state.statuses.at(-1).text, /fixture interrupted/);
  assert.equal(old.editor.readRun().cardKeys.length, 3);
  const saved = docs[1], previous = generated(saved);
  const fresh = await reopen(t, old, saved);
  await fresh.core.createCardsAtTap({ resume: true });
  completed(fresh, outsideCards(docs[0]), previous);
  const urls = Array.from(fresh.editor.readRun().rows, row => row.url);
  assert.deepEqual(fresh.state.nativeCardRequests.slice(3), urls.slice(1), 'no second submission for the saved first card');
  const done = fresh.doc(), requests = [...fresh.state.nativeCardRequests];
  await fresh.core.createCardsAtTap({ resume: true });
  assert.deepEqual(fresh.doc(), done);
  assert.deepEqual(fresh.state.nativeCardRequests, requests);
});

test('confirmed native card receipts restore discarded cards without another submission or image upload', { skip: !dependencies }, async t => {
  const r = await draft(t, current);
  const docs = watchNativeCards(r, 3);
  await beginCards(r);
  assert.match(r.state.statuses.at(-1).text, /fixture interrupted/);
  const partial = r.editor.readRun();
  assert.equal(partial.creatorIndexCardSaved.count, 1);
  assert.equal(partial.cardKeys[0].nativeNode, undefined, 'note already returned this exact key');
  assert.equal(partial.cardKeys[0].nodeId, generated(docs[1])[0].attrs.id || '');
  assert.equal(partial.cardKeys[0].proof, 'draft-readback-v1');
  assert.deepEqual(Array.from(partial.cardKeys.slice(1), rec => JSON.parse(JSON.stringify(rec.nativeNode))), generated(docs[3]).slice(1),
    'the unsaved tail retains the original native nodes');
  const fresh = await reopen(t, r, docs[1]);
  await fresh.core.createCardsAtTap({ resume: true });
  completed(fresh, outsideCards(docs[0]), generated(docs[3]));
  assert.deepEqual(fresh.state.nativeCardRequests, Array.from(fresh.editor.readRun().rows, row => row.url));
  assert.ok(fresh.editor.readRun().cardKeys.every(rec => rec.proof === 'draft-readback-v1' && !rec.nativeNode));
});

test('a missing interior card never advances the checkpoint or consumes authored prose on resume', { skip: !dependencies }, async t => {
  const r = await draft(t, current);
  const docs = watchNativeCards(r, 3);
  await beginCards(r);
  assert.equal(r.editor.readRun().cardKeys.length, 3);
  const edited = structuredClone(docs[3]), second = generated(edited)[1];
  edited.content.splice(edited.content.indexOf(second), 1, r.para('ここには自分で文章を書いた').toJSON());
  const fresh = await reopen(t, r, edited);
  const keys = Array.from(fresh.editor.readRun().cardKeys, rec => rec.key);
  await fresh.core.createCardsAtTap({ resume: true });
  assert.equal(fresh.state.statuses.at(-1).bad, true);
  assert.notEqual(fresh.editor.readRun().stage, 'complete');
  assert.deepEqual(fresh.doc(), edited);
  assert.deepEqual(Array.from(fresh.editor.readRun().cardKeys, rec => rec.key), keys);
  assert.equal(fresh.state.nativeCardRequests.length, 3);
});

const savedDraftUrl = 'https://note.com/api/v3/notes/naaaaaaaaaaaa?draft=true';
const readOptions = { credentials: 'include', cache: 'no-store' };
const stored = async r => (await (await r.page.fetch(savedDraftUrl, readOptions)).json()).data.body;

test('an accepted native save with no cards stored on note stays pending; resume saves the same card in place', { skip: !dependencies }, async t => {
  const r = await draft(t, current, 3);
  const original = outsideCards(r.doc());
  const persistedBeforeCards = await stored(r);
  const persist = r.page.noteEditor.registerNoteDraft;
  let saves = 0;
  r.page.noteEditor.registerNoteDraft = () => { saves++; return { result: true }; };
  await beginCards(r);
  assert.equal(saves, 1);
  assert.equal(await stored(r), persistedBeforeCards, 'the simulated server never received the cards');
  const failed = r.editor.readRun();
  assert.equal(failed.stage, 'cards_building');
  assert.equal(failed.draftSaveState, 'pending');
  assert.equal(failed.creatorIndexCardSaved?.count ?? 0, 0);
  assert.equal(failed.cardKeys.length, 1, 'the local conversion still has its own distinct receipt');
  const first = generated(r.doc())[0];
  assert.equal(failed.cardKeys[0].key, first.attrs.embeddedContentKey);
  r.page.noteEditor.registerNoteDraft = persist;
  await r.core.createCardsAtTap({ resume: true });
  completed(r, original, [first]);
  const savedBody = await stored(r);
  for (const record of r.editor.readRun().cardKeys) assert.ok(savedBody.includes('embedded-content-key="' + record.key + '"'));
  assert.equal(r.state.nativeCardRequests.length, 3);
});

for (const invalid of ['another draft', 'wrong source', 'wrong order', 'HTTP 403']) {
  test('server readback cannot confirm ' + invalid + ' as the final saved card batch', { skip: !dependencies }, async t => {
    const r = await draft(t, current, 2);
    const fetch = r.page.fetch.bind(r.page);
    r.page.fetch = async (...args) => {
      const response = await fetch(...args);
      if (generated(r.doc()).length !== 2) return response;
      if (invalid === 'HTTP 403') return { ok: false, status: 403, json: async () => ({ error: 'no access' }) };
      const payload = await response.json();
      if (invalid === 'another draft') payload.data.key = 'nffffffffffff';
      else {
        const template = r.c.document.createElement('template');
        template.innerHTML = payload.data.body;
        const cards = [...template.content.querySelectorAll('figure[embedded-content-key]')].filter(el => el.getAttribute('embedded-content-key') !== manualKey);
        assert.equal(cards.length, 2);
        if (invalid === 'wrong source') {
          cards[1].setAttribute('data-src', 'https://note.com/other/n/n000000000012');
          cards[1].setAttribute('data-identifier', 'n000000000012');
        } else cards[0].before(cards[1]);
        payload.data.body = template.innerHTML;
      }
      return { ...response, json: async () => payload };
    };
    await beginCards(r);
    const run = r.editor.readRun();
    assert.equal(run.stage, 'cards_building', r.state.statuses.at(-1)?.text);
    assert.equal(run.draftSaveState, 'pending');
    assert.equal(run.creatorIndexCardSaved?.count, 1);
    assert.equal(generated(r.doc()).length, 2, 'retain both native cards in the editor for recovery');
    assert.equal(r.state.nativeCardRequests.length, 2);
  });
}

test('upgrading a partially pasted v2.9.77 draft verifies the surviving prefix before requesting another card', { skip: !dependencies || !release277 }, async t => {
  const old = await draft(t, release277, 4);
  const snapshots = watchNativeCards(old, 2);
  await beginCards(old);
  const saved = old.editor.readRun().creatorIndexCardSaved;
  assert.equal(saved.count, 1);
  assert.equal(saved.proof, undefined);
  const r = await reopen(t, old, snapshots[2]);
  const reads = [], fetch = r.page.fetch.bind(r.page);
  r.page.fetch = (...args) => {
    reads.push(r.state.nativeCardRequests.length);
    return fetch(...args);
  };
  await r.core.createCardsAtTap({ resume: true });
  completed(r, outsideCards(snapshots[0]), generated(snapshots[2]));
  assert.equal(reads[0], 2, 'before the third native conversion, independently read back the two surviving cards');
  assert.equal(r.editor.readRun().creatorIndexCardSaved.proof, 'draft-readback-v1');
});

test('a long notification run saves verified native cards at the first checkpoint and periodically before completion', { skip: !dependencies }, async t => {
  const r = await draft(t, current, 12);
  const before = outsideCards(r.doc()), saves = [];
  const persist = r.page.noteEditor.registerNoteDraft;
  r.page.noteEditor.registerNoteDraft = () => {
    const cards = generated(r.doc()), run = r.editor.readRun();
    assert.equal(run.pendingCard, null);
    assert.deepEqual(cards.map(node => node.attrs.embeddedContentKey), Array.from(run.cardKeys, rec => rec.key));
    saves.push(cards.length);
    return persist('manual');
  };
  await beginCards(r);
  completed(r, before);
  assert.equal(saves[0], 1);
  assert.ok(saves.some(n => n >= 2 && n < 12), 'another checked prefix was saved while cards were still being pasted');
  assert.equal(saves.at(-1), 12);
});

test('another native card with the same URL cannot take over the missing published receipt', { skip: !dependencies }, async t => {
  const r = await draft(t, current);
  const docs = watchNativeCards(r, 3);
  await beginCards(r);
  const edited = structuredClone(docs[2]);
  generated(edited)[1].attrs.embeddedContentKey = 'embpersonallyadded';
  const fresh = await reopen(t, r, edited);
  await fresh.core.createCardsAtTap({ resume: true });
  assert.equal(fresh.state.statuses.at(-1).bad, true);
  assert.notEqual(fresh.editor.readRun().stage, 'complete');
  assert.deepEqual(fresh.doc(), edited);
  assert.equal(fresh.state.nativeCardRequests.length, 3);
});

test('when the page backgrounds or a minute elapses, the next verified card is saved without another tap', { skip: !dependencies }, async t => {
  const r = await draft(t, current, 7);
  const saves = [];
  const persist = r.page.noteEditor.registerNoteDraft;
  r.page.noteEditor.registerNoteDraft = () => {
    assert.equal(r.editor.readRun().pendingCard, null);
    saves.push(generated(r.doc()).length);
    return persist('manual');
  };
  const visibility = new EventTarget();
  r.c.document.addEventListener = visibility.addEventListener.bind(visibility);
  r.c.document.removeEventListener = visibility.removeEventListener.bind(visibility);
  const setHidden = hidden => {
    r.c.document.hidden = hidden;
    r.c.document.visibilityState = hidden ? 'hidden' : 'visible';
    visibility.dispatchEvent(new Event('visibilitychange'));
  };
  let wasHidden = false;
  r.c.returnToForeground = () => {
    wasHidden = true;
    assert.equal(r.state.nativeCardRequests.length, 3, 'no native submission while hidden');
    assert.ok(saves.includes(3));
    setHidden(false);
  };
  r.core.patch(`
    const waitBeforeReturning = sleep;
    sleep = async ms => {
      if (document.hidden && ms === 250) returnToForeground();
      return waitBeforeReturning(ms);
    };`);
  watchNativeCards(r, 0, count => {
    assert.notEqual(r.c.document.hidden, true, 'conversions only in the visible editor');
    if (count === 3) setHidden(true);
    if (count === 5) r.state.clock += 61000;
  });
  await beginCards(r);
  assert.equal(r.editor.readRun().stage, 'complete', r.state.statuses.at(-1)?.text);
  assert.equal(wasHidden, true);
  assert.ok(saves.includes(3), `verified hidden card missing from saves ${saves}`);
  assert.ok(saves.includes(5), `timed checkpoint missing from saves ${saves}`);
  assert.ok(r.state.waits.every(ms => ms < 60000), 'elapsed active work triggers a save without a fixed one-minute rest');
  assert.equal(saves.at(-1), 7);
});

test('switching drafts between verified cards cannot convert another URL or save the other draft', { skip: !dependencies }, async t => {
  const r = await draft(t, current);
  const originalPath = r.page.location.pathname;
  const otherDoc = r.schema.nodes.doc.create(null, [r.para('別の下書きにしかない本文')]);
  let switched = false, foreignSaves = 0;
  r.page.noteEditor.registerNoteDraft = () => {
    if (r.page.location.pathname !== originalPath) foreignSaves++;
    return true;
  };
  afterVerifiedCard(r, 1, () => {
    switched = true;
    r.page.location.pathname = '/notes/nbbbbbbbbbbbb/edit';
    r.view.state = dependencies.EditorState.create({ schema: r.schema, doc: otherDoc });
  });
  await beginCards(r);
  assert.equal(switched, true);
  assert.deepEqual(r.doc(), JSON.parse(JSON.stringify(otherDoc.toJSON())));
  assert.equal(r.state.nativeCardRequests.length, 1);
  assert.equal(foreignSaves, 0);
  assert.equal(r.editor.readRun(), null);
  r.page.location.pathname = originalPath;
  assert.equal(r.editor.readRun().cardKeys.length, 1);
});

test('an interrupt after native dispatch adopts only the received second card and never retransmits it', { skip: !dependencies }, async t => {
  const r = await draft(t, current);
  const docs = watchNativeCards(r, 0, count => {
    if (count === 2) throw Error('fixture interrupted after the native transaction was applied');
  });
  await beginCards(r);
  const interrupted = r.editor.readRun(), receipt = generated(docs[2])[1].attrs.embeddedContentKey;
  assert.equal(interrupted.cardKeys.length, 1);
  assert.equal(interrupted.pendingCard?.receiptKey, receipt);
  assert.equal(r.state.nativeCardRequests.length, 2);
  const fresh = await reopen(t, r, docs[2]);
  await fresh.core.createCardsAtTap({ resume: true });
  completed(fresh, outsideCards(docs[0]), generated(docs[2]));
  assert.equal(fresh.editor.readRun().pendingCard, null);
  assert.deepEqual(fresh.state.nativeCardRequests, Array.from(fresh.editor.readRun().rows, row => row.url));
});

test('an ambiguous native conversion with a remaining URL retains the exact paragraph and sends nothing else on reload', { skip: !dependencies }, async t => {
  const r = await draft(t, current);
  const target = r.editor.readRun().rows[1].url;
  r.c.stopAtUrl = target;
  r.core.patch(`
    const convertNormally = noteUrlCommandFactory;
    noteUrlCommandFactory = () => (url, onError) => url === stopAtUrl
      ? () => { state.nativeCardRequests.push(url); throw Error('native connection interrupted before receipt'); }
      : convertNormally()(url, onError);
  `);
  await beginCards(r);
  const interrupted = r.editor.readRun();
  assert.equal(interrupted.pendingCard.url, target);
  assert.ok(!interrupted.pendingCard.receiptKey);
  assert.equal(interrupted.cardKeys.length, 1);
  const before = r.doc(), requests = [...r.state.nativeCardRequests];
  assert.equal(before.content.filter(node => node.type === 'paragraph' && node.content?.[0].text === target).length, 1);
  const fresh = await reopen(t, r, before);
  await fresh.core.createCardsAtTap({ resume: true });
  assert.equal(fresh.state.statuses.at(-1).bad, true);
  assert.deepEqual(fresh.doc(), before);
  assert.deepEqual(fresh.state.nativeCardRequests, requests);
  assert.equal(fresh.editor.readRun().pendingCard.url, target);
});

test('a bare article URL authored elsewhere before creating images survives normal card creation', { skip: !dependencies }, async t => {
  const rawLink = 'https://note.com/quality_person_1/n/n000000000002';
  const r = await draft(t, current, 4, { rawLink });
  const original = r.doc();
  assert.equal(original.content.filter(node => node.type === 'paragraph' && node.content?.[0].text === rawLink).length, 1);
  await beginCards(r);
  completed(r, outsideCards(original));
});

function noteIdSchema() {
  const id = { default: null }, align = { default: null }, text = { default: '' };
  return new dependencies.Schema({ nodes: {
    doc: { content: 'block+' }, text: { group: 'inline' },
    paragraph: { content: 'inline*', group: 'block', attrs: { id, align } },
    heading: { content: 'inline*', group: 'block', attrs: { id, align, level: { default: 2 } } },
    image: { content: 'inline*', group: 'block', attrs: { id, src: text, link: text } },
    embed: { atom: true, group: 'block', attrs: { id, embeddedContentKey: text, src: text, htmlForEmbed: text } },
    horizontalRule: { group: 'block', attrs: { id }, toDOM: node => ['hr', { id: node.attrs.id }] },
  }, marks: { strong: {} } });
}

for (const mutation of ['assign native IDs', 'change paragraph alignment', 'assign duplicate IDs']) {
  test('native save may only fill missing block IDs: ' + mutation, { skip: !dependencies }, async t => {
    const r = await draft(t, current, 3, { editorSchema: noteIdSchema() });
    const original = outsideCards(r.doc());
    let serial = 0, changed = false;
    const persist = r.page.noteEditor.registerNoteDraft;
    r.page.noteEditor.registerNoteDraft = () => {
      const tr = r.view.state.tr;
      r.view.state.doc.forEach((node, pos) => {
        if (node.attrs.id) return;
        const id = '00000000-0000-4000-8000-' + String(mutation === 'assign duplicate IDs' ? 1 : ++serial).padStart(12, '0');
        const attrs = { ...node.attrs, id };
        if (!changed && mutation === 'change paragraph alignment' && node.type.name === 'paragraph') {
          attrs.align = 'right';
          changed = true;
        }
        tr.setNodeMarkup(pos, undefined, attrs);
      });
      if (tr.steps.length) r.view.dispatch(tr);
      return persist('manual');
    };
    await beginCards(r);
    const run = r.editor.readRun();
    if (mutation === 'assign native IDs') {
      assert.ok(serial > 3);
      assert.equal(run.stage, 'complete', r.state.statuses.at(-1)?.text);
      assert.equal(run.creatorIndexCardSaved.count, 3);
      const body = outsideCards(r.doc());
      const beforeIdsWereAssigned = body.map((node, i) => original[i].attrs.id ? node : {
        ...node, attrs: { ...node.attrs, id: null },
      });
      assert.deepEqual(beforeIdsWereAssigned, original);
      completed(r, body);
    } else {
      assert.equal(r.state.statuses.at(-1)?.bad, true, r.state.statuses.at(-1)?.text);
      assert.notEqual(run.stage, 'complete');
      assert.equal(run.creatorIndexCardSaved?.count ?? 0, 0);
      assert.equal(r.state.nativeCardRequests.length, 1);
      assert.equal(generated(r.doc()).length, 1);
      if (mutation === 'change paragraph alignment') assert.equal(r.view.state.doc.firstChild.attrs.align, 'right');
      else assert.equal(r.view.state.doc.firstChild.attrs.id, r.view.state.doc.child(1).attrs.id);
    }
  });
}

const skipLegacyCards = !dependencies || !release276 || !release277 ? 'Requires the v2.9.76 and v2.9.77 releases and ProseMirror fixtures' : false;

async function legacyCardStop(t, partial = false) {
  // Both attempts use the released v2.9.76. Note first reopens at one saved
  // card while the userscript still remembers three acknowledged conversions.
  const original = await draft(t, release276);
  const docs = watchNativeCards(original, 3);
  await beginCards(original);
  assert.equal(original.editor.readRun().cardKeys.length, 3);
  const retry = await reopen(t, original, docs[1], release276);
  if (partial) watchNativeCards(retry, 5);
  await retry.core.createCardsAtTap({ resume: true });
  const run = retry.editor.readRun(), urls = Array.from(run.rows, row => row.url);
  const oldSequence = [urls[0], urls[1], urls[2], urls[1], urls[2], ...(partial ? [] : [urls[3]])];
  assert.deepEqual(Array.from(run.cardKeys, record => record.url), oldSequence);
  assert.equal(run.stage, partial ? 'cards_building' : 'complete');
  const body = retry.doc();
  assert.deepEqual(generated(body).map(node => node.attrs.src), urls.slice(0, partial ? 3 : 4));
  const held = await reopen(t, retry, body, release277);
  await held.core.createCardsAtTap({ resume: true });
  assert.match(held.state.statuses.at(-1)?.text, /通知カードの再開：作成記録と掲載順が一致しません/);
  assert.deepEqual(held.doc(), body);
  assert.equal(held.state.nativeCardRequests.length, oldSequence.length);
  return { held, body, originalBody: outsideCards(docs[0]) };
}

for (const partial of [false, true]) {
  test('a genuine v2.9.76 journal blocked by v2.9.77 resumes from its ' + (partial ? 'partial' : 'complete') + ' live prefix', { skip: skipLegacyCards }, async t => {
    const { held, body, originalBody } = await legacyCardStop(t, partial);
    const before = [...held.state.nativeCardRequests], cards = generated(body);
    const candidate = await reopen(t, held, body);
    await candidate.core.createCardsAtTap({ resume: true });
    completed(candidate, originalBody, cards);
    assert.notEqual(candidate.state.statuses.at(-1)?.bad, true);
    const finalUrl = candidate.editor.readRun().rows[3].url;
    assert.deepEqual(candidate.state.nativeCardRequests.slice(before.length), partial ? [finalUrl] : []);
    if (!partial) assert.deepEqual(candidate.doc(), body, 'the complete note needs only a journal repair');
    const requests = [...candidate.state.nativeCardRequests], done = candidate.doc();
    const again = await reopen(t, candidate, done);
    await again.core.createCardsAtTap({ resume: true });
    completed(again, originalBody, generated(done));
    assert.deepEqual(again.doc(), done);
    assert.deepEqual(again.state.nativeCardRequests, requests);
  });
}

test('out-of-order legacy records may be sorted only by verified live card keys and article URLs', { skip: skipLegacyCards }, async t => {
  const { held, body, originalBody } = await legacyCardStop(t);
  const stale = held.editor.readRun();
  const records = generated(body).map(node => stale.cardKeys.find(record => record.key === node.attrs.embeddedContentKey));
  const shuffled = [records[2], records[0], records[3], records[1]];
  held.editor.writeRun({ ...stale, cardKeys: shuffled });
  const candidate = await reopen(t, held, body);
  const before = [...candidate.state.nativeCardRequests];
  await candidate.core.createCardsAtTap({ resume: true });
  completed(candidate, originalBody, generated(body));
  assert.notEqual(candidate.state.statuses.at(-1)?.bad, true);
  assert.deepEqual(candidate.doc(), body);
  assert.deepEqual(candidate.state.nativeCardRequests, before);
});

for (const damage of ['unknown native key', 'foreign target of a stale key', 'reordered live cards', 'two visible native keys for one article']) {
  test('legacy journal repair preserves the draft and holds on ' + damage, { skip: skipLegacyCards }, async t => {
    const { held, body } = await legacyCardStop(t, true);
    const edited = structuredClone(body), cards = generated(edited), journal = held.editor.readRun();
    const oldSecond = journal.cardKeys[1];
    assert.equal(oldSecond.url, cards[1].attrs.src);
    assert.notEqual(oldSecond.key, cards[1].attrs.embeddedContentKey);
    if (damage === 'unknown native key') {
      cards[1].attrs.embeddedContentKey = 'embmanuallyrecreated';
    } else if (damage === 'foreign target of a stale key') {
      edited.content.push({ type: 'embed', attrs: { ...cards[1].attrs, embeddedContentKey: oldSecond.key, src: 'https://note.com/another/n/nffffffffffff' } });
    } else if (damage === 'reordered live cards') {
      const pos = edited.content.indexOf(cards[1]);
      edited.content.splice(pos, 2, cards[2], cards[1]);
    } else {
      const duplicate = { type: 'embed', attrs: { ...cards[1].attrs, embeddedContentKey: oldSecond.key } };
      edited.content.splice(edited.content.indexOf(cards[1]), 0, duplicate);
    }
    const candidate = await reopen(t, held, edited);
    const before = [...candidate.state.nativeCardRequests], keys = JSON.parse(JSON.stringify(journal.cardKeys));
    await candidate.core.createCardsAtTap({ resume: true });
    assert.equal(candidate.state.statuses.at(-1)?.bad, true);
    assert.deepEqual(candidate.doc(), edited, 'no change to any user-authored or generated block');
    assert.deepEqual(JSON.parse(JSON.stringify(candidate.editor.readRun().cardKeys)), keys, 'no partial repair');
    assert.deepEqual(candidate.state.nativeCardRequests, before);
  });
}

test('native note embed URLs retain their exact keys and DOM when a complete legacy journal is repaired', { skip: skipLegacyCards }, async t => {
  const { held, body } = await legacyCardStop(t);
  const restored = structuredClone(body), cards = generated(restored);
  for (const card of cards) {
    const articleKey = new URL(card.attrs.src).pathname.split('/').at(-1);
    card.attrs.src = 'https://note.com/embed/notes/' + articleKey;
  }
  const candidate = await reopen(t, held, restored), requests = [...candidate.state.nativeCardRequests];
  await candidate.core.createCardsAtTap({ resume: true });
  const run = candidate.editor.readRun();
  assert.notEqual(candidate.state.statuses.at(-1)?.bad, true, candidate.state.statuses.at(-1)?.text);
  assert.equal(run.stage, 'complete');
  assert.deepEqual(Array.from(run.cardKeys, rec => rec.key), cards.map(card => card.attrs.embeddedContentKey));
  assert.deepEqual(Array.from(run.cardKeys, rec => rec.url), Array.from(run.rows, row => row.url));
  assert.deepEqual(candidate.doc(), restored);
  assert.deepEqual(candidate.state.nativeCardRequests, requests);
});

test('a confirmed receipt for the older duplicate cannot be silently replaced by its newer live key', { skip: skipLegacyCards }, async t => {
  const { held, body } = await legacyCardStop(t, true);
  const old = held.editor.readRun(), acknowledged = { count: 2, key: old.cardKeys[1].key, at: old.updatedAt };
  assert.notEqual(acknowledged.key, generated(body)[1].attrs.embeddedContentKey);
  held.editor.writeRun({ ...old, creatorIndexCardSaved: acknowledged });
  const candidate = await reopen(t, held, body), before = [...candidate.state.nativeCardRequests];
  await candidate.core.createCardsAtTap({ resume: true });
  assert.equal(candidate.state.statuses.at(-1)?.bad, true);
  const run = candidate.editor.readRun();
  assert.deepEqual(Array.from(run.cardKeys, rec => rec.key), Array.from(old.cardKeys, rec => rec.key));
  assert.deepEqual(JSON.parse(JSON.stringify(run.creatorIndexCardSaved)), acknowledged);
  assert.deepEqual(candidate.doc(), body);
  assert.deepEqual(candidate.state.nativeCardRequests, before);
});

test('all former v2.9.76 cards absent requires a fresh card placement and respects the chosen authored boundary', { skip: skipLegacyCards }, async t => {
  const { held, body } = await legacyCardStop(t);
  const imageDraft = { ...body, content: outsideCards(body) };
  const candidate = await reopen(t, held, imageDraft);
  const before = [...candidate.state.nativeCardRequests];
  await candidate.core.createCardsAtTap({ resume: true });
  assert.equal(candidate.state.statuses.at(-1)?.bad, true, 'automatic resume has no fresh placement');
  assert.deepEqual(candidate.doc(), imageDraft);
  assert.deepEqual(candidate.state.nativeCardRequests, before);

  const view = candidate.view, doc = view.state.doc, tail = '著者が残した終わりの文章';
  let pos = null;
  doc.forEach((node, at) => { if (node.textContent === tail) pos = at; });
  const index = imageDraft.content.findIndex(node => node.content?.[0]?.text === tail);
  assert.ok(pos > doc.firstChild.nodeSize && index > 1, 'test a new boundary other than the old card anchor');
  await candidate.core.createCardsAtTap({ clickedAnchor: { view, doc, pos } });
  const run = candidate.editor.readRun(), result = candidate.doc(), cards = generated(result);
  assert.notEqual(candidate.state.statuses.at(-1)?.bad, true, candidate.state.statuses.at(-1)?.text);
  assert.equal(run.stage, 'complete');
  assert.deepEqual(candidate.state.nativeCardRequests.slice(before.length), Array.from(run.rows, row => row.url));
  assert.deepEqual(cards.map(node => node.attrs.src), Array.from(run.rows, row => row.url));
  assert.deepEqual(Array.from(run.cardKeys, rec => rec.key), cards.map(node => node.attrs.embeddedContentKey));
  assert.deepEqual(result.content.slice(index, index + cards.length), cards);
  assert.deepEqual(outsideCards(result), imageDraft.content);
  const again = await reopen(t, candidate, result);
  await again.core.createCardsAtTap({ resume: true });
  assert.deepEqual(again.state.nativeCardRequests, candidate.state.nativeCardRequests);
  assert.deepEqual(again.doc(), result);
});

for (const count of [3, 4]) {
  test('an explicit fresh placement restores ' + count + ' v2.9.77 native records from zero visible cards without resending them', { skip: !dependencies || !release277 }, async t => {
    const old = await draft(t, release277, 4);
    const docs = watchNativeCards(old, count < 4 ? count : 0);
    await beginCards(old);
    const oldRun = old.editor.readRun(), recorded = generated(docs[count]);
    assert.equal(oldRun.stage, count === 4 ? 'complete' : 'cards_building');
    assert.equal(oldRun.cardKeys.length, count);
    assert.equal(oldRun.creatorIndexCardSaved.proof, undefined);
    assert.deepEqual(Array.from(oldRun.cardKeys, rec => JSON.parse(JSON.stringify(rec.nativeNode))), recorded);
    const imageOnly = structuredClone(docs[0]);
    imageOnly.content.splice(1, 0, JSON.parse(JSON.stringify(old.para('前回の挿入位置で書き足した本文').toJSON())));
    const candidate = await reopen(t, old, imageOnly), before = [...candidate.state.nativeCardRequests];
    await candidate.core.createCardsAtTap({ resume: true });
    assert.equal(candidate.state.statuses.at(-1)?.bad, true, 'an automatic resume cannot move old saved cards');
    assert.deepEqual(candidate.doc(), imageOnly);
    assert.deepEqual(candidate.state.nativeCardRequests, before);

    const view = candidate.view, doc = view.state.doc, tail = '著者が残した終わりの文章';
    let pos;
    doc.forEach((node, at) => { if (node.textContent === tail) pos = at; });
    const index = imageOnly.content.findIndex(node => node.content?.[0]?.text === tail);
    assert.ok(index > 1 && pos > oldRun.cardAnchorPos, 'choose a new paragraph outside the lost group');
    await candidate.core.createCardsAtTap({ clickedAnchor: { view, doc, pos } });
    const run = candidate.editor.readRun(), body = candidate.doc(), cards = generated(body);
    assert.notEqual(candidate.state.statuses.at(-1)?.bad, true, candidate.state.statuses.at(-1)?.text);
    assert.equal(run.stage, 'complete');
    const urls = Array.from(run.rows, row => row.url);
    assert.deepEqual(candidate.state.nativeCardRequests.slice(before.length), urls.slice(count));
    assert.deepEqual(cards.slice(0, count), recorded, 'reuse the exact old native nodes and opaque keys');
    assert.deepEqual(body.content.slice(index, index + cards.length), cards);
    assert.deepEqual(outsideCards(body), imageOnly.content);
    assert.deepEqual(Array.from(run.cardKeys, rec => rec.key), cards.map(node => node.attrs.embeddedContentKey));
    assert.deepEqual(cards.map(node => node.attrs.src), urls);
    assert.equal(run.creatorIndexCardSaved.proof, 'draft-readback-v1');
    assert.equal(run.creatorIndexCardSaved.count, urls.length);
    assert.equal(candidate.state.serial, 4);
    const again = await reopen(t, candidate, body);
    await again.core.createCardsAtTap({ resume: true });
    assert.deepEqual(again.doc(), body);
    assert.deepEqual(again.state.nativeCardRequests, candidate.state.nativeCardRequests);
  });
}

test('a fresh native card placement cannot override a real complete server readback whose cards are missing', { skip: !dependencies }, async t => {
  const verified = await draft(t, current);
  const imageOnly = verified.doc();
  await beginCards(verified);
  const proof = verified.editor.readRun().creatorIndexCardSaved;
  assert.equal(proof.proof, 'draft-readback-v1');
  assert.equal(proof.count, 4);
  const candidate = await reopen(t, verified, imageOnly), before = [...candidate.state.nativeCardRequests];
  await beginCards(candidate);
  assert.equal(candidate.state.statuses.at(-1)?.bad, true);
  assert.deepEqual(candidate.doc(), imageOnly);
  assert.deepEqual(candidate.state.nativeCardRequests, before);
  assert.deepEqual(JSON.parse(JSON.stringify(candidate.editor.readRun().creatorIndexCardSaved)), JSON.parse(JSON.stringify(proof)));
});

test('two legacy native attempts before the last divider preserve the currently visible card keys', { skip: skipLegacyCards }, async t => {
  const old = await draft(t, release276);
  const docs = watchNativeCards(old, 3);
  let end;
  old.view.state.doc.forEach((node, pos) => { if (node.type.name === 'image') end = pos + node.nodeSize; });
  await old.core.createCardsAtTap({ clickedAnchor: { view: old.view, doc: old.view.state.doc, pos: end } });
  assert.equal(old.editor.readRun().cardKeys.length, 3, old.state.statuses.at(-1)?.text);
  const retry = await reopen(t, old, docs[0], release276);
  await retry.core.createCardsAtTap({ resume: true });
  const run = retry.editor.readRun(), urls = Array.from(run.rows, row => row.url);
  assert.deepEqual(Array.from(run.cardKeys, rec => rec.url), [...urls.slice(0, 3), ...urls]);
  const body = retry.doc(), before = generated(body), types = body.content.map(node => node.type);
  const image = types.lastIndexOf('image');
  assert.deepEqual(types.slice(image, image + 6), ['image', 'embed', 'embed', 'embed', 'embed', 'horizontal_rule']);
  const held = await reopen(t, retry, body, release277);
  await held.core.createCardsAtTap({ resume: true });
  assert.match(held.state.statuses.at(-1)?.text, /区切り線/);
  assert.deepEqual(held.doc(), body);
  const candidate = await reopen(t, held, body);
  await candidate.core.createCardsAtTap({ resume: true });
  assert.notEqual(candidate.state.statuses.at(-1)?.bad, true, candidate.state.statuses.at(-1)?.text);
  const result = candidate.editor.readRun(), repaired = candidate.doc();
  assert.equal(result.stage, 'complete');
  assert.deepEqual(Array.from(result.cardKeys, rec => rec.url), urls);
  assert.deepEqual(Array.from(result.cardKeys, rec => rec.key), before.map(node => node.attrs.embeddedContentKey));
  assert.deepEqual(generated(repaired), before);
  assert.deepEqual(outsideCards(repaired), outsideCards(docs[0]));
  assert.deepEqual(repaired.content.slice(image, image + 6).map(node => node.type), ['image', 'horizontal_rule', 'embed', 'embed', 'embed', 'embed']);
  assert.deepEqual(candidate.state.nativeCardRequests, held.state.nativeCardRequests);
});

const release278 = releasedScript('c24bb21e8ca9f313dc09bee5aed5a4aff10d4eab');
const skipCrashCases = !dependencies || !release278;

function withCardLock(r) {
  r.page.navigator.locks = {
    request(name, options, fn) {
      assert.equal(name, 'mumei-notification-cards:naaaaaaaaaaaa');
      assert.equal(options.ifAvailable, true);
      return fn({ name, mode: 'exclusive' });
    },
  };
}

async function interruptedBeforeNativeReceipt(t, code = release278, { atEnd = false } = {}) {
  const old = await draft(t, code, 4);
  withCardLock(old);
  const snapshots = watchNativeCards(old);
  old.c.interruptedTarget = old.editor.readRun().rows[2].url;
  old.core.patch(`
    const nativeBeforeCrash = noteUrlCommandFactory;
    noteUrlCommandFactory = () => (url, onError) => url === interruptedTarget
      ? () => { throw Error('renderer terminated before native receipt'); }
      : nativeBeforeCrash()(url, onError);
  `);
  if (atEnd) {
    const dispatch = old.view.dispatch.bind(old.view);
    old.view.dispatch = tr => {
      dispatch(tr);
      if (old.view.state.doc.lastChild.type.name === 'embed') {
        dispatch(old.view.state.tr.insert(old.view.state.doc.content.size, old.para('')));
      }
    };
    const doc = old.view.state.doc;
    await old.core.createCardsAtTap({ clickedAnchor: { view: old.view, doc, pos: doc.content.size } });
  } else await beginCards(old);
  const run = old.editor.readRun();
  assert.equal(run.stage, 'cards_building');
  assert.equal(run.creatorIndexCardSaved.proof, 'draft-readback-v1');
  assert.equal(run.cardKeys.length, 2);
  assert.equal(run.pendingCard.url, old.c.interruptedTarget);
  assert.ok(!run.pendingCard.receiptKey);
  assert.equal(run.creatorIndexCardSaved.key, run.cardKeys[0].key);
  old.state.clock += 1000; // a new renderer starts one second after the fault
  return { old, snapshots, raw: old.doc() };
}

for (const hasTemporaryUrl of [true, false]) {
  test('one resume immediately after a v2.9.78 renderer crash continues a saved prefix with ' +
      (hasTemporaryUrl ? 'the exact temporary URL' : 'no temporary URL'), { skip: skipCrashCases }, async t => {
    const { old, snapshots, raw } = await interruptedBeforeNativeReceipt(t);
    const savedDoc = hasTemporaryUrl ? raw : snapshots[2], already = generated(savedDoc);
    const broken = await reopen(t, old, savedDoc, release278);
    withCardLock(broken);
    await broken.core.createCardsAtTap({ resume: true });
    assert.match(broken.state.statuses.at(-1).text, hasTemporaryUrl ? /URL行が本文に残っています/ : /前のカード変換を確認中/);
    assert.deepEqual(broken.doc(), savedDoc);
    assert.equal(broken.state.nativeCardRequests.length, 2);
    const fresh = await reopen(t, broken, savedDoc);
    withCardLock(fresh);
    const before = [...fresh.state.nativeCardRequests], clock = fresh.state.clock;
    await fresh.core.createCardsAtTap({ resume: true });
    completed(fresh, outsideCards(snapshots[0]), already);
    assert.equal(fresh.editor.readRun().pendingCard, null);
    assert.deepEqual(fresh.state.nativeCardRequests.slice(before.length), Array.from(fresh.editor.readRun().rows.slice(2), row => row.url));
    assert.ok(fresh.state.clock - clock < 45000, 'no fixed 45-second sleep on an exclusively owned reloaded draft');
  });
}

for (const change of ['foreign card', 'moved URL', 'formatted URL', 'modified right neighbor']) {
  test('a crashed v2.9.78 conversion preserves the reopened body on ' + change, { skip: skipCrashCases }, async t => {
    const { old, raw } = await interruptedBeforeNativeReceipt(t);
    const url = old.editor.readRun().pendingCard.url;
    const altered = structuredClone(raw), i = altered.content.findIndex(node => node.type === 'paragraph' && node.content?.[0]?.text === url);
    assert.ok(i > 0);
    if (change === 'foreign card') {
      altered.content[i] = { type: 'embed', attrs: { ...generated(raw)[0].attrs, src: url, embeddedContentKey: 'embmanualthird' } };
    } else if (change === 'moved URL') {
      altered.content.push(...altered.content.splice(i, 1));
    } else if (change === 'formatted URL') {
      altered.content[i].content[0].marks = [{ type: 'strong' }];
    } else {
      altered.content.splice(i + 1, 0, old.para('カードのすぐ下に自分で書いた文章').toJSON());
    }
    const fresh = await reopen(t, old, altered);
    withCardLock(fresh);
    const before = [...fresh.state.nativeCardRequests], saved = fresh.editor.readRun().creatorIndexCardSaved;
    await fresh.core.createCardsAtTap({ resume: true });
    assert.equal(fresh.state.statuses.at(-1).bad, true);
    assert.deepEqual(fresh.doc(), altered);
    assert.deepEqual(fresh.state.nativeCardRequests, before);
    assert.equal(fresh.editor.readRun().pendingCard.url, url);
    assert.equal(fresh.editor.readRun().creatorIndexCardSaved.key, saved.key);
  });
}

test('a v2.9.78 pending native receipt which survived in note is adopted exactly once', { skip: skipCrashCases }, async t => {
  const old = await draft(t, release278);
  withCardLock(old);
  const snapshots = watchNativeCards(old, 0, n => { if (n === 3) throw Error('renderer terminated after native dispatch'); });
  await beginCards(old);
  const receipt = old.editor.readRun().pendingCard.receiptKey;
  const prefix = generated(snapshots[3]);
  assert.equal(receipt, prefix[2].attrs.embeddedContentKey);
  old.state.clock += 1000;
  const fresh = await reopen(t, old, snapshots[3]);
  withCardLock(fresh);
  const before = [...fresh.state.nativeCardRequests];
  await fresh.core.createCardsAtTap({ resume: true });
  completed(fresh, outsideCards(snapshots[0]), prefix);
  assert.deepEqual(fresh.state.nativeCardRequests.slice(before.length), [fresh.editor.readRun().rows[3].url]);
});

for (const conflict of ['a stored target card absent from this editor', 'newer authored prose', 'replacement authored prose', 'a different saved draft', 'an unavailable draft read']) {
  test('pending card reconciliation cannot resubmit when note reports ' + conflict, { skip: skipCrashCases }, async t => {
    const { old, snapshots } = await interruptedBeforeNativeReceipt(t);
    const fresh = await reopen(t, old, snapshots[2]);
    withCardLock(fresh);
    const before = [...fresh.state.nativeCardRequests], expected = fresh.editor.readRun().pendingCard.url;
    const fetchDraft = fresh.page.fetch.bind(fresh.page);
    let checked = 0;
    fresh.page.fetch = async (...args) => {
      checked++;
      const response = await fetchDraft(...args);
      if (conflict === 'an unavailable draft read') return { ok: false, status: 503 };
      const payload = await response.json();
      if (conflict === 'a different saved draft') payload.data.key = 'n0000cafefeed';
      else if (conflict === 'newer authored prose') payload.data.body += '<p>別の端末で追加した文章</p>';
      else if (conflict === 'replacement authored prose') {
        assert.ok(payload.data.body.includes('著者が残した終わりの文章'));
        payload.data.body = payload.data.body.replace('著者が残した終わりの文章', '別の端末で編集した文章');
      } else payload.data.body += '<figure embedded-content-key="embotherwriter" embedded-service="note" data-src="' + expected + '" data-identifier="' + expected.split('/').at(-1) + '"></figure>';
      return { ...response, json: async () => payload };
    };
    await fresh.core.createCardsAtTap({ resume: true });
    assert.ok(checked, 'the new renderer read the stored draft before deciding whether to send');
    assert.equal(fresh.state.statuses.at(-1)?.bad, true);
    assert.deepEqual(fresh.state.nativeCardRequests, before);
    assert.deepEqual(fresh.doc(), snapshots[2]);
    assert.equal(fresh.editor.readRun().pendingCard.url, expected);
  });
}

test('a lost renderer restores its journaled in-flight native card without issuing that conversion a second time', { skip: !dependencies }, async t => {
  const r = await draft(t, current);
  withCardLock(r);
  const snapshots = watchNativeCards(r, 0, n => { if (n === 3) throw Error('renderer terminated after native dispatch'); });
  await beginCards(r);
  const originalCards = generated(snapshots[3]);
  assert.equal(r.editor.readRun().pendingCard?.receiptKey, originalCards[2].attrs.embeddedContentKey);
  assert.equal(r.editor.readRun().cardKeys.length, 2);
  r.state.clock += 1000;
  const fresh = await reopen(t, r, snapshots[2]);
  withCardLock(fresh);
  const before = [...fresh.state.nativeCardRequests];
  await fresh.core.createCardsAtTap({ resume: true });
  completed(fresh, outsideCards(snapshots[0]), originalCards);
  assert.deepEqual(fresh.state.nativeCardRequests.slice(before.length), [fresh.editor.readRun().rows[3].url]);
});

for (const extraProse of [false, true]) {
  test('v2.9.78 recovery at the end of a draft ' + (extraProse ? 'protects prose following the empty paragraph' : 'preserves note’s single trailing empty paragraph'), { skip: skipCrashCases }, async t => {
    const { old, raw, snapshots } = await interruptedBeforeNativeReceipt(t, release278, { atEnd: true });
    assert.equal(old.editor.readRun().creatorIndexCardOrigin.after, null);
    const saved = structuredClone(raw);
    assert.equal(saved.content.at(-1).type, 'paragraph');
    assert.equal(saved.content.at(-1).content, undefined);
    assert.equal(saved.content.at(-2).content[0].text, old.editor.readRun().pendingCard.url);
    if (extraProse) saved.content.push(old.para('空行のあとの追加本文').toJSON());
    const fresh = await reopen(t, old, saved);
    withCardLock(fresh);
    const before = [...fresh.state.nativeCardRequests];
    await fresh.core.createCardsAtTap({ resume: true });
    if (extraProse) {
      assert.equal(fresh.state.statuses.at(-1)?.bad, true);
      assert.deepEqual(fresh.doc(), saved);
      assert.deepEqual(fresh.state.nativeCardRequests, before);
      return;
    }
    const run = fresh.editor.readRun(), cards = generated(fresh.doc());
    assert.equal(run.stage, 'complete', fresh.state.statuses.at(-1)?.text);
    assert.deepEqual(cards.slice(0, 2), generated(snapshots[2]));
    assert.deepEqual(cards.map(card => card.attrs.src), Array.from(run.rows, row => row.url));
    assert.deepEqual(fresh.state.nativeCardRequests.slice(before.length), Array.from(run.rows.slice(2), row => row.url));
    assert.deepEqual(fresh.doc().content, [...snapshots[0].content, ...cards, saved.content.at(-1)]);
  });
}

for (const conflict of ['', 'duplicate key', 'wrong service', 'wrong iframe target', 'iframe srcdoc', 'inline handler', 'another key for the target']) {
  test('a lost v2.9.78 native receipt ' + (conflict ? 'holds on ' + conflict : 'restores the exact stored embed metadata without resending'), { skip: skipCrashCases }, async t => {
    const old = await draft(t, release278);
    withCardLock(old);
    const snapshots = watchNativeCards(old, 0, n => { if (n === 3) throw Error('renderer terminated after receiving the key'); });
    await beginCards(old);
    const pending = old.editor.readRun().pendingCard;
    assert.ok(pending.receiptKey && !pending.receiptNode);
    const key = pending.receiptKey, url = pending.url, id = url.split('/').at(-1);
    old.state.clock += 1000;
    const fresh = await reopen(t, old, snapshots[2]), fetchDraft = fresh.page.fetch.bind(fresh.page);
    withCardLock(fresh);
    let iframe = '<iframe class="note-embed" src="https://note.com/embed/notes/' + id + '" height="227" scrolling="no"></iframe>';
    if (conflict === 'wrong iframe target') iframe = iframe.replace(id, 'nffffffffffff');
    if (conflict === 'iframe srcdoc') iframe = iframe.replace('<iframe ', '<iframe srcdoc="alternate content" ');
    if (conflict === 'inline handler') iframe = iframe.replace('<iframe ', '<iframe onload="void 0" ');
    const metadata = { key, url, identifier: id, service: conflict === 'wrong service' ? 'other-provider' : 'note', html_for_embed: iframe };
    const candidates = [metadata];
    if (conflict === 'duplicate key') candidates.push({ ...metadata });
    if (conflict === 'another key for the target') candidates.push({ ...metadata, key: 'embotherattempt' });
    fresh.page.fetch = async (...args) => {
      const response = await fetchDraft(...args), payload = await response.json();
      payload.data.embedded_contents = candidates;
      return { ...response, json: async () => payload };
    };
    const before = [...fresh.state.nativeCardRequests];
    await fresh.core.createCardsAtTap({ resume: true });
    const run = fresh.editor.readRun();
    if (conflict) {
      assert.equal(fresh.state.statuses.at(-1)?.bad, true);
      assert.deepEqual(fresh.doc(), snapshots[2]);
      assert.deepEqual(fresh.state.nativeCardRequests, before);
      assert.equal(run.pendingCard?.receiptKey, key);
      return;
    }
    const cards = generated(fresh.doc());
    assert.equal(run.stage, 'complete', fresh.state.statuses.at(-1)?.text);
    assert.deepEqual(cards.slice(0, 2), generated(snapshots[2]));
    assert.equal(cards[2].attrs.embeddedContentKey, key);
    assert.match(cards[2].attrs.htmlForEmbed, /height="227"/);
    assert.equal(run.cardKeys[2].key, key);
    assert.equal(run.cardKeys[2].url, url);
    assert.deepEqual(outsideCards(fresh.doc()), outsideCards(snapshots[0]));
    assert.deepEqual(fresh.state.nativeCardRequests.slice(before.length), [run.rows[3].url]);
  });
}

const release279 = releasedScript('0f744d1624f8a86e0d71f9edaca41ad2e1ac384e');
const skipRollback = !dependencies || !release279;

async function partiallyCertified279(t) {
  const r = await draft(t, release279, 4);
  withCardLock(r);
  const snapshots = watchNativeCards(r, 0, count => {
    if (count === 3) r.state.clock += 61000;
  });
  r.core.patch(`const savePrefixBeforeInterruption = saveCreatorCardPrefix;
    saveCreatorCardPrefix = async (...args) => {
      const saved = await savePrefixBeforeInterruption(...args);
      if (args[2] === 3) throw Error('renderer terminated after three saved cards');
      return saved;
    };`);
  await beginCards(r);
  const run = r.editor.readRun();
  assert.equal(run.stage, 'cards_building');
  assert.equal(run.creatorIndexCardSaved.proof, 'draft-readback-v1');
  assert.equal(run.creatorIndexCardSaved.count, 3);
  assert.ok(run.cardKeys.every(rec => !rec.nativeNode), 'actual .79 compacts its confirmed cards');
  return { r, snapshots };
}

function noteEmbedMetadata(record) {
  const identifier = record.url.split('/').at(-1);
  return { key: record.key, url: record.url, identifier, service: 'note',
    html_for_embed: '<iframe class="note-embed" height="227" scrolling="no" src="https://note.com/embed/notes/' + identifier + '"></iframe>' };
}

function remoteDraft(r, alter) {
  const read = r.page.fetch.bind(r.page);
  r.page.fetch = async (...args) => {
    const response = await read(...args);
    const payload = await response.json();
    const template = r.c.document.createElement('template');
    template.innerHTML = payload.data.body;
    payload.data.embedded_contents = Array.from(template.content.querySelectorAll('figure[embedded-service="note"]'), figure =>
      noteEmbedMetadata({ key: figure.getAttribute('embedded-content-key'), url: figure.getAttribute('data-src') }));
    await alter(payload.data, args);
    return { ...response, json: async () => payload };
  };
}

async function resumeFromPanel(r) {
  withCardLock(r);
  await r.editor.patch('resumeFixed300()');
}

test('v2.9.79 partial confirmed prefix lost one card; an authenticated orphan restores its old key and submits only the remaining creator', { skip: skipRollback }, async t => {
  const { r, snapshots } = await partiallyCertified279(t);
  const saved = snapshots[2], records = r.editor.readRun().cardKeys;
  const old = await reopen(t, r, saved, release279);
  await resumeFromPanel(old);
  assert.match(old.state.statuses.at(-1).text, /保存後に本文のカードが変更されています.*下書きで確認済み 3件/);
  assert.deepEqual(old.doc(), saved);
  const fresh = await reopen(t, old, saved);
  remoteDraft(fresh, draft => { draft.embedded_contents = records.map(noteEmbedMetadata); });
  const before = fresh.state.nativeCardRequests.length;
  await resumeFromPanel(fresh);
  const run = fresh.editor.readRun(), cards = generated(fresh.doc());
  completed(fresh, outsideCards(saved), generated(saved));
  assert.equal(cards[2].attrs.embeddedContentKey, records[2].key);
  assert.deepEqual(fresh.state.nativeCardRequests.slice(before), [run.rows[3].url]);
  assert.equal(run.creatorIndexCardSaved.count, 4);
});

for (const defect of ['interior deletion', 'a different native key', 'manual prose in the gap', 'remote prose changed', 'missing metadata list', 'HTTP 503', 'edit during readback']) {
  test('certified partial rollback keeps the original draft and proof on ' + defect, { skip: skipRollback }, async t => {
    const { r, snapshots } = await partiallyCertified279(t);
    const visible = structuredClone(defect === 'interior deletion' ? snapshots[3] : snapshots[2]);
    if (defect === 'interior deletion') visible.content.splice(visible.content.indexOf(generated(visible)[1]), 1);
    if (defect === 'a different native key') generated(visible)[1].attrs.embeddedContentKey = 'embmanualreplacement';
    if (defect === 'manual prose in the gap') visible.content.splice(visible.content.indexOf(generated(visible)[1]) + 1, 0, r.para('ここには著者が文章を追加しました。').toJSON());
    const fresh = await reopen(t, r, visible);
    const saved = JSON.parse(JSON.stringify(fresh.editor.readRun().creatorIndexCardSaved));
    const before = [...fresh.state.nativeCardRequests];
    let expected = visible, reads = 0;
    if (defect === 'HTTP 503') fresh.page.fetch = async () => { reads++; return { ok: false, status: 503 }; };
    else remoteDraft(fresh, data => {
      reads++;
      if (defect === 'missing metadata list') delete data.embedded_contents;
      if (defect === 'remote prose changed') data.body = data.body.replace('元の文章です。', '別のタブで書き加えた文章。');
      if (defect === 'edit during readback' && reads === 1) {
        fresh.view.dispatch(fresh.view.state.tr.insert(fresh.view.state.doc.content.size, fresh.para('照合中に著者が追記しました。')));
        expected = fresh.doc();
      }
    });
    await resumeFromPanel(fresh);
    assert.equal(fresh.state.statuses.at(-1).bad, true, fresh.state.statuses.at(-1).text);
    if (['HTTP 503', 'remote prose changed', 'edit during readback'].includes(defect)) assert.ok(reads);
    assert.deepEqual(fresh.doc(), expected);
    assert.deepEqual(fresh.state.nativeCardRequests, before);
    assert.deepEqual(JSON.parse(JSON.stringify(fresh.editor.readRun().creatorIndexCardSaved)), saved);
  });
}

// Exercise the observed counter with .79's real save/readback and compaction,
// without repeatedly rendering hundreds of irrelevant image assets in a unit test.
test('229 certified on v2.9.79, 228 retained in note: Resume preserves 228 IDs and finishes 230 once', { skip: skipRollback }, async t => {
  const r = await runtime({ moduleCode: release279, count: 2 });
  t.after(() => r.close());
  await r.normal();
  const base = r.editor.readRun();
  const rows = Array.from({ length: 230 }, (_, index) => {
    const key = 'n' + (1000 + index).toString(16).padStart(12, '0'), urlname = 'person_' + index;
    return { key, urlname, creator: urlname, url: 'https://note.com/' + urlname + '/n/' + key, index: index + 1 };
  });
  const records = rows.slice(0, 229).map((row, index) => {
    const key = 'embcertified' + index;
    const node = r.schema.nodes.embed.create({ embeddedContentKey: key, src: row.url, htmlForEmbed: '<div class="note-embed"></div>' });
    return { url: row.url, key, creator: row.creator, nativeNode: node.toJSON() };
  });
  const doc = r.view.state.doc, pos = doc.firstChild.nodeSize;
  const origin = { pos, before: doc.firstChild.toJSON(), after: doc.child(1).toJSON() };
  r.view.dispatch(r.view.state.tr.insert(pos, records.map(rec => r.schema.nodeFromJSON(rec.nativeNode))));
  r.editor.writeRun({ ...base, rows, count: rows.length, stage: 'cards_building', creatorIndexCardOrigin: origin, cardAnchorPos: pos, cardKeys: records });
  await r.core.patch('saveCreatorCardPrefix(view,readRun(),229,"229枚目を下書き保存")');
  const certified = r.editor.readRun();
  assert.equal(certified.creatorIndexCardSaved.count, 229);
  assert.ok(certified.cardKeys.every(entry => !entry.nativeNode));
  const rollback = r.doc();
  const lost = rollback.content.findIndex(node => node.attrs?.embeddedContentKey === records[228].key);
  rollback.content.splice(lost, 1);
  const old = await reopen(t, r, rollback, release279);
  await resumeFromPanel(old);
  assert.match(old.state.statuses.at(-1).text, /保存後に本文のカードが変更されています.*下書きで確認済み 229件/);
  const fresh = await reopen(t, old, rollback);
  remoteDraft(fresh, data => { data.embedded_contents = [noteEmbedMetadata(records[228])]; });
  const originalCards = rollback.content.filter(node => node.type === 'embed');
  const before = [...fresh.state.nativeCardRequests];
  await resumeFromPanel(fresh);
  const result = fresh.editor.readRun(), after = fresh.doc().content.filter(node => node.type === 'embed');
  assert.equal(result.stage, 'complete', fresh.state.statuses.at(-1).text);
  assert.equal(result.creatorIndexCardSaved.count, 230);
  assert.deepEqual(after.slice(0, 228), originalCards);
  assert.equal(after[228].attrs.embeddedContentKey, records[228].key);
  assert.deepEqual(after.map(node => node.attrs.src), rows.map(row => row.url));
  assert.deepEqual(fresh.doc().content.filter(node => node.type !== 'embed'), rollback.content.filter(node => node.type !== 'embed'));
  assert.deepEqual(fresh.state.nativeCardRequests.slice(before.length), [rows[229].url]);
});

test('when note still has the certified third card, a stale two-card editor restores it before its first write', { skip: skipRollback }, async t => {
  const { r, snapshots } = await partiallyCertified279(t);
  const serverBody = await stored(r), original = generated(snapshots[3]);
  const records = Array.from(r.editor.readRun().cardKeys);
  const fresh = await reopen(t, r, snapshots[2]);
  const persist = fresh.page.noteEditor.registerNoteDraft;
  let savedOnce = false;
  fresh.page.noteEditor.registerNoteDraft = mode => {
    const cards = generated(fresh.doc());
    assert.ok(cards.length >= 3, 'the stale editor must not save its shorter body over the authenticated draft');
    assert.equal(cards[2].attrs.embeddedContentKey, records[2].key);
    savedOnce = true;
    return persist(mode);
  };
  remoteDraft(fresh, data => {
    if (!savedOnce) data.body = serverBody.replace('元の文章です。', '<span>元の</span><span>文章です。</span>');
    data.embedded_contents = records.map(noteEmbedMetadata);
  });
  const before = [...fresh.state.nativeCardRequests];
  await resumeFromPanel(fresh);
  const run = fresh.editor.readRun(), cards = generated(fresh.doc());
  completed(fresh, outsideCards(snapshots[2]), original.slice(0, 2));
  assert.equal(cards[2].attrs.embeddedContentKey, original[2].attrs.embeddedContentKey);
  assert.equal(savedOnce, true);
  assert.deepEqual(fresh.state.nativeCardRequests.slice(before.length), [run.rows[3].url]);
});

test('a confirmed card absent on note and from receipts is recreated only after rechecking the retained prefix; a second cold Resume is idempotent', { skip: skipRollback }, async t => {
  const { r, snapshots } = await partiallyCertified279(t);
  const fresh = await reopen(t, r, snapshots[2]), seen = [...fresh.state.nativeCardRequests];
  let checked = false;
  remoteDraft(fresh, () => { checked = true; });
  fresh.c.confirmFreshCheck = () => assert.ok(checked, 'verify the current server copy before any native conversion');
  fresh.core.patch(`const originalNative = noteUrlCommandFactory;
    noteUrlCommandFactory = () => (...args) => { confirmFreshCheck(); return originalNative()(...args); };`);
  await resumeFromPanel(fresh);
  const run = fresh.editor.readRun();
  completed(fresh, outsideCards(snapshots[2]), generated(snapshots[2]));
  assert.deepEqual(fresh.state.nativeCardRequests.slice(seen.length), [run.rows[2].url, run.rows[3].url]);
  assert.equal(run.creatorIndexCardSaved.count, 4);
  const body = fresh.doc(), count = fresh.state.nativeCardRequests.length;
  const again = await reopen(t, fresh, body);
  await resumeFromPanel(again);
  assert.equal(again.editor.readRun().stage, 'complete');
  assert.deepEqual(again.doc(), body);
  assert.equal(again.state.nativeCardRequests.length, count);
});

test('if a rolled-back compact card precedes a newer locally backed card, Resume keeps the later native ID', { skip: skipRollback }, async t => {
  const old = await draft(t, release279, 5);
  withCardLock(old);
  const snapshots = watchNativeCards(old, 4, n => { if (n === 3) old.state.clock += 61000; });
  await beginCards(old);
  const receipts = old.editor.readRun().cardKeys;
  assert.equal(receipts.length, 4);
  assert.equal(old.editor.readRun().creatorIndexCardSaved.count, 3);
  assert.ok(!receipts[2].nativeNode && receipts[3].nativeNode);
  const fresh = await reopen(t, old, snapshots[2]), before = [...fresh.state.nativeCardRequests];
  remoteDraft(fresh, () => {});
  await resumeFromPanel(fresh);
  const run = fresh.editor.readRun(), actual = generated(fresh.doc());
  completed(fresh, outsideCards(snapshots[2]), generated(snapshots[2]));
  assert.equal(actual[3].attrs.embeddedContentKey, receipts[3].key);
  assert.deepEqual(fresh.state.nativeCardRequests.slice(before.length), [run.rows[2].url, run.rows[4].url]);
});

test('a second renderer crash after recreating the gap keeps both the new receipt and the later original receipt', { skip: skipRollback }, async t => {
  const old = await draft(t, release279, 5);
  withCardLock(old);
  const docs = watchNativeCards(old, 4, n => { if (n === 3) old.state.clock += 61000; });
  await beginCards(old);
  const oldLaterKey = old.editor.readRun().cardKeys[3].key;
  const fresh = await reopen(t, old, docs[2]), requests = [...fresh.state.nativeCardRequests];
  remoteDraft(fresh, () => {});
  afterVerifiedCard(fresh, 3, () => { throw Error('second renderer exit before restored gap reaches note'); });
  await resumeFromPanel(fresh);
  const interrupted = fresh.editor.readRun(), gap = interrupted.cardKeys[2];
  assert.equal(interrupted.creatorIndexCardSaved.count, 2);
  assert.equal(interrupted.creatorIndexCardSaved.key, interrupted.cardKeys[1].key);
  assert.equal(interrupted.stage, 'cards_building');
  assert.ok(gap.nativeNode);
  assert.deepEqual(fresh.state.nativeCardRequests.slice(requests.length), [gap.url]);
  const resumed = await reopen(t, fresh, docs[2]);
  await resumeFromPanel(resumed);
  const result = resumed.editor.readRun(), cards = generated(resumed.doc());
  completed(resumed, outsideCards(docs[2]), generated(docs[2]));
  assert.equal(cards[2].attrs.embeddedContentKey, gap.key);
  assert.equal(cards[3].attrs.embeddedContentKey, oldLaterKey);
  assert.deepEqual(resumed.state.nativeCardRequests.slice(requests.length), [gap.url, result.rows[4].url]);
});

for (const change of ['same-text link in prose', 'same-text bold in prose', 'foreign image link', 'duplicate server card', 'stored card moved']) {
  test('newer server-owned ' + change + ' prevents overwriting it with the shorter editor', { skip: skipRollback }, async t => {
    const { r, snapshots } = await partiallyCertified279(t);
    const serverBody = await stored(r), receipt = r.editor.readRun().cardKeys[2];
    const fresh = await reopen(t, r, snapshots[2]), requests = [...fresh.state.nativeCardRequests], saves = fresh.state.saves;
    remoteDraft(fresh, data => {
      const template = fresh.c.document.createElement('template');
      template.innerHTML = serverBody;
      const card = template.content.querySelector('[embedded-content-key="' + receipt.key + '"]');
      if (change === 'same-text link in prose') {
        const p = template.content.firstElementChild;
        p.innerHTML = '<a href="https://note.com/edited-link">' + p.textContent + '</a>';
      } else if (change === 'same-text bold in prose') {
        const p = template.content.firstElementChild;
        p.innerHTML = '<strong>' + p.textContent + '</strong>';
      } else if (change === 'foreign image link') {
        template.content.querySelector('figure a').href = 'https://note.com/edited-image';
      } else if (change === 'duplicate server card') {
        card.after(card.cloneNode(true));
      } else template.content.append(card);
      data.body = template.innerHTML;
      data.embedded_contents = [noteEmbedMetadata(receipt)];
    });
    await resumeFromPanel(fresh);
    assert.equal(fresh.state.statuses.at(-1).bad, true);
    assert.equal(fresh.state.saves, saves);
    assert.deepEqual(fresh.state.nativeCardRequests, requests);
    assert.deepEqual(fresh.doc(), snapshots[2]);
    assert.equal(fresh.editor.readRun().creatorIndexCardSaved.count, 3);
  });
}

for (const noteStillHasAllCards of [true, false]) {
  test('a previously completed .79 batch with three live cards and ' +
      (noteStillHasAllCards ? 'four' : 'three') + ' cards on note does not send cards or overwrite a manual deletion', { skip: skipRollback }, async t => {
    const r = await draft(t, release279);
    const docs = watchNativeCards(r);
    await beginCards(r);
    assert.equal(r.editor.readRun().stage, 'complete');
    const savedBody = await stored(r), records = Array.from(r.editor.readRun().cardKeys);
    const fresh = await reopen(t, r, docs[3]), saves = fresh.state.saves, before = [...fresh.state.nativeCardRequests];
    let promptCount = 0;
    fresh.page.confirm = () => { promptCount++; return false; };
    remoteDraft(fresh, data => {
      if (noteStillHasAllCards) data.body = savedBody;
      data.embedded_contents = records.map(noteEmbedMetadata);
    });
    await resumeFromPanel(fresh);
    assert.deepEqual(fresh.state.nativeCardRequests, before);
    assert.equal(fresh.state.saves, saves);
    assert.equal(promptCount, noteStillHasAllCards ? 0 : 1);
    if (noteStillHasAllCards) {
      const cards = generated(fresh.doc());
      completed(fresh, outsideCards(docs[3]), generated(docs[3]));
      assert.equal(cards[3].attrs.embeddedContentKey, records[3].key);
    } else {
      assert.deepEqual(fresh.doc(), docs[3]);
      const diagnostic = fresh.state.statuses.at(-1).text;
      assert.match(diagnostic, /3\s*(?:件|枚|\/)/);
      assert.match(diagnostic, /4\s*(?:件|枚)/);
    }
    assert.equal(fresh.editor.readRun().creatorIndexCardSaved.count, 4);
  });
}

test('confirming recovery for a finished batch rebuilds only the missing tail and preserves the three remaining cards', { skip: skipRollback }, async t => {
  const r = await draft(t, release279);
  const docs = watchNativeCards(r);
  await beginCards(r);
  const fresh = await reopen(t, r, docs[3]), before = [...fresh.state.nativeCardRequests];
  remoteDraft(fresh, () => {});
  let promptCount = 0;
  fresh.page.confirm = () => { promptCount++; return true; };
  await resumeFromPanel(fresh);
  assert.equal(promptCount, 1);
  const run = fresh.editor.readRun();
  completed(fresh, outsideCards(docs[3]), generated(docs[3]));
  assert.deepEqual(fresh.state.nativeCardRequests.slice(before.length), [run.rows[3].url]);
  assert.equal(run.creatorIndexCardSaved.count, 4);
});
