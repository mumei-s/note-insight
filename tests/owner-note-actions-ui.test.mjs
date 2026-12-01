import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { sceneFixture, pause } from "./react-scene-fixture.mjs";

const actor = "reader_one";
const ownArticle = "na11111111111";
const received = "nb22222222222";
const magazineKey = "mc33333333333";
const verifiedToken = "verified-member-token";
const profile = handle => "https://note.com/" + handle;
const articleUrl = (handle, key) => profile(handle) + "/n/" + key;

async function fixture(t, props, reply = () => ({}), options = {}) {
  const h = await sceneFixture(t, options);
  const { OwnerNoteActions, OwnerNoteActionProvider } = h.load("src/owner-note-actions.tsx");
  const { INSIGHT_TOKEN_KEY, ACTIVE_ACCOUNT_KEY } = h.load("src/insight-account-store.ts");
  const { w } = h;
  const calls = [];
  w.localStorage.setItem(INSIGHT_TOKEN_KEY, verifiedToken);
  w.localStorage.setItem(ACTIVE_ACCOUNT_KEY, "ss_yr");
  w.postMessage = (request, origin) => {
    assert.equal(origin, w.location.origin);
    calls.push(request);
    Promise.resolve().then(() => reply(request)).then(
      result => answer({ ok: true, result: result || {} }),
      error => answer({ ok: false, error: error.message }),
    );
    function answer(payload) {
      w.dispatchEvent(new w.MessageEvent("message", {
        origin, source: w, data: { type: "insight-owner-response", id: request.id, ...payload },
      }));
    }
  };
  function Screen({ token }) {
    return React.createElement(OwnerNoteActionProvider, { token }, React.createElement(OwnerNoteActions, props));
  }
  const render = (token = verifiedToken) => h.render(Screen, { token });
  const query = selector => w.document.querySelector(selector);
  const byText = (selector, text) => [...w.document.querySelectorAll(selector)].find(el => el.textContent === text);
  const open = (action) => h.click(byText(".insight-owner-actions button", action));
  function articleButton(title) {
    const options = [...w.document.querySelectorAll("dialog button[aria-pressed]")];
    const button = options.find(el => (el.getAttribute("aria-label") || el.textContent).trim() === title);
    assert.ok(button, "記事一覧の選択ボタン: " + title);
    assert.ok(button.textContent.includes(title), "記事名が表示されている");
    assert.equal(button.closest("[hidden], [aria-hidden='true'], details:not([open])"), null);
    return button;
  }
  async function openHistory() {
    const summary = [...w.document.querySelectorAll("dialog details:not([open]) > summary")].find(el => el.textContent.includes("履歴"));
    if (summary) await h.click(summary);
  }
  async function pickArticle(title) {
    await h.click(articleButton(title));
    assert.equal(articleButton(title).getAttribute("aria-pressed"), "true");
  }
  async function select(label, value) {
    const node = [...w.document.querySelectorAll("dialog label")].find(el => el.firstChild.textContent === label)?.querySelector("select");
    assert.ok(node, label);
    await React.act(async () => {
      node.value = value;
      node.dispatchEvent(new w.Event("change", { bubbles: true }));
      await pause();
    });
  }
  const status = () => query("dialog [role='status']")?.textContent;
  const writes = () => calls.filter(c => ["like", "add", "follow"].includes(c.action));
  return { ...h, calls, writes, render, query, byText, open, articleButton, pickArticle, openHistory, select, status, tokenKey: INSIGHT_TOKEN_KEY, accountKey: ACTIVE_ACCOUNT_KEY };
}

