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

const mockAvatar = ({ name }) => React.createElement("img", { alt: name + "のアイコン", src: "/test-avatar.jpg" });
const mutations = new Set(["like","unlike","add","remove","follow","unfollow"]);
const avatarSelector = 'button.insight-owner-avatar-trigger';

async function fixture(t, props, reply = () => ({}), options = {}) {
  const h = await sceneFixture(t, options);
  const { OwnerNoteActions, OwnerNoteActionProvider } = h.load("src/owner-note-actions.tsx");
  const { INSIGHT_TOKEN_KEY, ACTIVE_ACCOUNT_KEY } = h.load("src/insight-account-store.ts");
  const { w } = h;
  const calls = [];
  const peer = options.peer || "insight-owner";
  // Model the installed package, including its own request/response channel.
  w.IntersectionObserver = class {
    constructor(notify) { this.notify=notify; this.active=true; }
    observe(el) {
      Promise.resolve().then(()=>{ if(this.active) this.notify([{target:el,isIntersecting:!el.closest("details:not([open])")}]); });
    }
    disconnect() { this.active=false; }
  };
  w.localStorage.setItem(INSIGHT_TOKEN_KEY, verifiedToken);
  w.localStorage.setItem(ACTIVE_ACCOUNT_KEY, "ss_yr");
  w.postMessage = (request, origin) => {
    assert.equal(origin, w.location.origin);
    calls.push(request);
    if(request.type !== peer+"-request") return;
    Promise.resolve().then(async() => {
      if(request.action === "probe") return {installed:true,version:options.version||"1.4.0"};
      const result=await reply(request);
      if(mutations.has(request.action) && (!result || !Object.keys(result).length) && !options.explicitWrites)
        return {already:false,verified:true};
      return result || {};
    }).then(result => answer({ok:true,result}), error => answer({ok:false,code:error.code,error:error.message}));
    function answer(payload) {
      w.dispatchEvent(new w.MessageEvent("message", {
        origin, source: w, data: { type: peer+"-response", id: request.id, ...payload },
      }));
    }
  };
  function Screen({ token }) {
    const href = props.creator && (props.creator.startsWith("https:") ? props.creator : profile(props.creator)) || props.article;
    const avatar = props.creator ? React.createElement(mockAvatar, {name: props.creatorName || props.creator}) : props.article ? React.createElement("span", null, props.articleTitle) : null;
    return React.createElement(OwnerNoteActionProvider, {token}, React.createElement(OwnerNoteActions, {...props, fallbackHref:href}, avatar));
  }
  const render = (token = verifiedToken) => h.render(Screen, { token });
  const query = selector => w.document.querySelector(selector);
  const byText = (selector, text) => [...w.document.querySelectorAll(selector)].find(el => el.textContent === text);
  const button = (root, label) => {
    assert.ok(root, "button container: " + label);
    const match = [...root.querySelectorAll("button")].find(el => el.textContent.trim() === label);
    assert.ok(match, "button: " + label);
    return match;
  };
  const gallery = () => query("dialog");
  const open = () => h.click(query(avatarSelector) || button(w.document, "記事と操作"));
  const close = () => h.click(button(gallery(), "閉じる"));
  function card(title) {
    const row = [...gallery().querySelectorAll("article")].find(el =>
      [...el.querySelectorAll("a")].some(link => link.textContent.trim() === title));
    assert.ok(row, "article card: " + title);
    assert.equal(row.closest("[hidden],[aria-hidden='true'],details:not([open])"), null);
    return row;
  }
  async function openHistory() {
    const summary = [...gallery().querySelectorAll("details:not([open]) > summary")].find(el => el.textContent.includes("履歴"));
    if (summary) await h.click(summary);
  }
  function radio(row, title) {
    const entry = [...row.querySelectorAll('input[type="radio"],[role="radio"]')].find(el =>
      [el.getAttribute("aria-label"), el.textContent, el.labels?.[0]?.textContent].some(name => name?.trim().startsWith(title)));
    assert.ok(entry, "magazine choice: " + title);
    return entry;
  }
  const writes = () => calls.filter(c => mutations.has(c.action));
  return { ...h, calls, writes, render, query, byText, gallery, button, card, open, close, openHistory, radio,
    tokenKey: INSIGHT_TOKEN_KEY, accountKey: ACTIVE_ACCOUNT_KEY };
}

