import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { readSavedInsightView } from "./insight-saved-view";
import { fetchInsightResource } from "./insight-view-lifecycle";
import { openOwnerNoteHandoff, ownerNoteTransport, listenOwnerReply, sendOwnerEnvelope, type OwnerNoteWire, type OwnerNoteRequest } from "./owner-note-handoff";
import { useOwnerNoteStatus } from "./owner-note-status";
import { createPortal } from "react-dom";
import { ACTIVE_ACCOUNT_KEY, EXPLICIT_LOGOUT_KEY_PREFIX, INSIGHT_TOKEN_KEY } from "./insight-account-store";
import "./owner-note-actions.css";

type Props = { creator?: string | unknown[] | null; article?: string | null; creatorName?: string | null; articleTitle?: string | null; articleThumbnail?: string | null; children?: ReactNode; fallbackHref?: string | null; className?: string };
type Target = { creator: string; key: string; hasActor: boolean; name: string; title: string; thumbnail: string };
type Choice = { key: string; title: string; added?: boolean; editable?: boolean; publishedAt?: number; thumbnail?: string };
const followFlag = "insight-owner-follow-enabled";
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

function Cover({src,kind,onFailure}: {src?: string; kind:"article"|"magazine"; onFailure?: () => void}) {
  const [failed,setFailed] = useState("");
  const size = kind === "magazine" ? 160 : 320;
  let srcSet: string | undefined;
  if (src?.startsWith("https://assets.st-note.com/production/uploads/images/") && !src.includes("?")) {
    srcSet = [size, size * 2].map(width => src + "?width=" + width + "&fit=bounds&format=jpeg&quality=82 " + width + "w").join(", ");
  }
  return <span className={"insight-owner-cover insight-owner-cover-" + kind} aria-hidden="true">
    {src && src !== failed ? <img src={src} srcSet={srcSet} sizes={srcSet ? kind === "magazine" ? "64px" : "144px" : undefined} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
      onError={() => { setFailed(src); onFailure?.(); }} /> : <i className="insight-owner-cover-symbol" />}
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

type Transport = ReturnType<typeof ownerNoteTransport>;
type Reply = { added?:boolean; following?: boolean; states?: {key:string; liked?:boolean; added?:boolean}[]; magazine?:string; installed?: boolean; version?: string; verified?: boolean; pending?: boolean; magazineTitle?: string;  articles?: Choice[]; magazines?: Choice[]; hasMore?: boolean; already?: boolean };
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
    articles.push({ key: target.key, title: String(row.title || target.key), thumbnail: coverOf(row), publishedAt: Number.isFinite(date) ? date : undefined });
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
async function callInstalledTool(action: string, args: object, token: string, signal: AbortSignal) {
  const minimum = ["status","unlike","remove","unfollow"].includes(action) ? 3 : action === "articles" ? 0 : 2;
  const readingMagazine = ["magazines","status","add","remove"].includes(action);
  const {transport,wire,minor} = await findBridge(minimum,readingMagazine ? 4 : 3);
  if (!sameLogin(token) || signal.aborted) throw new Error("ログインを確認してください。");
  try { return await request(action, args, signal, transport,wire); }
  catch (error) {
    if (error instanceof BridgeProblem) throw new BridgeProblem(error.message,error.code,transport,wire,minor);
    throw error;
  }
}
function readStatus(args: {creator?:string; articles?:string[]}, token: string, signal: AbortSignal) {
  return callInstalledTool("status", args, token, signal);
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
function OperationMessage({ problem, handoff, href }: { problem: BridgeProblem | null; handoff?: () => void; href?:string }) {
  if (!problem) return null;
  if (problem.code === "NATIVE" && href) return <a className="insight-owner-native" href={href} target="_blank" rel="noopener noreferrer">noteで操作 ↗</a>;
  return <div className="insight-owner-message" role="status">
    {problem.code === "NOTE_FIRST_PARTY_REQUIRED" && handoff ? <button type="button" onClick={handoff}>noteで続ける</button> : problem.message}
    {href && <a href={href} target="_blank" rel="noopener noreferrer">noteで確認 ↗</a>}
  </div>;
}

function FollowControl({ creator, name, token, status, native }: { creator: string; name: string; token: string; status:StatusView; native:boolean }) {
  const [enabled, setEnabled] = useState(false), [confirm,setConfirm] = useState<"follow"|"unfollow"|null>(null);
  const [uncertain,setUncertain] = useState(false);
  const op = useOperation(token);
  const followButton = useRef<HTMLButtonElement>(null), cancelButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (confirm) cancelButton.current?.focus({preventScroll:true}); }, [confirm]);
  function cancel() {
    setConfirm(null); op.clearProblem();
    followButton.current?.focus({preventScroll:true});
  }
  useEffect(() => { sessionStorage.removeItem(followFlag); return () => sessionStorage.removeItem(followFlag); }, []);
  const following = status.following;
  const blocked = uncertain && typeof following !== "boolean";
  const href = "https://note.com/"+creator;
  function submit(handoff = false) {
    if (!enabled || !confirm || sessionStorage.getItem(followFlag) !== "1") return;
    const action = confirm;
    op.run<Reply>(signal => handoff ? openOwnerNoteHandoff({action,creator},token,signal,op.problem?.transport,op.problem?.wire) :
      callInstalledTool(action,{creator},token,signal), result => {
      if (unverified(result)) {setUncertain(true);status.refreshFollowing();}
      else {setUncertain(false);status.setFollowing(action === "follow");}
      setConfirm(null);
    });
  }
  return <div className="insight-owner-follow"><div>
    <button type="button" role="switch" aria-label="フォロー操作" aria-checked={enabled} disabled={op.busy} onClick={() => {
      if (!sameLogin(token)) return;
      if (enabled) sessionStorage.removeItem(followFlag); else sessionStorage.setItem(followFlag, "1");
      setEnabled(!enabled); setConfirm(null); op.clearProblem();
    }}>フォロー操作 <b>{enabled ? "ON" : "OFF"}</b></button>
    <button ref={followButton} type="button" disabled={!enabled || op.busy || blocked} aria-expanded={!!confirm}
      aria-description={stateHint(following)} title={following===true?"フォローを解除":stateHint(following)}
      onClick={() => { if (enabled && !confirm) setConfirm(following === true ? "unfollow" : "follow"); }}>
      <Lamp value={following}/>{following === true ? "フォロー中" : "フォロー"}</button>
  </div>
  {confirm && <fieldset className="insight-owner-follow-confirm">
    <legend>{confirm==="follow" ? "本当にフォローしますか？" : "本当にフォローを解除しますか？"}</legend>
    <p>{name && name !== creator && name !== "@" + creator ? <strong>{name} </strong> : null}@{creator}</p>
    <div><button ref={cancelButton} type="button" disabled={op.busy} onClick={cancel}>キャンセル</button>
      {native || op.problem?.code==="NATIVE" ? <a href={href} target="_blank" rel="noopener noreferrer">noteで{confirm==="follow"?"フォロー":"解除"} ↗</a> :
        <button type="button" disabled={op.busy} onClick={() => submit()}>{confirm==="follow"?"フォローする":"フォローを解除"}</button>}</div>
    {op.problem?.code!=="NATIVE" && <OperationMessage problem={op.problem} href={href} handoff={enabled ? () => submit(true) : undefined} />}
  </fieldset>}
  {blocked && <a href={href} target="_blank" rel="noopener noreferrer">noteで状態を確認 ↗</a>}</div>;
}

