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
 await React.act(async()=>{h.w.dispatchEvent(new h.w.Event('focus'));h.w.dispatchEvent(new h.w.Event('pageshow'));await new Promise(resolve=>setTimeout(resolve,210));await pause()});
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
 await React.act(async()=>{h.w.dispatchEvent(new h.w.Event('focus'));await new Promise(resolve=>setTimeout(resolve,210));await pause()});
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
 const icon=rows()[0].closest('li').querySelector('img');
 assert.equal(icon.getAttribute('loading'),'lazy');
 assert.match(icon.src,/width=80$/);
 const initial=requests.length;
 const filter=async enabled=>React.act(async()=>{h.w.dispatchEvent(new h.w.MessageEvent('message',{origin:h.w.location.origin,data:{source:'mumei-notification-status-bridge-v1',type:'state',noteId,ownerInboxFilter:{enabled,ids:['hidden'],names:{hidden:'非表示対象'}}}}));await pause()});
 await filter(false);
 assert.match(panel.querySelector('.minf-personal-pages').textContent,/保存分 345件/);
 assert.equal(rows()[1].querySelector('strong').textContent,'非表示対象');
 assert.equal(rows()[1].closest('li').querySelector('img'),null);
 assert.equal(rows()[0].closest('li').dataset.noticeMarker,'yes');
 assert.equal(rows()[1].closest('li').hasAttribute('data-notice-marker'),false);
 assert.equal(rows()[2].closest('li').dataset.noticeMarker,'yes');
 await filter(true);
 assert.match(panel.querySelector('.minf-personal-pages').textContent,/保存分 344件/);
 assert.match(rows()[1].querySelector('summary').textContent,/非表示対象/);
 assert.equal(rows()[1].closest('li').dataset.noticeMarker,'yes');
 await h.click(panel.querySelector('.minf-personal-pages button:last-child'));
 assert.equal(rows().length,44);
 assert.match(rows().at(-1).textContent,/Creator n344/);
 await h.click(panel.querySelector('.minf-personal-pages button:first-child'));
 assert.equal(rows().length,300);
 assert.equal(requests.length,initial);
 assert.ok(requests.every(([url])=>!url.includes('creator-icons')));
});

