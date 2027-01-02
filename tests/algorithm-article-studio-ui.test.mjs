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

test("無料と有料の3モードは原稿とコピーの判断を揃え、個別の研究記録を含めない",async t=>{
 let copied="",observed="free";
 const calls=[];
 const h=await sceneFixture(t,{globals:{navigator:{clipboard:{writeText:async s=>{copied=s;}}}}});
 const {AlgorithmArticleStudio}=h.load("src/algorithm-article-studio.tsx");
 const secret={...entry,id:"R-20261215-PRIVATE-OBS-V1",body:"保管データは非転記"};
 const doc=h.w.document;
 const prepare=async b=>{
  calls.push(b);
  const intent=b.mode==="new"?b.intent:b.mode==="draft"?b.draftAccess:observed;
  return {prompt:"本人の原稿 "+(b.draft||""),keyword:"福祉",related:[],sourceScope:"公開部分",original:"福祉の相談で確認したこと。",archive:null,archiveAvailable:true,report:null,origin:"未取得",
   boundary:{intent,marked:!!b.draft&&intent==="paid"},
   listing:b.mode==="published"&&intent==="paid"?{keyword:"福祉",position:null,otherPosition:2,depth:40,at:new Date().toISOString()}:null};
 };
 await h.render(AlgorithmArticleStudio,{library:{...library,knowledge:[entry,secret]},initialArticle:"",prepare});
 const find=name=>[...doc.querySelectorAll("button")].find(b=>b.textContent===name);
 const field=label=>[...doc.querySelectorAll("label")].find(x=>x.textContent.startsWith(label)).querySelector("textarea,input,select");
 const put=async(el,s)=>React.act(async()=>{
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,s);
  el.dispatchEvent(new h.w.Event(el.tagName==="SELECT"?"change":"input",{bubbles:true}));await pause();
 });
 for(const [mode,tab] of [["new","新しく書く"],["draft","下書きを直す"],["published","公開記事を直す"]]){
  for(const access of ["free","paid"]){
   await h.click(find("新しく書く"));
   await put(field("制作目的"),mode==="new"?access:access==="free"?"paid":"free");
   if(mode!=="new")await h.click(find(tab));
   const paid=access==="paid";
   if(mode==="new")await put(field("記事の材料"),"福祉の相談で確認したこと。\n必要な書類を窓口に聞いた。");
   if(mode==="draft"){
    await put(field("公開区分"),access);
    await put(field("タイトル（任意"),"固定の題名");
    await put(field("下書き"),"福祉の相談。\n$$x$$\nhttps://example.org/"+(paid?"\n【ここから有料】\n秘密の素材は別。":""));
   }
   if(mode==="published"){
    observed=access;
    const picker=doc.querySelector("button[aria-expanded]");
    if(!picker.textContent.includes(library.articles[0].title)){
     await h.click(picker);await h.click([...doc.querySelectorAll('button[aria-pressed]')].find(x=>x.textContent.includes(library.articles[0].title)));
    }
   }
   const button=find("記事用プロンプトを作る");assert.equal(button.disabled,false);
   await h.click(button);await h.click(find("最終プロンプトをコピー"));
   assert.equal(calls.at(-1).intent,mode==="new"?access:undefined);
   assert.equal(calls.at(-1).draftAccess,mode==="draft"?access:undefined);
   const expected=paid?"有料":"無料";
   assert.ok(copied.includes("【結論と今回の一手・投稿本文には入れない】"+expected));
   assert.ok(doc.querySelector(".ai-advice").textContent.includes(expected+" ／ "));
   for(const label of ["観測　","仮説　","今回の一手　","読者の利点　","検証　","28日"])assert.ok(copied.includes(label));
   assert.doesNotMatch(copied,/保管データは非転記/);
   const pad=doc.querySelector('[aria-label="編集用の原稿"]');
   assert.match(pad.value,/福祉の相談/);
   if(mode!=="published")assert.equal(pad.value.includes("【ここから有料】"),paid);
   if(mode==="draft"){
    assert.match(pad.value,/\$\$x\$\$\nhttps:\/\/example.org/);assert.doesNotMatch(copied,/原稿から組み直した題名案/);
    if(paid){
     assert.doesNotMatch(doc.querySelector(".ai-advice").textContent,/秘密の素材/);
     await put(pad,"福祉の相談だけ");assert.equal(find("最終プロンプトをコピー").disabled,true);
     await h.click(find("元の原稿に戻す"));assert.equal(find("最終プロンプトをコピー").disabled,false);
    }
   }
   if(mode==="published"&&paid)assert.match(copied,/今回は改稿を保留/);
  }
 }
 assert.equal(calls.length,6);
});

