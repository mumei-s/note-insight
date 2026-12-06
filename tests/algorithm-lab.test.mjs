import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { articleUrl, evidenceUrl, optionalCount, validateObservation, previousObservation, delta, labCsv, feedObservation } from "../src/algorithm-lab-model.ts";
const article="https://note.com/ss_yr/n/n123456789abc",other="https://note.com/hidehito_n/n/n8ef040da2a19";
const row={id:"a",at:"2026-01-01T00:00:00Z",article,keyword:"note初心者",mode:"keyword-popular",status:"found",rank:2,depth:50,likes:0,ratings:null,comments:null,views:null,impressions:null,price:null,tags:"#note初心者",event:"",source:"https://note.com/tag/note初心者"};
test("canonical URL, source validation and unknown are distinct from zero",()=>{
  assert.equal(articleUrl(article+"?utm_source=x"),article);
  assert.throws(()=>articleUrl("https://evil.test/ss_yr/n/n123456789abc"));
  assert.throws(()=>evidenceUrl("https://note.com/preview/a?prev_access_key=x"));
  assert.equal(optionalCount(""),null);assert.equal(optionalCount("0"),0);
  assert.throws(()=>optionalCount("-1"));assert.throws(()=>optionalCount("1e3"));
  assert.equal(validateObservation(row).likes,0);assert.equal(validateObservation(row).ratings,null);
  assert.throws(()=>validateObservation({...row,rank:51}));
  assert.throws(()=>validateObservation({...row,article:other,views:3}));
  assert.throws(()=>validateObservation({...row,status:"unknown"}));
  assert.equal(validateObservation({...row,status:"not-found",rank:null}).depth,50);
});
test("comparison stays within same article, keyword and listing mode",()=>{
  const next={...row,id:"b",at:"2026-01-02T00:00:00Z",rank:1};
  assert.equal(previousObservation([row,{...row,id:"other",mode:"hashtag-popular",at:"2026-01-01T23:00:00Z"}],next).id,"a");
  assert.equal(delta(row.rank,next.rank),1);assert.equal(delta(0,null),null);
});
test("feed records actual depth and distinguishes missing, empty and malformed",()=>{
  const result={ok:true,tag:"note初心者",checkedAt:row.at,rows:[{url:other,key:"n8ef040da2a19"},{url:article,key:"n123456789abc"}]};
  const make=(p)=>feedObservation({article,keyword:row.keyword,result:p,requested:50,id:"feed"});
  assert.equal(make(result).rank,2);assert.equal(make(result).depth,2);assert.equal(make(result).mode,"feed-new");
  assert.equal(make({...result,rows:result.rows.slice(0,1)}).status,"not-found");
  assert.equal(make({...result,rows:[]}).status,"unknown");
  assert.throws(()=>make({...result,rows:[result.rows[0],result.rows[0]]}));
  assert.throws(()=>make({...result,tag:"different"}));
});
test("CSV preserves blanks and guards spreadsheet formulas",()=>{
  const csv=labCsv([{...row,event:"=1+1"}]);assert.ok(csv.includes("'=1+1"));assert.ok(csv.includes(',"0","",""'));
});
test("screen owner gate uses verified session, not fallback creator ID",async()=>{
  const read=p=>readFile(new URL("../src/"+p,import.meta.url),"utf8");
  const live=await read("member-insight-live-v2.tsx"),hub=await read("member-insight-analysis-hub.tsx"),lab=await read("algorithm-lab.tsx");
  assert.ok(live.includes('algorithmToken={official?.member?.noteId==="ss_yr"?official.token:""}'));
  assert.ok(hub.includes('cleanNoteId==="ss_yr" && !!algorithmToken'));
  assert.ok(hub.includes('panel==="algorithm"&&!canLab ? "menu" : panel'));
  assert.ok(lab.includes("verifiedInsightSessionIdentity(await readInsightSession(token))"));
});
