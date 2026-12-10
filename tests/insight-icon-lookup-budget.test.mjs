import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
const source=fs.readFileSync(new URL('../src/creator-avatar.tsx',import.meta.url),'utf8');
const board=fs.readFileSync(new URL('../src/member-insight-notifications-final.tsx',import.meta.url),'utf8');
function harness({fail=false, storage=new Map()}={}){
  const calls=[];
  const context={module:{exports:{}},require:()=>({}),URL,AbortController,setTimeout,clearTimeout,
    localStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)},
    fetch:async (_url,opts)=>{const {noteIds}=JSON.parse(opts.body);calls.push(noteIds);await new Promise(r=>setTimeout(r,10));return {ok:!fail,json:async()=>({items:noteIds.filter(id=>id!=='missing').map(noteId=>({noteId,image:'https://assets.example/'+noteId+'.png'}))})};}};
  context.exports=context.module.exports;
  const js=ts.transpileModule(source+'\nexport { subscribe as subscribeForTest };',{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(js,context);
  return {...context.module.exports,calls};
}
test('20 notification icons are requested once even with concurrent avatar renders',async()=>{
  const h=harness(), ids=Array.from({length:20},(_,i)=>'user'+i);
  const render=ids.map(id=>new Promise(resolve=>h.subscribeForTest(id,resolve)));
  const boardRun=h.resolveCreatorIcons(ids.concat(['USER0','user0']));
  const [shown,enriched]=await Promise.all([Promise.all(render),boardRun]);
  assert.deepEqual(h.calls,[ids]);
  assert.equal(shown[0],'https://assets.example/user0.png');
  assert.equal(enriched.size,20);
  assert.equal(enriched.get('user19'),shown[19]);
  await h.resolveCreatorIcons(ids);
  assert.equal(h.calls.length,1);
});
test('late subscription shares in-flight batch; missing images keep fallback',async()=>{
  const h=harness(), pending=h.resolveCreatorIcons(['missing','active']);
  await Promise.resolve();
  const [result,avatar]=await Promise.all([pending,new Promise(resolve=>h.subscribeForTest('missing',resolve))]);
  assert.equal(result.get('missing'),'');assert.equal(avatar,'');assert.equal(h.calls.length,1);
});
test('100 IDs use capped batches with no duplicated creator IDs',async()=>{
  const h=harness(), ids=Array.from({length:100},(_,i)=>'user'+i);
  await h.resolveCreatorIcons(ids.concat(ids));
  assert.deepEqual(h.calls.map(x=>x.length),[50,50]);
  assert.deepEqual(h.calls.flat(),ids);
});
test('network failures resolve to fallback without blocking list or creating a retry storm',async()=>{
  const h=harness({fail:true});
  assert.equal((await h.resolveCreatorIcons(['alice'])).get('alice'),'');
  await h.resolveCreatorIcons(['alice']);
  assert.equal(h.calls.length,1);
});
test('notification calls the shared resolver while retaining low-data gate',()=>{
  const enrich=board.slice(board.indexOf('async function enrich'),board.indexOf('function actorName'));
  assert.match(enrich,/insightLowData==="1"\)return rows/);
  assert.match(enrich,/await resolveCreatorIcons\(ids\)/);
  assert.doesNotMatch(enrich,/fetch\(/);
});

test('empty IDs cause no request and cached icons survive remount',async()=>{
  const storage=new Map(), h=harness({storage});
  assert.equal((await h.resolveCreatorIcons([])).size,0);
  assert.equal(h.calls.length,0);
  await h.resolveCreatorIcons(['cached']);
  const next=harness({storage});
  assert.equal((await next.resolveCreatorIcons(['cached'])).get('cached'),'https://assets.example/cached.png');
  assert.equal(next.calls.length,0);
});