test("only the active verified token shows controls, with no reads on row render and follow initially off", async t => {
  const h = await fixture(t, { creator: actor });
  await h.render(""); assert.equal(h.query("button"), null);
  h.w.localStorage.setItem(h.accountKey, "another_member");
  await h.render(); assert.equal(h.query("button"), null);
  h.w.localStorage.setItem(h.accountKey, "ss_yr");
  await h.render();
  assert.deepEqual([...h.w.document.querySelectorAll(".insight-owner-actions button")].map(b => [b.textContent, b.disabled]),
    [["スキ", false], ["マガジン追加", false], ["フォロー", true]]);
  await h.open("フォロー");
  assert.equal(h.query("dialog"), null);
  assert.deepEqual(h.calls, []);
  await h.click(h.query('[role="switch"]'));
  assert.equal(h.query('[role="switch"]').getAttribute("aria-checked"), "true");
  assert.deepEqual(h.calls, []);
  await h.open("フォロー");
  assert.match(h.query("dialog p").textContent, /@reader_one/);
  assert.equal(h.writes().length, 0);
  await h.click(h.query(".insight-owner-submit"));
  assert.equal(h.writes().length, 1);
  assert.equal(h.writes()[0].creator, actor);
  assert.equal(h.status(), "フォローしました");
  await React.act(async () => {
    h.w.localStorage.removeItem(h.tokenKey);
    h.w.dispatchEvent(new h.w.Event("mumei-insight-accounts"));
    await pause();
  });
  assert.equal(h.query("button"), null);
  assert.equal(h.query("dialog"), null);
  h.w.localStorage.setItem(h.tokenKey, verifiedToken); await h.render();
  assert.equal(h.query('[role="switch"]').getAttribute("aria-checked"), "false");
  assert.equal(h.byText(".insight-owner-actions button","フォロー").disabled, true);
});

test("an article-only entry opens directly and repeating a confirmed like cannot undo it", async t => {
  const h = await fixture(t, { article: articleUrl(actor, ownArticle), articleTitle: "表示中の記事" }, req => ({ already: req.action === "like" }));
  await h.render(); await h.open("スキ");
  assert.equal(h.query("dialog select"), null);
  assert.equal(h.query("dialog p a").textContent, "表示中の記事");
  assert.equal(h.calls.some(c => c.action === "articles"), false);
  assert.equal(h.writes().length, 0);
  const submit = h.query(".insight-owner-submit");
  await React.act(async () => { submit.click(); submit.click(); await pause(); });
  assert.deepEqual(h.writes().map(c => [c.action,c.article]), [["like", ownArticle]]);
  assert.equal(h.status(), "スキ済みです");
  assert.equal(h.query(".insight-owner-submit"), null);
});

test("a known same-author article still offers the creator's posts on the first click", async t => {
  const h = await fixture(t, { creator: profile(actor), article: articleUrl(actor, received), articleTitle: "表示していた記事" },
    req => req.action === "articles" ? { articles: [{key:ownArticle, title:"新しく公開された記事"}] } : {});
  await h.render();
  assert.deepEqual(h.calls, []);
  await h.open("スキ");
  assert.deepEqual(h.calls.filter(c=>c.action === "articles").map(c=>[c.creator,c.page]), [[actor,1]]);
  assert.equal(h.query("dialog select"), null);
  h.articleButton("新しく公開された記事");
  await h.openHistory();
  h.articleButton("表示していた記事");
  await h.pickArticle("新しく公開された記事");
  assert.equal(h.articleButton("表示していた記事").getAttribute("aria-pressed"),"false");
  assert.deepEqual(h.writes(), []);
  await h.click(h.query(".insight-owner-submit"));
  assert.deepEqual(h.writes().map(c=>c.article), [ownArticle]);
});

test("an incoming like offers the displayed article or the actor's article without a default", async t => {
  const h = await fixture(t, { creator: actor, creatorName: "読者さん", article: articleUrl("ss_yr", received), articleTitle: "受け取ったスキの対象" },
    req => req.action === "articles" ? { articles: [{key:ownArticle, title:"読者さんの投稿"}] } : {});
  await h.render(); await h.open("スキ");
  assert.equal(h.query("dialog select"), null);
  assert.equal(h.query(".insight-owner-submit").disabled, true);
  assert.match(h.query("dialog").textContent,/履歴/);
  assert.match(h.query("dialog").textContent, /読者さん/);
  assert.ok(h.query("dialog details > summary"));
  h.articleButton("読者さんの投稿");
  await h.openHistory();
  assert.equal(h.articleButton("受け取ったスキの対象").getAttribute("aria-pressed"), "false");
  assert.equal(h.articleButton("読者さんの投稿").getAttribute("aria-pressed"), "false");
  await h.pickArticle("読者さんの投稿"); await h.click(h.query(".insight-owner-submit"));
  assert.deepEqual(h.writes().map(c => c.article), [ownArticle]);
  await h.click(h.byText("dialog button", "閉じる"));
  await h.open("スキ"); await h.openHistory(); await h.pickArticle("受け取ったスキの対象"); await h.click(h.query(".insight-owner-submit"));
  assert.deepEqual(h.writes().map(c => c.article), [ownArticle, received]);
});

