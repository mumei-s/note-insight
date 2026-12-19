import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {JSDOM} from 'jsdom';
import ts from 'typescript';
function load(text,globals={}){
 const exports={};
 vm.runInNewContext(ts.transpileModule(text,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,
 {exports,crypto:webcrypto,TextEncoder,...globals});
 return exports;
}
const transport=readFileSync('src/insight-page-delta.ts','utf8');
const paths=['insight-member-history','insight-member-extras','insight-comment-events','insight-notification-feed-final'];
for(const name of paths) test(name+': unchanged, insert, edit, delete, reorder and old clients',async()=>{
 const server=readFileSync('supabase/functions/'+name+'/index.ts','utf8');
 const edge=load(server.match(/\/\/ Optional, backwards-compatible row delta[\s\S]+?\n\}\n(?=\n|Deno)/)[0].replace('async function insightPageDelta','export async function insightPageDelta'));
 const client=load(transport);
 const saved=[{id:'a',body:'unchanged'},{id:'b',body:'old'},{id:'c',body:'removed'},{id:'d',body:'keep'}];
 const known=await client.knownInsightRows(saved);
 const unchanged=await edge.insightPageDelta({rows:saved,total:4},known);
 assert.equal(unchanged.rowOrder,null);
 assert.equal(unchanged.rows.length,0);
 assert.equal(client.restoreInsightRows(unchanged,saved,known),saved);
 const latest=[{id:'b',body:'new'},saved[3],{id:'z',body:'new row'},saved[0]];
 const delta=await edge.insightPageDelta({rows:latest,total:4},known);
 assert.deepEqual(JSON.parse(JSON.stringify(delta.rows)),[latest[0],latest[2]]);
 assert.deepEqual(JSON.parse(JSON.stringify(client.restoreInsightRows(delta,saved,known))),latest);
 assert.throws(()=>client.restoreInsightRows(delta,undefined,known),/BASE_REQUIRED/);
 assert.equal((await edge.insightPageDelta({rows:latest,total:4},undefined)).rows,latest);
 const empty=await edge.insightPageDelta({rows:[],total:0},known);
 assert.equal(client.restoreInsightRows(empty,saved,known).length,0);
 const bulk=Array.from({length:500},(_,i)=>({id:i,body:'saved'}));
 const big=await edge.insightPageDelta({rows:bulk,total:500},await client.knownInsightRows(bulk));
 assert.equal(big.rows.length,0);
});
test('return event burst produces one check; hidden tab and unmount produce none',async t=>{
 const {window}=new JSDOM('',{pretendToBeVisual:true});
 t.after(()=>window.close());
 const {document}=window;
 const {watchInsightReturn}=load(transport,{window,document});
 let checks=0;
 const stop=watchInsightReturn(()=>checks++);
 window.dispatchEvent(new window.Event('focus'));
 window.dispatchEvent(new window.Event('pageshow'));
 document.dispatchEvent(new window.Event('visibilitychange'));
 await new Promise(r=>setTimeout(r,240));
 assert.equal(checks,1);
 Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true});
 window.dispatchEvent(new window.Event('focus'));
 await new Promise(r=>setTimeout(r,240));
 assert.equal(checks,1);
 stop();
 window.dispatchEvent(new window.Event('online'));
 assert.equal(checks,1);
});
