import {HistoryPager,useHistorySlice} from "./insight-history-pager";
import { OwnerNoteActions } from "./owner-note-actions";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { CreatorAvatar, creatorNoteId } from "./creator-avatar";
import { canRetainInsightView } from "./insight-view-lifecycle";
import { readSavedInsightView, writeSavedInsightView, removeSavedInsightView } from "./insight-saved-view";
import { INSIGHT_TOKEN_KEY } from "./insight-account-store";
import { MemberInsightMagazineAdditionAudit } from "./member-insight-magazine-addition-audit";
import "./member-insight-magazines.css";

type Row = Record<string, any>;
function creatorProfile(person?:Row) {
  const id=creatorNoteId(person);
  return id ? "https://note.com/"+id : undefined;
}
type SearchState = { day: string; query: string; rows: Row[]; searched: boolean; busy: boolean; error: string; signature: string; total?: number };
const blank = (): SearchState => ({ day: "", query: "", rows: [], searched: false, busy: false, error: "", signature: "" });
const keyOf = (r: Row) => String(r.key || r.magazineKey || r.magazine_key || String(r.url || "").match(/\/m\/([^/?#]+)/)?.[1] || r.url || "");
const number = (v: any) => Number(v || 0).toLocaleString("ja-JP");
const date = (v: any) => { const d = new Date(typeof v==="number"?v:String(v || "")); return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("ja-JP", { timeZone: "Asia/Tokyo" }); };
const dayOf = (v: any) => { const d = new Date(String(v || "")); if (Number.isNaN(d.getTime())) return ""; const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d).map(x => [x.type, x.value])); return `${parts.year}-${parts.month}-${parts.day}`; };
function localMatches(rows: Row[], day: string, query: string) { const q = query.trim().toLowerCase(); return rows.filter(a => (!day || dayOf(a.publishAt || a.publish_at) === day) && (!q || [a.title, a.author?.nickname, a.author?.urlname].some(v => String(v || "").toLowerCase().includes(q)))); }

type SavedMagazines={mode:string;query:string;open:string|null;rows:Row[];total:number;visibleTotal:number;refreshed:string;states:Record<string,SearchState>};
function readSavedMagazines(account:string,token:string){
 const saved=readSavedInsightView<SavedMagazines>("magazines-last",{account,token}),x=saved?.value;
 if(!saved||!x||!["all","owner","member"].includes(x.mode)||typeof x.query!=="string"||!(x.open===null||typeof x.open==="string")||!Array.isArray(x.rows)||x.rows.length>100||!x.rows.every(row=>row&&typeof row==="object"&&!Array.isArray(row))||!Number.isSafeInteger(x.total)||x.total<0||!Number.isSafeInteger(x.visibleTotal)||x.visibleTotal<x.rows.length||x.total<x.visibleTotal||typeof x.refreshed!=="string"||!x.states||typeof x.states!=="object"||Array.isArray(x.states))return null;
 for(const state of Object.values(x.states))if(!state||typeof state.day!=="string"||typeof state.query!=="string"||!Array.isArray(state.rows)||state.rows.length>100||!state.rows.every(row=>row&&typeof row==="object"&&!Array.isArray(row))||typeof state.signature!=="string"||typeof state.searched!=="boolean")return null;
 return saved;
}
function restoredStates(states:Record<string,SearchState>){return Object.fromEntries(Object.entries(states).map(([key,state])=>[key,{...state,busy:false,error:state.searched?"前回表示分です。最新確認は検索を押してください。":""}]))}
function compactMagazine(row:Row):Row{return{key:keyOf(row),url:row.url,title:row.title,relation:row.relation,meNoteId:row.meNoteId,description:row.description,owner:row.owner,memberCount:row.memberCount??row.members?.length,followerCount:row.followerCount,noteCount:row.noteCount,members:Array.isArray(row.members)?row.members.slice(0,8):[],recentArticles:Array.isArray(row.recentArticles)?row.recentArticles.slice(0,12):[]}}

type MagazineResult={at:number;rows:Row[];total:number};
type MagazineDocumentView={at:number;payload:any;selection?:{mode:string;query:string;open:string|null;states:Record<string,SearchState>};results:Map<string,MagazineResult>};
// Successful reads belong to this document and exact account/token/revision.
// Persistent display copies never populate these bounded verification maps.
const magazineDocumentViews=new Map<string,MagazineDocumentView>(),magazineDocumentFlights=new Map<string,{signature:string;promise:Promise<any>}>();
let magazineAuthorizationGeneration=0;
function magazineSignatureScope(signature:string){return String(JSON.parse(signature)[0])}
function denyMagazineScope(signature:string){const scope=magazineSignatureScope(signature);magazineAuthorizationGeneration++;for(const key of magazineDocumentViews.keys())if(magazineSignatureScope(key)===scope)magazineDocumentViews.delete(key);for(const key of magazineDocumentFlights.keys())if(magazineSignatureScope(key)===scope)magazineDocumentFlights.delete(key)}
function documentMagazineView(signature:string){const entry=magazineDocumentViews.get(signature);return entry&&canRetainInsightView(entry.at)?entry:null}
function rememberMagazineView(signature:string,entry:MagazineDocumentView){magazineDocumentViews.delete(signature);magazineDocumentViews.set(signature,entry);while(magazineDocumentViews.size>6)magazineDocumentViews.delete(magazineDocumentViews.keys().next().value!)}
function magazineFailureMessage(error:any,depth=0):string{if(depth>3)return "";if(typeof error==="string")return error;if(error&&typeof error==="object")return [error.message,error.code,error.error].map(value=>magazineFailureMessage(value,depth+1)).filter(Boolean).join(" ");return ""}
function deniedMagazine(error:unknown){return /LOGIN|SESSION|INACTIVE/.test(magazineFailureMessage(error))}
function validMagazineRows(rows:any){return Array.isArray(rows)&&rows.every(row=>row&&typeof row==="object"&&!Array.isArray(row))}
function magazineHistoryJob(signature:string,token:string,history:()=>Promise<any>){
 const existing=magazineDocumentFlights.get(signature);if(existing)return existing;const generation=magazineAuthorizationGeneration;
 const job={signature,promise:Promise.resolve().then(history).then(payload=>{
  if(magazineAuthorizationGeneration===generation&&(localStorage.getItem(INSIGHT_TOKEN_KEY)||"")===token&&payload&&payload.ok!==false&&validMagazineRows(payload.rows)&&!payload.__offlineCache){
   const at=payload.__retainedView?Number(payload.__cachedAt):Date.now(),previous=documentMagazineView(signature);
   if(canRetainInsightView(at)&&payload.rows.length<=1000)rememberMagazineView(signature,{at,payload,selection:previous?.selection,results:previous?.results||new Map()});
  }
  return payload;
 },error=>{if(deniedMagazine(error))denyMagazineScope(signature);throw error}).finally(()=>{if(magazineDocumentFlights.get(signature)===job)magazineDocumentFlights.delete(signature)})};
 magazineDocumentFlights.set(signature,job);while(magazineDocumentFlights.size>6)magazineDocumentFlights.delete(magazineDocumentFlights.keys().next().value!);return job;
}

function SearchProgress({ count }: { count: number }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => { const start = Date.now(), timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000); return () => window.clearInterval(timer); }, []);
  return <div className="mimag-progress" role="status"><i aria-hidden="true" /><div><b>{count ? `${number(count)}件を先に表示 · 追加確認中` : "マガジンの記事を検索しています"}</b><small>{seconds >= 8 ? `確認中 ${seconds}秒 · 中止しても表示済みの記事は残ります` : "記事タイトル・投稿者・日本時間の日付を確認中"}</small></div><span aria-hidden="true">{seconds}s</span></div>;
}