test('owner inbox avatar opens a verified creator in the text-only reader without changing the notification',async t=>{
 const noteId='ss_yr',token='avatar-fixture',at=new Date().toISOString(),key='nabcdef123456',patrol=[],writes=[];
 const base=records('owner-avatar',at);
 const notices=[
   {...base,actor_url:'https://note.com/hanako',actor_name:'はなこ',target_url:'https://note.com/ss_yr/n/n0123456789ab'},
   {...base,id:'guessed',actor_url:'https://note.com/guessed',action_actor_url:null,actor_name:'別人かも'},
   {...base,id:'self',actor_url:'https://note.com/ss_yr',actor_name:'自分'},
   {...base,id:'wrong-target',actor_url:null,actor_name:'不明',target_url:'https://note.com/another/n/n0123456789ab'},
 ];
 const h=await sceneFixture(t,{fetch:async(url,init)=>{
   const b=JSON.parse(init.body||'{}');
   assert.notEqual(new URL(url).hostname,'note.com','stay within the INSIGHT reader');
   if(b.op==='enqueue' && ['like','unlike','magazine-batch'].includes(b.request?.action))writes.push(b.request);
   if(String(url).endsWith('/insight-owner-patrol')){
     patrol.push(b);
     if(b.action==='list')return Response.json({ok:true,page:1,pages:1,hasMore:false,checkedAt:at,articles:[{author:'hanako',key,url:'https://note.com/hanako/n/'+key,title:'はなこの記事',likeCount:8}]});
     if(b.action==='read')return Response.json({ok:true,key,creator:'hanako',state:'readable',blocks:[{kind:'text',text:'画像なしで読む本文'}]});
   }
   if(String(url).includes('insight-notification-feed-final')){
     return Response.json({ok:true,noteId,rows:b.action==='recent'?[]:[notices[0]],total:1});
   }
   return Response.json({ok:true,rows:[]});
 }});
 const {w}=h,d=w.document;
 const {ACTIVE_ACCOUNT_KEY,INSIGHT_TOKEN_KEY}=h.load('src/insight-account-store.ts');
 w.localStorage.setItem(INSIGHT_TOKEN_KEY,token);
 w.localStorage.setItem(ACTIVE_ACCOUNT_KEY,noteId);
 w.localStorage.setItem('mumei-notification-board:'+noteId,JSON.stringify(notices));
 w.localStorage.setItem('mumei-notification-reclassify-version:'+noteId,'action-v28-context:evidence-v2-articles');
 d.documentElement.dataset.insightLowData='1';
 const {OwnerNoteActionProvider}=h.load('src/owner-note-actions.tsx');
 const {MemberInsightNotificationsFinal}=h.load('src/member-insight-notifications-final.tsx');
 await h.render(OwnerNoteActionProvider,{token,children:React.createElement(MemberInsightNotificationsFinal,{noteId,primaryInbox:true})});
 const inbox=d.querySelector('.minf-personal-fresh');
 const buttons=inbox.querySelectorAll('button.minf-personal-creator-trigger');
 assert.equal(buttons.length,1,'unverified, same-account and unrelated article links are not action targets');
 const button=buttons[0],entry=button.closest('li').querySelector('.minf-personal-fresh-entry'),url=w.location.href;
 assert.equal(button.getAttribute('aria-label'),'はなこの記事と操作');
 assert.equal(button.closest('summary'),null);
 assert.equal(patrol.length,0);
 await h.click(button);
 await React.act(async()=>{await pause()});
 const dialog=d.querySelector('dialog[open]');
 assert.ok(dialog);
 assert.equal(dialog.dataset.noticeCompact,'true');
 const actions=dialog.querySelector('.insight-owner-card-actions');
 assert.ok(actions.contains(dialog.querySelector('[data-preview-button]')));
 assert.deepEqual([...actions.querySelectorAll('button')].map(x=>x.textContent.trim()),['本文だけ読む','スキする','マガジン一覧']);
 const like=actions.querySelector('button[aria-pressed]'),check=dialog.querySelector('.insight-like-lookup');
 assert.equal(like.disabled,false,'a status read must not disable the positive like');
 assert.equal(like.getAttribute('aria-pressed'),'mixed','unknown is not a confirmed like');
 assert.ok(check && check!==like && ['スキ状態を確認','スキ確認中'].includes(check.textContent.trim()));
 assert.deepEqual(patrol.map(b=>[b.action,b.creator,b.key??null]),[['list','hanako',null]]);
 assert.ok(dialog.textContent.includes('はなこの記事'));
 assert.ok([...dialog.querySelectorAll('button')].some(b=>b.textContent.includes('スキ')));
 assert.ok([...dialog.querySelectorAll('button')].some(b=>b.textContent==='マガジン一覧'));
 assert.equal(entry.open,false);
 await h.click(dialog.querySelector('[data-preview-button]'));
 await React.act(async()=>{await pause()});
 assert.ok(dialog.textContent.includes('画像なしで読む本文'));
 assert.deepEqual(patrol.map(b=>[b.action,b.creator,b.key??null]),[['list','hanako',null],['read','hanako',key]]);
 await h.click([...dialog.querySelectorAll('button')].find(b=>b.textContent.trim()==='閉じる'));
 assert.equal(d.querySelector('dialog[open]'),null);
 assert.ok(inbox.contains(button));
 assert.deepEqual(writes,[],'opening and reading a notification must never send a like or magazine write');
 assert.equal(w.location.href,url);
});

