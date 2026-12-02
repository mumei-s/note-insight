import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { readSavedInsightView } from "./insight-saved-view";
import { fetchInsightResource } from "./insight-view-lifecycle";
import { notificationInstallerHref } from "./insight-update-return";
import { openOwnerNoteHandoff, ownerNoteTransport } from "./owner-note-handoff";
import { createPortal } from "react-dom";
import { ACTIVE_ACCOUNT_KEY, EXPLICIT_LOGOUT_KEY_PREFIX, INSIGHT_TOKEN_KEY } from "./insight-account-store";
import "./owner-note-actions.css";

type Props = { creator?: string | unknown[] | null; article?: string | null; creatorName?: string | null; articleTitle?: string | null; articleThumbnail?: string | null; children?: ReactNode; fallbackHref?: string | null; className?: string };
type Target = { creator: string; key: string; hasActor: boolean; name: string; title: string; thumbnail: string };
type Choice = { key: string; title: string; added?: boolean; publishedAt?: number; thumbnail?: string };
const followFlag = "insight-owner-follow-enabled";
const OwnerContext = createContext<((item: Target) => void) | null>(null);

function imageUrl(value: unknown) {
  if (typeof value !== "string") return "";
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password ? url.href : ""; } catch { return ""; }
}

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
function targetFor({ creator, article, creatorName, articleTitle, articleThumbnail }: Props): Target {
  const value = String(article || "").trim(), path = noteUrl(value)?.pathname || "";
  const match = path.match(/^\/(?:([a-z0-9_-]+)\/)?n\/(n[\da-f]{12})\/?$/i);
  // Do not turn a magazine, dashboard, or notification destination into a person.
  const author = validHandle(match?.[1] || "");
  const actor = Array.isArray(creator) ? ownerActionCreator(...creator) : ownerActionCreator(creator);
  return { creator: actor || author, hasActor: !!actor, key: match?.[2] || (keyPattern.test(value) ? value : ""),
    thumbnail: imageUrl(articleThumbnail), name: actor ? String(creatorName || "").trim() : "", title: String(articleTitle || "").trim() };
}

function sameLogin(token: string) {
  const active = localStorage.getItem(ACTIVE_ACCOUNT_KEY);
  return !!token && localStorage.getItem(INSIGHT_TOKEN_KEY) === token &&
    (!active || active.toLowerCase() === "ss_yr") && localStorage.getItem(EXPLICIT_LOGOUT_KEY_PREFIX + "ss_yr") !== "1";
}

type Reply = { installed?: boolean; version?: string; verified?: boolean; pending?: boolean; magazineTitle?: string;  articles?: Choice[]; magazines?: Choice[]; hasMore?: boolean; already?: boolean };
class BridgeProblem extends Error { constructor(message: string, readonly code: string) { super(message); } }
function request(action: string, args: object, signal: AbortSignal, transport: ReturnType<typeof ownerNoteTransport>): Promise<Reply> {
  const prefix = transport === "notification" ? "insight-owner-bundled" : "insight-owner";
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new Error("操作を閉じました")); return; }
    const id = window.crypto.randomUUID(), origin = window.location.origin;
    function clean() { window.clearTimeout(timer); window.removeEventListener("message", receive); signal.removeEventListener("abort", abort); }
    function abort() { clean(); window.postMessage({type:prefix + "-cancel", id}, origin); reject(new Error("操作を閉じました")); }
    function receive(event: MessageEvent) {
      const data = event.data;
      if (event.origin !== origin || event.source !== window || data?.type !== prefix + "-response" || data.id !== id) return;
      clean();
      if (data.ok === true) resolve(data.result || {});
      else reject(new BridgeProblem(String(data.error || "noteで確認できませんでした"), String(data.code || "")));
    }
    const timer = window.setTimeout(() => {
      clean();
      reject(action === "probe" ? new BridgeProblem("このブラウザで本人通知ツールを更新して、INSIGHTを開き直してください。", "INSTALL") :
        new Error("noteから結果が届きませんでした。操作状況をnoteで確認してください。"));
    }, action === "probe" ? 1800 : 120000);
    signal.addEventListener("abort", abort, { once: true });
    window.addEventListener("message", receive);
    window.postMessage({ type: prefix + "-request", id, action, ...args }, origin);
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
  if (response.status === 401 || response.status === 403) throw new BridgeProblem("INSIGHTにログインし直してください。", "AUTH");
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
    articles.push({ key: target.key, title: String(row.title || target.key), thumbnail: imageUrl(row.thumbnail), publishedAt: Number.isFinite(date) ? date : undefined });
  }
  return { articles, hasMore: feed.hasNext === true };
}

