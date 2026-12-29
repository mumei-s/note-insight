import {memberships,magazineLamp} from "./owner-note-membership";
import { startLegacyOwnerDevice } from "./owner-note-legacy-device";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { readSavedInsightView, writeSavedInsightView } from "./insight-saved-view";
import { fetchInsightResource } from "./insight-view-lifecycle";
import { ownerNoteTransport, listenOwnerReply, sendOwnerEnvelope, type OwnerNoteWire } from "./owner-note-handoff";
import { checkOwnerReview, markMagazineCard, callOwnerRelay, coversLikeRead, readSavedOwnerArticleStatus, readOwnerSnapshot, readOwnerArchive, requestOwnerRefresh, recheckOwnerLike, reconcileDeviceLike, OwnerRelayProblem, ownerReviews, pendingOwnerRequests, observeOwnerQueue, ownerReceiptEvent, ownerSyncEvent, type OwnerSyncDetail, type OwnerMagazineChange } from "./owner-note-remote";
import { confirmedLike } from "./owner-note-lamps";
import { rememberNativeSaves, useOwnerNoteStatus, type OwnerStatusReply } from "./owner-note-status";
import { createPortal } from "react-dom";
import { ACTIVE_ACCOUNT_KEY, EXPLICIT_LOGOUT_KEY_PREFIX, INSIGHT_TOKEN_KEY } from "./insight-account-store";
import "./owner-note-actions.css";

type Props = { creator?: string | unknown[] | null; article?: string | null; creatorName?: string | null; articleTitle?: string | null; articleThumbnail?: string | null; children?: ReactNode; fallbackHref?: string | null; className?: string };
type Target = { compactNotice?: boolean; articleAuthor: string; creator: string; key: string; hasActor: boolean; name: string; title: string; thumbnail: string };
type Choice = { owned?: boolean; relation?: string; author?: string; url?: string; excerpt?: string; key: string; title: string; added?: boolean; editable?: boolean; publishedAt?: number; thumbnail?: string; likeCount?: number | null };
const followFlag = "insight-owner-follow-enabled";
const receiptAuthMessage = "操作結果を確認するには、ss_yr でINSIGHTにログインし直してください。";
const OwnerContext = createContext<((item: Target) => void) | null>(null);

function imageUrl(value: unknown) {
  if (value && typeof value === "object") {
    const image = value as Record<string,unknown>;
    value = [image.url, image.src, image.originalUrl, image.original_url].find(candidate => typeof candidate === "string" && candidate);
  }
  if (typeof value !== "string") return "";
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password ? url.href : ""; } catch { return ""; }
}

function coverOf(source: Record<string,unknown>, magazine = false) {
  const fields = magazine
    ? ["thumbnail","coverImageUrl","cover_image_url","cover_rectangle","cover_landscape_sp","cover_landscape","cover","cover_original"]
    : ["thumbnail","eyecatch","eyecatchUrl","eyecatch_url","spEyecatch","sp_eyecatch","thumbnailExternalUrl","thumbnail_external_url","imageUrl","image_url","thumbnailUrl","thumbnail_url"];
  for (const field of fields) {
    const url = imageUrl(source[field]);
    if (url) return url;
  }
  return "";
}

function coverCandidates(src:string | undefined, size:number) {
  if (!src?.startsWith("https://assets.st-note.com/production/uploads/images/")) return;
  try {
    const url = new URL(src), query = url.searchParams;
    if (url.hash || /\.(gif|svg|apng)$/i.test(url.pathname) || query.getAll("width").length > 1) return;
    for (const key of query.keys()) if (!["width", "fit", "quality", "format"].includes(key)) return;
    if (query.has("fit") && query.get("fit") !== "bounds") return;
    const max = query.has("width") ? Number(query.get("width")) : Infinity;
    if (!(max > size) || (max !== Infinity && !Number.isSafeInteger(max))) return;
    return [size, Math.min(max, size * 2)].map(width => {
      if (width === max) return src + " " + width + "w";
      query.set("width", String(width));
      if (!url.searchParams.has("fit")) query.set("fit", "bounds");
      if (!src.includes("?")) { query.set("format","jpeg"); query.set("quality","82"); }
      return url.href + " " + width + "w";
    }).join(", ");
  } catch { return; }
}

function Cover({src,kind,onFailure,patrol=false}: {src?: string; kind:"article"|"magazine"; onFailure?: () => void; patrol?: boolean}) {
  const [failed,setFailed] = useState("");
  const [retryOriginal,setRetryOriginal] = useState("");
  const frame = useRef<HTMLSpanElement>(null);
  const [shown,setShown] = useState("");
  const lowData = typeof document !== "undefined" && document.documentElement.dataset.insightLowData === "1";
  const size = kind === "magazine" ? 160 : 320;
  const srcSet = retryOriginal === src ? undefined : coverCandidates(src,size);
  const ready = !srcSet || shown === src || typeof window === "undefined" || !window.IntersectionObserver;
  useEffect(() => {
    if (ready || !src || !frame.current || (lowData && !patrol)) return;
    let observer: IntersectionObserver | undefined;
    try {
      observer = new window.IntersectionObserver(entries => {
        if (entries.some(e => e.isIntersecting)) { setShown(src); observer?.disconnect(); }
      }, {rootMargin:"240px 0px"});
      observer.observe(frame.current);
    } catch { setShown(src); }
    return () => observer?.disconnect();
  }, [ready,src,lowData,patrol]);
  return <span ref={frame} className={"insight-owner-cover insight-owner-cover-" + kind} aria-hidden="true">
    {(!lowData || patrol) && src && src !== failed ? <img key={src} srcSet={ready ? srcSet : undefined} sizes={srcSet ? kind === "magazine" ? "64px" : "144px" : undefined} src={ready ? src : undefined} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
      onError={event => {
        if (srcSet && event.currentTarget.currentSrc !== src) { setRetryOriginal(src); return; }
        setFailed(src); onFailure?.();
      }} /> : patrol ? <span className="insight-patrol-no-cover">{src ? "画像未取得" : "見出し画像なし"}</span> : <i className="insight-owner-cover-symbol" />}
  </span>;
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
function targetFor({ creator, article, creatorName, articleTitle, articleThumbnail, className }: Props): Target {
  const value = String(article || "").trim(), path = noteUrl(value)?.pathname || "";
  const match = path.match(/^\/(?:([a-z0-9_-]+)\/)?n\/(n[\da-f]{12})\/?$/i);
  // Do not turn a magazine, dashboard, or notification destination into a person.
  const author = validHandle(match?.[1] || "");
  const actor = Array.isArray(creator) ? ownerActionCreator(...creator) : ownerActionCreator(creator);
  return { compactNotice: className?.split(/\s+/).includes("minf-personal-creator-trigger"), articleAuthor:author, creator: actor || author, hasActor: !!actor, key: match?.[2] || (keyPattern.test(value) ? value : ""),
    thumbnail: imageUrl(articleThumbnail), name: actor ? String(creatorName || "").trim() : "", title: String(articleTitle || "").trim() };
}

function sameLogin(token: string) {
  const active = localStorage.getItem(ACTIVE_ACCOUNT_KEY);
  return !!token && localStorage.getItem(INSIGHT_TOKEN_KEY) === token &&
    (!active || active.toLowerCase() === "ss_yr") && localStorage.getItem(EXPLICIT_LOGOUT_KEY_PREFIX + "ss_yr") !== "1";
}

type Transport = ReturnType<typeof ownerNoteTransport>;
type Reply = { observedAt?:number; catalogOnly?:boolean; changes?: OwnerMagazineChange[]; jobId?:string; added?:boolean; following?: boolean; states?: {key:string; liked?:boolean; added?:boolean; observedAt?:number; fresh?:boolean}[]; magazine?:string; installed?: boolean; version?: string; verified?: boolean; pending?: boolean; magazineTitle?: string;  articles?: Choice[]; magazines?: Choice[]; hasMore?: boolean; already?: boolean };
class BridgeProblem extends Error { constructor(message: string, readonly code: string, readonly transport?: Transport, readonly wire?:OwnerNoteWire, readonly minor?:number) { super(message); } }
function request(action: string, args: object, signal: AbortSignal, transport: Transport, wire:OwnerNoteWire): Promise<Reply> {
  const prefix = transport === "notification" ? "insight-owner-bundled" : "insight-owner";
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new Error("操作を閉じました")); return; }
    const id = window.crypto.randomUUID();
    function clean() { window.clearTimeout(timer); stopListening(); signal.removeEventListener("abort", abort); }
    function abort() { clean(); sendOwnerEnvelope(prefix + "-cancel", {id},wire); reject(new Error("操作を閉じました")); }
    function receive(data:Record<string,any>) {
      if (data.id !== id) return;
      clean();
      if (data.ok === true) resolve(data.result || {});
      else reject(new BridgeProblem(String(data.error || "noteで確認できませんでした"), String(data.code || ""), transport, wire));
    }
    const timer = window.setTimeout(() => {
      clean();
      if (["like","unlike","add","remove","follow","unfollow"].includes(action)) {
        resolve({pending:true}); return;
      }
      reject(action === "probe" ? new BridgeProblem("このブラウザで本人通知ツールを更新して、INSIGHTを開き直してください。", "INSTALL") :
        new Error("noteから結果が届きませんでした。操作状況をnoteで確認してください。"));
    }, action === "probe" ? 1800 : 120000);
    signal.addEventListener("abort", abort, { once: true });
    const stopListening=listenOwnerReply(prefix + "-response",wire,receive);
    sendOwnerEnvelope(prefix + "-request",{id,action,...args},wire);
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
    articles.push({ key: target.key, author:target.articleAuthor, url:row.url, excerpt:typeof row.excerpt === "string" ? row.excerpt : undefined, title: String(row.title || target.key), thumbnail: coverOf(row), publishedAt: Number.isFinite(date) ? date : undefined });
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
  useEffect(() => startLegacyOwnerDevice(token, sameLogin, async (action, args, signal) => {
    const {transport,wire}=await findBridge(3);
    if (signal.aborted || !sameLogin(token)) throw new Error("端末のログインが切り替わりました。");
    return request(action,args,signal,transport,wire);
  }),[token]);
  const [picked, setPicked] = useState<{token: string; item: Target} | null>(null), [, redraw] = useState(0);
  useEffect(() => {
    const reset = () => { sessionStorage.removeItem(followFlag); setPicked(null); };
    reset();
    const changed = () => { if (!sameLogin(scope)) reset(); redraw(n => n + 1); };
    window.addEventListener("storage", changed);
    window.addEventListener(ownerReceiptEvent,changed);
    window.addEventListener("mumei-insight-accounts", changed);
    window.addEventListener("pagehide", reset);
    return () => {
      if(previousGallery?.owner===scope)previousGallery=undefined;
      sessionStorage.removeItem(followFlag);
      window.removeEventListener(ownerReceiptEvent,changed);
      window.removeEventListener("storage", changed); window.removeEventListener("mumei-insight-accounts", changed); window.removeEventListener("pagehide", reset);
    };
  }, [scope]);
  useEffect(() => { if (token && sameLogin(token)) return observeOwnerQueue(token); }, [token]);
  useEffect(() => { if (token && sameLogin(token)) return rememberNativeSaves(token); }, [token]);
  const active = sameLogin(scope);
  return <OwnerContext.Provider value={active ? item => {
    if (!sameLogin(scope)) return;
    setPicked({token:scope, item});
    if (!token) recheckOwner?.();
  } : null}>
    {children}
    {active && picked?.token === scope && <GalleryDialog key={picked.item.creator + ":" + picked.item.key} item={picked.item} close={() => setPicked(null)}>
      {token && sameLogin(token) ? <GalleryChoice item={picked.item} token={token} /> : <div className="insight-owner-gallery-scroll">
        <p role="status">ss_yr のログインを確認しています。</p>
        {recheckOwner && <button type="button" onClick={recheckOwner}>ログインを再確認</button>}
      </div>}
    </GalleryDialog>}
  </OwnerContext.Provider>;
}

