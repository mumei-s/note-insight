import test from "node:test";
import assert from "node:assert/strict";
import {gzipSync} from "node:zlib";
import {compactArchive,DATA_KEY,readLocalRankEvidence} from "../public/algorithm-research-local.mjs";

const topic="読書",at="2024-03-02T10:00:00Z",previous="2024-03-01T10:00:00Z";
const selected="nabcdef000001",other="nabcdef000002";
const first="https://note.com/ss_yr/n/"+selected,second="https://note.com/ss_yr/n/"+other;
const peer="https://note.com/other/n/nabcdef000003";
const batch=(urls,time=at,term=topic)=>compactArchive({
 kind:"topic",topic:term,at:time,surfaces:[{kind:"keyword",status:"ok",urls}],
 articles:urls.slice().reverse().map(url=>({url,status:"ok",group:"peer",observedAt:time,metrics:{price:0,likes:8}}))
});

// Execute the actual worker handler in-process and exercise the same read API
// used by the studio. The storage mock has no write or network methods.
test("owner listing diagnostics use only the requested topic's latest local list and return no identifiers",async t=>{
 const keys=["WorkerGlobalScope","self","Worker","localStorage"];
 const saved=keys.map(k=>Object.getOwnPropertyDescriptor(globalThis,k));
 t.after(()=>keys.forEach((k,i)=>saved[i]?Object.defineProperty(globalThis,k,saved[i]):delete globalThis[k]));
 let raw;
 class Scope{}
 const scope=new Scope();
 class WorkerMock{
  postMessage(data){
   scope.postMessage=result=>this.onmessage({data:result});
   void scope.onmessage({data});
  }
  terminate(){}
 }
 const storage={getItem(key){assert.equal(key,DATA_KEY);return raw;}};
 [Scope,scope,WorkerMock,storage].forEach((value,i)=>Object.defineProperty(globalThis,keys[i],{value,configurable:true}));
 await import("../public/algorithm-research-local.mjs?test-owner-list");
 async function read(batches,article=null,compressed=false){
  const json=JSON.stringify({batches});
  raw=compressed?"gz:"+gzipSync(json).toString("base64"):json;
  const result=await readLocalRankEvidence(topic,article);
  assert.ok(result,"the remainder of the saved research should still be available");
  return result.ownAlternative;
 }
 const sample=await batch([first,peer,second]);
 assert.deepEqual(await read([sample]),{term:topic,at,position:1,depth:3});
 assert.deepEqual(await read([sample],selected,true),{term:topic,at,position:3,depth:3});
 assert.deepEqual(await read([sample],first+"?from=notice"),{term:topic,at,position:3,depth:3});
 assert.equal(await read([sample],"malformed"),null);
 assert.equal(await read([await batch([peer,first])],selected),null);
 const old=await batch([second],previous);
 const latest=await batch([peer]);
 assert.equal(await read([latest,old]),null);
 assert.equal(await read([old,{...latest,sampling:"free-focused"}]),null);
 assert.equal(await read([old,await batch([first])],selected),null);
 assert.equal(await read([old,{...sample,httpFreshness:"stale"}]),null);
 assert.equal(await read([await batch([second],at,"読書記録"),{...sample,kind:"reference"}]),null);
 const lone=await batch([second]);
 assert.equal(await read([{...lone,listingIds:[sample.listingIds[1]]}]),null);
 for(const invalid of [{rank:0},{rank:2},{rank:0.5},{group:"peer"},{author:latest.rows[0].author}]){
  assert.equal(await read([{...lone,rows:[{...lone.rows[0],...invalid}]}]),null);
 }
});
