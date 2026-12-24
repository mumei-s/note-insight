import { useEffect, useMemo, useRef, useState } from "react";
import { INSIGHT_TOKEN_KEY, currentStoredInsightAccount, EXPLICIT_LOGOUT_KEY_PREFIX } from "./insight-account-store";
import { readInsightSession, verifiedInsightSessionIdentity } from "./insight-session-request";
import { fetchInsightResource } from "./insight-view-lifecycle";
import { diagnose, publicReport, type Snapshot } from "./algorithm-lab-diagnosis";
import { AlgorithmArticleStudio, type StudioLibrary, type Prepared } from "./algorithm-article-studio";
import { PopularStudy } from "./algorithm-lab-knowledge";
import { METHOD_ID, DATA_ID, readEntries, normalizeEntry, type Entry } from "./algorithm-knowledge-model";
import { campaignWritingContext } from "./algorithm-lab-campaign";
import { DashboardResearch } from "./algorithm-lab-dashboard";
import { ArchiveComparison } from "./algorithm-lab-archive";
import { AlgorithmLabChart } from "./algorithm-lab-chart";
import { LAB_STORAGE } from "./algorithm-lab-model";
import {Panorama, recentWide,keepWide,type Wide} from "./algorithm-lab-panorama";
import {readSavedInsightView,writeSavedInsightView,removeSavedInsightView} from "./insight-saved-view";
import {Reports,Method,type Research} from "./algorithm-lab-impact";
import {ParticipantEvidence} from "./algorithm-saved-studio";
import "./algorithm-lab.css";

