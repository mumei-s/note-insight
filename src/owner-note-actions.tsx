import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ACTIVE_ACCOUNT_KEY, EXPLICIT_LOGOUT_KEY_PREFIX, INSIGHT_TOKEN_KEY } from "./insight-account-store";
import "./owner-note-actions.css";

type Action = "like" | "add" | "follow";
type Props = { creator?: string | null; article?: string | null; creatorName?: string | null; articleTitle?: string | null };
type Target = { creator: string; key: string; author: string; name: string; title: string };
type Selection = Target & { action: Action };
type Choice = { key: string; title: string; added?: boolean };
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
function targetFor({ creator, article, creatorName, articleTitle }: Props): Target {
  const value = String(article || "").trim(), path = noteUrl(value)?.pathname || "";
  const match = path.match(/^\/(?:([a-z0-9_-]+)\/)?n\/(n[\da-f]{12})\/?$/i);
  // Do not turn a magazine, dashboard, or notification destination into a person.
  const profile = String(creator || "").trim(), user = noteUrl(profile)?.pathname.match(/^\/([a-z0-9_-]+)\/?$/i);
  const author = validHandle(match?.[1] || "");
  const actor = validHandle(user?.[1] || profile.replace(/^@/,""));
  return { creator: actor || author, author, key: match?.[2] || (keyPattern.test(value) ? value : ""),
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
  const [article, setArticle] = useState(item.key && (!item.creator || item.creator === item.author) ? item.key : "");
  const [articles, setArticles] = useState<Choice[]>([]), [page, setPage] = useState(0), [more, setMore] = useState(false);
  const [magazines, setMagazines] = useState<Choice[]>([]), [magazine, setMagazine] = useState("");
  const [install, setInstall] = useState(false), [busy, setBusy] = useState(false), [done, setDone] = useState("");
  const [error, setError] = useState(""), [retry, setRetry] = useState(0);
  const operation = useRef<AbortController | null>(null);
  const needsArticle = item.action !== "follow";
  const showPicker = needsArticle && !!item.creator && (!item.key || item.creator !== item.author);
  const articleTitle = article === item.key ? item.title || article : articles.find(a => a.key === article)?.title || article;
  useEffect(() => {
    const el = dialog.current;
    if (el && typeof el.showModal === "function") el.showModal(); else el?.setAttribute("open","");
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { operation.current?.abort(); document.body.style.overflow = previous; };
  }, []);
  async function run(work: (signal: AbortSignal) => Promise<void>) {
    const controller = new AbortController();
    operation.current?.abort(); operation.current = controller;
    const valid = () => !controller.signal.aborted && sameLogin(token);
    setBusy(true); setError(""); setInstall(false);
    try {
      if (!valid()) throw new Error("ss_yr でログインし直してください");
      await request("probe", {}, controller.signal);
      if (!valid()) return;
      await work(controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) { setError(cause instanceof Error ? cause.message : "操作を確認できませんでした"); setInstall(cause instanceof BridgeMissing); }
    } finally { if (!controller.signal.aborted) setBusy(false); }
  }
  async function loadArticles(next: number, signal: AbortSignal) {
    const data = await request("articles", { creator: item.creator, page: next }, signal);
    if (signal.aborted || !sameLogin(token)) return;
    const rows = data.articles || [];
    setArticles(previous => Array.from(new Map([...(next === 1 ? [] : previous), ...rows].map(a => [a.key, a])).values()));
    setPage(next); setMore(data.hasMore === true && rows.length > 0);
  }
  useEffect(() => {
    setMagazine(""); setMagazines([]);
    void run(async signal => {
      if (showPicker && !article && !page) await loadArticles(1, signal);
      if (item.action === "add" && article && !signal.aborted) {
        const data = await request("magazines", { article }, signal);
        if (!signal.aborted && sameLogin(token)) setMagazines(data.magazines || []);
      }
    });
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
  return createPortal(<dialog ref={dialog} className="insight-owner-dialog" aria-labelledby="insight-owner-title"
    onCancel={event => { event.preventDefault(); if (!pending.current) close(); }}>
    <div className="insight-owner-heading"><h2 id="insight-owner-title">{labels[item.action]}</h2><button type="button" disabled={pending.current} onClick={close}>閉じる</button></div>
    {item.action === "follow" ? <p>{creatorLabel} をフォローしますか？</p> : <>
      {showPicker && <><label>対象の記事<select value={article} disabled={busy || !!done} onChange={e => setArticle(e.target.value)}>
        <option value="">記事を選択</option>
        {item.key && <optgroup label="履歴に表示された記事"><option value={item.key}>{item.title || item.key}</option></optgroup>}
        <optgroup label={creatorLabel + " の記事"}>{articles.filter(a => a.key !== item.key).map(a => <option value={a.key} key={a.key}>{a.title}</option>)}</optgroup>
      </select></label>{!articles.length && page > 0 && !busy && <p>{creatorLabel} の公開記事は見つかりませんでした。</p>}
      {more && !done && <button type="button" disabled={busy} onClick={() => void run(signal => loadArticles(page + 1, signal))}>次の記事を読み込む</button>}</>}
      {article && <p>対象記事　<a href={"https://note.com/n/" + article} target="_blank" rel="noreferrer">{articleTitle}</a></p>}
      {item.action === "add" && article && !done && <label>追加先マガジン<select value={magazine} disabled={busy} onChange={e => setMagazine(e.target.value)}>
        <option value="">マガジンを選択</option>{magazines.map(m => <option key={m.key} value={m.key} disabled={m.added}>{m.title}{m.added ? "（追加済み）" : ""}</option>)}
      </select></label>}
      {item.action === "add" && article && !busy && !error && !done && !magazines.length && <p>追加できるマガジンは見つかりませんでした。</p>}
    </>}
    <div role="status" aria-live="polite">{busy ? "確認中…" : done || error}</div>
    {error && <div className="insight-owner-retry">{install && <><p>noteにログイン中のブラウザで専用ツールを追加し、INSIGHTを開き直してください。</p><a href="./insight-owner-actions.user.js" target="_blank" rel="noreferrer">専用ツールをインストール</a></>}
      <button type="button" onClick={() => setRetry(n => n + 1)}>再確認</button></div>}
    {!done && <button className="insight-owner-submit" type="button" disabled={busy || install || (needsArticle && !article) || (item.action === "add" && !magazine)}
      onClick={() => void submit()}>{item.action === "add" ? "選んだマガジンに追加" : labels[item.action] + "する"}</button>}
  </dialog>, document.body);
}
