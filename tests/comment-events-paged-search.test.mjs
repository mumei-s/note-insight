import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import {webcrypto} from "node:crypto";

const compiled=ts.transpileModule(readFileSync("supabase/functions/insight-comment-events/index.ts","utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function fixture({account="ss_yr",titleCount=1}={}){
 let handler;
 const trace=[];
 const db={from(table){
  const calls=[];trace.push({table,calls});
  const chain=new Proxy({}, {get:(_,method)=>method==="then"?(resolve)=>{
   const value=table==="insight_member_sessions"?{application_id:"a",expires_at:"2099-01-01"}:
     table==="insight_access_applications"?{id:"a",note_id:account,status:"active"}:
     table==="insight_public_articles"?[{article_key:"n123",title:"タイトル"}]:[{article_key:"n123",comment_key:"nc456",body:"text"}];
   resolve({data:value,count:table==="insight_public_comments"?1201:titleCount,error:null});
  }:(...args)=>{calls.push([method,...args]);return chain;}});
  return chain;
 }};
 vm.runInNewContext(compiled,{crypto:webcrypto,TextEncoder,Response,exports:{},require:()=>({createClient:()=>db}),Deno:{env:{get:()=>""},serve:f=>handler=f}});
 const post=(body,token="mock")=>handler(new Request("https://example.invalid/",{method:"POST",headers:{"x-insight-token":token},body:JSON.stringify(body)}));
 return {trace,post};
}
for(const account of ["ss_yr","general"])test("comment matching scopes text, title and dates before page selection: "+account,async()=>{
 const {post,trace}=fixture({account}),term='a",member_id.eq.other%_';
 const r=await post({query:"  "+term+"  ",page:13,pageSize:100,articleKey:"n123",dateFrom:"2026-11-01",dateTo:"2026-12-01",member_id:"forged"});
 const b=await r.json();assert.equal(r.status,200);assert.equal(b.appliedQuery,term);assert.equal(b.total,1201);assert.equal(b.page,13);
 assert.equal(b.rows[0].article_title,"タイトル");assert.equal(trace.length,5);
 for(const {calls} of trace.slice(2))assert.ok(calls.some(([op,f,v])=>op==="eq"&&f==="member_id"&&v===(account==="ss_yr"?"owner":"a")));
 const calls=trace.find(x=>x.table==="insight_public_comments").calls;
 const filter=calls.find(x=>x[0]==="or")[1];
 assert.ok(filter.includes('a\\"'));assert.match(filter,/actor_name\.ilike.*actor_url\.ilike.*body\.ilike.*article_key\.in\.\(n123\)/);
 assert.ok(calls.some(([op,k,v])=>op==="gte"&&k==="occurred_at"&&v==="2026-11-01"));
 assert.ok(calls.some(([op,k,v])=>op==="lt"&&k==="occurred_at"&&v==="2026-12-01"));
 assert.ok(calls.some(([op,k,v])=>op==="range"&&k===1200&&v===1299));
 assert.ok(!JSON.stringify(trace).includes("forged"));
});
test("empty searches skip title matching and invalid or incomplete searches never return a partial match set",async()=>{
 const f=fixture();
 assert.equal((await f.post({query:""},'')).status,401);assert.equal(f.trace.length,0);
 assert.equal((await f.post({query:""})).status,200);
 assert.ok(!f.trace.flatMap(t=>t.calls).some(([op])=>op==="or"||op==="ilike"));
 assert.equal((await f.post({query:"*"})).status,400);
 const broad=fixture({titleCount:501});
 assert.equal((await broad.post({query:"word"})).status,400);
 assert.ok(!broad.trace.some(t=>t.table==="insight_public_comments"));
});