type SavedMagazine = Record<string,unknown> & { key?: string; magazineKey?: string; magazine_key?: string; url?: string; title?: string; relation?: string; meNoteId?: string; owner?: {urlname?: string}; members?: {urlname?: string}[] };
function magazineChoices(rows: unknown): Choice[] {
  const choices = new Map<string,Choice>();
  if (!Array.isArray(rows)) return [];
  for (const row of rows as SavedMagazine[]) {
    if (!row || row.meNoteId && row.meNoteId !== "ss_yr") continue;
    const related = row.relation === "owner" || row.relation === "member" ||
      row.owner?.urlname === "ss_yr" || Array.isArray(row.members) && row.members.some(member => member?.urlname === "ss_yr");
    if (!related) continue;
    const key = row.key || row.magazineKey || row.magazine_key || noteUrl(String(row.url))?.pathname.match(/\/m\/(m[0-9a-f]{12})\/?$/i)?.[1];
    if (key && /^m[0-9a-f]{12}$/i.test(key)) choices.set(key, {key, title:row.title || key, thumbnail:coverOf(row,true)});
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

function ArticleCard({ row, token, status, native,onCoverError }: {row: Choice; token: string; status:StatusView; native:boolean; onCoverError?: () => void}) {
  const op = useOperation(token), listOp = useOperation(token);
  const [choices, setChoices] = useState<Choice[] | null>(null), [selected, setSelected] = useState("");
  const [catalog, setCatalog] = useState<Choice[]>([]), [listOpen, setListOpen] = useState(false), [catalogBusy, setCatalogBusy] = useState(false);
  const [confirm,setConfirm] = useState<"unlike"|"remove"|null>(null);
  const [query,setQuery] = useState("");
  const firstParty = useRef<{transport?:Transport; wire?:OwnerNoteWire} | null>(null);
  const [action,setAction] = useState<"like"|"unlike"|"magazines"|"remove">("like");
  const [uncertainLike,setUncertainLike] = useState(false), [uncertainMag,setUncertainMag] = useState("");
  const catalogRequest = useRef<AbortController | null>(null);
  useEffect(() => () => catalogRequest.current?.abort(), [token]);
  const savedCovers = new Map(catalog.map(m => [m.key,m.thumbnail]));
  const visibleChoices = choices?.map(m => ({...m,thumbnail:m.thumbnail || savedCovers.get(m.key)})) ?? catalog;
  const needle = query.trim().toLocaleLowerCase("ja");
  const shownChoices = visibleChoices.filter(m => !needle || m.title.toLocaleLowerCase("ja").includes(needle))
    .sort((a,b) => Number(b.added === true) - Number(a.added === true));
  const choice = visibleChoices.find(m=>m.key===selected);
  const state = status.articles[row.key], liked = state?.liked, added = state?.added;
  const nativeAction = native || op.problem?.code==="NATIVE";
  const uncertain = uncertainLike && typeof liked !== "boolean";
  const url = "https://note.com/n/" + row.key, cover = imageUrl(row.thumbnail);
  function finish(kind:OwnerNoteRequest["action"], result:Reply) {
    setConfirm(null);
    const isLike = kind === "like" || kind === "unlike";
    const magazine = result.magazine || selected;
    if (unverified(result)) {
      if (isLike) setUncertainLike(true);
      else {setUncertainMag(magazine||"*"); setChoices(null);}
      status.refreshArticle(row.key,isLike ? "liked" : "added"); return;
    }
    if (isLike) {
      setUncertainLike(false); status.setArticle(row.key,{liked:kind==="like"}); return;
    }
    const present = typeof result.added === "boolean" ? result.added : kind!=="remove";
    setUncertainMag("");
    if (magazine) {
      const updated=visibleChoices.map(m=>m.key===magazine?{...m,added:present}:m);
      setChoices(updated);
      if (present || updated.some(m=>m.added===true)) status.setArticle(row.key,{added:true});
      else status.refreshArticle(row.key,"added");
    } else {setChoices(null);status.refreshArticle(row.key,"added");}
    setSelected("");setListOpen(false);
  }
  function write(kind:"like"|"unlike"|"magazines"|"remove", handoff=false) {
    const isMagazine=kind==="magazines"||kind==="remove";
    if (isMagazine && (!choice || choice.editable === false || uncertainMag==="*" || uncertainMag===selected)) return;
    const channel = op.problem || firstParty.current;
    const useNoteTab = handoff || Boolean(isMagazine && firstParty.current);
    setAction(kind);
    op.run(signal => useNoteTab ? openOwnerNoteHandoff({action:kind, article:row.key, articleTitle:row.title,
      ...(isMagazine && selected ? {magazine:selected} : {})}, token, signal,channel?.transport,channel?.wire) :
      callInstalledTool(kind==="magazines"?"add":kind,{article:row.key,...(isMagazine?{magazine:selected}:{})},token,signal),
      result=>finish(kind,result));
  }
  function magazines() {
    op.clearProblem(); setConfirm(null);
    if (listOpen) {setListOpen(false);setSelected("");setQuery("");return;}
    setListOpen(true);setAction("magazines");
    if (choices || listOp.busy) return;
    const copy = readSavedInsightView<{rows?: SavedMagazine[]}>("magazines-last",{account:"ss_yr",token});
    const cached = magazineChoices(copy?.value?.rows);
    if (cached.length) setCatalog(cached);
    catalogRequest.current?.abort();
    const read = new AbortController(); catalogRequest.current = read; setCatalogBusy(true);
    void readOwnerMagazines(token, read.signal).then(rows => {
      if (!read.signal.aborted && sameLogin(token)) setCatalog(rows);
    }).catch(() => {}).finally(() => { if (!read.signal.aborted) setCatalogBusy(false); });
    if (native) return;
    listOp.run(signal => callInstalledTool("magazines", {article:row.key}, token, signal), receiveList);
  }
  function receiveList(data:Reply) {
    if (!Array.isArray(data.magazines)) return;
    const live = data.magazines.map(m => ({...m,thumbnail:coverOf(m,true)}));
    setChoices(live);
    setSelected(key => live.some(m => m.key === key && m.editable !== false) ? key : "");
    const anyAdded = live.some(m => m.added === true);
    if (anyAdded || typeof data.added === "boolean") status.setArticle(row.key,{added:anyAdded || data.added === true});
    if (uncertainMag && live.some(m => m.key === uncertainMag && typeof m.added === "boolean")) setUncertainMag("");
  }
  function openListOnNote() {
    const error = listOp.problem;
    if (!error) return;
    if (error.minor !== undefined && error.minor < 4) {
      op.run(signal => openOwnerNoteHandoff({action:"magazines",article:row.key,articleTitle:row.title},token,signal,error.transport,error.wire),
        result => finish("magazines",result));
      return;
    }
    const channel: Pick<BridgeProblem,"transport"|"wire"> = error;
    listOp.run(signal => openOwnerNoteHandoff({action:"magazine-list",article:row.key,articleTitle:row.title},token,signal,channel.transport,channel.wire),
      result => { firstParty.current = channel; receiveList(result); });
  }
  return <article className="insight-owner-article" data-owner-status-key={row.key}>
    <Cover kind="article" src={cover} onFailure={onCoverError} />
    <div className="insight-owner-article-body">
      {row.publishedAt && <time dateTime={new Date(row.publishedAt).toISOString()}>{new Date(row.publishedAt).toLocaleDateString("ja-JP",{timeZone:"Asia/Tokyo"})}</time>}
      <a className="insight-owner-article-title" href={url} target="_blank" rel="noreferrer">{row.title}</a>
    </div>
    <div className="insight-owner-card-actions">
        {nativeAction && liked!==true ? <a href={url} target="_blank" rel="noopener noreferrer" aria-label="noteでスキ"><Lamp value={liked}/>スキ ↗</a> :
          <button type="button" aria-pressed={typeof liked==="boolean"?liked:"mixed"} aria-description={stateHint(liked)}
            title={liked===true?"スキを取り消す":stateHint(liked)} disabled={op.busy || uncertain}
            onClick={()=>{op.clearProblem();setListOpen(false); if(liked===true)setConfirm("unlike");else write("like");}}>
            <Lamp value={liked}/>{liked===true?"スキ済み":"スキ"}</button>}
        <button type="button" aria-expanded={listOpen} disabled={op.busy} aria-description={stateHint(added)} onClick={magazines}>
          <Lamp value={added}/>{added===true?"マガジン追加済み":"マガジン追加"}</button>
    </div>
    {listOpen && <fieldset className="insight-owner-magazines"><legend>追加先マガジン</legend>
      {visibleChoices.length ? <>
        {visibleChoices.length > 7 && <input type="search" className="insight-owner-magazine-search" value={query}
          aria-label="マガジン名で絞り込み" placeholder="マガジン名で絞り込み" onChange={event=>{
            const next = event.target.value;
            setQuery(next);
            if (choice && !choice.title.toLocaleLowerCase("ja").includes(next.trim().toLocaleLowerCase("ja"))) {
              setSelected(""); setConfirm(null);
            }
          }} />}
        <div className="insight-owner-magazine-list">{shownChoices.map(m => <label key={m.key} className="insight-owner-magazine-row"
          data-selected={selected === m.key || undefined} data-added={m.added === true || undefined}>
          <input type="radio" name={"owner-mag-" + row.key} aria-label={m.title + (m.added === true ? "（追加済み）" : "")}
            checked={selected === m.key} disabled={m.editable===false || op.busy || uncertainMag===m.key || uncertainMag==="*"}
            onChange={() => {setSelected(m.key);setConfirm(null);op.clearProblem();}} value={m.key} />
          <Cover kind="magazine" src={m.thumbnail}/>
          <span className="insight-owner-magazine-title">{m.title}</span>
          <span className="insight-owner-magazine-state" title={stateHint(m.added)}><Lamp value={m.added}/>{m.added===true?"追加済み":""}</span>
        </label>)}
        {!shownChoices.length && <p>一致するマガジンはありません。</p>}</div>
        {!nativeAction && listOp.problem?.code!=="NATIVE" && (!listOp.problem || firstParty.current) && <button type="button"
          disabled={!choice || choice.editable === false || !choices || op.busy || listOp.busy || uncertainMag==="*" || uncertainMag===selected}
          onClick={()=>{if(choice?.added===true)setConfirm("remove");else write("magazines");}}>{choice?.added===true?"このマガジンから外す":"このマガジンに追加"}</button>}</> :
        listOp.busy || catalogBusy ? <span role="status">追加先を読み込み中…</span> : !listOp.problem && !nativeAction ? <span>追加できるマガジンは見つかりませんでした。</span> : null}
      {(nativeAction || listOp.problem?.code==="NATIVE") && <a href={url} target="_blank" rel="noopener noreferrer">noteでマガジンを編集 ↗</a>}
    </fieldset>}
    {confirm && <div className="insight-owner-inline-confirm" role="group" aria-label="取り消しの確認">
      <span>{confirm==="unlike"?"スキを取り消しますか？":choice?.title+"から外しますか？"}</span>
      <button type="button" disabled={op.busy} onClick={()=>{setConfirm(null);op.clearProblem();}}>キャンセル</button>
      {nativeAction ? <a href={url} target="_blank" rel="noopener noreferrer">noteで取り消す ↗</a> :
        <button type="button" disabled={op.busy} onClick={()=>write(confirm)}>{confirm==="unlike"?"スキを取り消す":"外す"}</button>}
    </div>}
    {listOpen && !op.problem && listOp.problem?.code!=="NATIVE" && <OperationMessage problem={listOp.problem} href={url} handoff={openListOnNote} />}
    {op.problem?.code!=="NATIVE" && <OperationMessage problem={op.problem} href={url} handoff={()=>write(action,true)} />}
    {(uncertain || uncertainMag) && <a href={url} target="_blank" rel="noopener noreferrer">noteで状態を確認 ↗</a>}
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
  const [failedCovers,setFailedCovers] = useState<Record<string,string>>({});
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
            body:JSON.stringify({articles:batch.map(key => ({key,url:"https://note.com/n/" + key}))})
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
    return <ArticleCard key={row.key} row={{...row,thumbnail:src}} status={status} token={token} native={native}
      onCoverError={first && src === first ? () => setFailedCovers(previous => previous[row.key] === first ? previous : {...previous,[row.key]:first}) : undefined} />;
  }
  const history: Choice = {key:item.key,title:item.title || item.key,thumbnail:item.thumbnail};
  const status = useOwnerNoteStatus(token,item.creator === "ss_yr" ? "" : item.creator,[...rows.map(r=>r.key),item.key].filter(Boolean),readStatus);
  const [native,setNative] = useState(false);
  useEffect(() => {
    let active=true;
    const check = () => { void findBridge(2).then(()=>{if(active)setNative(false);},()=>{if(active)setNative(true);}); };
    check();window.addEventListener("focus",check);
    return () => {active=false;window.removeEventListener("focus",check);};
  },[token]);
  return <div className="insight-owner-gallery-scroll" ref={status.viewportRef}>
      {item.creator && item.creator !== "ss_yr" && <FollowControl status={status} native={native} creator={item.creator} name={item.name} token={token} />}
      <div className="insight-owner-article-list">{(item.hasActor ? rows : item.key ? [history] : []).map(articleCard)}</div>
      {(op.busy || item.hasActor && !page && !op.problem) && <p role="status">記事一覧を読み込み中…</p>}
      {op.problem && <><OperationMessage problem={op.problem} /><button type="button" onClick={() => load(page + 1)}>再確認</button></>}
      {item.hasActor && page > 0 && !rows.length && !more && <p>公開記事は見つかりませんでした。</p>}
      {more && !op.problem && <button className="insight-owner-more" type="button" disabled={op.busy} onClick={() => load(page+1)}>次の記事を読み込む</button>}
      {item.hasActor && (page > 0 || op.problem) && item.key && !rows.some(r => r.key === item.key) && <details className="insight-owner-history-choice">
        <summary>履歴に表示された記事</summary>{articleCard(history)}</details>}
  </div>;
}
