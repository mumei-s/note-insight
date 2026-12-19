import { readInsightSession, verifiedInsightSessionIdentity, type InsightSessionIdentity } from "./insight-session-request";
import { OwnerNoteActionProvider } from "./owner-note-actions";
import { CreatorAvatar } from "./creator-avatar";
import { fetchInsightResource, isFreshInsightView } from "./insight-view-lifecycle";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { INSIGHT_TOKEN_KEY, currentStoredInsightAccount, setAccessIntent } from "./insight-account-store";
import {
  CURRENT_INSIGHT_APP_VERSION,
  CURRENT_DASHBOARD_VERSION,
  CURRENT_NOTIFICATION_VERSION,
  DASHBOARD_VERSION_STORAGE_KEY,
  fetchInsightRelease,
  type InsightRelease,
  versionDiffers,
} from "./insight-release";
import "./member-insight-hotfix.css";
import "./member-insight-live-v2.css";
import "./insight-cinematic-shell-v1.css";
import "./insight-cinematic-shell-v2.css";
import "./insight-live-scan-theater.css";
import "./insight-visual-overhaul-v3.css";
import "./insight-integrated-hero-v6.css";
import "./insight-cinematic-overdrive-v7.css";
import "./insight-motion-discipline-v8.css";
import "./insight-creator-first-v9.css";
import "./insight-launcher-v10.css";
import "./insight-thumb-dock-v11.css";
import "./insight-ux-v12";
import "./member-insight-analysis-scene.css";
import "./insight-owner-masthead.css";
import { useVisibleMotion } from "./insight-visible-motion";
import { loadInsightScreen } from "./insight-screen-loader";
import { captureInsightReturn } from "./insight-update-return";

function liveNotificationVersion() {
  const version = document.documentElement.getAttribute("data-mumei-notification-live-version") || "";
  return /^\d+(?:\.\d+){1,3}$/.test(version) ? version : "";
}

const OwnerWorkspace = lazy(() => loadInsightScreen(() => import("./owner-workspace")).then(module => ({default:module.OwnerWorkspace})));
const MemberInsightUnifiedV4 = lazy(() => loadInsightScreen(() => import("./member-insight-unified-v4")).then(module => ({ default: module.MemberInsightUnifiedV4 })));
const MemberInsightSocialV2 = lazy(() => loadInsightScreen(() => import("./member-insight-social-v2")).then(module => ({ default: module.MemberInsightSocialV2 })));
const MemberInsightNotificationsFinal = lazy(() => loadInsightScreen(() => import("./member-insight-notifications-final")).then(module => ({ default: module.MemberInsightNotificationsFinal })));
const MemberInsightAnalysisHub = lazy(() => loadInsightScreen(() => import("./member-insight-analysis-hub")).then(module => ({ default: module.MemberInsightAnalysisHub })));
const MemberInsightCommentsFinal = lazy(() => loadInsightScreen(() => import("./member-insight-comments-final")).then(module => ({ default: module.MemberInsightCommentsFinal })));
const MemberInsightFavoritesFinal = lazy(() => loadInsightScreen(() => import("./member-insight-favorites-final")).then(module => ({ default: module.MemberInsightFavoritesFinal })));

const MEMBER="https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-member-api";
const RELATIONS="https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-relations";
const AUTO_MS=15*60_000;
const RELATION_MS=30*60_000;
const QUIET_MS=5_000;
const PUBLIC_SYNC_TIMEOUT=60_000;
const MANUAL_UI_TIMEOUT=32_000;
const ENTRY_MODE_KEY="mumei-insight-entry-mode";
const OWNER_LAYOUT_KEY="insight-layout:ss_yr:v1";
function isOwnerDefaultEntry(){
  if(String(currentStoredInsightAccount()?.noteId||"").toLowerCase()!=="ss_yr")return false;
  const q=new URLSearchParams(window.location.search),state=window.history.state;
  // A legacy bell link carried insightMode=notifications. It is an entry,
  // not a request to open the saved-notification screen. Explicit settings
  // returns carry insightTab and keep their destination.
  const legacyBell=q.get("insightMode")==="notifications"&&!q.has("insightTab")&&!q.has("analysisPanel");
  if(legacyBell)return true;
  if(q.has("insightMode")||q.has("insightTab")||q.has("analysisPanel")||validNavTab(state?.insightPendingTab))return false;
  // A previous selection in history.state survives reloads, and must not
  // override the owner's startup screen. Real browser back/forward is exempt.
  const navigation=window.performance.getEntriesByType?.("navigation")?.[0] as PerformanceNavigationTiming|undefined;
  return navigation?.type!=="back_forward";
}
const APP_UPDATE_RESULT_KEY="mumei-insight-app-update-result";
const AUTO_SYNC_KEY="mumei-insight-last-auto-public-sync";
const AUTO_SYNC_ENABLED_KEY="mumei-insight-auto-sync-enabled";
const RELATION_SYNC_KEY="mumei-insight-last-auto-relation-sync";
type Mode="normal"|"comments"|"favorites"|"social"|"notifications"|"analysis";
const INSIGHT_NAV_ITEMS=[["likes","スキ履歴"],["supporters","スキ順位"],["comments","コメント"],["commentRanking","コメント順位"],["magazines","マガジン"],["favorites","お気に入り"],["social","フォロー"],["notifications","本人通知"],["dm","DM"],["articles","記事"]] as const;
const MODES=new Set<Mode>(["normal","comments","favorites","social","notifications","analysis"]);
const validNavTab=(tab:unknown):tab is string=>typeof tab==="string"&&INSIGHT_NAV_ITEMS.some(([key])=>key===tab);
const modeForTab=(tab:string):Mode=>["comments","favorites","social","notifications"].includes(tab)?tab as Mode:"normal";
function requestedMode(){const q=new URLSearchParams(window.location.search).get("insightMode");if(q==="dm")return"normal";if(q&&MODES.has(q as Mode))return q as Mode;const stored=sessionStorage.getItem(ENTRY_MODE_KEY);if(stored&&MODES.has(stored as Mode))return stored as Mode;const historyMode=window.history.state?.insightMode;return MODES.has(historyMode)?historyMode as Mode:null}

