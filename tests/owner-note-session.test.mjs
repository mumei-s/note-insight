import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const file = name => readFileSync(new URL('../public/'+name,import.meta.url),'utf8');
const relay = file('insight-owner-session-v1.js'), runtime = file('insight-owner-actions-runtime-v2.js');
const app='https://mumei-s.github.io/note-insight/', note='https://note.com/reader/n/n111111111111';
const article='n111111111111', magazine='m222222222222', creator='reader', secret='only-on-INSIGHT';
function fixture(t,options={}) {
  const values=new Map(), hooks=new Map(), calls=[], notes=[], writes=[], reads=[], listeners=[];
  let n=0, liked=false, added=!!options.preadded, following=false, session='ss_yr', checks=0;
  const gm={
    async getValue(k,fallback){return values.get(k) ?? fallback;},
    async deleteValue(k){values.delete(k);},
    async setValue(k,v){values.set(k,v);calls.push({k,v});for(const {key,cb} of hooks.values())if(k===key)cb(k,null,v,true);},
    addValueChangeListener(key,cb){const id=++n;hooks.set(id,{key,cb});return id;},
    removeValueChangeListener(id){hooks.delete(id);},
    xmlHttpRequest(r){if(options.firstPartyOnly)throw Error('a ready note tab should handle this write without cross-site traffic');assert.equal(r.method,'GET');r.onload({status:401,responseText:'{}',finalUrl:r.url});},
  };
  function realm(url) {
    const window=new JSDOM('<body/>',{url,runScripts:'outside-only'}).window;
    window.GM=gm;Object.defineProperty(window.crypto,'randomUUID',{value:randomUUID});
    t.after(()=>window.close());
    return window;
  }
  function install(w) {w.eval(relay);w.eval(runtime);w.InsightOwnerActions.install('notification');}
  const src=realm(app);
  const tokenKey='mumei-insight-access-token';src.localStorage.setItem(tokenKey,secret);
  src.localStorage.setItem('mumei-insight-active-account-v3','ss_yr');
  src.fetch=async(url,init)=>{
    assert.equal(String(url),'https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-access');
    assert.equal(init.headers['X-Insight-Token'],secret);
    checks++;
    if(checks===2 && options.beforeGrant)await options.beforeGrant();
    return Response.json({ok:true,application:{status:'active',noteId:options.revokeBeforeGrant && checks>1?'other':session}});
  };
  src.postMessage=(data,origin)=>{
    for(const pending of listeners) if(data.type==='insight-owner-bundled-response' && pending.id===data.id)pending.done(data);
    queueMicrotask(()=>src.dispatchEvent(new src.MessageEvent('message',{source:src,origin,data})));
  };
  install(src);
  function openNote(url=note) {
    const w=realm(url);notes.push(w);w.fetch=async(url,init)=>{
      assert.equal(init.credentials,'same-origin');
      assert.ok(!JSON.stringify(init).includes(secret));
      const path=new URL(url).pathname;
      if (init.method==='POST' || init.method==='DELETE') {
        writes.push({w,path,method:init.method,body:JSON.parse(init.body || '{}')});
        if(options.ambiguous)throw new Error('lost response');
        if (path.endsWith('/likes'))liked=init.method==='POST';
        else if(path.endsWith('/notes'))added=true;
        else if(path==='/api/v3/magazines/'+magazine+'/notes/'+article)added=false;
        else if(path==='/api/v3/users/17/following')following=init.method==='POST';
        else assert.fail(path);
        return Response.json({data:{}});
      }
      reads.push({w,path});
      if(path.endsWith('/current_user'))return Response.json({data:{user:{urlname:options.noteUser||'ss_yr'}}});
      if(path==='/api/v2/creators/'+creator)return Response.json({data:{id:17,urlname:creator,isFollowing:following}});
      if(path==='/api/v3/notes/lookup')return Response.json({data:[{key:article,is_liked:liked,like_count:options.likeCount}]});
      if(path==='/api/v3/magazines/add_to_magazines' && options.catalogFailure){
        if(options.catalogFailure==='network')throw new TypeError('suspended note tab');
        return Response.json({error:'too many requests'},{status:429});
      }
      if(path==='/api/v3/magazines/add_to_magazines')return Response.json({data:{
        magazines:[{key:magazine,name:'保存先',cover_image_url:'https://assets.st-note.com/fixture-cover.jpg'}],
        added_magazine_keys:added?[magazine]:[],available_magazine_keys:options.readOnlyMagazine?[]:[magazine],
      }});
      if(path==='/api/v3/notes/'+article)return Response.json({data:{key:article,id:3,isLiked:liked,belonging_magazine_keys:added?[magazine]:[]}});
      if(path==='/api/v1/my/magazines')return Response.json({data:{magazines:[{key:magazine,name:'保存先',is_added:added}]}});
      return Response.json({error:'not found'},{status:404});
    };install(w);return w;
  }
  function click(action,args={}) {
    const id=randomUUID();
    return new Promise(done=>{
      listeners.push({id,done});
      src.postMessage({type:'insight-owner-bundled-request',action,id,article,...args},src.location.origin);
    });
  }
  const cancel=()=>src.postMessage({type:'insight-owner-bundled-cancel',id:listeners.at(-1).id},src.location.origin);
  return {openNote,click,cancel,writes,reads,calls,values,src,notes};
}
test('one tap uses exactly one existing authenticated note tab, including when two tabs are open',async t=>{
  const b=fixture(t,{firstPartyOnly:true});b.openNote();b.openNote();assert.equal(b.reads.length,0);
  const answer=await b.click('like');assert.equal(answer.ok,true,answer.error);assert.equal(answer.result.already,false);
  assert.equal(b.writes.length,1);assert.equal(new Set(b.reads.map(read=>read.w)).size,1);
  assert.equal(b.writes[0].path,'/api/v3/notes/'+article+'/likes');
  assert.equal((await b.click('like')).result.already,true);assert.equal(b.writes.length,1);
  assert.equal(JSON.stringify(b.calls).includes(secret),false);
  assert.ok(![...b.values.keys()].some(k=>k.endsWith(':permit')||k.endsWith(':request')||k.endsWith(':event')));
});
test('magazine list reads and the selected add round-trip from INSIGHT without creating a panel on note',async t=>{
  const b=fixture(t);const w=b.openNote();
  const list=await b.click('magazines');assert.equal(list.ok,true,list.error);assert.equal(list.result.magazines[0].key,magazine);
  assert.equal(b.writes.length,0);const added=await b.click('add',{magazine});assert.equal(added.ok,true,added.error);
  assert.equal(b.writes.length,1);assert.equal(b.writes[0].path,'/api/v3/magazines/'+magazine+'/notes');
  assert.equal((await b.click('magazines')).result.magazines[0].added,true);
  assert.equal(w.document.body.childElementCount,0);
});
test('a preexisting read-only magazine keeps its cover and both lamps through the note tab relay',async t=>{
  const b=fixture(t,{preadded:true,readOnlyMagazine:true}); b.openNote();
  const catalog=await b.click('magazines');
  assert.equal(catalog.result?.added,true,catalog.error);
  assert.deepEqual({...catalog.result.magazines[0]},{
    key:magazine,title:'保存先',thumbnail:'https://assets.st-note.com/fixture-cover.jpg',added:true,editable:false
  });
  const status=await b.click('status',{articles:[article]});
  assert.equal(status.result?.states[0].added,true,status.error);
  assert.deepEqual(b.writes,[]);
});
test('a transient article catalog failure recovers in the linked session; a rate limit never replays it',async t=>{
  for (const catalogFailure of ['network','limited']) {
    const b=fixture(t,{catalogFailure}); b.openNote();
    const result=await b.click('magazines');
    if (catalogFailure==='network') {
      assert.equal(result.ok,true,result.error);
      assert.equal(result.result.magazines[0].key,magazine);
      assert.equal(result.result.magazines[0].added,false);
      assert.ok(b.reads.some(read=>read.path==='/api/v1/my/magazines'));
    } else {
      assert.equal(result.ok,false);
      assert.equal(result.code,undefined);
      assert.ok(!b.reads.some(read=>read.path==='/api/v1/my/magazines'));
    }
    assert.equal(b.reads.filter(read=>read.path==='/api/v3/magazines/add_to_magazines').length,1);
    assert.deepEqual(b.writes,[]);
  }
});
test('a revoked INSIGHT identity and a different note identity cannot write',async t=>{
  for(const options of [{revokeBeforeGrant:true},{noteUser:'other'}]){
    const b=fixture(t,options);b.openNote();const r=await b.click('like');
    assert.equal(r.ok,false);assert.equal(b.writes.length,0);
  }
});
test('a write with a lost receipt never falls back, resends, or claims success',async t=>{
  const b=fixture(t,{ambiguous:true});b.openNote();b.openNote();const r=await b.click('like');
  assert.equal(r.ok,true);assert.equal(r.result.verified,false);assert.equal(b.writes.length,1);
});
test('unavailable relay retains gesture-based note fallback; unauthorized actions never reach the relay',async t=>{
  const b=fixture(t);b.openNote('https://note.com/settings');const r=await b.click('like');assert.equal(r.code,'NOTE_FIRST_PARTY_REQUIRED');
  await assert.rejects(b.src.InsightOwnerSession.run('notification',{action:'follow',article},{current:()=>{},authorize:async()=>{}},new b.src.AbortController().signal),/操作/);
  assert.equal(b.reads.length,0);assert.equal(b.writes.length,0);
});