test("creator-only search results require selecting an article and an editable magazine before addition", async t => {
  const h = await fixture(t, {creator: actor, creatorName:"検索した人"}, req => {
    if (req.action === "articles") return {articles:[{key:ownArticle, title:"検索した人の作品"}]};
    if (req.action === "magazines") return {magazines:[{key: "md44444444444",title:"追加済み",added:true},{key:magazineKey,title:"読み返すマガジン"}]};
    return {};
  });
  await h.render(); await h.open("マガジン追加");
  assert.deepEqual(h.calls.filter(c=>c.action==="articles").map(c=>[c.creator,c.page]), [[actor,1]]);
  assert.equal(h.calls.some(c => c.action === "magazines"), false);
  assert.equal(h.query("dialog select"), null);
  assert.equal(h.articleButton("検索した人の作品").getAttribute("aria-pressed"),"false");
  await h.pickArticle("検索した人の作品");
  assert.deepEqual(h.calls.filter(c=>c.action==="magazines").map(c=>c.article), [ownArticle]);
  assert.equal(h.query(".insight-owner-submit").disabled, true);
  assert.equal(h.query('option[value="md44444444444"]').disabled, true);
  await h.select("追加先マガジン", magazineKey);
  assert.deepEqual(h.writes(), []);
  await h.click(h.query(".insight-owner-submit"));
  assert.deepEqual(h.writes().map(c=>[c.action,c.article,c.magazine]), [["add",ownArticle,magazineKey]]);
  assert.equal(h.status(),"マガジンに追加しました");
});

test("failed article lookup is visible and retry reloads only the picker", async t => {
  let attempts = 0;
  const h = await fixture(t, {creator:actor}, req => {
    if(req.action !== "articles") return {};
    if (++attempts === 1) throw new Error("記事を取得できませんでした");
    return { articles: [{key:ownArticle,title:"復旧した記事"}] };
  });
  await h.render(); await h.open("スキ");
  assert.equal(h.status(),"記事を取得できませんでした");
  assert.equal(h.query(".insight-owner-submit").disabled,true);
  await h.click(h.byText("dialog button","再確認"));
  assert.equal(h.articleButton("復旧した記事").getAttribute("aria-pressed"), "false");
  assert.equal(attempts,2); assert.deepEqual(h.writes(),[]);
});

