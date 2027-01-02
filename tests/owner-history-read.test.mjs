import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const dir='supabase/functions/insight-owner-history/';
const compile=file=>ts.transpileModule(readFileSync(dir+file+'.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const lib={};vm.runInNewContext(compile('history'),{Error,exports:lib});
function api({note_id="ss_yr",status="active",revoked_at=null,expires_at="2099-12-12",dbError=false,rows=[],byTable={},count=null}={}){
 let handler;const trace=[];
 const db={from(table){
   const result=table==="insight_member_sessions"?{application_id:"a",expires_at,revoked_at}:table==="insight_access_applications"?{id:"a",note_id,status}:byTable[table]||(table==="insight_public_articles"?[]:rows);
   trace.push([table]);
   const chain=new Proxy({}, {get:(_,method)=>method==="then"?(resolve)=>resolve({data:result,error:dbError,count}):(...args)=>{trace.push([method,...args]);return chain;}});
   return chain;
 }};
 vm.runInNewContext(compile('index'),{Error,crypto,TextEncoder,Response,require:x=>x.startsWith('npm:')?{createClient:()=>db}:lib,exports:{},Deno:{env:{get:()=>''},serve:f=>handler=f}});
 const post=(body={},token='mock')=>handler(new Request('https://example.invalid/',{method:'POST',headers:{'x-insight-token':token},body:JSON.stringify(body)}));
 return {trace,post};
}
test('expired, revoked, switched, inactive and absent owner requests cannot read history',async()=>{
 for(const input of [{note_id:'other'},{status:'pending'},{expires_at:'invalid'},{expires_at:'2020-01-01'},{revoked_at:'today'},{}]){
  const {post,trace}=api(input);
  const reply=await post({kind:'dm',member_id:'owner'},Object.keys(input).length?'mock':'');
  assert.equal(reply.status,403);assert.ok(!trace.some(([k])=>k==='insight_dm_messages'));
 }
 assert.equal((await api({dbError:true}).post({kind:'likes'})).status,503);
});
test('owner search applies names, IDs, body and scoped article titles before the page range',async()=>{
 const fields={likes:['actor_name','actor_url','liker_key'],comments:['actor_name','actor_url','body','comment_key'],social:['actor_name','actor_url','person_key'],notifications:['actor_url','raw_text','target_url'],articles:['title','article_key','url'],dm:['sender_url','body'],undated:['sender_url','body']};
 for(const [kind,cols] of Object.entries(fields)){
  const {post,trace}=api({byTable:{insight_public_articles:[{article_key:'n123'}]},count:1});
  const result=await post({kind,query:'名前_1',page:2,member_id:'other'});
  assert.equal(result.status,200);
  const index=trace.findIndex(([method])=>method==='or');
  assert.ok(index>0&&index<trace.findIndex(([method])=>method==='range'));
  for(const field of cols)assert.ok(trace[index][1].includes(field+'.ilike.'));
  assert.doesNotMatch(JSON.stringify(trace),/other/);
  if(kind==='likes'||kind==='comments'){
   assert.ok(trace.some(([op,key,value])=>op==='ilike'&&key==='title'&&value==='%名前\\_1%'));
   assert.ok(trace[index][1].includes('article_key.in.(n123)'));
  }
 }
});
test('bounded owner-only page uses Japan time, quotes text and retains timestamp ties',async()=>{
 const at='2026-10-10T02:01:03.412345+00:00';
 const rows=Array.from({length:41},()=>({captured_at:at,raw_text:"ok",target_url:'javascript:bad',meta:'never return'}));
 const {post,trace}=api({rows});
 const r=await post({kind:'notifications',from:'2026-10-10',to:'2026-10-10',cursor:{at,skip:3},query:'a",status.eq.x',member_id:'other'});
 const b=await r.json();
 assert.equal(b.rows.length,40);assert.deepEqual(b.next,{at,skip:43});assert.equal(b.rows[0].url,'');assert.ok(!JSON.stringify(b).includes('never return'));
 const s=JSON.stringify(trace);assert.match(s,/2026-10-09T15:00:00.000Z/);assert.match(s,/2026-10-10T15:00:00.000Z/);
 assert.match(s,/\["range",3,43\]/);assert.match(s,/\["owner","a"\]/);assert.ok(!s.includes('other'));
 assert.ok(trace.find(t=>t[0]==='or')[1].includes('a\\"'));
});
test('untrusted fields, bad dates, oversized cursors and wildcard scans fail closed',async()=>{
 for(const changes of [{kind:'constructor'},{kind:'__proto__'},{from:'2026-02-30'},{query:'*'},{cursor:{at:'invalid',skip:2}},{kind:'anything'}])
  assert.equal((await api().post({kind:'dm',...changes})).status,400);
 for(const kind of ['likes','comments','dm','undated','social','articles','dashboard']){
  const {post,trace}=api();const r=await post({kind,member_id:'other'});assert.equal(r.status,200);
  assert.ok(trace.some(([k,f,v])=>k==='eq'&&f==='member_id'&&v==='owner'));
  assert.ok(trace.every(([k])=>!['update','insert','upsert','delete'].includes(k)));
 }
});
test('notification group is applied before paging, with an explicit unknown bucket and small image response',async()=>{
 const row={captured_at:"2026-11-05T00:00:11Z",actor_image_url:"https://assets.st-note.com/a.png",target_url:"https://note.com/demo/n/n000000000001",notification_type:"purchase",raw_text:"article",meta:{private:true}};
 for(const filter of [{group:"money"},{group:"money",subtype:"purchase"},{group:"other"}]){
  const {post,trace}=api({rows:[row,{...row,actor_image_url:'https://outside.example/track'}]});
  const b=await (await post({kind:"notifications",...filter})).json();
  assert.equal(b.rows[0].icon,row.actor_image_url);assert.equal(b.rows[1].icon,"");assert.equal(b.rows[0].code,"purchase");
  assert.equal(b.rows[0].meta,undefined);
  const pos=trace.findIndex(([op,k])=>(op==="or"&&k.includes("not.in"))||k==="notification_type");
  assert.ok(pos>0&&pos<trace.findIndex(([op])=>op==="range"));
  if(filter.group==="money")assert.ok(JSON.stringify(trace[pos]).includes("purchase"));
  assert.equal(trace.filter(([k])=>k==="insight_notifications").length,1);
 }
 for(const f of [{kind:"dm",group:"money"},{kind:"notifications",group:"money",subtype:"like"},{kind:"notifications",group:"__proto__"},{kind:"notifications",subtype:"tip"}])
  assert.equal((await api().post(f)).status,400);
});
test("action target comes from the saved profile, never from names or article links",async()=>{
 const rows=["https://note.com/reader_7?from=history","https://note.com/x/n/n0123456789ab","https://note.com/ss_yr","https://note.com.example.invalid/x"].map(actor_url=>({actor_url,actor_name:"untrusted",target_url:"https://note.com/ss_yr/n/nabcdefabcdef",captured_at:"2026-12-01"}));
 const b=await (await api({rows}).post({kind:"notifications"})).json();
 assert.deepEqual(b.rows.map(r=>r.actor),["reader_7",undefined,undefined,undefined]);
 assert.equal(b.rows[0].url,rows[0].target_url);
});

test('newest owner likes keep bell evidence separate, bounded, and deduplicated',async()=>{
 const article='nabcdefabcdef',old='2026-12-17T10:42:56Z',fresh='2026-12-17T10:47:45Z';
 const row={actor_url:'https://note.com/reader',actor_name:'reader',target_url:'https://note.com/ss_yr/n/'+article+'?from=notice',target_title:'article',occurred_at:fresh};
 const byTable={insight_public_likes:[{article_key:article,liked_at:old,actor_url:'https://note.com/already'}],insight_notifications:[row,row,{...row,actor_url:'https://note.com/already'},{...row,actor_url:''},{...row,target_url:'https://note.com/other/n/'+article}]};
 const {post,trace}=api({byTable});
 const result=await (await post({kind:'likes',from:'2026-12-17',to:'2026-12-17',query:'reader'})).json();
 assert.equal(result.rows.length,1);
 assert.deepEqual(result.bellLikes.map(x=>[x.at,x.actor,x.url]),[[fresh,'reader','https://note.com/ss_yr/n/'+article]]);
 assert.ok(trace.some(x=>x[0]==='gt'&&x[1]==='occurred_at'&&x[2]===old));
 assert.ok(trace.some(x=>x[0]==='not'&&x[1]==='fingerprint'));
 const before=trace.length;
 const previous=await (await post({kind:'likes',cursor:{at:old,skip:1}})).json();
 assert.equal(previous.bellLikes,undefined);
 assert.ok(!trace.slice(before).some(x=>x[0]==='insight_notifications'));
});


test("numbered owner history scopes the count and jumps to the requested range in one read",async()=>{
 const anchor="2026-12-28T09:34:30.010212Z";
 const {post,trace}=api({rows:[{captured_at:anchor,raw_text:"test"}],count:4001});
 const reply=await post({kind:"notifications",group:"money",subtype:"tip",page:101,anchor,cursor:null,member_id:"injected"});
 assert.equal(reply.status,200);
 const value=await reply.json();
 assert.deepEqual([value.page,value.pageSize,value.total,value.anchor,value.rows.length],[101,40,4001,anchor,1]);
 assert.equal(trace.filter(([key])=>key==="insight_notifications").length,1);
 assert.ok(trace.some(([op,field,opts])=>op==="select"&&field.includes("captured_at")&&opts?.count==="exact"));
 assert.ok(trace.some(([op,field,at])=>op==="lte"&&field==="captured_at"&&at===anchor));
 assert.ok(trace.some(([op,f,v])=>op==="eq"&&f==="notification_type"&&v==="tip"));
 assert.ok(trace.some(([op,offset,last])=>op==="range"&&offset===4000&&last===4039));
 assert.doesNotMatch(JSON.stringify(trace),/injected/);
 for(const params of [{page:0},{page:1.5},{page:"1"},{page:1,anchor},{page:2,anchor:"bad"},{page:2,cursor:{at:anchor,skip:1}}]){
  assert.equal((await api().post({kind:"dm",...params})).status,400);
 }
});