export function OwnerNoteActions(props: Props) {
  const open = useContext(OwnerContext), item = targetFor(props);
  if (props.children == null) return null;
  if (!open || (!item.key && !item.creator)) {
    return props.fallbackHref ? <a className={props.className} href={props.fallbackHref} target="_blank" rel="noreferrer">{props.children}</a> : <>{props.children}</>;
  }
  const name = item.name || item.creator || item.title || "この記事";
  return <button type="button" className={["insight-owner-avatar-trigger", props.className].filter(Boolean).join(" ")}
    aria-label={name + "の記事と操作"} title={name + "の記事と操作"} onClick={event => {
      event.preventDefault(); event.stopPropagation(); open(item);
    }}>{props.children}</button>;
}

export function OwnerNoteActionProvider({ token, pendingOwnerToken = "", recheckOwner, children }: {
  token: string; pendingOwnerToken?: string; recheckOwner?: () => void; children: ReactNode;
}) {
  // The saved owner identity can reserve the in-app button, but only the verified
  // token may mount the article reader or the write controls.
  const scope = token || pendingOwnerToken;
  const [picked, setPicked] = useState<{token: string; item: Target} | null>(null), [, redraw] = useState(0);
  useEffect(() => {
    const reset = () => { sessionStorage.removeItem(followFlag); setPicked(null); };
    reset();
    const changed = () => { if (!sameLogin(scope)) reset(); redraw(n => n + 1); };
    window.addEventListener("storage", changed);
    window.addEventListener("mumei-insight-accounts", changed);
    window.addEventListener("pagehide", reset);
    return () => {
      sessionStorage.removeItem(followFlag);
      window.removeEventListener("storage", changed); window.removeEventListener("mumei-insight-accounts", changed); window.removeEventListener("pagehide", reset);
    };
  }, [scope]);
  const active = sameLogin(scope);
  return <OwnerContext.Provider value={active ? item => {
    if (!sameLogin(scope)) return;
    setPicked({token:scope, item});
    if (!token) recheckOwner?.();
  } : null}>
    {children}
    {active && picked?.token === scope && <GalleryDialog key={picked.item.creator + ":" + picked.item.key} item={picked.item} close={() => setPicked(null)}>
      {token && sameLogin(token) ? <Gallery item={picked.item} token={token} /> : <div className="insight-owner-gallery-scroll">
        <p role="status">ss_yr のログインを確認しています。</p>
        {recheckOwner && <button type="button" onClick={recheckOwner}>ログインを再確認</button>}
      </div>}
    </GalleryDialog>}
  </OwnerContext.Provider>;
}

async function callInstalledTool(action: string, args: object, token: string, signal: AbortSignal) {
  const transport = ownerNoteTransport();
  const probe = await request("probe", {}, signal, transport);
  if (!sameLogin(token) || signal.aborted) throw new Error("ログインを確認してください。");
  // Older builds use an incompatible magazine lookup and cannot open the note handoff.
  if (action !== "articles" && probe.installed) {
    const [major, minor] = (probe.version || "0.0").split(".").map(Number);
    if (!(major > 1 || major === 1 && minor >= 2))
      throw new BridgeProblem("本人通知ツールを更新して、INSIGHTを開き直してください。", "UPDATE");
  }
  return request(action, args, signal, transport);
}

