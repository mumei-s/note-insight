import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = readFileSync('src/member-insight-unified-v4.tsx', 'utf8');
const helpers = source.slice(source.indexOf('function likeAliasKey('), source.indexOf('function defaultLikesView('));
const start = source.indexOf('function complete(r:Row)', source.indexOf('function Likes('));
const complete = source.slice(start, source.indexOf('useEffect(', start));
const { outputText } = ts.transpileModule(helpers + '\n' + complete, { compilerOptions: { target: ts.ScriptTarget.ES2022 } });
const sample = {
  member_id: 'member-a', article_key: 'n1', actor_name: '同じ名前',
  actor_url: 'https://note.com/example_profile', liked_at: '2026-12-01T01:12:34.000001+00:00',
};
const numeric = { ...sample, liker_key: '45678', confirmed: true, actor_image_url: 'avatar' };
const hex = { ...sample, liker_key: 'a'.repeat(32), favorite: true, confirmed: false };
const other = { ...hex, article_key: 'n2' };
const load = (rows, scope={}) => runInNewContext(outputText + '\n({readSavedLikes, complete, normalizeLikesPage})', {
  readSavedInsightView: () => ({ savedAt: 42, value: { rows, total: rows.length, selection: {} } }),
  savedViewScope: () => ({}), validSavedLikes: () => true, ...scope,
});

test('旧キャッシュは対応済みを優先し、別記事とお気に入り・アイコンを残す', () => {
  for (const [a,b] of [[numeric, hex], [hex, numeric]]) {
    for (const first of [false, true]) for (const second of [false, true]) {
      const rows = [{ ...a, confirmed: first }, other, { ...b, confirmed: second }];
      const { readSavedLikes, normalizeLikesPage } = load(rows);
      const { value, savedAt } = readSavedLikes();
      assert.equal(savedAt, 42);
      assert.equal(value.total, 2);
      assert.equal(value.rows.length, 2);
      const [result, separate] = value.rows;
      assert.equal(separate, other);
      assert.equal(result.liker_key, hex.liker_key);
      assert.equal(result.confirmed, first || second);
      assert.equal(result.favorite, true);
      assert.equal(result.actor_image_url, 'avatar');
      assert.equal(normalizeLikesPage(value), value);
      assert.equal(rows.length, 3);
    }
  }
});

test('同名だけ・別の会員・時刻違い・曖昧なIDはまとめない', () => {
  for (const diff of [
    { member_id: 'member-b' }, { actor_url: 'https://note.com/other' },
    { liked_at: '2026-12-01T01:12:34.000002+00:00' }, { liker_key: '9999' },
  ]) assert.equal(load([numeric, { ...hex, ...diff }]).readSavedLikes().value.total, 2);
  for (const missing of [
    { article_key: '' }, { actor_url: null }, { actor_url: 'https://note.com/example_profile/n/n1' },
    { liked_at: null }, { liked_at: '2026-12-01T01:12Z' },
  ]) assert.equal(load([{ ...numeric, ...missing }, { ...hex, ...missing }]).readSavedLikes().value.total, 2);
  assert.equal(load([numeric, hex, { ...hex, liker_key: 'b'.repeat(32) }]).readSavedLikes().value.total, 3);
});

test('保存の返答がページ移動より遅れても古い行を挿入しない', () => {
  for (const switched of [[other], [hex, other]]) {
    let rows = [numeric], finish;
    const { complete } = load(rows, {
      localStorage: { getItem: () => 'fixture', length: 0 }, INSIGHT_TOKEN_KEY: 'test', cachedAccountId: () => 'tester',
      currentStatus: { current: 'all' }, mutationVersion: { current: 0 }, pending: { current: new Map() },
      savedSnapshot: { current: null }, verified: { current: null },
      pendingCompletion: () => undefined, invalidateDocumentViews() {}, setCompleting() {}, setError() {},
      flushSync: fn => fn(), setRows: fn => { rows = fn(rows); }, updateDefaultLikesRows() {},
      queueCompletion: (...args) => { finish = args.at(-1); },
    });
    complete(numeric);
    assert.equal(rows[0].confirmed, false);
    rows = switched;
    finish(true, true);
    assert.equal(rows.length, switched.length);
    assert.equal(rows.at(-1), other);
    if (rows.length === 2) {
      assert.equal(rows[0].liker_key, hex.liker_key);
      assert.equal(rows[0].confirmed, true);
    }
  }
});
