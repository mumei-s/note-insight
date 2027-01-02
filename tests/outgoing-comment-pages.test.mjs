import test from 'node:test';
import assert from 'node:assert/strict';
import { sceneFixture, pause } from './react-scene-fixture.mjs';
import * as React from 'react';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const count=123;
const data=Array.from({length:count},(_,i)=>({id:'self:nA:nc'+i,articleKey:'nA',commentKey:'nc'+i,parentKey:null,bodyPreview:'本文'+i,authorUrl:'https://note.com/self'}));
async function example(t,withTotal){
 const calls=[];
 const h=await sceneFixture(t,{fetch:async(_,init)=>{
  const body=JSON.parse(init.body);calls.push(body);
  const {page,pageSize}=body;
  return Response.json({ok:true,noteId:'self',page,pageSize,rows:data.slice((page-1)*pageSize,page*pageSize),hasMore:page*pageSize<count,...(withTotal&&body.includeTotal?{total:count}:{}),permission:{enabled:false,activeDeviceCount:0}});
 }});
 h.w.localStorage.setItem('mumei-insight-access-token','token-a');
 const C=h.load('src/member-insight-outgoing-comments.tsx').MemberInsightOutgoingComments;
 await h.render(C,{noteId:'self'});
 await React.act(async()=>{h.w.document.querySelector('.mioc').open=true;await new Promise(r=>h.w.setTimeout(r,5));await pause()});
 const buttons=()=>[...h.w.document.querySelectorAll('.mioc nav button')];
 const press=s=>h.click(buttons().find(x=>x.textContent===s));
 const items=()=>[...h.w.document.querySelectorAll('.mioc-entry summary span')].map(e=>e.textContent);
 return {...h,calls,press,items};
}
for(const withTotal of [true,false]){
 test('自分のコメント履歴は指定ページだけ表示し、オフライン保存は先頭のまま '+(withTotal?'新API':'旧API'),async t=>{
  const h=await example(t,withTotal);
  assert.equal(h.calls.length,1);
  await h.press('最後');
  assert.equal(h.items()[0],'本文120');
  assert.equal(h.w.document.querySelectorAll('.mioc-entry').length,3);
  if(withTotal)assert.deepEqual(h.calls.map(c=>c.page),[1,7]);
  else assert.ok(h.calls.length<=6);
  const saved=h.load('src/insight-saved-view.ts').readSavedInsightView('outgoing-comments',{account:'self',token:'token-a'});
  assert.equal(saved.value.rows[0].bodyPreview,'本文0');
  await h.change(h.w.document.querySelector('.mioc nav input'),'3');await h.press('移動');
  assert.equal(h.calls.at(-1).page,3);assert.equal(h.items()[0],'本文40');
  await h.press('最初');assert.equal(h.items()[0],'本文0');
 });
}
test('sent history count validates against the archived RPC and excludes invalid identifiers',async()=>{
 const code=readFileSync('supabase/functions/insight-outgoing-comment-history/index.ts','utf8');
 const list=code.slice(code.indexOf('async function list('),code.indexOf('async function detail('));
 const calls=[];
 const db={rpc:(_name,{p_page:n,p_page_size:size})=>{calls.push(n);return Promise.resolve({data:{hasMore:n*size<count,rows:data.slice((n-1)*size,n*size)}})},from:table=>{
  const f={select:()=>f,eq:()=>f,in:()=>f,limit:()=>f,then:resolve=>resolve(table==='insight_outgoing_activity'?{count:1401}:{data:[]})};return f;
 }};
 const compiled=ts.transpileModule(list,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
 const run=vm.runInNewContext(compiled+';list',{db,scopes:()=>['member'],permission:async()=>({enabled:true,activeDeviceCount:1}),SOURCE:'test',links:()=>({})});
 const res=await run({noteId:'self',scope:'member'},{page:1,pageSize:20,includeTotal:true});
 assert.equal(res.total,count);assert.equal(res.rows.length,20);assert.ok(calls.length<=10);
});
