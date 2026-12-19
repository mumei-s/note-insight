import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import vm from 'node:vm';

const script=readFileSync(new URL('../public/insight-owner-actions-runtime-v2.js',import.meta.url),'utf8');
const ids=Array.from({length:6},(_,i)=>'n'+String(i+1).padStart(12,'0'));
const key='m000000000001';
const rows=[{key,name:'保存先'}];

function fixture(options={}) {
  const window=new EventTarget();
  window.top=window.self=window;
  const calls=[],published=[];
  let device,account=0,base=0;
  async function fetch(url,init) {
    assert.equal(init.method,'GET');
    const {pathname:path,searchParams:q}=new URL(url);
    let data;
    if (path==='/api/v2/current_user') {
      account++;
      data={user:{urlname:options.switched && account>1?'another':'ss_yr'}};
    } else if (path==='/api/v3/notes/lookup') data=[];
    else if (path.startsWith('/api/v3/notes/')) {
      const article=path.split('/').at(-1);
      calls.push('detail/'+article);
      if (article===ids[0] && options.detailRetry && calls.filter(x=>x==='detail/'+article).length===1)
        return Response.json({error:'temporary'},{status:503});
      data={key:article,isLiked:true,belonging_magazine_keys:ids.indexOf(article)%2 ? []:[key]};
    } else if (path==='/api/v3/magazines/add_to_magazines') {
      calls.push('picker');
      if (!options.primary) return Response.json({error:'unsupported'},{status:404});
      data={magazines:rows,available_magazine_keys:[key],added_magazine_keys:[]};
    } else if (path==='/api/v1/my/magazines') {
      if (q.has('note_key')) calls.push('scoped/'+q.get('note_key'));
      else {
        calls.push('base');
        base++;
        if (options.baseRetry && base<=2) return Response.json({error:'temporary'},{status:503});
      }
      data={magazines:rows};
    } else throw Error(path);
    return Response.json({data});
  }
  vm.runInNewContext(script+'\nInsightOwnerActions.install("notification");',{
    window,document:new EventTarget(),location:new URL('https://note.com/notifications'),
    InsightOwnerDevice:{install(api){device=api;return {observe:async q=>published.push(q.article)};}},
    URL,URLSearchParams,AbortController,fetch,setTimeout,clearTimeout
  });
  return {
    calls,published,get account(){return account;},
    status:()=>device.act({action:'status',articles:ids},async()=>{},async()=>{throw Error('unexpected write');}),
  };
}

test('a six-article fallback shares only the common catalog and verified row detail within this read',async()=>{
  const h=fixture();
  for (let n=1;n<=2;n++) {
    const {states}=await h.status();
    assert.equal(h.calls.filter(x=>x==='base').length,n);
    assert.equal(h.calls.filter(x=>x==='picker').length,n*6);
    assert.equal(h.account,n*2);
    for (const [index,article] of ids.entries()) {
      assert.equal(h.calls.filter(x=>x==='detail/'+article).length,n);
      assert.equal(h.calls.filter(x=>x==='scoped/'+article).length,n);
      assert.equal(states[index].liked,true);
      assert.equal(states[index].added,index%2===0);
    }
    assert.equal(h.published.length,n*6);
  }
});

test('transient detail and catalog failures allow a new attempt',async()=>{
  const h=fixture({detailRetry:true,baseRetry:true});
  const {states}=await h.status();
  assert.equal(h.calls.filter(x=>x==='detail/'+ids[0]).length,2);
  assert.equal(h.calls.filter(x=>x==='base').length,3);
  assert.equal(states[0].added,true);
  assert.equal(states[0].liked,undefined);
  assert.equal(states[5].added,false);
});

test('a working picker stays authoritative and never asks for the legacy catalog',async()=>{
  const h=fixture({primary:true});
  const {states}=await h.status();
  assert.ok(states.every(row=>row.added===false));
  assert.equal(h.calls.filter(x=>x==='base'||x.startsWith('scoped/')).length,0);
});

test('a note account change prevents all fallback publications',async()=>{
  const h=fixture({switched:true});
  await assert.rejects(h.status(),{code:'NOTE_ACCOUNT_CHANGED'});
  assert.equal(h.published.length,0);
});
