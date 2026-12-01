import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { fetchInsightResource } from "./insight-view-lifecycle";
import { createPortal } from "react-dom";
import { ACTIVE_ACCOUNT_KEY, EXPLICIT_LOGOUT_KEY_PREFIX, INSIGHT_TOKEN_KEY } from "./insight-account-store";
import "./owner-note-actions.css";

type Action = "like" | "add" | "follow";
type Props = { creator?: string | unknown[] | null; article?: string | null; creatorName?: string | null; articleTitle?: string | null };
type Target = { creator: string; key: string; hasActor: boolean; name: string; title: string };
type Selection = Target & { action: Action };
type Choice = { key: string; title: string; added?: boolean; publishedAt?: number };
const labels = { like: "スキ", add: "マガジン追加", follow: "フォロー" };
const followFlag = "insight-owner-follow-enabled";
const OwnerContext = createContext<{ follow: boolean; open: (item: Selection) => void } | null>(null);

function noteUrl(value: string) {
  try {
    const url = new URL(value);
    return url.origin === "https://note.com" ? url : null;
  } catch { return null; }
}
const handlePattern = /^[a-z\d_-]{1,80}$/i;
const keyPattern = /^n[0-9a-f]{12}$/i;
const reserved = new Set(["n","m","i","api","settings","login","signup","notifications","messages","dashboard","search","hashtag","info","membership","memberships","magazines","topics","intent","editor","contests","creation","notemag","privacypolicy"]);
function validHandle(value: string) { return handlePattern.test(value) && !reserved.has(value.toLowerCase()) ? value.toLowerCase() : ""; }
/** A row may contain an older profile field alongside its current, explicit note ID. */
function ownerActionCreator(...candidates: unknown[]): string {
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    const value = candidate.trim();
    const profile = /^https:/i.test(value) ? noteUrl(value)?.pathname.match(/^\/([a-z0-9_-]+)\/?$/i) : null;
    const handle = validHandle(profile?.[1] || value.replace(/^@/, ""));
    if (handle) return handle;
  }
  return "";
}
function targetFor({ creator, article, creatorName, articleTitle }: Props): Target {
  const value = String(article || "").trim(), path = noteUrl(value)?.pathname || "";
  const match = path.match(/^\/(?:([a-z0-9_-]+)\/)?n\/(n[\da-f]{12})\/?$/i);
  // Do not turn a magazine, dashboard, or notification destination into a person.
  const author = validHandle(match?.[1] || "");
  const actor = Array.isArray(creator) ? ownerActionCreator(...creator) : ownerActionCreator(creator);
  return { creator: actor || author, hasActor: !!actor, key: match?.[2] || (keyPattern.test(value) ? value : ""),
    name: actor ? String(creatorName || "").trim() : "", title: String(articleTitle || "").trim() };
}

function sameLogin(token: string) {
  const active = localStorage.getItem(ACTIVE_ACCOUNT_KEY);
  return !!token && localStorage.getItem(INSIGHT_TOKEN_KEY) === token &&
    (!active || active.toLowerCase() === "ss_yr") && localStorage.getItem(EXPLICIT_LOGOUT_KEY_PREFIX + "ss_yr") !== "1";
}

type Reply = { articles?: Choice[]; magazines?: Choice[]; hasMore?: boolean; already?: boolean };
class BridgeMissing extends Error {}
function request(action: string, args: object, signal: AbortSignal): Promise<Reply> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new Error("操作を閉じました")); return; }
    const id = window.crypto.randomUUID(), origin = window.location.origin;
    function clean() { window.clearTimeout(timer); window.removeEventListener("message", receive); signal.removeEventListener("abort", abort); }
    function abort() { clean(); reject(new Error("操作を閉じました")); }
    function receive(event: MessageEvent) {
      const data = event.data;
      if (event.origin !== origin || event.source !== window || data?.type !== "insight-owner-response" || data.id !== id) return;
      clean();
      if (data.ok === true) resolve(data.result || {});
      else reject(new Error(String(data.error || "noteで確認できませんでした")));
    }
    const timer = window.setTimeout(() => {
      clean();
      reject(action === "probe" ? new BridgeMissing("このブラウザで操作ツールを有効にしてください。") :
        new Error("noteから結果が届きませんでした。操作状況をnoteで確認してください。"));
    }, action === "probe" ? 1800 : 120000);
    signal.addEventListener("abort", abort, { once: true });
    window.addEventListener("message", receive);
    window.postMessage({ type: "insight-owner-request", id, action, ...args }, origin);
  });
}