test('owner bell refreshes the inbox independently of history page, and opening shows the history controls',async t=>{
 const noteId='ss_yr',now=Date.now(),at=n=>new Date(now+n*1000).toISOString();
 const old=records('old',at(-120)), manual=records('manual',at(-10)), automatic=records('automatic',at(-5));
 const requests=[];let mode='start';
 const h=await sceneFixture(t,{fetch:async(url,init)=>{
   const b=JSON.parse(init.body||'{}');
   if(!String(url).includes('insight-notification-feed-final'))return Response.json({ok:true,checked:0,nextCursor:null});
   requests.push(b);
   if(b.action==='recent'){
     if(mode==='failure')return Response.json({ok:false,error:'fixture unavailable'},{status:503});
     const rows=mode==='manual'?[manual]:mode==='automatic'?[automatic]:mode==='start'?[old]:[];
     return Response.json({ok:true,noteId,rows,watermark:rows[0]?.captured_at||old.captured_at});
   }
   return Response.json({ok:true,noteId,total:120,statusCounts:{all:120},rows:[old]});
 }});
 const {w}=h,d=w.document;
 w.localStorage.setItem('mumei-insight-access-token','bell-fix-fixture');
 w.localStorage.setItem('mumei-notification-reclassify-version:'+noteId,'action-v28-context:evidence-v2-articles');
 const jumped=[];w.HTMLElement.prototype.scrollIntoView=function(){jumped.push(this.textContent)};
 const C=h.load('src/member-insight-notifications-final.tsx').MemberInsightNotificationsFinal;
 await h.render(C,{noteId,primaryInbox:true});
 const recent=()=>d.querySelector('.minf-personal-fresh'),summary=()=>recent().querySelector('summary'),rows=()=>[...recent().querySelectorAll('li')].map(el=>el.querySelector('strong').textContent),
       update=()=>[...d.querySelectorAll('.minf-actions button')].find(b=>b.textContent==='今すぐ更新'),
       status=()=>d.querySelector('.minf-inbox-check').textContent;
 assert.deepEqual(rows(),['Creator old']);
 await h.click(summary());
 assert.equal(recent().open,false);
 await h.click(d.querySelector('.minf-history-toggle'));
 assert.ok(d.querySelector('.minf-list'));
 assert.ok(jumped.includes('保存した通知の履歴'));
 await h.click([...d.querySelectorAll('.minf-pager button')].find(b=>b.textContent==='次 →'));
 const full=requests.filter(b=>!b.action).length;
 assert.equal(requests.filter(b=>!b.action).at(-1).page,2);
 assert.equal(recent().open,false);
 mode='manual';
 await h.click(update());
 assert.equal(requests.at(-1).action,'recent');
 assert.equal(requests.at(-1).since,null,'manual refresh ignores the stale cursor and asks the bounded latest window');
 assert.equal(requests.filter(b=>!b.action).length,full);
 assert.match(status(),/^確認 /);
 assert.equal(recent().open,false);
 await h.click(summary());
 assert.deepEqual(rows(),['Creator manual','Creator old']);
 const bridge=async lastSaveAt=>React.act(async()=>{
   w.dispatchEvent(new w.MessageEvent('message',{origin:w.location.origin,data:{source:'mumei-notification-status-bridge-v1',type:'state',noteId,status:{lastSaveAt,lastRunAt:500,lastRunComplete:false}}}));
   await pause();
 });
 mode='automatic';
 await bridge(1000);
 assert.equal(requests.at(-1).since,manual.captured_at);
 assert.deepEqual(rows(),['Creator automatic','Creator manual','Creator old']);
 const after=requests.length;await bridge(1000);assert.equal(requests.length,after);
 await bridge(1001);assert.equal(requests.length,after+1);
 await h.click(d.querySelector('.minf-history-heading button'));
 assert.equal(d.querySelector('.minf-history-heading'),null);
 assert.equal(d.querySelector('.minf-history-toggle').getAttribute('aria-expanded'),'false');
 mode='failure';
 await h.click(update());
 assert.match(status(),/更新できませんでした/);
 assert.deepEqual(rows(),['Creator automatic','Creator manual','Creator old']);
 assert.equal(update().disabled,false);
 mode='empty';
 await h.click(update());
 assert.match(status(),/^確認 /);
 assert.equal(recent().open,true);
});

test('owner opening notification history rechecks the saved page and applies a bell delta at the top',async t=>{
 const noteId='ss_yr', requests=[];
 const old=records('old','2026-12-13T00:00:00Z'), opened=records('opened','2026-12-14T00:00:00Z'), received=records('received','2026-12-15T00:00:00Z');
 let stage=0;
 const h=await sceneFixture(t,{fetch:async(url,init)=>{
   const body=JSON.parse(init.body||'{}');
   if(!String(url).includes('insight-notification-feed-final'))return Response.json({ok:true,checked:0,nextCursor:null});
   requests.push(body);
   const rows=body.action==='recent'?(stage===2?[received]:[]):stage===0?[old]:stage===1?[opened,old]:[received,opened,old];
   return Response.json({ok:true,noteId,rows,total:rows.length,watermark:rows[0]?.captured_at});
 }});
 const {w}=h,d=w.document;
 w.localStorage.setItem('mumei-insight-access-token','latency-test');
 w.localStorage.setItem('mumei-notification-reclassify-version:'+noteId,'action-v28-context:evidence-v2-articles');
 const C=h.load('src/member-insight-notifications-final.tsx').MemberInsightNotificationsFinal;
 await h.render(C,{noteId,primaryInbox:true});
 const ids=()=>[...d.querySelectorAll('.minf-list [data-notification-row]')].map(el=>el.dataset.notificationRow);
 const reads=()=>requests.filter(r=>!r.action).length;
 const before=reads();
 stage=1;
 await h.click(d.querySelector('.minf-history-toggle'));
 assert.equal(reads(),before+1);
 assert.deepEqual(ids(),['opened','old']);
 stage=2;
 await React.act(async()=>{w.dispatchEvent(new w.MessageEvent('message',{origin:w.location.origin,source:w,data:{source:'mumei-notification-status-bridge-v1',type:'state',noteId,status:{lastSaveAt:Date.now()}}}));for(let i=0;i<5;i++)await pause()});
 assert.deepEqual(ids(),['received','opened','old']);
});