test("only the owner’s existing avatar opens the gallery, which contains its default-OFF follow switch", async t => {
  const reads = [];
  const h = await fixture(t, { creator: actor, creatorName: "読者さん" }, undefined, {
    fetch: async (_url, init) => {
      reads.push(JSON.parse(init.body));
      return Response.json({ok:true,rows:[],hasNext:false});
    },
  });
  await h.render("");
  function assertProfileAvatar() {
    assert.equal(h.query("button"), null);
    assert.equal(h.query("a")?.href,profile(actor));
    assert.equal(h.query("a img")?.alt,"読者さんのアイコン");
  }
  assertProfileAvatar();
  h.w.localStorage.setItem(h.accountKey, "another_member");
  await h.render(); assertProfileAvatar();
  h.w.localStorage.setItem(h.accountKey, "ss_yr");
  await h.render();
  assert.equal(h.w.document.querySelectorAll("button").length,1);
  assert.equal(h.query("img")?.closest("button"),h.query(avatarSelector));
  assert.match(h.query(avatarSelector).getAttribute("aria-label"),/読者さん.*の記事と操作$/);
  assert.equal(h.query("img").closest("a"),null);
  assert.equal(h.query('[role="switch"]'), null);
  assert.deepEqual(h.calls, []);
  assert.deepEqual(reads, []);
  await h.open();
  assert.match(h.gallery().textContent, /読者さん/);
  assert.match(h.gallery().textContent, /@reader_one/);
  const follow = () => h.button(h.gallery(), "フォロー");
  const toggle = () => h.query('dialog [role="switch"]');
  assert.equal(toggle().getAttribute("aria-label"),"フォロー操作");
  assert.equal(toggle().getAttribute("aria-checked"), "false");
  assert.equal(follow().disabled, true);
  await h.click(follow()); assert.deepEqual(h.writes(), []);
  await h.click(toggle()); assert.equal(toggle().getAttribute("aria-checked"), "true");
  await h.click(follow()); assert.deepEqual(h.writes(), []);
  const confirm = () => h.query("dialog .insight-owner-follow-confirm");
  assert.equal(confirm().querySelector("legend").textContent, "本当にフォローしますか？");
  assert.match(confirm().textContent, /読者さん.*@reader_one/);
  await h.click(follow()); assert.deepEqual(h.writes(), []);
  const cancel = h.button(confirm(), "キャンセル");
  assert.equal(h.w.document.activeElement, cancel);
  await h.click(cancel);
  assert.equal(confirm(), null); assert.deepEqual(h.writes(), []);
  assert.equal(h.w.document.activeElement, follow());
  await h.click(follow()); await h.click(toggle());
  assert.equal(confirm(), null); assert.deepEqual(h.writes(), []);
  await h.click(toggle()); await h.click(follow());
  await h.click(h.button(confirm(),"フォローする"));
  assert.deepEqual(h.writes().map(r => [r.action, r.creator]), [["follow", actor]]);
  await React.act(async () => {
    h.w.localStorage.removeItem(h.tokenKey);
    h.w.dispatchEvent(new h.w.Event("mumei-insight-accounts"));
    await pause();
  });
  assert.equal(h.query("button"), null);
  assert.equal(h.gallery(), null);
  h.w.localStorage.setItem(h.tokenKey, verifiedToken);
  await h.render(); await h.open();
  assert.equal(toggle().getAttribute("aria-checked"), "false");
  assert.equal(follow().disabled, true);
});

test("an article-only entry offers its own card and repeated clicks cannot undo a like", async t => {
  const h = await fixture(t,{article:articleUrl(actor,ownArticle),articleTitle:"表示中の記事"},req=>({already:req.action==="like"}));
  await h.render(); await h.open();
  const card = h.card("表示中の記事"), like = h.button(card,"スキ");
  h.button(card,"マガジン追加");
  assert.equal(h.calls.some(c => c.action === "articles"), false);
  assert.deepEqual(h.writes(), []);
  await React.act(async () => { like.click(); like.click(); await pause(); });
  assert.deepEqual(h.writes().map(c=>[c.action,c.article]), [["like",ownArticle]]);
  assert.match(card.textContent,/スキ済み/);
  assert.equal(like.disabled, false);
  await h.click(like);
  assert.match(card.textContent,/スキを取り消しますか/);
  assert.equal(h.writes().length,1);
  await h.click(h.button(card,"キャンセル"));
  assert.equal(h.writes().length,1);
});