test('closing the gallery while the owner grant is being checked prevents the note write',async t=>{
  let reached, resume;
  const waiting=new Promise(resolve=>{reached=resolve;});
  const b=fixture(t,{beforeGrant:()=>{reached();return new Promise(resolve=>{resume=resolve;});}});
  b.openNote();const result=b.click('like');await waiting;
  b.cancel();await Promise.resolve();resume();
  assert.equal((await result).ok,false);assert.equal(b.writes.length,0);
  assert.equal(b.calls.some(item=>item.k.endsWith(':permit') && item.v.ok),false);
});

test('read-only lamps follow verified transitions in both directions on the signed-in note tab',async t=>{
  const b=fixture(t,{firstPartyOnly:true});
  b.openNote();
  b.src.sessionStorage.setItem('insight-owner-follow-enabled','1');
  async function checkState(value) {
    const reply=await b.click('status',{creator,articles:[article]});
    assert.equal(reply.ok,true,reply.error);
    assert.equal(reply.result.following,value);
    assert.deepEqual({...reply.result.states[0]},{key:article,liked:value,added:value});
  }
  await checkState(false);
  assert.equal(b.writes.length,0);
  for(const [action,args] of [['like',{}],['add',{magazine}],['follow',{creator}]]){
    const reply=await b.click(action,args);
    assert.equal(reply.ok,true,reply.error);assert.notEqual(reply.result.verified,false);
  }
  await checkState(true);
  for(const [action,args] of [['unlike',{}],['remove',{magazine}],['unfollow',{creator}]]){
    const reply=await b.click(action,args);
    assert.equal(reply.ok,true,reply.error);assert.notEqual(reply.result.verified,false);
    const repeated=await b.click(action,args);
    assert.equal(repeated.result?.already,true,repeated.error);
  }
  await checkState(false);
  assert.deepEqual(b.writes.map(row=>[row.method,row.path]),[
    ['POST','/api/v3/notes/'+article+'/likes'],['POST','/api/v3/magazines/'+magazine+'/notes'],
    ['POST','/api/v3/users/17/following'],['DELETE','/api/v3/notes/'+article+'/likes'],
    ['DELETE','/api/v3/magazines/'+magazine+'/notes/'+article],['DELETE','/api/v3/users/17/following'],
  ]);
  assert.equal(JSON.stringify(b.calls).includes(secret),false);
});

