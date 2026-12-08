import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
const whole = readFileSync(new URL('../src/member-insight-notifications-final.tsx',import.meta.url),'utf8');
const src = whole.split('// BEGIN NOTIFICATION ICON LOOKUP')[1].split('// END NOTIFICATION ICON LOOKUP')[0]+'\nexport {createIconLookup};';
const js = ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const {createIconLookup}=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
test('repeat and overlapping lookups reuse results; fresh IDs alone are fetched',async()=>{
  let now=100, calls=[];
  const get=createIconLookup(async ids=>{calls.push(ids);return new Map(ids.map(id=>[id,'https://example.test/'+id]));},()=>now);
  const [a,b]=await Promise.all([get(['a','b','a']),get(['b','c'])]);
  assert.equal(a.get('b'),b.get('b'));
  assert.deepEqual(calls,[['a','b'],['c']]);
  await get(['a','b','c']);
  assert.equal(calls.length,2);
  now+=300001;
  await get(['a']);
  assert.deepEqual(calls[2],['a']);
});
test('missing and failed lookups have bounded retry delays',async()=>{
  let now=100, calls=0;
  const get=createIconLookup(async()=>{calls++;if(calls===1)throw Error('offline');return new Map();},()=>now);
  assert.equal((await get(['a'])).get('a'),'');
  await get(['a']);assert.equal(calls,1);
  now+=15001;await get(['a']);assert.equal(calls,2);
  now+=59999;await get(['a']);assert.equal(calls,2);
  now+=2;await get(['a']);assert.equal(calls,3);
});
test('empty IDs require no network call',async()=>{
  const get=createIconLookup(async()=>{throw Error('unexpected network')});
  assert.equal((await get([])).size,0);
});