// The installed tool and the INSIGHT reader use different page sizes. Keep a
// single reader for each open list so that "next" never skips or repeats pages.
async function readMemberArticles(creator: string, page: number, token: string, signal: AbortSignal): Promise<Reply> {
  const response = await fetchInsightResource("https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-member-extras", {
    method: "POST", headers: { "Content-Type": "application/json", "X-Insight-Token": token },
    body: JSON.stringify({ action: "favorite_articles", creatorKey: creator, creatorUrl: "https://note.com/" + creator, page }),
    cache: "no-store", signal,
  });
  if (!response.ok) throw new Error("公開記事を取得できませんでした（HTTP " + response.status + "）。");
  const feed = await response.json();
  if (signal.aborted || !sameLogin(token)) throw new Error("アカウントが切り替わりました。");
  if (!feed.ok || !Array.isArray(feed.rows) || (feed.creatorUrlname && feed.creatorUrlname !== creator)) {
    throw new Error("クリエイターの記事一覧を確認できませんでした。");
  }
  const articles: Choice[] = [];
  for (const row of feed.rows) {
    if (typeof row?.url !== "string") continue;
    const target = targetFor({ article: row.url });
    if (!target.key || target.creator !== creator || (row.key && row.key !== target.key && row.key !== row.url)) continue;
    const date = Date.parse(row.publishedAt || "");
    articles.push({ key: target.key, title: String(row.title || target.key), publishedAt: Number.isFinite(date) ? date : undefined });
  }
  return { articles, hasMore: feed.hasNext === true };
}

export function OwnerNoteActions(props: Props) {
  const tools = useContext(OwnerContext);
  if (!tools) return null;
  const target = targetFor(props);
  if (!target.key && !target.creator) return null;
  const actions: Action[] = ["like", "add"];
  if (target.creator && target.creator !== "ss_yr") actions.push("follow");
  return <span className="insight-owner-actions">{actions.map(action =>
    <button key={action} type="button" disabled={action === "follow" && !tools.follow}
      title={action === "follow" && !tools.follow ? "フォロー操作をONにすると使えます" : undefined}
      onClick={event => { event.preventDefault(); event.stopPropagation(); tools.open({ ...target, action }); }}>{labels[action]}</button>
  )}</span>;
}

export function OwnerNoteActionProvider({ token, children }: { token: string; children: ReactNode }) {
  const [enabledFor, setEnabledFor] = useState(""), [picked, setPicked] = useState<{ token: string; item: Selection } | null>(null);
  const [, redraw] = useState(0);
  const active = !!token && sameLogin(token), follow = active && enabledFor === token;
  useEffect(() => {
    const reset = () => { sessionStorage.removeItem(followFlag); setEnabledFor(""); setPicked(null); };
    reset();
    if (!token) return;
    const changed = () => { if (!sameLogin(token)) { reset(); redraw(n => n + 1); } };
    window.addEventListener("storage", changed);
    window.addEventListener("mumei-insight-accounts", changed);
    window.addEventListener("pagehide", reset);
    return () => { sessionStorage.removeItem(followFlag); window.removeEventListener("storage", changed); window.removeEventListener("mumei-insight-accounts", changed); window.removeEventListener("pagehide", reset); };
  }, [token]);
  const controls = active ? { follow, open: (item: Selection) => {
    if (sameLogin(token) && (item.action !== "follow" || follow)) setPicked({ token, item });
  } } : null;
  return <OwnerContext.Provider value={controls}>
    {active && <div className="insight-owner-switch"><button type="button" role="switch" aria-checked={follow} aria-label="フォロー操作"
      onClick={() => {
        if (!sameLogin(token)) return;
        if (follow) sessionStorage.removeItem(followFlag); else sessionStorage.setItem(followFlag, "1");
        setEnabledFor(follow ? "" : token);
      }}>フォロー操作 <b>{follow ? "ON" : "OFF"}</b></button></div>}
    {children}
    {active && picked?.token === token && (picked.item.action !== "follow" || follow)
      && <OwnerActionDialog item={picked.item} token={token} close={() => setPicked(null)} />}
  </OwnerContext.Provider>;
}

