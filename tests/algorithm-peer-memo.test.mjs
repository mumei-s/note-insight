import test from "node:test";
import assert from "node:assert/strict";
import {act} from "react";
import {sceneFixture,pause} from "./react-scene-fixture.mjs";
import {parsePeerPlacements} from "../src/algorithm-lab-growth.ts";

const day="2025-01-10",home=day+" ホーム 読書 A",cat=day+" カテゴリ 読書 A 文芸";
test("peer placements preserve article codes across surfaces and deduplicate rows",()=>{
 const m=parsePeerPlacements([home,home,cat,day+" カテゴリ 読書 A 暮らし",day+" ホーム ＡＩイラスト B123",day+" ホーム aiイラスト B123",""].join("\r\n"));
 assert.equal(m.ignored,2);
 assert.deepEqual(m.rows,[
  {day,kind:"home",term:"読書",code:"A",category:""},
  {day,kind:"category",term:"読書",code:"A",category:"文芸"},
  {day,kind:"category",term:"読書",code:"A",category:"暮らし"},
  {day,kind:"home",term:"AIイラスト",code:"B123",category:""}
 ]);
});
test("rejects invalid source, calendar, article code, identifying fields and appended text",()=>{
 const lines=["2025-02-29 ホーム 読書 A","2099-01-01 ホーム 読書 A","2025-1-1 ホーム 読書 A",
  day+" 人気 読書 A",day+" カテゴリ 読書 A",home+" 文芸",home+" https://note.com/",
  day+" ホーム @secret A",day+" ホーム n123456789abc A",day+" ホーム https://note.com/test A",
  day+" カテゴリ 読書 A ss_yr",day+" ホーム 読書 Z1023",day+" ホーム 読書 a",day+" ホーム 読書 AB"];
 assert.deepEqual(parsePeerPlacements(lines.join("\n")),{rows:[],ignored:lines.length});
});
test("owner saves only on click, ignores invalid rows, and restores only for the same signed-in token",async t=>{
 let requests=0;
 const h=await sceneFixture(t,{fetch:()=>{requests++;throw Error("unexpected network");}});
 const {PeerPlacementInput:C}=h.load("src/algorithm-lab-knowledge.tsx");
 const {readSavedInsightView,writeSavedInsightView}=h.load("src/insight-saved-view.ts");
 const doc=h.w.document,stored="owner-article-peer-placements-v1",tokenKey="mumei-insight-access-token";
 let current;
 const props={account:"ss_yr",token:"owner-1",onChange:r=>{current=r;}};
 const open=async()=>{await h.click(doc.querySelector("summary"));await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));await pause();});};
 const submit=async value=>{doc.querySelector("textarea").value=value;await h.click(doc.querySelector("button"));};
 h.w.localStorage.setItem(tokenKey,props.token);
 await h.render(C,props);assert.equal(doc.querySelector("textarea"),null);assert.equal(current.length,0);
 await open();await submit(home+"\n"+home+"\n@secret");
 assert.equal(current.length,1);assert.equal(current[0].term,"読書");
 assert.match(doc.querySelector('[role="status"]').textContent,/2行/);
 assert.equal(doc.querySelector("textarea").value,home);
 const row=readSavedInsightView(stored,props);
 assert.deepEqual(row.value.map(x=>x.term).join(","),"読書");
 assert.doesNotMatch(JSON.stringify(h.w.localStorage),/secret/);
 await submit("https://note.com/secret");assert.equal(current.length,1);
 await submit(home);assert.match(doc.body.textContent,/変更はありません/);
 assert.equal(readSavedInsightView(stored,props).savedAt,row.savedAt);
 h.w.localStorage.setItem(tokenKey,"owner-2");await submit(cat);assert.equal(readSavedInsightView(stored,props).value[0].kind,"home");
 await h.render(C,{...props,token:"owner-2"});assert.equal(current.length,0);assert.equal(doc.querySelector("textarea"),null);
 await h.render(C,{...props,account:"alice",token:"owner-2"});assert.equal(doc.querySelector("summary"),null);
 writeSavedInsightView(stored,props,[...row.value,{...row.value[0],term:"@private"}]);
 h.w.localStorage.setItem(tokenKey,props.token);await h.render(C,props);assert.equal(current.length,1);
 await open();assert.equal(doc.querySelector("textarea").value,home);
 await submit("");assert.equal(current.length,0);assert.equal(readSavedInsightView(stored,props).value.length,0);
 assert.equal(requests,0);
});