test("単独の年間値・参考記事・表示不足をPV低下と誤判定しない",async t=>{
 const h=await sceneFixture(t);
 const {planFor}=h.load("src/algorithm-lab-impact.tsx");
 const {defaultBrief}=h.load("src/algorithm-lab-editor.tsx");
 const impact={start:"2026-01-01",end:"2026-01-28",at:new Date().toISOString(),byTopic:true,
  selected:{impressions:400,views:4,rate:1},imp:{n:5,value:200},rate:{n:4,value:2}};
 const decide=(overrides,mode="published")=>planFor({keyword:"福祉",impact:{...impact,...overrides}},defaultBrief,mode,"福祉の手続き\n福祉の窓口で聞いた話。").decision;
 assert.equal(decide({}).focus,"表示から閲覧へ");
 assert.equal(decide({imp:{n:5,value:700}}).focus,"掲載先を点検");
 for(const change of [{rate:{n:2,value:2}},{end:"2026-12-31"},{at:"2020-01-01"},{byTopic:false},{selected:null}])
  assert.equal(decide(change).focus,"原文維持・掲載先を点検");
 assert.equal(decide({},"new").focus,"読者の入口を決める");
 assert.equal(decide({},"draft").focus,"原文維持・掲載先を点検");
});

test("実体験の有料下書きは標本不足なら書き換え・購入文句を強制しない",async t=>{
 const h=await sceneFixture(t);
 const {planFor,editBrief}=h.load("src/algorithm-lab-impact.tsx");
 const {defaultBrief,configure}=h.load("src/algorithm-lab-editor.tsx");
 const {studioPrompt}=h.load("src/algorithm-lab-studio.ts");
 const body="炎症値は下がった‼️(๑•̀᎑•́)و✧\n\n【ここから有料】\nまぁ………\nもう…し～らない(๑ˇзˇ๑)〜♪\n\n$$x$$\nhttps://example.org/";
 const r={keyword:"入院生活",origin:"fixture",report:{keyword:"入院生活",date:"2026-12-16",top:{n:2,metrics:{}},control:{n:0,metrics:{}}}};
 const plan=planFor(r,defaultBrief,"draft",body,"固定の題名",false,"paid");
 assert.equal(plan.decision.focus,"原文維持・掲載先を点検");
 assert.equal(plan.lead,"");assert.equal(plan.titles.length,0);
 const prompt=configure(editBrief(r,plan)+"\n"+studioPrompt("draft","入院生活",null,body,null,[]),defaultBrief,"draft","入院生活",r.report);
 assert.ok(prompt.includes(body));assert.match(prompt,/実体験・作品系/);assert.match(prompt,/勝手に締めや教訓/);
 assert.doesNotMatch(prompt,/原稿が解決する具体的な悩みを一つに絞る|冒頭で読者が困る場面を具体化|無料部分の末尾に、どんな人が続きで何を使えるか/);
 assert.equal(planFor({...r,report:{...r.report,top:{n:8},control:{n:8}}},defaultBrief,"draft",body,"",false,"paid").lead,"");
 const practical=configure("材料",defaultBrief,"new","税金",null);
 assert.match(practical,/原稿が解決する具体的な悩みを一つに絞る/);
});

test("anonymous study button copies only its snapshot, with manual fallback",async t=>{
 let copied="";
 const clipboard={writeText:async text=>{copied=text}};
 const h=await sceneFixture(t,{globals:{navigator:{clipboard}}});
 const {PopularStudy}=h.load("src/algorithm-lab-knowledge.tsx");
 const {METHOD_ID,DATA_ID}=h.load("src/algorithm-knowledge-model.ts");
 const body="集計値\n1,2,3";
 await h.render(PopularStudy,{entries:[entry,{...entry,id:METHOD_ID,body:"編集基準"},{...entry,id:DATA_ID,body}]});
 const doc=h.w.document;
 await h.click(doc.querySelector("summary"));
 await h.click(doc.querySelector("button"));
 assert.equal(copied,body);
 clipboard.writeText=async()=>{throw Error("clipboard unavailable")};
 await h.click(doc.querySelector("button"));
 const field=doc.querySelector("textarea");
 assert.equal(field.hidden,false);
 assert.equal(field.value.substring(field.selectionStart,field.selectionEnd),body);
});

