import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';

const source=readFileSync('public/note-profile-card-likes300-fix-v220.user.js','utf8');
const html=readFileSync('public/note-profile-card-paster-history-export.html','utf8');
const editorOrigin='https://editor.note.com',exportOrigin='https://mumei-s.github.io';
const draft=editorOrigin+'/notes/n123456789abc/edit';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const plain=value=>JSON.parse(JSON.stringify(value));

function parent({creatorIndex=false,save}={}){
 const dom=new JSDOM('',{url:draft+'?from=test#position',runScripts:'outside-only'}),w=dom.window;
 const messages=[],events=[],popup={closed:false,close(){events.push('close')},postMessage(payload,origin){messages.push({payload:plain(payload),origin});events.push(payload.ok?'ack':'nack')}};
 let opened;
 w.open=url=>{opened=new URL(url);return popup};w.focus=()=>events.push('focus');
 w.setTimeout=()=>1;w.clearTimeout=()=>{};
 w.GM_setValue=async()=>{events.push('saving');await save?.();events.push('saved')};
 w.flushPrepBackup=async()=>{events.push('saving');await save?.();events.push('saved')};
 const begin=source.indexOf('function historyExportCount('),end=source.indexOf('function startFixed300(',begin);
 assert.ok(begin>=0&&end>begin);
 w.eval(`let exportWaiter=null,creatorIndexTask=null;const HISTORY_CANDIDATE_CAP=1500,BRIDGE_KEY='bridge';
 const notifyFixedState=()=>{},setStatus=()=>{},historyArticleChoice=value=>value||'latest';
 const uniquePeople=value=>value,writePrep=()=>{},editorArticleKey=()=>location.pathname.split('/')[2];
 const sameHistoryFilter=()=>true,historyFilterContains=()=>true;
 ${source.slice(begin,end)};window.start=prepareLikesHistoryExport;`);
 const promise=w.start({creatorIndex,mode:'number',count:1,choice:'latest'});
 promise.catch(()=>{});
 const requestId=opened.searchParams.get('request');
 const deliver=(extra={},origin=exportOrigin,sender=popup)=>w.dispatchEvent(new w.MessageEvent('message',{
  origin,source:sender,data:{type:'MUMEI_INSIGHT_LIKES_V1',requestId,ok:true,rows:[{urlname:'alice'}],...extra}
 }));
 return{dom,w,popup,messages,events,promise,opened,deliver,close:()=>dom.window.close()};
}

async function child({ack=true,returnTo=draft,openerPresent=true}={}){
 const query=new URLSearchParams({request:'request-1',count:'1',returnTo,...(ack?{ackVersion:'1'}:{})});
 const dom=new JSDOM(html,{url:exportOrigin+'/note-insight/note-profile-card-paster-history-export.html?'+query,runScripts:'outside-only'}),w=dom.window;
 const cleanup=w.close.bind(w),messages=[],events=[],timers=new Map();let nextTimer=1;
 const opener={closed:false,focus(){events.push('focus')},postMessage(payload,origin){messages.push({payload:plain(payload),origin})}};
 w.opener=openerPresent?opener:null;w.close=()=>events.push('close');
 w.setTimeout=(fn,ms)=>{const id=nextTimer++;timers.set(id,{fn,ms});return id};w.clearTimeout=id=>timers.delete(id);
 w.localStorage.setItem('mumei-insight-access-token','fixture-token');
 w.fetch=async()=>({ok:true,json:async()=>({ok:true,rows:[{urlname:'alice'}]})});
 w.eval(html.match(/<script>([\s\S]*?)<\/script>/)[1]);await tick();
 const reply=(extra={},origin=editorOrigin,sender=opener)=>w.dispatchEvent(new w.MessageEvent('message',{
  origin,source:sender,data:{type:'MUMEI_INSIGHT_LIKES_ACK_V1',requestId:'request-1',ok:true,...extra}
 }));
 return{dom,w,messages,events,timers,opener,reply,status:()=>w.document.getElementById('status'),close:cleanup};
}