test('the signed-in note tab reads only the requested lamp and carries an exact like count without a magazine scan',async t=>{
  const b=fixture(t,{likeCount:25,preadded:true});b.openNote();
  const reply=await b.click('status',{articles:[article],fields:['liked']});
  assert.equal(reply.ok,true,reply.error);
  assert.deepEqual(b.reads.map(r=>r.path),['/api/v2/current_user','/api/v3/notes/lookup','/api/v2/current_user']);
  assert.deepEqual({...reply.result.states[0]},{key:article,liked:false,likeCount:25});
  b.reads.length=0;
  const membership=await b.click('status',{articles:[article],fields:['added']});
  assert.equal(membership.ok,true,membership.error);
  assert.deepEqual({...membership.result.states[0]},{key:article,added:true});
  assert.ok(!b.reads.some(r=>r.path==='/api/v3/notes/lookup'));
  assert.deepEqual(b.writes,[]);
});

test('the note tab rejects malformed counts without changing the signed-in viewer flag',async t=>{
  const options={likeCount:0}, b=fixture(t,options);b.openNote();
  for (const count of [0,-1,1.5,'25',Number.MAX_SAFE_INTEGER+1]) {
    options.likeCount=count;
    const reply=await b.click('status',{articles:[article],fields:['liked']});
    assert.equal(reply.ok,true,reply.error);
    assert.deepEqual({...reply.result.states[0]},{key:article,liked:false,...(count===0?{likeCount:0}:{})});
  }
  assert.deepEqual(b.writes,[]);
});

test('status and mutation relay reject invalid batches and incomplete targets before discovery',async t=>{
  const b=fixture(t);
  for (const action of [
    {action:'status'},{action:'status',articles:[article,article]},
    {action:'status',creator:'@invalid'},{action:'status',articles:['invalid']},
    ...[[],null,'liked',['liked','liked'],['liked','other'],['liked','added','liked']].map(fields=>({action:'status',articles:[article],fields})),
    {action:'status',articles:Array.from({length:13},(_,i)=>'n'+i.toString(16).padStart(12,'0'))},
    {action:'unfollow',creator:'ss_yr'},{action:'remove',article},
  ]) {
    await assert.rejects(b.src.InsightOwnerSession.run('notification',action,
      {current:()=>{},authorize:async()=>{}},new b.src.AbortController().signal));
  }
  assert.equal(b.calls.length,0);
});

test('turning follow OFF while INSIGHT is authorizing cancels before a follow grant',async t=>{
  let b;
  b=fixture(t,{beforeGrant:()=>b.src.sessionStorage.removeItem('insight-owner-follow-enabled')});
  b.src.sessionStorage.setItem('insight-owner-follow-enabled','1');b.openNote();
  const reply=await b.click('follow',{creator});
  assert.equal(reply.ok,false);
  assert.equal(b.writes.length,0);
  assert.equal(b.calls.some(item=>item.k.endsWith(':permit') && item.v.ok),false);
});