// Probe both installed packages, then send the operation to exactly one of them.
// A notification marker can outlive the package that originally set it.
type Connection = { transport: Transport; wire:OwnerNoteWire; minor: number };
const channels = new Map<string, {doc:Document; until:number; probe:Promise<Connection>}>();
function probeChannel(transport:Transport, wire:OwnerNoteWire): Promise<Connection> {
  const key = transport + ":" + wire;
  const cached = channels.get(key);
  if (cached && cached.doc === document && cached.until > Date.now()) return cached.probe;
  const probe = request("probe",{},new AbortController().signal,transport,wire).then((reply):Connection=>{
    if (reply.installed !== true) throw new Error("連携を確認できません。");
    const [major, minor] = String(reply.version || "").split(".").map(Number);
    return {transport,wire,minor:major > 1 ? Infinity : major === 1 && minor >= 0 ? minor : 0};
  });
  channels.set(key,{doc:document,until:Date.now()+6000,probe});
  return probe;
}
async function findBridge(minimum:number, preferredMinor = 3):Promise<Connection> {
  const preferred = ownerNoteTransport();
  const transports:Transport[] = [preferred,preferred === "notification" ? "standalone" : "notification"];
  const probes = transports.flatMap(transport => (["dom","message"] as const).map(wire=>probeChannel(transport,wire)));
  const compatible = (minimumMinor:number) => Promise.any(probes.map(async probe=>{
    const connection = await probe;
    if (connection.minor < minimumMinor) throw new Error("この連携は未対応です。");
    return connection;
  }));
  try { return await compatible(Math.max(preferredMinor,minimum)); } catch {
    if (minimum < preferredMinor) { try {return await compatible(minimum);} catch { /* Native target below. */ } }
    throw new BridgeProblem("noteで操作できます。","NATIVE");
  }
}
function readStatus(args: {creator?:string; articles?:string[]}, token: string, signal: AbortSignal) {
  return callOwnerRelay("status", args, token, signal);
}
function hasOwnerDevice() {
  const root=document.documentElement;
  return root.hasAttribute("data-insight-owner-bridge") || root.getAttribute("data-insight-owner-device")==="1";
}
async function readConnectedLikes(args: {articles?:string[]}, token:string, signal:AbortSignal, since=0):Promise<OwnerStatusReply> {
  if (!sameLogin(token) || signal.aborted) return {};
  if (!hasOwnerDevice()) {
    // Start the visible batch now, not after the follow request and the first
    // intersection event. Reuse any pending check from a previous opening.
    const keys=(args.articles||[]).slice(0,4);
    const jobs=pendingOwnerRequests(token);
    const waitingFor=keys.filter(key=>jobs.some(j=>(!since || j.createdAt>=since) && (
      coversLikeRead(j,key) ||
      j.article===key && (j.action==="like" || j.action==="unlike"))));
    const articles=keys.filter(key=>!waitingFor.includes(key));
    if (!articles.length) return {waitingFor,checked:keys};
    const result=await requestOwnerRefresh("status",{articles,fields:["liked"]},token,signal,since);
    return {...result,checked:keys,waitingFor:result.pending ? keys : waitingFor};
  }
  const {transport,wire}=await findBridge(3);
  if (!sameLogin(token) || signal.aborted) return {};
  const result=await request("status",{articles:args.articles,fields:["liked"]},signal,transport,wire);
  if (since && sameLogin(token) && !signal.aborted && !result.pending) {
    const row=confirmedLike(result,args.articles?.[0]||"",since,since);
    if (row) reconcileDeviceLike(token,row.key,row.liked,row.observedAt);
  }
  return {...result,checked:args.articles};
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
  return { busy, problem, run, clearProblem: () => setProblem(null),
    reportProblem: (message: string) => setProblem(new BridgeProblem(message, "")) };
}

type StatusView = ReturnType<typeof useOwnerNoteStatus>;
type StatusValue = StatusView["following"] | undefined;
function stateHint(value: StatusValue) {
  return value === true ? "確認済み・ON" : value === false ? "確認済み・OFF" : value === "loading" ? "状態を確認中" : "状態未確認";
}
function Lamp({ value }: {value:StatusValue}) {
  return <i aria-hidden="true" className="insight-owner-lamp" data-state={typeof value === "boolean" ? value ? "on" : "off" : value === "loading" ? "loading" : "unknown"} />;
}
function unverified(reply:Reply) {
  return reply.pending === true || reply.verified === false || (reply.verified !== true && typeof reply.already !== "boolean");
}
function OperationMessage({ problem }: { problem: BridgeProblem | null }) {
  return problem ? <div className="insight-owner-message" role="status">{problem.message}</div> : null;
}

function FollowControl({ creator, name, token, status }: { creator: string; name: string; token: string; status:StatusView }) {
  const [enabled, setEnabled] = useState(false), [confirm,setConfirm] = useState<"follow"|"unfollow"|null>(null);
  const pending = pendingOwnerRequests(token).find(job=>job.creator===creator && (job.action==="follow" || job.action==="unfollow"));
  const [syncProblem,setSyncProblem] = useState("");
  const op = useOperation(token);
  const followButton = useRef<HTMLButtonElement>(null), cancelButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (confirm) cancelButton.current?.focus({preventScroll:true}); }, [confirm]);
  useEffect(() => {
    function sync(event:Event) {
      const info=(event as CustomEvent<OwnerSyncDetail>).detail;
      if (!sameLogin(token) || info.creator!==creator || !["follow","unfollow"].includes(info.action)) return;
      if (info.error || !info.result || unverified(info.result)) {
        setSyncProblem(info.error || "フォローの状態を確認できませんでした。");status.refreshFollowing();
      } else {setSyncProblem("");status.setFollowing(info.action==="follow");}
    }
    window.addEventListener(ownerSyncEvent,sync);
    return ()=>window.removeEventListener(ownerSyncEvent,sync);
  },[token,creator,status.setFollowing,status.refreshFollowing]);
  function cancel() { setConfirm(null); op.clearProblem(); followButton.current?.focus({preventScroll:true}); }
  useEffect(() => { sessionStorage.removeItem(followFlag); return () => sessionStorage.removeItem(followFlag); }, []);
  const following = status.following;
  function submit() {
    if (!enabled || !confirm || sessionStorage.getItem(followFlag) !== "1") return;
    const action = confirm;
    op.run<Reply>(signal => callOwnerRelay(action,{creator,confirmed:true},token,signal), result => {
      setConfirm(null);
      if (result.pending && result.jobId) return;
      if (unverified(result)) {setSyncProblem("フォローの状態を確認できませんでした。");status.refreshFollowing();}
      else {setSyncProblem("");status.setFollowing(action==="follow");}
    });
  }
  return <div className="insight-owner-follow"><div>
    <button type="button" role="switch" aria-label="フォロー操作" aria-checked={enabled} disabled={op.busy} onClick={() => {
      if (!sameLogin(token)) return;
      if (enabled) sessionStorage.removeItem(followFlag); else sessionStorage.setItem(followFlag, "1");
      setEnabled(!enabled); setConfirm(null); op.clearProblem();
    }}>フォロー操作 <b>{enabled ? "ON" : "OFF"}</b></button>
    <button ref={followButton} type="button" disabled={!enabled || op.busy || !!pending} aria-expanded={!!confirm}
      aria-description={stateHint(following)} title={following===true?"フォローを解除":stateHint(following)}
      onClick={() => { if (enabled && !confirm) setConfirm(following === true ? "unfollow" : "follow"); }}>
      <Lamp value={following}/>{following === true ? "フォロー中" : "フォロー"}</button>
  </div>
  {confirm && <fieldset className="insight-owner-follow-confirm">
    <legend>{confirm==="follow" ? "本当にフォローしますか？" : "本当にフォローを解除しますか？"}</legend>
    <p>{name && name !== creator && name !== "@" + creator ? <strong>{name} </strong> : null}@{creator}</p>
    <div><button ref={cancelButton} type="button" disabled={op.busy} onClick={cancel}>キャンセル</button>
      <button type="button" disabled={op.busy} onClick={() => submit()}>{confirm==="follow"?"フォローする":"フォローを解除"}</button></div>
    <OperationMessage problem={op.problem}/>
  </fieldset>}
  {pending && <span role="status">{pending.authRequired ? receiptAuthMessage : pending.running?"連携端末で処理中・反映待ち":pending.acknowledged ? "受付済み・連携端末の反映待ち" : "フォロー変更の受付を確認中…"}</span>}
  {syncProblem && <span role="status">{syncProblem}</span>}</div>;
}

