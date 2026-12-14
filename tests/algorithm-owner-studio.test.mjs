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

test("only distinct creators actually ahead of the selected post qualify",async t=>{
 const h=await sceneFixture(t);
 const {higherOnPage,titleShape}=h.load("supabase/functions/insight-algorithm-research/papers.ts");
 const urls=["aa","aa","bb","ss_yr","cc","ss_yr","dd"].map((a,i)=>"https://note.com/"+a+"/n/n00000000000"+i);
 const page={surface:{ok:true,keyword:"読書",depth:7,at:"2026-12-14"},urls,shapes:urls.map(()=>titleShape("読書を続けた３日間","読書"))};
 assert.deepEqual([...higherOnPage(page,"").summary.positions],[1,3]);
 const match=higherOnPage(page,urls[5]).summary;
 assert.deepEqual([...match.positions],[1,3,5]);assert.equal(match.position,6);assert.equal(match.traits.digit,3);
 assert.doesNotMatch(JSON.stringify(match),/note\.com|ss_yr|\/n\/|aa|続けた/);
 const missing=higherOnPage(page,"https://note.com/ss_yr/n/n111111111111").summary;
 assert.equal(missing.position,null);assert.equal(missing.traits.n,0);
});
test("dashboard comparison uses independent denominators, deduplication and no imputation",async t=>{
 const h=await sceneFixture(t),{compareImpact,summarizePapers}=h.load("supabase/functions/insight-algorithm-research/papers.ts");
 const rows=[100,200,300,400,500,0].map((impressions,id)=>({id:String(id),title:"AI活用",impressions,views:id===2?null:id===3?0:20}));
 const d=compareImpact({rows:[...rows,rows[3]],articleCount:7},"ＡＩ","1");
 assert.equal(d.identified,6);assert.equal(d.imp.n,5);assert.equal(d.imp.value,300);assert.equal(d.rate.n,3);assert.equal(d.rate.value,4);assert.equal(d.selected.rate,10);
 assert.equal(compareImpact({rows},"旅行","5").selected.rate,null);
 const p=summarizePapers(["見出しの検証　3日間 インプレッション 1,123回 PV 25回","タグに関する個人名 https://note.com/id/n/n000000000000"]);
 assert.equal(p.numeric,1);assert.equal(p.period,1);assert.equal(p.paired,1);assert.equal(p.titles,1);assert.equal(p.tags,0);
 assert.doesNotMatch(JSON.stringify(p),/note|個人名|見出し/);
});
test("higher creators guide the working title, tags and proof, keeping private material out",async t=>{
 const h=await sceneFixture(t);
 const {planFor,editTitle,moveLead,editBrief}=h.load("src/algorithm-lab-impact.tsx");
 const {defaultBrief}=h.load("src/algorithm-lab-editor.tsx");
 const r={keyword:"読書",report:null,above:{keyword:"読書",position:5,at:"2026-12-14",depth:12,positions:[1,2,3],traits:{n:3,front:3,digit:3,question:0,chars:14},tagSample:3,commonTags:[{tag:"読書",n:3},{tag:"仕事",n:3},{tag:"医療",n:3}]},exposure:{official:{status:"observed",terms:["仕事","読書","医療"]},candidates:[]}};
 const text="朝の習慣\n\n少しずつ読書を始めた。\n\n読書の時間を毎朝10分作った。\n\n#仕事\n【ここから有料】\n医療の話。";
 const plan=planFor(r,defaultBrief,"published",text);
 assert.equal(plan.tagLine,"#読書");assert.match(plan.topics[0].reason,/本人より前/);
 assert.match(plan.titles[0],/10分/);
 assert.doesNotMatch(editBrief(r,plan),/医療|#仕事/);
 assert.ok(moveLead(text,plan).indexOf("10分")<moveLead(text,plan).indexOf("少しずつ"));
 assert.ok(editTitle(text,plan.titles[0],plan).endsWith("【ここから有料】\n医療の話。"));
 const locked=planFor(r,defaultBrief,"draft",text,"固定タイトル");
 assert.equal(locked.titles.length,0);assert.equal(editTitle(text,"別の題",locked),text);
 assert.equal(planFor(r,defaultBrief,"draft","読書の原稿","","unknown").tagLine,"");
});

test("new drafts open with a different supplied fact and retain the original material",async t=>{
 const h=await sceneFixture(t);
 const {planFor}=h.load("src/algorithm-lab-impact.tsx");
 const {defaultBrief,writeDraft}=h.load("src/algorithm-lab-editor.tsx");
 const r={keyword:"読書",report:null};
 for(const facts of ["読書を毎日10分続けた。","読書を毎日10分続けた。\n朝のコーヒーを淹れる前に本を開いた。"]){
  const b={...defaultBrief,facts};
  const plan=planFor(r,b,"new","");
  const draft=writeDraft("読書",b,"個人メモ",false,plan),[title,lead]=draft.split("\n\n");
  assert.notEqual(title.replace(/。$/,""),lead.replace(/。$/,""));
  for(const line of facts.split("\n"))assert.ok(draft.includes(line));
  assert.doesNotMatch(draft,/個人メモ/);
 }
});