async function post(endpoint:string,action:string,extra:Record<string,unknown>={},timeout=45_000,externalSignal?:AbortSignal){
  const token=localStorage.getItem(INSIGHT_TOKEN_KEY)||"";
  if(!token)throw new Error("INSIGHT_LOGIN_REQUIRED");
  const c=new AbortController(),timer=window.setTimeout(()=>c.abort(),timeout),forwardAbort=()=>c.abort();
  if(externalSignal){if(externalSignal.aborted)c.abort();else externalSignal.addEventListener("abort",forwardAbort,{once:true})}
  try{
    const r=await fetchInsightResource(endpoint,{method:"POST",headers:{"Content-Type":"application/json","X-Insight-Token":token},body:JSON.stringify({action,...extra}),cache:"no-store",signal:c.signal},timeout);
    const p=await r.json().catch(()=>({}));
    if(localStorage.getItem(INSIGHT_TOKEN_KEY)!==token)throw new Error("INSIGHT_ACCOUNT_CHANGED");
    if(r.status===402)throw new Error("INSIGHT保存先が一時停止中です（HTTP 402）");
    if(!r.ok||p?.ok===false)throw new Error(p?.error||"INSIGHT_API_ERROR");
    return p;
  }finally{
    window.clearTimeout(timer);
    externalSignal?.removeEventListener("abort",forwardAbort);
  }
}
const fmt=(v:any)=>new Intl.NumberFormat("ja-JP").format(Number(v||0));
const timeNow=()=>new Intl.DateTimeFormat("ja-JP",{timeZone:"Asia/Tokyo",hour:"2-digit",minute:"2-digit"}).format(new Date());
const sleep=(ms:number)=>new Promise<void>(resolve=>window.setTimeout(resolve,ms));

