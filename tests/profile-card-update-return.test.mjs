import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { JSDOM } from 'jsdom';
const script=readFileSync('public/note-profile-card-paster-update-return.js','utf8');
const installer=readFileSync('public/note-profile-card-paster-install.html','utf8');
const distribution=readFileSync('public/note-profile-card-likes300-fix-v220.user.js','utf8');
const url='https://editor.note.com/notes/n123456abcdef/edit';
function setup(t){
 const dom=new JSDOM('<body><main class="editor-scroll"><div class="ProseMirror">本文</div></main><aside id="panel"><div class="body"><details data-history><summary>履歴</summary></details></div></aside></body>',{url,runScripts:'outside-only',pretendToBeVisual:true});
 t.after(()=>dom.window.close());const w=dom.window,d=w.document;w.unsafeWindow=w;w.eval(script);
 let document='original document',busy=false,focused=true,hidden=false,clock=Date.now();
 Object.defineProperty(d,'visibilityState',{get:()=>hidden?'hidden':'visible'});d.hasFocus=()=>focused;
 let saved=true;const calls={save:0,flush:0,handoffs:[],reload:0,scroll:[],statuses:[]};
 w.scrollTo=(x,y)=>calls.scroll.push([x,y]);
 const dimensions=(element,{height=2000,width=700,clientHeight=300,clientWidth=300}={})=>{for(const [name,value] of Object.entries({scrollHeight:height,scrollWidth:width,clientHeight,clientWidth}))Object.defineProperty(element,name,{value,configurable:true})};
 dimensions(d.documentElement,{height:5000,width:2000});dimensions(d.querySelector('main'));dimensions(d.querySelector('.body'));
 const environment={window:w,document:d,now:()=>clock,hash:async value=>createHash('sha256').update(value).digest('hex'),navigate:value=>calls.handoffs.push(value),reload:()=>calls.reload++};
 const api=w.__MUMEI_PROFILE_CARD_UPDATE_RETURN__.create(environment);
 const panel=d.getElementById('panel');
 const options={version:'2.9.73',isBusy:()=>busy,save:async()=>{calls.save++;return saved},flush:async()=>{calls.flush++},documentState:()=>document,status:(text,bad)=>calls.statuses.push({text,bad})};
 return{dom,w,d,api,panel,options,calls,advance:ms=>clock+=ms,setDocument:value=>document=value,setBusy:value=>busy=value,setSaved:value=>saved=value,leave:()=>{focused=false;hidden=true;w.dispatchEvent(new w.Event('blur'));d.dispatchEvent(new w.Event('visibilitychange'))},return:()=>{focused=true;hidden=false;w.dispatchEvent(new w.Event('focus'));d.dispatchEvent(new w.Event('visibilitychange'))},fresh:()=>w.__MUMEI_PROFILE_CARD_UPDATE_RETURN__.create(environment)};
}
test('confirmed save navigates the current tab and only a genuine return can reload the originating editor',async t=>{
 const r=setup(t);
 assert.equal(await r.api.begin(r.panel,r.options),true);
 assert.equal(r.calls.save,1);assert.equal(r.calls.flush,1);assert.equal(r.calls.handoffs.length,1);
 const handoff=new URL(r.calls.handoffs[0]);
 assert.equal(handoff.origin,'https://raw.githubusercontent.com');
 assert.equal(handoff.searchParams.get('v'),r.options.version);
 assert.doesNotMatch(script,/GM_openInTab|window\.open\(|window\.focus\(/);
 r.w.dispatchEvent(new r.w.Event('blur'));r.w.dispatchEvent(new r.w.Event('focus'));
 assert.equal(r.calls.reload,0);
 r.leave();assert.equal(r.calls.reload,0);
 r.return();r.return();assert.equal(r.calls.reload,1);
 assert.ok(r.api.hasPending());
});
for(const reason of ['unsaved','busy','changed while saving','failed navigation'])test(reason+' never discards the original editor',async t=>{
 const r=setup(t);if(reason==='unsaved')r.setSaved(undefined);if(reason==='busy')r.setBusy(true);if(reason==='changed while saving')r.options.save=async()=>{r.setDocument('edited');return true};if(reason==='failed navigation')r.api=r.w.__MUMEI_PROFILE_CARD_UPDATE_RETURN__.create({window:r.w,document:r.d,hash:async()=> 'hash',navigate:()=>{throw Error('blocked')}});
 assert.equal(await r.api.begin(r.panel,r.options),false);assert.equal(r.calls.reload,0);assert.equal(r.calls.handoffs.length,0);assert.equal(r.w.location.href,url);assert.equal(r.api.hasPending(),false);
});
for(const reason of ['document edit','route change','work started'])test(reason+' during update blocks a reload or redirect',async t=>{
 const r=setup(t);await r.api.begin(r.panel,r.options);r.leave();if(reason==='document edit')r.setDocument('unsaved new text');if(reason==='route change')r.dom.reconfigure({url:'https://editor.note.com/notes/naaaaaaaaaaaa/edit'});if(reason==='work started')r.setBusy(true);r.return();assert.equal(r.calls.handoffs.length,1);assert.equal(r.calls.reload,0);assert.equal(r.api.hasPending(),false);
});
test('returning to the back-forward cache without a focus event reloads only the original editor once',async t=>{
 const r=setup(t);await r.api.begin(r.panel,r.options);
 r.w.dispatchEvent(new r.w.PageTransitionEvent('pagehide',{persisted:true}));
 const show=()=>r.w.dispatchEvent(new r.w.PageTransitionEvent('pageshow',{persisted:true}));
 show();show();assert.equal(r.calls.reload,1);assert.equal(r.calls.handoffs.length,1);
});
test('when a manager consumes navigation in place an explicit check cannot launch a second update',async t=>{
 const r=setup(t);await r.api.begin(r.panel,r.options);
 await r.api.begin(r.panel,r.options);assert.equal(r.calls.reload,1);assert.equal(r.calls.handoffs.length,1);
});
test('confirmed native image ID assignment is permitted but a changed image URL is treated as an edit',async t=>{
 const state=(id,src)=>JSON.stringify({title:'下書き',body:{type:'doc',content:[{type:'image',attrs:{id,src}}]}});
 for(const changed of [false,true]){
  const r=setup(t);r.setDocument(state(null,'https://assets.st-note.com/a.png'));
  r.options.save=async()=>{r.setDocument(state('saved',changed?'https://assets.st-note.com/b.png':'https://assets.st-note.com/a.png'));return true};
  assert.equal(await r.api.begin(r.panel,r.options),!changed);
 }
});
test('only verified original content restores scroll and details after a new version boots',async t=>{
 const r=setup(t);const body=r.panel.querySelector('.body'),detail=body.querySelector('details'),scroller=r.d.querySelector('main');body.scrollTop=177;detail.open=true;scroller.scrollTop=600;await r.api.begin(r.panel,r.options);
 const fresh=r.fresh();body.scrollTop=0;detail.open=false;scroller.scrollTop=0;r.setDocument('editor still loading');assert.equal(await fresh.restore(r.panel,{...r.options,version:'2.9.74'}),false);assert.equal(body.scrollTop,0);r.setDocument('original document');assert.equal(await fresh.restore(r.panel,{...r.options,version:'2.9.74'}),true);assert.equal(body.scrollTop,177);assert.equal(scroller.scrollTop,600);assert.equal(detail.open,true);assert.match(r.calls.statuses.at(-1).text,/v2\.9\.74を確認/);assert.equal(fresh.hasPending(),false);const calls=r.calls.scroll.length;await fresh.restore(r.panel,{...r.options,version:'2.9.74'});assert.equal(r.calls.scroll.length,calls);
});
test('a tab discarded on Android consumes the v1 saved-draft marker after native serialization settles',async t=>{
 const r=setup(t),body=r.panel.querySelector('.body');
 body.scrollTop=160;await r.api.begin(r.panel,r.options);
 body.scrollTop=0;r.setDocument('normalized native document');
 const fresh=r.fresh(),options={...r.options,version:'2.9.76'};
 assert.equal(await fresh.restore(r.panel,options),false);r.advance(900);
 assert.equal(await fresh.restore(r.panel,options),true);assert.equal(body.scrollTop,160);
 assert.match(r.calls.statuses.at(-1).text,/v2\.9\.76/);assert.equal(fresh.hasPending(),false);assert.equal(r.calls.reload,0);
});
test('cancelled update and the same installed version never report update success',async t=>{
 const r=setup(t);await r.api.begin(r.panel,r.options);const fresh=r.fresh();assert.equal(await fresh.restore(r.panel,r.options),true);assert.match(r.calls.statuses.at(-1).text,/適用は確認できません/);assert.equal(fresh.hasPending(),false);
});
test('pending begins before save resolves and explicit cancellation clears it',async t=>{
 const r=setup(t);let resolve;r.options.save=()=>new Promise(done=>resolve=done);const started=r.api.begin(r.panel,r.options);await new Promise(done=>setTimeout(done,0));assert.equal(r.api.hasPending(),true);r.api.cancel();resolve(true);assert.equal(await started,false);assert.equal(r.calls.handoffs.length,0);assert.equal(r.api.hasPending(),false);
});
test('disabled sessionStorage does not prevent the userscript from booting',t=>{
 const r=setup(t);Object.defineProperty(r.w,'sessionStorage',{get(){throw new Error('denied')}});assert.doesNotThrow(()=>r.w.eval(script));assert.equal(r.w.__MUMEI_PROFILE_CARD_UPDATE_RETURN__.hasPending(),false);
});
test('the return helper remains inert outside the note editor',t=>{
 const dom=new JSDOM('<body></body>',{url:'https://mumei-s.github.io/note-insight/',runScripts:'outside-only'});t.after(()=>dom.window.close());dom.window.eval(script);assert.equal(dom.window.__MUMEI_PROFILE_CARD_UPDATE_RETURN__,undefined);
});
test('return URLs accept only canonical saved note drafts and installer never redirects on load',t=>{
 const r=setup(t);for(const bad of ['https://evil.test/notes/n123456abcdef/edit','https://editor.note.com.evil.test/notes/n123456abcdef/edit','https://user:pass@editor.note.com/notes/n123456abcdef/edit','https://editor.note.com:444/notes/n123456abcdef/edit','http://editor.note.com/notes/n123456abcdef/edit','https://editor.note.com/notes/n123/edit','javascript:alert(1)'])assert.equal(r.api.validDraftUrl(bad),null);
 assert.equal(r.api.validDraftUrl(url+'?token=secret#x'),url);assert.doesNotMatch(installer,/http-equiv=["']refresh|location\.replace\(/);
 const version=distribution.match(/^\/\/ @version\s+(\d+\.\d+\.\d+)$/m)?.[1];
 assert.ok(version,'the install target declares its userscript version');
 for(const target of [url,'https://evil.test/notes/n123456abcdef/edit']){
  const dom=new JSDOM(installer,{url:'https://mumei-s.github.io/note-insight/public/note-profile-card-paster-install.html#return='+encodeURIComponent(target),runScripts:'dangerously'});
  t.after(()=>dom.window.close());
  const document=dom.window.document,update=new URL(document.getElementById('install').href);
  assert.equal(document.getElementById('install').target,'');
  assert.equal(document.getElementById('return').getAttribute('href'),target===url?url:null);
  assert.equal(update.pathname.split('/').pop(),'note-profile-card-likes300-fix-v220.user.js');
  assert.equal(update.searchParams.get('v'),version);
  assert.equal(document.querySelector('.version').textContent.trim(),'v'+version);
 }
});
