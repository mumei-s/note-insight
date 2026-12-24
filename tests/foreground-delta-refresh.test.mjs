import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import vm from 'node:vm';
const source=(path)=>readFileSync(path,'utf8');
function load(path,globals={}){
 const exports={};vm.runInNewContext(ts.transpileModule(source(path),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,Date,AbortController,setTimeout,clearTimeout,...globals});return exports;
}
const fakeLike=(id,created_at)=>({user:{id,urlname:"person"+id,nickname:"fixture"+id},created_at});
test('newest-first delta stops at known frontier; never scans older pages',async()=>{
 const calls=[];
 const note=load("supabase/functions/insight-member-api/note.ts",{fetch:async url=>{calls.push(url);return Response.json({data:{likes:[fakeLike(1,"2026-12-24T10:00:00Z"),fakeLike(2,"2026-12-24T09:00:00Z"),fakeLike(3,"2026-12-24T08:00:00Z")],isLastPage:false}})}});
 const result=await note.recentLikes("n1","2026-12-24T09:30:00Z");
 assert.equal(result.complete,true);assert.equal(calls.length,1);assert.equal(result.rows.length,3);
});
test('unfinished pages do not pretend to be complete; cursor is retained',async()=>{
 let page=0;
 const note=load("supabase/functions/insight-member-api/note.ts",{fetch:async()=>Response.json({data:{likes:[fakeLike(++page,"2026-12-24T10:00:00Z")],isLastPage:false}})});
 const result=await note.recentLikes("n1",null);
 assert.equal(page,3);assert.equal(result.complete,false);assert.equal(result.nextPage,4);
});
test('malformed note payload cannot record a successful empty diff',async()=>{
 const note=load("supabase/functions/insight-member-api/note.ts",{fetch:async()=>Response.json({data:{unexpected:[]}})});
 await assert.rejects(note.recentLikes("n1",null),/NOTE_LIKE_RESPONSE_INVALID/);
});
test('member startup collection is single-flight per token and manual refresh always checks again',async()=>{
 let token="a",calls=[];let release;
 const helper=load("src/insight-foreground-delta.ts",{localStorage:{getItem:()=>token},require:name=>name.includes("account-store")?{INSIGHT_TOKEN_KEY:"fixture"}:{fetchInsightResource:async(_url,init)=>{calls.push(JSON.parse(init.body));if(calls.length===1)return new Promise(r=>release=()=>r(Response.json({ok:true,complete:true,newLikes:2})));return Response.json({ok:true,complete:true,newLikes:0})}}});
 const first=helper.foregroundDelta("likes"),other=helper.foregroundDelta("likes");
 assert.equal(first,other);release();assert.equal((await first).newLikes,2);await helper.foregroundDelta("likes");assert.equal(calls.length,1);
 await helper.foregroundDelta("likes",true);assert.equal(calls.length,2);
 token="b";await helper.foregroundDelta("likes");assert.equal(calls.length,3);
 await helper.foregroundDelta("comments");assert.equal(calls[3].delta,true);
});
test('partial and paused data are visibly not a successful latest check',()=>{
 const helper=load("src/insight-foreground-delta.ts",{require:()=>({})});
 assert.match(helper.deltaResultMessage({ok:true,complete:false,pendingArticles:3}),/残り3記事/);
 assert.match(helper.deltaResultMessage({ok:true,paused:true}),/メンテナンス/);
 assert.equal(helper.deltaResultMessage({ok:true,complete:true}),"");
});
test('old periodic sources are replaced by explicit startup/refresh triggers',()=>{
 const likes=source("src/member-insight-unified-v4.tsx"),comments=source("src/member-insight-comments-final.tsx"),shell=source("src/member-insight-live-v2.tsx");
 assert.doesNotMatch(likes,/watchInsightReturn|action:"sync"/);
 assert.doesNotMatch(comments,/watchInsightReturn/);
 assert.match(comments,/delta:true/);
 assert.doesNotMatch(shell,/post\(MEMBER,"sync"/);
 assert.match(likes,/foregroundDelta\("likes",manual\)/);
 assert.match(likes,/setDeltaDirty\(true\)/);
});
