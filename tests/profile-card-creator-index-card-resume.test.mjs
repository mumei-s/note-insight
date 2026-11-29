import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { dependencies, runtime } from './fixtures/profile-card-quality-runtime.mjs';

const path = 'public/note-profile-card-likes300-fix-v220.user.js';
const current = readFileSync(path, 'utf8');
let release276;
try {
  release276 = execFileSync('git', ['show', '3e843245d31a997da0dc0b612596a823838d70b7:' + path], {
    encoding: 'utf8', maxBuffer: 3_000_000, stdio: ['ignore', 'pipe', 'ignore'],
  });
} catch {}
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
  assert.equal(r.editor.readRun().cardKeys.length, 3);
  const fresh = await reopen(t, r, docs[1]);
  await fresh.core.createCardsAtTap({ resume: true });
  completed(fresh, outsideCards(docs[0]), generated(docs[3]));
  assert.deepEqual(fresh.state.nativeCardRequests, Array.from(fresh.editor.readRun().rows, row => row.url));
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

test('a long notification run saves verified native cards at the first checkpoint and periodically before completion', { skip: !dependencies }, async t => {
  const r = await draft(t, current, 12);
  const before = outsideCards(r.doc()), saves = [];
  r.page.noteEditor.registerNoteDraft = () => {
    const cards = generated(r.doc()), run = r.editor.readRun();
    assert.equal(run.pendingCard, null);
    assert.deepEqual(cards.map(node => node.attrs.embeddedContentKey), Array.from(run.cardKeys, rec => rec.key));
    saves.push(cards.length);
    return true;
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
  r.page.noteEditor.registerNoteDraft = () => {
    assert.equal(r.editor.readRun().pendingCard, null);
    saves.push(generated(r.doc()).length);
    return true;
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
      return true;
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
