import test from "node:test";
import "./owner-patrol-like-hints.test.mjs";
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
const mutations = new Set(["like","unlike","add","remove","magazine-batch","follow","unfollow"]);
const avatarSelector = 'button.insight-owner-avatar-trigger';

function badge(checkbox) {
  return checkbox.closest("label").querySelector(".insight-owner-magazine-badge")?.textContent ?? null;
}

async function fixture(t, props, reply = () => ({}), options = {}) {
  const calls = [], jobs = new Map(), endpoint = "/insight-owner-actions";
  async function relay(url, init) {
    assert.equal(new URL(url).origin,"https://xxhaerjvrgmnadxjqetz.supabase.co");
    assert.equal(init.method,"POST");
    assert.equal(init.headers["X-Insight-Token"],verifiedToken);
    const {op,request,id,ids} = JSON.parse(init.body);
    if(op==="membership"){
      const {article,magazine,since}=JSON.parse(init.body);
      calls.push({op,action:"membership",article,magazine,since});
      return Response.json({ok:true,article,magazine,...await options.membership?.({article,magazine,since})});
    }
    if (op === "job" || op === "jobs") {
      const values=(op === "job" ? [id] : ids).map(key=>options.job?.(jobs.get(key)) ?? jobs.get(key));
      const error=values.find(value=>value instanceof Response);
      if (error) return error;
      return Response.json(op === "job" ? {ok:true,...values[0]} : {ok:true,jobs:values.filter(Boolean)});
    }
    if (op === "archive") return Response.json({ok:true,result:await options.archive?.(request) ?? null});
    assert.ok(op === "read" || op === "enqueue");
    calls.push({...request,op,id});
    if (op === "read") {
      const result = await reply(request,op);
      if (request.action === "articles" && !Array.isArray(result?.articles)) return Response.json({ok:true,result:null});
      if (request.action === "status" && !result?.states && typeof result?.following !== "boolean") {
        return Response.json({ok:true,result:{following:false,states:(request.articles || []).map(key=>({key,liked:false,added:false}))}});
      }
      return Response.json({ok:true,result:result ?? null,updatedAt:options.updatedAt?.(request)});
    }
    let result = await reply(request,op);
    if ((!result || !Object.keys(result).length) && !options.explicitWrites && mutations.has(request.action)) {
      result = request.action === "magazine-batch" ? {changes:request.changes.map(change=>({...change,verified:true}))} : {already:false,verified:true};
    }
    const job = {ok:true,id,status:result?.pending ? "queued" : "done",result:result || {}};
    jobs.set(id,job);
    return Response.json(job);
  }
  const deps = {...options.dependencies};
  const existing = deps["./insight-view-lifecycle"];
  if (existing) deps["./insight-view-lifecycle"] = {...existing,fetchInsightResource:(url, init, ...rest) =>
    String(url).endsWith(endpoint) ? relay(url,init) : existing.fetchInsightResource(url,init,...rest)};
  const h = await sceneFixture(t, {...options,dependencies:deps,fetch:(url,init)=>{
    assert.notEqual(new URL(url).hostname,"note.com","the cloud gallery must never request note");
    if (String(url).endsWith(endpoint)) return relay(url,init);
    return options.fetch ? options.fetch(url,init) : Response.json({ok:true,rows:[]});
  }});
  const { OwnerNoteActions, OwnerNoteActionProvider } = h.load("src/owner-note-actions.tsx");
  const { INSIGHT_TOKEN_KEY, ACTIVE_ACCOUNT_KEY } = h.load("src/insight-account-store.ts");
  const { w } = h;
  w.IntersectionObserver = class {
    constructor(notify) { this.notify=notify; this.active=true; }
    observe(el) {
      Promise.resolve().then(()=>{ if(this.active) this.notify([{target:el,isIntersecting:!el.closest("details:not([open])")}]); });
    }
    disconnect() { this.active=false; }
  };
  w.localStorage.setItem(INSIGHT_TOKEN_KEY, verifiedToken);
  w.localStorage.setItem(ACTIVE_ACCOUNT_KEY, "ss_yr");
  if (!options.patrol) w.localStorage.setItem("insight-owner-patrol-classic","1");
  w.open = () => { throw new Error("the cloud gallery must stay inside INSIGHT"); };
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
      el.querySelector(".insight-owner-article-title")?.textContent.trim() === title);
    assert.ok(row, "article card: " + title);
    assert.equal(row.closest("[hidden],[aria-hidden='true'],details:not([open])"), null);
    return row;
  }
  async function openHistory() {
    const summary = [...gallery().querySelectorAll("details:not([open]) > summary")].find(el => el.textContent.includes("履歴"));
    if (summary) await h.click(summary);
  }
  function checkbox(row, title) {
    const entry = [...row.querySelectorAll('input[type="checkbox"],[role="checkbox"]')].find(el =>
      [el.getAttribute("aria-label"), el.textContent, el.labels?.[0]?.textContent].some(name => name?.trim().startsWith(title)));
    assert.ok(entry, "magazine choice: " + title);
    return entry;
  }
  const writes = () => calls.filter(c => mutations.has(c.action));
  return { ...h, calls, writes, render, query, byText, gallery, button, card, open, close, openHistory, checkbox,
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
  h.button(card,"マガジン一覧");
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
  h.button(first,"マガジン一覧"); h.button(second,"マガジン一覧");
  assert.deepEqual(h.writes(), []);
  await h.click(h.button(first,"スキ"));
  assert.deepEqual(h.writes().map(c=>[c.action,c.article]), [["like",ownArticle]]);
  assert.equal(h.button(second,"スキ").disabled, false);
});

test("article title and thumbnail expand the saved details inside INSIGHT and retain the real author permalink", async t => {
  const h = await fixture(t, {creator:actor, article:articleUrl("ss_yr",received), articleTitle:"通知対象の記事"}, undefined, {
    fetch:async (_url,init) => {
      if (JSON.parse(init.body).action === "favorite_articles") return Response.json({ok:true,creatorUrlname:actor,
        rows:[{key:ownArticle, title:"取得済みの記事", url:articleUrl(actor,ownArticle)+"?preview=1", excerpt:"保存された紹介文"}]});
      return Response.json({ok:true,rows:[]});
    }
  });
  await h.render(); await h.open();
  const card = h.card("取得済みの記事"), summary = card.querySelector(".insight-owner-article-details > summary");
  const before = h.w.location.href;
  assert.ok(summary.contains(card.querySelector(".insight-owner-cover")));
  assert.equal(summary.querySelector("a"),null);
  await h.click(summary);
  assert.equal(summary.parentElement.open,true);
  assert.equal(card.querySelector(".insight-owner-article-info p").textContent,"保存された紹介文");
  assert.equal(card.querySelector(".insight-owner-article-info a").href,articleUrl(actor,ownArticle));
  await h.openHistory();
  const history = h.card("通知対象の記事");
  await h.click(history.querySelector(".insight-owner-article-details > summary"));
  assert.equal(history.querySelector(".insight-owner-article-info a").href,articleUrl("ss_yr",received));
  assert.equal(h.w.location.href,before);
  assert.deepEqual(h.writes(),[]);
});

test("a legacy article key keeps its actions but never guesses a note link or its author", async t => {
  const h=await fixture(t,{article:received,articleTitle:"旧形式の記事"});
  await h.render(); await h.open();
  const card=h.card("旧形式の記事"), heading=card.querySelector(".insight-owner-article-details");
  await h.click(heading.querySelector("summary"));
  assert.ok(heading.open);
  assert.equal(heading.querySelector("a"),null);
  assert.ok(heading.textContent.includes(received));
  h.button(card,"スキ"); h.button(card,"マガジン一覧");
});

test("a cloud gallery uses all archived pages when the current public feed is unavailable", async t => {
  const archived=[],publicReads=[];
  const post = (key,title) => ({key,title,url:articleUrl(actor,key),author:actor});
  const h=await fixture(t,{creator:actor},undefined,{
    archive:async req => {
      archived.push([req.creator,req.page]);
      return {source:"archive",archived:true,total:25,articles:req.page===1?[post(ownArticle,"保存済みの先頭")]:[post(received,"保存済みの次頁")],hasMore:req.page===1};
    },
    fetch:async (url,init) => {
      if (!String(url).endsWith("/insight-member-extras")) return Response.json({ok:true,rows:[]});
      publicReads.push(JSON.parse(init.body).page);
      return new Response("",{status:503});
    }
  });
  await h.render(); await h.open();
  h.card("保存済みの先頭");
  await h.click(h.button(h.gallery(),"次の記事を読み込む"));
  h.card("保存済みの先頭"); h.card("保存済みの次頁");
  assert.deepEqual(archived,[[actor,1],[actor,2]]);
  assert.deepEqual(publicReads,[1]);
  assert.deepEqual(h.calls.filter(c=>c.op==="read" && c.action==="articles").map(c=>c.page),[1]);
  assert.deepEqual(h.writes(),[]);
});