function useOperation(token: string) {
  const controller = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<BridgeProblem | null>(null);
  useEffect(() => () => { controller.current?.abort(); controller.current = null; }, [token]);
  function run<T>(work: (signal: AbortSignal) => Promise<T>, complete: (value: T) => void) {
    if (controller.current || !sameLogin(token)) return;
    const active = new AbortController();
    controller.current = active; setBusy(true); setProblem(null);
    void work(active.signal).then(value => { if (!active.signal.aborted && sameLogin(token)) complete(value); })
      .catch(error => {
        if (!active.signal.aborted && sameLogin(token)) setProblem(error instanceof BridgeProblem ? error : new BridgeProblem(error?.message || "操作を確認できませんでした。", ""));
      }).finally(() => {
        if (controller.current === active) { controller.current = null; setBusy(false); }
      });
  }
  return { busy, problem, run, clearProblem: () => setProblem(null) };
}

function OperationMessage({ problem, handoff }: { problem: BridgeProblem | null; handoff?: () => void }) {
  if (!problem) return null;
  return <div className="insight-owner-message" role="status">{problem.message}
    {problem.code === "NOTE_FIRST_PARTY_REQUIRED" && handoff && <button type="button" onClick={handoff}>noteで続ける</button>}
    {(problem.code === "UPDATE" || problem.code === "INSTALL") && <a href={notificationInstallerHref({ account: "ss_yr" })}>本人通知ツールを設定・更新</a>}
  </div>;
}

function FollowControl({ creator, name, token }: { creator: string; name: string; token: string }) {
  const [enabled, setEnabled] = useState(false), [confirm, setConfirm] = useState(false);
  const [finished, setFinished] = useState(false), [message, setMessage] = useState("");
  const op = useOperation(token);
  const followButton = useRef<HTMLButtonElement>(null), cancelButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (confirm) cancelButton.current?.focus({preventScroll:true}); }, [confirm]);
  function cancel() {
    setConfirm(false);
    followButton.current?.focus({preventScroll:true});
  }
  useEffect(() => { sessionStorage.removeItem(followFlag); return () => sessionStorage.removeItem(followFlag); }, []);
  function submit(handoff = false) {
    if (!enabled || !confirm || sessionStorage.getItem(followFlag) !== "1") return;
    op.run<Reply>(signal => handoff ? openOwnerNoteHandoff({action:"follow", creator}, token, signal) : callInstalledTool("follow", {creator}, token, signal), result => {
      setMessage(result.pending || result.verified === false ? "noteでフォロー状態を確認してください。" : result.already ? "フォロー済みです" : "フォローしました");
      setFinished(true); setConfirm(false);
    });
  }
  return <div className="insight-owner-follow"><div>
    <button type="button" role="switch" aria-label="フォロー操作" aria-checked={enabled} disabled={op.busy} onClick={() => {
      if (!sameLogin(token)) return;
      if (enabled) sessionStorage.removeItem(followFlag); else sessionStorage.setItem(followFlag, "1");
      setEnabled(!enabled); setConfirm(false);
    }}>フォロー操作 <b>{enabled ? "ON" : "OFF"}</b></button>
    <button ref={followButton} type="button" disabled={!enabled || op.busy || finished} aria-expanded={confirm}
      onClick={() => { if (enabled && !confirm) setConfirm(true); }}>フォロー</button>
  </div>
  {confirm && <fieldset className="insight-owner-follow-confirm">
    <legend>本当にフォローしますか？</legend>
    <p>{name && name !== creator && name !== "@" + creator ? <strong>{name} </strong> : null}@{creator}</p>
    <div><button ref={cancelButton} type="button" disabled={op.busy} onClick={cancel}>キャンセル</button>
      <button type="button" disabled={op.busy} onClick={() => submit()}>フォローする</button></div>
    <OperationMessage problem={op.problem} handoff={enabled ? () => submit(true) : undefined} />
  </fieldset>}
  <span role="status">{op.busy ? "確認中…" : message}</span></div>;
}

