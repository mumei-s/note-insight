import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { dependencies, runtime } from './fixtures/profile-card-quality-runtime.mjs';

const scriptPath = 'public/note-profile-card-likes300-fix-v220.user.js';
const current = readFileSync(scriptPath, 'utf8');
let previous;
try {
  previous = execFileSync('git', ['show', 'f5d28f777c1d2c3057bb921489a1d462f6fd6b15:' + scriptPath], {
    encoding: 'utf8', maxBuffer: 3_000_000, stdio: ['ignore', 'pipe', 'ignore'],
  });
} catch {}
const skip = !dependencies || !previous ? 'The v2.9.72 commit and the ProseMirror/canvas fixtures are required' : false;
const period = { fromDate: '2026-11-24', toDate: '2026-11-25', articleKey: '', timezone: 'Asia/Tokyo' };
const names = ['あい', 'いろ', 'うた'];
const profiles = ["猫の店's © ® 𝔸 𝕏・𝐀・𝘈・𝙰 -- 100%", '二人とも元気です。', '笑っていこう☺️'];

async function previousDraft(t, interruption) {
  const r = await runtime({
    count: names.length, moduleCode: previous,
    requestMutator(url, payload) {
      const id = new URL(url).pathname.match(/\/creators\/quality_person_([012])$/);
      if (id) {
        payload.data.creator.nickname = names[Number(id[1])];
        payload.data.creator.profile = profiles[Number(id[1])];
      }
      return payload;
    },
  });
  t.after(() => r.close());
  const people = r.people.slice(0, names.length).map(person => ({
    ...person, likedAt: '2026-11-24T04:00:00Z', likedArticleKey: 'n123456789abc',
  }));
  const store = r.page.__MUMEI_PROFILE_CARD_PREP_STORE__;
  const bridge = { creatorIndex: true, choice: 'latest', scope: 'filtered-likes', historyFilter: period, at: 1100, people };
  store.write({ creatorIndex: true, historyFilter: period, choice: 'latest', creatorIndexBridge: bridge });
  await store.flush();
  // Record the real v2.9.72 journal and the editor document on either side
  // of its native image/section checkpoint. A preflight failure needs no injection.
  if (interruption === 'uploaded') r.editor.patch(`
    const finish = finishCreatorIndexEntry;
    finishCreatorIndexEntry = (view, row, ...rest) => {
      if (row.urlname === 'quality_person_1') throw Error('fixture interrupted after image upload');
      return finish(view, row, ...rest);
    };
  `);
  if (interruption === 'inserted') r.editor.patch(`
    const check = assertCreatorIndexEntry;
    assertCreatorIndexEntry = (view, row, ...rest) => {
      if (row.urlname === 'quality_person_1') throw Error('fixture interrupted after writing the section');
      return check(view, row, ...rest);
    };
  `);
  await r.editor.createFixed300({ creatorIndex: true, mode: 'all', count: 0, target: Infinity, choice: 'latest', historyFilter: period });
  if (interruption === 'source hold') {
    r.editor.patch(`
      globalThis.holdNext = () => {
        const run = readRun();
        const row = run.rows[2];
        return qualityBlock({ version: 1, kind: 'source', phase: 'images', index: 2,
          identity: qualityIdentity(row), articleKey: run.articleKey, runId: run.createdAt,
          reasons: [{ code: 'PROFILE_ACCOUNT', expected: row.urlname, actual: 'different_fixture' }]
        });
      };
    `);
    await assert.rejects(r.c.holdNext(), error => error.code === 'QUALITY_HOLD');
  }
  return r;
}

for (const interruption of ['preflight', 'uploaded', 'inserted', 'source hold']) {
  test('a v2.9.72 ' + interruption + ' checkpoint resumes once while preserving the original formula and native image IDs', { skip }, async t => {
    const old = await previousDraft(t, interruption);
    const run = old.editor.readRun();
    assert.equal(run.stage, 'images_building', old.state.statuses.at(-1)?.text);
    const beforeUpload = interruption === 'preflight' || interruption === 'source hold';
    assert.equal(run.items.length, beforeUpload ? 2 : 1);
    assert.equal(old.state.serial, 2);
    if (beforeUpload) {
      if (interruption === 'source hold') assert.equal(run.qualityHold.index, 2);
      else assert.match(old.state.statuses.at(-1).text, /数式検査/);
      assert.ok(!run.pendingCreatorIndex);
    } else {
      assert.equal(run.pendingCreatorIndex.id, 'generated-2');
    }
    const originalProfiles = old.doc().content.filter(node => node.type === 'paragraph' && node.content?.[0]?.text.startsWith('$$'));
    const r = await old.reload({ moduleCode: current });
    t.after(() => r.close());
    r.editor.patch('globalThis.resume = resumeFixed300;');
    await r.c.resume();
    const recovered = r.editor.readRun();
    assert.equal(recovered.stage, 'images_ready', r.state.statuses.at(-1)?.text);
    assert.equal(recovered.pendingCreatorIndex, null);
    assert.ok(!recovered.qualityHold);
    assert.equal(r.state.serial, names.length, 'exactly one additional upload');
    assert.deepEqual(Array.from(recovered.items, item => item.id), ['generated-1', 'generated-2', 'generated-3']);
    const document = r.doc();
    assert.deepEqual(document.content.filter(node => node.type === 'heading').map(node => node.content[0].text), names);
    assert.deepEqual(document.content.filter(node => node.type === 'paragraph' && node.content?.[0]?.text.startsWith('$$')).slice(0, originalProfiles.length), originalProfiles);
    await r.c.resume();
    assert.deepEqual(r.doc(), document);
    assert.equal(r.state.serial, names.length);
  });
}
