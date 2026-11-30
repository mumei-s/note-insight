import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';

const file='public/note-profile-card-likes300-fix-v220.user.js';
const code=readFileSync(file,'utf8');
const draft='/notes/nabcdef123456/edit';
const panel='mumei-profile-card-paster-v1';
const scanKey='mumei_profile_special_scan_v181:nabcdef123456';

async function editor(t,path=draft) {
 const dom=new JSDOM('<main id="app"></main>',{url:'https://editor.note.com'+path,runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window,doc=w.document,observers=[],attempts=[],timers=new Map();
 t.after(()=>{observers.forEach(observer=>observer.disconnect());w.close()});
 const Observer=w.MutationObserver;
 w.MutationObserver=class extends Observer{constructor(observer){super(observer);observers.push(this)}};
 let timerId=0;
 w.setInterval=()=>++timerId;
 w.setTimeout=(fn,time)=>{timers.set(++timerId,{fn,time});return timerId};
 w.clearTimeout=id=>timers.delete(id);
 w.GM_getValue=(key,fallback)=>fallback;
 w.GM_setValue=()=>{};
 w.GM_xmlhttpRequest=()=>{attempts.push('request');throw Error('Unexpected request')};
 w.open=()=>{attempts.push('open');throw Error('Unexpected popup')};
 w.noteEditor={registerNoteDraft(){attempts.push('save');return true}};
 const tick=()=>new Promise(resolve=>setImmediate(resolve));
 await tick();w.eval(code);await tick();
 const returnToPage=()=>w.dispatchEvent(new w.PageTransitionEvent('pageshow',{persisted:true}));
 return {w,doc,tick,timers,attempts,returnToPage};
}
test('login, editor landing and preview URLs do not mount the thumbnail tool',async t=>{
 for(const path of ['/login','/?redirect=/notes/nabcdef123456/edit','/notes/nabcdef123456/preview']){
  const {w,doc,attempts,returnToPage}=await editor(t,path);
  returnToPage();doc.dispatchEvent(new w.Event('visibilitychange'));
  assert.equal(doc.getElementById(panel),null);
  assert.equal(w.__MUMEI_PROFILE_CARD_STANDALONE_VERSION__,undefined);
  assert.deepEqual(attempts,[]);
 }
});
test('sign-in returns to a draft in the same tab without duplicate tools or automatic work',async t=>{
 const {w,doc,attempts,tick}=await editor(t,'/login');
 w.history.replaceState({},'',draft);
 doc.querySelector('main').append(doc.createElement('article'));await tick();
 w.dispatchEvent(new w.Event('popstate'));await tick();
 assert.equal(doc.querySelectorAll('#'+panel).length,1);
 assert.equal(doc.querySelectorAll('#'+panel+'-mini').length,1);
 assert.deepEqual(attempts,[]);
});
test('tab restore with a legacy active scan cannot restart a job, change focus or open a window',async t=>{
 const {w,doc,timers,attempts,returnToPage}=await editor(t);
 const saved={version:1,active:true,tested:['old-key'],out:[{url:'https://note.com/example/n/n000000000001'}]};
 const text=doc.createElement('textarea');doc.body.append(text);text.focus();
 const prefsKey='mumei_profile_card_paster_v1',originalPrefs=w.localStorage.getItem(prefsKey);
 for(let i=0;i<3;i++){
  w.localStorage.setItem(scanKey,JSON.stringify(saved));doc.dispatchEvent(new w.Event('visibilitychange'));
  for(const [id,timer] of [...timers])if(timer.time===900){timers.delete(id);timer.fn()}
  assert.equal(w.localStorage.getItem(prefsKey),originalPrefs,'tab return ran ① and wrote its selection');
  returnToPage();
  assert.deepEqual(JSON.parse(w.localStorage.getItem(scanKey)).out,saved.out);
  assert.equal(doc.activeElement,text);
 }
 assert.deepEqual(attempts,[]);
});
test('native writes and the panel wait for the host sign-in screen to clear',async t=>{
 const {w,doc,tick,attempts,returnToPage}=await editor(t);
 const prompt=doc.createElement('form');prompt.setAttribute('action','https://note.com/login');
 prompt.getClientRects=()=>prompt.hidden?[]:[{}];
 doc.querySelector('main').append(prompt);await tick();
 const field=doc.getElementById(panel).querySelector('[data-sources]');field.value='#未保存';
 assert.equal(doc.getElementById(panel).hasAttribute('data-mumei-auth-suspended'),true);
 assert.equal(doc.getElementById(panel+'-mini').hasAttribute('data-mumei-auth-suspended'),true);
 await assert.rejects(w.__MUMEI_PROFILE_CARD_SAVE_DRAFT__('確認'),/ログイン/);
 w.dispatchEvent(new w.Event('mumei-profile-card-start'));returnToPage();await tick();
 assert.deepEqual(attempts,[]);
 prompt.hidden=true;await tick();
 assert.equal(doc.getElementById(panel).hasAttribute('data-mumei-auth-suspended'),false);
 assert.equal(doc.getElementById(panel).querySelector('[data-sources]'),field);
 assert.equal(field.value,'#未保存');
 await w.__MUMEI_PROFILE_CARD_SAVE_DRAFT__('確認');assert.deepEqual(attempts,['save']);
 w.history.pushState({},'', '/login');doc.getElementById(panel).remove();
 returnToPage();await tick();assert.equal(doc.getElementById(panel),null);
 await assert.rejects(w.__MUMEI_PROFILE_CARD_SAVE_DRAFT__('確認'),/ログイン/);
 w.history.replaceState({},'',draft);returnToPage();await tick();
 assert.equal(doc.querySelectorAll('#'+panel).length,1);
 assert.deepEqual(attempts,['save']);
});
