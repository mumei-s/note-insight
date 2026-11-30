import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {JSDOM} from 'jsdom';

const code=readFileSync(new URL('../public/note-profile-card-likes300-fix-v220.user.js',import.meta.url),'utf8');
const section=(start,end)=>code.slice(code.indexOf(start),code.indexOf(end,code.indexOf(start)));
const reader=section('function scopeAccount(','function scopeIdentityMismatch(')+section('const AUTUMN_RESULT_KEY=',"const REVIEWED_CONTEST_MAGAZINE=");
const dom=new JSDOM('');
const key=i=>i===126?'neff3fa12095f':i===127?'nebb0aa740328':'n'+i.toString(16).padStart(12,'0');
const rows=Array.from({length:134},(_,i)=>{
 const n=i+1;
 return {contestNumber:n,creator:'作家'+n,urlname:'writer'+n,key:key(n),url:'https://note.com/writer'+n+'/n/'+key(n),thumbUrl:'cover'+n};
});
const html=rows.map(r=>'<h3>No.'+String(r.contestNumber).padStart(2,'0')+'　'+r.creator+'さん</h3>'+
 '<figure data-src="'+r.url+'?share=1" data-identifier="'+r.key+'"></figure>').join('');
const viewFrom=urls=>({state:{doc:{descendants(visitor){urls.forEach(src=>visitor({type:{name:'embed'},attrs:{src}}));}}}});
function setup(body,cache=rows){
 const requests=[];
 const api=runInNewContext(reader+';({readAutumnContestRows})',{
  URL,DOMParser:dom.window.DOMParser,CONTEST_ROWS:cache,
  xhrJSON:async url=>{requests.push(url);if(body instanceof Error)throw body;return {data:{key:'n6b99c0e980a7',body}}},
  mapMagazineReadsInOrder:(entries,fn)=>Promise.all(entries.map(fn)),
  scopeNote:()=>{throw Error('An unchanged work should not require another article request')}
 });
 return {requests,read:api.readAutumnContestRows};
}
test('reads numbered article/card pairs, leaves both pre-existing copies alone and puts the two extras last',async()=>{
 const result=setup('<figure data-src="'+rows[3].url+'"></figure>'+html);
 const cards=[rows[2].url,rows[2].url];
 const res=await result.read(viewFrom(cards));
 assert.equal(result.requests.length,1);
 assert.equal(res.length,134);assert.equal(new Set(res.map(r=>r.key)).size,134);
 assert.deepEqual(Array.from(res.slice(-3),r=>[r.contestNumber,r.index]),[[134,132],[127,133],[126,134]]);
 assert.equal(res[0].creator,'作家1');assert.equal(res[0].thumbUrl,'cover1');assert.equal(res[0].url,rows[0].url);
 assert.deepEqual(cards,[rows[2].url,rows[2].url]);
});
test('reads the complete embedded roster inside the open draft without any network',async()=>{
 const result=setup('');
 const res=await result.read(viewFrom(rows.map((r,i)=>i%2?r.url:'https://note.com/embed/notes/'+r.key).reverse()));
 assert.equal(result.requests.length,0);assert.equal(res[0].key,key(1));assert.equal(res.at(-1).key,key(126));
});
test('rejects missing numbers, mismatching card keys, duplicate works and foreign URLs before paste',async()=>{
 const cases=[
  html.replace('No.01','No.02'),
  html.replace('data-identifier="'+key(1)+'"','data-identifier="'+key(9)+'"'),
  html.replaceAll(key(2),key(1)),
  html.replace('https://note.com/','https://other.invalid/'),
  html.replace(/<figure[^>]+><\/figure>/,'<p>本文</p>')
 ];
 for(const body of cases)await assert.rejects(setup(body).read(viewFrom([])),/結果発表/);
});

test('uses the verified release roster for transient source failures and propagates auth and cancellation',async()=>{
 const result=await setup(new Error('GET 503 source')).read(viewFrom([]));
 assert.equal(result.length,134);assert.equal(result.at(-2).contestNumber,127);
 for(const message of ['GET 403 source','停止しました','JSON解析失敗']){
  await assert.rejects(setup(new Error(message)).read(viewFrom([])),new RegExp(message));
 }
});
