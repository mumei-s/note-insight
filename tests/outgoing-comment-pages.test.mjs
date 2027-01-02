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
  if(body.query&&withTotal){
   const filtered=body.query==='投稿先'?data.slice(40):[];
   return Response.json({ok:true,noteId:'self',page,pageSize,appliedQuery:body.query,total:filtered.length,rows:filtered.slice((page-1)*pageSize,page*pageSize),hasMore:page*pageSize<filtered.length,permission:{enabled:false,activeDeviceCount:0}});
  }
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

test('送信コメントの検索は入力中に通信せず、条件を維持して最後まで移動し、解除で先頭に戻る',async t=>{
 const h=await example(t,true),form=h.w.document.querySelector('.mioc [role=search]');
 const input=form.querySelector('input'),submit=form.querySelector('[type=submit]');
 await h.change(input,' 投稿先 ');
 assert.equal(h.calls.length,1);
 await h.click(submit);
 assert.equal(h.items()[0],'本文40');
 assert.equal(h.load('src/insight-saved-view.ts').readSavedInsightView('outgoing-comments',{account:'self',token:'token-a'}).value.rows[0].bodyPreview,'本文0');
 await h.change(input,'未送信の語');await h.press('最後');
 assert.deepEqual(h.calls.map(c=>[c.page,c.query]),[[1,undefined],[1,'投稿先'],[5,'投稿先']]);
 assert.deepEqual(h.items(),['本文120','本文121','本文122']);
 await h.click(submit);assert.equal(h.items().length,0);
 assert.match(h.w.document.body.textContent,/一致するコメントはありません/);
 await h.click(form.querySelector('[type=button]'));
 assert.equal(h.calls.at(-1).query,undefined);assert.equal(h.items()[0],'本文0');
});
test('旧APIの未検索ページを検索結果として表示しない',async t=>{
 const h=await example(t,false),form=h.w.document.querySelector('.mioc [role=search]');
 await h.change(form.querySelector('input'),'投稿先');await h.click(form.querySelector('[type=submit]'));
 assert.match(h.w.document.querySelector('.mioc [role=alert]').textContent,/確認できません/);
 assert.doesNotMatch(h.w.document.body.textContent,/の検索結果/);
});
test('送信コメントの検索は本人の保存済み本文・名前・IDに限定し、指定ページのプレビューのみ返す',async()=>{
 const code=readFileSync('supabase/functions/insight-outgoing-comment-history/index.ts','utf8');
 const snippet=code.slice(code.indexOf('const SOURCE='),code.indexOf('async function detail('));
 const trace=[],raw={account:'self',article_key:'nA',comment_key:'nc1',parent_key:null,client_id:'self:nA:nc1'};
 const row={event_key:'note-comment:nA:nc1',actor_key:'self',subject_url:'https://note.com/peer_name/n/nA',message:'長'.repeat(180)+'本文',raw_data:raw};
 const db={from(table){
  const rows=table==='insight_relations'?[{actor_url:'https://note.com/peer_name'},{actor_url:'https://other.example/name'}]:[row];
  const chain=new Proxy({},{get:(_,op)=>op==='then'?resolve=>resolve({data:rows,count:table==='insight_outgoing_activity'?41:rows.length}):(...args)=>{trace.push([table,op,...args]);return chain;}});
  return chain;
 }};
 const compiled=ts.transpileModule(snippet,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
 const run=vm.runInNewContext(compiled+';list',{db,URL,Error});
 const m={noteId:'self',id:'mine',scope:'mine'};
 const res=await run(m,{page:3,pageSize:20,query:' 本文_%,") ',member_id:'injected'});
 assert.deepEqual([res.page,res.appliedQuery,res.total,res.hasMore],[3,'本文_%,")',41,false]);
 assert.equal(res.rows[0].bodyPreview.length,180);assert.equal(res.rows[0].body,undefined);
 const expression=trace.find(([,op])=>op==='or')[2];
 for(const col of ['message','actor_name','subject_title','subject_url'])assert.ok(expression.includes(col+'.ilike.'));
 assert.ok(expression.includes('本文\\\\_\\\\%,\\"'));assert.ok(expression.includes('(peer_name)/n/'));
 assert.doesNotMatch(JSON.stringify(trace),/injected|other\.example/);
 assert.deepEqual(trace.filter(([,op,key])=>op==='in'&&key==='member_id').map(t=>t[3].join()),['mine','mine','mine']);
 assert.ok(trace.some(([,op,k,v])=>op==='eq'&&k==='raw_data->>account'&&v==='self'));
 assert.ok(trace.some(([,op,start,end])=>op==='range'&&start===40&&end===59));
 raw.client_id='other:nA:nc1';await assert.rejects(run(m,{query:'検索'}),/READ_FAILED/);
 for(const query of ['*','a'.repeat(81),{},'A\nB'])await assert.rejects(run(m,{query}),/INVALID_QUERY/);
});
