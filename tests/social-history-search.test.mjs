import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as React from 'react';
import {sceneFixture,pause} from './react-scene-fixture.mjs';

const source=readFileSync('supabase/functions/insight-social-events/index.ts','utf8');
const code=source.slice(source.indexOf('const PERSON_FIELDS='),source.indexOf('Deno.serve('));
function service(globals={}){
 const context=vm.createContext(globals);
 vm.runInContext(ts.transpileModule(code+'\nthis.api={comparisonWindow,matchingSocialPeople,investigateUnknown,investigate};',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,context);
 return context.api;
}
const people=Array.from({length:1105},(_,i)=>({
 person_key:'p'+i,actor_name:i<1000?'通常の人物'+i:'検索対象'+i,actor_url:'https://note.com/'+(i<1000?'peer':'late_id')+i,
 following_rank:i+1,is_following:true,relation:'mutual',active:false,first_seen_at:'2026-01-01',last_seen_at:'2026-01-02'
}));
test('1,000人の枠を選んだときだけ検索範囲を制限し、全保存では名前・note IDで範囲外と過去の人物を探せる',()=>{
 const api=service(),all=[...people,{person_key:'retired',actor_name:'検索対象（過去）',relation:'none'}];
 const query={query:'検索対象',relationship:'all'};
 assert.equal(api.comparisonWindow(all,{...query,window:'latest'}).rows.length,0);
 assert.equal(api.comparisonWindow(all,{...query,window:'all'}).rows.length,106);
 assert.equal(api.comparisonWindow(all,{...query,window:'all',relationship:'mutual'}).rows.length,105);
 assert.equal(api.matchingSocialPeople(all,'  ＠LATE_ID  ').length,105);
 assert.equal(api.matchingSocialPeople(all,'note').length,0,'URLのドメイン名はIDに含めない');
});

test('未特定の調査候補も人物の絞り込み後にページを切り、候補数と元の減少数を区別する',async()=>{
 const db={from(table){
  const rows=table==='insight_relations'?people:[];
  const q={select:()=>q,eq:()=>q,order:()=>q,limit:()=>q,range:async(a,b)=>({data:rows.slice(a,b+1)}),
   maybeSingle:async()=>({data:{detected_at:'2026-04-01',direction:'followers',change_count:2}})};
  return q;
 }};
 const result=await service({db}).investigateUnknown('owner','unknown:7',3,'@late_id');
 assert.equal(result.candidateTotal,105);assert.equal(result.candidatePages,3);assert.equal(result.candidates.length,5);
 assert.ok(result.candidates.every(row=>row.actor_url.includes('late_id')&&!row.identity_exact));
 assert.equal(result.event.change_count,2);assert.equal(result.unverified,people.length);
});

test('人物の確認履歴と増減履歴の片方だけが最終ページに届く場合も表示する',async()=>{
 const db={from(table){
  const q={select:()=>q,eq:()=>q,order:()=>q,maybeSingle:async()=>({data:null}),
   range:async()=>table==='insight_social_comparison_history'?{error:{code:'PGRST103'}}:{data:[{id:'last'}],count:101},
   then:resolve=>resolve({data:[]})};
  return q;
 }};
 const result=await service({db}).investigate('owner','peer',3);
 assert.equal(result.inspectionPages,3);assert.equal(result.events[0].id,'last');assert.equal(result.relationshipHistory.length,0);
});

async function fixture(t,noteId){
 const calls=[],api=service();
 const fetch=async(_url,init)=>{
  const req=JSON.parse(init.body);calls.push(req);
  const {action,page,query,window}=req;
  if(action==='investigate'){
   if(req.personKey.startsWith('unknown:')){
    return Response.json({ok:true,basis:'count_only_investigation',event:{change_count:1},appliedQuery:query||'',candidateTotal:103,candidatePages:3,candidatePage:page,candidates:[people[1000+page]]});
   }
   return Response.json({ok:true,events:[],relationshipHistory:[],inspectionPages:19,inspectionPage:page});
  }
  const choices=action==='comparison'?api.comparisonWindow(people,req).rows:api.matchingSocialPeople(window==='all'?people:people.slice(0,1000),query);
  const rows=choices.slice((page-1)*50,page*50);
  if(action==='investigation'&&!query)rows[0]={person_key:'unknown:44',event_type:'removed'};
  return Response.json({ok:true,noteId,window,total:choices.length,rows});
 };
 const h=await sceneFixture(t,{fetch,dependencies:{
  './insight-view-lifecycle':{fetchInsightResource:fetch,canRetainInsightView:()=>true},
  './creator-avatar':{CreatorAvatar:()=>null,resolveCreatorIcons:async()=>new Map()},
  './owner-note-actions':{OwnerNoteActions:({children})=>children},
  './insight-account-store':{INSIGHT_TOKEN_KEY:'token',readStoredInsightAccounts:()=>[{memberToken:'test',noteId}]},
  './insight-member-db-fallback':{memberReadAuthFailure:()=>false,memberDbReadFallback:async()=>{throw Error('offline')}}
 }});
 const {w}=h,doc=w.document;
 w.localStorage.setItem('token','test');
 const timeout=w.setTimeout.bind(w);w.setTimeout=(fn,ms)=>timeout(fn,ms===250?0:ms);
 const settle=()=>React.act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));await pause()});
 const component=h.load('src/member-insight-social-v2.tsx').MemberInsightSocialV2;
 await h.render(component,{});await settle();
 const click=async(label,selector='')=>{
  const el=[...doc.querySelectorAll(selector+' button')].find(button=>button.textContent===label);
  assert.ok(el,label);await h.click(el);await settle();
 };
 const search=async(value,selector='.mis2-search input')=>{await h.change(doc.querySelector(selector),value);await settle()};
 return {...h,component,calls,click,search,doc,settle};
}
for(const account of ['member','ss_yr'])test(account+'の照合・フォロワー・フォロー・増減・未確認を保存全体から検索して最後と最初へ直接移動できる',async t=>{
 const h=await fixture(t,account);
 for(const [section,action,direction] of [
  ['','comparison'],['個別の履歴','people','followers'],['フォロー中','people','followings'],
  ['増減履歴','events','followings'],['未確認・人数のみ','investigation','followings']
 ]){
  if(section)await h.click(section);
  if(action!=='comparison')await h.click('最新1,000人');
  await h.search('@late_id');
  const req=h.calls.at(-1);
  assert.equal(req.action,action);assert.equal(req.direction,direction);assert.equal(req.query,'@late_id');
  assert.equal(req.window,'all');assert.equal(req.pageSize,50);assert.equal(req.page,1);
  if(action==='comparison')assert.equal(req.relationship,'all');
  const count=h.calls.length;await h.click('最後');
  assert.deepEqual(h.calls.at(-1),{...req,page:3});
  assert.equal(h.calls.length,count+1);assert.equal(h.doc.querySelectorAll('.mis2-list article').length,5);
  if(action==='comparison'||action==='events'){
   await h.render(()=>null);await h.render(h.component,{});await h.settle();
   assert.equal(h.doc.querySelector('.mis2-search input').value,'@late_id');
   assert.equal(h.doc.querySelectorAll('.mis2-list article').length,5);
   assert.equal(h.calls.length,count+1,'復帰時も確認済みの検索結果の最終ページを使う');
  }
  await h.click('最初');assert.equal(h.calls.length,count+1,'確認済みの先頭を再利用');
  assert.equal(h.doc.querySelectorAll('.mis2-list article').length,50);
  await h.search('');
 }
});

test('人物調査で番号と最後へ移動でき、未特定の候補で検索語を保ってページを送れる',async t=>{
 const h=await fixture(t,'ss_yr');
 await h.click('個別の履歴');await h.click('調査','.mis2-list');
 await h.click('最後','.mis2-inspection');assert.equal(h.calls.at(-1).page,19);
 await h.search('８','.mis2-inspection input[aria-label="ページ番号"]');await h.click('移動','.mis2-inspection');
 assert.equal(h.calls.at(-1).page,8);
 await h.click('未確認・人数のみ');await h.click('不明分を調査','.mis2-list');
 await h.search('検索対象','.mis2-inspection input[type="search"]');await h.click('検索','.mis2-inspection');
 await h.click('最後','.mis2-inspection');assert.deepEqual(h.calls.at(-1),{action:'investigate',personKey:'unknown:44',query:'検索対象',page:3});
 await h.click('解除','.mis2-inspection');assert.equal(h.calls.at(-1).query,undefined);assert.equal(h.calls.at(-1).page,1);
 assert.equal(h.doc.querySelector('.mis2-inspection input[type="search"]').value,'');
});
