import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {randomUUID} from 'node:crypto';

const source=readFileSync(new URL('../public/insight-own-like-capture-v1.js',import.meta.url),'utf8');
const article='n000000000001', url='https://note.com/api/v3/notes/'+article+'/likes';
const tick=()=>new Promise(resolve=>setImmediate(resolve));

function fixture({method='POST',first='owner',current='owner',redirected=false,fail=false}={}){
  const scope={URL,Date,crypto:{randomUUID}};
  runInNewContext(source,scope);
  const response=new Response('{"success":true}');
  Object.defineProperties(response,{url:{value:url},redirected:{value:redirected}});
  const original=Promise.resolve(response);
  let click,release,reads=0,calls=0,verified=0;
  const saved=[];
  const pair=new Promise(resolve=>{release=resolve});
  const page={
    location:new URL('https://note.com/example/n/'+article),
    document:{addEventListener:(_,fn)=>{click=fn}},
    fetch:()=>{calls++;return original},
  };
  scope.InsightOwnLikeCapture.install(page,{
    tracked:()=>false,
    paired(){if(fail)throw Error('manager unavailable');return reads++===0?pair:current},
    async confirm(meta,reply){verified++;return reply?.success?{at:meta.at,creator:meta.creator}:null},
    async upload(record){saved.push(record)},
  });
  click({isTrusted:true});
  const result=page.fetch(url,{method});
  assert.equal(result,original);
  // The page parses the real response immediately. The manager has not returned
  // the paired owner yet. Delaying clone until after release loses the receipt.
  const consumed=result.then(r=>r.json());
  return {saved,consumed,release:()=>release(first),verified:()=>verified,calls:()=>calls};
}

for(const method of ['POST','DELETE'])test('native '+method+' is observed when the page consumes the body before pairing completes',async()=>{
  const f=fixture({method});
  assert.deepEqual(await f.consumed,{success:true});
  assert.equal(f.verified(),0);
  f.release();
  await tick();
  assert.equal(f.verified(),1);
  assert.equal(f.saved.length,1);
  assert.equal(f.saved[0].article,article);
  assert.equal(f.saved[0].liked,method==='POST');
  assert.equal(f.calls(),1);
});

test('absent or changed owner, manager failure and redirected responses never record a like',async()=>{
  for(const opts of [{first:''},{current:'another'},{fail:true},{redirected:true}]){
    const f=fixture(opts);
    assert.deepEqual(await f.consumed,{success:true});
    f.release();
    await tick();
    assert.equal(f.verified(),0);
    assert.equal(f.saved.length,0);
    assert.equal(f.calls(),1);
  }
});
