import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const source=readFileSync('public/note-insight-dm-reader-v1.js','utf8');
const room='11111111-1111-4111-8111-111111111111', other='22222222-2222-4222-8222-222222222222';
const url='https://note.com/messages/rooms/'+room;
const row=id=>({thread_key:id,message_key:'api:'+id+':42',body:'example'});
async function run(t,mode){
 const outer=new JSDOM('<main></main>',{url:'https://note.com/messages/rooms',runScripts:'outside-only',pretendToBeVisual:true});
 const child=new JSDOM('<main></main>',{url:mode==='redirect'?url.replace(room,other):url+'?mumei_dm_parent=1'});
 const w=outer.window,doc=w.document,store=new Map([['mumei_insight_dm_sync_token_v1:tester','fixture']]);
 t.after(()=>{child.window.close();w.close()});
 w.MutationObserver=class{observe(){}};
 w.setTimeout=w.setInterval=()=>0;
 const posted=[],requests=[],snapshot=[];
 w.fetch=async()=>Response.json({data:{urlname:'tester'}});
 w.GM={getValue:async(k,d)=>store.get(k)??d,setValue:async(k,v)=>store.set(k,v),xmlHttpRequest(options){
   const messages=JSON.parse(options.data).messages||[];
   posted.push(...messages);
   options.onload({status:200,responseText:JSON.stringify({ok:true,confirmedMessageKeys:messages.map(r=>r.message_key)})});
 }};
 let calls=0;
 w.__mumeiDmNetworkV2={
  readHistory:async()=>mode==='api'&&++calls===2?{read:1,saved:0,stored:1,complete:true}:null,
  fromDocument:()=>{if(mode==='stop')w.__mumeiInsightDmReaderV1Api.stop();return mode==='structured'?[row(room)]:[row(other)]},
  readRoom:async()=>{requests.push('html');snapshot.push(row(room));return snapshot},
  snapshot:()=>snapshot,
 };
 const append=doc.body.appendChild.bind(doc.body);
 doc.body.appendChild=el=>{
  if(el.tagName!=='IFRAME')return append(el);
  requests.push('frame');
  Object.defineProperty(el,'contentDocument',{value:mode==='missing'?null:child.window.document});
  el.dispatchEvent(new w.Event('load'));return el;
 };
 w.eval(source);
 await w.__mumeiInsightDmReaderV1Api.syncRoomsInBackground({id:'tester'},[{key:room,url}]);
 return {posted,requests,state:store.get('mumei_insight_dm_checkpoint_v1:tester')};
}

test('fresh exact room data in the frame avoids a second HTML download, without claiming pagination is complete',async t=>{
 const h=await run(t,'structured');
 assert.deepEqual(h.requests,['frame']);
 assert.deepEqual(h.posted,[row(room)]);
 assert.equal(h.state.lastRunComplete,false);
});
test('a direct history route learned at frame startup avoids redundant HTML',async t=>{
 const h=await run(t,'api');
 assert.deepEqual(h.requests,['frame']);assert.equal(h.state.lastRunComplete,true);
});
test('a document with only other-room data uses the original HTML fallback once',async t=>{
 const h=await run(t,'other');
 assert.deepEqual(h.requests,['frame','html']);assert.deepEqual(h.posted,[row(room)]);
 assert.equal(h.state.lastRunComplete,false);
});
test('a missing frame keeps the fallback and stays retryable',async t=>{
 const h=await run(t,'missing');
 assert.deepEqual(h.requests,['frame','html']);assert.equal(h.state.lastRunComplete,false);
});
for(const mode of ['redirect','stop'])test(mode+' never sends another request or persists unrelated messages',async t=>{
 const h=await run(t,mode);
 assert.deepEqual(h.requests,['frame']);assert.deepEqual(h.posted,[]);
});