test("下書きの不足箇所へ移動し、自記事なしで有料境界・比較語を直して添削できる",async t=>{
 const h=await sceneFixture(t),doc=h.w.document;
 const {AlgorithmArticleStudio}=h.load("src/algorithm-article-studio.tsx");
 const {writeSavedInsightView}=h.load("src/insight-saved-view.ts");
 const {defaultBrief}=h.load("src/algorithm-lab-editor.tsx");
 const token="draft-protection";h.w.localStorage.setItem("mumei-insight-access-token",token);
 const past={compareId:"n000000000002",article:"n000000000002",genre:"note運用",sub:"アルゴリズム",intent:"free",mode:"draft",draftAccess:"paid",draftTitle:"",draft:"公開範囲の文章。",brief:defaultBrief,memo:"",at:Date.now()};
 writeSavedInsightView("owner-article-inputs-v1",{account:"ss_yr",token},[past],past.at);
 const calls=[];
 await h.render(AlgorithmArticleStudio,{library:{...library,articles:[]},sessionToken:token,savedContext:true,contextLoading:true,initialArticle:"",prepare:async b=>{
  calls.push(b);return {peerFirst:true,prompt:"draft",keyword:"福祉",related:[],report:null,archive:null,sourceScope:"下書き"};
 }});
 const btn=name=>[...doc.querySelectorAll("button")].find(x=>x.textContent===name);
 const field=label=>[...doc.querySelectorAll("label")].find(x=>x.textContent.startsWith(label)).querySelector("textarea,select,input");
 const put=async(el,s)=>React.act(async()=>{Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,s);el.dispatchEvent(new h.w.Event(el.tagName==="SELECT"?"change":"input",{bubbles:true}));await pause();});
 assert.doesNotMatch(doc.body.textContent,/基準にする自記事|各面で最初の自記事/);
 await h.click(btn("下書きを直す"));
 await h.click(btn("下書きを入力する"));assert.equal(doc.activeElement,field("下書き"));
 await put(field("保存した入力"),"0");assert.ok(doc.body.textContent.includes("有料部分の直前"));
 await h.click(btn("有料ラインを入れる位置を確認する"));assert.equal(doc.activeElement,field("下書き"));
 await put(field("下書き"),"福祉の話。\n【ここから有料】\n限定の原文");
 await put(field("比較するキーワード"),"不正 な比較語");await h.click(btn("比較語を修正する"));
 assert.equal(doc.activeElement,field("比較するキーワード"));assert.equal(calls.length,0);
 await h.click(btn("比較語をクリア"));await put(field("公開区分"),"free");
 await h.click(btn("有料ラインを維持して有料記事に切り替える"));
 await h.click(btn("保存分だけで作成（通信を減らす）"));
 assert.equal(calls.length,1);assert.equal(calls[0].draftAccess,"paid");assert.equal(calls[0].articleId,"");assert.equal(calls[0].compareId,undefined);
 assert.equal(calls[0].refreshResearch,false);assert.equal(doc.querySelector('[aria-label="編集用の原稿"]').value,"福祉の話。\n【ここから有料】\n限定の原文");
});

