import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const path = new URL('../supabase/functions/insight-owner-patrol/status.ts', import.meta.url);
const { outputText } = ts.transpileModule(await readFile(path, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const exports = {};
runInNewContext(outputText, { exports, AbortController, AbortSignal, setTimeout, clearTimeout });
const { pageStatus } = exports;
const now = Date.parse('2026-12-20T04:00:00Z');
const [a, b, c] = ['naaaaaaaaaaaa', 'nbbbbbbbbbbbb', 'ncccccccccccc'];
const article = (key, likeCount = 45) => ({ key, likeCount });
const saved = (key, value) => ({ key, value, observed_at: new Date(now - 1000).toISOString() });
const owner = { user: { urlname: 'ss_yr' } };
const byKey = (result, key) => result.states.find(row => row.key === key);

test('one exact page read supplies both like and magazine states, including a confirmed unlike', async () => {
  const reads = [], probes = [];
  const result = await pageStatus([article(a), article(b), article(c)], async keys => {
    reads.push([...keys].sort());
    return [saved('liked/' + b, false), saved('added/' + a, false),
      saved('liked/' + a, true), saved('added/' + b, true)];
  }, async key => { probes.push(key); return { likes: [owner] }; }, now);
  assert.deepEqual(reads, [[a, b, c].flatMap(key => ['liked/' + key, 'added/' + key]).sort()]);
  assert.deepEqual(probes, []);
  assert.equal(byKey(result, a).liked, true);
  assert.equal(byKey(result, a).fresh, true);
  assert.equal(byKey(result, a).observedAt, now - 1000);
  assert.equal(byKey(result, a).added, false);
  assert.equal(byKey(result, b).liked, false);
  assert.equal(byKey(result, b).observedAt, now - 1000);
  assert.equal(byKey(result, b).added, true);
  assert.equal(byKey(result, c)?.liked, undefined);
  assert.equal(byKey(result, c)?.observedAt, undefined);
});

test('a newer magazine observation cannot make a stale like appear fresh', async () => {
  const result = await pageStatus([article(a), article(b)], async () => [
    { ...saved('liked/' + a, true), observed_at: new Date(now - 600000).toISOString() },
    saved('added/' + a, true), saved('liked/' + b, false),
  ], undefined, now);
  assert.equal(byKey(result, a).liked, true);
  assert.equal(byKey(result, a).fresh, false);
  assert.equal(byKey(result, a).observedAt, now - 600000);
  assert.equal(byKey(result, b).fresh, true);
  assert.equal(byKey(result, b).observedAt, now - 1000);
});

test('invalid or future observation dates do not give saved likes a new timestamp', async () => {
  const result = await pageStatus([article(a), article(b)], async () => [
    { ...saved('liked/' + a, true), observed_at: 'invalid' },
    { ...saved('liked/' + b, false), observed_at: new Date(now + 1).toISOString() },
  ], undefined, now);
  for (const row of result.states) {
    assert.equal(row.observedAt, undefined);
    assert.equal(row.fresh, false);
  }
});

test('the saved status endpoint returns the same timestamps in a single like-only lookup', async () => {
  const compile = async name => ts.transpileModule(await readFile(
    new URL('../supabase/functions/insight-owner-actions/' + name, import.meta.url), 'utf8'
  ), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const protocol = {}, wake = {}, calls = [];
  runInNewContext(await compile('protocol.ts'), { exports: protocol });
  runInNewContext(await compile('wake.ts'), { exports: wake, setTimeout });
  const rows = [saved('liked/' + a, true),
    { ...saved('liked/' + b, false), observed_at: new Date(now - 300000).toISOString() }];
  const db = { from: table => ({
    select() { return this; },
    in(field, keys) {
      calls.push([table, field, ...keys]);
      return { data: rows };
    },
  }) };
  const read = runInNewContext(await compile('index.ts') + '\nreadSnapshot', {
    exports: {}, crypto, TextEncoder, Date: class extends Date { static now() { return now; } },
    Deno: { env: { get: () => 'fixture' }, serve() {} },
    require(name) {
      if (name === './protocol.ts') return protocol;
      if (name === './wake.ts') return wake;
      if (name === './push.ts') return {};
      assert.match(name, /^npm:@supabase\/supabase-js@/);
      return { createClient: () => db };
    },
  });
  const response = await read({ action: 'status', articles: [a, b, c], fields: ['liked'] });
  assert.deepEqual(calls, [['insight_owner_action_snapshots', 'key', 'liked/' + a, 'liked/' + b, 'liked/' + c]]);
  assert.equal(response.updatedAt, rows[1].observed_at);
  assert.deepEqual(structuredClone(response.result.states), [
    { key: a, liked: true, observedAt: now - 1000, fresh: true },
    { key: b, liked: false, observedAt: now - 300000, fresh: false },
    { key: c },
  ]);
});

test('public hints inspect only the first two positions and accept only the owner account', async () => {
  const probes = [];
  const result = await pageStatus([article(a), article(b), article(c)], async () => [], async key => {
    probes.push(key);
    return { likes: key === a ? [{ user: { urlname: 'other' } }, owner] :
      [{ user: { urlname: 'ss_yr_2', nickname: 'ss_yr' } }, { urlname: 'ss_yr' }] };
  }, now);
  assert.deepEqual(probes.sort(), [a, b]);
  assert.equal(byKey(result, a).liked, true);
  assert.equal(byKey(result, a).observedAt, undefined);
  assert.equal(byKey(result, b)?.liked, undefined);
  assert.equal(byKey(result, c)?.liked, undefined);
});

test('a public like tied to another article cannot light up the requested article', async () => {
  const result = await pageStatus([article(a), article(b)], async () => [], async key =>
    key === a ? { note_key: c, likes: [owner] } :
      { likes: [{ ...owner, note_key: c }, { ...owner, note: { key: c } }] }, now);
  for (const key of [a, b]) assert.equal(byKey(result, key)?.liked, undefined);
});

test('zero likes, incomplete public lists and magazine membership never establish an unlike', async () => {
  const probes = [];
  const result = await pageStatus([article(a, 0), article(b), article(c)], async () => [
    saved('added/' + b, true),
  ], async key => { probes.push(key); return { likes: [] }; }, now);
  assert.deepEqual(probes, [b]);
  assert.equal(byKey(result, b).added, true);
  for (const key of [a, b, c]) assert.equal(byKey(result, key)?.liked, undefined);
});

test('a failed probe cannot discard the other article’s positive match or the stored magazine state', async () => {
  const result = await pageStatus([article(a), article(b)], async () => [
    saved('added/' + a, true),
  ], async key => {
    if (key === a) throw Error('public list unavailable');
    return { likes: [owner] };
  }, now);
  assert.equal(byKey(result, a).added, true);
  assert.equal(byKey(result, a).liked, undefined);
  assert.equal(byKey(result, b).liked, true);
});

test('a connected browser needs no public lookup, and storage failure allows the normal fallback', async () => {
  const articles = [article(a), article(b)];
  const result = await pageStatus(articles, async () => [saved('liked/' + a, true)], undefined, now);
  assert.equal(byKey(result, a).liked, true);
  assert.equal(byKey(result, b)?.liked, undefined);
  assert.equal(await pageStatus(articles, async () => { throw Error('offline'); }, undefined, now), null);
});

test('a slow but successful projection is kept in the first creator page without a second lookup',async()=>{
  const code=ts.transpileModule(await readFile(new URL('../supabase/functions/insight-owner-patrol/index.ts',import.meta.url),'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
  }).outputText;
  let serve,reads=0,publicRequests=0;
  const db={from:table=>({
    select(){return this;},eq(){return this;},is(){return this;},not(){return this;},
    maybeSingle(){return {data:table==='insight_member_sessions'?{application_id:'app',expires_at:new Date(Date.now()+60000).toISOString()}:{id:'app'}};},
    in(field,keys){assert.deepEqual([...keys],['liked/'+a,'added/'+a]);return this;},
    async abortSignal(signal){
      reads++;
      await new Promise(resolve=>setTimeout(resolve,610));
      if(signal.aborted)return {error:new Error('deadline')};
      return {data:[saved('liked/'+a,true),saved('added/'+a,true)]};
    }
  })};
  runInNewContext(code,{exports:{},crypto,Request,Response,AbortSignal,TextEncoder,TextDecoder,
    Deno:{env:{get:()=>''},serve:fn=>{serve=fn;}},
    require(name){
      if(name==='./status.ts')return exports;
      if(name==='./article.ts')return {CREATOR:/^writer$/,PAGE_SIZE:10,catalog:()=>({articles:[article(a)]})};
      return {createClient:()=>db};
    },
    fetch:async()=>{publicRequests++;return Response.json({data:{}});}
  });
  const response=await serve(new Request('https://fixture.test',{method:'POST',headers:{'X-Insight-Token':'fixture'},
    body:JSON.stringify({action:'list',creator:'writer',page:1,likeCheck:'cloud'})}));
  assert.equal(response.status,200);
  const {ownerStatus}=await response.json();
  assert.equal(byKey(ownerStatus,a).liked,true);
  assert.equal(byKey(ownerStatus,a).added,true);
  assert.equal(reads,1);assert.equal(publicRequests,1);
});

