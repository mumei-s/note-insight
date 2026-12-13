import test from "node:test";
import {act} from "react";
import assert from "node:assert/strict";
import {readFileSync} from 'node:fs';
import {sceneFixture} from "./react-scene-fixture.mjs";

test("balanced field rotation and anonymity, same creator and own cards removed",async t=>{
 const h=await sceneFixture(t);
 const {summarizeCards,topicWindow,compareOrder}=h.load("supabase/functions/insight-algorithm-research/panorama.ts");
 const groups={a:["a","b"],b:["c","d"]};
 assert.equal(topicWindow(groups,0).length,2);assert.notEqual(topicWindow(groups,0)[0].keyword,topicWindow(groups,21600000)[0].keyword);
 const cards=[1,2,3,16,17,18].map(rank=>({rank,author:"sample"+rank,key:"note"+rank,age:3,chars:rank,digit:rank%2===0,topic:true}));
 const out=summarizeCards([...cards,{...cards[0],key:"different"},{...cards[1],author:"ss_yr",key:"another"}]);
 assert.equal(out.n,6);assert.equal(out.top.chars,2);assert.equal(out.control.chars,17);assert.doesNotMatch(JSON.stringify(out),/sample|ss_yr|note/);
 assert.equal(summarizeCards(cards.slice(0,2)).top.chars,null);
 const row=(rank,price,likes,days,comments=0)=>({rank,item:{price,likes,comments,published:new Date(Date.UTC(2026,11,13-days)).toISOString()}});
 const r=compareOrder([row(1,0,10,1),row(16,0,11,3),row(17,0,110,21),row(2,null,99,1),row(3,100,78,1),row(18,0,44,2,null)],"2026-12-13T00:00:00Z");
 assert.equal(r.pairs,1);assert.equal(r.likes.wins,0);assert.equal(r.model.wins,1);
});
test("free-text edits are reversible and preserve the paywall, URLs and formulae",async t=>{
 const h=await sceneFixture(t);
 const {proof,configure,defaultBrief,writeDraft}=h.load("src/algorithm-lab-editor.tsx");
 const body="題名\n確認することができます。\nhttps://note.com/x\n$$a=b$$\n【ここから有料】\n購入することができます。";
 const check=proof(body,"確認",{});
 assert.equal(check.edit,body.replace("確認することができます","確認できます"));
 const b={...defaultBrief,reader:"初めての読者",form:"サムネイル",facts:"本人の実測\n背景",takeaway:"結論"};
 const p=configure("調査",b,"new","創作",null);
 assert.match(p,/16:9/);assert.match(p,/初めての読者/);assert.match(p,/本人の実測/);
 const d=writeDraft("創作",b,"",true);assert.match(d,/本人の実測/);assert.match(d,/【ここから有料】/);
});
test("studio and prompt modes retain edited text, save on request, isolate by session",async t=>{
 const h=await sceneFixture(t);
 const {AlgorithmArticleStudio}=h.load("src/algorithm-article-studio.tsx");
 const props={library:{knowledge:[],articles:[],inventory:{at:'2026-12-13'}},initialArticle:'',sessionToken:'mock',prepare:async()=>({prompt:"x",keyword:"読書",related:[],report:null,archive:null,sourceScope:"新規"})};
 h.w.localStorage.setItem("mumei-insight-access-token","mock");
 await h.render(AlgorithmArticleStudio,props);
 const button=value=>[...h.w.document.querySelectorAll("button")].find(x=>x.textContent===value);
 await h.click(button("入力を保存"));await h.click(button("観測して原稿を作る"));
 assert.match(h.w.document.body.textContent,/今回の同テーマ面は未取得/);
 await h.click(button("原稿を保存"));assert.match(h.w.document.body.textContent,/原稿を保存しました/);
 const pad=h.w.document.querySelector('[aria-label="編集用の原稿"]');assert.ok(pad);
 await h.click(button("プロンプトを調整"));await h.click(button("原稿を編集"));
 assert.equal(pad,h.w.document.querySelector('[aria-label="編集用の原稿"]'));
 const {readSavedInsightView}=h.load("src/insight-saved-view.ts");
 assert.equal(readSavedInsightView("owner-draft-pad-v1",{account:"ss_yr",token:"other"}),null);
 const list=readSavedInsightView("owner-draft-pad-v1",{account:"ss_yr",token:"mock"}).value;
 assert.equal(list.length,1);
 const selector=[...h.w.document.querySelectorAll("select")].find(x=>x.parentElement.textContent.includes("保存した原稿を開く"));
 assert.ok(selector);
 await act(async()=>{selector.value="0";selector.dispatchEvent(new h.w.Event("change",{bubbles:true}));});
 assert.equal(h.w.document.querySelector("textarea").value,list[0].text);
 assert.ok(button("観測して添削する"));assert.equal(button("最終プロンプトをコピー"),undefined);
});
test("no research endpoint chooses a person as the comparison target",()=>{
 for(const f of ['research','archive','observe']){
  const text=readFileSync('supabase/functions/insight-algorithm-'+f+'/index.ts','utf8');
  assert.doesNotMatch(text,/comparator_url|\/api\/v2\/creators\/|u===reference\b/);
  assert.match(text,/revoked_at/);assert.match(text,/expires_at/);assert.match(text,/ss_yr/);
 }
});

test("legacy fixed comparisons and article URLs never join a prompt, even on auto-use",async t=>{
 const h=await sceneFixture(t);
 const {AlgorithmArticleStudio}=h.load("src/algorithm-article-studio.tsx");
 const e={id:"old",title:"旧資料",tags:"読書",level:"観測",source:"資料",body:"研究対象Ａの観測",always:true};
 const knowledge=[e,{...e,id:"article",body:"https://note.com/example/n/n0123456789ab"},{...e,id:"all",body:"8分野の集計"}];
 const props={library:{knowledge,articles:[],inventory:{at:'2026-12-13'}},initialArticle:'',sessionToken:'demo',prepare:async()=>({prompt:"依頼",keyword:"読書",related:[],report:null,archive:null,sourceScope:"新規"})};
 h.w.localStorage.setItem("mumei-insight-access-token","demo");
 await h.render(AlgorithmArticleStudio,props);
 await h.click([...h.w.document.querySelectorAll("button")].find(x=>x.textContent==="観測して原稿を作る"));
 const prompt=h.w.document.querySelector('[aria-label="最終プロンプト"]').value;
 assert.doesNotMatch(prompt,/研究対象Ａ|example|旧資料（観測 ／ 資料）\nhttps|article 旧資料/);
 assert.match(prompt,/8分野の集計/);
 assert.equal(knowledge[0].body,"研究対象Ａの観測");
});