test("the current public feed takes priority over archived data", async t=>{
  let archives=0;
  const h=await fixture(t,{creator:actor},undefined,{
    archive:async () => { archives++; return {articles:[{key:received,title:"古いアーカイブ"}]}; },
    fetch:async (url) => Response.json({ok:true,rows:String(url).endsWith("/insight-member-extras")?
      [{key:ownArticle,title:"いまの公開記事",url:articleUrl(actor,ownArticle)}]:[],hasNext:false})
  });
  await h.render();await h.open();h.card("いまの公開記事");
  assert.doesNotMatch(h.gallery().textContent,/古いアーカイブ/);
  assert.equal(archives,0);
});

test("an incoming like has the actor's articles in front and the received article under its own heading", async t => {
  const h=await fixture(t,{creator:actor,creatorName:"読者さん",article:articleUrl("ss_yr",received),articleTitle:"受け取ったスキの対象"},
    req=>req.action==="articles"?{articles:[{key:ownArticle,title:"読者さんの投稿"}]}:req.action==="status"?{states:(req.articles||[]).map(key=>({key,liked:false}))}:{});
  await h.render(); await h.open();
  assert.match(h.gallery().textContent,/読者さん/);
  assert.equal(h.card("読者さんの投稿").closest("details"), null);
  assert.ok(h.query("dialog details:not([open])"));
  await h.click(h.button(h.card("読者さんの投稿"),"スキ"));
  await h.openHistory();
  assert.ok(h.card("受け取ったスキの対象").closest("details[open]"));
  const historical=h.card("受け取ったスキの対象");
  if (historical.textContent.includes("スキ状態を確認")) await h.click(h.button(historical,"スキ状態を確認"));
  assert.deepEqual(h.writes().map(c=>c.article),[ownArticle]);
  await h.click(h.button(historical,"スキ"));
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
  await h.click(h.button(second,"マガジン一覧"));
  assert.equal(first.querySelector('input[type="checkbox"],[role="checkbox"]'),null);
  assert.equal(h.checkbox(second,"追加済み").disabled,false);
  assert.equal(badge(h.checkbox(second,"追加済み")),"追加済み");
  const submit=h.button(second,"このマガジンに追加");
  assert.equal(submit.disabled,true);
  await h.click(h.checkbox(second,"読み返すマガジン"));
  assert.deepEqual(h.writes(),[]);
  await h.click(submit);
  assert.deepEqual(h.calls.filter(c=>c.action==="magazines").map(c=>c.article),[received]);
  assert.deepEqual(h.writes().map(c=>[c.action,c.article,c.changes]), [["magazine-batch",received,[{magazine:magazineKey,added:true}]]]);
  assert.equal(badge(h.checkbox(second,"読み返すマガジン")),"追加済み");
});

test("a shared list renders before article checks and gives each article only its own confirmed badges",async t=>{
  const posts=[{key:ownArticle,title:"最初の記事"},{key:received,title:"別の記事"}];
  const magazine={key:magazineKey,title:"いつものマガジン",owned:true};
  const releases=new Map();
  const h=await fixture(t,{creator:actor},req=>{
    if(req.action==="articles") return {articles:posts};
    if(req.action==="catalog") return {magazines:[magazine]};
    if(req.action==="magazines") return new Promise(resolve=>releases.set(req.article,resolve));
    return {};
  });
  await h.render();await h.open();
  const first=h.card(posts[0].title),second=h.card(posts[1].title);
  assert.deepEqual(h.calls.filter(q=>q.action==="catalog" || q.action==="magazines"),[]);
  for(const card of [first,second]) {
    await h.click(h.button(card,"マガジン一覧"));
    assert.equal(badge(h.checkbox(card,magazine.title)),null);
  }
  assert.deepEqual([...releases.keys()],[ownArticle,received]);
  assert.equal(h.calls.filter(q=>q.action==="catalog").length,1);
  await React.act(async()=>{releases.get(ownArticle)({magazines:[{...magazine,added:true}]});await pause();});
  assert.equal(badge(h.checkbox(first,magazine.title)),"追加済み");
  assert.equal(badge(h.checkbox(second,magazine.title)),null);
  await React.act(async()=>{releases.get(received)({magazines:[{...magazine,added:false}]});await pause();});
  assert.equal(badge(h.checkbox(second,magazine.title)),null);
  assert.equal(badge(h.checkbox(first,magazine.title)),"追加済み");
  await h.close();await h.open();
  const reopened=h.card(posts[0].title);
  await h.click(h.button(reopened,"マガジン一覧"));
  assert.equal(badge(h.checkbox(reopened,magazine.title)),"追加済み");
  assert.equal(h.calls.filter(q=>q.action==="catalog").length,1);
  assert.deepEqual(h.writes(),[]);
});

test("a failed article lookup can be retried without a write",async t=>{
  let unavailable=true;
  const h=await fixture(t,{creator:actor},req=>{
    if(req.action!=="articles")return {};
    if(unavailable)throw new Error("記事を取得できませんでした");
    return {articles:[{key:ownArticle,title:"復旧した記事"}]};
  });
  await h.render(); await h.open(); assert.match(h.gallery().textContent,/記事を取得できませんでした/);
  unavailable=false;
  await h.click(h.button(h.gallery(),"再確認")); h.card("復旧した記事");
  assert.deepEqual(h.writes(),[]);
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
  await h.click(h.button(card,"マガジン一覧"));
  await h.click(h.checkbox(card,"保存先"));
  await h.click(h.button(card,"このマガジンに追加"));
  assert.deepEqual(h.writes().map(c=>[c.article,c.changes]),[[received,[{magazine:magazineKey,added:true}]]]);
});