function OwnerActionDialog({ item, token, close }: { item: Selection; token: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), pending = useRef(false);
  const [article, setArticle] = useState(item.hasActor ? "" : item.key);
  const [articles, setArticles] = useState<Choice[]>([]), [page, setPage] = useState(0), [more, setMore] = useState(false);
  const [magazines, setMagazines] = useState<Choice[]>([]), [magazine, setMagazine] = useState("");
  const [install, setInstall] = useState(false), [busy, setBusy] = useState(false), [done, setDone] = useState("");
  const [error, setError] = useState(""), [retry, setRetry] = useState(0);
  const operation = useRef<AbortController | null>(null);
  const articleSource = useRef<"tool" | "insight" | null>(null);
  const failedListPage = useRef(0);
  const needsArticle = item.action !== "follow";
  const showPicker = needsArticle && item.hasActor;
  const articleTitle = articles.find(a => a.key === article)?.title || (article === item.key && item.title) || article;
  useEffect(() => {
    const el = dialog.current;
    if (el && typeof el.showModal === "function") el.showModal(); else el?.setAttribute("open","");
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { operation.current?.abort(); document.body.style.overflow = previous; };
  }, []);
  async function run(work: (signal: AbortSignal) => Promise<void>, needsTool = true) {
    const controller = new AbortController();
    operation.current?.abort(); operation.current = controller;
    const valid = () => !controller.signal.aborted && sameLogin(token);
    setBusy(true); setError(""); setInstall(false);
    try {
      if (!valid()) throw new Error("ss_yr でログインし直してください");
      if (needsTool) await request("probe", {}, controller.signal);
      if (!valid()) return;
      await work(controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) { setError(cause instanceof Error ? cause.message : "操作を確認できませんでした"); setInstall(cause instanceof BridgeMissing); }
    } finally { if (!controller.signal.aborted) setBusy(false); }
  }
  async function loadArticles(next: number, signal: AbortSignal) {
    failedListPage.current = next;
    let data: Reply;
    if (articleSource.current === "insight") {
      data = await readMemberArticles(item.creator, next, token, signal);
    } else {
      try {
        await request("probe", {}, signal);
        data = await request("articles", { creator: item.creator, page: next }, signal);
        if (!signal.aborted) articleSource.current = "tool";
      } catch (cause) {
        const unavailable = cause instanceof BridgeMissing || (cause instanceof Error && /^note (?:に ss_yr|に接続|へのリクエストに失敗.*HTTP (?:401|403))/.test(cause.message));
        if (!unavailable || signal.aborted || !sameLogin(token) || next !== 1) throw cause;
        data = await readMemberArticles(item.creator, next, token, signal);
        if (!signal.aborted) articleSource.current = "insight";
      }
    }
    if (signal.aborted || !sameLogin(token)) return;
    const rows = data.articles || [];
    failedListPage.current = 0;
    setArticles(previous => [...new Map([...(next === 1 ? [] : previous), ...rows].map(a => [a.key, a])).values()]
      .sort((left, right) => (right.publishedAt || 0) - (left.publishedAt || 0)));
    setPage(next); setMore(data.hasMore === true);
  }
  useEffect(() => {
    setMagazine(""); setMagazines([]);
    if (showPicker && !article && !page) {
      void run(signal => loadArticles(1, signal), false);
    } else if (item.action === "add" && article) {
      void run(async signal => {
        const data = await request("magazines", { article }, signal);
        if (!signal.aborted && sameLogin(token)) setMagazines(data.magazines || []);
      });
    }
    return () => operation.current?.abort();
  }, [article, retry]);
  async function submit() {
    if (pending.current || busy || done || !sameLogin(token)) return;
    if (item.action === "follow" && sessionStorage.getItem(followFlag) !== "1") return;
    if (needsArticle && !article || item.action === "add" && !magazines.some(m => m.key === magazine && !m.added)) return;
    pending.current = true;
    try {
      await run(async signal => {
        const result = await request(item.action, { creator: item.creator, article, magazine }, signal);
        if (signal.aborted || !sameLogin(token)) return;
        const success = { like: "スキしました", add: "マガジンに追加しました", follow: "フォローしました" };
        const existing = { like: "スキ済みです", add: "追加済みです", follow: "フォロー済みです" };
        setDone(result.already ? existing[item.action] : success[item.action]);
      });
    } finally { pending.current = false; }
  }
  const creatorLabel = item.name && item.name !== item.creator ? item.name + "（@" + item.creator + "）" : "@" + item.creator;
  function articleButton(choice: Choice) {
    return <button type="button" key={choice.key} aria-label={choice.title} aria-pressed={article === choice.key}
      disabled={busy || !!done} onClick={() => {
        failedListPage.current = 0; setError(""); setInstall(false);
        if (article !== choice.key) { setMagazine(""); setMagazines([]); setArticle(choice.key); }
      }}>
      <span>{choice.title}</span>{choice.publishedAt && <time dateTime={new Date(choice.publishedAt).toISOString()}>
        {new Date(choice.publishedAt).toLocaleDateString("ja-JP", { timeZone: "Asia/Tokyo" })}</time>}
    </button>;
  }
  return createPortal(<dialog ref={dialog} className="insight-owner-dialog" aria-labelledby="insight-owner-title"
    onCancel={event => { event.preventDefault(); if (!pending.current) close(); }}>
    <div className="insight-owner-heading"><h2 id="insight-owner-title">{labels[item.action]}</h2><button type="button" disabled={pending.current} onClick={close}>閉じる</button></div>
    {item.action === "follow" ? <p>{creatorLabel} をフォローしますか？</p> : <>
      {showPicker && !done && <section className="insight-owner-picker" aria-labelledby="owner-article-heading">
        <h3 id="owner-article-heading">{creatorLabel} の記事一覧</h3>
        {articles.length > 0 && <div className="insight-owner-article-list">{articles.map(articleButton)}</div>}
        {!articles.length && page > 0 && !more && !busy && <p>公開記事は見つかりませんでした。</p>}
        {more && <button type="button" disabled={busy} onClick={() => void run(signal => loadArticles(page + 1, signal), false)}>次の記事を読み込む</button>}
        {item.key && !articles.some(a => a.key === item.key) && <details className="insight-owner-history-choice">
          <summary>履歴に表示された記事</summary>{articleButton({ key: item.key, title: item.title || item.key })}
        </details>}
      </section>}
      {article && <p>対象記事　<a href={"https://note.com/n/" + article} target="_blank" rel="noreferrer">{articleTitle}</a></p>}
      {item.action === "add" && article && !done && <label>追加先マガジン<select value={magazine} disabled={busy} onChange={e => setMagazine(e.target.value)}>
        <option value="">マガジンを選択</option>{magazines.map(m => <option key={m.key} value={m.key} disabled={m.added}>{m.title}{m.added ? "（追加済み）" : ""}</option>)}
      </select></label>}
      {item.action === "add" && article && !busy && !error && !done && !magazines.length && <p>追加できるマガジンは見つかりませんでした。</p>}
    </>}
    <div role="status" aria-live="polite">{busy ? (showPicker && !article ? "記事一覧を読み込み中…" : "確認中…") : done || error}</div>
    {error && <div className="insight-owner-retry">{install && <><p>noteにログイン中のブラウザで専用ツールを追加し、INSIGHTを開き直してください。</p><a href="./insight-owner-actions.user.js" target="_blank" rel="noreferrer">専用ツールをインストール</a></>}
      <button type="button" onClick={() => { if (failedListPage.current) void run(signal => loadArticles(failedListPage.current, signal), false); else { setError(""); setInstall(false); setRetry(n => n + 1); } }}>再確認</button></div>}
    {!done && <button className="insight-owner-submit" type="button" disabled={busy || install || (needsArticle && !article) || (item.action === "add" && !magazine)}
      onClick={() => void submit()}>{item.action === "add" ? "選んだマガジンに追加" : labels[item.action] + "する"}</button>}
  </dialog>, document.body);
}
