import test from 'node:test';
import assert from 'node:assert/strict';
import * as React from 'react';
import { sceneFixture, pause } from './react-scene-fixture.mjs';

const keys = Array.from({length: 10}, (_,i) => 'n' + i.toString(16).padStart(12,'0'));

async function fixture(t) {
  const h = await sceneFixture(t);
  const {useOwnerNoteStatus} = h.load('src/owner-note-status.ts');
  const calls = [];
  let observer, status;
  h.w.IntersectionObserver = class {
    constructor(notify){this.notify=notify;observer=this;}
    observe() {} disconnect() {}
  };
  const read = (request, token, signal) => new Promise((resolve,reject) => calls.push({request,token,signal,resolve,reject}));
  const flush = run => React.act(async()=>{run();await pause()});
  function Screen({token,creator}) {
    status=useOwnerNoteStatus(token,creator,keys,read);
    return React.createElement('div',{ref:status.viewportRef},keys.map(key=>React.createElement('article',{key,'data-owner-status-key':key})));
  }
  async function view(items, visible=true) {
    await flush(()=>observer.notify(items.map(key=>({target:h.w.document.querySelector('[data-owner-status-key="'+key+'"]'),isIntersecting:visible}))));
  }
  return {calls,flush,view,w:h.w,load:h.load,status:()=>status,render:(token,creator='writer')=>h.render(Screen,{token,creator})};
}

test('status reads only visible articles in bounded serial batches and preserves unknown values',async t=>{
  const h=await fixture(t);
  await h.render('owner-ok');
  assert.equal(h.calls.length,1);
  assert.deepEqual({...h.calls[0].request},{creator:'writer'});
  assert.equal(h.status().following,'loading');
  await h.view(keys.slice(0,8));
  assert.equal(h.calls.length,1);
  await h.flush(()=>h.calls[0].resolve({following:false}));
  assert.equal(h.status().following,false);
  assert.deepEqual([...h.calls[1].request.articles],keys.slice(0,4));
  assert.deepEqual([...h.calls[1].request.fields],['liked']);
  await h.view([keys[6],keys[7]],false);
  await h.flush(()=>h.calls[1].resolve({states:[{key:keys[0],liked:true,added:false}]}));
  assert.deepEqual({...h.status().articles[keys[0]]},{liked:true,added:false});
  assert.equal(h.status().articles[keys[1]].liked,'unknown');
  assert.deepEqual([...h.calls[2].request.articles],keys.slice(4,6));
  await h.flush(()=>h.calls[2].reject(new Error('unavailable')));
  assert.equal(h.status().articles[keys[4]].liked,'error');
  assert.equal(h.status().articles[keys[4]].added,'unknown');
  assert.equal(h.status().articles[keys[8]],undefined);
  assert.equal(h.calls.length,3);
});

test('liked-only receipts keep known membership and do not refetch missing membership on focus',async t=>{
  const h=await fixture(t);
  await h.render('owner-ok','');await h.view(keys.slice(0,2));
  assert.deepEqual([...h.calls[0].request.fields],['liked']);
  await h.flush(()=>h.status().setArticle(keys[0],{added:true}));
  await h.flush(()=>h.calls[0].resolve({states:keys.slice(0,2).map(key=>({key,liked:false}))}));
  assert.deepEqual({...h.status().articles[keys[0]]},{liked:false,added:true});
  assert.deepEqual({...h.status().articles[keys[1]]},{liked:false,added:'unknown'});
  await h.flush(()=>{
    h.w.dispatchEvent(new h.w.Event('blur'));h.w.dispatchEvent(new h.w.Event('focus'));
  });
  assert.equal(h.calls.length,1);
});

test('verified writes take precedence over a delayed read, field by field',async t=>{
  const h=await fixture(t);
  const account=h.load('src/insight-account-store.ts');
  h.w.localStorage.setItem(account.INSIGHT_TOKEN_KEY,'owner-ok');
  h.w.localStorage.setItem(account.ACTIVE_ACCOUNT_KEY,'ss_yr');
  await h.render('owner-ok');
  await h.view([keys[0]]);
  await h.flush(()=>h.status().setFollowing(true));
  await h.flush(()=>h.calls[0].resolve({following:false}));
  assert.equal(h.status().following,true);
  await h.flush(()=>h.status().setArticle(keys[0],{liked:true}));
  await h.flush(()=>h.calls[1].resolve({states:[{key:keys[0],liked:false,added:true}]}));
  assert.deepEqual({...h.status().articles[keys[0]]},{liked:true,added:true});
  await h.flush(()=>h.status().refreshArticle(keys[0]));
  assert.equal(h.calls.length,3);
  assert.equal(h.status().articles[keys[0]].added,'loading');
});

test('switching sessions aborts and discards the old gallery status request',async t=>{
  const h=await fixture(t);
  await h.render('owner-first','one');
  await h.render('owner-second','two');
  assert.ok(h.calls[0].signal.aborted);
  assert.equal(h.calls[1].token,'owner-second');
  assert.equal(h.calls[1].request.creator,'two');
  await h.flush(()=>h.calls[0].resolve({following:true}));
  assert.equal(h.status().following,'loading');
  await h.flush(()=>h.calls[1].resolve({}));
  assert.equal(h.status().following,'unknown');
});

test("an uncertain magazine write rechecks membership without extinguishing a confirmed like",async t=>{
  const h=await fixture(t);
  await h.render("owner-ok","");await h.view([keys[0]]);
  await h.flush(()=>h.calls[0].resolve({states:[{key:keys[0],liked:true,added:true}]}));
  await h.flush(()=>h.status().refreshArticle(keys[0],"added"));
  assert.equal(h.status().articles[keys[0]].liked,true);
  await h.flush(()=>h.calls[1].resolve({states:[{key:keys[0],added:false}]}));
  assert.deepEqual({...h.status().articles[keys[0]]},{liked:true,added:false});
});

test('after account switch a late like cannot replace the visible status',async t=>{
  const h=await fixture(t);
  const account=h.load('src/insight-account-store.ts');
  h.w.localStorage.setItem(account.INSIGHT_TOKEN_KEY,'owner-ok');
  h.w.localStorage.setItem(account.ACTIVE_ACCOUNT_KEY,'ss_yr');
  await h.render('owner-ok','');await h.view([keys[0]]);
  await h.flush(()=>h.calls[0].resolve({states:[{key:keys[0],liked:false}]}));
  h.w.localStorage.setItem(account.ACTIVE_ACCOUNT_KEY,'other');
  await h.flush(()=>h.status().setArticle(keys[0],{liked:true}));
  assert.equal(h.status().articles[keys[0]].liked,false);
});