test("the authenticated cloud gallery reads the right creator and submits a like and confirmed follow without a local note bridge", async t => {
  const reads = [];
  const h = await fixture(t, {creator:actor}, undefined, {fetch:async(url, init)=>{
    if(!String(url).endsWith("/insight-member-extras")) return Response.json({ok:true,rows:[]});
    const body = JSON.parse(init.body);
    reads.push({body,token:init.headers["X-Insight-Token"]});
    return Response.json({ok:true,rows:[
      {key:ownArticle,title:"公開記事の一覧",url:articleUrl(actor,ownArticle)},
      {key:received,title:"別人の記事",url:articleUrl("different_person",received)},
      {key:received,title:"記事キー不一致",url:articleUrl(actor,ownArticle)},
    ],hasNext:false});
  }});
  await h.render(); assert.equal(reads.length,0);
  await h.open();
  const card=h.card("公開記事の一覧");
  assert.doesNotMatch(h.gallery().textContent,/別人の記事|記事キー不一致|noteでフォロー|noteで状態を確認/);
  assert.equal(reads[0].body.action,"favorite_articles");
  assert.equal(reads[0].body.creatorUrl,profile(actor));
  assert.equal(reads[0].token,verifiedToken);
  assert.deepEqual(h.writes(),[]);
  await h.click(h.button(card,"スキ"));
  assert.equal(h.button(card,"スキ済み").querySelector("i").dataset.state,"on");
  await h.click(h.query('[role="switch"]')); await h.click(h.button(h.gallery(),"フォロー"));
  assert.equal(h.writes().length,1,"asking for confirmation cannot enqueue a follow");
  await h.click(h.button(h.gallery(),"フォローする"));
  assert.deepEqual(h.writes().map(r=>[r.op,r.action,r.article || r.creator]),[["enqueue","like",ownArticle],["enqueue","follow",actor]]);
  assert.equal(h.writes()[1].confirmed,true);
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
  await h.click(h.button(card,"マガジン一覧")); await h.click(h.checkbox(card,"保存先"));
  await h.click(h.button(h.gallery(),"次の記事を読み込む"));
  assert.deepEqual(h.calls.filter(c=>c.action==="articles").map(c=>c.page),[1,2]);
  assert.equal(h.gallery().querySelectorAll("article").length,2);
  card=h.card(first.title); h.card(second.title);
  assert.equal(h.calls.filter(c=>c.action==="magazines").length,1);
  assert.deepEqual(h.writes(),[]);
  await h.click(h.button(card,"このマガジンに追加"));
  assert.deepEqual(h.writes().map(c=>[c.article,c.changes]),[[ownArticle,[{magazine:magazineKey,added:true}]]]);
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
  const h = await sceneFixture(t, {fetch: async (url, init) => {
    assert.ok(String(url).endsWith("/insight-owner-actions"));
    assert.equal(init.headers["X-Insight-Token"],verifiedToken);
    const {op,request} = JSON.parse(init.body);
    calls.push(request.action);
    assert.equal(op,"read");
    if (request.action === "catalog") return Response.json({ok:true,result:{magazines:[{key:magazineKey,title:"保存先",owned:true}]}});
    if (request.action === "status") return Response.json({ok:true,result:{following:false,states:(request.articles || []).map(key=>({key,liked:false,added:false}))}});
    return new Promise(resolve => { releaseFeed = () => resolve(Response.json({ok:true,result:{articles:[
      {key:ownArticle,title:"選んだ人の記事",url:articleUrl(actor,ownArticle),thumbnail:"https://assets.st-note.com/cover.jpg"}
    ],hasMore:false}})); });
  }});
  const {OwnerNoteActionProvider,OwnerNoteActions} = h.load("src/owner-note-actions.tsx");
  const {INSIGHT_TOKEN_KEY,ACTIVE_ACCOUNT_KEY} = h.load("src/insight-account-store.ts");
  h.w.localStorage.setItem(INSIGHT_TOKEN_KEY,verifiedToken);
  h.w.localStorage.setItem(ACTIVE_ACCOUNT_KEY,"ss_yr");
  h.w.localStorage.setItem("insight-owner-patrol-classic","1");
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
  assert.deepEqual([...calls].sort(),["articles","status"]);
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
  assert.deepEqual(h.calls.filter(q=>q.action==="catalog" || q.action==="magazines"),[]);
  await h.click(h.button(card,"マガジン一覧"));
  assert.equal(requests.length,1);
  await h.click(h.checkbox(card,"参加中の共同マガジン"));
  assert.doesNotMatch(card.textContent,/別アカウント|購読のみ/);
  assert.deepEqual(h.writes(),[]);
  await React.act(async()=>{resolveLive({magazines:[{key:magazineKey,title:"参加中の共同マガジン",added:true}]});await pause();});
  assert.equal(h.checkbox(card,"参加中の共同マガジン").disabled,false);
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
      case "magazine-batch": added=req.changes[0].added;return {changes:req.changes.map(c=>({...c,verified:true})),added};
      case "unfollow": following=false;break;
    }
    return {already:false,verified:true};
  },{peer:"insight-owner-bundled"});
  await h.render();await h.open();
  const gallery=h.gallery(),card=h.card("確認対象"),lamp=el=>el.querySelector(".insight-owner-lamp").dataset.state;
  assert.equal(lamp(h.button(card,"スキ済み")),"on");
  assert.equal(lamp(h.button(card,"マガジン一覧")),"on");
  assert.equal(lamp(h.button(gallery,"フォロー中")),"on");
  assert.equal(h.button(gallery,"フォロー中").disabled,true);
  assert.deepEqual(h.writes(),[]);
  await h.click(h.button(card,"スキ済み"));
  await h.click(h.button(card,"キャンセル"));
  await h.click(h.button(card,"スキ済み"));
  assert.deepEqual(h.writes(),[]);
  await h.click(h.button(card,"スキを取り消す"));
  assert.equal(lamp(h.button(card,"スキ")),"off");

  await h.click(h.button(card,"マガジン一覧"));
  const entry=h.checkbox(card,"共同マガジン");
  assert.equal(badge(entry),"追加済み");
  await h.click(entry);await h.click(h.button(card,"このマガジンから外す"));
  assert.match(card.textContent,/共同マガジンから外しますか/);
  assert.deepEqual(h.writes().map(r=>r.action),["unlike"]);
  await h.click(h.button(card,"外す"));
  assert.equal(badge(entry),null);

  await h.click(h.query('[role="switch"]'));await h.click(h.button(gallery,"フォロー中"));
  assert.match(gallery.textContent,/本当にフォローを解除しますか/);
  assert.deepEqual(h.writes().map(r=>r.action),["unlike","magazine-batch"]);
  await h.click(h.button(gallery,"キャンセル"));
  await h.click(h.button(gallery,"フォロー中"));await h.click(h.button(gallery,"フォローを解除"));
  assert.equal(lamp(h.button(gallery,"フォロー")),"off");
  assert.deepEqual(h.writes().map(r=>[r.action,r.article||r.creator,r.changes]),[
    ["unlike",ownArticle,undefined],
    ["magazine-batch",ownArticle,[{magazine:magazineKey,added:false}]],
    ["unfollow",actor,undefined],
  ]);
});

test("a missing mutation receipt never lights a lamp or permits a blind retry",async t=>{
  let explicitCheck=false;
  const h=await fixture(t,{article:ownArticle,articleTitle:"結果待ち"},(q,op)=>
    explicitCheck && q.action==="status" && op==="enqueue" ? {states:[{key:ownArticle,liked:false}]} : {},{explicitWrites:true});
  await h.render();await h.open();
  const card=h.card("結果待ち"),like=h.button(card,"スキ");
  await h.click(like);
  // OFF was known before the write. An absent receipt cannot prove it is still OFF.
  assert.equal(like.querySelector(".insight-owner-lamp").dataset.state,"unknown");
  assert.equal(card.querySelector(".insight-like-state").textContent,"未確認");
  assert.equal(like.getAttribute("aria-pressed"),"mixed");
  assert.equal(like.disabled,true);
  assert.ok(h.button(card,"状態を再確認"));
  assert.equal(card.querySelector('.insight-owner-card-actions a'),null);
  await h.click(like);
  assert.equal(h.writes().length,1);
  explicitCheck=true;
  await h.click(h.button(card,"状態を再確認"));
  assert.equal(card.querySelector(".insight-like-state").textContent,"未スキ");
  assert.equal(like.getAttribute("aria-pressed"),"false");
  assert.equal(h.writes().length,1);
});

test("an unrelated extension response cannot override the saved state or duplicate an INSIGHT write",async t=>{
  const h=await fixture(t,{article:articleUrl(actor,ownArticle),articleTitle:"保存済みの記事"});
  const sent=[];
  h.w.document.addEventListener("insight-owner-bundled-request",event=>sent.push(event));
  await h.render();await h.open();
  const row=h.card("保存済みの記事");
  h.w.document.dispatchEvent(new h.w.CustomEvent("insight-owner-bundled-response",{detail:JSON.stringify({
    id:"unrelated",ok:true,result:{states:[{key:ownArticle,liked:true}]}
  })}));
  assert.equal(h.button(row,"スキ").querySelector(".insight-owner-lamp").dataset.state,"off");
  await h.click(h.button(row,"スキ"));
  assert.equal(h.button(row,"スキ済み").querySelector(".insight-owner-lamp").dataset.state,"on");
  assert.equal(sent.length,0);
  assert.deepEqual(h.writes().map(req=>[req.op,req.action,req.article]),[["enqueue","like",ownArticle]]);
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
  await h.click(h.button(card,"マガジン一覧"));
  const first=card.querySelector(".insight-owner-magazine-row");
  assert.equal(first.querySelector("input").value,existing);
  assert.equal(first.querySelector("img").getAttribute("src"),cover);
  assert.equal(badge(first.querySelector("input")),"追加済み");
  assert.equal(h.checkbox(card,"閲覧マガジン").disabled,true);
  const next=h.checkbox(card,"追加先");
  await h.click(next);
  assert.equal(badge(next),null);
  assert.equal(h.button(card,"マガジン一覧").querySelector(".insight-owner-lamp"),null);
  assert.deepEqual(h.writes(),[]);
});