test("クリエイターを探すの検索結果から、該当した人の記事を選べる", async t => {
  const searches = [];
  async function socialFeed(_url, request) {
    const { query } = JSON.parse(request.body);
    searches.push(query);
    const rows = query === actor ? [{ person_key: actor, actor_url: profile(actor), actor_name: "検索した人", relation: "mutual" }] : [];
    return Response.json({ok:true, noteId:"ss_yr", rows, total:rows.length});
  }
  const h = await fixture(t, {}, req => req.action === "articles" ? { articles:[{key:ownArticle,title:"検索した人の記事"}] } : {}, {dependencies:{
    "./creator-avatar": { CreatorAvatar: () => React.createElement("span") },
    "./insight-view-lifecycle": { fetchInsightResource:socialFeed, canRetainInsightView:()=>true },
  }});
  const {ACCOUNT_STORE_KEY} = h.load("src/insight-account-store.ts");
  h.w.localStorage.setItem(ACCOUNT_STORE_KEY,JSON.stringify([{noteId:"ss_yr",memberToken:verifiedToken,status:"active"}]));
  const {MemberInsightSocialV2}=h.load("src/member-insight-social-v2.tsx");
  const {OwnerNoteActionProvider}=h.load("src/owner-note-actions.tsx");
  await React.act(async () => {
    h.root.render(React.createElement(OwnerNoteActionProvider,{token:verifiedToken},React.createElement(MemberInsightSocialV2)));
    await pause();
  });
  const search=h.query('.mis2-search input[type="search"]');
  await h.change(search, actor);
  await React.act(async()=>{await new Promise(resolve=>setTimeout(resolve,300));});
  assert.ok(searches.includes(actor));
  const row=h.query(".mis2-list article");
  assert.match(row.textContent,/検索した人/);
  assert.deepEqual([...row.querySelectorAll(".insight-owner-actions button")].map(b=>b.textContent), ["スキ","マガジン追加","フォロー"]);
  assert.deepEqual(h.calls, []);
  await h.open("スキ");
  assert.equal(h.query("dialog select"),null);
  assert.equal(h.articleButton("検索した人の記事").getAttribute("aria-pressed"), "false");
  await h.pickArticle("検索した人の記事");
  assert.deepEqual(h.calls.filter(c=>c.action==="articles").map(c=>c.creator),[actor]);
});

test("a retained article can be added even when the notification actor is no longer available", async t => {
  const h = await fixture(t, {creator:actor, article:articleUrl("ss_yr",received), articleTitle:"保存済みの記事"}, req => {
    if (req.action === "articles") throw new Error("投稿者の公開記事を確認できません");
    if (req.action === "magazines") return {magazines:[{key:magazineKey,title:"保存先"}]};
    return {};
  });
  await h.render(); await h.open("マガジン追加");
  assert.match(h.status(), /公開記事を確認できません/);
  await h.openHistory();
  await h.pickArticle("保存済みの記事");
  assert.ok(h.query('option[value="'+magazineKey+'"]'));
  await h.select("追加先マガジン",magazineKey);
  await h.click(h.query(".insight-owner-submit"));
  assert.deepEqual(h.writes().map(c=>[c.article,c.magazine]),[[received,magazineKey]]);
});

test("the public article list is still readable without a bridge, while writing a like requires the bridge", async t => {
  const reads = [];
  const h = await fixture(t, {creator:actor}, undefined, {fetch:async(url, init)=>{
    assert.match(String(url), /insight-member-extras/);
    const body = JSON.parse(init.body);
    reads.push({body,token:init.headers["X-Insight-Token"]});
    return Response.json({ok:true,rows:[
      {key:ownArticle,title:"公開記事の一覧",url:articleUrl(actor,ownArticle)},
      {key:received,title:"別人の記事",url:articleUrl("different_person",received)},
      {key:received,title:"記事キー不一致",url:articleUrl(actor,ownArticle)},
    ],hasNext:false});
  }});
  const timeout = h.w.setTimeout.bind(h.w);
  h.w.setTimeout = (fn,ms,...args)=>timeout(fn,ms===1800?1:ms,...args);
  h.w.postMessage = request => h.calls.push(request);
  const settle = async () => React.act(async()=>{await new Promise(resolve=>setTimeout(resolve,15));});
  await h.render();
  assert.equal(reads.length,0);
  await h.open("スキ"); await settle();
  h.articleButton("公開記事の一覧");
  assert.doesNotMatch(h.query("dialog").textContent, /別人の記事|記事キー不一致/);
  assert.equal(h.calls.some(c=>c.action==="probe"),true);
  assert.equal(reads[0].body.action,"favorite_articles");
  assert.equal(reads[0].body.creatorUrl,profile(actor));
  assert.equal(reads[0].token,verifiedToken);
  await h.pickArticle("公開記事の一覧"); await settle();
  await h.click(h.query(".insight-owner-submit")); await settle();
  assert.deepEqual(h.writes(),[]);
  assert.ok(h.query('dialog a[href*="insight-owner-actions.user.js"]'));
});

