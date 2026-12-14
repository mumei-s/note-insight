import test from 'node:test';
import assert from 'node:assert/strict';
import * as React from 'react';
import {sceneFixture,pause} from './react-scene-fixture.mjs';

const records=(id,at)=>({id,notification_type:'tip',display_category:'tip',actor_name:'Creator '+id,actor_url:'https://note.com/example',target_url:'https://note.com/example/n/nabcdef',raw_text:'チップを受け取りました',captured_at:at});

for(const noteId of ['ss_yr','tester'])test(noteId+' keeps the current page still until an explicit update',async t=>{
 const now=Date.now()+30000, newest=records('2',new Date(now).toISOString()), old=records('1','2026-12-13T00:00:00Z'), requests=[];
 let changed=false;
 const h=await sceneFixture(t,{fetch:async(url,init)=>{
   const b=JSON.parse(init.body||'{}');
   if(!String(url).includes('insight-notification-feed-final'))return Response.json({ok:true,checked:0,nextCursor:null});
   requests.push(b);
   if(b.action==='recent')return Response.json({ok:true,noteId,rows:changed?[newest]:[],watermark:changed?newest.captured_at:b.since});
   return Response.json({ok:true,noteId,rows:changed?[newest,old]:[old],total:changed?2:1,statusCounts:{all:changed?2:1}});
 }});
 const timers=[]; const realInterval=h.w.setInterval.bind(h.w);
 h.w.setInterval=(f,ms)=>{timers.push(ms);return realInterval(f,ms)};
 h.w.localStorage.setItem('mumei-insight-access-token','fixture');
 h.w.localStorage.setItem('mumei-notification-reclassify-version:'+noteId,'action-v28-context:evidence-v2-articles');
 const C=h.load('src/member-insight-notifications-final.tsx').MemberInsightNotificationsFinal;
 await h.render(C,{noteId});
 const d=h.w.document, ids=()=>[...d.querySelectorAll('.minf-list [data-notification-row]')].map(el=>el.dataset.notificationRow);
 assert.deepEqual(ids(),['1']);
 assert.ok(!timers.includes(30000)&&!timers.includes(600000)&&!timers.includes(6000));
 const recentsBefore=requests.filter(b=>b.action==='recent').length;
 changed=true;
 await React.act(async()=>{h.w.dispatchEvent(new h.w.Event('focus'));h.w.dispatchEvent(new h.w.Event('pageshow'));await pause()});
 assert.equal(requests.filter(b=>b.action==='recent').length,recentsBefore+1);
 assert.equal(requests.filter(b=>!b.action).length,1);
 assert.deepEqual(ids(),['1']);
 const action=[...d.querySelectorAll('button')].find(b=>b.textContent==='新着・変更 1件を表示');
 assert.ok(action);
 await h.click(action);
 assert.deepEqual(ids(),['2','1']);
 assert.ok([...d.querySelectorAll('button')].some(b=>b.textContent==='今すぐ更新'));
 assert.equal(requests.filter(b=>!b.action).length,2);
});

test('return restores the same notification ID at the same viewport offset',async t=>{
 const noteId='tester', old=records('1','2026-12-13T00:00:00Z');
 const h=await sceneFixture(t,{fetch:async(url,init)=>{
  const body=JSON.parse(init.body||'{}');
  return Response.json({ok:true,checked:0,noteId,rows:body.action==='recent'?[]:[old],total:1});
 }});
 h.w.localStorage.setItem('mumei-insight-access-token','fixture');
 const d=h.w.document,C=h.load('src/member-insight-notifications-final.tsx').MemberInsightNotificationsFinal;
 let scrollY=500, cardTop=150; const calls=[];
 Object.defineProperty(h.w,'scrollY',{get:()=>scrollY});
 h.w.scrollTo=({top})=>{calls.push(top);scrollY=top};
 h.w.HTMLElement.prototype.getBoundingClientRect=function(){return {top:cardTop,bottom:cardTop+220}};
 await h.render(C,{noteId});
 assert.ok(d.querySelector('[data-notification-row="1"]'));
 h.w.dispatchEvent(new h.w.Event('pagehide'));
 await h.render(()=>null,{});
 scrollY=250;cardTop=450;
 await h.render(C,{noteId});
 await React.act(async()=>{await new Promise(r=>setTimeout(r,70))});
 assert.equal(calls.at(-1),550);
});