test('owner can select a saved notification category immediately without opening history',async t=>{
 const noteId='ss_yr',requests=[];
 const tip=records('tip','2026-12-22T00:00:00Z');
 const purchase={...records('purchase','2026-12-22T01:00:00Z'),notification_type:'purchase',display_category:'purchase',raw_text:'記事が購入されました'};
 const h=await sceneFixture(t,{fetch:async(url,init)=>{
  const body=JSON.parse(init.body||'{}');
  if(!String(url).includes('insight-notification-feed-final'))return Response.json({ok:true,checked:0,nextCursor:null});
  requests.push(body);
  const rows=body.action==='recent'?[tip,purchase]:body.kind==='purchase'?[purchase]:[tip,purchase];
  return Response.json({ok:true,noteId,rows,total:rows.length,watermark:purchase.captured_at,categoryCounts:{tip:1,purchase:1}});
 }});
 const {w}=h,d=w.document;
 w.localStorage.setItem('mumei-insight-access-token','category-inbox-fixture');
 w.localStorage.setItem('mumei-notification-reclassify-version:'+noteId,'action-v28-context:evidence-v2-articles');
 const C=h.load('src/member-insight-notifications-final.tsx').MemberInsightNotificationsFinal;
 await h.render(C,{noteId,primaryInbox:true});
 assert.equal(d.querySelector('.minf-history-heading'),null);
 const loaded=requests.filter(r=>!r.action).length;
 await h.click(d.querySelector('.minf-history-category'));
 const dialog=d.querySelector('.minf-category-dialog');
 assert.ok(dialog?.open);
 for(const label of ['購入','チップ・サポート','話題'])assert.ok([...dialog.querySelectorAll('button')].some(b=>b.querySelector('span')?.textContent===label));
 assert.equal(requests.filter(r=>!r.action).length,loaded,'opening categories performs no history read');
 await h.click([...dialog.querySelectorAll('button')].find(b=>b.querySelector('span')?.textContent==='購入'));
 assert.equal(requests.filter(r=>!r.action).length,loaded+1);
 assert.equal(requests.filter(r=>!r.action).at(-1).kind,'purchase');
 assert.match(d.querySelector('.minf-history-category').textContent,/購入/);
 assert.deepEqual([...d.querySelectorAll('.minf-list [data-notification-row]')].map(e=>e.dataset.notificationRow),['purchase']);
});