type SavedMagazine = { key?: string; magazineKey?: string; magazine_key?: string; url?: string; title?: string; relation?: string; meNoteId?: string; owner?: {urlname?: string}; members?: {urlname?: string}[] };
function magazineChoices(rows: unknown): Choice[] {
  const choices = new Map<string,Choice>();
  if (!Array.isArray(rows)) return [];
  for (const row of rows as SavedMagazine[]) {
    if (!row || row.meNoteId && row.meNoteId !== "ss_yr") continue;
    const related = row.relation === "owner" || row.relation === "member" ||
      row.owner?.urlname === "ss_yr" || Array.isArray(row.members) && row.members.some(member => member?.urlname === "ss_yr");
    if (!related) continue;
    const key = row.key || row.magazineKey || row.magazine_key || noteUrl(String(row.url))?.pathname.match(/\/m\/(m[0-9a-f]{12})\/?$/i)?.[1];
    if (key && /^m[0-9a-f]{12}$/i.test(key)) choices.set(key, {key, title:row.title || key});
  }
  return [...choices.values()];
}

async function readOwnerMagazines(token: string, signal: AbortSignal): Promise<Choice[]> {
  const response = await fetchInsightResource("https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-member-history", {
    method:"POST", headers:{"Content-Type":"application/json","X-Insight-Token":token},
    body:JSON.stringify({action:"magazines"}), cache:"no-store", signal
  });
  if (response.status === 401 || response.status === 403 || signal.aborted || !sameLogin(token)) return [];
  if (!response.ok) throw new Error("保存済みマガジンの一覧を取得できませんでした。");
  const data = await response.json();
  if (data.ok !== true || !Array.isArray(data.rows)) throw new Error("保存済みマガジンの一覧を確認できませんでした。");
  return magazineChoices(data.rows);
}