test("historical Likes rows keep the correct actor even when the recorded article belongs to ss_yr", async t => {
  const rows = [
    {profileUrl:profile("past_profile"), actor_name:"旧プロフィール"},
    {url:profile("past_url"), actor_name:"旧URL"},
    {actor_url:articleUrl("ss_yr",received),actor_note_id:"verified_reader",actor_name:"旧欄に記事URL"},
  ].map((row,i)=>({...row,liker_key:"person"+i,article_key:received,article_title:"自分の記事",article_url:articleUrl("ss_yr",received),liked_at:"2026-12-01T12:00:00Z",confirmed:false}));
  const h = await fixture(t, {}, req=>req.action==="articles"?{articles:[{key:ownArticle,title:"この人の公開記事"}]}:{}, {
    globals:{requestAnimationFrame:()=>{}},
    dependencies:{"./creator-avatar":{CreatorAvatar:()=>null,creatorImage:()=>null},"./member-insight-magazines":{MemberInsightMagazines:()=>null},"./member-insight-dm":{MemberInsightDm:()=>null}},
    fetch:async(_url,init)=>{
      const body=JSON.parse(init.body||"{}");
      if(body.action==="summary")return Response.json({member:{noteId:"ss_yr",displayName:"ss_yr"},summary:{identifiedLikeCount:3},analysis:{},counts:{},articles:[]});
      return Response.json({ok:true,rows,total:rows.length});
    }
  });
  const {ACCOUNT_STORE_KEY}=h.load("src/insight-account-store.ts");
  h.w.localStorage.setItem(ACCOUNT_STORE_KEY,JSON.stringify([{noteId:"ss_yr",memberToken:verifiedToken,status:"active"}]));
  const {MemberInsightUnifiedV4}=h.load("src/member-insight-unified-v4.tsx");
  const {OwnerNoteActionProvider}=h.load("src/owner-note-actions.tsx");
  await React.act(async()=>{
    h.root.render(React.createElement(OwnerNoteActionProvider,{token:verifiedToken},React.createElement(MemberInsightUnifiedV4,{revision:0,active:true})));
    await pause();
  });
  const actions=[...h.w.document.querySelectorAll(".insight-owner-actions")];
  assert.equal(actions.length,3);
  for(const [i,creator] of ["past_profile","past_url","verified_reader"].entries()){
    await h.click([...actions[i].querySelectorAll("button")].find(b=>b.textContent==="スキ"));
    assert.equal(h.calls.filter(c=>c.action==="articles").at(-1)?.creator,creator);
    h.articleButton("この人の公開記事");
    await h.click(h.byText("dialog button","閉じる"));
  }
  assert.deepEqual(h.writes(),[]);
});

test("loading the next article page keeps the chosen article and magazine and de-duplicates overlapping rows", async t => {
  const first = {key:ownArticle,title:"先頭ページの記事",publishedAt:1764600000000};
  const second = {key:received,title:"次のページの記事",publishedAt:1764500000000};
  const h=await fixture(t,{creator:actor},req=>{
    if(req.action==="articles")return req.page===1?{articles:[first],hasMore:true}:{articles:[first,second],hasMore:false};
    if(req.action==="magazines")return {magazines:[{key:magazineKey,title:"保存先"}]};
    return {};
  });
  await h.render(); await h.open("マガジン追加");
  await h.pickArticle(first.title); await h.select("追加先マガジン",magazineKey);
  await h.click(h.byText("dialog button","次の記事を読み込む"));
  assert.deepEqual(h.calls.filter(c=>c.action==="articles").map(c=>c.page),[1,2]);
  assert.deepEqual([...h.w.document.querySelectorAll("dialog button[aria-pressed]")].map(b=>[b.getAttribute("aria-label"),b.getAttribute("aria-pressed")]),[[first.title,"true"],[second.title,"false"]]);
  assert.equal(h.query("dialog select").value,magazineKey);
  assert.equal(h.calls.filter(c=>c.action==="magazines").length,1);
  assert.deepEqual(h.writes(),[]);
  await h.click(h.query(".insight-owner-submit"));
  assert.deepEqual(h.writes().map(c=>[c.article,c.magazine]),[[ownArticle,magazineKey]]);
});