const ENDPOINT="https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-algorithm-research";
type Run={slot:number;at:string;snapshot:Snapshot};
function current(token:string){return !!token&&localStorage.getItem(INSIGHT_TOKEN_KEY)===token&&currentStoredInsightAccount()?.noteId?.toLowerCase()==="ss_yr"&&localStorage.getItem(EXPLICIT_LOGOUT_KEY_PREFIX+"ss_yr")!=="1";}
const fmt=(v:number|null|undefined)=>v==null?"未取得":v.toLocaleString("ja-JP",{maximumFractionDigits:1});
const date=(v:string)=>new Date(v).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo"});
function download(name:string,content:string,mime:string){
 const url=URL.createObjectURL(new Blob([content],{type:mime})),a=document.createElement("a");a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function legacyCount(){try{return JSON.parse(localStorage.getItem(LAB_STORAGE)||"null")?.rows?.length||0}catch{return 0}}
const CACHE="insight-algorithm-readonly:ss_yr:v6";
function aggregateOnly(r:Run):Run{return {...r,snapshot:{...r.snapshot,benchmark:r.snapshot.benchmark.filter(x=>x.group==="top"||x.group==="control")}};}
function cachedRuns():Run[]{try{const v=JSON.parse(localStorage.getItem(CACHE)||"[]");return Array.isArray(v)?v.slice(0,8).map(aggregateOnly):[]}catch{return []}}
function mergeRuns(a:Run[],b:Run[]){return [...new Map([...a,...b].map(r=>[r.at,r])).values()].sort((x,y)=>Date.parse(y.at)-Date.parse(x.at)).slice(0,10);}
function cacheRuns(v:Run[]){try{const s=JSON.stringify(v.slice(0,8));if(s.length<700000)localStorage.setItem(CACHE,s)}catch{}}
const STATUS:Record<string,string>={"read-only":"最新の観測を取得しました（サーバーへの追加保存なし）",collected:"最新の研究データを保存しました",cached:"同じ6時間枠の保存済み研究を表示",failed:"公開ページを取得できませんでした。前回データを維持しています", "retry-later":"観測間隔制限中。保存済みデータを表示",history:"保存済み研究データ"};
type LabProps={token:string;studio?:boolean;initialArticle?:string;openStudio:(id?:string)=>void};
export function AlgorithmLab({token,studio=false,initialArticle="",openStudio}:LabProps){
 const [participant,setParticipant]=useState<any>(null),[participantBusy,setParticipantBusy]=useState(false),[participantError,setParticipantError]=useState("");
 const [studies,setStudies]=useState<Research>({});
 const [authorized,setAuthorized]=useState(false),[runs,setRuns]=useState<Run[]>([]),[selected,setSelected]=useState("");
 const [busy,setBusy]=useState(false),[message,setMessage]=useState("本人認証確認中");
 const [library,setLibrary]=useState<StudioLibrary|null>(null),[tab,setTab]=useState<"diagnosis"|"research">("research");
 const active=useRef(false),generation=useRef(0),flight=useRef(false),controller=useRef<AbortController|null>(null);
 const snap=runs[0]?.snapshot;
 const ownId=selected&&snap?.own.some(x=>x.id===selected)?selected:snap?.own[0]?.id||"";
 const result=useMemo(()=>snap?diagnose(snap,ownId):null,[snap,ownId]);
 const report=useMemo(()=>snap?publicReport(snap,ownId):null,[snap,ownId]);
 const [reports,setReports]=useState<Wide[]>([]),[more,setMore]=useState(false),[showDashboard,setShowDashboard]=useState(false);
 const [showKnowledge,setShowKnowledge]=useState(false),[researchNotes,setResearchNotes]=useState<Entry[]>([]),[knowledgeState,setKnowledgeState]=useState("");
 const scope={account:"ss_yr",token};
 async function check(){
  if(!current(token))throw Error("本人アカウントでログインしてください");
  const identity=verifiedInsightSessionIdentity(await readInsightSession(token));
  if(!current(token)||identity?.member.noteId!=="ss_yr"||identity.token!==token){setAuthorized(false);setLibrary(null);setRuns([]);throw Error("ss_yr本人の認証を確認できません");}
 }
 async function api(body:Record<string,unknown>,signal:AbortSignal,timeout=85000){
  const response=await fetchInsightResource(ENDPOINT,{method:"POST",headers:{"Content-Type":"application/json","X-Insight-Token":token},body:JSON.stringify(body),cache:"no-store",signal},timeout);
  const p=await response.json().catch(()=>null);
  if(response.status===401||response.status===403){removeSavedInsightView("studio-shelf",scope);setAuthorized(false);setLibrary(null);setRuns([]);setMessage("本人アカウントでログインしてください");throw Error("本人の認証を確認できません");}
  if(!response.ok||p?.ok!==true)throw Error(p?.error==="AI_NOT_CONFIGURED"?"AI連携用のAPIキーが未設定です":p?.error==="AI_OUTPUT_INCOMPLETE"?"AIの回答が完了しませんでした。入力を短くして再試行してください":"取得または生成に失敗しました。既存の原稿・データは維持しています");
  return p;
 }
 async function ensureExternalResearch(signal:AbortSignal){
  const url=new URL("algorithm-research-local.mjs",new URL(import.meta.env.BASE_URL,location.origin)).href;
  const module=await import(/* @vite-ignore */ url);
  const d=await module.syncSavedResearch({token,signal,valid:()=>active.current&&current(token),onProgress:(n:number,total:number)=>{if(active.current)setMessage("他者研究の取り込み "+n+"/"+total);}});
  if(d.report.peerArticles>0){window.dispatchEvent(new Event("algorithm-research-updated"));return true;}
  return false;
 }
 async function prepareArticle(body:Record<string,unknown>,signal:AbortSignal):Promise<Prepared>{
  const seq=generation.current;
  await check();
  if(signal.aborted||seq!==generation.current)throw Error("記事作成を中断しました");
  // Archive transfer is explicit. A new article never waits on dozens of old files.
  const external=readEntries([]).some(e=>e.id==="local-cross-v1"&&e.body.includes("他者"));
  if(signal.aborted||seq!==generation.current||!current(token))throw Error("記事作成を中断しました");
  const p=await api(body,signal,56000);
  if(signal.aborted||seq!==generation.current||!active.current||!current(token))throw Error("記事作成を中断しました");
  if(p.wide)keepWide(token,p.wide);
  const realPeer=(x:any)=>x&&x.top?.n>=3&&x.control?.n>=3;
  if(!external&&!realPeer(p.report)&&!realPeer(p.archive))p.prompt+="\n【標本不足】他者比較の根拠不足。本人記事を成功法則とせず、ChatGPTで現在の他者公開面を追加確認し、未確認なら仮説として制作する。";

  try{
   const url=new URL("algorithm-research-local.mjs",new URL(import.meta.env.BASE_URL,location.origin)).href;
   const module=await import(/* @vite-ignore */ url);
   p.rankEvidence=await module.readLocalRankEvidence(p.keyword,body.mode==="published"?body.articleId:null,undefined,signal);
  }catch{p.rankEvidence=null;}
  if(signal.aborted||seq!==generation.current||!active.current||!current(token))throw Error("記事作成を中断しました");
  const local=cachedRuns();
  if(body.mode==="published"&&typeof body.articleId==="string"){
   const id=body.articleId;
   const match=local.find(r=>r.snapshot.own.some(a=>a.id===id));
   if(match&&(!p.graphAt||Date.parse(match.at)>Date.parse(p.graphAt))){
    p.prompt+="\n【選択記事の端末保存グラフ・観測 "+match.at+"】\n"+JSON.stringify(publicReport(match.snapshot,id));
   }
  }
  const recent=local.find(r=>r.snapshot.campaign);
  if(recent&&(!p.campaignAt||Date.parse(recent.at)>Date.parse(p.campaignAt))&&/タイミー|コンテスト|スキのお釣り/.test([p.keyword,body.memo,body.draft].join(" "))){
   const s=recent.snapshot;
   p.prompt+="\n【企画に関する参考グラフ・観測 "+recent.at+"】\n"+JSON.stringify(campaignWritingContext(s.own,s.benchmark,s.surfaces,s.campaign));
  }
  return p;
 }
 async function importSaved(){
  if(!current(token)||flight.current)return;
  const c=new AbortController(),signal=c.signal;controller.current=c;flight.current=true;setBusy(true);
  try{await check();const done=await ensureExternalResearch(signal);if(current(token)&&!signal.aborted)setMessage(done?"圧縮観測を取り込みました":"取り込める観測はありません");}
  catch{if(!signal.aborted)setMessage("取り込みを完了できませんでした。既存の観測を維持しています");}
  finally{if(controller.current===c){flight.current=false;setBusy(false);}}
 }
 async function wideCheck(signal:AbortSignal){
  const p=await api({action:"panorama"},signal,23000);
  if(signal.aborted||!active.current||!current(token))return;
  if(!p.wide?.observed){setMessage("公開面を取得できませんでした。保存分のみを表示します");return;}
  setReports(keepWide(token,p.wide));setMessage("横断観測を確認しました。直近10分以内の同一観測は再利用します");
 }
 async function updateWide(){
  if(!current(token)||flight.current)return;
  const c=new AbortController();controller.current=c;flight.current=true;setBusy(true);
  try{await wideCheck(c.signal);}catch{if(!c.signal.aborted)setMessage("横断観測の更新に失敗しました。保存分を維持しています");}
  finally{if(controller.current===c){flight.current=false;setBusy(false);}}
 }
 async function refreshResearch(){
  if(!authorized||flight.current||!current(token))return;
  flight.current=true;setBusy(true);setMessage("記事を分析・比較しています…");
  const seq=generation.current,c=new AbortController();controller.current=c;
  const valid=()=>active.current&&seq===generation.current&&current(token)&&!c.signal.aborted;
  try{
   await check();if(!valid())return;
   const p=await api({action:"research"},c.signal);
   await check();if(!valid())return;
   if(!Array.isArray(p.runs))throw Error("研究データを取得できませんでした");
   const next=mergeRuns(p.runs,cachedRuns());setRuns(next);cacheRuns(next);setMessage(STATUS[p.status]||"研究データを更新しました");
  }catch(e){if(valid())setMessage(String((e as Error).message||e));}
  finally{if(controller.current===c){controller.current=null;flight.current=false;if(active.current)setBusy(false);}}
 }
 useEffect(()=>{
  active.current=true;const seq=++generation.current,c=new AbortController();controller.current=c;
  const invalidate=()=>{if(!current(token)){generation.current++;controller.current?.abort();setAuthorized(false);setRuns([]);setLibrary(null);setMessage("アカウントが変更されました");}};
  const valid=()=>active.current&&seq===generation.current&&current(token)&&!c.signal.aborted;
  const begin=async()=>{
   setBusy(true);flight.current=true;
   try{
    await check();if(!valid())return;
    if(studio){
     const copy=readSavedInsightView<StudioLibrary>("studio-shelf",scope);
     if(copy?.value?.inventory&&Array.isArray(copy.value.articles)&&Array.isArray(copy.value.knowledge)){
      setLibrary(copy.value);setAuthorized(true);
      if(Date.now()-copy.savedAt<60000&&copy.value.knowledge.some(e=>normalizeEntry(e)?.id===DATA_ID))return;
     }
     const lib=await api({action:"studio-library"},c.signal);
     if(!valid())return;
     if(!Array.isArray(lib.knowledge)||!Array.isArray(lib.articles)||!lib.inventory)throw Error("研究資料を読み込めませんでした");
     writeSavedInsightView("studio-shelf",scope,lib);
     setLibrary(lib);setAuthorized(true);return;
    }
    const copies=recentWide(token),local=cachedRuns();
    setRuns(local);setReports(copies);setAuthorized(true);setMessage("分野ごとの公開面を照合中…");
    const now=Date.now();
    const latest=copies.length&&now>=Date.parse(copies[0].at)&&now-Date.parse(copies[0].at)<600000;
    const update=latest?Promise.resolve().then(()=>setMessage("10分以内の保存観測を表示中")):wideCheck(c.signal);
    const prior=local.length?Promise.resolve():api({action:"history"},c.signal).then(old=>{
     if(valid()&&Array.isArray(old.runs)){const list=mergeRuns(old.runs.map(aggregateOnly),local);setRuns(list);if(list.length)cacheRuns(list);}
    });
    const done=await Promise.allSettled([update,prior]);
    if(valid()&&done[0].status==="rejected")setMessage("今回の取得に失敗しました。前回の観測を維持しています");
   }catch(e){if(valid())setMessage(String((e as Error).message||e));}
   finally{if(controller.current===c){controller.current=null;flight.current=false;if(active.current)setBusy(false);}}
  };
  window.addEventListener("storage",invalidate);window.addEventListener("mumei-insight-accounts",invalidate);window.addEventListener("focus",invalidate);
  void begin();
  return()=>{active.current=false;generation.current++;c.abort();controller.current?.abort();window.removeEventListener("storage",invalidate);window.removeEventListener("mumei-insight-accounts",invalidate);window.removeEventListener("focus",invalidate);};
 },[token,studio]);
 useEffect(()=>{
  if(!authorized||!current(token))return;
  const c=new AbortController(),key="owner-research-papers-v1";
  const saved=readSavedInsightView<Research>(key,scope),now=Date.now();
  const latest=saved?.value||{};
  if(saved&&now>=saved.savedAt&&now-saved.savedAt<(latest.failed?3600000:86400000)){setStudies(latest);return;}
  setStudies({...latest,pending:true});
  const load=async()=>{
   let data:Research;
   try{
    const {papers}=await api({action:"papers"},c.signal,14000);
    if(!papers?.at||!Number.isInteger(papers.numeric))throw Error("EMPTY");
    data=papers.numeric?{last:papers}:{last:latest.last,empty:papers};
   }catch{data={last:latest.last,failed:true};}
   if(c.signal.aborted||!active.current||!current(token))return;
   writeSavedInsightView(key,scope,data);setStudies(data);
  };
  void load();return()=>c.abort();
 },[authorized,token]);
 useEffect(()=>{
  if(studio||!showKnowledge||!authorized||!current(token))return;
  const c=new AbortController();
  const valid=()=>!c.signal.aborted&&current(token);
  const accept=(lib:StudioLibrary)=>{
   if(!valid())return;
   const notes=readEntries(lib.knowledge.map(normalizeEntry).filter((e):e is Entry=>e!==null)).filter(e=>[METHOD_ID,DATA_ID,"R-20261215-EXPOSURE-STRATEGY-V1"].includes(e.id));
   setResearchNotes(notes);setKnowledgeState(notes.length?"":"新しい研究資料は未取得です");
  };
  setKnowledgeState("本人専用の保存資料を確認中");
  const cached=readSavedInsightView<StudioLibrary>("studio-shelf",scope);
  if(Array.isArray(cached?.value?.knowledge))accept(cached.value);
  if(cached&&Date.now()-cached.savedAt<60000&&Array.isArray(cached.value.knowledge)&&cached.value.knowledge.some(e=>normalizeEntry(e)?.id===DATA_ID))return()=>c.abort();
  void api({action:"studio-library"},c.signal,14000).then(lib=>{
   if(!valid()||!Array.isArray(lib.knowledge)||!Array.isArray(lib.articles)||!lib.inventory)return;
   writeSavedInsightView("studio-shelf",scope,lib);accept(lib);
  }).catch(()=>{if(valid())setKnowledgeState("取得できませんでした。保存分があれば維持しています。");});
  return()=>c.abort();
 },[studio,showKnowledge,authorized,token]);
 if(!authorized||!current(token))return <section className="alab"><h3>{studio?"記事メーカー":"ALGORITHM LAB"}</h3><p role="status">{message}</p><button onClick={()=>location.reload()}>再確認</button></section>;
 if(studio&&library)return <AlgorithmArticleStudio research={studies} library={library} initialArticle={initialArticle} prepare={prepareArticle} sessionToken={token} promptFirst={new URL(location.href).searchParams.get("studioTask")==="prompt"}/>;
 return <section className="alab" aria-label="本人専用アルゴリズム研究室">
  <header><small>PRIVATE RESEARCH</small><h3>アルゴリズム研究</h3><p>公開面の表示順を検証し、自分の記事を見直す</p></header>
  <div className="alab-tabs">{([["research","比較グラフ"],["diagnosis","自記事の診断"]] as const).map(([id,label])=><button key={id} aria-pressed={tab===id} onClick={()=>setTab(id)}>{label}</button>)}<button onClick={()=>openStudio()}>記事メーカーを開く</button></div>
  <button disabled={busy} onClick={()=>void updateWide()}>{busy?"確認中…":"横断データを更新"}</button>
  <p role="status" aria-live="polite">{message}</p>
  <details className="alab-drawer"><summary>参加者の匿名研究データ</summary><button disabled={participantBusy} onClick={async()=>{if(!current(token))return;setParticipantBusy(true);setParticipantError("");try{const p=await api({action:"participant-research",refresh:true},new AbortController().signal);if(active.current&&current(token))setParticipant(p.participantResearch)}catch{if(active.current)setParticipantError("取得できませんでした。")}finally{if(active.current)setParticipantBusy(false)}}}>{participantBusy?"集計中…":"保存データで比較"}</button>{participantError&&<p>{participantError}</p>}<ParticipantEvidence data={participant}/></details>
  <details className="alab-drawer" onToggle={e=>setShowKnowledge(e.currentTarget.open)}><summary>最新の仮説・結論・実行方針</summary><div className="alab-section"><small>本人専用研究資料。個別の観測値は記事本文に転用しません。公式の順位式ではありません。</small>{knowledgeState&&<p role="status">{knowledgeState}</p>}<PopularStudy entries={researchNotes}/>{researchNotes.filter(e=>e.id!==METHOD_ID&&e.id!==DATA_ID).map(e=><article className="alab-record" key={e.id}><b>{e.title}</b><small>{e.date} ／ {e.level}</small><p className="alab-pre">{e.body}</p></article>)}<button onClick={()=>openStudio()}>この研究を使って記事メーカーを開く</button></div></details>
  <Method/><Reports data={studies}/>
  {tab==="diagnosis"&&<button disabled={busy} onClick={()=>void refreshResearch()}>自記事と比較グラフを再取得</button>}
  {tab==="diagnosis"&&(snap?<div className="alab-kpis"><b>自記事 {snap.own.length}件</b><b>比較 {snap.benchmark.length}件</b><b>掲載面 {snap.surfaces.filter(x=>x.ok).length}/{snap.surfaces.length}</b></div>:<p>初回取得前です。研究結果がない状態で順位や効果は推定しません。</p>)}
  {snap&&tab==="diagnosis"&&<><small>研究日時 {date(snap.at)} JST</small><label>分析する自分の記事<select value={ownId} onChange={e=>{setSelected(e.target.value);}}>{snap.own.map(a=><option key={a.id} value={a.id}>{a.title||a.id}</option>)}</select></label></>}
  {tab==="diagnosis"&&result&&<div className="alab-section">
   <h4>今回、何をどう改善するか</h4>
   <div className="alab-highlight"><b>確認できた掲載範囲 {result.found}/{result.covered}</b><p>{result.higherCount?"同じ掲載面で自記事より前に出た他者 "+result.higherCount+"件を優先":"自記事より前の同タグ記事は未確認。一般の上位群を参考表示"}</p><p>{result.ageMatched?"テーマ・公開後日数が近い比較群":"同テーマ比較（公開後日数の一致不足）"}　{result.topCount}件</p><small>抽出結果はnote公式ランキング全体を示さず、因果関係も証明しません。</small></div>
   {result.actions.map((a,i)=><article key={i} className="alab-record"><b>{i+1}. {a.title}</b><p><strong>根拠：</strong>{a.evidence}</p><p><strong>実施：</strong>{a.do}</p><p><strong>検証：</strong>{a.verify}</p></article>)}
   <button onClick={()=>openStudio(ownId)}>この記事を改稿する</button>
   <h4>比較データ（中央値）</h4><div className="alab-table-scroll"><table><thead><tr><th>指標</th><th>自記事</th><th>上位抽出群</th><th>下位抽出群</th></tr></thead><tbody>{result.metrics.map(m=><tr key={m.key}><th>{m.label}</th><td>{fmt(m.own)}</td><td>{m.n>=3?fmt(m.top):"不足"} ({m.n})</td><td>{m.controlN>=3?fmt(m.control):"不足"} ({m.controlN})</td></tr>)}</tbody></table></div>
   <h4>自記事の改善前後（同じ観測面だけを比較）</h4>{runs.slice(1,6).map(old=>{const past=old.snapshot.own.find(a=>a.id===ownId);if(!past||!snap)return null;const keys=snap.surfaces.filter(x=>x.ok&&old.snapshot.surfaces.some(y=>y.ok&&y.keyword===x.keyword)&&Object.prototype.hasOwnProperty.call(past.positions,x.keyword)&&Object.prototype.hasOwnProperty.call(result.own.positions,x.keyword)).map(x=>x.keyword);if(!keys.length)return null;const before=keys.filter(k=>typeof past.positions[k]==="number").length,after=keys.filter(k=>typeof result.own.positions[k]==="number").length;return <p key={old.slot}>{date(old.at)} → 最新：掲載 {before} → {after} / 共通{keys.length}面{past.likes!==null&&result.own.likes!==null?" ／ スキ "+(result.own.likes-past.likes>=0?"+":"")+(result.own.likes-past.likes):""}（変化の原因は未確定）</p>})}
   <p>自記事の公式表示数：{fmt(result.official?.impressions)} ／ PV：{fmt(result.official?.views)}{result.officialPeriod?.at?"（保存 "+date(result.officialPeriod.at)+"）":""}</p>
   <button disabled={!report} onClick={()=>download("algorithm-research-anonymous.json",JSON.stringify(report,null,2),"application/json")}>匿名化した研究・改善データを出力</button>
  </div>}
  {tab==="research"&&<div className="alab-section">
   <Panorama reports={reports}/>
   <details className="alab-drawer" onToggle={e=>{if(e.currentTarget.open)setMore(true);}}><summary>過去の観測・無料記事の順位式を検証</summary>
   <button disabled={busy} onClick={()=>void importSaved()}>未取得の保存観測を端末に取り込む</button>
   {more&&<ArchiveComparison token={token}/>}</details>
   <details className="alab-drawer" onToggle={e=>{if(e.currentTarget.open)setShowDashboard(true);}}><summary>自記事の表示・PV・流入を確認</summary>{showDashboard&&<DashboardResearch token={token}/>}</details>
   <details className="alab-drawer"><summary>従来の比較グラフ・詳細観測</summary>
   <button disabled={busy} onClick={()=>void refreshResearch()}>自記事と比較グラフを再取得</button>
   <AlgorithmLabChart runs={runs}/><h4>匿名比較・継続観測</h4>
   <p>上位抽出群 {snap?.benchmark.filter(x=>x.group==="top").length||0}件 ／ 下位抽出群 {snap?.benchmark.filter(x=>x.group==="control").length||0}件</p>
   <p>比較対象の個人名・記事URL・タイトルは表示・出力しません。</p>
   {snap?.surfaces.map(x=><div key={x.keyword} className="alab-record"><b>{x.keyword}</b><span>{x.ok?x.depth+"件抽出":"取得失敗（未掲載とは区別）"}</span></div>)}
   <small>既存のサーバー履歴と端末内の直近観測を表示。容量対策のため新しい観測は端末へ最大8回保存し、研究サーバーへの定期保存は停止済みです。</small>
   {legacyCount()>0&&<small>旧版の端末内観測 {legacyCount()}件は削除せず保管しています。新しい診断とは集計条件が異なるため混ぜません。</small>}</details>
  </div>}
  <p className="alab-notice">自記事の公開反応・公開範囲の構造を比較します。非公開の購入・PV・高評価等は取得できた場合のみ表示。noteへの投稿やタグ変更は行いません。</p>
 </section>;
}
