import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';

const source=readFileSync('public/note-insight-notification-return-v1.js','utf8');
const STORAGE='mumei_insight_return_bell_tab_v2',ENTRY='__mumeiNotificationReturnV2';
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check,message){for(let i=0;i<60&&!check();i++)await wait(20);assert.ok(check(),message)}
function fixture(t,{url='https://note.com/',state={router:{key:'native'}},records,load=true,outer=false}={}){
 const dom=new JSDOM('<header><button aria-label="通知" id="bell">🔔</button></header><main></main>',{url,runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;
 t.after(()=>w.close());
 w.history.replaceState(state,'',url);if(records)w.sessionStorage.setItem(STORAGE,records);
 w.HTMLElement.prototype.getBoundingClientRect=function(){return{width:360,height:this.hidden?0:400,top:0,bottom:400}};
 let clicks=0,maxHeight=1400,scrollCalls=0;
 w.scrollTo=()=>{scrollCalls++};
 const mount=()=>{
  if(w.document.querySelector('#panel'))return w.document.querySelector('#panel');
  const shell=w.document.createElement('aside');shell.id='shell';
  const panel=w.document.createElement('section');panel.id='panel';panel.innerHTML='<button>通知</button><button>お知らせ</button><div><a id="article" href="/creator/n/n123abc">あなたの記事にスキしました</a><a id="profile" href="/creator">作者</a></div>';
  shell.append(panel);w.document.querySelector('main').append(shell);
  const scroll=outer?shell:panel;scroll.style.overflowY='auto';
  Object.defineProperties(scroll,{clientHeight:{get:()=>400},scrollHeight:{get:()=>maxHeight}});
  let top=0;Object.defineProperty(scroll,'scrollTop',{get:()=>top,set:value=>{top=Math.max(0,Math.min(value,maxHeight-400))}});
  return panel;
 };
 w.__mumeiNotificationReaderV4={findPanel:()=>w.document.querySelector('#panel')};
 w.document.querySelector('#bell').addEventListener('click',()=>{clicks++;mount()});
 const evaluate=()=>w.eval(source);if(load)evaluate();
 const click=(id,options={})=>{const node=w.document.getElementById(id);node.addEventListener('click',event=>event.preventDefault(),{once:true});node.dispatchEvent(new w.MouseEvent('click',{bubbles:true,cancelable:true,button:0,...options}))};
 return{w,mount,evaluate,click,clicks:()=>clicks,scrollCalls:()=>scrollCalls,height:value=>{maxHeight=value},panel:()=>w.document.querySelector('#panel'),scroll:()=>w.document.querySelector(outer?'#shell':'#panel'),navigate:path=>w.history.replaceState({article:true},'',path),back:(state,path='/')=>{w.history.replaceState(state,'',path);w.dispatchEvent(new w.PopStateEvent('popstate',{state}))}};
}

test('article click keeps native navigation and tags only the originating entry; SPA Back restores bell and position',async t=>{
 const f=fixture(t);f.mount();f.scroll().scrollTop=620;
 f.click('article');const marked=f.w.history.state;
 assert.deepEqual(marked.router,{key:'native'});assert.equal(typeof marked[ENTRY],'string');
 assert.equal(f.w.location.pathname,'/');assert.equal(f.clicks(),0);
 f.navigate('/creator/n/n123abc');f.w.document.querySelector('#shell').remove();
 f.back(marked);await until(()=>f.panel()&&f.scroll().scrollTop===620,'restored bell at saved scroll');
 await wait(300);assert.equal(f.clicks(),1);assert.equal(f.w.__mumeiNotificationReturnDone,true);
});

test('native pushState/back/forward/back traversal keeps the original notification entry',async t=>{
 const f=fixture(t);f.mount();f.scroll().scrollTop=520;f.click('article');const marked=f.w.history.state;
 f.w.history.pushState({article:true},'', '/creator/n/n123abc');f.w.document.querySelector('#shell').remove();f.w.history.back();
 await until(()=>f.w.location.pathname==='/'&&f.scroll()?.scrollTop===520,'browser Back restores the source');await wait(300);
 assert.equal(f.w.history.state[ENTRY],marked[ENTRY]);
 f.w.history.forward();await until(()=>f.w.location.pathname==='/creator/n/n123abc');f.w.document.querySelector('#shell').remove();
 f.w.history.back();await until(()=>f.w.location.pathname==='/'&&f.scroll()?.scrollTop===520,'another Back keeps the same source');
 assert.equal(f.clicks(),2);
});

test('short note article URLs with a comment target also return to the original notification entry',async t=>{
 const f=fixture(t);f.mount();f.scroll().scrollTop=510;
 const path='/n/n123abc/?c=456#comment';f.w.document.querySelector('#article').href=path;f.click('article');
 assert.equal(typeof f.w.history.state[ENTRY],'string','valid short article link marks its source');
 f.w.history.pushState({article:true},'',path);f.w.document.querySelector('#shell').remove();f.w.history.back();
 await until(()=>f.w.location.pathname==='/'&&f.scroll()?.scrollTop===510,'Back from short article opens the same bell position');
 assert.equal(f.clicks(),1);
});

test('Back from a full-document article reload restores a tab-local source entry with outer native scroller',async t=>{
 const first=fixture(t,{outer:true});first.mount();first.scroll().scrollTop=730;first.click('article');
 const f=fixture(t,{outer:true,state:first.w.history.state,records:first.w.sessionStorage.getItem(STORAGE)});
 await until(()=>f.scroll()?.scrollTop===730,'outer scroll ancestor restored after reload');
 await wait(300);assert.equal(f.clicks(),1);
});

test('bfcache pageshow uses the open bell and does not toggle it or erase the filter setting',async t=>{
 const f=fixture(t);f.mount();f.scroll().scrollTop=450;f.w.localStorage.setItem('filter','on');f.click('article');
 f.scroll().scrollTop=0;f.w.dispatchEvent(new f.w.PageTransitionEvent('pageshow',{persisted:true}));
 await until(()=>f.scroll().scrollTop===450,'existing panel position restored');
 await wait(300);assert.equal(f.clicks(),0);assert.equal(f.w.localStorage.getItem('filter'),'on');
});

test('filter/layout changes after the bell opens settle before the final scroll restore',async t=>{
 const first=fixture(t);first.mount();first.scroll().scrollTop=610;first.click('article');
 const f=fixture(t,{state:first.w.history.state,records:first.w.sessionStorage.getItem(STORAGE)});
 await until(()=>f.scroll()?.scrollTop===610);f.scroll().scrollTop=90;
 await until(()=>f.scroll()?.scrollTop===610,'later filter pass does not lose the restored position');
});

test('a delayed filter first pass completes before the final return position settles',async t=>{
 const first=fixture(t);first.mount();first.scroll().scrollTop=610;first.click('article');
 const f=fixture(t,{state:first.w.history.state,records:first.w.sessionStorage.getItem(STORAGE),load:false});let ready=false;
 f.w.__mumeiNotificationFilterV4={findPanel:()=>f.panel(),getState:()=>ready?{enabled:true}:null};f.evaluate();
 await wait(600);assert.equal(f.w.__mumeiNotificationReturnDone,undefined,'does not finish ahead of asynchronous filter state');
 f.scroll().scrollTop=80;ready=true;f.w.dispatchEvent(new f.w.CustomEvent('mumei-notification-filter-status'));
 await until(()=>f.w.__mumeiNotificationReturnDone);assert.equal(f.scroll().scrollTop,610);
});

test('malformed session fields cannot throw or leave the return stuck',async t=>{
 const first=fixture(t);first.mount();first.click('article');const records=JSON.parse(first.w.sessionStorage.getItem(STORAGE));
 records[0].scroll={bad:true};records[0].page={bad:true};
 const f=fixture(t,{state:first.w.history.state,records:JSON.stringify(records)});
 await until(()=>f.w.__mumeiNotificationReturnDone);assert.equal(f.clicks(),1);
});

test('closing the restored bell explicitly removes its source marker before an ordinary reload',async t=>{
 const first=fixture(t);first.mount();first.click('article');
 const f=fixture(t,{state:first.w.history.state,records:first.w.sessionStorage.getItem(STORAGE)});await until(()=>f.w.__mumeiNotificationReturnDone);
 f.w.document.querySelector('#bell').dispatchEvent(new f.w.MouseEvent('click',{bubbles:true,button:0}));
 assert.equal(f.w.history.state[ENTRY],undefined);
 const reload=fixture(t,{state:f.w.history.state,records:f.w.sessionStorage.getItem(STORAGE)});await wait(200);assert.equal(reload.clicks(),0);
});

test('an unrelated history entry at the same URL never opens the bell',async t=>{
 const first=fixture(t);first.mount();first.click('article');
 const f=fixture(t,{records:first.w.sessionStorage.getItem(STORAGE)});
 f.w.dispatchEvent(new f.w.PopStateEvent('popstate'));f.w.dispatchEvent(new f.w.PageTransitionEvent('pageshow',{persisted:true}));
 await wait(300);assert.equal(f.clicks(),0);assert.equal(f.panel(),null);
});

test('another tab, stale records, future records and DM routes never borrow a return',async t=>{
 const first=fixture(t);first.mount();first.click('article');const state=first.w.history.state,original=JSON.parse(first.w.sessionStorage.getItem(STORAGE));
 const cases=[{state},{state,records:JSON.stringify(original.map(r=>({...r,at:Date.now()-7*60*60*1000})))},{state,records:JSON.stringify(original.map(r=>({...r,at:Date.now()+60000})))},{url:'https://note.com/messages/rooms/room',state,records:JSON.stringify(original.map(r=>({...r,source:'https://note.com/messages/rooms/room'})))}];
 for(const args of cases){const f=fixture(t,args);await wait(40);assert.equal(f.clicks(),0)}
});

test('profile links, modified clicks and new-tab/download article links never mark the source',async t=>{
 for(const [id,options,attribute]of [['profile',{}],['article',{ctrlKey:true}],['article',{metaKey:true}],['article',{shiftKey:true}],['article',{},['target','_blank']],['article',{},['download','']]]){
  const f=fixture(t);f.mount();if(attribute)f.w.document.getElementById(id).setAttribute(...attribute);f.click(id,options);
  assert.equal(f.w.history.state[ENTRY],undefined);assert.equal(f.w.sessionStorage.getItem(STORAGE),null);
 }
});

test('scroll restoration stops immediately when the reader starts interacting',async t=>{
 const first=fixture(t);first.mount();first.scroll().scrollTop=600;first.click('article');
 const f=fixture(t,{state:first.w.history.state,records:first.w.sessionStorage.getItem(STORAGE)});
 await until(()=>f.scroll()?.scrollTop===600);f.w.dispatchEvent(new f.w.WheelEvent('wheel',{deltaY:30}));f.scroll().scrollTop=200;
 await wait(400);assert.equal(f.scroll().scrollTop,200);
});

test('pending return cancels on a different route and never reopens its bell there',async t=>{
 const first=fixture(t);first.mount();first.click('article');
 const f=fixture(t,{state:first.w.history.state,records:first.w.sessionStorage.getItem(STORAGE)});
 const clicks=f.clicks();f.navigate('/creator/n/n999abc');f.w.document.querySelector('#shell')?.remove();
 await wait(300);assert.equal(f.clicks(),clicks);assert.equal(f.panel(),null);
});

test('explicit return remains compatible without making hidden bell controls undetectable',async t=>{
 const f=fixture(t,{url:'https://note.com/?mumei_filter_return=bell&keep=1'});
 await until(()=>f.w.__mumeiNotificationReturnDone,'explicit return completes');
 assert.equal(f.clicks(),1);assert.equal(f.w.location.search,'?keep=1');
 assert.equal(f.w.document.documentElement.style.opacity,'');assert.equal(f.w.document.documentElement.getAttribute('data-mumei-bell-return-cloak'),null);
});

test('pageshow during a pending mount keeps one opener attempt',async t=>{
 const f=fixture(t,{url:'https://note.com/?mumei_filter_return=bell',load:false});
 const bell=f.w.document.querySelector('#bell');bell.replaceWith(bell.cloneNode(true));let clicks=0;
 f.w.document.querySelector('#bell').addEventListener('click',()=>{clicks++;f.w.setTimeout(f.mount,150)});
 f.evaluate();f.w.dispatchEvent(new f.w.PageTransitionEvent('pageshow',{persisted:false}));
 await until(()=>f.w.__mumeiNotificationReturnDone);assert.equal(clicks,1);
});

test('return attempt with no bell is bounded and leaves page visibility untouched',async t=>{
 const first=fixture(t);first.mount();first.click('article');
 const f=fixture(t,{state:first.w.history.state,records:first.w.sessionStorage.getItem(STORAGE),load:false});f.w.document.querySelector('#bell').remove();
 let now=Date.now();f.w.Date.now=()=>now;f.evaluate();now+=15000;await wait(160);
 f.mount();await wait(200);assert.equal(f.w.__mumeiNotificationReturnDone,undefined);assert.equal(f.w.document.documentElement.style.visibility,'');
});


test('ordinary screen change and subsequent bell open retain the position; explicit bell close resets it',async t=>{
 const f=fixture(t);f.mount();f.scroll().scrollTop=640;
 f.scroll().dispatchEvent(new f.w.Event('scroll'));await wait(160);
 f.navigate('/creator');f.w.document.querySelector('#shell').remove();
 f.click('bell');await until(()=>f.scroll()?.scrollTop===640,'manual bell open resumes last position');
 await wait(400);
 f.click('bell');f.w.document.querySelector('#shell').remove();
 f.click('bell');await wait(450);assert.equal(f.scroll().scrollTop,0);
});

test('opening the bell on another page restores the same notification even when new rows were inserted',async t=>{
 const f=fixture(t);f.mount();f.scroll().scrollTop=550;
 const addAnchor=(offset)=>{
  const row=f.w.document.querySelector('#article');row.setAttribute('data-notification-id','notice-42');
  row.getBoundingClientRect=()=>{const top=offset-f.scroll().scrollTop;return {width:360,height:40,top,bottom:top+40}};
 };
 addAnchor(570);f.scroll().dispatchEvent(new f.w.Event('scroll'));await wait(140);
 f.w.document.querySelector('#shell').remove();f.navigate('/creator');
 f.w.document.querySelector('#bell').addEventListener('click',()=>addAnchor(690));
 f.click('bell');await until(()=>f.scroll()?.scrollTop===670,'same notification stays at the same offset after insertion');
 assert.equal(f.scrollCalls(),0);
});

test('a native notifications-page handoff restores the tab position after redirect',async t=>{
 const f=fixture(t);f.mount();f.scroll().scrollTop=590;f.scroll().dispatchEvent(new f.w.Event('scroll'));await wait(140);
 f.w.document.querySelector('#shell').remove();f.navigate('/creator');
 const bell=f.w.document.createElement('a');bell.id='bell';bell.href='/notifications';bell.setAttribute('aria-label','通知');
 f.w.document.querySelector('#bell').replaceWith(bell);f.click('bell');
 const redirected=fixture(t,{url:'https://note.com/?mumei_filter_return=bell',load:false});
 for(let i=0;i<f.w.sessionStorage.length;i++){const key=f.w.sessionStorage.key(i);redirected.w.sessionStorage.setItem(key,f.w.sessionStorage.getItem(key))}
 redirected.evaluate();await until(()=>redirected.scroll()?.scrollTop===590,'native bell route restores checkpoint after redirect');
 assert.equal(redirected.clicks(),1);
});

test('a second deliberate bell tap clears the return position',async t=>{
 const f=fixture(t);f.mount();f.scroll().scrollTop=520;f.scroll().dispatchEvent(new f.w.Event('scroll'));await wait(140);
 f.w.document.querySelector('#bell').addEventListener('click',()=>f.w.document.querySelector('#shell').remove(),{once:true});
 f.click('bell');assert.equal(f.panel(),null);
 f.click('bell');await wait(450);assert.equal(f.scroll().scrollTop,0);
});

test('native rows without data IDs retain the notification when new items arrive and relative time changes',async t=>{
 const f=fixture(t);f.mount();f.scroll().scrollTop=550;
 const paint=(offset,label)=>{
   const row=f.w.document.querySelector('#article');row.className='m-navbarNoticeItem';row.textContent='あなたの記事にスキしました '+label;
   row.getBoundingClientRect=()=>{const top=offset-f.scroll().scrollTop;return {width:360,height:40,top,bottom:top+40}};
 };
 paint(570,'2分前');f.scroll().dispatchEvent(new f.w.Event('scroll'));await wait(145);
 f.w.document.querySelector('#shell').remove();f.navigate('/creator');
 f.w.document.querySelector('#bell').addEventListener('click',()=>paint(690,'3分前'));
 f.click('bell');await until(()=>f.scroll()?.scrollTop===670,'same native row retains its offset without a data ID');
});

test('Back does not settle on a pixel offset before the saved notification mounts',async t=>{
 const first=fixture(t);first.mount();first.scroll().scrollTop=550;
 const paint=(f,offset)=>{
  const row=f.w.document.querySelector('#article');row.setAttribute('data-notification-id','notice-42');
  row.getBoundingClientRect=()=>{const top=offset-f.scroll().scrollTop;return {width:360,height:40,top,bottom:top+40}};
 };
 paint(first,570);first.click('article');
 const f=fixture(t,{state:first.w.history.state,records:first.w.sessionStorage.getItem(STORAGE)});
 await until(()=>f.panel());await wait(520);paint(f,690);
 await until(()=>f.scroll()?.scrollTop===670,'a late native row overrides the fallback scroll');
});


test('通知行からプロフィールとマガジンに移動してBackすると閲覧位置へ戻る',async t=>{
 const f=fixture(t);f.mount();f.scroll().scrollTop=460;
 const row=f.w.document.getElementById('profile').parentElement;row.classList.add('m-navbarNoticeItem');
 f.click('profile');const marked=f.w.history.state;assert.equal(typeof marked[ENTRY],'string');
 f.navigate('/creator');f.w.document.querySelector('#shell').remove();f.back(marked);
 await until(()=>f.scroll()?.scrollTop===460);await wait(300);
 const profile=f.w.document.getElementById('profile');profile.parentElement.classList.add('m-navbarNoticeItem');profile.href='/creator/m/m123abc';
 f.click('profile');const magazine=f.w.history.state;assert.equal(typeof magazine[ENTRY],'string');
 f.navigate('/creator/m/m123abc');f.w.document.querySelector('#shell').remove();f.back(magazine);
 await until(()=>f.scroll()?.scrollTop===460);assert.equal(f.clicks(),2);
});

test('最初のベル操作がhydration前に無視されても、有限の再確認で復帰する',async t=>{
 const first=fixture(t);first.mount();first.scroll().scrollTop=490;first.click('article');
 const f=fixture(t,{load:false,state:first.w.history.state,records:first.w.sessionStorage.getItem(STORAGE)});
 const bell=f.w.document.getElementById('bell');let attempts=0;
 bell.addEventListener('click',event=>{if(++attempts===1)event.stopImmediatePropagation()},{capture:true});
 f.evaluate();
 await wait(1700);
 assert.equal(attempts,2);assert.equal(f.scroll()?.scrollTop,490);assert.equal(f.w.__mumeiNotificationReturnDone,true);
});

test('ベルを開いたままDMとトップへの画面移動をした場合もBackで通知へ戻る',async t=>{
 for(const path of ['/messages/rooms/fixture','/']){
  const f=fixture(t,{url:'https://note.com/creator/n/n123abc'});f.mount();f.scroll().scrollTop=570;
  const a=f.w.document.createElement('a');a.id='nav';a.href=path;a.textContent=path==='/'?'トップ':'DM';f.w.document.querySelector('header').append(a);
  f.click('nav');const marked=f.w.history.state;assert.equal(typeof marked[ENTRY],'string','top/DM navigation keeps source marker');
  f.w.history.pushState({other:true},'',path);f.w.document.querySelector('#shell').remove();await wait(80);
  assert.equal(f.clicks(),0,'never open the bell in the destination screen');
  f.w.history.back();
  await until(()=>f.scroll()?.scrollTop===570,'Back restores the bell at the original scroll offset');
  assert.equal(f.clicks(),1);
 }
});


test('noteのルーターが出発元のhistory.stateを上書きしても実際のBackで復帰する',async t=>{
 const f=fixture(t);f.mount();f.scroll().scrollTop=630;
 f.click('article');f.w.history.replaceState({router:{key:'native-replaced'}},'', '/');
 f.w.history.pushState({article:true},'', '/creator/n/n123abc');f.w.document.querySelector('#shell').remove();
 await wait(180);f.w.history.back();
 await until(()=>f.scroll()?.scrollTop===630,'Back recovers the verified tab-local departure after router state replacement');
 assert.equal(f.w.history.state.router.key,'native-replaced');assert.equal(f.clicks(),1);
});

test('リンクを直接押さない委譲された通知行タップも記事到着を確認してBackで復帰する',async t=>{
 const f=fixture(t);f.mount();f.scroll().scrollTop=510;
 const row=f.w.document.querySelector('#article').parentElement;row.id='row';row.classList.add('m-navbarNoticeItem');
 f.click('row');assert.equal(f.w.history.state[ENTRY],undefined,'ordinary row taps do not mark a history entry prematurely');
 f.w.history.pushState({article:true},'', '/creator/n/n123abc');f.w.document.querySelector('#shell').remove();
 await wait(180);f.w.history.back();await until(()=>f.scroll()?.scrollTop===510);
 assert.equal(f.clicks(),1);
});

test('別Documentの記事で出発を確認した後、履歴マーカーを失ったブラウザーBackも復帰する',async t=>{
 const first=fixture(t);first.mount();first.scroll().scrollTop=740;first.click('article');
 const copy=(a,b)=>{for(let i=0;i<a.sessionStorage.length;i++){const k=a.sessionStorage.key(i);b.sessionStorage.setItem(k,a.sessionStorage.getItem(k))}};
 const article=fixture(t,{url:'https://note.com/creator/n/n123abc',load:false});copy(first.w,article.w);article.evaluate();
 const f=fixture(t,{load:false,state:{router:{key:'after-reload'}}});copy(article.w,f.w);
 f.w.performance.getEntriesByType=type=>type==='navigation'?[{type:'back_forward'}]:[];
 f.evaluate();await until(()=>f.scroll()?.scrollTop===740);assert.equal(f.clicks(),1);
});

test('noteの戻るコントロールがpushStateでトップに戻す時もベルを復帰する',async t=>{
 const f=fixture(t);f.mount();f.scroll().scrollTop=560;f.click('article');
 f.w.history.pushState({article:true},'', '/creator/n/n123abc');f.w.document.querySelector('#shell').remove();await wait(180);
 const back=f.w.document.createElement('button');back.id='note-back';back.setAttribute('aria-label','戻る');
 f.w.document.querySelector('main').append(back);back.addEventListener('click',()=>f.w.history.pushState({router:{key:'new-top'}},'', '/'));
 f.click('note-back');await until(()=>f.scroll()?.scrollTop===560);assert.equal(f.clicks(),1);
});

test('記事の後に同じURLへ通常移動しただけでは自動的にベルを開かない',async t=>{
 const f=fixture(t);f.mount();f.click('article');
 f.w.history.pushState({article:true},'', '/creator/n/n123abc');f.w.document.querySelector('#shell').remove();await wait(180);
 f.w.history.pushState({router:{key:'normal-top'}},'', '/');f.w.dispatchEvent(new f.w.PageTransitionEvent('pageshow',{persisted:false}));
 await wait(400);assert.equal(f.clicks(),0);assert.equal(f.panel(),null);
});

test('モバイルの文字なし公式通知リンクを本文中の別の通知ボタンより優先する',async t=>{
 const first=fixture(t);first.mount();first.scroll().scrollTop=510;first.click('article');
 const f=fixture(t,{load:false,state:first.w.history.state,records:first.w.sessionStorage.getItem(STORAGE)});
 const bell=f.w.document.createElement('a');bell.href='/notifications';bell.innerHTML='<svg></svg>';
 f.w.document.querySelector('#bell').replaceWith(bell);
 const decoy=f.w.document.createElement('button');decoy.setAttribute('aria-label','通知設定');f.w.document.querySelector('main').append(decoy);
 let clicks=0,wrong=0;bell.addEventListener('click',e=>{e.preventDefault();clicks++;f.mount()});decoy.addEventListener('click',()=>wrong++);
 f.evaluate();await until(()=>f.scroll()?.scrollTop===510);assert.equal(clicks,1);assert.equal(wrong,0);
});

test('EdgeのNavigation APIの元entry keyでhistory.stateのない戻りを検証し、別entryを拒否する',async t=>{
 for(const same of [true,false]){
  const f=fixture(t,{load:false}),nav=new f.w.EventTarget();
  Object.defineProperty(f.w,'navigation',{value:nav});nav.currentEntry={key:'source-key',url:f.w.location.href};
  const change=(path,key,type)=>{
   const from=nav.currentEntry;f.w.history.replaceState({router:{key}},'',path);nav.currentEntry={key,url:f.w.location.href};
   const e=new f.w.Event('currententrychange');Object.defineProperties(e,{from:{value:from},navigationType:{value:type}});nav.dispatchEvent(e);
  };
  f.evaluate();f.mount();f.scroll().scrollTop=480;f.click('article');
  change('/creator/n/n123abc','article-key','push');f.w.document.querySelector('#shell').remove();
  change('/',same?'source-key':'unrelated-key','traverse');await wait(420);
  assert.equal(f.clicks(),same?1:0);if(same)assert.equal(f.scroll()?.scrollTop,480);
 }
});

test('Androidのタッチタップでclickが配信されなくても復帰し、スワイプでは目印を作らない',async t=>{
 const f=fixture(t);f.mount();f.scroll().scrollTop=530;
 const target=f.w.document.querySelector('#article');
 const pointer=(type,y)=>{const e=new f.w.MouseEvent(type,{bubbles:true,button:0,clientX:20,clientY:y});Object.defineProperties(e,{pointerType:{value:'touch'},isPrimary:{value:true},pointerId:{value:1}});target.dispatchEvent(e)};
 pointer('pointerdown',200);pointer('pointermove',130);pointer('pointerup',130);
 assert.equal(f.w.history.state[ENTRY],undefined,'a vertical swipe never saves a navigation marker');
 pointer('pointerdown',200);pointer('pointerup',201);const marker=f.w.history.state[ENTRY];assert.equal(typeof marker,'string');
 f.click('article');assert.equal(f.w.history.state[ENTRY],marker,'the later compatibility click does not checkpoint twice');
 f.w.history.replaceState({router:{key:'replaced'}},'','/');f.w.history.pushState({article:true},'', '/creator/n/n123abc');f.w.document.querySelector('#shell').remove();
 await wait(180);f.w.history.back();await until(()=>f.scroll()?.scrollTop===530);assert.equal(f.clicks(),1);
});

test('Androidの公式通知リンクがSPAで通知専用画面へ遷移する場合もホームとの往復を起こさず位置を復元する',async t=>{
 const first=fixture(t);first.mount();first.scroll().scrollTop=505;first.click('article');
 const f=fixture(t,{load:false,state:first.w.history.state,records:first.w.sessionStorage.getItem(STORAGE)});
 const bell=f.w.document.createElement('a');bell.href='/notifications';f.w.document.querySelector('#bell').replaceWith(bell);
 const nav=new f.w.EventTarget();Object.defineProperty(f.w,'navigation',{value:nav});
 nav.currentEntry={key:'source',url:f.w.location.href};let clicks=0;
 bell.addEventListener('click',e=>{
  e.preventDefault();clicks++;const from=nav.currentEntry;f.w.history.pushState({native:true},'', '/notifications');nav.currentEntry={key:'notifications',url:f.w.location.href};
  const change=new f.w.Event('currententrychange');Object.defineProperties(change,{from:{value:from},navigationType:{value:'push'}});nav.dispatchEvent(change);f.mount();
 });
 f.evaluate();await until(()=>f.scroll()?.scrollTop===505,'native mobile notification page has the restored scroll');
 assert.equal(f.w.location.pathname,'/notifications');assert.equal(clicks,1);
});