export function MemberInsightLiveV2({initialSession=null}:{initialSession?:InsightSessionIdentity|null}={}){
  const creatorMotion=useVisibleMotion<HTMLElement>();
  const[ownerDefault]=useState(isOwnerDefaultEntry);
  const[entryTab]=useState(()=>{
    if(ownerDefault)return"likes";
    const pending=window.history.state?.insightPendingTab;
    if(validNavTab(pending))return pending;
    const query=new URLSearchParams(window.location.search),tab=query.get("insightTab");
    if(validNavTab(tab))return tab;
    if(query.get("insightMode")==="dm")return"dm";
    if(query.has("insightMode"))return"";
    const previous=window.history.state?.insightTab;
    return validNavTab(previous)?previous:"";
  });
  const[explicitMode]=useState(()=>{
    if(ownerDefault)return"normal";
    if(validNavTab(window.history.state?.insightPendingTab))return modeForTab(entryTab);
    const requested=requestedMode();
    return requested==="analysis"?"analysis":entryTab?modeForTab(entryTab):requested;
  });
  const initialMode:Mode=explicitMode||"normal";
  const initialNavTab=entryTab||String(explicitMode&&["comments","favorites","social","notifications"].includes(explicitMode)?explicitMode:"likes");
  const[revision,setRevision]=useState(0),[status,setStatus]=useState("最新データを確認中…"),[appBusy,setAppBusy]=useState(false),[dataBusy,setDataBusy]=useState(false),[mode,setMode]=useState<Mode>(initialMode),[navTab,setNavTab]=useState(initialNavTab),[officialData,setOfficial]=useState<any>(()=>initialSession&&initialSession.token===(localStorage.getItem(INSIGHT_TOKEN_KEY)||"")&&initialSession.scope===String(currentStoredInsightAccount()?.noteId||"").toLowerCase()&&isFreshInsightView(initialSession.checkedAt)?initialSession:null),[autoSyncEnabled]=useState(true);
  const navigation=useRef({mode,tab:navTab});navigation.current={mode,tab:navTab};
  const lastOwnerResumeSessionCheck=useRef(0);
  const normalVisited=useRef(initialMode==="normal");
  // Keep an opened normal view mounted for its page/scroll state, but do not
  // download it when the initial destination is notifications or another scene.
  if(mode==="normal")normalVisited.current=true;
  const[release,setRelease]=useState<InsightRelease|null>(null),[releaseChecked,setReleaseChecked]=useState(false),[releaseError,setReleaseError]=useState(false),[notificationInstalled,setNotificationInstalled]=useState(liveNotificationVersion),[dashboardInstalled,setDashboardInstalled]=useState(()=>localStorage.getItem(DASHBOARD_VERSION_STORAGE_KEY)||"");
  const releaseRequest=useRef(0),officialRequest=useRef({id:0,controller:null as AbortController|null});
  const accountScope=String(currentStoredInsightAccount()?.noteId||"").toLowerCase(),autoSyncKey=AUTO_SYNC_KEY+":"+accountScope,relationSyncKey=RELATION_SYNC_KEY+":"+accountScope;
  const official=officialData?.token===(localStorage.getItem(INSIGHT_TOKEN_KEY)||"")&&officialData?.scope===accountScope?officialData:null;
  const[appFeedback,setAppFeedback]=useState(()=>{const expected=sessionStorage.getItem(APP_UPDATE_RESULT_KEY)||"";if(expected&&!versionDiffers(CURRENT_INSIGHT_APP_VERSION,expected)){sessionStorage.removeItem(APP_UPDATE_RESULT_KEY);return`✅ INSIGHT本体 v${CURRENT_INSIGHT_APP_VERSION} 更新完了・最新版`;}if(expected)return`⚠ 更新を完了できていません。現在 v${CURRENT_INSIGHT_APP_VERSION}／更新先 v${expected}。通信を確認して本体更新を再試行してください。`;return""});
  const running=useRef(false),manualRefreshRunning=useRef(false),relationRunning=useRef(false),skipSocialBootstrap=useRef(new URLSearchParams(window.location.search).has("insightMode")||Boolean(window.history.state?.insightPendingTab)),lastRelationAttempt=useRef(0),lastSavedCheck=useRef(Date.now()),lastInteraction=useRef(Date.now()),lastRun=useRef(Number(localStorage.getItem(autoSyncKey)||0)),lastRelationRun=useRef(Number(localStorage.getItem(relationSyncKey)||0)),appFeedbackTimer=useRef(0),publicSyncController=useRef<AbortController|null>(null),publicSyncRun=useRef(0),notificationEntryY=useRef<number|null>(null),autoSyncEnabledRef=useRef(autoSyncEnabled);
  function showAppFeedback(text:string,ms=5000){setAppFeedback(text);if(appFeedbackTimer.current)window.clearTimeout(appFeedbackTimer.current);appFeedbackTimer.current=ms>0?window.setTimeout(()=>setAppFeedback(""),ms):0}
  useEffect(()=>{autoSyncEnabledRef.current=autoSyncEnabled;try{localStorage.setItem(AUTO_SYNC_ENABLED_KEY,autoSyncEnabled?"1":"0")}catch{}},[autoSyncEnabled]);
  useEffect(()=>{
    const select=(event:Event)=>{
      const tab=String((event as CustomEvent).detail||"");
      if(INSIGHT_NAV_ITEMS.some(([key])=>key===tab))handleUnifiedTab(tab);
    };
    window.addEventListener("mumei-insight-select-item",select as EventListener);
    return()=>window.removeEventListener("mumei-insight-select-item",select as EventListener);
  },[mode]);
  function openOwnerPanel(to:"studio"|"prompt"|"algorithm"|"dashboard"){
    if(official?.member?.noteId!=="ss_yr"||accountScope!=="ss_yr"||!official.token)return;
    const url=new URL(window.location.href);
    url.searchParams.delete("studioArticle");url.searchParams.delete("insightTab");
    url.searchParams.set("insightMode","analysis");url.searchParams.set("analysisPanel",to==="prompt"?"studio":to);
    if(to==="prompt")url.searchParams.set("studioTask","prompt");else url.searchParams.delete("studioTask");
    const state={...window.history.state,insightScrollY:window.scrollY};delete state.insightPendingTab;
    window.history.replaceState(state,"",window.location.href);
    window.history.pushState({...state,route:"dashboard",insightMode:"analysis",insightSelectedInApp:true,analysisPanel:to==="prompt"?"studio":to},"",url.href);
    setMode("analysis");window.dispatchEvent(new Event("mumei-insight-navigation"));
  }
  function openMode(next:Mode){
    window.dispatchEvent(new Event("mumei-insight-close-items"));
    if(mode===next){
      if(next==="analysis"){const state={...window.history.state};delete state.analysisPanel;window.history.replaceState(state,"",window.location.href);window.dispatchEvent(new Event("mumei-insight-analysis-menu"))}
      if(next!=="notifications")requestAnimationFrame(()=>document.querySelector<HTMLElement>(next==="analysis"?".miah,.mia2,.miaf":".miu")?.scrollIntoView({block:"start",behavior:"auto"}));
      return;
    }
    const y=window.scrollY;
    if(next==="notifications")notificationEntryY.current=y;
    window.history.replaceState({...window.history.state,insightScrollY:y},"",window.location.href);
    const modeUrl=new URL(window.location.href);modeUrl.searchParams.delete("analysisPanel");modeUrl.searchParams.delete("insightMode");
    const state={...window.history.state};delete state.analysisPanel;
    window.history.pushState({...state,route:"dashboard",insightMode:next,insightSelectedInApp:true,insightTab:["comments","favorites","social","notifications"].includes(next)?next:state.insightTab||"likes",insightScrollY:y},"",modeUrl.href);
    if(["comments","favorites","social","notifications"].includes(next))setNavTab(next);setMode(next);window.dispatchEvent(new Event("mumei-insight-navigation"));
    if(next!=="notifications")requestAnimationFrame(()=>window.scrollTo({top:y,behavior:"auto"}));
  }
  function backMode(){if(mode!=="normal"){window.history.back();return}window.history.back()}
  function handleUnifiedTab(tab:string){
    const next:Mode=tab==="comments"?"comments":tab==="favorites"?"favorites":tab==="social"?"social":tab==="notifications"?"notifications":"normal";
    const current={...window.history.state};delete current.insightPendingTab;delete current.analysisPanel;
    if(mode===next&&current.insightTab===tab){window.history.replaceState(current,"",window.location.href);setNavTab(tab);return}
    window.history.replaceState({...current,insightScrollY:window.scrollY},"",window.location.href);
    const nextUrl=new URL(window.location.href);for(const key of ["insightMode","analysisPanel","studioTask","studioArticle","insightTab"])nextUrl.searchParams.delete(key);
    window.history.pushState({...current,route:"dashboard",insightMode:next,insightSelectedInApp:true,insightTab:tab,insightScrollY:window.scrollY},"",nextUrl.href);
    setNavTab(tab);setMode(next);window.dispatchEvent(new Event("mumei-insight-close-items"));window.dispatchEvent(new Event("mumei-insight-navigation"));
  }
  async function loadOfficial(){
    officialRequest.current.controller?.abort();const controller=new AbortController(),id=++officialRequest.current.id;officialRequest.current.controller=controller;
    const token=localStorage.getItem(INSIGHT_TOKEN_KEY)||"",scope=String(currentStoredInsightAccount()?.noteId||"").toLowerCase();
    const valid=()=>id===officialRequest.current.id&&!controller.signal.aborted&&token===(localStorage.getItem(INSIGHT_TOKEN_KEY)||"")&&scope===String(currentStoredInsightAccount()?.noteId||"").toLowerCase();
    try{
      const result=await readInsightSession(token,controller.signal);if(!valid())return false;
      const identity=verifiedInsightSessionIdentity(result);
      if(!identity){
        if(result.response.ok || result.response.status===401 || result.response.status===403)setOfficial(null);
        throw new Error("INSIGHT_IDENTITY_MISMATCH");
      }
      setOfficial(identity);return true;
    }
    catch{if(valid())setStatus("TOPの最新確認に失敗しました。各項目は個別に確認しています。");return false}
    finally{if(id===officialRequest.current.id)officialRequest.current.controller=null}
  }
  async function checkRelease(){
    const request=++releaseRequest.current;
    setNotificationInstalled(liveNotificationVersion());
    setDashboardInstalled(localStorage.getItem(DASHBOARD_VERSION_STORAGE_KEY)||"");
    try{
      const next=await fetchInsightRelease();
      if(request!==releaseRequest.current)return null;
      setRelease(next);
      setReleaseError(false);
      setReleaseChecked(true);
      return next;
    }catch{
      if(request!==releaseRequest.current)return null;
      setReleaseError(true);
      setReleaseChecked(true);
      return null;
    }
  }
  async function relationSync(force=false){
    const now=Date.now();
    if(force){
      // Preserve the existing explicit-sync contract: acknowledge a successful
      // direction without pretending that the other direction succeeded.
      if(relationRunning.current)return false;
      relationRunning.current=true;
      try{
        const results=await Promise.allSettled([
          post(RELATIONS,"sync",{direction:"followers"},120_000),
          post(RELATIONS,"sync",{direction:"followings"},120_000)
        ]);
        const ok=results.some(result=>result.status==="fulfilled");
        if(ok){
          lastRelationRun.current=now;
          try{localStorage.setItem(relationSyncKey,String(now))}catch{}
          lastSavedCheck.current=Date.now();setRevision(v=>v+1);
        }
        return ok;
      }catch{return false}finally{relationRunning.current=false}
    }

    if(relationRunning.current||(!force&&(now-lastRelationRun.current<RELATION_MS||now-lastRelationAttempt.current<120_000)))return false;
    relationRunning.current=true;lastRelationAttempt.current=now;
    try{
      const directions=["followers","followings"] as const;
      let due:(typeof directions)[number][]=[...directions];
      if(!force){
        // The 6-hour server collector may already have refreshed these lists.
        // Read its tiny checkpoint first, never download 2,000 profiles merely
        // because the INSIGHT screen opened again.
        const checkpoint=await post(RELATIONS,"dashboard",{},15_000);
        const latest=new Map<string,number>();
        for(const run of Array.isArray(checkpoint.runs)?checkpoint.runs:[]){
          const direction=String(run.direction||"");
          if(!latest.has(direction))latest.set(direction,Date.parse(String(run.created_at||"")));
        }
        due=directions.filter(direction=>{
          const verified=latest.get(direction);
          return !Number.isFinite(verified)||verified!>now||now-verified!>=RELATION_MS;
        });
        if(!due.length){
          lastRelationRun.current=now;
          try{localStorage.setItem(relationSyncKey,String(now))}catch{}
          return false;
        }
      }
      const results=await Promise.allSettled(due.map(direction=>post(RELATIONS,"sync",{direction},120_000)));
      const updated=results.some(result=>result.status==="fulfilled");
      const complete=results.every(result=>result.status==="fulfilled");
      // Only the social scene needs to redraw the saved relationship pages.
      // Other visited INSIGHT scenes keep their current positions and cache.
      if(updated&&navigation.current.mode==="social")setRevision(v=>v+1);
      if(complete){
        lastRelationRun.current=Date.now();
        try{localStorage.setItem(relationSyncKey,String(lastRelationRun.current))}catch{}
        lastSavedCheck.current=Date.now();
      }
      return complete;
    }catch{return false}finally{relationRunning.current=false}
  }
  async function publicSync(force=false){
    const now=Date.now();
    if(running.current&&!force)return false;
    if(!force&&!autoSyncEnabledRef.current)return false;
    if(!force&&(document.visibilityState!=="visible"||now-lastInteraction.current<QUIET_MS||now-lastRun.current<AUTO_MS))return false;
    if(force&&running.current)publicSyncController.current?.abort();
    const run=++publicSyncRun.current,controller=new AbortController();
    publicSyncController.current=controller;running.current=true;
    setStatus(force?"公開データを更新中…（保存済みデータは表示中）":"公開データを確認中…（保存済みデータは表示中）");
    try{
      const p=await post(MEMBER,"sync",{},PUBLIC_SYNC_TIMEOUT,controller.signal);
      if(run!==publicSyncRun.current)return false;
      lastRun.current=now;try{localStorage.setItem(autoSyncKey,String(now))}catch{}
      setStatus(`更新済み ${timeNow()}・記事確認${fmt(p.scannedArticles||0)}件 / 保存${fmt(p.catalog?.stored||p.catalog?.official||0)}件`);
      lastSavedCheck.current=Date.now();setRevision(v=>v+1);void loadOfficial();void relationSync(force);return true;
    }catch(e){
      if(run!==publicSyncRun.current)return false;
      const message=controller.signal.aborted?"更新を切り替えました":e instanceof Error?e.message:"一時エラー";
      setStatus(`保存済みデータを表示中・次回再試行：${message}`);return false;
    }finally{
      if(run===publicSyncRun.current){running.current=false;if(publicSyncController.current===controller)publicSyncController.current=null}
    }
  }
  async function waitForPublicSyncIdle(timeout=0){
    if(!running.current)return true;
    if(timeout<=0)return false;
    const started=Date.now();
    while(running.current&&Date.now()-started<timeout)await sleep(100);
    return !running.current;
  }
  // 旧挙動「自動更新完了後に連携データを更新します」は廃止。手動更新は待機せず古い実行を中断して再試行する。
  async function manualDataRefresh(){
    if(manualRefreshRunning.current){setStatus("更新処理は進行中です。保存済みデータはそのまま操作できます。");return}
    manualRefreshRunning.current=true;setDataBusy(true);
    try{
      lastSavedCheck.current=Date.now();setRevision(v=>v+1);void loadOfficial();
      const result=await Promise.race([
        publicSync(true).then(ok=>({settled:true,ok})),
        sleep(MANUAL_UI_TIMEOUT).then(()=>({settled:false,ok:false})),
      ]);
      if(!result.settled)setStatus("更新はバックグラウンドで継続中です。ボタンは再操作できます。");
      else if(!result.ok)setStatus("保存済みデータを表示中です。更新できなかった場合はもう一度押してください。");
    }finally{manualRefreshRunning.current=false;setDataBusy(false)}
  }
  async function refreshSavedData(showBusy=false){
    if(manualRefreshRunning.current)return;
    manualRefreshRunning.current=true;
    if(showBusy)setDataBusy(true);
    try{
      lastSavedCheck.current=Date.now();setRevision(v=>v+1);
      if(showBusy)setStatus("各項目の最新データを確認中…");
      const ok=await loadOfficial();
      if(showBusy&&ok)setStatus(`TOPの最新データを反映 ${timeNow()}・各項目を確認中`);
    }finally{
      manualRefreshRunning.current=false;
      if(showBusy)setDataBusy(false);
    }
  }
  async function updateInsightApp(){
    if(appBusy)return;
    setAppBusy(true);
    const started=Date.now();
    try{
      showAppFeedback("INSIGHT本体の最新版を確認中…",0);
      const latest=await checkRelease();
      if(!latest)throw new Error("最新版を確認できませんでした。通信状態を確認して再試行してください。");
      const latestVersion=latest.appVersion;
      if(!versionDiffers(CURRENT_INSIGHT_APP_VERSION,latestVersion)){
        const wait=Math.max(0,650-(Date.now()-started));if(wait)await sleep(wait);
        showAppFeedback(`✅ INSIGHT本体 v${CURRENT_INSIGHT_APP_VERSION}｜最新版です`,5000);
        return;
      }
      showAppFeedback(`INSIGHT本体 v${latestVersion} を読み込み中…`,0);
      if("serviceWorker" in navigator){
        const regs=await navigator.serviceWorker.getRegistrations();
        await Promise.race([Promise.all(regs.filter(r=>r.scope===new URL(import.meta.env.BASE_URL,window.location.origin).href).map(r=>r.update().catch(()=>undefined))),sleep(6000)]);
      }
      const controller=new AbortController(),timer=window.setTimeout(()=>controller.abort(),12000);
      try{const fresh=await fetch(`${import.meta.env.BASE_URL}index.html?insight-app-update=${Date.now()}`,{cache:"no-store",signal:controller.signal});if(!fresh.ok)throw new Error("新しい画面を取得できませんでした。再試行してください。")}finally{window.clearTimeout(timer)}
      sessionStorage.setItem(APP_UPDATE_RESULT_KEY,latestVersion);
      const target=new URL(captureInsightReturn({...navigation.current,account:String(currentStoredInsightAccount()?.noteId||"").toLowerCase()}));
      target.searchParams.set("insightAppVersion",latestVersion);
      window.location.replace(target.href);
    }catch(e){
      const text=e instanceof Error?`INSIGHT本体更新エラー：${e.message}`:"INSIGHT本体更新エラー";
      showAppFeedback(`⚠ ${text}`,7000);
    }finally{setAppBusy(false)}
  }
  useEffect(()=>{
    const requested=explicitMode;
    if(requested){sessionStorage.removeItem(ENTRY_MODE_KEY);const u=new URL(window.location.href);u.searchParams.delete("insightMode");u.searchParams.delete("insightTab");const tab=entryTab||(["comments","favorites","social","notifications"].includes(requested)?requested:"likes");const state={...window.history.state,route:"dashboard",insightMode:requested,insightTab:tab,insightScrollY:0,insightSelectedInApp:!ownerDefault};delete state.insightPendingTab;window.history.replaceState(state,"",u.href);setNavTab(tab);setMode(requested);window.dispatchEvent(new Event("mumei-insight-navigation"))}
    else{window.history.replaceState({...window.history.state,route:"dashboard",insightMode:"normal",insightTab:"likes",insightScrollY:0},"",window.location.href);setNavTab("likes");setMode("normal");window.dispatchEvent(new Event("mumei-insight-navigation"))}
    if(ownerDefault){
      // Prevent an old browser scroll offset from revealing a previously
      // opened history panel before the likes view has loaded.
      window.history.scrollRestoration="manual";
      requestAnimationFrame(()=>window.scrollTo({top:0,behavior:"auto"}));
    }
    const pop=()=>{const next=history.state?.insightMode;const tab=validNavTab(history.state?.insightTab)?history.state.insightTab:(["comments","favorites","social","notifications"].includes(next)?next:"likes");const y=Number(history.state?.insightScrollY);setNavTab(tab);setMode(MODES.has(next)?next:"normal");if(Number.isFinite(y))requestAnimationFrame(()=>requestAnimationFrame(()=>window.scrollTo({top:y,behavior:"auto"})))};
    window.addEventListener("popstate",pop);return()=>window.removeEventListener("popstate",pop)
  },[]);
  useEffect(()=>{
    const handler=(event:Event)=>{const next=(event as CustomEvent).detail;if(typeof next==="string"&&MODES.has(next as Mode))openMode(next as Mode)};
    window.addEventListener("mumei-insight-open-mode",handler as EventListener);return()=>window.removeEventListener("mumei-insight-open-mode",handler as EventListener)
  },[mode]);
  useEffect(()=>{
    const root=()=>{
      const state={...window.history.state,route:"dashboard",insightMode:"normal",insightTab:"likes",insightScrollY:0,insightSelectedInApp:false};delete state.insightPendingTab;
      const url=new URL(window.location.href);
      for(const key of ["insightMode","insightTab","analysisPanel","studioTask","studioArticle"])url.searchParams.delete(key);
      window.history.replaceState(state,"",url.href);
      setNavTab("likes");setMode("normal");
      window.dispatchEvent(new Event("mumei-insight-navigation"));
      requestAnimationFrame(()=>requestAnimationFrame(()=>document.querySelector<HTMLElement>(".miu")?.scrollIntoView({block:"start",behavior:"auto"})));
    };
    window.addEventListener("mumei-insight-root",root);
    return()=>window.removeEventListener("mumei-insight-root",root);
  },[]);
  useEffect(()=>{
    if(mode!=="notifications")return;
    let stopped=false,tries=0,timer=0,lastTop:number|null=null,stableFrames=0;
    const previousOverflow=document.documentElement.style.overflowY;
    document.documentElement.style.overflowY="hidden";
    const finish=(el:HTMLElement)=>{
      if(stopped)return;
      document.documentElement.style.overflowY=previousOverflow;
      const top=Math.max(0,window.scrollY+el.getBoundingClientRect().top-72);
      window.scrollTo({top,behavior:"auto"});
    };
    const waitForPanel=()=>{
      if(stopped)return;
      const el=document.getElementById("minf-notifications");
      if(el&&el.offsetHeight>80){
        const top=Math.round(el.getBoundingClientRect().top);
        stableFrames=lastTop===top?stableFrames+1:0;
        lastTop=top;
        if(stableFrames>=1){finish(el);return}
      }
      if(tries++<20)timer=window.setTimeout(()=>requestAnimationFrame(waitForPanel),80);
      else{
        document.documentElement.style.overflowY=previousOverflow;
        if(notificationEntryY.current!==null)window.scrollTo({top:notificationEntryY.current,behavior:"auto"});
      }
    };
    requestAnimationFrame(()=>requestAnimationFrame(waitForPanel));
    return()=>{stopped=true;if(timer)window.clearTimeout(timer);document.documentElement.style.overflowY=previousOverflow}
  },[mode]);
  useEffect(()=>{
    // Recheck a saved relationship checkpoint when INSIGHT opens or resumes,
    // independently of which tab the user visited. A due sync runs in the
    // background; opening a tab never forces a full history reload.
    const check=()=>{if(autoSyncEnabledRef.current&&document.visibilityState==="visible")void relationSync(false)};
    // Let the session and first visible saved page finish before starting a
    // bounded background relationship checkpoint, not an extra first-paint call.
    let armed=false;
    const pending=window.setTimeout(()=>{armed=true;if(!skipSocialBootstrap.current)check()},4500);
    const resume=()=>{if(armed)check()};
    window.addEventListener("focus",resume);
    window.addEventListener("pageshow",resume);
    document.addEventListener("visibilitychange",resume);
    return()=>{window.clearTimeout(pending);window.removeEventListener("focus",resume);window.removeEventListener("pageshow",resume);document.removeEventListener("visibilitychange",resume)};
  },[]);
  useEffect(()=>{
    if(!official)void loadOfficial();const touch=()=>{lastInteraction.current=Date.now()};
    window.addEventListener("pointerdown",touch,{passive:true});window.addEventListener("touchstart",touch,{passive:true});window.addEventListener("wheel",touch,{passive:true});window.addEventListener("scroll",touch,{passive:true});
    // Each panel verifies immediately on mount; no delayed duplicate startup reload.
    const timer=window.setInterval(()=>{if(autoSyncEnabledRef.current&&document.visibilityState==="visible")void refreshSavedData(false)},15*60_000);
    const visible=()=>{
      if(document.visibilityState!=="visible"||!autoSyncEnabledRef.current)return;
      const {mode:currentMode,tab:currentTab}=navigation.current;
      const ownerScope=String(currentStoredInsightAccount()?.noteId||"").toLowerCase()==="ss_yr";
      // These owner views already reconcile on return. A shell revision here
      // aborts or duplicates that check and can revalidate every retained page.
      // The 15-minute safety check and explicit refresh still use the revision.
      const viewChecksItsOwnReturn=currentMode==="comments"||currentMode==="notifications"||(currentMode==="normal"&&currentTab==="likes");
      if(ownerScope&&viewChecksItsOwnReturn){
        if(!manualRefreshRunning.current&&!officialRequest.current.controller&&Date.now()-Math.max(lastSavedCheck.current,lastOwnerResumeSessionCheck.current)>=60_000){
          lastOwnerResumeSessionCheck.current=Date.now();
          void loadOfficial();
        }
        return;
      }
      if(Date.now()-lastSavedCheck.current>=60_000)void refreshSavedData(false);
      else if(!officialRequest.current.controller)void loadOfficial();
    };
    document.addEventListener("visibilitychange",visible);window.addEventListener("pageshow",visible);window.addEventListener("online",visible);
    return()=>{window.clearInterval(timer);officialRequest.current.id++;officialRequest.current.controller?.abort();window.removeEventListener("pointerdown",touch);window.removeEventListener("touchstart",touch);window.removeEventListener("wheel",touch);window.removeEventListener("scroll",touch);document.removeEventListener("visibilitychange",visible);window.removeEventListener("pageshow",visible);window.removeEventListener("online",visible);publicSyncRun.current++;publicSyncController.current?.abort();publicSyncController.current=null;running.current=false}
  },[]);
  useEffect(()=>{
    void checkRelease();const timer=window.setInterval(()=>{if(document.visibilityState==="visible")void checkRelease()},15*60_000);const refresh=()=>{if(document.visibilityState==="visible")void checkRelease()};
    const storageRefresh=(event:StorageEvent)=>{if(event.key===DASHBOARD_VERSION_STORAGE_KEY)refresh()};
    const toolReady=()=>setNotificationInstalled(liveNotificationVersion());
    window.addEventListener("online",refresh);window.addEventListener("storage",storageRefresh);
    window.addEventListener("focus",refresh);window.addEventListener("pageshow",refresh);window.addEventListener("mumei-insight-tool-ready",toolReady);document.addEventListener("visibilitychange",refresh);
    return()=>{window.clearInterval(timer);window.removeEventListener("online",refresh);window.removeEventListener("storage",storageRefresh);window.removeEventListener("focus",refresh);window.removeEventListener("pageshow",refresh);window.removeEventListener("mumei-insight-tool-ready",toolReady);document.removeEventListener("visibilitychange",refresh);if(appFeedbackTimer.current)window.clearTimeout(appFeedbackTimer.current)}
  },[]);
  const appLatest=release?.appVersion||"";
  const appUpdateAvailable=Boolean(appLatest&&versionDiffers(CURRENT_INSIGHT_APP_VERSION,appLatest));
  const notificationLatest=release?.notificationVersion||CURRENT_NOTIFICATION_VERSION;
  const notificationMissing=Boolean(releaseChecked&&notificationLatest&&!notificationInstalled);
  const notificationUpdateAvailable=Boolean(notificationLatest&&notificationInstalled&&versionDiffers(notificationInstalled,notificationLatest));
  const dashboardLatest=release?.dashboardVersion||CURRENT_DASHBOARD_VERSION;
  const dashboardMissing=Boolean(releaseChecked&&dashboardLatest&&!dashboardInstalled);
  const dashboardUpdateAvailable=Boolean(dashboardLatest&&dashboardInstalled&&versionDiffers(dashboardInstalled,dashboardLatest));
  const noteId=String(official?.member?.noteId||currentStoredInsightAccount()?.noteId||"").toLowerCase();
  const updateReturn=captureInsightReturn({mode,tab:navTab,account:noteId});
  useEffect(()=>{
    const url=new URL(window.location.href),outcome=url.searchParams.get("dashboardSync");
    if(!outcome)return;
    const messages:Record<string,string>={ok:"公式ダッシュボードを同期しました",unchanged:"公式ダッシュボードを確認しました｜変更なし",partial:"取得済み分を保存しました｜一部は未取得",failed:"自動同期できませんでした｜前回保存分を表示します",skipped:"公式ダッシュボード未更新｜前回保存分を表示します"};
    if(messages[outcome])showAppFeedback(messages[outcome],6500);
    for(const key of ["dashboardSync","dashboardVersion","dashboardAt"])url.searchParams.delete(key);
    window.history.replaceState(window.history.state,"",url.href);
  },[]);
  // Refresh the saved snapshot in place. Official note sync must not take over the INSIGHT tab on entry or resume.
  const dashboardSetupHref=`./dashboard-setup.html?from=analysis${noteId?`&account=${encodeURIComponent(noteId)}`:""}&return=${encodeURIComponent(updateReturn)}`;
  const notificationConnectionHref=`./notification-connection.html?from=insight${noteId?`&notificationAccount=${encodeURIComponent(noteId)}`:""}&return=${encodeURIComponent(updateReturn)}`;
  function withCurrentReturn(href:string){const target=new URL(href,window.location.href);target.searchParams.set("return",captureInsightReturn({...navigation.current,account:String(currentStoredInsightAccount()?.noteId||noteId).toLowerCase()}));return target.href}
  const dashboardCardContent=<><strong>📊 分析</strong><small>{dashboardInstalled?`ダッシュボード v${dashboardInstalled}`:"ダッシュボード同期は未導入"}{dashboardUpdateAvailable&&dashboardLatest?` → v${dashboardLatest}`:""}</small><span>{releaseError?"更新確認に失敗｜再確認できます":"公式ダッシュボード＋INSIGHT"}</span></>;
  const account=currentStoredInsightAccount();
  const [ownerClassic,setOwnerClassic]=useState(()=>localStorage.getItem(OWNER_LAYOUT_KEY)==="classic");
  useEffect(()=>{
    const change=()=>setOwnerClassic(localStorage.getItem(OWNER_LAYOUT_KEY)==="classic");
    window.addEventListener("mumei-insight-owner-layout",change);
    window.addEventListener("storage",change);
    return()=>{window.removeEventListener("mumei-insight-owner-layout",change);window.removeEventListener("storage",change)};
  },[]);
  const ownerLayout=Boolean(accountScope==="ss_yr"&&official?.member?.noteId==="ss_yr"&&official.token&&!ownerClassic);
  const analysisEntry=(compact=false)=><div className={`miv5-launcher-item analysis ${compact?"ow-analysis-entry ":""}${mode==="analysis"?"active ":""}${dashboardUpdateAvailable||notificationUpdateAvailable?"needs-update":dashboardMissing?"needs-install":""}`}>
    <button type="button" onClick={()=>openMode("analysis")} aria-label="分析を開く">{compact?<span className="ow-analysis-label"><b>分析</b><small>公式値と履歴</small></span>:<><span className="icon" aria-hidden="true">📊</span><b>分析</b></>}</button>
    <a className="gear" href={dashboardSetupHref} onClick={event=>{event.currentTarget.href=withCurrentReturn(event.currentTarget.href)}} aria-label="分析設定">⚙</a>
  </div>;
  const notificationEntry=(compact=false)=><div className={`miv5-launcher-item notification ${compact?"ow-notification-entry ":""}${mode==="notifications"?"active":""}`}>
    <button type="button" onClick={()=>{window.location.href=withCurrentReturn(notificationConnectionHref)}} aria-label="本人通知の連携と履歴を開く"><span className="icon" aria-hidden="true">🔔</span><b>本人通知</b></button>
  </div>;
  const creatorId=String(official?.member?.noteId||account?.noteId||noteId||"").replace(/^@/,"");
  const creatorName=String(official?.member?.displayName||official?.member?.nickname||account?.displayName||creatorId||"noteクリエイター");
  const creatorImage=String(official?.member?.imageUrl||official?.member?.profileImageUrl||account?.imageUrl||"");
  const modeMeta={
    normal:{title:"",sub:""},
    comments:{title:"コメント解析",sub:"返信の抜けと会話の続きまで追跡"},
    favorites:{title:"お気に入り",sub:"追いたいクリエイターを見失わない"},
    social:{title:"フォロー解析",sub:"フォロー関係の変化を照合"},
    notifications:{title:"本人通知",sub:"本人通知を履歴として残す"},
    analysis:{title:"分析",sub:"公式値と保存履歴を重ねて読む"},
  }[mode];
  return <div className={`miv5 mode-${mode}`}><div key={`light:${mode}:${navTab}`} className="miv5-page-light" aria-hidden="true"/>
    <section ref={creatorMotion.ref} data-motion={creatorMotion.motion?"on":"off"} className={`miv5-creator-first${ownerLayout?" miv5-owner-hero":""}`} aria-label="現在のクリエイター">{ownerLayout?<div className="miv5-owner-masthead"><div className="miv5-owner-wordmark"><strong>INSIGHT</strong><small>無名S note</small></div><a className="miv5-top-caution" href="./insight-data-notice.html"><span aria-hidden="true">⚠</span> 注意</a></div>:<div key={`${mode}:${navTab}`} className="miv5-hero-signature" aria-hidden="true"><strong><span>無名 S note</span><span>INSIGHT</span></strong><i/></div>}
      <div className="miv5-creator-avatar"><CreatorAvatar name={creatorName} image={creatorImage} noteId={creatorId} eager/></div>
      <div className="miv5-creator-copy">
        <h1>{creatorName}</h1>
        {creatorId?<a href={`https://note.com/${creatorId}`} target="_blank" rel="noreferrer">@{creatorId} ↗</a>:null}
      </div>
      <div className="miv5-creator-actions">
        <div className="miv5-creator-brand">{!ownerLayout&&<span>◇</span>}<small>v{CURRENT_INSIGHT_APP_VERSION}</small></div>
        <button type="button" onClick={()=>{sessionStorage.setItem("mumei-insight-account-switch-lock-v1","1");setAccessIntent("switch");location.hash="access/insight"}}>アカウント切替</button>
      </div>
    </section>
    {ownerLayout&&mode!=="notifications"&&<button type="button" className="miv5-owner-notice-primary" onClick={()=>openMode("notifications")}>
      <span aria-hidden="true">🔔</span><strong>本人通知を見る</strong><small>新着・保存済み</small><span aria-hidden="true">›</span>
    </button>}
    {(!ownerLayout||mode!=="normal")?<section className={`miv5-command-stage ${mode==="normal"?"main":""}`} aria-label="INSIGHT主要機能">
      {mode!=="normal"?<header className="miv5-mode-label"><h2>{modeMeta.title}</h2><p>{modeMeta.sub}</p></header>:null}
      {!ownerLayout?<nav className="miv5-launcher" aria-label="INSIGHTランチャー"><div key={`${mode}:${navTab}`} className="miv5-launcher-halo" aria-hidden="true"><i/><i/></div>
        <a className="miv5-launcher-item caution" href="./insight-data-notice.html"><span className="icon">⚠</span><b>注意</b></a>
        {analysisEntry()}{notificationEntry()}
      </nav>:null}
    </section>:null}
    <OwnerNoteActionProvider token={official?.member?.noteId==="ss_yr" ? official.token : ""}
      pendingOwnerToken={!official && accountScope==="ss_yr" ? localStorage.getItem(INSIGHT_TOKEN_KEY) || "" : ""}
      recheckOwner={() => { if (!officialRequest.current.controller) void loadOfficial(); }}>
    <div className="owner-panel-shell">
    {accountScope==="ss_yr"&&official?.member?.noteId==="ss_yr"&&official.token?
     <Suspense fallback={<p role="status">本人専用メニューを読み込んでいます…</p>}><OwnerWorkspace key={official.token} token={official.token} open={openOwnerPanel} analysisEntry={ownerLayout?analysisEntry(true):undefined} activeItem={mode==="analysis"?(new URLSearchParams(window.location.search).get("studioTask")==="prompt"?"prompt":window.history.state?.analysisPanel||"dashboard"):navTab}/></Suspense>:
     accountScope==="ss_yr"&&!official&&account?.memberToken===localStorage.getItem(INSIGHT_TOKEN_KEY)&&localStorage.getItem("insight-layout:ss_yr:v1")!=="classic"?
     <section className="ow ow-pending" aria-label="本人メニュー確認中" style={{margin:"10px 0",padding:12,border:"1px solid #30505a",borderRadius:16}}>
      <strong>今日の作業</strong><p role="status">本人専用機能は認証確認後に表示します。</p>
      <details><summary>履歴を探す</summary>
      <nav style={{display:"grid",gridTemplateColumns:"repeat(2,minmax(0,1fr))",gap:7}} aria-label="従来の各機能">
       {INSIGHT_NAV_ITEMS.map(([key,label])=><button key={key} type="button" aria-pressed={mode!=="analysis"&&navTab===key} onClick={()=>handleUnifiedTab(key)}>{label}</button>)}
      </nav></details>
      <button type="button" onClick={()=>{if(!officialRequest.current.controller)void loadOfficial()}}>本人認証を再確認</button>
     </section>:null}
    {appFeedback?<section className={`miv5-app-feedback ${appFeedback.startsWith("⚠")?"error":""}`} role="status">{appFeedback}</section>:null}
    {normalVisited.current?<div className="miv5-unified-slot" hidden={mode!=="normal"}><Suspense fallback={<p className="miv5-scene-loading" role="status">画面を読み込んでいます…</p>}><MemberInsightUnifiedV4 revision={revision} active={mode==="normal"} onTabChange={handleUnifiedTab}/></Suspense></div>:null}
    <Suspense fallback={<p className="miv5-scene-loading" role="status">画面を読み込んでいます…</p>}>
    {mode==="comments"?<div className="miv5-final-slot"><MemberInsightCommentsFinal revision={revision} noteId={noteId}/></div>:null}
    {mode==="favorites"?<div className="miv5-final-slot"><MemberInsightFavoritesFinal revision={revision}/></div>:null}
    {mode==="social"?<div className="miv5-final-slot"><MemberInsightSocialV2 revision={revision}/></div>:null}
    {mode==="notifications"?<div className="miv5-final-slot"><MemberInsightNotificationsFinal revision={revision} noteId={String(official?.member?.noteId||"")} primaryInbox={ownerLayout} connectionHref={ownerLayout?withCurrentReturn(notificationConnectionHref):undefined}/></div>:null}
    {mode==="analysis"?<div className="miv5-final-slot"><MemberInsightAnalysisHub revision={revision} onBack={backMode} noteId={noteId} algorithmToken={official?.member?.noteId==="ss_yr"?official.token:""} dashboardInstalled={dashboardInstalled} notificationInstalled={notificationInstalled} dashboardLatest={dashboardLatest} notificationLatest={notificationLatest}/></div>:null}
    </Suspense>
    </div>
    </OwnerNoteActionProvider>
  </div>;
}
