import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
import ts from 'typescript';
import {sceneFixture} from './react-scene-fixture.mjs';

test('保存済みDMの相手検索、全体と会話別の本文検索、最初・最後・番号移動と検索解除',async t=>{
 const calls=[],people=Array.from({length:101},(_,i)=>({person_key:'note:peer'+i,peer_name:'相手'+i,peer_note_id:'peer'+i,thread_keys:['r'+i]}));
 const matches=Array.from({length:121},(_,i)=>({message_key:'m'+i,body:'検索対象'+i,thread_key:'r100'}));
 const h=await sceneFixture(t,{dependencies:{
   './owner-note-actions':{OwnerNoteActions:()=>null},
   './creator-avatar':{CreatorAvatar:()=>null,resolveCreatorIcons:()=>[]},
   './insight-account-store':{INSIGHT_TOKEN_KEY:'fixture-token',currentStoredInsightAccount:()=>({noteId:'tester'})},
   './insight-release':{CURRENT_DM_VERSION:'1.4.10',fetchInsightRelease:async()=>({dmVersion:'1.4.10'}),versionDiffers:()=>false},
 },fetch:async(_,init)=>{
   const b=JSON.parse(init.body);calls.push(b);
   if(b.action==='people')return Response.json({ok:true,rows:people});
   if(b.action==='person_messages')return Response.json({ok:true,rows:[{message_key:'normal',body:'通常の会話'}],total:1});
   if(b.action==='search_messages')return Response.json({ok:true,noteId:'tester',appliedQuery:b.query,personKey:b.personKey||null,page:b.page,pageSize:50,total:matches.length,rows:matches.slice((b.page-1)*50,b.page*50)});
   return Response.json({ok:true,paired:true,messages:1001,threads:101,readerStatus:[],lastSync:null,lastMessageSavedAt:'2026-10-14T01:00:00Z'});
 }});
 h.w.localStorage.setItem('fixture-token','session');
 await h.render(h.load('src/member-insight-dm.tsx').MemberInsightDm,{active:true});
 const doc=h.w.document,input=label=>doc.querySelector('input[aria-label="'+label+'"]'),click=name=>h.click([...doc.querySelectorAll('button')].find(b=>b.textContent===name));
 const before=calls.length;
 assert.equal(doc.querySelectorAll('.midm-thread-open').length,50);
 await h.change(input('DM相手の名前・ID'),'相手１００');
 assert.match(doc.querySelector('.midm-thread-open').textContent,/相手100/);
 await h.change(input('DM相手の名前・ID'),'@PEER100');
 assert.equal(doc.querySelectorAll('.midm-thread-open').length,1);
 await h.change(input('すべてのDM本文'),'検索対象');
 assert.equal(calls.length,before);
 await click('本文を検索');
 assert.equal(doc.querySelectorAll('.midm-search-results .midm-message').length,50);
 await click('最後');
 assert.equal(doc.querySelectorAll('.midm-search-results .midm-message').length,21);
 assert.match(doc.querySelector('.midm-search-results').textContent,/検索対象120/);
 await h.change(input('ページ番号'),'２');await click('移動');await click('最初');
 assert.deepEqual(calls.filter(b=>b.action==='search_messages').map(b=>b.page),[1,3,2,1]);
 assert.equal(calls.at(-1).personKey,undefined);
 await click('検索解除');await h.click(doc.querySelector('.midm-thread-open'));
 await h.change(input('この相手とのDM本文'),'検索対象');await click('本文を検索');await click('最後');
 assert.equal(calls.at(-1).personKey,'note:peer100');
 assert.equal(calls.at(-1).page,3);
 await click('検索解除');
 assert.match(doc.querySelector('.midm-messages').textContent,/通常の会話/);
 assert.equal(calls.filter(b=>b.action==='person_messages').length,1);
 assert.doesNotMatch(JSON.stringify(h.w.localStorage),/検索対象/);
});

for(const noteId of ['member','ss_yr'])test('DM検索はログイン本人の未置換本文だけを照会し、1000件以降のルームにも対応 '+noteId,async()=>{
 const calls=[],threads=Array.from({length:1001},(_,i)=>({thread_key:'r'+i,peer_note_id:i===1000?'alice':'bob'}));
 const db={from(table){
   const query={table};calls.push(query);
   const chain={
    maybeSingle:()=>({data:table==='insight_member_sessions'?{application_id:'mine',expires_at:'2099-01-01'}:{id:'mine',note_id:noteId,status:'active'}}),
    range:(a,b)=>{query.range=[a,b];return table==='insight_dm_threads'?{data:threads.slice(a,b+1)}:{data:[],count:123}},
   };
   for(const op of ['select','eq','is','ilike','order','in'])chain[op]=(...args)=>{(query[op]??=[]).push(args);return chain};
   return chain;
 }};
 let handle;
 const source=readFileSync('supabase/functions/insight-dm-feed/index.ts','utf8').replace(/^import[^\n]+\n/,'');
 vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,{URL,Request,Response,TextEncoder,crypto:webcrypto,createClient:()=>db,Deno:{env:{get:()=>''},serve:fn=>handle=fn}});
 const search=payload=>handle(new Request('https://example.invalid',{method:'POST',headers:{'X-Insight-Token':'fixture'},body:JSON.stringify({action:'search_messages',member_id:'other',...payload})}));
 const res=await search({query:'100%_ok',page:3,personKey:'note:alice'});
 assert.equal(res.status,200);
 assert.equal((await res.json()).total,123);
 const messages=calls.find(q=>q.table==='insight_dm_messages');
 assert.deepEqual(messages.range,[100,149]);
 assert.deepEqual(messages.is,[['meta->>superseded_by',null]]);
 assert.deepEqual(messages.ilike,[['body','%100\\%\\_ok%']]);
 assert.equal(JSON.stringify(messages.in),JSON.stringify([['thread_key',['r1000']]]));
 const rooms=calls.filter(q=>q.table==='insight_dm_threads');
 assert.deepEqual(rooms.map(q=>q.range),[[0,999],[1000,1999]]);
 for(const q of [messages,...rooms])assert.deepEqual(q.eq,[['member_id',noteId==='ss_yr'?'owner':'mine']]);
 assert.equal((await search({query:'*'})).status,400);
 assert.equal((await search({query:'test',page:-2})).status,400);
});
