import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';

const source = readFileSync('public/note-insight-dm-reader-v1.js', 'utf8');
const room = i => '00000000-0000-4000-8000-' + String(i).padStart(12, '0');
const tokenKey = id => 'mumei_insight_dm_sync_token_v1:' + id;
const start = Date.parse('2026-12-20T00:00:00Z');
const item = i => '<li><a href="/messages/rooms/' + room(i) + '"><img alt="相手' + i + '" src="/icon.png"><span>非公開テスト' + i + '</span> <time>3分前</time></a></li>';
function fixture(t, count=3) {
  const dom = new JSDOM('<ul>' + Array.from({length:count}, (_,i)=>item(i)).join('') + '</ul>', {
    url:'https://note.com/messages/rooms', runScripts:'outside-only', pretendToBeVisual:true,
  });
  const w=dom.window, doc=w.document, store=new Map([[tokenKey('tester'),'token-1'],[tokenKey('other'),'token-2']]);
  const identities=[], reads=[], posts=[], responses=[], statuses=[];
  let now=start, user='tester';
  w.setInterval=w.setTimeout=()=>0;
  w.Date.now=()=>now;
  w.MutationObserver=class { observe(){} };
  w.HTMLElement.prototype.getBoundingClientRect=()=>({width:270,height:55,left:0,right:270,top:0,bottom:55});
  w.fetch=async()=>{identities.push(user);return Response.json({data:{urlname:user}})};
  w.GM={
    getValue:async (key,fallback)=>store.get(key)??fallback,
    setValue:async (key,value)=>store.set(key,structuredClone(value)),
    xmlHttpRequest(options){
      const body=JSON.parse(options.data);
      if(body.readerStatus){statuses.push(body.readerStatus);return options.onload({status:200,responseText:'{"ok":true}'})}
      posts.push({body,token:options.headers['X-Ingest-Token'],bytes:Buffer.byteLength(options.data)});
      const response=responses.shift();
      if(response==='error')return options.onerror();
      options.onload({status:200,responseText:JSON.stringify(response??{ok:true,noteId:body.noteId,threadCount:body.threads.length})});
    },
  };
  w.__mumeiDmNetworkV2={readHistory:async id=>{reads.push(id);return {complete:true,read:1,saved:0,stored:1}}};
  w.eval(source);
  t.after(()=>w.close());
  return {doc,posts,statuses,store,reads,responses,identities,
    user(name){user=name},
    async tick(ms=5000){
      now+=ms;assert.equal(w.__mumeiInsightDmReaderV1Api.run(),true);
      for(let i=0;i<5;i++)await new Promise(resolve=>setImmediate(resolve));
    },
  };
}

test('12 list scans in one minute send one list while identity checks and room history continue',async t=>{
  const h=fixture(t,21);
  for(let i=0;i<12;i++)await h.tick(i?5000:0);
  assert.equal(h.identities.length,12);
  assert.equal(h.reads.length,42);
  assert.equal(h.statuses.length,42);
  assert.equal(h.posts.length,1);
  assert.equal(h.posts[0].body.threads.length,21);
  assert.equal(h.posts[0].body.threads[0].last_message_at,new Date(start-180000).toISOString());
  assert.equal(h.store.get('mumei_insight_dm_checkpoint_v1:tester').threadCount,21);
  assert.ok(!JSON.stringify([...h.store]).includes('非公開テスト'));
  await h.tick(245000);
  assert.equal(h.posts.length,2,'periodically reconcile all metadata');
  assert.equal(h.posts[1].body.threads.length,21);
});

test('changes to a preview, exact time, profile image or room list send only affected rows',async t=>{
  const h=fixture(t);
  await h.tick();
  const list=h.doc.querySelector('ul'),second=list.children[1];
  list.prepend(second);await h.tick();
  assert.equal(h.posts.length,1);
  second.querySelector('span').textContent='新しい内容';
  await h.tick();
  assert.match(h.posts.at(-1).body.threads[0].meta.preview,/新しい内容/);
  const stamp='2026-12-19T23:59:42Z';
  second.querySelector('time').dateTime=stamp;await h.tick();
  assert.equal(h.posts.at(-1).body.threads[0].last_message_at,stamp);
  second.querySelector('img').src='/icon2.png';await h.tick();
  list.insertAdjacentHTML('beforeend',item(3));await h.tick();
  await h.tick();
  assert.deepEqual(h.posts.map(p=>p.body.threads.map(r=>r.thread_key)),[[room(0),room(1),room(2)],[room(1)],[room(1)],[room(1)],[room(3)]]);
});

test('only a full, same-account acknowledgement can suppress a retry, including after a failed edit reverts',async t=>{
  const h=fixture(t,1);
  h.responses.push('error',{ok:true,noteId:'other',threadCount:1},{ok:true,noteId:'tester',threadCount:0},{ok:true});
  for(let i=0;i<6;i++)await h.tick();
  assert.equal(h.posts.length,5);
  const preview=h.doc.querySelector('li span'),old=preview.textContent;
  h.responses.push('error');preview.textContent='編集中';await h.tick();
  preview.textContent=old;await h.tick();await h.tick();
  assert.equal(h.posts.length,7);
});

test('new pairing, sign-out and account changes invalidate receipts',async t=>{
  const h=fixture(t,1);
  await h.tick();
  h.store.set(tokenKey('tester'),'token-3');await h.tick();
  h.user('other');await h.tick();
  h.user('');await h.tick();
  h.user('other');await h.tick();
  h.store.delete(tokenKey('other'));await h.tick();
  h.store.set(tokenKey('other'),'token-2');await h.tick();
  assert.deepEqual(h.posts.map(p=>[p.body.noteId,p.token]),[['tester','token-1'],['tester','token-3'],['other','token-2'],['other','token-2'],['other','token-2']]);
});
