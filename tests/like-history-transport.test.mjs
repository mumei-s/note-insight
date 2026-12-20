import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {runInNewContext} from 'node:vm';
import {gunzipSync} from 'node:zlib';
const source=readFileSync('supabase/functions/insight-member-history/index.ts','utf8');
const part=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
const client=readFileSync('src/insight-page-delta.ts','utf8').replace(/^export /gm,'');
const create=(text,extras={})=>runInNewContext(stripTypeScriptTypes(text),{crypto,TextEncoder,Blob,CompressionStream,Response,...extras});
const {out,insightPageDelta,knownInsightRows,restoreInsightRows,insightDeltaSavings}=create(
  part('const ORIGIN','async function sha')+part('// Optional, backwards-compatible row delta','Deno.serve(')+client+
  '\n({out,insightPageDelta,knownInsightRows,restoreInsightRows,insightDeltaSavings})');
const req=(encoding)=>new Request('https://example.com',{headers:{'accept-encoding':encoding}});
const rows=Array.from({length:1000},(_,i)=>({id:i,title:'記事の見出し '+i,url:'https://note.com/example/n/'+i,like_count:100}));
test('gzip is optional, never required for old clients or small responses',async()=>{
 const full={ok:true,rows,total:rows.length},json=JSON.stringify(full);
 for(const encoding of ['identity','gzip;q=0, br','br'])assert.equal(await out(req(encoding),full).text(),json);
 assert.equal(await out(req('gzip'),{ok:true}).text(),'{"ok":true}');
 const res=out(req('br, gzip'),full);
 assert.equal(res.headers.get('Content-Encoding'),'gzip');
 const compressed=Buffer.from(await res.arrayBuffer());
 assert.equal(gunzipSync(compressed).toString(),json);
 assert.ok(compressed.length<Buffer.byteLength(json));
 console.log('fixture UTF-8 / compressed bytes',Buffer.byteLength(json),compressed.length);
});
test('a large article list restores every row and includes fingerprint overhead in savings',async()=>{
 assert.equal(await knownInsightRows(rows),undefined);
 const keys=await knownInsightRows(rows,1000);
 const latest=[{...rows[5],title:'変更'},...rows.slice(0,5),...rows.slice(6)];
 const full={ok:true,total:1000,rows:latest};
 const delta=await insightPageDelta(full,keys,1000);
 assert.equal(delta.rows.length,1);
 assert.deepEqual(Array.from(restoreInsightRows(delta,rows,keys,1000)),latest);
 const size=x=>Buffer.byteLength(JSON.stringify(x));
 const expected=size(full)-size(delta)+size({action:'articles'})-size({action:'articles',knownRows:keys});
 assert.equal(insightDeltaSavings(latest,delta.rows,delta.rowOrder,keys,Buffer.byteLength),expected);
 assert.ok(expected>0);
});
test('an explicit undo includes both aliases within the same member and article only',async()=>{
 const pair={numeric_key:'123',hex_key:'a'.repeat(32)};
 for(const id of Object.values(pair)){
  const writes=[],filters=[];
  const db={from(table){const where={};filters.push(where);return {
    select(){return this},eq(k,v){where[k]=v;return this},
    maybeSingle:async()=>({data:table==='insight_public_likes'?{article_key:'n1'}:pair}),
    delete(){assert.equal(table,'insight_manual_completions');return this},match(fields){Object.assign(where,fields);return this},
    in(k,values){writes.push(...values);return {error:null}}
  }}};
  const complete=create(part('async function likeCompletion(','async function likes(')+'\nlikeCompletion',{db,txt:String});
  await complete({scope:'member-a'},{articleKey:'n1',likerKey:id,completed:false});
  assert.deepEqual(writes.sort(),Object.values(pair).map(x=>'n1:'+x).sort());
  assert.ok(filters.every(f=>f.member_id==='member-a'));
  assert.equal(filters[1].article_key,'n1');
  assert.equal(filters[2].item_type,'like');
 }
});
