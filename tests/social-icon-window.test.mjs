import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {runInNewContext} from 'node:vm';

const src=readFileSync('src/member-insight-social-v2.tsx','utf8');
const code=stripTypeScriptTypes(src.slice(src.indexOf('function noteId('),src.indexOf('function isUnknown(')));
const settle=()=>new Promise(resolve=>setImmediate(resolve));

function fixture({fallback=false,hold=false}={}){
 const calls=[],applied=[],observers=[],replies=[];
 const document={visibilityState:'visible',documentElement:{dataset:{}}};
 const window=fallback?{}:{IntersectionObserver:class {
  constructor(show,{rootMargin}){this.show=show;this.margin=rootMargin;this.targets=[];observers.push(this)}
  observe(target){this.targets.push(target)}
  disconnect(){this.closed=true}
 }};
 const resolveCreatorIcons=async(ids,ttl)=>{
  calls.push({ids:Array.from(ids),ttl});
  if(hold)await new Promise(r=>replies.push(r));
  return new Map(ids.map(id=>[id,'https://icons.example/'+id]));
 };
 const watch=runInNewContext(code+'\nwatchSocialIcons',{window,document,resolveCreatorIcons,URL,setTimeout,clearTimeout});
 const rows=Array.from({length:50},(_,i)=>({actor_url:'https://note.com/user'+i,actor_image_url:'previous'}));
 rows[8]=rows[1];rows[2]={actor_url:null};
 const list={children:rows.map(()=>({}))};
 let current=true;
 const page={rows,checked:new Set(),valid:()=>current,apply:images=>applied.push(images)};
 const start=()=>watch(list,page);
 const show=(...indexes)=>observers.at(-1).show(indexes.map(i=>({target:list.children[i],isIntersecting:true})));
 return {calls,applied,observers,replies,document,page,start,show,invalidate:()=>{current=false}};
}

test('50件中、近くに来た人物だけを重複なく照合し、下の人物もスクロールで確認する',async()=>{
 const h=fixture({hold:true}),stop=h.start();
 assert.equal(h.calls.length,0);
 assert.equal(h.observers[0].margin,'240px 0px');
 h.show(1,8,2,4);h.show(1,8);
 assert.deepEqual(h.calls,[{ids:['user1','user4'],ttl:60000}]);
 h.replies.shift()();await settle();h.show(1,8,4);
 assert.equal(h.calls.length,1);
 h.show(45);h.show(48);h.show(49);
 const observer=h.observers[0];observer.show([{target:observer.targets.at(-5),isIntersecting:false}]);
 assert.equal(h.calls.length,1);await new Promise(r=>setTimeout(r,130));assert.deepEqual(h.calls[1].ids,['user48','user49']);
 h.replies.shift()();await settle();
 assert.equal(h.applied.length,2);stop();assert.equal(h.observers[0].closed,true);
});

test('ページ復帰は確認済み人物を再取得せず、更新後の再確認は妨げない',async()=>{
 const h=fixture(),stop=h.start();h.show(30);await settle();stop();
 const resume=h.start();h.show(30,31);await settle();resume();
 h.page.checked=new Set();
 const refresh=h.start();h.show(30,31);await settle();refresh();
 assert.deepEqual(h.calls.map(c=>c.ids),[['user30'],['user31'],['user30','user31']]);
});

test('通信節約・非表示・画面離脱・アカウント切替では追加取得や古い画像反映をしない',async()=>{
 for(const cancel of ['low','hidden','stop','account']){
  const h=fixture({hold:true}),stop=h.start();h.show(12);
  if(cancel==='low')h.document.documentElement.dataset.insightLowData='1';
  if(cancel==='hidden')h.document.visibilityState='hidden';
  if(cancel==='stop')stop();
  if(cancel==='account')h.invalidate();
  h.show(13);h.replies.shift()();await settle();
  assert.equal(h.calls.length,1);assert.equal(h.applied.length,0);assert.equal(h.page.checked.size,0);
 }
});

test('非対応ブラウザでは従来通りまとめて取得し、同一IDを一度だけ要求する',async()=>{
 const h=fixture({fallback:true}),stop=h.start();await settle();stop();
 assert.equal(h.calls.length,1);assert.equal(h.calls[0].ids.length,48);
 assert.equal(h.applied[0].get('user49'),'https://icons.example/user49');
});
