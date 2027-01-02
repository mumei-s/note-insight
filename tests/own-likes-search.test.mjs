import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
import ts from 'typescript';
import * as React from 'react';
import {sceneFixture,pause} from './react-scene-fixture.mjs';

test('本人スキ検索は送信時だけ絞り、記事の公開後・日時・ページ指定と組み合わせる',async t=>{
 const calls=[],rows=Array.from({length:61},(_,i)=>({id:String(i),name:'作者',article:'n000000000001',creator:'alice',title:'タイトル'+i,at:'2026-12-15T04:25:00.000Z',liked:true}));
 const h=await sceneFixture(t,{dependencies:{'./insight-account-store':{INSIGHT_TOKEN_KEY:'fixture-token'},'./owner-note-lamps':{ownerSessionActive:()=>true},'./owner-note-wake':{},'./owner-note-membership':{}},fetch:async(_,init)=>{
   const b=JSON.parse(init.body);calls.push(b);
   return Response.json({ok:true,appliedQuery:b.query,rows:rows.slice((b.page-1)*30,b.page*30),total:rows.length});
 }});
 h.w.localStorage.setItem('fixture-token','session');
 await h.render(h.load('src/member-insight-own-likes.tsx').MemberInsightOwnLikes,{active:true});
 const doc=h.w.document,click=name=>h.click([...doc.querySelectorAll('button')].find(b=>b.textContent===name));
 await React.act(async()=>{doc.querySelector('details').open=true;await new Promise(resolve=>setTimeout(resolve,1));await pause()});
 assert.equal(calls.length,1);
 await h.change(doc.querySelector('input[type="search"]'),'  タイトル  ');
 assert.equal(calls.length,1);
 await click('検索');await click('最後');
 assert.deepEqual(calls.at(-1),{op:'outgoing-likes',query:'タイトル',page:3});
 assert.match(doc.querySelector('ul').textContent,/タイトル60/);
 await h.change(doc.querySelector('input[type="url"]'),'https://note.com/ss_yr/n/n000000000001');
 await click('記事で絞る');
 assert.deepEqual(calls.at(-1),{op:'outgoing-likes',query:'タイトル',page:1,afterArticle:'n000000000001'});
 await h.change(doc.querySelector('input[type="datetime-local"]'),'2026-12-18T09:00');
 assert.deepEqual(calls.at(-1),{op:'outgoing-likes',query:'タイトル',page:1,from:'2026-12-18T00:00:00.000Z'});
 await click('検索解除');
 assert.deepEqual(calls.at(-1),{op:'outgoing-likes',page:1,from:'2026-12-18T00:00:00.000Z'});
});

test('本人スキ検索は本人限定、保存名・ID・記事名・記事キーを件数とページ計算前に照合',async()=>{
 let handle;const calls=[];
 const db={from(table){
  const query={table};calls.push(query);
  const chain={
    maybeSingle:()=>({data:table==='insight_member_sessions'?{id:'session',application_id:'mine'}:{id:'mine'}}),
    range:(a,b)=>{query.range=[a,b];return {data:[],count:61}},
  };
  for(const op of ['select','eq','is','gt','not','like','or','order','gte'])chain[op]=(...args)=>{(query[op]??=[]).push(args);return chain};
  return chain;
 }};
 const env={URL,Request,Response,TextEncoder,TextDecoder,crypto:webcrypto,createClient:()=>db,ownerWake:()=>null,ownerPushWindow:()=>null,Deno:{env:{get:()=>'fixture'},serve:fn=>handle=fn}};
 function load(file,extra={}){
   const source=readFileSync('supabase/functions/insight-owner-actions/'+file,'utf8').replace(/^import[^\n]+\n/gm,'');
   const exports={};
   vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,{...env,...extra,exports});
   return exports;
 }
 load('index.ts',load('protocol.ts'));
 const search=(query,token='fixture')=>handle(new Request('https://example.invalid',{method:'POST',headers:{'X-Insight-Token':token},body:JSON.stringify({op:'outgoing-likes',page:3,query,from:'2026-12-18T00:00:00.000Z'})}));
 assert.equal((await search('alice','')).status,401);
 assert.equal((await search('*')).status,400);
 assert.equal((await search('a'.repeat(101))).status,400);
 const res=await search('@alice_01');
 assert.equal(res.status,200);assert.equal((await res.json()).appliedQuery,'@alice_01');
 assert.ok(calls.find(c=>c.table==='insight_access_applications').eq.some(([k,v])=>k==='note_id'&&v==='ss_yr'));
 const q=calls.at(-1);
 assert.deepEqual(q.range,[60,89]);
 assert.deepEqual(q.like,[['key','outgoing-like/%']]);
 assert.deepEqual(q.gte,[['value->>at','2026-12-18T00:00:00.000Z']]);
 assert.equal(q.select[0][1].count,'exact');
 assert.equal(q.or[0][0],['name','creator','title','article'].map(k=>'value->>'+k+'.ilike."%alice\\\\_01%"').join(','));
});