test("owned magazines retain their source order and filtered selections submit once with verified per-magazine results",async t=>{
  const first="m111111111111",second="m222222222222",third="m333333333333";
  const states = new Map([[first,false],[second,false],[third,true]]);
  let attempts = 0;
  const h = await fixture(t,{article:ownArticle,articleTitle:"一括変更"},req=>{
    if(req.action === "magazines") return {added:true,magazines:[
      {key:third,title:"参加中",owned:false,added:true},
      {key:second,title:"所有その二",owned:true,added:false},
      {key:first,title:"所有その一",owned:true,added:false},
      ...Array.from({length:5},(_,i)=>({key:"m44444444444"+i,title:"その他"+i,added:false}))
    ]};
    if(req.action !== "magazine-batch") return {};
    ++attempts;
    return {changes:req.changes.map(c=>{
      if(c.magazine===first && attempts===1) return {...c,verified:false,error:"権限を確認できませんでした"};
      states.set(c.magazine,c.added);return {...c,verified:true};
    }),added:[...states.values()].some(Boolean)};
  });
  h.w.open=()=>assert.fail("the picker must stay inside INSIGHT");
  await h.render();await h.open();
  const card=h.card("一括変更");
  await h.click(h.button(card,"マガジン一覧"));
  assert.deepEqual([...card.querySelectorAll("label input")].slice(0,3).map(el=>el.value),[second,first,third]);
  assert.equal(card.querySelector(".insight-owner-magazine-list h3").textContent,"所有マガジン");
  await h.click(h.checkbox(card,"所有その二"));await h.click(h.checkbox(card,"所有その一"));
  const search=card.querySelector('input[type="search"]');
  await h.change(search,"参加");
  await h.click(h.checkbox(card,"参加中"));
  await h.click(h.button(card,"追加2件・解除1件を反映"));
  assert.equal(h.writes().length,0);
  await h.click(h.button(card,"変更を反映"));
  assert.deepEqual(h.writes().map(r=>[r.action,r.article,r.changes]),[["magazine-batch",ownArticle,[
    {magazine:second,added:true},{magazine:first,added:true},{magazine:third,added:false}]]]);
  await h.change(search,"");
  assert.match(card.textContent,/2件反映済み・1件失敗/);
  const failed=h.checkbox(card,"所有その一"),succeeded=h.checkbox(card,"所有その二");
  assert.equal(failed.checked,true);assert.match(failed.closest("label").textContent,/権限を確認/);
  assert.equal(succeeded.checked,false);assert.equal(badge(succeeded),"追加済み");
  assert.equal(badge(h.checkbox(card,"参加中")),null);
  await h.click(h.button(card,"このマガジンに追加"));
  assert.deepEqual(h.writes().at(-1).changes,[{magazine:first,added:true}]);
  assert.equal(failed.checked,false);
});

test("a saved selection can finish before a slow catalog without losing its confirmed membership", async t=>{
  let resolveCatalog;
  const h=await fixture(t,{article:ownArticle,articleTitle:"先に反映"}, req=>{
    if(req.action==="magazines") return new Promise(resolve=>{resolveCatalog=resolve});
    if(req.action==="magazine-batch") return {changes:req.changes.map(c=>({...c,verified:true})),added:true};
    return {};
  },{fetch:async(url)=>Response.json({ok:true,rows:String(url).endsWith("insight-member-history")
    ? [{key:magazineKey,relation:"owner",meNoteId:"ss_yr",title:"保存済み一覧"}] : []})});
  await h.render();await h.open();const card=h.card("先に反映");
  await h.click(h.button(card,"マガジン一覧"));await h.click(h.checkbox(card,"保存済み一覧"));
  await h.click(h.button(card,"このマガジンに追加"));
  await React.act(async()=>{resolveCatalog({magazines:[{key:magazineKey,title:"保存済み一覧",added:false}],added:false});await pause()});
  assert.equal(badge(h.checkbox(card,"保存済み一覧")),"追加済み");
  assert.equal(h.button(card,"マガジン一覧").querySelector(".insight-owner-lamp"),null);
});

test("an unverified batch can recheck memberships from INSIGHT before any retry",async t=>{
  let reads=0,targeted=0;
  const h=await fixture(t,{article:ownArticle,articleTitle:"要再確認"},req=>{
    if(req.action==="magazines") return {magazines:[{key:magazineKey,title:"再確認用",added:++reads>1}]};
    return {};
  },{explicitWrites:true,membership:()=>++targeted>1?{added:true,observedAt:Date.now()}:{}});
  await h.render();await h.open();const card=h.card("要再確認");
  await h.click(h.button(card,"マガジン一覧"));const entry=h.checkbox(card,"再確認用");
  await h.click(entry);await h.click(h.button(card,"このマガジンに追加"));
  assert.equal(entry.disabled,true);assert.match(card.textContent,/1件要確認/);
  await h.click(h.button(card,"追加状況を再確認"));
  assert.equal(entry.disabled,false);assert.equal(entry.checked,false);
  assert.equal(badge(entry),"追加済み");
  assert.equal(reads,1);
  const checks=h.calls.filter(r=>r.op==="membership");
  assert.deepEqual(checks.map(r=>[r.article,r.magazine]),Array(2).fill([ownArticle,magazineKey]));
  assert.equal(h.writes().length,1);
});

test("a failed queued catalog read leaves waiting and retries inside the open picker",async t=>{
  let reads=0, report;
  const polled=new Promise(resolve=>{report=resolve});
  const h=await fixture(t,{article:ownArticle,articleTitle:"追加先の再読込"},req=>{
    if (req.action!=="magazines") return {};
    switch (++reads) {
      case 1: return null;
      case 2: return {pending:true};
      default: return {magazines:[{key:magazineKey,title:"再取得したマガジン",added:false}]};
    }
  },{job(job){report();return {...job,status:"failed",error:"連携端末で一覧を取得できませんでした。"};}});
  await h.render();await h.open();const card=h.card("追加先の再読込");
  await h.click(h.button(card,"マガジン一覧"));
  assert.match(card.textContent,/一覧を待っています/);
  await React.act(async()=>{await polled;await pause();});
  assert.doesNotMatch(card.textContent,/一覧を待っています/);
  assert.match(card.textContent,/連携端末で一覧を取得できませんでした/);
  await h.click(h.button(card,"追加状況を再確認"));
  assert.equal(h.checkbox(card,"再取得したマガジン").disabled,false);
  assert.doesNotMatch(card.textContent,/連携端末で一覧を取得できませんでした/);
  assert.equal(h.writes().length,0);
});

test("queued magazine changes remain pending until the matching INSIGHT receipt arrives",async t=>{
  const h=await fixture(t,{article:ownArticle,articleTitle:"待機中"},req=>{
    if(req.action==="magazines")return {magazines:[{key:magazineKey,title:"保存先",added:false}]};
    if(req.action==="magazine-batch")return {pending:true};
    return {};
  },{job:job=>({...job,status:"done",result:{added:true,changes:[{magazine:magazineKey,added:true,verified:true}]}})});
  await h.render();await h.open();const card=h.card("待機中");
  await h.click(h.button(card,"マガジン一覧"));const row=h.checkbox(card,"保存先");
  await h.click(row);await h.click(h.button(card,"このマガジンに追加"));
  assert.equal(row.disabled,true);assert.equal(badge(row),null);
  const changes=[{magazine:magazineKey,added:true}];
  const report=async article=>React.act(async()=>{
    h.w.dispatchEvent(new h.w.CustomEvent("insight-owner-sync",{detail:{action:"magazine-batch",article,changes,result:{
      changes:changes.map(c=>({...c,verified:true})),added:true}}}));
    await pause();
  });
  await report(received);assert.equal(row.disabled,true);
  assert.match(row.closest("label").textContent,/追加・同期中/);
  await React.act(async()=>{
    h.w.document.dispatchEvent(new h.w.CustomEvent("insight-owner-job-updated",{detail:JSON.stringify({id:h.writes()[0].id})}));
    await pause();
  });
  assert.equal(row.disabled,false);
  assert.equal(badge(row),"追加済み");
  assert.equal(row.checked,false);assert.equal(h.writes().length,1);
});

test("a terminal partial batch clears waiting and keeps only the unverified magazine locked for a readback",async t=>{
  const other="m111111111111";
  const changes=[{magazine:magazineKey,added:true},{magazine:other,added:true}];
  let reads=0,targeted=0;
  const h=await fixture(t,{article:ownArticle,articleTitle:"一部確認"},req=>{
    if(req.action==="magazine-batch") return {pending:true};
    if(req.action==="magazines") return {magazines:[
      {key:magazineKey,title:"成功した誌面",added:reads>0},{key:other,title:"再確認する誌面",added:++reads>1}]};
    return {};
  },{membership:()=>++targeted>1?{added:true,observedAt:Date.now()}:{},job:job=>({...job,status:"done",result:{changes:[
    {...changes[0],verified:true}, {...changes[1],verified:false,pending:true}
  ]}})});
  await h.render();await h.open();const card=h.card("一部確認");
  await h.click(h.button(card,"マガジン一覧"));
  const first=h.checkbox(card,"成功した誌面"),second=h.checkbox(card,"再確認する誌面");
  await h.click(first);await h.click(second);await h.click(h.button(card,"2件のマガジンに追加"));
  assert.match(card.textContent,/反映待ち/);
  await React.act(async()=>{
    h.w.document.dispatchEvent(new h.w.CustomEvent("insight-owner-job-updated",{detail:JSON.stringify({id:h.writes()[0].id})}));
    await pause();
  });
  assert.doesNotMatch(card.textContent,/反映待ち/);
  assert.equal(badge(first),"追加済み");assert.equal(first.disabled,false);assert.equal(first.checked,false);
  assert.equal(badge(second),null);assert.equal(second.disabled,true);assert.equal(second.checked,true);
  assert.match(card.textContent,/1件反映済み・1件要確認/);
  await h.click(h.button(card,"追加状況を再確認"));
  assert.equal(badge(second),"追加済み");assert.equal(second.disabled,false);
  assert.equal(reads,1);
  const checks=h.calls.filter(r=>r.op==="membership");
  assert.deepEqual(checks.map(r=>[r.article,r.magazine]),Array(2).fill([ownArticle,other]));
  assert.equal(h.writes().length,1);
});