type SavedMagazine = Record<string,unknown> & { key?: string; magazineKey?: string; magazine_key?: string; url?: string; title?: string; relation?: string; meNoteId?: string; owner?: {urlname?: string}; members?: {urlname?: string}[] };
type CatalogChoice = Choice & { recentKeys?:string[] };
function magazineChoices(rows: unknown): CatalogChoice[] {
  const choices = new Map<string,CatalogChoice>();
  if (!Array.isArray(rows)) return [];
  for (const row of rows as SavedMagazine[]) {
    if (!row || row.meNoteId && row.meNoteId !== "ss_yr") continue;
    const related = row.relation === "owner" || row.relation === "member" ||
      row.owner?.urlname === "ss_yr" || Array.isArray(row.members) && row.members.some(member => member?.urlname === "ss_yr");
    if (!related) continue;
    const key = row.key || row.magazineKey || row.magazine_key || noteUrl(String(row.url))?.pathname.match(/\/m\/(m[0-9a-f]{12})\/?$/i)?.[1];
    if (key && /^m[0-9a-f]{12}$/i.test(key)) {
      const recentKeys = Array.isArray(row.recentArticles) ? row.recentArticles.map(entry =>
        entry?.key || targetFor({article:entry?.url}).key).filter(key => keyPattern.test(key)) : [];
      choices.set(key, {key, title:row.title || key, thumbnail:coverOf(row,true),
        owned:row.relation === "owner" || row.owner?.urlname === "ss_yr", ...(recentKeys.length ? {recentKeys} : {})});
    }
  }
  return [...choices.values()];
}

