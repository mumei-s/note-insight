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

test('owner notification freshness reuses the verified delta, deduplicates and leaves instant reactions alone',async t=>{
 const noteId='ss_yr', at=new Date().toISOString(), old=new Date(Date.now()-25*3600000).toISOString();
 const notice=(id,kind,atOverride=at)=>({...records(id,at),raw_text:kind,occurred_at:atOverride,notification_type:kind,display_category:kind,target_title:'対象 '+id});
 const first=[{...notice('a','my_article_magazine_added'),raw_text:'記事をマガジンに追加しました。',target_url:'https://note.com/test/n/nab0123456789'},notice('old','membership_join',old),notice('like','like'),notice('comment','comment')];
 const extra=['buzz','tip','purchase','membership_join','rating'].map((kind,i)=>notice('new'+i,kind));
 const requests=[];
 let changed=false;
 const h=await sceneFixture(t,{fetch:async(url,init)=>{
   const b=JSON.parse(init.body||'{}');
   if(!String(url).includes('insight-notification-feed-final'))return Response.json({ok:true,checked:0,nextCursor:null});
   requests.push(b);
   return Response.json({ok:true,noteId,rows:b.action==='recent'?(changed?[...extra,extra[1],first[2]]:[]):first,total:first.length});
 }});
 h.w.localStorage.setItem('mumei-insight-access-token','fixture');
 h.w.localStorage.setItem('mumei-notification-reclassify-version:'+noteId,'action-v28-context:evidence-v2-articles');
 const C=h.load('src/member-insight-notifications-final.tsx').MemberInsightNotificationsFinal;
 await h.render(C,{noteId});
 const d=h.w.document,preview=()=>d.querySelector('.minf-personal-fresh'),items=()=>[...preview().querySelectorAll('li')].map(x=>x.textContent);
 assert.equal(items().length,2);assert.match(items()[0],/自分の記事追加/);
 assert.match(preview().querySelector('summary').textContent,/新着あり · 1件/);
 const tools=d.querySelector('.minf-owner-tools');
 assert.equal(tools.open,false);
 assert.equal(d.querySelector('.minf-head .minf-note'),null);
 assert.match(tools.textContent,/自分のコメント保存/);
 assert.match(tools.textContent,/自分のコメント履歴/);
 assert.match(tools.textContent,/月別の圧縮履歴/);
 assert.match(tools.textContent,/note通知を開く/);
 assert.ok(!tools.contains(d.querySelector('.minf-quick')));
 const beforeTools=requests.length;
 tools.querySelector('summary').click();
 assert.equal(tools.open,true);
 assert.equal(requests.length,beforeTools);
 const entry=preview().querySelector('.minf-personal-fresh-entry'),url=h.w.location.href;
 assert.equal(entry.open,false);
 assert.equal(entry.querySelector('summary a'),null);
 assert.equal(entry.querySelector('.minf-personal-fresh-detail p').textContent,'記事をマガジンに追加しました。');
 assert.equal(entry.querySelector('a').href,'https://note.com/test/n/nab0123456789');
 const beforeOpen=requests.length;
 entry.querySelector('summary').click();
 assert.equal(entry.open,true);
 assert.equal(h.w.location.href,url);
 assert.equal(requests.length,beforeOpen);
 const before=requests.length;
 changed=true;
 await React.act(async()=>{h.w.dispatchEvent(new h.w.Event('focus'));await pause()});
 assert.equal(requests.length,before+1);
 assert.equal(items().length,7);
 assert.match(items().join(' '),/話題.*|チップ・サポート/);
 for(const label of ['話題','チップ・サポート','購入','メンシプ参加','高評価'])assert.ok(items().some(x=>x.includes(label)),label);
 assert.equal(preview().open,false);
 assert.deepEqual([...d.querySelectorAll('.minf-list [data-notification-row]')].map(x=>x.dataset.notificationRow).sort(),first.map(x=>x.id).sort());
});

test('owner inbox pages locally at 300, uses captured names and icons, and preserves the magazine filter',async t=>{
 const noteId='ss_yr',now=Date.now();
 const notices=Array.from({length:345},(_,i)=>({...records('n'+i,new Date(now-(i+0.5)*3600000).toISOString()),
   ...(i===0?{actor_url:'https://note.com/personal',actor_name:'personal',raw_text:'ひまわりさんが参加しました'}:i===1||i===2?{actor_url:'https://note.com/hidden',actor_name:'hidden',notification_type:i===1?'magazine_article_added':'my_article_magazine_added',display_category:i===1?'magazine_article_added':'my_article_magazine_added'}:{}),
   actor_image_url:i===0?'https://assets.st-note.com/production/uploads/images/1122/picture.jpg?width=1200':i===1?'https://unrelated.example/icon.png':null}));
 const requests=[];
 const h=await sceneFixture(t,{fetch:async(url,init)=>{
   const b=JSON.parse(init.body||'{}');
   requests.push([String(url),b]);
   return Response.json({ok:true,noteId,rows:b.action==='recent'?[]:notices.slice(0,1),total:1});
 }});
 h.w.document.documentElement.dataset.insightLowData='1';
 h.w.localStorage.setItem('mumei-insight-access-token','fixture');
 h.w.localStorage.setItem('mumei-notification-board:'+noteId,JSON.stringify(notices));
 h.w.localStorage.setItem('mumei-notification-reclassify-version:'+noteId,'action-v28-context:evidence-v2-articles');
 const C=h.load('src/member-insight-notifications-final.tsx').MemberInsightNotificationsFinal;
 await h.render(C,{noteId,primaryInbox:true});
 const d=h.w.document,panel=d.querySelector('.minf-personal-fresh'),rows=()=>[...panel.querySelectorAll('.minf-personal-fresh-entry')];
 assert.equal(panel.open,true);
 assert.equal(rows().length,300);
 assert.match(rows()[0].textContent,/ひまわり/);
 assert.equal(rows()[0].querySelector('strong').textContent,'ひまわり');
 assert.match(panel.querySelector('summary').textContent,/新着あり · 23件/);
 assert.ok(!rows().some(row=>row.querySelector('summary').textContent.includes('マガジン記事追加')));
 const icon=rows()[0].querySelector('img');
 assert.equal(icon.getAttribute('loading'),'lazy');
 assert.match(icon.src,/width=80$/);
 const initial=requests.length;
 const filter=async enabled=>React.act(async()=>{h.w.dispatchEvent(new h.w.MessageEvent('message',{origin:h.w.location.origin,data:{source:'mumei-notification-status-bridge-v1',type:'state',noteId,ownerInboxFilter:{enabled,ids:['hidden'],names:{hidden:'非表示対象'}}}}));await pause()});
 await filter(false);
 assert.match(panel.querySelector('.minf-personal-pages').textContent,/保存分 345件/);
 assert.equal(rows()[1].querySelector('strong').textContent,'非表示対象');
 assert.equal(rows()[1].querySelector('img'),null);
 await filter(true);
 assert.match(panel.querySelector('.minf-personal-pages').textContent,/保存分 344件/);
 assert.match(rows()[1].querySelector('summary').textContent,/非表示対象/);
 await h.click(panel.querySelector('.minf-personal-pages button:last-child'));
 assert.equal(rows().length,44);
 assert.match(rows().at(-1).textContent,/Creator n344/);
 await h.click(panel.querySelector('.minf-personal-pages button:first-child'));
 assert.equal(rows().length,300);
 assert.equal(requests.length,initial);
 assert.ok(requests.every(([url])=>!url.includes('creator-icons')));
});
