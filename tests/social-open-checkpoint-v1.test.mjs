import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import vm from "node:vm";
const source=readFileSync("src/member-insight-live-v2.tsx","utf8");
const relation=source.slice(source.indexOf("  async function relationSync(force=false){"),source.indexOf("  async function publicSync(force=false){"));
const startup=source.slice(source.indexOf("    // Recheck a saved relationship checkpoint"),source.indexOf("    if(!official)void loadOfficial();"));
const edge=readFileSync("supabase/functions/insight-relations/index.ts","utf8");
const part=edge.slice(edge.indexOf('const RELATION_CHECKPOINT_MS='),edge.indexOf('async function dashboard(req:Request)'));
function fixture({member="member-a",followers=2599,followings=894,age=60,oldFollowers=2599,oldFollowings=894,invalid=false,fail=""}={}){
 const calls=[],context=vm.createContext({Date,Number,String,Promise,auth:async()=>({scope:member,noteId:"fixture"}),latestRun:async(scope,d)=>{
  calls.push(["saved",scope,d]);return{expected_count:d==="followers"?oldFollowers:oldFollowings,received_count:d==="followers"?1000:oldFollowings,complete:d==="followings"&&!invalid,error:d==="followers"&&!invalid?"NOTE_IDENTITY_LIST_CAPPED_AT_1000:2599":"RELATION_COUNT_MISMATCH",created_at:new Date(Date.now()-age*60000).toISOString()};
 },creator:async noteId=>{calls.push(["count",noteId]);return{followers,followings}},
 syncDirection:async(scope,c,d)=>{calls.push(["full",scope,d]);if(d===fail)throw Error("fixture failure");return{complete:d==="followings",error:d==="followers"?"NOTE_IDENTITY_LIST_CAPPED_AT_1000:2599":null}},
 errText:e=>String(e)});
 vm.runInContext(ts.transpileModule(part+"\nthis.check=checkpoint;",{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText,context);
 return{calls,check:()=>context.check({})};
}
test("INSIGHT起動・復帰は画面を問わず差分確認し、ユーザーの手動更新は全方向のまま",()=>{
 assert.match(startup,/void relationSync\(false\)/);assert.match(startup,/if\(!skipSocialBootstrap\.current\)check\(\)/);
 assert.match(startup,/window\.setTimeout\(/);assert.match(startup,/window\.addEventListener\("pageshow",resume\)/);assert.match(startup,/document\.addEventListener\("visibilitychange",resume\)/);
 assert.doesNotMatch(startup,/publicSync\(true\)/);
 assert.match(relation,/post\(RELATIONS,"checkpoint",\{\},120_000\)/);
 assert.match(relation,/post\(RELATIONS,"sync",\{direction:"followers"\}/);
 assert.match(relation,/post\(RELATIONS,"sync",\{direction:"followings"\}/);
 assert.match(relation,/lastRelationAttempt\.current<120_000/);
 assert.match(relation,/navigation\.current\.mode==="social"/);assert.match(relation,/result\.complete===true/);assert.match(relation,/if\(complete\)/);assert.doesNotMatch(relation,/window\.location\.reload|localStorage\.clear\(/);
});
test("30分未満ならnote通信なし、古くても総人数が同じなら全名簿取得なし",async()=>{
 const recent=fixture({age:10});const a=await recent.check();assert.equal(a.updated,false);assert.equal(a.complete,true);assert.equal(recent.calls.length,2);
 const old=fixture();const b=await old.check();assert.equal(b.complete,true);assert.equal(b.updated,false);assert.deepEqual(old.calls.filter(c=>c[0]==="count"),[["count","fixture"]]);assert.equal(old.calls.filter(c=>c[0]==="full").length,0);
});
test("人数が変わった方向だけを全会員同じ処理で取得する",async()=>{
 const changed=fixture({followers:2598});const a=await changed.check();assert.equal(a.updated,true);assert.equal(a.complete,true);assert.deepEqual(changed.calls.filter(c=>c[0]==="full"),[["full","member-a","followers"]]);
 const other=fixture({member:"member-b",followings:900});await other.check();assert.deepEqual(other.calls.filter(c=>c[0]==="full"),[["full","member-b","followings"]]);
});
test("前回の取得不完全や失敗を成功扱いせず、人数が同じだけで不完全な処理を飛ばさない",async()=>{
 const h=fixture({invalid:true,fail:"followers"});const r=await h.check();assert.equal(r.complete,false);assert.equal(r.updated,true);assert.equal(h.calls.filter(c=>c[0]==="full").length,2);
});