test("an expired login displays the receipt verification problem and resumes without repeating the write",async t=>{
  let authorized=false;
  const h=await fixture(t,{article:ownArticle,articleTitle:"受付番号を保持"},req=>{
    if (req.action==="like") return {pending:true};
    return {};
  },{job:job=>authorized ? {...job,status:"done",result:{verified:true}} : new Response("",{status:401})});
  await h.render();await h.open();const card=h.card("受付番号を保持");
  await h.click(h.button(card,"スキ"));assert.match(card.textContent,/反映待ち/);
  await React.act(async()=>{
    h.w.document.dispatchEvent(new h.w.CustomEvent("insight-owner-job-updated",{detail:JSON.stringify({id:h.writes()[0].id})}));
    await pause();
  });
  assert.match(card.textContent,/ログインし直してください/);assert.doesNotMatch(card.textContent,/反映待ち/);
  assert.equal(h.button(card,"スキ").disabled,true);
  authorized=true;
  await React.act(async()=>{h.w.dispatchEvent(new h.w.Event("pageshow"));await pause();});
  assert.equal(h.button(card,"スキ済み").disabled,false);assert.doesNotMatch(card.textContent,/ログインし直してください/);
  assert.equal(h.writes().length,1);
});

test("history cover from the same article is retained when the creator feed lacks a thumbnail",async t=>{
  const cover="https://assets.st-note.com/known-card.jpg";
  const h=await fixture(t,{creator:actor,article:articleUrl(actor,ownArticle),articleTitle:"記事",articleThumbnail:cover},undefined,{
    fetch:async (_url,init)=>{const body=JSON.parse(init.body);return Response.json({ok:true,rows:body.action==="favorite_articles"?
      [{key:ownArticle,url:articleUrl(actor,ownArticle),title:"記事"}]:[]})}});
  await h.render();await h.open();
  assert.equal(h.card("記事").querySelector("img")?.getAttribute("src"),cover);
});

test("a queued follow keeps the confirmed lamp off and cannot be submitted twice",async t=>{
  const h=await fixture(t,{creator:actor},req=>req.action==="follow"?{pending:true}:req.action==="articles"?{articles:[],hasMore:false}:{});
  await h.render();await h.open();
  await h.click(h.query('[role="switch"]'));await h.click(h.button(h.gallery(),"フォロー"));
  await h.click(h.button(h.gallery(),"フォローする"));
  const waiting=h.button(h.gallery(),"フォロー");
  assert.equal(waiting.disabled,true);
  assert.equal(waiting.querySelector("i").dataset.state,"off");
  assert.match(h.gallery().textContent,/連携端末の反映待ち/);
  await h.click(waiting);assert.equal(h.writes().length,1);
});

test("reopening the same creator immediately reuses the confirmed first page without writing",async t=>{
 const h=await fixture(t,{creator:actor},r=>r.action==="articles"?{articles:[{key:received,title:"直前の記事",url:articleUrl(actor,received)}]}:null);
 await h.render();await h.open();h.card("直前の記事");await h.close();await h.open();h.card("直前の記事");
 assert.equal(h.calls.filter(r=>r.action==="articles").length,1);
 assert.equal(h.writes().length,0);
});

test("ss_yr省通信巡回：サムネとスキ数・本文の一件取得・現在のページだけ・未スキの確認", async t=>{
  const posts=[];
  const newKey="nc33333333333", unknownKey="nd44444444444", otherKey="ne55555555555";
  const row=(key,title,likeCount=28)=>({key,title,author:actor,url:articleUrl(actor,key),
    thumbnail:"https://assets.st-note.com/production/uploads/images/test.jpg?width=440&fit=bounds",
    excerpt:"短い導入",likeCount,publishedAt:Date.parse("2026-12-16T12:00:00Z")});
  const h=await fixture(t,{creator:actor,creatorName:"公開作者"}, request=>{
    if(request.action==="status") return {following:false,states:(request.articles||[]).map(key=>
      key===unknownKey?{key}: {key,liked:key===received})};
    return {};
  },{patrol:true,fetch:async(url,init)=>{
    if(!String(url).endsWith("/insight-owner-patrol")) return Response.json({ok:true,rows:[]});
    const req=JSON.parse(init.body); posts.push(req);
    if(req.action==="read") return Response.json({ok:true,key:req.key,creator:actor,state:"readable",blocks:[
      {kind:"heading",text:"見出し"},{kind:"text",text:"1行目\n2行目 <img src='https://example.org/not-an-image'>"},{kind:"quote",text:"引用"}
    ],truncated:false});
    return Response.json({ok:true,page:req.page,pages:2,hasMore:req.page===1,checkedAt:"2026-12-16T12:00:00Z",
      articles:req.page===1?[row(received,"スキ済み"),row(newKey,"未スキ",0),row(unknownKey,"状態未確認",null)]:[row(otherKey,"次ページ")]});
  }});
  await h.render(); await h.open(); await pause();
  assert.deepEqual(posts,[{action:"list",creator:actor,page:1,likeCheck:"cloud"}]);
  assert.equal(h.card("未スキ").querySelector(".insight-patrol-count").textContent.startsWith("♡ 0"),true);
  assert.ok(h.card("未スキ").querySelector(".insight-owner-cover img"));
  assert.ok(h.card("状態未確認").textContent.includes("♡ 未取得"));
  await h.click(h.button(h.card("未スキ"),"本文だけ読む")); await pause();
  assert.deepEqual(posts[1],{action:"read",creator:actor,key:newKey});
  assert.equal(h.gallery().querySelector(".insight-patrol-reader h4")?.textContent,"見出し");
  assert.equal(h.gallery().querySelector(".insight-patrol-reader img"),null);
  assert.ok(h.gallery().querySelector(".insight-patrol-reader blockquote"));
  await h.click(h.button(h.gallery(),"スキしてない記事のみ")); await pause();
  assert.deepEqual([...h.gallery().querySelectorAll(".insight-owner-article-title")].map(x=>x.textContent),["未スキ"]);
  assert.ok(h.gallery().textContent.includes("スキ状態未確認：1件"));
  await h.click(h.button(h.gallery(),"次へ")); await pause();
  assert.deepEqual(posts.map(p=>p.action==="list"?p.page:p.key),[1,newKey,2]);
  assert.ok(h.card("次ページ"));
  assert.equal([...h.gallery().querySelectorAll(".insight-owner-article-title")].length,1);
  assert.equal(h.gallery().querySelector(".insight-patrol-reader"),null);
  await h.click(h.button(h.card("次ページ"),"スキ")); await pause();
  assert.deepEqual(h.writes().map(x=>[x.action,x.article]),[["like",otherKey]]);
  const pickerRequests=()=>h.calls.filter(q=>q.action==="catalog" || q.action==="magazines").map(q=>q.action).sort();
  assert.deepEqual(pickerRequests(),[],"checking likes and changing pages never loads the magazine list");
  await h.click(h.button(h.gallery(),"すべて"));
  await h.click(h.button(h.card("次ページ"),"マガジン一覧"));
  assert.deepEqual(pickerRequests(),["catalog","magazines"]);
});

test("本文取得中に別の記事を開いても取り違えず、通信を中断する", async t=>{
  const second="nc33333333333";
  let firstSignal,finish;
  const h=await fixture(t,{creator:actor},undefined,{patrol:true,fetch:async(url,init)=>{
    if(!String(url).endsWith("/insight-owner-patrol")) return Response.json({ok:true,rows:[]});
    const req=JSON.parse(init.body);
    if(req.action==="list")return Response.json({ok:true,page:1,pages:1,hasMore:false,checkedAt:"2026-12-16T12:00:00Z",articles:
      [received,second].map((key,i)=>({key,author:actor,url:articleUrl(actor,key),title:"記事"+i}))});
    if(req.key===received){firstSignal=init.signal;return await new Promise(resolve=>finish=resolve);}
    return Response.json({ok:true,key:req.key,creator:actor,state:"restricted",blocks:[],truncated:false});
  }});
  await h.render();await h.open();await pause();
  await h.click(h.button(h.card("記事0"),"本文だけ読む"));
  await h.click(h.button(h.card("記事1"),"本文だけ読む")); await pause();
  assert.ok(firstSignal.aborted);
  finish(Response.json({ok:true,key:received,creator:actor,state:"readable",blocks:[{kind:"text",text:"旧記事の本文"}],truncated:false}));await pause();
  assert.match(h.gallery().querySelector(".insight-patrol-reader").textContent,/限定/);
  assert.doesNotMatch(h.gallery().textContent,/旧記事の本文/);
});