test("テーマだけで比較、公開面を追加確認して原文と匿名集計を保持。初回読込は進行を妨げない",async t=>{
 const calls=[];let first;
 const token="fixture-peers",at=new Date().toISOString(),urls=Array.from({length:18},(_,i)=>"https://note.com/peer"+i+"/n/n"+String(i).padStart(12,"0"));
 const archive={topic:"福祉",kind:"topic",at,surfaces:[{kind:"keyword",status:"ok",at,urls}],articles:urls.map((url,i)=>({url,group:"peer",status:"ok",observedAt:at,metrics:{price:0,titleChars:16+i,tags:["地域支援"]}}))};
 const h=await sceneFixture(t,{globals:{queueMicrotask},fetch:async (url,init)=>{
   const b=JSON.parse(init.body);calls.push(b);
   if(calls.length===1){first=init.signal;return new Promise((_,reject)=>first.addEventListener("abort",()=>reject(Error("stopped"))));}
   if(b.action==="observe")return Response.json({ok:true,archive});
   return Response.json({ok:true,account:"ss_yr",linked:true,at,articles:[],entries:[],status:{},personal:null,comparison:{key:"福祉||free",archive:null,available:true,prior:{position:4,commonTags:[{tag:"スキの記録",n:5}],tagSample:5}}});
 }});
 h.w.localStorage.setItem("mumei-insight-access-token",token);
 const {SavedArticleStudio}=h.load("src/algorithm-saved-studio.tsx");
 await h.render(SavedArticleStudio,{account:"ss_yr",token});
 const doc=h.w.document,btn=name=>[...doc.querySelectorAll("button")].find(x=>x.textContent===name);
 const field=label=>[...doc.querySelectorAll("label")].find(x=>x.textContent.startsWith(label)).querySelector("textarea,select,input");
 const put=async(el,s)=>React.act(async()=>{Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,s);el.dispatchEvent(new h.w.Event(el.tagName==="SELECT"?"change":"input",{bubbles:true}));await pause();});
 await h.click(btn("下書きを直す"));await h.click(btn("キーワードだけで調べる"));
 assert.equal(doc.activeElement,field("比較するキーワード"));await put(field("比較するキーワード"),"＃福祉");await put(field("公開区分"),"free");
 await h.click(btn("同じテーマの他の記事を調べる"));
 assert.ok(first.aborted);assert.equal(calls.length,2);assert.equal(calls[1].topic,"福祉");assert.equal(calls[1].articleId,"");
 assert.ok(doc.querySelector('[aria-label="他のクリエイターとの比較"]'));assert.equal(doc.querySelector('[aria-label="編集用の原稿"]'),null);
 await h.click(btn("他のクリエイターの公開記事を追加確認"));
 assert.deepEqual(calls[2],{action:"observe",topic:"福祉",focus:"free"});assert.match(doc.body.textContent,/上位側 8本.*比較側 3本/);
 await h.click(btn("下書きを入力して添削に進む"));assert.equal(doc.activeElement,field("下書き"));
 const draft="福祉の地域支援とスキの記録について。勝手に送信しない原文。";
 await put(field("下書き"),draft);await h.click(btn("保存分だけで作成（通信を減らす）"));
 assert.equal(calls.length,3);assert.equal(doc.querySelector('[aria-label="編集用の原稿"]').value,draft);
 assert.match(doc.querySelector('[aria-label="タグ候補"]').value,/#地域支援/);
 assert.doesNotMatch(doc.querySelector('[aria-label="最終プロンプト"]').value,/note\.com\/peer|自記事の位置を確認|本人より前の|#スキの記録/);
 await h.click(btn("観測して添削する"));
 assert.equal(calls.length,4);assert.doesNotMatch(JSON.stringify(calls),/勝手に送信|スキの記録|compareId|地域支援/);
});

test("owner trial separates screen topics, counts and eligible free-text tags",async t=>{
 const h=await sceneFixture(t);
 const {planFor}=h.load("src/algorithm-lab-impact.tsx");
 const {defaultBrief}=h.load("src/algorithm-lab-editor.tsx");
 const b={...defaultBrief,goal:"急上昇の掲載を試す"};
 const at=new Date().toISOString();
 const text="大きな書店｜1,235件\n古書店｜13\nModel-X.1\nModel 2\n書店巡り";
 const r={peerFirst:true,keyword:"読書",tagLimit:5,trendInput:{text,at}};
 const value="読書が楽しくなる大きな書店、古書店、書店巡り。\n古書店と大きな書店で書店巡りをした。\nModel-X.1 と Model 2 を試した。";
 const p=planFor(r,b,"draft",value);
 assert.equal(p.topics[0].term,"読書");
 assert.ok(p.topics.findIndex(x=>x.term==="古書店")<p.topics.findIndex(x=>x.term==="大きな書店"));
 assert.equal(p.choices.find(x=>x.term==="書店巡り").count,undefined);
 assert.equal(p.checkedTopics.filter(x=>x.includes("話題名のみ")).length,2);
 assert.doesNotMatch(p.tagCopy,/Model|1235|13/);
 assert.equal(planFor({...r,peerFirst:false},b,"draft",value).checkedTopics.length,0);
 for(const offset of [-86401000,60000]){
  const old=planFor({...r,trendInput:{text,at:new Date(Date.now()+offset).toISOString()}},b,"draft",value);
  assert.equal(old.tagCopy,"#読書");
 }
 const paid=planFor(r,b,"draft","読書\n#古書店\n【ここから有料】\n"+value,"",false,"paid");
 assert.equal(paid.tagCopy,"#読書");
 assert.equal(planFor(r,b,"draft",value,"",true,"unknown").tagCopy,"");
});

test("member and purchase goals keep incidental trends manual, respect empty choices and do not invent a recruitment link",async t=>{
 const h=await sceneFixture(t);
 const {planFor,editBrief}=h.load("src/algorithm-lab-impact.tsx");
 const {defaultBrief,configure,writeDraft}=h.load("src/algorithm-lab-editor.tsx");
 const b={...defaultBrief,goal:"Monetize Crewへの参加につなぐ",reader:"読書会を探す人",facts:"読書の仲間を募る。読書会の活動。ついでに映画祭にも行った。",crewExample:"一冊を選ぶ。",crewActivity:"毎週感想を伝える。",crewLink:"https://example.org/join"};
 const r={peerFirst:true,keyword:"読書",reviewTags:["読書会"],tagEvidence:[{term:"映画祭",kind:"trend",at:new Date().toISOString()}]};
 for(const goal of [b.goal,"メンバー募集につなぐ","有料記事の購入につなぐ"]){
  const p=planFor(r,{...b,goal},"new","");
  assert.equal(p.tagCopy,"#読書\n#読書会");
  assert.match(p.choices.find(x=>x.term==="映画祭").reason,/手動候補/);
 }
 const empty={...r,selectedTags:[]},p=planFor(empty,b,"new","");
 assert.equal(p.tagCopy,"");
 assert.match(editBrief(empty,p),/選択が空ならタグなし/);
 const draft=writeDraft(r.keyword,b,"",false,p);
 assert.match(draft,/一冊を選ぶ。[\s\S]*毎週感想を伝える。/);
 assert.ok(draft.endsWith(b.crewLink));
 assert.equal(draft.split(b.crewLink).length,2);
 const invalid={...b,crewLink:"javascript:void(0)"};
 const prompt=configure(editBrief(r,p),invalid,"new","読書",null,r);
 assert.match(prompt,/募集先の指定なし/);
 assert.doesNotMatch(prompt,/javascript:/);
 assert.doesNotMatch(configure("",{...b,goal:"最後まで読んでもらう"},"new","読書",null,r),/example\.org|毎週感想/);
});

test("screen check and recruitment settings are private to the owner's saved studio",async t=>{
 const h=await sceneFixture(t);
 const {AlgorithmArticleStudio}=h.load("src/algorithm-article-studio.tsx");
 const study={...entry,id:"R-20270102-PRIVATE-TREND-V1",body:"個人実測を掲載しないでください",title:"個別検証"};
 const props={library:{...library,knowledge:[study]},initialArticle:"",savedContext:true,prepare:async()=>({prompt:"依頼",keyword:"読書",peerFirst:true,related:[],archive:null,report:null,sourceScope:"材料"})};
 const doc=h.w.document;
 await h.render(AlgorithmArticleStudio,{...props,account:"sample"});
 assert.doesNotMatch(doc.body.textContent,/Monetize Crewへの参加|急上昇の話題と公開部分|個人実測を掲載/);
 await h.render(AlgorithmArticleStudio,{...props,account:"ss_yr"});
 assert.match(doc.body.textContent,/個人実測を掲載/);
 const goal=[...doc.querySelectorAll("select")].find(s=>s.textContent.includes("Monetize Crewへの参加"));
 await React.act(async()=>{goal.value="Monetize Crewへの参加につなぐ";goal.dispatchEvent(new h.w.Event("change",{bubbles:true}));});
 assert.match(doc.body.textContent,/参加後も続けられる活動/);
 const create=[...doc.querySelectorAll("button")].find(x=>x.textContent==="保存分だけで作成（通信を減らす）");
 await h.click(create);
 assert.doesNotMatch(doc.querySelector('[aria-label="最終プロンプト"]').value,/個人実測を掲載/);
});