function ArticleCard({ row, token }: {row: Choice; token: string}) {
  const op = useOperation(token), [liked, setLiked] = useState(false);
  const [choices, setChoices] = useState<Choice[] | null>(null), [selected, setSelected] = useState("");
  const [mode, setMode] = useState<"like" | "magazines">("like");
  const [catalog, setCatalog] = useState<Choice[]>([]), [listOpen, setListOpen] = useState(false), [catalogBusy, setCatalogBusy] = useState(false);
  const listOp = useOperation(token);
  const catalogRequest = useRef<AbortController | null>(null);
  useEffect(() => () => catalogRequest.current?.abort(), [token]);
  const visibleChoices = choices?.length ? choices : catalog;
  const openPicker = listOpen && mode === "magazines";
  const [message, setMessage] = useState(""), [imgFailed, setImgFailed] = useState("");
  const [uncertain, setUncertain] = useState(""), [uncertainLike, setUncertainLike] = useState(false);
  const url = "https://note.com/n/" + row.key, cover = imageUrl(row.thumbnail);
  function finish(action: "like" | "magazines", result: Reply) {
    if (result.pending || result.verified === false) {
      setMessage("送信後の反映を確認できませんでした。記事を開いて確認してください。");
      if (action === "like") setUncertainLike(true); else setUncertain(selected || "*");
      return;
    }
    if (action === "like") { setLiked(true); setMessage(result.already ? "スキ済みです" : "スキしました"); }
    else {
      const name = result.magazineTitle || visibleChoices.find(m => m.key === selected)?.title || "マガジン";
      setMessage(name + (result.already ? "に追加済みです" : "に追加しました"));
      setSelected(""); setChoices(null); setListOpen(false);
    }
  }
  function like() {
    if (liked || uncertainLike) return;
    setMode("like"); setMessage("");
    op.run(signal => callInstalledTool("like", {article:row.key}, token, signal), result => finish("like", result));
  }
  function magazines() {
    setMode("magazines"); setMessage(""); op.clearProblem();
    if (openPicker) { setListOpen(false); setSelected(""); return; }
    setListOpen(true);
    if (choices || listOp.busy) return;
    const copy = readSavedInsightView<{rows?: SavedMagazine[]}>("magazines-last",{account:"ss_yr",token});
    const cached = magazineChoices(copy?.value?.rows);
    if (cached.length) setCatalog(cached);
    catalogRequest.current?.abort();
    const read = new AbortController(); catalogRequest.current = read; setCatalogBusy(true);
    void readOwnerMagazines(token, read.signal).then(rows => {
      if (!read.signal.aborted && sameLogin(token)) setCatalog(rows);
    }).catch(() => {}).finally(() => { if (!read.signal.aborted) setCatalogBusy(false); });
    listOp.run(signal => callInstalledTool("magazines", {article:row.key}, token, signal), data => {
      const live = data.magazines || [];
      setChoices(live);
      if (live.length) setSelected(key => live.some(m => m.key === key && !m.added) ? key : "");
    });
  }
  function add() {
    if (uncertain === "*" || selected === uncertain || !visibleChoices.some(m => m.key === selected && !m.added)) return;
    setMode("magazines");
    op.run(signal => callInstalledTool("add", {article:row.key, magazine:selected}, token, signal), result => finish("magazines", result));
  }
  function handoff() {
    op.run(signal => openOwnerNoteHandoff({action:mode, article:row.key, articleTitle:row.title, ...(mode === "magazines" && selected ? {magazine:selected} : {})}, token, signal), result => finish(mode, result));
  }
  return <article className="insight-owner-article">
    <div className="insight-owner-cover" aria-hidden="true">{cover && imgFailed !== cover
      ? <img src={cover} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setImgFailed(cover)} /> : <span>note</span>}</div>
    <div className="insight-owner-article-body">
      {row.publishedAt && <time dateTime={new Date(row.publishedAt).toISOString()}>{new Date(row.publishedAt).toLocaleDateString("ja-JP",{timeZone:"Asia/Tokyo"})}</time>}
      <a className="insight-owner-article-title" href={url} target="_blank" rel="noreferrer">{row.title}</a>
      <div className="insight-owner-card-actions">
        <button type="button" aria-pressed={liked} disabled={op.busy || liked || uncertainLike} onClick={like}>{liked ? "スキ済み" : "スキ"}</button>
        <button type="button" aria-expanded={openPicker} disabled={op.busy} onClick={magazines}>マガジン追加</button>
      </div>
    </div>
    {openPicker && <fieldset className="insight-owner-magazines"><legend>追加先マガジン</legend>
      {visibleChoices.length ? <><div>{visibleChoices.map(m => <label key={m.key}><input type="radio" name={"owner-mag-" + row.key}
        checked={selected === m.key} disabled={m.added || op.busy || uncertain === m.key || uncertain === "*"} onChange={() => setSelected(m.key)} value={m.key} />
        <span>{m.title}{m.added ? "（追加済み）" : ""}</span></label>)}</div>
        <button type="button" disabled={!selected || op.busy || !visibleChoices.some(m => m.key === selected && !m.added) || selected === uncertain || uncertain === "*"} onClick={add}>このマガジンに追加</button></> : listOp.busy || catalogBusy ? <span role="status">追加先を読み込み中…</span> : !listOp.problem ? <span>追加できるマガジンは見つかりませんでした。</span> : null}
    </fieldset>}
    {openPicker && !op.problem && <OperationMessage problem={listOp.problem} handoff={handoff} />}
    <OperationMessage problem={op.problem} handoff={handoff} />
    {(op.busy || message) && <div className="insight-owner-message" role="status">{op.busy ? "確認中…" : message}</div>}
  </article>;
}

function GalleryDialog({ item, close, children }: { item: Target; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = dialog.current;
    if (el && typeof el.showModal === "function") el.showModal(); else el?.setAttribute("open", "");
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; el?.close?.(); };
  }, []);
  const label = item.name || (item.creator ? "@" + item.creator : "記事");
  return createPortal(<dialog className="insight-owner-dialog" ref={dialog} data-creator-gallery={item.hasActor || undefined} aria-labelledby="insight-gallery-title"
    onCancel={event => {event.preventDefault(); close();}}>
    <div className="insight-owner-heading"><div><small>{item.hasActor ? "クリエイターの記事一覧" : "記事と操作"}</small><h2 id="insight-gallery-title">{label}</h2>
      {item.name && item.creator && <span>@{item.creator}</span>}</div><button type="button" autoFocus onClick={close}>閉じる</button></div>
    {children}
  </dialog>, document.body);
}

