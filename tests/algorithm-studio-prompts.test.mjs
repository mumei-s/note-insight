import test from "node:test";
import assert from "node:assert/strict";
import {sceneFixture} from "./react-scene-fixture.mjs";
import {studioPrompt,inferGenre} from "../src/algorithm-lab-studio.ts";
import {attachKnowledge,METHOD_ID} from "../src/algorithm-knowledge-model.ts";

const options={peerFirst:true,tagLimit:7};
const model={id:METHOD_ID,title:"過去の式",tags:"検証",source:"保存資料",level:"観測",body:"OLD_MODEL_INSTRUCTIONS",weights:{rating:0.15,offset:1,grace:7,halfLife:15}};
const sample={topic:"読書",rank:1,price:100,age:1,likes:10,ratings:1,calculation:{score:24}};
test("owner prompts use saved evidence without extrapolating the logged-out model or changing the manuscript",()=>{
 for(const mode of ["new","draft","published"]){
  const original="無名Sの自然な口調・ss_yr・そのまま維持\n【ここから有料】\n変更しない本文。";
  const draft=mode==="draft"?original:"";
  const prompt=studioPrompt(mode,"読書",null,draft,null,[],"本人メモの無名S note",options);
  const out=attachKnowledge(prompt,[model],{...options,mode,intent:"paid",topic:"読書",rankEvidence:{selected:sample}});
  assert.equal(out.used.length,0);
  assert.match(out.text,/ログアウト時に掲載済みの隣接記事/);
  assert.match(out.text,/本人ホームでの表示を他の読者への露出に換算しない/);
  assert.match(out.text,/有料部分・公開範囲が不明な本文・本人メモだけにある情報をタグにしない/);
  assert.match(out.text,/最大7個/);
  assert.match(out.text,/3〜5個/);
  assert.match(out.text,/1行1タグ/);
  assert.match(out.text,/追加の観測や外部検索を行わない/);
  assert.doesNotMatch(out.text,/OLD_MODEL_INSTRUCTIONS|本人記事の試算|旧式の暫定点|原則28個|最大30個|最新の公式急上昇|Web検索で再確認/);
  assert.ok(out.text.includes("本人メモの無名S note"));
  if(draft)assert.ok(out.text.includes(original));
 }
});

test("small owner caps override the usual range and tag-only prompts keep one hashtag per line",async t=>{
 const h=await sceneFixture(t);
 const {configure,defaultBrief}=h.load("src/algorithm-lab-editor.tsx");
 const prompt=studioPrompt("draft","読書",null,"公開できる内容",null,[],"",{...options,tagLimit:2});
 const text=configure(prompt,{...defaultBrief,form:"タグ・掲載先"},"draft","読書",null,options);
 assert.match(text,/最大2個/);
 assert.match(text,/【最優先の出力形式】記事本文は出力しない。.*1行1タグ/);
 assert.doesNotMatch(text,/3〜5個|タグを1行にまとめる/);
 assert.match(studioPrompt("new","読書",null,"",null,[],"",{...options,tagLimit:80}),/最大30個/);
});

test("the saved maker uses the dedicated tag controls and the standalone draft pad retains its own",async t=>{
 const h=await sceneFixture(t);
 const {DraftPad}=h.load("src/algorithm-lab-editor.tsx");
 const {planFor}=h.load("src/algorithm-lab-impact.tsx");
 const {defaultBrief}=h.load("src/algorithm-lab-editor.tsx");
 const original="読書を楽しむ。";
 for(const peerFirst of [true,false]){
  const result={keyword:"読書",peerFirst};
  const plan=planFor(result,defaultBrief,"draft",original);
  await h.render(DraftPad,{result,plan,original,access:"free"});
  assert.equal(h.w.document.body.textContent.includes("タグをまとめてコピー"),!peerFirst);
  assert.equal(h.w.document.querySelector('[aria-label="編集用の原稿"]').value,original);
 }
});

test("general topics can be inferred without owner history and paid-only terms stay private",()=>{
 for(const topic of ["個人賞","受賞発表","審査員","表彰","会話が苦手","人付き合いが苦手","コミュ障","投稿記録","スキの記録","年間振り返り","AI動画生成","長期入院","入院日記","闘病生活","povo"]){
  assert.equal(inferGenre(topic+"についての話")?.sub,topic);
 }
 assert.equal(inferGenre("未公開のお話。\n【ここから有料】\n審査員と受賞作品"),null);
});