export function MemberInsightMagazines({ revision, accountKey, history, search, cached, active = true }: {
  revision: number; accountKey: string; history: () => Promise<any>; search: (params: Record<string, unknown>, signal: AbortSignal) => Promise<any>; cached?: any; active?: boolean;
}) {
  const token = localStorage.getItem(INSIGHT_TOKEN_KEY) || "", scope = JSON.stringify([accountKey, token]), verificationSignature = JSON.stringify([scope, revision]);
  const [documentInitial]=useState(()=>documentMagazineView(verificationSignature));
  const [initial] = useState(()=>documentInitial?null:readSavedMagazines(accountKey,token));
  const passiveDisplay=useRef({scope,blocked:Boolean(documentInitial||initial)});
  const [savedDisplay,setSavedDisplay]=useState(initial),[checking,setChecking]=useState(false);
  const [rows, setRows] = useState<Row[]>(documentInitial?.payload.rows||initial?.value.rows||[]), [refreshed, setRefreshed] = useState(documentInitial?.payload.refreshedAt||initial?.value.refreshed||""), [loading, setLoading] = useState(!documentInitial&&!initial);
  const [mode, setMode] = useState(documentInitial?.selection?.mode||initial?.value.mode||"all"), [query, setQuery] = useState(documentInitial?.selection?.query||initial?.value.query||""), [open, setOpen] = useState<string | null>(documentInitial?.selection?.open||initial?.value.open||null), [states, setStates] = useState<Record<string, SearchState>>(()=>documentInitial?.selection?.states||restoredStates(initial?.value.states||{})), [loadError, setLoadError] = useState("");
  const id = useId().replace(/:/g, ""), run = useRef(0), activeRequest = useRef<AbortController | null>(null), activeKey = useRef<string | null>(null);
  const resultCache = useRef(new Map<string,MagazineResult>(documentInitial?.results));
  const historyRequest = useRef(0), historyFlight = useRef<{ signature: string; promise: Promise<any> } | null>(null), verifiedHistory = useRef<{ signature: string; at: number } | null>(documentInitial?{signature:verificationSignature,at:documentInitial.at}:null);
  const lastHistoryAt=useRef(documentInitial?.at||0),lastHistoryScope=useRef(documentInitial?scope:""),restoredSearchKeys=useRef(new Set(Object.keys(initial?.value.states||{}))),refreshHistory=useRef(()=>{});
  const rowsRef = useRef(rows), statesRef = useRef(states), openRef = useRef(open), cachedScope = useRef(scope), previousScope = useRef(scope), currentView = useRef({ signature: verificationSignature, active });
  rowsRef.current = rows; statesRef.current = states; openRef.current = open; currentView.current = { signature: verificationSignature, active };
  useEffect(()=>{
    const restore=()=>{if(passiveDisplay.current.scope!==scope||passiveDisplay.current.blocked||currentView.current.signature!==verificationSignature||(localStorage.getItem(INSIGHT_TOKEN_KEY)||"")!==token)return;const saved=readSavedMagazines(accountKey,token);if(!saved)return;passiveDisplay.current.blocked=true;setSavedDisplay(saved);rowsRef.current=saved.value.rows;setRows(saved.value.rows);setRefreshed(saved.value.refreshed);setMode(saved.value.mode);setQuery(saved.value.query);setOpen(saved.value.open);setStates(restoredStates(saved.value.states));restoredSearchKeys.current=new Set(Object.keys(saved.value.states));setLoading(false)};
    window.addEventListener("mumei-insight-storage-hydrated",restore);restore();
    return()=>window.removeEventListener("mumei-insight-storage-hydrated",restore);
  },[scope,verificationSignature,token,accountKey]);
  const patch = (key: string, change: Partial<SearchState>) => setStates(old => ({ ...old, [key]: { ...(old[key] || blank()), ...change } }));
  useEffect(() => {
    if (previousScope.current !== scope) {
      previousScope.current = scope;const retained=documentMagazineView(verificationSignature);passiveDisplay.current={scope,blocked:Boolean(retained)};verifiedHistory.current=retained?{signature:verificationSignature,at:retained.at}:null;resultCache.current=new Map(retained?.results);stop();
      const saved=retained?null:readSavedMagazines(accountKey,token);setSavedDisplay(saved);rowsRef.current=retained?.payload.rows||saved?.value.rows||[];setRows(rowsRef.current);setRefreshed(retained?.payload.refreshedAt||saved?.value.refreshed||"");setLoadError("");setStates(retained?.selection?.states||restoredStates(saved?.value.states||{}));setOpen(retained?.selection?.open||saved?.value.open||null);setMode(retained?.selection?.mode||saved?.value.mode||"all");setQuery(retained?.selection?.query||saved?.value.query||"");restoredSearchKeys.current=new Set(Object.keys(saved?.value.states||{}));lastHistoryAt.current=retained?.at||0;lastHistoryScope.current=retained?scope:"";
    }
    if (!active) { stop(); setLoading(false); return; }
    let live = true;
    const refresh = async () => {
      if (!live || document.visibilityState !== "visible") { historyRequest.current++; stop(); setLoading(false); return; }
      if (verifiedHistory.current?.signature === verificationSignature && canRetainInsightView(verifiedHistory.current.at)) { setLoading(false); return; }
      const request = ++historyRequest.current;
      const valid = () => live && currentView.current.active && document.visibilityState === "visible" && request === historyRequest.current && currentView.current.signature === verificationSignature && (localStorage.getItem(INSIGHT_TOKEN_KEY) || "") === token;
      stop();
      setLoading(!rowsRef.current.length);setChecking(true);
      const job = historyFlight.current?.signature === verificationSignature ? historyFlight.current : magazineHistoryJob(verificationSignature,token,history); historyFlight.current = job;
      try {
        const x = await job.promise;
        if (!valid()) return;
        if (!x || x.ok === false || !validMagazineRows(x.rows)) throw new Error(magazineFailureMessage(x?.error)||"INVALID_MAGAZINE_HISTORY");
        passiveDisplay.current.blocked=true;setRows(x.rows); setRefreshed(x.refreshedAt || ""); setLoadError(x.__offlineCache ? "保存済みのマガジンを表示中です。最新確認は再読込できます。" : "");
        if (!x.__offlineCache) {
          const at=x.__retainedView?Number(x.__cachedAt):documentMagazineView(verificationSignature)?.at||Date.now();if(!canRetainInsightView(at))throw new Error("INVALID_MAGAZINE_VERIFICATION");verifiedHistory.current = { signature: verificationSignature, at };lastHistoryAt.current=at;lastHistoryScope.current=scope;setSavedDisplay(null);if(!x.__retainedView)resultCache.current.clear();
          const key = openRef.current, state = key ? statesRef.current[key] : null, magazine = key ? x.rows.find((row: Row) => keyOf(row) === key) : null;
          if (!x.__retainedView&&magazine && state?.searched&&!restoredSearchKeys.current.has(key!)) void searchArticles(magazine, state.day, state.query);
        }
      } catch (error) {
        if (valid()) {
          if(deniedMagazine(error)){denyMagazineScope(verificationSignature);verifiedHistory.current=null;lastHistoryAt.current=0;lastHistoryScope.current="";resultCache.current.clear();passiveDisplay.current.blocked=true;removeSavedInsightView("magazines-last",{account:accountKey,token});setSavedDisplay(null);rowsRef.current=[];setRows([]);setStates({});setOpen(null);setLoadError(error instanceof Error?error.message:String(error));return;}
          if (!rowsRef.current.length && cachedScope.current === scope && Array.isArray(cached?.rows)) { setRows(cached.rows); setRefreshed(cached.refreshedAt || ""); }
          setLoadError("マガジンの更新を確認できませんでした。保存済みの情報を表示しています。");
        }
      } finally { if (historyFlight.current === job) historyFlight.current = null; if (valid()){setLoading(false);setChecking(false);} }
    };
    refreshHistory.current=()=>{void refresh()};
    void refresh();
    const resume = () => { void refresh(); };
    window.addEventListener("focus", resume); window.addEventListener("pageshow", resume); document.addEventListener("visibilitychange", resume);
    return () => { live = false; historyRequest.current++; stop(); window.removeEventListener("focus", resume); window.removeEventListener("pageshow", resume); document.removeEventListener("visibilitychange", resume); };
  }, [revision, history, accountKey, token, active]);
  useEffect(() => () => { run.current++; activeRequest.current?.abort(); }, [accountKey]);
  const visible = useMemo(() => rows.filter(r => {
    const ownerId = creatorNoteId(r.owner), me = String(r.meNoteId || accountKey).toLowerCase(), owned = r.relation ? r.relation === "owner" : ownerId === me;
    if (mode === "owner" && !owned || mode === "member" && owned) return false;
    const q = query.trim().toLowerCase();
    return !q || [r.title, ownerId, r.owner?.nickname].some(v => String(v || "").toLowerCase().includes(q));
  }), [rows, mode, query, accountKey]);
  useEffect(()=>{
    if(savedDisplay||lastHistoryScope.current!==scope||!lastHistoryAt.current||previousScope.current!==scope)return;
    const savedStates:Record<string,SearchState>={};
    if(open&&states[open]&&!states[open].busy){const state=states[open];let criteria:any[]=[];try{criteria=JSON.parse(state.signature)}catch{}if(!state.searched||criteria[1]===open&&criteria[2]===state.day&&criteria[3]===state.query.trim().toLowerCase())savedStates[open]={...state,rows:state.rows.slice(0,100),busy:false,error:""};}
    const entry=documentMagazineView(verificationSignature);if(entry&&verifiedHistory.current?.signature===verificationSignature){const selectionStates=Object.fromEntries(Object.entries(states).filter(([key,state])=>state.rows.length<=1000&&(key===open||resultCache.current.has(state.signature))).slice(-24).map(([key,state])=>[key,{...state,busy:false}]));rememberMagazineView(verificationSignature,{...entry,selection:{mode,query,open,states:selectionStates},results:new Map(resultCache.current)});}
    const copy:SavedMagazines={mode,query,open:open&&visible.slice(0,100).some(row=>keyOf(row)===open)?open:null,rows:visible.slice(0,100).map(compactMagazine),total:rows.length,visibleTotal:visible.length,refreshed,states:savedStates};
    writeSavedInsightView("magazines-last",{account:accountKey,token},copy,lastHistoryAt.current);
  },[rows,refreshed,mode,query,open,states,savedDisplay,scope]);
  const {items:shownMagazines,pager:magazinePager}=useHistorySlice(visible,50,JSON.stringify([scope,mode,query]));
  function changeSavedCriteria(){if(!savedDisplay)return;setSavedDisplay(null);rowsRef.current=[];setRows([]);setLoading(true);if(!checking)refreshHistory.current();}
  function stop() {
    run.current++; activeRequest.current?.abort(); activeRequest.current = null;
    if (activeKey.current) patch(activeKey.current, { busy: false });
    activeKey.current = null;
  }
  function toggle(key: string) { stop(); setOpen(old => old === key ? null : key); }
  async function searchArticles(r: Row, day: string, queryValue: string) {
    if (!active || document.visibilityState !== "visible") return;
    const key = keyOf(r); if (!key) return;restoredSearchKeys.current.delete(key);
    stop();
    const currentRun = ++run.current, controller = new AbortController(), q = queryValue.trim(), signature = JSON.stringify([verificationSignature, key, day, q.toLowerCase()]);
    const valid = () => currentRun === run.current && !controller.signal.aborted && currentView.current.active && document.visibilityState === "visible" && currentView.current.signature === verificationSignature && (localStorage.getItem(INSIGHT_TOKEN_KEY) || "") === token;
    activeRequest.current = controller; activeKey.current = key;
    const local = localMatches(r.recentArticles || [], day, q), saved = resultCache.current.get(signature);
    patch(key, { day, query: queryValue, rows: saved?.rows || local, searched: true, signature, error: "", busy: !saved || !canRetainInsightView(saved.at), total: saved?.total });
    if (saved && canRetainInsightView(saved.at)) { activeRequest.current = null; activeKey.current = null; return; }
    try {
      const range = day ? { dateFrom: `${day}T00:00:00+09:00`, dateTo: new Date(Date.parse(`${day}T00:00:00+09:00`) + 86400000).toISOString() } : { dateFrom: null, dateTo: null };
      const x = await search({ magazineKey: key, query: q, ...range }, controller.signal);
      if (!valid()) return;
      if (!x || x.ok === false || !validMagazineRows(x.rows)) throw new Error(magazineFailureMessage(x?.error)||"INVALID_MAGAZINE_SEARCH");
      const merged = new Map<string, Row>();
      // Keep local hits only from this magazine and these exact criteria.
      for (const a of [...local, ...localMatches(x.rows || [], day, q)]) merged.set(String(a.url || a.key), a);
      const result = [...merged.values()].sort((a, b) => (Date.parse(b.publishAt || b.publish_at) || 0) - (Date.parse(a.publishAt || a.publish_at) || 0));
      const total = Math.max(result.length, Number(x.total || 0));
      resultCache.current.delete(signature);if(result.length<=1000)resultCache.current.set(signature, { at: x.__offlineCache ? 0 : Date.now(), rows: result, total });while(resultCache.current.size>24)resultCache.current.delete(resultCache.current.keys().next().value!);
      patch(key, { rows: result, total, error: x.__offlineCache ? "保存済みの検索結果です。最新確認は再検索できます。" : "" });
    } catch (error) {
      if(valid()&&deniedMagazine(error)){denyMagazineScope(verificationSignature);verifiedHistory.current=null;lastHistoryAt.current=0;lastHistoryScope.current="";resultCache.current.clear();removeSavedInsightView("magazines-last",{account:accountKey,token});setSavedDisplay(null);rowsRef.current=[];setRows([]);setStates({});setOpen(null);setLoadError(error instanceof Error?error.message:String(error));return;}
      if (valid()) patch(key, { error: "追加確認が完了しませんでした。表示済みの記事は残しています。再検索できます。" });
    } finally {
      if (currentRun === run.current) { patch(key, { busy: false }); activeRequest.current = null; activeKey.current = null; }
    }
  }
  if(previousScope.current!==scope)return <section className="miu-panel mimag" onClickCapture={()=>{passiveDisplay.current.blocked=true}} onInputCapture={()=>{passiveDisplay.current.blocked=true}}><p>マガジンの保存状態を確認中…</p></section>;
  return <section className="miu-panel mimag" onClickCapture={()=>{passiveDisplay.current.blocked=true}} onInputCapture={()=>{passiveDisplay.current.blocked=true}}><header className="miu-section-head"><div><small>MAGAZINES</small><h2>共同マガジン</h2></div><strong>{number(savedDisplay?.value.visibleTotal??visible.length)} / {number(savedDisplay?.value.total??rows.length)}誌</strong></header>
    <div className="miu-tools"><div className="miu-tabs">{[["all", "すべて"], ["owner", "自分がオーナー"], ["member", "参加中"]].map(([key, label]) => <button key={key} className={mode === key ? "active" : ""} aria-pressed={mode === key} onClick={() => { stop();if(key!==mode)changeSavedCriteria();setMode(key);setOpen(null); }}>{label}</button>)}</div><input value={query} onChange={e => { stop();changeSavedCriteria();setOpen(null);setQuery(e.target.value); }} placeholder="マガジン名・オーナー" aria-label="マガジン名・オーナー" /></div>
    {savedDisplay?<p className="miu-source" data-insight-saved-view="magazines">前回表示分（確認 {date(savedDisplay.savedAt)}）{checking?"・最新を確認中":""}{savedDisplay.value.visibleTotal>rows.length?`・先頭${number(rows.length)}誌を表示`:""}</p>:null}
    {refreshed ? <p className="miu-source">最終同期 {date(refreshed)}</p> : null}{loadError ? <p className="miu-error">{loadError}</p> : null}
    <HistoryPager {...magazinePager} label="マガジンのページ送り"/>
    {loading && !rows.length&&!savedDisplay ? <div className="miu-load-scene"><b>マガジンを確認中</b><i /></div> : visible.length ? <div className="miu-mag-grid">{shownMagazines.map((r, index) => {
      const key = keyOf(r), state = states[key] || blank(), expanded = open === key, members = Array.isArray(r.members) ? r.members : [], owner = r.owner || {}, panelId = `${id}-magazine-${index}`;
      const ownerProfile=creatorProfile(owner);
      const list: Row[] = state.searched ? state.rows : (r.recentArticles || []).slice(0, 12);
      return <article key={key} data-magazine-key={key}><div><b>{r.title || "共同マガジン"}</b>{r.description ? <small>{r.description}</small> : null}</div>
        <div className="mimag-owner"><OwnerNoteActions creator={ownerProfile} creatorName={owner.nickname || owner.urlname} fallbackHref={ownerProfile}>
          <CreatorAvatar person={owner} name={owner.nickname || owner.urlname || "オーナー"} className="miu-avatar" />
        </OwnerNoteActions><span><small>{r.relation === "owner" ? "自分がオーナー" : "オーナー"}</small><a href={ownerProfile} target="_blank" rel="noreferrer"><b>{owner.nickname || owner.urlname || "オーナー不明"}</b></a></span></div>
        <div className="miu-mag-stats"><span><b>{number(r.memberCount ?? members.length)}</b><small>参加人数</small></span><span><b>{number(r.followerCount)}</b><small>フォロワー</small></span><span><b>{number(r.noteCount)}</b><small>記事数</small></span></div>
        {members.length ? <div className="miu-member-faces" aria-label="参加クリエイター">{members.slice(0, 8).map((m: Row, i: number) => {
          const profile=creatorProfile(m),name=m.nickname || m.urlname;
          return <div className="mimag-member-row" key={m.id || m.urlname || i}><OwnerNoteActions creator={profile} creatorName={name} fallbackHref={profile}>
            <CreatorAvatar person={m} name={name} className="miu-avatar" />
          </OwnerNoteActions>{name && <a className="mimag-member-name" href={profile} target="_blank" rel="noreferrer" title={name}>{name}</a>}</div>;
        })}</div> : null}
        <div className="miu-mag-actions"><button className={expanded ? "active" : ""} aria-expanded={expanded} aria-controls={panelId} onClick={() => toggle(key)}>{expanded ? "検索を閉じる ↑" : "記事検索 ↓"}</button><a href={r.url} target="_blank" rel="noreferrer">noteで開く ↗</a></div>
        {expanded ? <div id={panelId} className="miu-mag-search"><div className="miu-calendar-tools"><label><span>投稿日</span><input type="date" value={state.day} onChange={e => { const value = e.target.value; patch(key, { day: value }); void searchArticles(r, value, state.query); }} /></label><input value={state.query} onChange={e => patch(key, { query: e.target.value })} onKeyDown={e => { if (e.key === "Enter") void searchArticles(r, state.day, state.query); }} placeholder="記事タイトル・投稿者" aria-label="記事タイトル・投稿者" /><button disabled={state.busy} onClick={() => void searchArticles(r, state.day, state.query)}>{state.busy ? "検索中…" : "検索"}</button>{state.busy ? <button onClick={stop}>中止</button> : null}</div>
          {state.busy ? <SearchProgress key={state.signature} count={list.length} /> : <p className="mimag-result-status" role="status">{state.searched ? `検索結果 ${number(list.length)}件${state.total && state.total > list.length ? ` / ${number(state.total)}件` : ""}` : `最近の記事 ${number(list.length)}件`}<small>{state.searched ? "このマガジン内の検索結果" : "日付を選ぶと自動検索"}</small></p>}
          {state.error ? <p className="miu-error" role="status">{state.error}</p> : null}
          <p className="mimag-result-date-help">ここは記事の公開日で検索しています。マガジンへの追加日を調べる場合は下の「追加した日を確認する」を開いてください。</p>
           <MemberInsightMagazineAdditionAudit magazineKey={key} selectedDay={state.day} />
           <div className="miu-mag-articles">{list.map(a => {
             const profile=creatorProfile(a.author),name=a.author?.nickname || a.author?.urlname || "投稿者";
             return <div className="mimag-article-row" key={a.key || a.url}><a href={a.url} target="_blank" rel="noreferrer"><time title="記事の公開日">公開 {date(a.publishAt || a.publish_at)}</time><b>{a.title}</b></a>
               <div className="mimag-author"><OwnerNoteActions creator={profile} creatorName={name} article={a.url || a.key} articleTitle={a.title} fallbackHref={profile}>
                 <CreatorAvatar person={a.author} name={name} className="miu-avatar" />
               </OwnerNoteActions><a href={profile} target="_blank" rel="noreferrer"><small>{name}</small></a></div>
             </div>;
           })}</div>
          {!state.busy && !state.error && !list.length ? <p className="miu-source">指定した公開日の記事は見つかりませんでした。追加日での判定は通知記録で確認してください。</p> : null}
        </div> : null}
      </article>;
    })}</div> : <p className="miu-empty">条件に合うマガジンはありません。</p>}
    <HistoryPager {...magazinePager} label="マガジンのページ送り"/>
  </section>;
}