test("an existing like lights up after explicit read-only confirmation, then survives reopening", async t => {
  const states = new Map();
  let checked = 0, allowLiveResult = false;
  const h = await fixture(t,{creator:actor},(req,op)=>{
    if(req.action==="articles") return {articles:[{key:ownArticle,title:"既存のスキ"}],hasMore:false};
    if(req.action==="status"){
      if(op==="enqueue" && allowLiveResult && req.articles?.includes(ownArticle)) {
        checked++; states.set(ownArticle,true);
      }
      return {states:(req.articles||[]).map(key=>({key,liked:states.get(key)}))};
    }
    return {};
  });
  await h.render(); await h.open();
  const first = h.card("既存のスキ");
  allowLiveResult = true;
  await h.click(h.button(first,"スキ状態を確認"));
  assert.equal(checked,1);
  assert.equal(h.button(first,"スキ済み").getAttribute("aria-pressed"),"true");
  assert.deepEqual(h.writes(),[]);
  await h.click(h.button(h.gallery(),"閉じる"));
  await h.open();
  assert.equal(h.button(h.card("既存のスキ"),"スキ済み").getAttribute("aria-pressed"),"true");
});
test("patrol article cards first render with the already-saved like and magazine lamps", async t => {
  let resolveStatus;
  const waiting = new Promise(resolve => { resolveStatus=resolve; });
  const neverObserved="nd44444444444";
  const h=await fixture(t,{creator:actor,creatorName:"確認用"},req=>{
    if(req.action==="status" && req.articles?.length && !req.fields) return waiting;
    if(req.action==="status" && !req.articles?.length) return {following:false};
    if(req.action==="status") return {states:[]};
    return {};
  },{patrol:true,fetch:async url=>{
    if(String(url).endsWith("/insight-owner-patrol")) return Response.json({
      ok:true,page:1,pages:1,hasMore:false,checkedAt:new Date().toISOString(),articles:[
        {key:received,author:actor,url:articleUrl(actor,received),title:"前からスキ済み"},
        {key:neverObserved,author:actor,url:articleUrl(actor,neverObserved),title:"履歴に未保存"},
      ],
    });
    return Response.json({ok:true,rows:[]});
  }});
  await h.render();
  await h.open();
  assert.ok(h.calls.some(call=>call.action==="status" && call.articles?.includes(received)));
  assert.equal(h.gallery().querySelector("article"),null);
  const firstStates=[];
  const observer=new h.w.MutationObserver(()=> {
    const first=h.gallery()?.querySelector("article");
    if(first && !firstStates.length) firstStates.push(first.querySelector("button[aria-pressed=true] i")?.dataset.state);
  });
  observer.observe(h.gallery(),{childList:true,subtree:true});
  t.after(()=>observer.disconnect());
  await React.act(async()=>{resolveStatus({states:[{key:received,liked:true,added:true}]});await pause();});
  assert.deepEqual(firstStates,["on"]);
  const known=h.card("前からスキ済み");
  assert.equal(h.button(known,"スキ済み").querySelector("i").dataset.state,"on");
  assert.equal(h.button(known,"マガジン一覧").querySelector("i").dataset.state,"on");
  assert.notEqual(h.card("履歴に未保存").querySelector("button[aria-pressed] i")?.dataset.state,"off");
  assert.equal(h.calls.filter(call=>call.action==="status" && call.articles?.includes(received)).length,1);
  assert.deepEqual(h.writes(),[]);
});

test("classic owner gallery checks missing likes in one read-only bridge batch before its first cards", async t => {
  const unknown="nd44444444444";
  const articles=[{key:received,title:"noteでは以前からスキ済み"},{key:ownArticle,title:"INSIGHTに保存済み"},{key:unknown,title:"noteで確認できない"}];
  const h=await fixture(t,{creator:actor,creatorName:"確認用"},req=>{
    if(req.action==="articles") return {articles,hasMore:false};
    if(req.action==="status" && req.articles?.length && !req.fields) return {states:[{key:ownArticle,liked:true,added:true}]};
    if(req.action==="status") return {following:false,states:[]};
    return {};
  });
  const {w}=h;
  w.document.documentElement.setAttribute("data-insight-owner-bridge","notification");
  const queried=[];
  let finish;
  w.document.addEventListener("insight-owner-bundled-request",event=>{
    const req=JSON.parse(event.detail);
    const reply=result=>w.document.dispatchEvent(new w.CustomEvent("insight-owner-bundled-response",{detail:JSON.stringify({type:"insight-owner-bundled-response",id:req.id,ok:true,result})}));
    if(req.action==="probe") reply({installed:true,version:"1.5.6"});
    if(req.action==="status"){
      queried.push(req);
      finish=()=>reply({states:[{key:received,liked:true,added:false},{key:"ne55555555555",liked:true}]});
    }
  });
  await h.render();
  await h.open();
  assert.equal(queried.length,1);
  assert.deepEqual(queried[0].articles,[received,unknown]);
  assert.deepEqual(queried[0].fields,["liked"]);
  assert.equal(h.gallery().querySelector("article"),null);
  const first=[];
  const observer=new w.MutationObserver(()=>{
    const row=h.gallery()?.querySelector("article");
    if(row && !first.length) first.push(row.querySelector("button[aria-pressed=true] i")?.dataset.state);
  });
  observer.observe(h.gallery(),{childList:true,subtree:true});
  t.after(()=>observer.disconnect());
  await React.act(async()=>{finish();await pause();});
  assert.deepEqual(first,["on"]);
  assert.ok(h.button(h.card("noteでは以前からスキ済み"),"スキ済み"));
  assert.ok(h.button(h.card("INSIGHTに保存済み"),"スキ済み"));
  assert.equal(h.card("noteで確認できない").querySelector("button[aria-pressed]")?.getAttribute("aria-pressed"),"mixed");
  assert.deepEqual(h.writes(),[]);
});

test("a slow like and magazine change show independently before either acknowledgement, then settle by receipt",async t=>{
  const defer=new Map();
  const h=await fixture(t,{creator:actor},req=>{
    if (req.action==="articles") return {articles:[{key:ownArticle,title:"同時操作"},{key:received,title:"別の記事"}]};
    if (req.action==="magazines") return {magazines:[{key:magazineKey,title:"今月のマガジン",added:false}]};
    if (req.action==="like" || req.action==="magazine-batch")
      return new Promise(resolve=>defer.set(req.action,()=>resolve({pending:true})));
    return {};
  },{job:job=>job.id===h.writes()[0].id ? {...job,status:"failed",error:"スキ失敗"} :
    {...job,status:"done",result:{added:true,changes:[{magazine:magazineKey,added:true,verified:true}]}}});
  await h.render();await h.open();
  const card=h.card("同時操作"),like=h.button(card,"スキ"),picker=h.button(card,"マガジン一覧");
  await h.click(like);
  assert.match(like.textContent,/スキ.*送信中/);assert.doesNotMatch(like.textContent,/スキ済み/);
  assert.equal(like.getAttribute("aria-pressed"),"mixed");
  assert.equal(like.disabled,true);
  await h.click(like);
  await h.click(picker);
  const box=h.checkbox(card,"今月のマガジン");
  assert.equal(box.disabled,false);
  await h.click(box);await h.click(h.button(card,"このマガジンに追加"));
  assert.match(picker.textContent,/追加.*送信中/);assert.doesNotMatch(picker.textContent,/追加済み/);
  assert.equal(box.disabled,true);assert.equal(badge(box),null);
  assert.equal(h.card("別の記事").querySelector("[data-syncing]"),null);
  assert.deepEqual(h.writes().map(r=>r.action),["like","magazine-batch"]);
  await React.act(async()=>{defer.get("magazine-batch")();defer.get("like")();await pause()});
  assert.match(like.textContent,/同期中/);assert.match(picker.textContent,/同期中/);
  const settle=async id=>React.act(async()=>{
    h.w.document.dispatchEvent(new h.w.CustomEvent("insight-owner-job-updated",{detail:JSON.stringify({id})}));
    await pause();
  });
  await settle(h.writes()[1].id);
  assert.equal(badge(box),"追加済み");assert.equal(picker.dataset.added,"true");
  assert.match(like.textContent,/同期中/);
  await settle(h.writes()[0].id);
  assert.match(card.textContent,/スキ失敗/);assert.equal(like.disabled,false);
  assert.equal(like.getAttribute("aria-pressed"),"false");
  assert.equal(badge(box),"追加済み");
  assert.equal(card.querySelector("[data-syncing]"),null);
  assert.equal(h.writes().length,2);
});