async function readOwnerMagazines(token:string, signal:AbortSignal):Promise<CatalogChoice[]> {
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

type PickerCache = {token:string; catalog:CatalogChoice[]; checkedAt:number; loading?:Promise<void>; articles:Map<string,Choice[]>};
let pickerCache:PickerCache | undefined;
function ownerPickerCache(token:string): PickerCache {
  if (pickerCache?.token === token) return pickerCache;
  const scope={account:"ss_yr",token};
  const copy=readSavedInsightView<CatalogChoice[]>("owner-picker-catalog",scope);
  const last=readSavedInsightView<{article:string; rows:Choice[]}>("owner-picker-last-article",scope)?.value;
  const catalog=Array.isArray(copy?.value) ? copy.value :
    magazineChoices(readSavedInsightView<{rows?:SavedMagazine[]}>("magazines-last",scope)?.value?.rows);
  pickerCache={token,catalog,checkedAt:0,articles:new Map()};
  if (last && keyPattern.test(last.article) && Array.isArray(last.rows)) pickerCache.articles.set(last.article,last.rows);
  return pickerCache;
}
function savePickerRows(cache:PickerCache,article:string,rows:Choice[]) {
  if (!sameLogin(cache.token)) return;
  cache.articles.delete(article);
  cache.articles.set(article,rows);
  if (cache.articles.size>48) cache.articles.delete(cache.articles.keys().next().value!);
  writeSavedInsightView("owner-picker-last-article",{account:"ss_yr",token:cache.token},{article,rows});
}
function primeCatalog(cache:PickerCache) {
  if (cache.loading) return cache.loading;
  if (cache.checkedAt>Date.now()-60000) return Promise.resolve();
  const signal=new AbortController().signal;
  cache.loading=(async()=>{
    let rows:CatalogChoice[] | undefined;
    try {
      const snapshot=await readOwnerSnapshot("catalog",{},cache.token,signal);
      if (Array.isArray(snapshot?.magazines)) rows=snapshot.magazines.map(({added:_,...magazine})=>magazine);
    } catch(error) {
      if (!sameLogin(cache.token) || error instanceof OwnerRelayProblem && error.code==="AUTH") return;
    }
    if (!sameLogin(cache.token)) return;
    // Older linked devices published magazine history before a separate catalog existed.
    rows ??= await readOwnerMagazines(cache.token,signal);
    if (!sameLogin(cache.token)) return;
    cache.catalog=rows;cache.checkedAt=Date.now();
    writeSavedInsightView("owner-picker-catalog",{account:"ss_yr",token:cache.token},rows);
  })().finally(()=>{cache.loading=undefined;});
  return cache.loading;
}

// A gallery shares its saved choices immediately. Only opening a picker
// requests the catalog, independently of the article's membership check.
function usePickerCatalog(token:string) {
  const cache=ownerPickerCache(token);
  const [requested,setRequested]=useState(false);
  const [catalog,setCatalog]=useState(cache.catalog), [catalogBusy,setCatalogBusy]=useState(!cache.checkedAt);
  useEffect(()=>{
    if (!requested) return;
    let active=true;
    void primeCatalog(cache).then(()=>{if(active && sameLogin(token))setCatalog(cache.catalog);})
      .catch(()=>{}).finally(()=>{if(active)setCatalogBusy(false);});
    return ()=>{active=false;};
  },[cache,token,requested]);
  return {cache,catalog,catalogBusy,requestCatalog:()=>setRequested(true)};
}

function articleLink(row:Choice) {
  if (!keyPattern.test(row.key)) return "";
  const target = targetFor({article:row.url});
  if (target.key && target.key !== row.key) return "";
  const author = target.articleAuthor || ownerActionCreator(row.author);
  return author ? "https://note.com/" + author + "/n/" + row.key : "";
}

function ArticleHeading({row, cover, onCoverError}: {row:Choice;cover:string;onCoverError?:()=>void}) {
  const url = articleLink(row);
  const author = targetFor({article:url}).articleAuthor;
  const excerpt = typeof row.excerpt === "string" ? row.excerpt.trim() : "";
  const timestamp = typeof row.publishedAt === "number" ? new Date(row.publishedAt) : null;
  return <details className="insight-owner-article-details">
    <summary>
      <Cover kind="article" src={cover} onFailure={onCoverError} />
      <span className="insight-owner-article-body">
        {timestamp && Number.isFinite(timestamp.valueOf()) && <time dateTime={timestamp.toISOString()}>{timestamp.toLocaleDateString("ja-JP",{timeZone:"Asia/Tokyo"})}</time>}
        <span className="insight-owner-article-title">{row.title}</span>
      </span>
    </summary>
    <div className="insight-owner-article-info">
      {author && <span>@{author}</span>}
      {excerpt && <p>{excerpt}</p>}
      {url ? <a data-owner-note-original="" href={url} target="_blank" rel="noopener noreferrer">noteで記事を開く ↗</a> :
        !excerpt && <span>記事ID　{row.key}</span>}
    </div>
  </details>;
}

type MagazineChange = { magazine:string; added:boolean };
type MagazineOutcome = { state:"failed"|"unverified"; message:string; added:boolean };

function mergeMagazineChoices(live: Choice[] | null, saved: Choice[]) {
  const readable = new Map((live || []).map(m => [m.key,m]));
  const stored = new Map(saved.map(m => [m.key,m]));
  const source = live?.some(m => m.owned === true || m.relation === "owner") ? [...live,...saved] : [...saved,...(live || [])];
  const keys = [...new Set(source.map(m => m.key))].filter(key => !live || readable.has(key));
  return keys.map(key => {
    const current = readable.get(key), prior = stored.get(key);
    return { ...prior, ...current, key, title:current?.title || prior?.title || key,
      added:typeof current?.added === "boolean" ? current.added : prior?.added,
      owned:current?.owned ?? (current?.relation ? current.relation === "owner" : prior?.owned),
      thumbnail:current?.thumbnail || prior?.thumbnail };
  }).sort((a,b) => Number(b.owned === true) - Number(a.owned === true));
}

// A tap is local feedback, never proof of delivery. Use one timer per active
// card, with the original submission time even when the panel was reopened.
function useLateWrites(ages:number[]) {
  const [,tick]=useState(0);
  const now=Date.now();
  const due=Math.min(...ages.map(at=>at+15000).filter(at=>at>now));
  useEffect(()=>{
    if (!Number.isFinite(due)) return;
    const timer=window.setTimeout(()=>tick(n=>n+1),Math.max(1,due-Date.now()+1));
    return ()=>window.clearTimeout(timer);
  },[due]);
  return (at:number)=>now-at>=15000;
}

function SyncLabel({text,phase}:{text:string;phase:string}) {
  return <span className="insight-owner-sync-label" role="status">
    <span>{text}</span><small>{phase}<span className="insight-owner-sr">・noteへの反映待ち</span></small>
  </span>;
}

function ArticleCard({ row, token, status,cache,catalog,catalogBusy,requestCatalog,onCoverError,patrolHeading,patrolAction,patrolReader,showMagazineLamp=false }: ReturnType<typeof usePickerCatalog> & {row: Choice; token: string; status:StatusView;
  onCoverError?: () => void;patrolHeading?: (likeState:ReactNode)=>ReactNode; showMagazineLamp?:boolean;patrolAction?: ReactNode;patrolReader?: ReactNode}) {
  // A slow like acknowledgement must not hold the magazine picker (or vice versa).
  const op = useOperation(token), listOp = useOperation(token), batchOp = useOperation(token);
  const lookup = useOperation(token), likeStarted = useRef(0);
  const [choices, setChoices] = useState<Choice[] | null>(null);
  const [selected,setSelected] = useState<string[]>([]), [outcomes,setOutcomes] = useState<Record<string,MagazineOutcome>>({});
  const [listOpen,setListOpen] = useState(false);
  const [query,setQuery] = useState(""), [batchMessage,setBatchMessage] = useState("");
  const [confirm,setConfirm] = useState<"unlike"|"magazines"|null>(null);
  const [review,setReview] = useState<(MagazineChange & {title:string})[]>([]);
  const [likeNotice,setLikeNotice] = useState("");
  const [checkLike,setCheckLike] = useState(false);
  const articleEl=useRef<HTMLElement>(null);
  const confirmed=memberships(token,row.key);
  const confirmedIds=Object.values(confirmed).flatMap(r=>r.jobId?[r.jobId]:[]).join(",");
  const [reviewBusy,setReviewBusy]=useState(false);
  const visibleChoices = listOpen || choices ? mergeMagazineChoices(choices,catalog.map(m=>
    m.recentKeys?.includes(row.key) ? {...m,added:true} : m)).map(m=>
      confirmed[m.key]?{...m,added:confirmed[m.key].added}:m) : [];
  const needle = query.trim().toLocaleLowerCase("ja");
  const shownChoices = visibleChoices.filter(m => !needle || m.title.toLocaleLowerCase("ja").includes(needle));
  const pending = pendingOwnerRequests(token);
  // Project only the current session's matching receipts. Pending changes never
  // enter the confirmed lamp store, catalog, history filters or handling flags.
  const jobs = pending.filter(job => job.article === row.key);
  const reviews=ownerReviews(token).filter(r=>r.article===row.key);
  const likeReview=reviews.find(r=>!r.magazine);
  const magazineReviews=reviews.filter(r=>r.magazine);
  const needsReview=magazineReviews.length>0;
  // A targeted read may resolve the review while this picker stays mounted.
  // Discard its old warning and selection before the next paint.
  useLayoutEffect(()=>{
    const resolved=Object.keys(outcomes).filter(key=>confirmed[key]&&!magazineReviews.some(r=>r.magazine===key));
    if(!resolved.length)return;
    setOutcomes(previous=>Object.fromEntries(Object.entries(previous).filter(([key])=>!resolved.includes(key))));
    setSelected(previous=>previous.filter(key=>!resolved.includes(key)));
    setBatchMessage("追加状況を再確認しました。");
  },[confirmed,outcomes,magazineReviews]);
  const unresolved=(key:string)=>magazineReviews.some(r=>r.magazine===key && r.state==="unknown");
  const waiting = new Map(jobs.flatMap(job => (job.changes || []).map(change => [change.magazine,{job,added:change.added}] as const)));
  const batches = jobs.filter(job => job.action==="magazine-batch" && job.changes?.length);
  const late = useLateWrites(jobs.filter(job=>["like","unlike","magazine-batch"].includes(job.action)).map(job=>job.createdAt));
  const batchLate = batches.some(job=>late(job.createdAt));
  const batchAuth = batches.some(job=>job.authRequired);
  const batchPending = batches.length>0 && !batchAuth;
  const adding = batches.some(job=>job.changes?.some(c=>c.added));
  const removing = batches.some(job=>job.changes?.some(c=>!c.added));
  const protectedKey = (key:string) => waiting.has(key) || unresolved(key) || outcomes[key]?.state === "unverified";
  const readRequest = jobs.find(job => job.action === "magazines");
  function waitLabel(key:string) {
    const entry=waiting.get(key);
    if (!entry) return "";
    if (entry.job.authRequired) return "ログイン再確認";
    if (entry.job.unsent) return "未送信";
    if (late(entry.job.createdAt)) return entry.job.running?"反映未確認・処理中":"反映未確認・端末待ち";
    if (!entry.job.acknowledged && !batchOp.busy) return "受付確認中";
    return (entry.added ? "追加" : "解除") + (entry.job.acknowledged ? "・同期中" : "・送信中");
  }
  const picked = visibleChoices.filter(m => selected.includes(m.key) && m.editable !== false && !protectedKey(m.key));
  const remove = picked.filter(m => m.added === true), addCount = picked.length - remove.length;
  const submitLabel = remove.length && addCount ? "追加"+addCount+"件・解除"+remove.length+"件を反映" :
    remove.length ? (remove.length === 1 ? "このマガジンから外す" : remove.length+"件のマガジンから外す") :
    addCount > 1 ? addCount+"件のマガジンに追加" : "このマガジンに追加";
  const returnCheck=status.returnChecks?.[row.key];
  const likeRequest = jobs.find(job => job.action === "like" || job.action === "unlike");
  const liked = likeRequest && !(likeRequest.action==="unlike" && status.articles[row.key]?.liked===true) ? "loading" : returnCheck ? (returnCheck==="retry"?"error":"loading") : likeReview?.state==="unknown" || checkLike ? "unknown" : status.articles[row.key]?.liked;
  const addedStatus = status.articles[row.key]?.added;
  const added = magazineLamp(confirmed) ?? (typeof addedStatus==="boolean" ? addedStatus :
    cache.articles.get(row.key)?.some(entry=>entry.added===true) ? true : addedStatus);
  useLayoutEffect(()=>{
    if(!confirmedIds || batchPending || batchAuth || needsReview || !(listOpen || showMagazineLamp && typeof added==="boolean"))return;
    const card=articleEl.current;
    if(!card)return;
    const details=card.closest("details");
    const record=()=>{
      if(!document.hidden && !card.closest("details:not([open])") && card.getClientRects().length)
        markMagazineCard(token,confirmedIds.split(","));
    };
    record();
    details?.addEventListener("toggle",record);
    document.addEventListener("visibilitychange",record);
    return ()=>{
      details?.removeEventListener("toggle",record);
      document.removeEventListener("visibilitychange",record);
    };
  },[confirmedIds,token,batchPending,batchAuth,needsReview,listOpen,showMagazineLamp,added]);
  const likePending = !!likeRequest;
  const likeLate = !!likeRequest && late(likeRequest.createdAt);
  const likeSync = likeRequest?.action==="like" && !likeRequest.authRequired && (likeRequest.acknowledged || likeRequest.unsent || op.busy);
  const likeText = likeLate ? "スキ未確認" : "スキ";
  const likePhase = likeRequest?.unsent ? "未送信" : likeLate ? (likeRequest?.running?"処理中":"端末待ち") : likeRequest?.acknowledged ? "同期中" : "送信中";
  const batchText = batchLate ? "未確認" : adding && removing ? "変更" : adding ? "追加" : "解除";
  const batchPhase = batches.some(job=>job.unsent) ? "未送信" : batches.some(job=>!job.acknowledged) ? (batchOp.busy?"送信中":"受付確認中") :
    batchLate ? (batches.some(job=>job.running)?"処理中":"端末待ち") : "同期中";
  const statusRequest = pending.find(job=>coversLikeRead(job,row.key) && job.createdAt>=status.lastReturn(row.key));
  // A status read never consumes a tap intended for a like. The device applies
  // a positive like idempotently. Removing one always has its own confirmation.
  const unknownLike=!returnCheck && typeof liked!=="boolean" && !likePending && !checkLike && likeReview?.state!=="unknown";
  const readingLike=lookup.busy || returnCheck==="checking" || liked==="loading" && !statusRequest && !returnCheck && !likePending;
  const receipt=likeRequest || (typeof liked!=="boolean" ? statusRequest : undefined);
  const label=receipt?.authRequired ? "要再ログイン" : receipt?.unsent ? "未送信" : receipt?.running ? "確認中" :
    receipt?.acknowledged ? "連携端末待ち" : receipt ? "受付確認中" :
    liked===true ? "スキ済み" : liked===false ? "未スキ" : readingLike ? "確認中" : "未確認";
  const likeState=<span className="insight-like-state" role="status">{label}</span>;
  // A verified return also resolves any earlier "unconfirmed" message on this card.
  useEffect(()=>{
    if (!returnCheck && status.lastReturn(row.key)>likeStarted.current && typeof liked==="boolean") {
      setCheckLike(false); setLikeNotice(""); lookup.clearProblem();
    }
  },[returnCheck,liked,row.key,status.lastReturn]);
  function verifyExistingLike() {
    if (!checkLike) setLikeNotice("");
    const start=likeStarted.current, requestedAt=Date.now();
    const since=status.lastReturn(row.key);
    lookup.run(signal => hasOwnerDevice()
      ? readConnectedLikes({articles:[row.key]},token,signal)
      : recheckOwnerLike(row.key,token,signal,since),result => {
      if (!result || start!==likeStarted.current || requestedAt<status.lastReturn(row.key) || result.pending) return;
      receiveLikeState(result,true,requestedAt);
    });
  }
  const cover = imageUrl(row.thumbnail);

  function receiveList(data:Reply, requestedAt:number) {
    if (data.pending && data.jobId) return;
    if (!Array.isArray(data.magazines)) {
      listOp.reportProblem("追加先のマガジン一覧を確認できませんでした。");
      return;
    }
    listOp.clearProblem();
    const prior=cache.articles.get(row.key) || [];
    const priorByKey=new Map(prior.map(m=>[m.key,m]));
    const latest=memberships(token,row.key);
    const current = data.magazines.map(m => {
      const proof = latest[m.key];
      const previous=priorByKey.get(m.key);
      return {...m,thumbnail:coverOf(m,true),added:proof ? proof.added :
        data.catalogOnly && typeof m.added !== "boolean" ? previous?.added : m.added};
    });
    const present = new Set(current.map(m => m.key));
    const retained = prior.filter(m => !present.has(m.key) && latest[m.key] && latest[m.key].at >= (data.observedAt??requestedAt));
    const rows=[...current,...retained];
    setChoices(rows);savePickerRows(cache,row.key,rows);
    if (current.some(m => m.added === true)) status.setArticle(row.key,{added:true});
    else if (typeof data.added === "boolean" && magazineLamp(latest)===undefined && !data.catalogOnly)
      status.setArticle(row.key,{added:data.added});
  }
  async function verifyDestinations(){
    if(!magazineReviews.length){refreshCatalog(true);return;}
    if(reviewBusy)return;
    setReviewBusy(true);
    try{
      for(const entry of magazineReviews){
        if(!sameLogin(token))return;
        await checkOwnerReview(token,entry,new AbortController().signal);
      }
      if(sameLogin(token)&&ownerReviews(token).some(r=>r.article===row.key&&r.magazine))
        setBatchMessage("追加先の反映を確認できませんでした。");
    }catch{setBatchMessage("追加状況を確認できませんでした。");}
    finally{setReviewBusy(false);}
  }
  function refreshCatalog(fresh = false) {
    const requestedAt = Date.now();
    listOp.run(signal => (fresh ? requestOwnerRefresh : callOwnerRelay)("magazines",{article:row.key},token,signal),
      result => receiveList(result,requestedAt));
  }
  function magazines() {
    setConfirm(null);
    if (listOpen) { setListOpen(false); setSelected([]); setQuery(""); return; }
    setListOpen(true);
    requestCatalog();
    if (choices || listOp.busy) return;
    const saved=cache.articles.get(row.key);
    if (saved) setChoices(saved);
    refreshCatalog();
  }
  function finishBatch(changes:MagazineChange[], result:Reply, error?:string, jobId?:string, requestedAt?:number) {
    if (result.pending && result.jobId) return;
    batchOp.clearProblem();
    const verified = new Map<string,boolean>(), problems:Record<string,MagazineOutcome> = {};
    // settle already persisted the result, even if another author was open.
    // A late event can only update this card for the currently owned result.
    const latest=memberships(token,row.key), currentReviews=ownerReviews(token);
    for (const change of changes) {
      const key=change.magazine, proof=latest[key], reply=result.changes?.find(entry=>entry.magazine===key);
      const review=currentReviews.find(r=>r.article===row.key&&r.magazine===key);
      if(jobId && jobId!==proof?.jobId && jobId!==review?.jobId)continue;
      if(requestedAt && (proof?.requestedAt||0)>requestedAt && proof?.jobId!==jobId)continue;
      if(review){
        const message=reply?.error||error;
        problems[key]={state:review.state==="unknown"?"unverified":"failed",
          message:message||(review.state==="different"?"未反映です":"追加状況の再確認が必要です"),added:change.added};
      }else if(proof?.added===change.added)verified.set(key,proof.added);
    }
    if(!verified.size&&!Object.keys(problems).length)return;
    setOutcomes(previous => {
      const next = {...previous,...problems};
      for (const key of verified.keys()) delete next[key];
      return next;
    });
    if (verified.size) {
      const source=cache.articles.get(row.key) || (visibleChoices.length ? visibleChoices : catalog);
      const updated = source.map(m => verified.has(m.key) ? {...m,added:verified.get(m.key)} : m);
      if (updated.length) {setChoices(updated);savePickerRows(cache,row.key,updated);}
      const any=magazineLamp(latest);
      if(typeof any==="boolean")status.setArticle(row.key,{added:any});
      setSelected(previous => previous.filter(key => !verified.has(key)));
    }
    const failed = Object.values(problems).filter(r => r.state === "failed").length;
    const unconfirmed = Object.keys(problems).length - failed;
    setBatchMessage([verified.size && verified.size+"件反映済み",failed && failed+"件失敗",unconfirmed && unconfirmed+"件要確認"].filter(Boolean).join("・"));
  }
  function saveBatch(items: MagazineChange[]) {
    const changes = items.filter(change => {
      const entry = visibleChoices.find(m => m.key === change.magazine);
      return entry && entry.editable !== false && !protectedKey(entry.key) && entry.added !== change.added;
    }).map(({magazine,added}) => ({magazine,added}));
    if (!changes.length) {setConfirm(null);return;}
    setConfirm(null); setBatchMessage("");
    batchOp.run(signal => callOwnerRelay("magazine-batch",{article:row.key,changes},token,signal,{
      title:row.title.slice(0,100),magazines:Object.fromEntries(changes.map(c=>[c.magazine,
        (visibleChoices.find(m=>m.key===c.magazine)?.title || c.magazine).slice(0,80)]))
    }),
      result => finishBatch(changes,result));
  }
  function finishLike(action:"like"|"unlike", result?:Reply, error?:string, fromSync=false) {
    if (result?.pending && result.jobId) return;
    op.clearProblem();
    const verified = !error && result && !unverified(result);
    // Async events have already passed the gallery reader's ordering guard.
    // Never timestamp the same receipt again at component delivery time.
    if (verified && !fromSync) status.setArticle(row.key,{liked:action === "like"},undefined,result.observedAt??likeStarted.current);
    setCheckLike(!verified && !error);
    setLikeNotice(error || (!verified ? "スキの状態を確認できませんでした。" : ""));
  }
  function like(action:"like"|"unlike") {
    likeStarted.current=Date.now();lookup.clearProblem();
    setConfirm(null); setLikeNotice("");
    op.run(signal => callOwnerRelay(action,{article:row.key},token,signal,{title:row.title.slice(0,100)}), result => { if (likeStarted.current>=status.lastReturn(row.key)) finishLike(action,result); });
  }
  function receiveLikeState(result?:Reply, showMissing=false, requestedAt?:number) {
    const observed=confirmedLike(result,row.key,requestedAt??Date.now(),Math.max(status.lastReturn(row.key),likeReview?.at??0));
    if (observed) {
      if (requestedAt!==undefined) {
        status.setArticle(row.key,{liked:observed.liked},undefined,observed.observedAt);
        reconcileDeviceLike(token,row.key,observed.liked,observed.observedAt);
      }
      setCheckLike(false); setLikeNotice("");
    } else if (showMissing) {
      setLikeNotice("スキ状態を確認できませんでした。");
    }
  }
  const onSync = useRef((_event:Event) => {});
  onSync.current = event => {
    const item = (event as CustomEvent<OwnerSyncDetail>).detail;
    if (!sameLogin(token) || (item?.article !== row.key && !item?.articles?.includes(row.key))) return;
    if ((item.action==="like" || item.action==="unlike" || item.action==="status") &&
        (item.requestedAt??Infinity)<status.lastReturn(row.key)) return;
    if (item.action === "magazines") {
      if (item.error) listOp.reportProblem(item.error);
      else receiveList(item.result || {},item.requestedAt || 0);
    }
    if (item.action === "status") {
      if (!likePending && (item.requestedAt??Infinity)>=Math.max(likeStarted.current,likeReview?.at??0) &&
        (checkLike || likeReview || likeNotice)) {
        if (item.error) setLikeNotice(item.error);
        else receiveLikeState(item.result,true);
      }
    }
    if (item.action === "magazine-batch") {
      const changes = item.changes || [];
      if (changes.length) finishBatch(changes,item.result || {},item.error,item.jobId,item.requestedAt);
    }
    if (item.action === "like" || item.action === "unlike") {
      finishLike(item.action,item.result,item.error,true);
    }
  };
  useEffect(() => {
    const receive = (event:Event) => onSync.current(event);
    window.addEventListener(ownerSyncEvent,receive);
    return () => window.removeEventListener(ownerSyncEvent,receive);
  },[]);
  return <article ref={articleEl} className="insight-owner-article" data-owner-status-key={row.key}
    onClickCapture={event=>{
      if ((event.target as Element).closest?.("a[data-owner-note-original]")) status.visitArticle(row.key);
    }}>
    {patrolHeading ? patrolHeading(likeState) : <><ArticleHeading row={row} cover={cover} onCoverError={onCoverError} />{likeState}</>}
    <div className="insight-owner-card-actions" data-with-preview={patrolAction != null || undefined}>
      {patrolAction}
      <button type="button" aria-pressed={likeSync?"mixed":typeof liked==="boolean"?liked:"mixed"}
        data-syncing={likeSync || undefined} aria-busy={likePending || !!returnCheck && readingLike}
        aria-description={likeSync ? "noteへの反映待ち" : stateHint(liked)}
        title={likeSync ? "noteへの反映待ち" : liked===true?"スキを取り消す":stateHint(liked)} disabled={op.busy || likePending || checkLike && !returnCheck || (!unknownLike && liked!==false && readingLike)}
        onClick={()=>{
          op.clearProblem();
          if(returnCheck){if(statusRequest) verifyExistingLike(); else void status.checkReturnedLike(row.key);return;}
          if(liked===true){setListOpen(false);setConfirm("unlike");}
          else if(liked===false || unknownLike)like("like");
          else verifyExistingLike();
        }}>
        {likeSync ? <SyncLabel text={likeText} phase={likePhase}/> :
          <><Lamp value={liked}/>{likeRequest?.authRequired?"スキ":liked===true?"スキ済み":liked===false?"スキ":unknownLike?"スキする":(readingLike||op.busy)?"スキ確認中":"スキ状態を確認"}</>}</button>
      <button type="button" aria-label="マガジン一覧" aria-expanded={listOpen} onClick={magazines} data-syncing={batchPending || undefined}
        data-added={!batchPending && !batchAuth && !needsReview && added===true && showMagazineLamp || undefined}
        aria-description={batchPending ? "マガジンの反映待ち" : needsReview ? "追加先を要確認" : added===true ? "マガジン追加済み" :
          showMagazineLamp ? (added===false?"マガジン未追加":stateHint(added)) : undefined}>
        {batchPending ? <SyncLabel text={batchPhase==="受付確認中" ? "マガジン" : "マガジン"+batchText} phase={batchPhase}/> :
          <>{showMagazineLamp && <Lamp value={needsReview?"unknown":added}/>}マガジン一覧</>}</button>
    </div>
    {unknownLike && <button type="button" className="insight-like-lookup" disabled={readingLike}
      onClick={verifyExistingLike}>{readingLike?"スキ確認中":"スキ状態を確認"}</button>}
    {lookup.problem && !likePending && (checkLike || typeof liked!=="boolean") && <OperationMessage problem={lookup.problem} />}
    {patrolReader}
    {(likeRequest?.authRequired || batchAuth) && <span className="insight-owner-message" role="status">{receiptAuthMessage}</span>}
    {likeRequest && !likeRequest.authRequired && !likeSync && <span className="insight-owner-message" role="status">{likeLate ? "スキの反映は未確認です。" : likeRequest.acknowledged ? "スキの変更は反映待ちです。" : "スキの変更の受付を確認中…"}</span>}
    {likeReview && !likePending && !likeNotice && <span className="insight-owner-message" role="status">{likeReview.state==="unknown" ? "前回のスキ操作は未確認です。" : "前回のスキ操作を確認してください。"}</span>}
    {likeNotice && !returnCheck && <span className="insight-owner-message" role="status">{likeNotice}{checkLike && <button type="button"
      disabled={op.busy || readingLike} onClick={verifyExistingLike}>状態を再確認</button>}</span>}
    {listOpen && <fieldset className="insight-owner-magazines"><legend>マガジン一覧（複数選択）</legend>
      {visibleChoices.length > 0 && <>
        {visibleChoices.length > 7 && <input type="search" className="insight-owner-magazine-search" value={query}
          aria-label="マガジン名で絞り込み" placeholder="マガジン名で絞り込み" onChange={event=>setQuery(event.target.value)} />}
        <div className="insight-owner-magazine-list">{[true,false].map(owned => {
          const group = shownChoices.filter(m => (m.owned === true) === owned);
          return !!group.length && <div key={String(owned)}>{(owned || visibleChoices.some(m => m.owned)) &&
            <h3>{owned ? "所有マガジン" : "その他のマガジン"}</h3>}
            {group.map(m => <label key={m.key} className="insight-owner-magazine-row"
              data-selected={selected.includes(m.key) || undefined} data-added={m.added === true && !unresolved(m.key) || undefined}>
              <input type="checkbox" aria-label={m.title + (m.added === true && !unresolved(m.key) ? "（追加済み）" : "")} value={m.key}
                aria-description={waitLabel(m.key) || (m.editable === false ? "閲覧のみ" :
                  unresolved(m.key) ? "要確認" : m.added === true ? "追加済み" : m.added === false ? "未追加" : "追加状況未確認")}
                checked={selected.includes(m.key)} disabled={m.editable === false || batchOp.busy || protectedKey(m.key)}
                onChange={event => {
                  const checked = event.target.checked;
                  setSelected(previous => checked ? [...previous,m.key] : previous.filter(k => k !== m.key));
                  setConfirm(null); setBatchMessage(""); batchOp.clearProblem();
                }} />
              <Cover kind="magazine" src={m.thumbnail}/>
              <span className="insight-owner-magazine-title">{m.title}
                {m.added === true && !unresolved(m.key) && !waiting.has(m.key) && <small className="insight-owner-magazine-badge">追加済み</small>}
                {waiting.has(m.key) && <small className="insight-owner-sync-row" role="status">{waitLabel(m.key)}</small>}
                {!waiting.has(m.key) && !outcomes[m.key] && magazineReviews.some(r=>r.magazine===m.key) &&
                  <small className="insight-owner-row-error">{unresolved(m.key)?"反映未確認":"前回の変更は未反映です"}</small>}
                {!waiting.has(m.key) && outcomes[m.key] && <small className="insight-owner-row-error">{outcomes[m.key].message}</small>}
              </span>
            </label>)}</div>;
        })}
        {!shownChoices.length && <p>一致するマガジンはありません。</p>}</div>
        {confirm !== "magazines" && <button type="button" disabled={!picked.length || batchOp.busy}
          onClick={()=>{
            const items = picked.map(m => ({magazine:m.key,added:m.added !== true,title:m.title}));
            if (remove.length) {setReview(items);setConfirm("magazines");} else saveBatch(items);
          }}>{!picked.length && batchPending ? batchPhase : submitLabel}</button>}</>}
      {!visibleChoices.length && !listOp.problem && (readRequest ? <span role="status">{readRequest.authRequired ? receiptAuthMessage : "連携端末からのマガジン一覧を待っています。"}</span> : listOp.busy || catalogBusy ? <span role="status">追加先を読み込み中…</span> :
        <span>保存済みのマガジンはまだありません。</span>)}
      {listOp.problem && <span className="insight-owner-message" role="status">{listOp.problem.message}</span>}
      {(listOp.problem || needsReview) &&
        <button type="button" onClick={()=>void verifyDestinations()} disabled={reviewBusy || listOp.busy || !!readRequest}>追加状況を再確認</button>}
      {batchMessage && <span className="insight-owner-batch-status" role="status">{batchMessage}</span>}
      {confirm === "magazines" && <div className="insight-owner-inline-confirm" role="group" aria-label="マガジン変更の確認">
        <span>{review.length === 1 ? review[0].title+"から外しますか？" :
          review.filter(m => !m.added).length+"件のマガジンから外し"+(review.some(m => m.added) ?
            "、"+review.filter(m => m.added).length+"件に追加しますか？" : "ますか？")}</span>
        <button type="button" disabled={batchOp.busy} onClick={()=>setConfirm(null)}>キャンセル</button>
        <button type="button" disabled={batchOp.busy} onClick={()=>saveBatch(review)}>{review.some(m => m.added) ? "変更を反映" : "外す"}</button>
      </div>}
    </fieldset>}
    {confirm === "unlike" && <div className="insight-owner-inline-confirm" role="group" aria-label="取り消しの確認">
      <span>スキを取り消しますか？</span>
      <button type="button" disabled={op.busy} onClick={()=>setConfirm(null)}>キャンセル</button>
      <button type="button" disabled={op.busy} onClick={()=>like("unlike")}>スキを取り消す</button>
    </div>}
    {!listOpen && !batchPending && needsReview && <span className="insight-owner-message" role="status">マガジンの追加状況を確認してください。</span>}
    {batchOp.problem && <OperationMessage problem={batchOp.problem} />}
    {op.problem && <OperationMessage problem={op.problem} />}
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
  return createPortal(<dialog className="insight-owner-dialog" ref={dialog} data-creator-gallery={item.hasActor || undefined} data-notice-compact={item.compactNotice || undefined} aria-labelledby="insight-gallery-title"
    onCancel={event => {event.preventDefault(); close();}}>
    <div className="insight-owner-heading"><div><small>{item.hasActor ? "クリエイターの記事一覧" : "記事と操作"}</small><h2 id="insight-gallery-title">{label}</h2>
      {item.name && item.creator && <span>@{item.creator}</span>}</div><button type="button" autoFocus onClick={close}>閉じる</button></div>
    {children}
  </dialog>, document.body);
}

// Short-lived, single-login page reuse. Never cache follow, like, or magazine
// state here. Those are independently confirmed by the status reader.
type PageOne={rows:Choice[];source:"insight"|"tool"|"archive";at:number;more:boolean};
let previousGallery:{owner:string;pages:Map<string,PageOne>}|undefined;
function galleryPages(token:string){
  if(!previousGallery||previousGallery.owner!==token)previousGallery={owner:token,pages:new Map()};
  return previousGallery.pages;
}
function Gallery({ item, token }: { item: Target; token: string }) {
  const picker=usePickerCatalog(token);
  const previous=useRef(item.hasActor?galleryPages(token).get(item.creator):undefined);
  const hit=previous.current&&Date.now()>=previous.current.at&&Date.now()-previous.current.at<30000?previous.current:undefined;
  const source = useRef<"insight" | "tool" | "archive" | null>(hit?.source||null);
  const [rows, setRows] = useState<Choice[]>(hit?.rows||[]), [more, setMore] = useState(hit?.more||false), [page, setPage] = useState(hit?1:0);
  const [covers, setCovers] = useState<Record<string,string>>({});
  const [failedCovers,setFailedCovers] = useState<Record<string,string>>({});
  const attempted = useRef(new Set<string>());
  const op = useOperation(token);
  const savedPages=useRef(new Map<number,Choice[]>(hit?[[1,hit.rows]]:[]));
  const [waitingPage,setWaitingPage] = useState(0), [syncProblem,setSyncProblem] = useState("");
  const status = useOwnerNoteStatus(token,item.creator === "ss_yr" ? "" : item.creator,[...rows.map(r=>r.key),item.key].filter(Boolean),readStatus,false,item.hasActor?readSavedOwnerArticleStatus:undefined,readConnectedLikes);
  function acceptPage(data:Reply,next:number,background=false) {
    if (!background) {setWaitingPage(0);setSyncProblem("");}
    const articles=(data.articles||[]).filter(row=>keyPattern.test(row.key));
    if(next===1&&articles.length&&source.current&&sameLogin(token)){
      const pages=galleryPages(token);
      pages.delete(item.creator);
      if(pages.size>=24)pages.delete(pages.keys().next().value!);
      pages.set(item.creator,{rows:articles,source:source.current,more:data.hasMore===true,at:Date.now()});
    }
    savedPages.current.set(next,articles);
    const all=Array.from(savedPages.current.entries()).sort(([a],[b])=>a-b).flatMap(([,pageRows])=>pageRows);
    setRows([...new Map(all.map(row=>[row.key,row])).values()].sort((a,b)=>(b.publishedAt||0)-(a.publishedAt||0)));
    if (!background || next===page) {setPage(next);setMore(data.hasMore===true);}
  }
  function load(next: number) {
    setSyncProblem("");
    async function fetchPage(signal:AbortSignal) {
      if (source.current === "archive") {
        const archive=await readOwnerArchive(item.creator,next,token,signal);
        if (!archive) throw new Error("保存済みの記事一覧を確認できませんでした。");
        return archive;
      }
      if (source.current !== "insight") {
        try {
          const saved = await readOwnerSnapshot("articles",{creator:item.creator,page:next},token,signal);
          if (Array.isArray(saved?.articles)) { source.current="tool"; return saved; }
        } catch(error) {
          if (source.current==="tool" || signal.aborted || !sameLogin(token) || error instanceof OwnerRelayProblem && error.code==="AUTH") throw error;
        }
      }
      if (source.current !== "tool") {
        try {
          const articlePage = await readMemberArticles(item.creator,next,token,signal);
          if (source.current==="insight" || articlePage.articles?.length || articlePage.hasMore) {
            source.current="insight"; return articlePage;
          }
        } catch(error) {
          if (source.current==="insight" || signal.aborted || !sameLogin(token) || error instanceof BridgeProblem && error.code==="AUTH") throw error;
        }
        const archive=await readOwnerArchive(item.creator,next,token,signal);
        if (archive?.articles?.length) {source.current="archive"; return archive;}
      }
      source.current="tool";
      return requestOwnerRefresh("articles",{creator:item.creator,page:next},token,signal);
    }
    op.run(async signal => {
      const data=await fetchPage(signal);
      if (!data.pending) await status.preparePage([item.key,...(data.articles||[]).map(row=>row.key)],signal);
      return data;
    }, data => {
      if (data.pending) setWaitingPage(next); else acceptPage(data,next);
    });
  }
  useEffect(()=>{
    const controller=new AbortController();
    const sync=(event:Event)=>{
      const info=(event as CustomEvent<OwnerSyncDetail>).detail;
      if (!sameLogin(token) || info.action!=="articles" || info.creator!==item.creator || source.current!=="tool" || !info.page) return;
      if (info.page!==waitingPage && !savedPages.current.has(info.page)) return;
      if (info.result && Array.isArray(info.result.articles)) {
        const {result,page:resolvedPage}=info;
        void status.preparePage([item.key,...result.articles!.map(row=>row.key)],controller.signal).then(()=>{
          if (!controller.signal.aborted && sameLogin(token)) acceptPage(result,resolvedPage,resolvedPage!==waitingPage);
        });
      }
      else if (info.page===waitingPage) {setWaitingPage(0);setSyncProblem(info.error || "記事一覧を確認できませんでした。");}
    };
    window.addEventListener(ownerSyncEvent,sync);return ()=>{ controller.abort(); window.removeEventListener(ownerSyncEvent,sync); };
  },[token,item.creator,item.key,waitingPage,page,status.preparePage]);
  useEffect(() => { if (item.hasActor&&!hit) load(1); }, []);
  useEffect(() => {
    if (!sameLogin(token) || (typeof document !== "undefined" && document.documentElement.dataset.insightLowData === "1")) return;
    const keys = [...new Set([...rows.filter(r => !(r.thumbnail || r.key === item.key && item.thumbnail) || failedCovers[r.key]).map(r => r.key),
      ...(item.key && (!item.thumbnail || failedCovers[item.key]) ? [item.key] : [])])].filter(k => !attempted.current.has(k));
    if (!keys.length) return;
    const controller = new AbortController();
    void (async () => {
      for (let i=0; i<keys.length && !controller.signal.aborted && sameLogin(token); i+=40) {
        const batch = keys.slice(i,i+40);
        try {
          const response = await fetchInsightResource("https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-article-thumbnails", {
            method:"POST", headers:{"Content-Type":"application/json","X-Insight-Token":token}, signal:controller.signal,
            body:JSON.stringify({articles:batch.map(key => ({key,url:articleLink(rows.find(row=>row.key===key) || {key,title:"",author:key===item.key ? item.articleAuthor : undefined})}))})
          });
          if (!response.ok) return;
          const data = await response.json();
          if (!Array.isArray(data.rows) || controller.signal.aborted || !sameLogin(token)) return;
          const found: Record<string,string> = {};
          for (const row of data.rows) {
            const image = coverOf(row);
            if (batch.includes(row.key) && image) found[row.key] = image;
          }
          batch.forEach(key => attempted.current.add(key)); setCovers(previous => ({...previous,...found}));
        } catch { return; }
      }
    })();
    return () => controller.abort();
  }, [rows, item, token, failedCovers]);
  function articleCard(row:Choice) {
    const first = imageUrl(row.thumbnail) || (row.key === item.key ? item.thumbnail : "");
    const src = first && first !== failedCovers[row.key] ? first : covers[row.key];
    return <ArticleCard key={row.key} row={{...row,thumbnail:src}} status={status} token={token}
      {...picker} showMagazineLamp={item.hasActor}
      onCoverError={first && src === first ? () => setFailedCovers(previous => previous[row.key] === first ? previous : {...previous,[row.key]:first}) : undefined} />;
  }
  const history: Choice = {key:item.key,author:item.articleAuthor,title:item.title || item.key,thumbnail:item.thumbnail};
  return <div className="insight-owner-gallery-scroll" ref={status.viewportRef}>
      {item.creator && item.creator !== "ss_yr" && <FollowControl status={status} creator={item.creator} name={item.name} token={token} />}
      {source.current==="archive" && <small>INSIGHTに保存済みの記事</small>}
      <div className="insight-owner-article-list">{(item.hasActor ? rows : item.key ? [history] : []).map(articleCard)}</div>
      {(op.busy || item.hasActor && !page && !waitingPage && !op.problem && !syncProblem) && <p role="status">記事一覧を読み込み中…</p>}
      {waitingPage > 0 && <p role="status">記事一覧の同期を受付済みです。連携端末の反映を待っています。</p>}
      {syncProblem && <><p role="status">{syncProblem}</p><button type="button" onClick={()=>load(page+1)}>再確認</button></>}
      {op.problem && <><OperationMessage problem={op.problem} /><button type="button" onClick={() => load(page + 1)}>再確認</button></>}
      {item.hasActor && page > 0 && !rows.length && !more && <p>公開記事は見つかりませんでした。</p>}
      {more && !op.problem && <button className="insight-owner-more" type="button" disabled={op.busy || waitingPage>0} onClick={() => load(page+1)}>次の記事を読み込む</button>}
      {item.hasActor && (page > 0 || op.problem) && item.key && !rows.some(r => r.key === item.key) && <details className="insight-owner-history-choice">
        <summary>履歴に表示された記事</summary>{articleCard(history)}</details>}
  </div>;
}

type PatrolPage = { ownerStatus?:OwnerStatusReply|null; articles: Choice[]; page:number; pages:number | null; hasMore:boolean; checkedAt:string };
type PatrolBlock = { kind:"heading"|"text"|"bullet"|"quote"|"code"; text:string };
type PatrolText = { state:"readable"|"restricted"|"empty"; blocks:PatrolBlock[]; truncated:boolean };

async function patrolRead<T extends object>(token:string, args:Record<string,unknown>, signal:AbortSignal):Promise<T> {
  const response=await fetchInsightResource("https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-owner-patrol",{
    method:"POST", headers:{"Content-Type":"application/json","X-Insight-Token":token},
    body:JSON.stringify(args), signal,
  });
  if(response.status===401||response.status===403) throw new BridgeProblem("ss_yrでログインし直してください。","AUTH");
  const data=await response.json().catch(()=>null);
  if(!response.ok||data?.ok!==true) throw Error("省通信版で取得できませんでした。");
  return data;
}

function PatrolReader({ row,token,close }: {row:Choice;token:string;close:()=>void}) {
  const op=useOperation(token), [body,setBody]=useState<PatrolText | null>(null);
  const title=useRef<HTMLHeadingElement>(null);
  function read() {
    op.run(async signal=>{
      const x=await patrolRead<PatrolText & {key:string;creator:string}>(token,{action:"read",creator:row.author,key:row.key},signal);
      if(x.key!==row.key||x.creator!==row.author||!Array.isArray(x.blocks)||!["readable","restricted","empty"].includes(x.state))
        throw Error("この記事の本文を確認できませんでした。");
      return x;
    },setBody);
  }
  useEffect(()=>{read();title.current?.focus({preventScroll:true});},[]);
  const href=articleLink(row);
  return <section className="insight-patrol-reader" aria-labelledby={"insight-reader-"+row.key}>
    <div className="insight-patrol-reader-head">
      <h3 id={"insight-reader-"+row.key} tabIndex={-1} ref={title}>本文だけ読む</h3>
      <button type="button" onClick={close}>本文を閉じる</button>
    </div>
    <p className="insight-patrol-note">記事内の画像・動画・カードは表示しません。</p>
    {op.busy && <p role="status">本文を読み込み中…</p>}
    {op.problem && <div role="status">本文を読み込めませんでした。 <button type="button" onClick={read}>再試行</button></div>}
    {body?.state==="restricted" && <p>有料・限定など、本文をここでは表示できない記事です。</p>}
    {body?.state==="empty" && <p>表示できる本文テキストがありません。</p>}
    {body?.state==="readable" && <div className="insight-patrol-prose">{body.blocks.map(({kind,text},i)=>
      kind==="heading"?<h4 key={i}>{text}</h4>:
      kind==="bullet"?<p className="insight-patrol-bullet" key={i}>• {text}</p>:
      kind==="quote"?<blockquote key={i}>{text}</blockquote>:
      kind==="code"?<pre key={i}>{text}</pre>:<p key={i}>{text}</p>)}
      {body.truncated && <p>続きはnoteで読めます。</p>}</div>}
    {href && <a className="insight-patrol-original" data-owner-note-original="" href={href} target="_blank" rel="noopener noreferrer">noteで元の記事を開く ↗</a>}
  </section>;
}

function PatrolGallery({item,token,classic}: {item:Target;token:string;classic:()=>void}) {
  const picker=usePickerCatalog(token);
  const [data,setData]=useState<PatrolPage|null>(null), [unliked,setUnliked]=useState(false), [open,setOpen]=useState("");
  const [targetPage,setTargetPage]=useState("1"), [requestedPage,setRequestedPage]=useState(1);
  const op=useOperation(token);
  const rows=data?.articles??[];
  const status=useOwnerNoteStatus(token,item.creator==="ss_yr"?"":item.creator,rows.map(row=>row.key),readStatus,unliked,readSavedOwnerArticleStatus,readConnectedLikes);
  function load(page:number) {
    if(op.busy||!Number.isSafeInteger(page)||page<1||page>500||data?.pages&&page>data.pages) return;
    setRequestedPage(page);
    op.run(async signal=>{
      const result=await patrolRead<PatrolPage>(token,{action:"list",creator:item.creator,page,likeCheck:hasOwnerDevice()?"device":"cloud"},signal);
      if(result.page!==page||!Array.isArray(result.articles)||result.articles.length>10||typeof result.hasMore!=="boolean"||
        !Number.isFinite(Date.parse(result.checkedAt))||
        result.articles.some(row=>row.author!==item.creator||!keyPattern.test(row.key)||articleLink(row)!==row.url))
        throw Error("記事一覧を確認できませんでした。");
      await status.preparePage(result.articles.map(row=>row.key),signal,result.ownerStatus);
      return result;
    },result=>{
      setOpen("");setData(result);setTargetPage(String(page));
      if(status.viewportRef.current) status.viewportRef.current.scrollTop=0;
    });
  }
  useEffect(()=>{load(1);},[]);
  const visible=unliked?rows.filter(row=>status.confirmedArticles[row.key]?.liked===false):rows;
  const pending=unliked?rows.filter(row=>typeof status.confirmedArticles[row.key]?.liked!=="boolean").length:0;
  function closeReader(key:string) {
    setOpen("");
    status.viewportRef.current?.querySelector<HTMLButtonElement>('[data-preview-button="'+key+'"]')?.focus({preventScroll:true});
  }
  return <div className="insight-owner-gallery-scroll insight-patrol" ref={status.viewportRef}>
    {item.creator!=="ss_yr" && <FollowControl status={status} creator={item.creator} name={item.name} token={token} />}
    <div className="insight-patrol-tools">
      <div className="insight-patrol-filters" role="group" aria-label="スキで絞り込む">
        <button type="button" aria-pressed={!unliked} onClick={()=>setUnliked(false)}>すべて</button>
        <button type="button" aria-pressed={unliked} onClick={()=>{setUnliked(true);setOpen("");}}>スキしてない記事のみ</button>
      </div>
      <button type="button" className="insight-patrol-classic" onClick={classic}>従来の一覧</button>
    </div>
    {data && <p className="insight-patrol-note">
      {data.page}ページ目{data.pages? "／"+data.pages:""}・最大10件　スキ数取得 {new Date(data.checkedAt).toLocaleTimeString("ja-JP",{timeZone:"Asia/Tokyo",hour:"2-digit",minute:"2-digit"})}
    </p>}
    {op.busy && <p role="status">記事一覧を読み込み中…</p>}
    {op.problem && <div role="status">{op.problem.message} <button type="button" onClick={()=>load(requestedPage)}>再試行</button></div>}
    {unliked && pending>0 && <p className="insight-patrol-note" role="status">スキ状態未確認：{pending}件。確認できた記事だけ表示します。</p>}
    {unliked && data && !visible.length && <p role="status">このページに未スキと確認できた記事はありません。</p>}
    {!unliked && data && !rows.length && <p role="status">このページに表示できる公開記事はありません。</p>}
    <div className="insight-owner-article-list">
      {visible.map(row=><ArticleCard key={row.key} row={row} status={status} token={token}
        {...picker} showMagazineLamp={item.hasActor}
        patrolAction={item.compactNotice ? <button className="insight-patrol-read" type="button" data-preview-button={row.key} aria-expanded={open===row.key}
          onClick={()=>open===row.key?closeReader(row.key):setOpen(row.key)}>本文だけ読む</button> : undefined}
        patrolReader={item.compactNotice && open===row.key ? <PatrolReader row={row} token={token} close={()=>closeReader(row.key)} /> : undefined}
        patrolHeading={likeState=><>
          <div className="insight-patrol-story">
            <div className="insight-owner-article-body">
              <span className="insight-owner-article-title" title={item.compactNotice ? row.title : undefined}>{row.title}</span>
              {!item.compactNotice && row.excerpt && <p className="insight-patrol-excerpt">{row.excerpt}</p>}
              <span className="insight-patrol-count">♡ {(status.counts?.[row.key]??row.likeCount)?.toLocaleString("ja-JP")??"未取得"}
                {row.publishedAt && <>・<time dateTime={new Date(row.publishedAt).toISOString()}>{new Date(row.publishedAt).toLocaleDateString("ja-JP",{timeZone:"Asia/Tokyo"})}</time></>}{likeState}</span>
            </div>
            <Cover kind="article" src={imageUrl(row.thumbnail)||(row.key===item.key?item.thumbnail:"")} patrol />
          </div>
          {!item.compactNotice && <button className="insight-patrol-read" type="button" data-preview-button={row.key} aria-expanded={open===row.key}
            onClick={()=>open===row.key?closeReader(row.key):setOpen(row.key)}>本文だけ読む</button>}
          {!item.compactNotice && open===row.key && <PatrolReader row={row} token={token} close={()=>closeReader(row.key)} />}
        </>} />)}
    </div>
    {data && <nav className="insight-patrol-pager" aria-label="記事のページ">
      <button type="button" onClick={()=>load(data.page-1)} disabled={op.busy||data.page<=1}>前へ</button>
      <form onSubmit={event=>{event.preventDefault();load(Number(targetPage));}}>
        <label><span className="insight-patrol-note">ページ</span>
          <input type="number" inputMode="numeric" min="1" max={Math.min(data.pages??500,500)} value={targetPage}
            onChange={event=>setTargetPage(event.target.value)} /></label>
        <button type="submit" disabled={op.busy||!targetPage}>移動</button>
      </form>
      <button type="button" onClick={()=>load(data.page+1)} disabled={op.busy||!data.hasMore||data.page>=500}>次へ</button>
    </nav>}
  </div>;
}

function GalleryChoice({item,token}: {item:Target;token:string}) {
  const [classic,setClassic]=useState(()=>!item.hasActor||localStorage.getItem("insight-owner-patrol-classic")==="1");
  if (!classic) return <PatrolGallery item={item} token={token} classic={()=>{localStorage.setItem("insight-owner-patrol-classic","1");setClassic(true);}} />;
  return <>
    {item.hasActor && <div className="insight-patrol-switch"><button type="button" onClick={()=>{localStorage.removeItem("insight-owner-patrol-classic");setClassic(false);}}>省通信で巡回</button></div>}
    <Gallery item={item} token={token} />
  </>;
}
