import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { sceneFixture,pause } from "./react-scene-fixture.mjs";

const entry={id:"guide",title:"出典付き資料",tags:"福祉",source:"テスト",level:"観測",body:"独自の研究本文",always:true};
const library={knowledge:[entry],articles:[{id:"n000000000002",title:"福祉の相談"}],inventory:{at:"2026-12-01T00:00:00Z",own:9,others:8,surfaces:7,listings:1,observations:3,runs:1}};
test("新規・改稿・下書きの各入口は1回でコピー用の全文と採用根拠を表示する",async t=>{
 let copied="",calls=[];
 const h=await sceneFixture(t,{globals:{navigator:{clipboard:{writeText:async s=>{copied=s;}}}}});
 const {AlgorithmArticleStudio}=h.load("src/algorithm-article-studio.tsx");
 const prepare=async body=>{
  calls.push(body);
  return {prompt:"元の指示 "+(body.draft||body.articleId||body.sub),keyword:"福祉",related:[],sourceScope:"入力",archive:null,archiveAvailable:true,report:null,origin:"未取得"};
 };
 await h.render(AlgorithmArticleStudio,{library,initialArticle:"",prepare});
 const doc=h.w.document,button=name=>[...doc.querySelectorAll("button")].find(n=>n.textContent===name);
 for(const [label,mode] of [["新しく書く","new"],["公開記事を直す","published"],["下書きを直す","draft"]]){
  await h.click(button(label));
  assert.equal(button("最終プロンプトをコピー"),undefined);
  if(mode==="published"){
   const picker=[...doc.querySelectorAll("button[aria-expanded]")].find(x=>x.textContent.includes("記事を選ぶ"));assert.ok(picker);
   await h.click(picker);
   const card=[...doc.querySelectorAll('button[aria-pressed]')].find(x=>x.textContent.includes(library.articles[0].title));assert.ok(card);
   await h.click(card);
   assert.ok([...doc.querySelectorAll("button[aria-expanded]")].some(x=>x.textContent.includes(library.articles[0].title)));
   assert.equal(doc.querySelector("select option[value='"+library.articles[0].id+"']"),null);
  }
  if(mode==="draft"){
   const area=doc.querySelector("textarea");await React.act(async()=>{Object.getOwnPropertyDescriptor(h.w.HTMLTextAreaElement.prototype,"value").set.call(area,"福祉の相談の下書き");area.dispatchEvent(new h.w.Event("input",{bubbles:true}));await pause();});
  }
  const make=button("記事用プロンプトを作る");assert.equal(make.disabled,false);
  await h.click(make);await h.click(button("最終プロンプトをコピー"));
  assert.equal(calls.at(-1).mode,mode);if(mode==="published")assert.equal(calls.at(-1).articleId,library.articles[0].id);assert.match(copied,/独自の研究本文/);assert.match(copied,/実測から生成した編集設計/);assert.match(copied,/納品・検閲（最終指示）/);assert.match(copied,/暫定順位モデル/);if(mode==="new")assert.match(copied,/今回の制作目的：無料記事を伸ばす/);else assert.match(copied,/元の無料・有料区分/);
  assert.equal(doc.querySelector('[aria-label="最終プロンプト"]').value,copied);
 }
 assert.equal(calls.length,3);assert.match(copied,/福祉の相談の下書き/);
 assert.match(doc.querySelector(".alab-inventory").textContent,/記事観測 3件/);
});


test("stalled article preparation can be cancelled and retried",async t=>{
 const h=await sceneFixture(t);const {AlgorithmArticleStudio}=h.load("src/algorithm-article-studio.tsx");let calls=0,firstSignal;
 const prepare=(body,signal)=>{calls++;if(calls===1){firstSignal=signal;return new Promise(()=>{});}return Promise.resolve({prompt:"retry ok",keyword:"福祉",related:[],sourceScope:"入力",archive:null,archiveAvailable:true,report:null,origin:"未取得"});};
 await h.render(AlgorithmArticleStudio,{library,initialArticle:"",prepare});
 const doc=h.w.document,button=name=>[...doc.querySelectorAll("button")].find(n=>n.textContent===name);
 await h.click(button("記事用プロンプトを作る"));assert.equal(button("同じテーマの記事を照合中…").disabled,true);
 await h.click(button("中断して原稿に戻る"));assert.equal(firstSignal.aborted,true);assert.equal(button("記事用プロンプトを作る").disabled,false);
 await h.click(button("記事用プロンプトを作る"));assert.equal(calls,2);assert.ok(button("最終プロンプトをコピー"));
});