test("pending actions survive reopening without storing optimistic values as confirmed",async t=>{
  const h=await fixture(t,{article:ownArticle,articleTitle:"再表示中"},req=>{
    if (req.action==="magazines") return {magazines:[{key:magazineKey,title:"再表示テスト",added:false}]};
    return mutations.has(req.action)?{pending:true}:{};
  });
  await h.render();await h.open();
  const card=h.card("再表示中");
  await h.click(h.button(card,"スキ"));
  await h.click(h.button(card,"マガジン一覧"));
  await h.click(h.checkbox(card,"再表示テスト"));await h.click(h.button(card,"このマガジンに追加"));
  await h.close();await h.open();
  const restored=h.card("再表示中");
  const buttons=restored.querySelectorAll("button[data-syncing]");
  assert.equal(buttons.length,2);
  assert.match(buttons[0].textContent,/スキ.*同期中/);
  assert.doesNotMatch(restored.textContent,/スキ済み|マガジン追加済み/);
  assert.equal(restored.querySelector(".insight-like-state").textContent,"連携端末待ち");
  assert.equal(buttons[0].disabled,true);
  await h.click(buttons[1]);
  const box=h.checkbox(restored,"再表示テスト");
  assert.match(box.closest("label").textContent,/追加・同期中/);
  assert.equal(box.disabled,true);assert.equal(badge(box),null);
  assert.equal(h.writes().length,2);
});

test("checking an unknown state never swallows a like tap, even with the magazine list open",async t=>{
  let manual=false, release;
  const h=await fixture(t,{creator:actor},(req,op)=>{
    if(req.action==="articles")return {articles:[{key:ownArticle,title:"スキの確認中"}]};
    if(req.action==="status"){
      if(manual && op==="enqueue" && req.articles?.includes(ownArticle)) {
        return new Promise(resolve=>{release=()=>resolve({states:[{key:ownArticle,liked:false}]});});
      }
      return {states:(req.articles||[]).map(key=>({key}))};
    }
    if(req.action==="magazines")return {magazines:[{key:magazineKey,title:"選んだマガジン",added:false}]};
    return {};
  });
  await h.render();await h.open();
  const card=h.card("スキの確認中");
  manual=true;
  await h.click(h.button(card,"スキ状態を確認"));
  assert.equal(typeof release,"function");
  assert.equal(h.writes().length,0);
  await h.click(h.button(card,"マガジン一覧"));
  await h.click(h.checkbox(card,"選んだマガジン"));
  await h.click(h.button(card,"スキする"));
  await h.click(h.button(card,"このマガジンに追加"));
  await React.act(async()=>{release();await pause();});
  assert.equal(h.button(card,"スキ済み").getAttribute("aria-pressed"),"true");
  assert.equal(badge(h.checkbox(card,"選んだマガジン")),"追加済み");
  assert.deepEqual(h.writes().map(r=>[r.action,r.article]),[["like",ownArticle],["magazine-batch",ownArticle]]);
});

test("a rechecked failed addition cannot turn into an accidental removal",async t=>{
  let reads=0;
  const h=await fixture(t,{article:ownArticle,articleTitle:"追加結果の照合"},req=>{
    if(req.action==="magazines")return {magazines:[{key:magazineKey,title:"選択先",added:++reads>1}]};
    if(req.action==="magazine-batch")return {changes:[{magazine:magazineKey,added:true,error:"応答なし"}]};
    return {};
  },{membership:()=>({added:true,observedAt:Date.now()})});
  await h.render();await h.open();
  const card=h.card("追加結果の照合");
  await h.click(h.button(card,"マガジン一覧"));
  const box=h.checkbox(card,"選択先");
  await h.click(box);await h.click(h.button(card,"このマガジンに追加"));
  assert.equal(box.checked,true);
  await h.click(h.button(card,"追加状況を再確認"));
  assert.equal(box.checked,false);assert.equal(badge(box),"追加済み");
  assert.equal(reads,1);
  const checks=h.calls.filter(r=>r.op==="membership");
  assert.deepEqual(checks.map(r=>[r.article,r.magazine]),Array(1).fill([ownArticle,magazineKey]));
  assert.equal(h.writes().length,1);
});

test("creator pages paint inline confirmed likes without waiting for other articles or querying saved lamps again",async t=>{
  const other="ncccccccccccc";
  let release;
  const h=await fixture(t,{creator:actor},(req,op)=>{
    if(req.action==="status" && req.articles?.length && op==="enqueue") {
      return new Promise(resolve=>{release=()=>resolve({states:[{key:other,liked:true}]});});
    }
    return {following:false,states:[]};
  },{patrol:true,fetch:async(url,init)=>{
    if(!String(url).endsWith("/insight-owner-patrol"))return Response.json({ok:true,rows:[]});
    assert.equal(JSON.parse(init.body).likeCheck,"cloud");
    return Response.json({ok:true,page:1,pages:1,hasMore:false,checkedAt:new Date().toISOString(),
      articles:[ownArticle,other].map((key,i)=>({key,title:i?"照合待ち":"確認済み",author:actor,url:articleUrl(actor,key)})),
      ownerStatus:{states:[{key:ownArticle,liked:true,added:true,fresh:true},{key:other}]}});
  }});
  await h.render();await h.open();
  await React.act(async()=>{await new Promise(r=>setTimeout(r,20));});
  const first=h.card("確認済み"),second=h.card("照合待ち");
  assert.equal(h.button(first,"スキ済み").getAttribute("aria-pressed"),"true");
  assert.equal(h.button(first,"マガジン一覧").querySelector("i").dataset.state,"on");
  assert.equal(h.button(second,"スキする").getAttribute("aria-pressed"),"mixed");
  assert.deepEqual(h.calls.filter(c=>c.action==="status" && c.articles?.length).map(c=>[c.op,c.articles,c.fields]),
    [["enqueue",[other],["liked"]]]);
  await React.act(async()=>{release();await pause();});
  assert.equal(h.button(second,"スキ済み").getAttribute("aria-pressed"),"true");
  assert.deepEqual(h.writes(),[]);
});

async function stalePatrol(t,reply=()=>({following:false,states:[]}),options={}) {
  const keys=[received,ownArticle];
  return fixture(t,{creator:actor},reply,{...options,patrol:true,fetch:async(url,init)=>{
    if (!String(url).endsWith("/insight-owner-patrol")) return Response.json({ok:true,rows:[]});
    const req=JSON.parse(init.body);
    if (req.action==="read") return Response.json({ok:true,key:req.key,creator:actor,state:"empty",blocks:[]});
    return Response.json({ok:true,page:1,pages:1,hasMore:false,checkedAt:new Date().toISOString(),
      articles:keys.map((key,i)=>({key,title:i?"別記事":"確認対象",author:actor,url:articleUrl(actor,key),likeCount:24})),
      ownerStatus:{states:keys.map(key=>({key,liked:false,fresh:true,added:key===received}))}});
  }});
}

async function returnFromPatrol(h,whileAway=()=>{}) {
  const {w}=h, queries=[];
  w.document.documentElement.setAttribute("data-insight-owner-bridge","notification");
  let release;
  w.document.addEventListener("insight-owner-bundled-request",event=>{
    const req=JSON.parse(event.detail);
    const reply=result=>w.document.dispatchEvent(new w.CustomEvent("insight-owner-bundled-response",{
      detail:JSON.stringify({type:"insight-owner-bundled-response",id:req.id,ok:true,result})}));
    if (req.action==="probe") return reply({installed:true,version:"1.5.6"});
    queries.push([req.action,req.articles,req.fields]);
    release=state=>reply({states:[{key:received,...state}]});
  });
  await h.render(); await h.open(); await pause();
  const target=()=>h.card("確認対象");
  await h.click(h.button(target(),"本文だけ読む")); await pause();
  const link=target().querySelector(".insight-patrol-original");
  link.addEventListener("click",e=>e.preventDefault());
  await h.click(link);
  assert.equal(queries.length,0);
  await React.act(async()=>{
    w.dispatchEvent(new w.Event("blur"));
    whileAway();
    for (const type of ["focus","pageshow"]) w.dispatchEvent(new w.Event(type));
    await pause();
  });
  assert.deepEqual(queries,[["status",[received],["liked"]]]);
  assert.equal(h.button(target(),"スキ確認中").disabled,true);
  return {target,queries,release};
}