test("the first tap shows the selected creator's distinct thumbnail cards without writing", async t => {
  const image = "https://assets.st-note.com/img/1700000000000-owner-sample.jpg";
  const h=await fixture(t,{creator:profile(actor),creatorName:"読者さん",article:articleUrl(actor,received),articleTitle:"表示していた記事"}, undefined, {
    fetch:async (_url,init)=>{
      const body=JSON.parse(init.body);
      assert.equal(body.action,"favorite_articles"); assert.equal(body.creatorUrl,profile(actor));
      return Response.json({ok:true, creatorUrlname:actor, rows:[
        {key:ownArticle, title:"作者の新しい記事",url:articleUrl(actor,ownArticle),thumbnail:image},
        {key:received, title:"表示していた記事",url:articleUrl(actor,received)},
      ],hasNext:false});
    },
  });
  await h.render(); assert.deepEqual(h.calls, []);
  await h.open();
  assert.equal(h.gallery().querySelectorAll("article").length, 2);
  assert.equal(h.card("作者の新しい記事").querySelector("img")?.getAttribute("src"),image);
  const first=h.card("作者の新しい記事"), second=h.card("表示していた記事");
  h.button(first,"マガジン追加"); h.button(second,"マガジン追加");
  assert.deepEqual(h.writes(), []);
  await h.click(h.button(first,"スキ"));
  assert.deepEqual(h.writes().map(c=>[c.action,c.article]), [["like",ownArticle]]);
  assert.equal(h.button(second,"スキ").disabled, false);
});

test("an incoming like has the actor's articles in front and the received article under its own heading", async t => {
  const h=await fixture(t,{creator:actor,creatorName:"読者さん",article:articleUrl("ss_yr",received),articleTitle:"受け取ったスキの対象"},
    req=>req.action==="articles"?{articles:[{key:ownArticle,title:"読者さんの投稿"}]}:{});
  await h.render(); await h.open();
  assert.match(h.gallery().textContent,/読者さん/);
  assert.equal(h.card("読者さんの投稿").closest("details"), null);
  assert.ok(h.query("dialog details:not([open])"));
  await h.click(h.button(h.card("読者さんの投稿"),"スキ"));
  await h.openHistory();
  assert.ok(h.card("受け取ったスキの対象").closest("details[open]"));
  await h.click(h.button(h.card("受け取ったスキの対象"),"スキ"));
  assert.deepEqual(h.writes().map(c=>[c.action,c.article]), [["like",ownArticle],["like",received]]);
});

test("magazine choices and submit belong to the requested article and already-added choices require explicit removal", async t => {
  const posts=[{key:ownArticle,title:"一つ目の記事"},{key:received,title:"二つ目の記事"}];
  const h=await fixture(t,{creator:actor},req=>{
    if(req.action==="articles") return {articles:posts};
    if(req.action==="magazines") return {magazines:[{key:"md44444444444",title:"追加済み",added:true},{key:magazineKey,title:"読み返すマガジン",added:null}]};
    return {};
  });
  await h.render(); await h.open();
  const first=h.card(posts[0].title), second=h.card(posts[1].title);
  assert.equal(h.calls.some(c=>c.action==="magazines"),false);
  await h.click(h.button(second,"マガジン追加"));
  assert.equal(first.querySelector('input[type="radio"],[role="radio"]'),null);
  assert.equal(h.radio(second,"追加済み").disabled,false);
  assert.equal(h.radio(second,"追加済み").closest("label").querySelector(".insight-owner-lamp").dataset.state,"on");
  const submit=h.button(second,"このマガジンに追加");
  assert.equal(submit.disabled,true);
  await h.click(h.radio(second,"読み返すマガジン"));
  assert.deepEqual(h.writes(),[]);
  await h.click(submit);
  assert.deepEqual(h.calls.filter(c=>c.action==="magazines").map(c=>c.article),[received]);
  assert.deepEqual(h.writes().map(c=>[c.action,c.article,c.magazine]), [["add",received,magazineKey]]);
  assert.equal(h.button(second,"マガジン追加済み").querySelector(".insight-owner-lamp").dataset.state,"on");
});

test("a failed article lookup can be retried without a write",async t=>{
  let attempts=0;
  const h=await fixture(t,{creator:actor},req=>{
    if(req.action!=="articles")return {};
    if(++attempts===1)throw new Error("記事を取得できませんでした");
    return {articles:[{key:ownArticle,title:"復旧した記事"}]};
  });
  await h.render(); await h.open(); assert.match(h.gallery().textContent,/記事を取得できませんでした/);
  await h.click(h.button(h.gallery(),"再確認")); h.card("復旧した記事");
  assert.equal(attempts,2); assert.deepEqual(h.writes(),[]);
});