function Gallery({ item, token }: { item: Target; token: string }) {
  const source = useRef<"insight" | "tool" | null>(null);
  const [rows, setRows] = useState<Choice[]>([]), [more, setMore] = useState(false), [page, setPage] = useState(0);
  const [covers, setCovers] = useState<Record<string,string>>({});
  const attempted = useRef(new Set<string>());
  const op = useOperation(token);
  function load(next: number) {
    op.run(async signal => {
      if (source.current !== "tool") {
        try {
          const reply = await readMemberArticles(item.creator, next, token, signal);
          source.current = "insight"; return reply;
        } catch (error) {
          if (source.current === "insight" || signal.aborted || !sameLogin(token) || error instanceof BridgeProblem && error.code === "AUTH") throw error;
        }
      }
      const reply = await callInstalledTool("articles", {creator:item.creator, page:next}, token, signal);
      source.current = "tool"; return reply;
    }, data => {
      const articles = (data.articles || []).filter(r => keyPattern.test(r.key));
      setRows(previous => [...new Map([...previous, ...articles].map(r => [r.key, r])).values()].sort((a,b) => (b.publishedAt || 0) - (a.publishedAt || 0)));
      setPage(next); setMore(data.hasMore === true);
    });
  }
  useEffect(() => { if (item.hasActor) load(1); }, []);
  useEffect(() => {
    if (!sameLogin(token)) return;
    const keys = [...new Set([...rows.filter(r => !imageUrl(r.thumbnail)).map(r => r.key), ...(!item.thumbnail && item.key ? [item.key] : [])])].filter(k => !attempted.current.has(k));
    if (!keys.length) return;
    const controller = new AbortController();
    void (async () => {
      for (let i=0; i<keys.length && !controller.signal.aborted && sameLogin(token); i+=40) {
        const batch = keys.slice(i,i+40);
        try {
          const response = await fetchInsightResource("https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-article-thumbnails", {
            method:"POST", headers:{"Content-Type":"application/json","X-Insight-Token":token}, signal:controller.signal,
            body:JSON.stringify({articles:batch.map(key => ({key,url:"https://note.com/n/" + key}))})
          });
          if (!response.ok) return;
          const data = await response.json();
          if (!Array.isArray(data.rows) || controller.signal.aborted || !sameLogin(token)) return;
          const found: Record<string,string> = {};
          for (const row of data.rows) { if (batch.includes(row.key) && imageUrl(row.thumbnail)) found[row.key] = row.thumbnail; }
          batch.forEach(key => attempted.current.add(key)); setCovers(previous => ({...previous,...found}));
        } catch { return; }
      }
    })();
    return () => controller.abort();
  }, [rows, item, token]);
  const history: Choice = {key:item.key,title:item.title || item.key,thumbnail:item.thumbnail || covers[item.key]};
  return <div className="insight-owner-gallery-scroll">
      {item.creator && item.creator !== "ss_yr" && <FollowControl creator={item.creator} name={item.name} token={token} />}
      <div className="insight-owner-article-list">{(item.hasActor ? rows : item.key ? [history] : []).map(r =>
        <ArticleCard key={r.key} row={{...r, thumbnail:r.thumbnail || covers[r.key]}} token={token} />)}</div>
      {(op.busy || item.hasActor && !page && !op.problem) && <p role="status">記事一覧を読み込み中…</p>}
      {op.problem && <><OperationMessage problem={op.problem} /><button type="button" onClick={() => load(page + 1)}>再確認</button></>}
      {item.hasActor && page > 0 && !rows.length && !more && <p>公開記事は見つかりませんでした。</p>}
      {more && !op.problem && <button className="insight-owner-more" type="button" disabled={op.busy} onClick={() => load(page+1)}>次の記事を読み込む</button>}
      {item.hasActor && (page > 0 || op.problem) && item.key && !rows.some(r => r.key === item.key) && <details className="insight-owner-history-choice">
        <summary>履歴に表示された記事</summary><ArticleCard row={history} token={token} /></details>}
  </div>;
}