test("return from the original article checks only its viewer flag and survives an older page on reopen",async t=>{
  const h=await stalePatrol(t);
  const {target,queries,release}=await returnFromPatrol(h);
  await React.act(async()=>{release({liked:true,likeCount:25});await pause();});
  assert.ok(target().querySelector(".insight-patrol-count").textContent.startsWith("♡ 25"));
  for (const reopen of [false,true]) {
    if (reopen) {await h.close();await h.open();await pause();}
    assert.equal(h.button(target(),"スキ済み").getAttribute("aria-pressed"),"true");
    assert.equal(h.button(target(),"マガジン一覧").querySelector("i").dataset.state,"on");
    assert.equal(h.button(h.card("別記事"),"スキ").getAttribute("aria-pressed"),"false");
  }
  assert.equal(queries.length,1);
  assert.deepEqual(h.writes(),[]);
});

test("a late native save supersedes an early negative on return with one saved viewer read",async t=>{
  let now=Date.now(), observedAt;
  const h=await stalePatrol(t,req=>req.action==="status" && req.articles?.length
    ? {states:[{key:received,liked:true}]} : {following:false,states:[]},{
    globals:{Date:class extends Date {static now(){return now;}}},
    updatedAt:req=>req.action==="status" && req.articles?.length ? new Date(observedAt).toISOString() : undefined,
  });
  const {target,queries,release}=await returnFromPatrol(h,()=>{
    observedAt=++now;
    now+=100;
  });
  await React.act(async()=>{release({liked:false});await pause();});
  assert.equal(h.button(target(),"スキ").getAttribute("aria-pressed"),"false");
  const saved=()=>h.w.document.dispatchEvent(new h.w.CustomEvent("insight-owner-native-like-saved",{
    detail:JSON.stringify({article:received,observedAt})}));
  now+=200;
  await React.act(async()=>{saved();saved();await pause();});
  assert.equal(h.button(target(),"スキ済み").getAttribute("aria-pressed"),"true");
  await React.act(async()=>{saved();await pause();});
  await h.close();await h.open();await pause();
  assert.equal(h.button(target(),"スキ済み").getAttribute("aria-pressed"),"true");
  assert.equal(h.button(target(),"マガジン一覧").querySelector("i").dataset.state,"on");
  assert.equal(h.button(h.card("別記事"),"スキ").getAttribute("aria-pressed"),"false");
  assert.deepEqual(h.calls.filter(c=>c.action==="status" && c.articles?.length).map(c=>[c.op,c.articles,c.fields]),
    [["read",[received],["liked"]]]);
  assert.equal(queries.length,1);
  assert.deepEqual(h.writes(),[]);
});

test("a confirmed INSIGHT like survives an older negative on patrol reopen without a second write",async t=>{
  const h=await stalePatrol(t,req=>req.action==="like" ? {verified:true,already:false} : {following:false,states:[]});
  await h.render();await h.open();await pause();
  const target=()=>h.card("確認対象");
  await h.click(h.button(target(),"スキ"));
  assert.equal(h.button(target(),"スキ済み").getAttribute("aria-pressed"),"true");
  await h.close();await h.open();await pause();
  assert.equal(h.button(target(),"スキ済み").getAttribute("aria-pressed"),"true");
  assert.equal(h.button(target(),"マガジン一覧").querySelector("i").dataset.state,"on");
  assert.equal(h.button(h.card("別記事"),"スキ").getAttribute("aria-pressed"),"false");
  assert.deepEqual(h.writes().map(req=>[req.action,req.article]),[["like",received]]);
});

test("a native unlike while closed rechecks only the affected lamp on reopen",async t=>{
  let now=Date.now(), observedAt;
  const h=await stalePatrol(t,req=>req.action==="like" ? {verified:true,already:false} :
    req.action==="status" && req.articles?.length ? {states:[{key:received,liked:false}]} : {following:false,states:[]},{
      globals:{Date:class extends Date {static now(){return now;}}},
      updatedAt:req=>req.articles?.length ? new Date(observedAt).toISOString() : undefined,
    });
  await h.render();await h.open();await pause();
  await h.click(h.button(h.card("確認対象"),"スキ"));
  await h.close();await pause();
  observedAt=++now;
  h.w.document.dispatchEvent(new h.w.CustomEvent("insight-owner-native-like-saved",{
    detail:JSON.stringify({article:received,observedAt,liked:true})}));
  await pause();
  const checks=()=>h.calls.filter(c=>c.action==="status" && c.articles?.length);
  assert.equal(checks().length,0);
  await h.open();await pause();
  assert.equal(h.button(h.card("確認対象"),"スキ").getAttribute("aria-pressed"),"false");
  assert.equal(h.button(h.card("確認対象"),"マガジン一覧").querySelector("i").dataset.state,"on");
  assert.deepEqual(checks().map(c=>[c.op,c.articles,c.fields]),[["read",[received],["liked"]]]);
  assert.deepEqual(h.writes().map(c=>c.action),["like"]);
});

test("recheck one unknown in a queued batch after reopening without a write or second enqueue",async t=>{
  const author="another_reader", keys=[received,ownArticle];
  let saved=false;
  const h=await fixture(t,{creator:author},(q,op)=>{
    if(q.action!=="status"||!q.articles?.length)return {following:false,states:[]};
    if(op==="enqueue")return {pending:true};
    return {states:q.articles.map(key=>({key,...(saved&&key===received?{liked:false,observedAt:Date.now()}:{} )}))};
  },{patrol:true,fetch:async(url)=>{
    if(!String(url).endsWith("/insight-owner-patrol"))return Response.json({ok:true,rows:[]});
    return Response.json({ok:true,page:1,pages:1,hasMore:false,checkedAt:new Date().toISOString(),
      articles:keys.map((key,i)=>({key,title:"確認"+i,author,url:articleUrl(author,key),likeCount:0})),
      ownerStatus:{states:keys.map(key=>({key}))}});
  }});
  await h.render();await h.open();await pause();await h.close();await h.open();await pause();
  const card=h.card("確認0"), lookup=card.querySelector(".insight-like-lookup");
  assert.equal(lookup.disabled,false,"an outstanding receipt must not disable the per-card read");
  const state=card=>card.querySelector(".insight-like-state").textContent;
  assert.equal(state(card),"連携端末待ち");
  assert.equal(h.button(card,"スキする").getAttribute("aria-pressed"),"mixed");
  await React.act(async()=>{
    for(const type of ["blur","focus","pageshow"])h.w.dispatchEvent(new h.w.Event(type));
    await pause();
  });
  saved=true;
  await h.click(lookup);await pause();
  assert.equal(state(card),"未スキ");
  assert.equal(h.button(card,"スキ").getAttribute("aria-pressed"),"false");
  assert.equal(state(h.card("確認1")),"連携端末待ち");
  assert.deepEqual(h.calls.filter(c=>c.action==="status"&&c.articles?.length).map(c=>[c.op,c.articles,c.fields]),
    [["enqueue",keys,["liked"]],["read",[received],["liked"]]]);
  assert.deepEqual(h.writes(),[]);
});

test("revisiting a page consumes new inline like flags without fetching the page status twice",async t=>{
  const author="sample_writer", keys=[received,ownArticle], other="ncc0000000001";
  let visits=0;
  const h=await fixture(t,{creator:author},(q,op)=>q.articles?.length&&op==="enqueue"?{pending:true}:{following:false,states:[]},
    {patrol:true,fetch:async(url,init)=>{
      if(!String(url).endsWith("/insight-owner-patrol"))return Response.json({ok:true,rows:[]});
      const {page}=JSON.parse(init.body), items=page===1?keys:[other];
      if(page===1)visits++;
      return Response.json({ok:true,page,pages:2,hasMore:page===1,checkedAt:new Date().toISOString(),
        articles:items.map((key,i)=>({key,title:"対象"+i,author,url:articleUrl(author,key)})),
        ownerStatus:{states:items.map((key,i)=>page===1&&visits===1?{key}:{key,liked:i===0,observedAt:Date.now()})}});
    }});
  await h.render();await h.open();await pause();
  await h.click(h.button(h.gallery(),"次へ"));await pause();
  await h.click(h.button(h.gallery(),"前へ"));await pause();
  assert.equal(visits,2);
  assert.equal(h.button(h.card("対象0"),"スキ済み").getAttribute("aria-pressed"),"true");
  assert.equal(h.button(h.card("対象1"),"スキ").getAttribute("aria-pressed"),"false");
  assert.deepEqual(h.calls.filter(c=>c.action==="status"&&c.articles?.length).map(c=>[c.op,c.articles]),[["enqueue",keys]]);
  assert.deepEqual(h.writes(),[]);
});
