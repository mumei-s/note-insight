import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {runInNewContext} from 'node:vm';

const src = readFileSync('supabase/functions/insight-member-api/note.ts', 'utf8');
const js = stripTypeScriptTypes(src.replace(/^export /gm,''));
const hex = 'a'.repeat(32), numeric = '901', at = '2026-12-01T01:02:03.000001Z';
const row = (key, urlname='tester', time=at) => ({
  user: {nickname:'Name', urlname, ...(key.length===32 ? {key} : {id:key})}, created_at:time
});
const saved = key => ({liker_key:key, actor_url:'https://note.com/tester', liked_at:'2026-12-01T10:02:03.000001+09:00'});
async function collect(entries, known=[], responses=[]) {
  const calls=[];
  const get = async path => {
    calls.push(path);
    return calls.length===1 ? {data:{likes:entries,isLastPage:true,totalCount:responses.length?2:0}} : responses.shift();
  };
  const likes = runInNewContext(js+'\nget=mock;likes', {mock:get,setTimeout:fn=>fn()});
  const result = await likes('n1',known);
  return {keys:Array.from(result,x=>x.key),calls};
}

test('one article, one like across v1 and v3, including already-saved IDs in either direction', async()=>{
  for (const [a,b] of [[numeric,hex],[hex,numeric]]) {
    assert.deepEqual((await collect([row(a),row(b),row(a)])).keys,[hex]);
    assert.deepEqual((await collect([row(a)],[saved(b)])).keys,[b]);
    assert.deepEqual((await collect([row(a),row(b)],[saved(b)])).keys,[b]);
  }
});

test('unverified or ambiguous profiles, different instants and same-kind IDs remain separate',async()=>{
  for (const other of [row(numeric,'someone'),row(numeric,'tester','2026-12-01T01:02:03.000002Z'),row('b'.repeat(32))]) {
    assert.equal((await collect([row(hex),other])).keys.length,2);
  }
  for (const [url,time] of [['tester',null],['tester','unavailable'],['tester/x',at],[null,at]]) {
    assert.equal((await collect([row(hex,url,time),row(numeric,url,time)])).keys.length,2);
  }
  assert.equal((await collect([row(hex),row(numeric),row('902')])).keys.length,3);
});

test('a page of aliases does not exhaust the total before a later real v1 like',async()=>{
  for(const first of [hex,numeric]){
    const result=await collect([row(hex)],[],[
      {data:{likes:[]}}, {data:{id:44}},
      {data:{likes:[row(first)],isLastPage:false}},
      {data:{likes:[row('905','someone')],isLastPage:true}}
    ]);
    assert.deepEqual(result.keys,[hex,'905']);
    assert.equal(result.calls.length,5);
    assert.match(result.calls.at(-1),/v1\/note\/44\/likes\?page=2/);
  }
});