test("クリエイターを探すの検索結果から、該当した人の記事を選べる", async t => {
  const searches = [];
  async function socialFeed(_url, request) {
    const body = JSON.parse(request.body);
    if(body.action === "favorite_articles") return new Response("unavailable", {status:503});
    const { query } = body;
    searches.push(query);
    const rows = query === actor ? [{ person_key: actor, actor_url: profile(actor), actor_name: "検索した人", relation: "mutual" }] : [];
    return Response.json({ok:true, noteId:"ss_yr", rows, total:rows.length});
  }
  const h = await fixture(t, {}, req => req.action === "articles" ? { articles:[{key:ownArticle,title:"検索した人の記事"}] } : {}, {dependencies:{
    "./creator-avatar": { CreatorAvatar: mockAvatar },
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
  const avatar = row.querySelector(avatarSelector);
  assert.ok(avatar?.querySelector("img"));
  assert.match(avatar.getAttribute("aria-label"), /検索した人.*の記事と操作$/);
  assert.equal(row.querySelector("a")?.href, profile(actor));
  assert.match(row.querySelector("a").textContent, /プロフィール/);
  assert.equal(avatar.closest("a"),null);
  assert.equal([...row.querySelectorAll("button")].some(b=>b.textContent.trim()==="記事と操作"),false);
  assert.deepEqual(h.calls, []);
  await h.click(avatar);
  assert.equal(h.query("dialog select"),null);
  h.button(h.card("検索した人の記事"), "スキ");
  assert.deepEqual(h.calls.filter(c=>c.action==="articles").map(c=>c.creator),[actor]);
});

test("a retained article can be added even when the notification actor is no longer available", async t => {
  const h = await fixture(t, {creator:actor, article:articleUrl("ss_yr",received), articleTitle:"保存済みの記事"}, req => {
    if (req.action === "articles") throw new Error("投稿者の公開記事を確認できません");
    if (req.action === "magazines") return {magazines:[{key:magazineKey,title:"保存先"}]};
    return {};
  });
  await h.render(); await h.open();
  assert.match(h.gallery().textContent, /公開記事を確認できません/);
  await h.openHistory();
  const card=h.card("保存済みの記事");
  await h.click(h.button(card,"マガジン追加"));
  await h.click(h.radio(card,"保存先"));
  await h.click(h.button(card,"このマガジンに追加"));
  assert.deepEqual(h.writes().map(c=>[c.article,c.magazine]),[[received,magazineKey]]);
});

test("the public article list is still readable without a bridge, while writing a like requires the bridge", async t => {
  const reads = [];
  const h = await fixture(t, {creator:actor}, undefined, {fetch:async(url, init)=>{
    if(String(url).endsWith("/insight-member-history")) return Response.json({ok:true,rows:[{key:magazineKey,title:"保存済み共同マガジン",relation:"member"}]});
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
  await h.open(); await settle();
  h.card("公開記事の一覧");
  assert.doesNotMatch(h.query("dialog").textContent, /別人の記事|記事キー不一致/);
  assert.equal(h.writes().length,0);
  assert.equal(reads[0].body.action,"favorite_articles");
  assert.equal(reads[0].body.creatorUrl,profile(actor));
  assert.equal(reads[0].token,verifiedToken);
  const card=h.card("公開記事の一覧");
  const likeLink=card.querySelector('a[aria-label="noteでスキ"]');
  assert.equal(likeLink.href,profile("n")+"/"+ownArticle);
  assert.equal(likeLink.target,"_blank");
  assert.equal(likeLink.querySelector(".insight-owner-lamp").dataset.state,"unknown");
  await h.click(h.button(card,"マガジン追加"));
  const saved=h.radio(card,"保存済み共同マガジン");
  await h.click(saved);assert.equal(saved.checked,true);
  const official=card.querySelector('.insight-owner-magazines a');
  assert.match(official.textContent,/noteでマガジンを編集/);
  assert.equal(official.href,likeLink.href);
  assert.equal(saved.closest('label').querySelector(".insight-owner-lamp").dataset.state,"unknown");
  assert.doesNotMatch(card.textContent,/本人通知ツールを|インストール/);
  await h.click(h.query('[role="switch"]'));await h.click(h.button(h.gallery(),"フォロー"));
  const nativeFollow=h.query("dialog .insight-owner-follow-confirm a");
  assert.match(nativeFollow.textContent,/noteでフォロー/);
  assert.equal(nativeFollow.href,profile(actor));
  assert.deepEqual(h.writes(),[]);
  assert.equal(card.querySelector(".insight-owner-lamp[data-state=on]"),null);
});

test("historical Likes rows keep the correct actor even when the recorded article belongs to ss_yr", async t => {
  const rows = [
    {profileUrl:profile("past_profile"), actor_name:"旧プロフィール"},
    {url:profile("past_url"), actor_name:"旧URL"},
    {actor_url:articleUrl("ss_yr",received),actor_note_id:"verified_reader",actor_name:"旧欄に記事URL"},
  ].map((row,i)=>({...row,liker_key:"person"+i,article_key:received,article_title:"自分の記事",article_url:articleUrl("ss_yr",received),liked_at:"2026-12-01T12:00:00Z",confirmed:false}));
  const h = await fixture(t, {}, req=>req.action==="articles"?{articles:[{key:ownArticle,title:"この人の公開記事"}]}:{}, {
    globals:{requestAnimationFrame:()=>{}},
    dependencies:{"./creator-avatar":{CreatorAvatar:mockAvatar,creatorImage:()=>null},"./member-insight-magazines":{MemberInsightMagazines:()=>null},"./member-insight-dm":{MemberInsightDm:()=>null}},
    fetch:async(_url,init)=>{
      const body=JSON.parse(init.body||"{}");
      if(body.action==="favorite_articles")return new Response("unavailable",{status:503});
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
  const cards=[...h.w.document.querySelectorAll("article.miu-like")];
  assert.equal(cards.length,3);
  for(const [i,creator] of ["past_profile","past_url","verified_reader"].entries()){
    const row=cards[i], avatar=row.querySelector(avatarSelector);
    assert.ok(avatar?.querySelector("img"));
    assert.equal(row.querySelector(".miu-person a").href, profile(creator));
    assert.equal(avatar.closest("a"),null);
    await h.click(avatar);
    assert.equal(h.calls.filter(c=>c.action==="articles").at(-1)?.creator,creator);
    h.card("この人の公開記事");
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
  await h.render(); await h.open();
  let card=h.card(first.title);
  await h.click(h.button(card,"マガジン追加")); await h.click(h.radio(card,"保存先"));
  await h.click(h.button(h.gallery(),"次の記事を読み込む"));
  assert.deepEqual(h.calls.filter(c=>c.action==="articles").map(c=>c.page),[1,2]);
  assert.equal(h.gallery().querySelectorAll("article").length,2);
  card=h.card(first.title); h.card(second.title);
  assert.equal(h.calls.filter(c=>c.action==="magazines").length,1);
  assert.deepEqual(h.writes(),[]);
  await h.click(h.button(card,"このマガジンに追加"));
  assert.deepEqual(h.writes().map(c=>[c.article,c.magazine]),[[ownArticle,magazineKey]]);
});

test("changing accounts discards a late gallery read",async t=>{
  let finish;
  const h=await fixture(t,{creator:actor},req=>req.action==="articles"?new Promise(resolve=>{finish=resolve}):{});
  await h.render(); await h.open();
  assert.equal(typeof finish,"function");
  h.w.localStorage.setItem(h.accountKey,"another_member");
  await React.act(async()=>{
    h.w.dispatchEvent(new h.w.Event("mumei-insight-accounts"));
    finish({articles:[{key:ownArticle,title:"別ログインに表示してはいけない記事"}]}); await pause();
  });
  assert.equal(h.gallery(),null); assert.equal(h.query("button"),null);
  assert.deepEqual(h.writes(),[]);
});

test("closing a loading gallery and reopening it ignores the first article response", async t => {
  let firstReply;
  let reads = 0;
  const h = await fixture(t, { creator: actor }, req => {
    if (req.action !== "articles") return {};
    if (++reads === 1) return new Promise(resolve => { firstReply = resolve; });
    return { articles: [{ key: ownArticle, title: "開き直した一覧" }] };
  });
  await h.render(); await h.open();
  assert.equal(typeof firstReply, "function");
  await h.close(); assert.equal(h.gallery(), null);
  await h.open(); h.card("開き直した一覧");
  await React.act(async () => {
    firstReply({ articles: [{ key: received, title: "閉じた一覧の遅い応答" }] });
    await pause();
  });
  assert.doesNotMatch(h.gallery().textContent, /閉じた一覧の遅い応答/);
  h.button(h.card("開き直した一覧"), "スキ");
  assert.deepEqual(h.writes(), []);
});

test("owner avatar stays inside the same gallery while the saved session is being verified", async t => {
  let releaseFeed;
  const calls = [];
  const h = await sceneFixture(t, {fetch: async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body.action);
    return new Promise(resolve => { releaseFeed = () => resolve(Response.json({ok:true,rows:[
      {key:ownArticle,title:"選んだ人の記事",url:articleUrl(actor,ownArticle),thumbnail:"https://assets.st-note.com/cover.jpg"}
    ],hasNext:false})); });
  }});
  const {OwnerNoteActionProvider,OwnerNoteActions} = h.load("src/owner-note-actions.tsx");
  const {INSIGHT_TOKEN_KEY,ACTIVE_ACCOUNT_KEY} = h.load("src/insight-account-store.ts");
  h.w.localStorage.setItem(INSIGHT_TOKEN_KEY,verifiedToken);
  h.w.localStorage.setItem(ACTIVE_ACCOUNT_KEY,"ss_yr");
  const item = React.createElement(OwnerNoteActions,{creator:actor,article:received,articleThumbnail:"https://assets.st-note.com/received.jpg",fallbackHref:profile(actor)},React.createElement(mockAvatar,{name:"読者"}));
  const render = token => h.render(OwnerNoteActionProvider,{token,pendingOwnerToken:token?"":verifiedToken,children:item});
  const before = h.w.location.href;
  await render("");
  const avatar = h.w.document.querySelector(avatarSelector);
  assert.ok(avatar,"a known pending owner avatar must never become an external profile link");
  assert.equal(h.w.document.querySelector('a[href="'+profile(actor)+'"]'),null);
  await h.click(avatar);
  const gallery = h.w.document.querySelector("dialog[open]");
  assert.ok(gallery);
  assert.equal(gallery.querySelector("article, [role=switch], details"),null);
  assert.deepEqual(calls,[]);
  await render(verifiedToken);
  assert.equal(h.w.document.querySelector("dialog[open]"),gallery);
  assert.equal(gallery.querySelector("details"),null,"the received article must not flash as the gallery's only entry");
  assert.deepEqual(calls,["favorite_articles"]);
  await React.act(async()=>{releaseFeed();await pause();});
  assert.equal(h.w.document.querySelector("dialog[open]"),gallery);
  assert.match(gallery.querySelector("article").textContent,/選んだ人の記事/);
  assert.equal(h.w.location.href,before);
});

test("マガジンを押すとnote連携の応答を待たず本人の保存済み追加先を選べる", async t => {
  let resolveLive;
  const requests = [];
  const h = await fixture(t, {article:articleUrl(actor, ownArticle),articleTitle:"対象の記事"}, req => {
    if (req.action === "magazines") return new Promise(resolve => { resolveLive = resolve; });
    return {};
  }, {fetch: async (_url, init) => {
    const request = JSON.parse(init.body);
    if (request.action !== "magazines") return Response.json({ok:true,rows:[]});
    requests.push(request);
    assert.equal(init.headers["X-Insight-Token"],verifiedToken);
    return Response.json({ok:true,rows:[
      {key:magazineKey,relation:"member",title:"参加中の共同マガジン",meNoteId:"ss_yr"},
      {key:"m222222222222",relation:"member",title:"別アカウント",meNoteId:"elsewhere"},
      {key:"m333333333333",relation:"follower",title:"購読のみ",meNoteId:"ss_yr"}
    ]});
  }});
  await h.render();await h.open();
  const card=h.card("対象の記事");assert.equal(requests.length,0);
  await h.click(h.button(card,"マガジン追加"));
  assert.equal(requests.length,1);
  await h.click(h.radio(card,"参加中の共同マガジン"));
  assert.doesNotMatch(card.textContent,/別アカウント|購読のみ/);
  assert.deepEqual(h.writes(),[]);
  await React.act(async()=>{resolveLive({magazines:[{key:magazineKey,title:"参加中の共同マガジン",added:true}]});await pause();});
  assert.equal(h.radio(card,"参加中の共同マガジン").disabled,false);
  const remove=h.button(card,"このマガジンから外す");
  await h.click(remove);
  assert.match(card.textContent,/参加中の共同マガジンから外しますか/);
  await h.click(h.button(card,"キャンセル"));
  assert.deepEqual(h.writes(),[]);
});

test("existing reactions light up on gallery open; each confirmed undo targets its own note, magazine or creator",async t=>{
  let liked=true,following=true,added=true;
  const h=await fixture(t,{creator:actor},req=>{
    switch(req.action){
      case "articles": return {articles:[{key:ownArticle,title:"確認対象"}]};
      case "status": return {following,states:(req.articles||[]).map(key=>({key,liked,added}))};
      case "magazines": return {magazines:[{key:magazineKey,title:"共同マガジン",added}]};
      case "unlike": liked=false;break;
      case "remove": added=false;break;
      case "unfollow": following=false;break;
    }
    return {already:false,verified:true};
  },{peer:"insight-owner-bundled"});
  await h.render();await h.open();
  const gallery=h.gallery(),card=h.card("確認対象"),lamp=el=>el.querySelector(".insight-owner-lamp").dataset.state;
  assert.equal(lamp(h.button(card,"スキ済み")),"on");
  assert.equal(lamp(h.button(card,"マガジン追加済み")),"on");
  assert.equal(lamp(h.button(gallery,"フォロー中")),"on");
  assert.equal(h.button(gallery,"フォロー中").disabled,true);
  assert.deepEqual(h.writes(),[]);
  await h.click(h.button(card,"スキ済み"));
  await h.click(h.button(card,"キャンセル"));
  await h.click(h.button(card,"スキ済み"));
  assert.deepEqual(h.writes(),[]);
  await h.click(h.button(card,"スキを取り消す"));
  assert.equal(lamp(h.button(card,"スキ")),"off");

  await h.click(h.button(card,"マガジン追加済み"));
  const entry=h.radio(card,"共同マガジン");
  assert.equal(lamp(entry.closest("label")),"on");
  await h.click(entry);await h.click(h.button(card,"このマガジンから外す"));
  assert.match(card.textContent,/共同マガジンから外しますか/);
  assert.deepEqual(h.writes().map(r=>r.action),["unlike"]);
  await h.click(h.button(card,"外す"));
  assert.equal(lamp(h.button(card,"マガジン追加")),"off");

  await h.click(h.query('[role="switch"]'));await h.click(h.button(gallery,"フォロー中"));
  assert.match(gallery.textContent,/本当にフォローを解除しますか/);
  assert.deepEqual(h.writes().map(r=>r.action),["unlike","remove"]);
  await h.click(h.button(gallery,"キャンセル"));
  await h.click(h.button(gallery,"フォロー中"));await h.click(h.button(gallery,"フォローを解除"));
  assert.equal(lamp(h.button(gallery,"フォロー")),"off");
  assert.deepEqual(h.writes().map(r=>[r.type,r.action,r.article||r.creator,r.magazine]),[
    ["insight-owner-bundled-request","unlike",ownArticle,undefined],
    ["insight-owner-bundled-request","remove",ownArticle,magazineKey],
    ["insight-owner-bundled-request","unfollow",actor,undefined],
  ]);
});

test("a missing mutation receipt never lights a lamp or permits a blind retry",async t=>{
  const h=await fixture(t,{article:ownArticle,articleTitle:"結果待ち"},()=>({}),{explicitWrites:true});
  await h.render();await h.open();
  const card=h.card("結果待ち"),like=h.button(card,"スキ");
  await h.click(like);
  assert.equal(like.querySelector(".insight-owner-lamp").dataset.state,"unknown");
  assert.equal(like.disabled,true);
  const check=Array.from(card.querySelectorAll("a")).find(el=>el.textContent.includes("noteで状態を確認"));
  assert.equal(check.href,profile("n")+"/"+ownArticle);
  await h.click(like);
  assert.equal(h.writes().length,1);
});

test("a modern DOM-only bridge wins over an older message responder and sends exactly one write",async t=>{
  const h=await fixture(t,{article:articleUrl(actor,ownArticle),articleTitle:"DOMの記事"},()=>({}),{version:"1.2.0"});
  const document=h.w.document, peer="insight-owner-bundled", sent=[];
  document.addEventListener(peer+"-request",event=>{
    assert.equal(typeof event.detail,"string");
    const data=JSON.parse(event.detail);
    sent.push(data);
    const result=data.action==="probe"?{installed:true,version:"1.4.0"}:
      data.action==="status"?{states:[{key:ownArticle,liked:false,added:false}]}:{already:false,verified:true};
    const envelope={type:peer+"-response",id:data.id,ok:true,result};
    // Browsers can dispatch other frames' or old requests' replies first.
    document.dispatchEvent(new h.w.CustomEvent(peer+"-response",{detail:JSON.stringify({...envelope,id:"wrong"})}));
    document.dispatchEvent(new h.w.CustomEvent(peer+"-response",{detail:JSON.stringify(envelope)}));
  });
  await h.render();await h.open();
  const row=h.card("DOMの記事");
  assert.equal(h.button(row,"スキ").querySelector(".insight-owner-lamp").dataset.state,"off");
  await h.click(h.button(row,"スキ"));
  assert.equal(h.button(row,"スキ済み").querySelector(".insight-owner-lamp").dataset.state,"on");
  assert.deepEqual(h.writes(),[]);
  assert.deepEqual(sent.filter(r=>mutations.has(r.action)).map(r=>[r.action,r.article]),[["like",ownArticle]]);
});

test("a magazine row keeps its saved cover while live membership lights the correct existing and read-only entries",async t=>{
  const existing="m111111111111",locked="m222222222222", cover="https://assets.st-note.com/production/uploads/images/cover.jpg";
  const h=await fixture(t,{article:ownArticle,articleTitle:"対象"},req=>{
    if(req.action==="magazines") return {added:true,magazines:[
      {key:magazineKey,title:"追加先",added:false},
      {key:existing,title:"愛読マガジン",added:true},
      {key:locked,title:"閲覧マガジン",added:true,editable:false}
    ]};
    return {};
  },{fetch:async (_url,init)=>Response.json({ok:true,rows:JSON.parse(init.body).action==="magazines"
    ? [{key:existing,title:"愛読マガジン",coverImageUrl:cover,relation:"owner",meNoteId:"ss_yr"}]:[]})});
  await h.render();await h.open();
  const card=h.card("対象");
  await h.click(h.button(card,"マガジン追加"));
  const first=card.querySelector(".insight-owner-magazine-row");
  assert.equal(first.querySelector("input").value,existing);
  assert.equal(first.querySelector("img").getAttribute("src"),cover);
  assert.equal(first.querySelector(".insight-owner-lamp").dataset.state,"on");
  assert.equal(h.radio(card,"閲覧マガジン").disabled,true);
  const next=h.radio(card,"追加先");
  await h.click(next);
  assert.equal(next.closest("label").querySelector(".insight-owner-lamp").dataset.state,"off");
  assert.equal(h.button(card,"マガジン追加済み").querySelector("i").dataset.state,"on");
  assert.deepEqual(h.writes(),[]);
});

test("opening the Edge fallback catalog reads the exact article without applying a magazine",async t=>{
  const h=await fixture(t,{article:ownArticle,articleTitle:"対象"},req=>{
    if(req.action==="magazines") throw Object.assign(new Error("noteへの接続を確認"),{code:"NOTE_FIRST_PARTY_REQUIRED"});
    return {};
  });
  let request;
  const original=h.w.postMessage;
  h.w.open=()=>({opener:{},location:{replace(){}},close(){}});
  h.w.postMessage=(data,origin)=>{
    if(!data.type.endsWith("-handoff-start")) return original(data,origin);
    request=data.request;
    const event={type:data.type.replace(/-start$/,"-result"),id:data.id,ok:true,result:{
      article:ownArticle,added:true,magazines:[{key:magazineKey,title:"接続済みの一覧",added:true,editable:false,thumbnail:"https://assets.st-note.com/mag.jpg"}]
    }};
    h.w.dispatchEvent(new h.w.MessageEvent("message",{origin,source:h.w,data:event}));
  };
  await h.render();await h.open();
  const card=h.card("対象");await h.click(h.button(card,"マガジン追加"));
  await h.click(h.button(card,"noteで続ける"));
  assert.equal(request.action,"magazine-list");assert.equal(request.article,ownArticle);
  assert.equal(request.magazine,undefined);
  const row=h.radio(card,"接続済みの一覧").closest("label");
  assert.equal(row.querySelector(".insight-owner-lamp").dataset.state,"on");
  assert.equal(row.querySelector("img").getAttribute("src"),"https://assets.st-note.com/mag.jpg");
  assert.deepEqual(h.writes(),[]);
});

test("history cover from the same article is retained when the creator feed lacks a thumbnail",async t=>{
  const cover="https://assets.st-note.com/known-card.jpg";
  const h=await fixture(t,{creator:actor,article:articleUrl(actor,ownArticle),articleTitle:"記事",articleThumbnail:cover},undefined,{
    fetch:async (_url,init)=>{const body=JSON.parse(init.body);return Response.json({ok:true,rows:body.action==="favorite_articles"?
      [{key:ownArticle,url:articleUrl(actor,ownArticle),title:"記事"}]:[]})}});
  await h.render();await h.open();
  assert.equal(h.card("記事").querySelector("img")?.getAttribute("src"),cover);
});