test('parent acknowledges only after durable receipt, keeps the exact draft URL and ignores spoofed or repeated responses',async t=>{
 let saved;const gate=new Promise(resolve=>{saved=resolve});
 const r=parent({save:()=>gate});t.after(r.close);
 assert.equal(r.opened.searchParams.get('ackVersion'),'1');
 assert.equal(r.opened.searchParams.get('returnTo'),draft);
 r.deliver({},'https://other.example');r.deliver({},exportOrigin,{});r.deliver({requestId:'other'});await tick();
 assert.deepEqual(r.events,[]);
 r.deliver();await tick();assert.deepEqual(r.events,['saving']);assert.equal(r.messages.length,0);
 saved();assert.equal((await r.promise).length,1);
 assert.deepEqual(r.events,['saving','saved','ack','focus']);
 assert.equal(r.messages[0].origin,exportOrigin);assert.equal(r.messages[0].payload.ok,true);
 r.deliver();await tick();assert.equal(r.messages.length,1);
});

test('creator-index checkpoint failure sends a negative acknowledgement without focusing or claiming success',async t=>{
 const r=parent({creatorIndex:true,save:()=>Promise.reject(new Error('保存できません'))});t.after(r.close);
 r.deliver();await assert.rejects(r.promise,/保存できません/);
 assert.deepEqual(r.events,['saving','nack']);assert.equal(r.messages[0].payload.ok,false);
 assert.match(r.messages[0].payload.error,/保存できません/);
});

test('new export page waits for the correct editor acknowledgement before focusing and closing',async t=>{
 const r=await child();t.after(r.close);
 assert.equal(r.messages.length,1);assert.equal(r.messages[0].origin,editorOrigin);
 assert.match(r.status().textContent,/受け取りを確認中/);assert.deepEqual(r.events,[]);
 assert.ok(![...r.timers.values()].some(timer=>timer.ms===650));
 r.reply({},'https://other.example');r.reply({},editorOrigin,{});r.reply({requestId:'other'});r.reply({ok:'yes'});
 assert.deepEqual(r.events,[]);
 r.reply();assert.deepEqual(r.events,['focus','close']);assert.ok(r.status().classList.contains('ok'));
 assert.equal(r.timers.size,0);
 r.reply();assert.deepEqual(r.events,['focus','close']);
});

test('negative acknowledgement and acknowledgement timeout keep the helper open and do not claim delivery',async t=>{
 const failed=await child();t.after(failed.close);
 failed.reply({ok:false,error:'プロフィールの記録を保存できません'});
 assert.deepEqual(failed.events,[]);assert.ok(failed.status().classList.contains('bad'));
 assert.match(failed.status().textContent,/保存できません/);
 const timeout=await child();t.after(timeout.close);
 [...timeout.timers.values()].find(timer=>timer.ms===15000).fn();
 assert.deepEqual(timeout.events,[]);assert.ok(timeout.status().classList.contains('bad'));
 assert.match(timeout.status().textContent,/まだ確認できません/);
 timeout.reply();assert.deepEqual(timeout.events,['focus','close']);
});

test('old parent requests retain the 650ms close flow and now focus the original editor first',async t=>{
 const r=await child({ack:false});t.after(r.close);
 assert.equal(r.messages.length,1);assert.deepEqual(r.events,[]);
 const timer=[...r.timers.values()].find(value=>value.ms===650);assert.ok(timer);
 timer.fn();assert.deepEqual(r.events,['focus','close']);
});

test('missing opener does not trigger automatic success or closure',async t=>{
 const r=await child({openerPresent:false});t.after(r.close);
 assert.equal(r.messages.length,0);assert.equal(r.timers.size,0);assert.deepEqual(r.events,[]);
 assert.ok(r.status().classList.contains('bad'));assert.match(r.status().textContent,/返せませんでした/);
});

test('manual fallback accepts only the exact HTTPS note edit URL',async t=>{
 for(const returnTo of [draft,'https://evil.example/notes/n123456789abc/edit','https://editor.note.com.evil.example/notes/n123456789abc/edit','http://editor.note.com/notes/n123456789abc/edit','https://user@editor.note.com/notes/n123456789abc/edit',draft+'?redirect=other',draft+'#other',editorOrigin+'/notes/not-a-key/edit',editorOrigin+'/notes/n123456789abc/edit/other']){
  const r=await child({returnTo});t.after(r.close);r.reply();
  const link=r.w.document.getElementById('return');
  assert.equal(link.hasAttribute('href'),returnTo===draft,returnTo);
  assert.equal(link.hidden,returnTo!==draft,returnTo);
  if(returnTo===draft)assert.equal(link.href,draft);
 }
});