test('bridge-free Yahoo inbox starts from current server window, not a stale saved cursor, and updates explicitly',async t=>{
 const noteId='ss_yr',token='yahoo-no-userscript-fixture',now=Date.now(),at=n=>new Date(now+n*1000).toISOString();
 const old=records('old-yahoo',at(-3600)),mag={...records('new-magazine',at(-90)),notification_type:'magazine_article_added',display_category:'magazine_article_added',actor_name:'新しい追加者',actor_url:'https://note.com/newmag',raw_text:'新しい追加者さんがマガジンに追加しました'};
 const tip=records('new-tip',at(-80)),manual=records('force-latest',at(-20)),requests=[];
 let stage=0;
 const h=await sceneFixture(t,{fetch:async(url,init)=>{
  const b=JSON.parse(init.body||'{}');
  if(!String(url).includes('insight-notification-feed-final'))return Response.json({ok:true,checked:0,nextCursor:null});
  requests.push(b);
  assert.equal(b.action,'recent','owner inbox must not fetch the entire history');
  const rows=b.since?[]:stage===0?[tip,mag]:[manual,tip,mag];
  return Response.json({ok:true,noteId,rows,watermark:rows[0]?.captured_at||b.since,recentKnown:rows.map((_,i)=>String(i+1).repeat(24))});
 }});
 const {w}=h,d=w.document;
 w.localStorage.setItem('mumei-insight-access-token',token);
 w.localStorage.setItem('mumei-notification-board:'+noteId,JSON.stringify([old]));
 w.localStorage.setItem('mumei-notification-reclassify-version:'+noteId,'action-v28-context:evidence-v2-articles');
 h.load('src/insight-saved-view.ts').writeSavedInsightView('notifications-owner-cursor',{account:noteId,token},{watermark:at(-1),anchor:old.id,known:['1'.repeat(24)]});
 const C=h.load('src/member-insight-notifications-final.tsx').MemberInsightNotificationsFinal;
 await h.render(C,{noteId,primaryInbox:true});
 const panel=()=>d.querySelector('.minf-personal-fresh'),rows=()=>[...panel().querySelectorAll('li')].map(el=>el.querySelector('strong').textContent);
 const status=()=>d.querySelector('.minf-inbox-check').textContent,update=()=>[...d.querySelectorAll('.minf-actions button')].find(b=>b.textContent==='今すぐ更新');
 assert.equal(requests.length,1);assert.equal(requests[0].since,null);assert.deepEqual(requests[0].recentKnown,[]);
 assert.ok(rows().includes('新しい追加者'),'server verified magazine rows do not disappear merely because the userscript bridge is absent');
 assert.ok(rows().includes('Creator new-tip'));assert.ok(rows().includes('Creator old-yahoo'),'old history is retained');
 assert.match(panel().textContent,/端末フィルター未確認.*未フィルター/);assert.match(status(),/確認 .*保存時刻/);
 stage=1;await h.click(update());
 assert.equal(requests.length,2);assert.equal(requests[1].since,null);assert.deepEqual(requests[1].recentKnown,[]);
 assert.equal(rows()[0],'Creator force-latest');
 // A verified device filter, if later delivered, still takes precedence over the fallback.
 await React.act(async()=>{w.dispatchEvent(new w.MessageEvent('message',{origin:w.location.origin,data:{source:'mumei-notification-status-bridge-v1',type:'state',noteId,ownerInboxFilter:{enabled:true,ids:['newmag'],names:{}}}}));await pause()});
 assert.ok(!rows().includes('新しい追加者'));assert.ok(rows().includes('Creator force-latest'));
 assert.equal(requests.length,2,'applying saved filter does not make an extra server read');
 await React.act(async()=>{w.dispatchEvent(new w.Event('focus'));w.dispatchEvent(new w.Event('pageshow'));await new Promise(resolve=>setTimeout(resolve,210));await pause()});
 assert.equal(requests.length,3);assert.equal(requests[2].since,manual.captured_at,'return still uses a bounded delta; no polling added');
});

test('a same-login upgrade uses one fresh inbox delta, then explicit refresh still bypasses the cursor',async t=>{
 const noteId='ss_yr',token='upgrade-only-fixture',version='2026.12.29.6',requests=[];
 const previous=records('prior',new Date(Date.now()-10000).toISOString());
 const latest=records('latest',new Date(Date.now()-1000).toISOString());
 const h=await sceneFixture(t,{fetch:async(url,init)=>{
   if(!String(url).includes('insight-notification-feed-final'))return Response.json({ok:true});
   const body=JSON.parse(init.body);requests.push(body);
   return Response.json({ok:true,noteId,rows:[latest],watermark:latest.captured_at,recentKnown:['b'.repeat(24)]});
 }});
 const {w}=h;
 w.history.replaceState({},'', '?insightAppVersion='+version+'#dashboard');
 w.document.documentElement.setAttribute('data-mumei-insight-live-app-version',version);
 w.sessionStorage.setItem('mumei-insight-owner-upgrade-v1:inbox',version);
 w.localStorage.setItem('mumei-insight-access-token',token);
 w.localStorage.setItem('mumei-notification-board:'+noteId,JSON.stringify([previous]));
 w.localStorage.setItem('mumei-notification-reclassify-version:'+noteId,'action-v28-context:evidence-v2-articles');
 h.load('src/insight-saved-view.ts').writeSavedInsightView('notifications-owner-cursor',{account:noteId,token},
   {watermark:previous.captured_at,anchor:previous.id,known:['a'.repeat(24)]});
 await h.render(h.load('src/member-insight-notifications-final.tsx').MemberInsightNotificationsFinal,{noteId,primaryInbox:true});
 assert.equal(requests.length,1);assert.equal(requests[0].action,'recent');assert.equal(requests[0].since,previous.captured_at);
 assert.deepEqual(requests[0].recentKnown,['a'.repeat(24)]);
 const panel=w.document.querySelector('.minf-personal-fresh');
 assert.match(panel.textContent,/Creator latest/);assert.match(panel.textContent,/Creator prior/);
 await h.click([...w.document.querySelectorAll('.minf-actions button')].find(b=>b.textContent==='今すぐ更新'));
 assert.equal(requests.length,2);assert.equal(requests[1].since,null);
});
