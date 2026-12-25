import { OwnerNoteActions } from "./owner-note-actions";
import { CreatorAvatar } from "./creator-avatar";
import { InsightColumns } from "./member-insight-analysis-charts";
import { InsightDonut } from "./insight-donut";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
const SavedArticleStudio = lazy(() => import("./algorithm-saved-studio").then(m=>({default:m.SavedArticleStudio})));
const AlgorithmLab = lazy(() => import("./algorithm-lab").then(m => ({default:m.AlgorithmLab})));
import { useVisibleMotion } from "./insight-visible-motion";
import { loadNotificationSummary } from "./member-insight-analysis-summary-client";
import { MemberInsightAnalyticsProV3 } from "./member-insight-analytics-pro-v3";
import { EXPLICIT_LOGOUT_KEY_PREFIX, INSIGHT_TOKEN_KEY, currentStoredInsightAccount } from "./insight-account-store";
import { isFreshInsightView } from "./insight-view-lifecycle";
import * as traffic from "./insight-view-lifecycle";
import "./member-insight-analysis-hub.css";
import "./member-insight-analysis-menu.css";

import { readSavedInsightView, writeSavedInsightView, removeSavedInsightView, savedInsightViewKey } from "./insight-saved-view";
import { memberReadAuthFailure } from "./insight-member-db-fallback";
const summaryScope=()=>({account:currentStoredInsightAccount()?.noteId||"",token:localStorage.getItem(INSIGHT_TOKEN_KEY)||""});
const summaryKind=(period:number)=>"notification-analysis:"+period;
function savedSummary(period:number){const saved=readSavedInsightView<any>(summaryKind(period),summaryScope());return saved&&saved.value&&Date.now()-saved.savedAt<=7*86400000?saved:null}
const nf=new Intl.NumberFormat("ja-JP");
const n=(v:any)=>nf.format(Number(v||0));
const formatBytes=(size:number)=>size<1000?n(size)+" B":size<1e6?(size/1000).toFixed(1)+" KB":(size/1e6).toFixed(2)+" MB";

function TrafficDetails(){
  const [open,setOpen]=useState(false),[days,setDays]=useState<1|7>(1);
  const usage=open?traffic.insightTraffic?.(days):null;
  return <details onToggle={event=>setOpen(event.currentTarget.open)} style={{marginTop:10,padding:"8px 10px",fontSize:13,lineHeight:1.65,border:"1px solid #36505f",borderRadius:12}}>
    <summary style={{cursor:"pointer"}}>通信量　このブラウザの記録</summary>
    {usage&&<>
      <label>集計期間　<select value={days} onChange={event=>setDays(event.target.value==="7"?7:1)}><option value="1">今日</option><option value="7">直近7日間</option></select></label>
      <div style={{display:"grid",gridTemplateColumns:"1fr auto auto auto",columnGap:8,textAlign:"right",fontVariantNumeric:"tabular-nums"}}>
        <span style={{textAlign:"left"}}>項目</span><span>回数</span><span>送信</span><span>受信</span>
        {Object.entries(usage.rows).sort(([,a],[,b])=>b.received+b.sent-a.received-a.sent).map(([name,row])=>
          <div key={name} style={{display:"contents"}}><span style={{textAlign:"left"}}>{name}</span><span>{n(row.calls)}</span><span>{formatBytes(row.sent)}</span><span>{formatBytes(row.received)}</span></div>)}
        <b style={{textAlign:"left"}}>合計</b><b>{n(usage.total.calls)}</b><b>{formatBytes(usage.total.sent)}</b><b>{formatBytes(usage.total.received)}</b>
      </div>
      {usage.delta!==0&&<div>差分通信で全文取得より {formatBytes(Math.abs(usage.delta))} {usage.delta>0?"削減":"増加"}</div>}
      {usage.known>0&&<div>受信サイズの通知がある{n(usage.known)}件の合計 {formatBytes(usage.length)}（Content-Length）</div>}
      <div>計測開始後の対象APIの本文を圧縮前のサイズで集計します。日本時間で、このブラウザの全アカウント分です。画像・外部ツール・通信ヘッダーは含まず、回線の使用量とは異なります。</div>
      {usage.volatile&&<div>端末に保存できないため、この画面を閉じると新しい記録は消えます。</div>}
    </>}
  </details>;
}
const TYPE_LABEL:Record<string,string>={like:"スキ",comment_like:"コメント♡",comment:"コメント",reply:"返信",reply_self:"自分の記事返信",reply_other:"相手の記事返信",reply_unknown:"返信先確認待ち",membership_reaction_unknown:"メンシプ所有者確認待ち",follow:"フォロー",creator_article_posted:"記事投稿",magazine_follow:"マガジンフォロー",my_article_magazine_added:"自分の記事追加",magazine_article_added:"マガジン記事追加",magazine_join:"マガジン参加",membership_board:"メンシプ掲示板",membership_board_reply:"掲示板返信",membership_reaction:"メンシプ反応",membership_reaction_self:"自分のメンシプ反応",membership_reaction_joined:"参加中メンシプ反応",membership_started:"メンシプ開始",membership_plan:"プラン追加",membership_join:"メンシプ参加",purchase:"購入",tip:"チップ・サポート",buzz:"話題",rating:"高評価",points:"ポイント",quote:"引用・紹介",question_box_started:"質問箱開始",question_answer:"質問箱回答",image_used:"画像の使用",stock_photo:"画像の使用",purchased_article_updated:"購入した記事の更新",other:"その他"};

function Bars({items,total}:{items:{k:string;v:number}[];total?:number}){const safe=Array.isArray(items)?items:[],max=Math.max(1,...safe.map(x=>Number(x.v||0)));return <>{safe.map(x=><div className="miah-bar" key={x.k}><span>{x.k}</span><i><b style={{width:`${Math.max(0,Math.min(100,Number(x.v||0)/max*100))}%`}}/></i><em>{n(x.v)}件{total?` ${(Number(x.v||0)/Math.max(1,total)*100).toFixed(0)}%`:""}</em></div>)}</>}
function NotificationDeepAnalysis({revision=0}:{revision?:number}){
 const [,setScope]=useState(()=>savedInsightViewKey(summaryKind(0),summaryScope()));
 useEffect(()=>{const check=()=>setScope(savedInsightViewKey(summaryKind(0),summaryScope()));const events=["storage","mumei-insight-accounts","focus","pageshow","online"];for(const event of events)window.addEventListener(event,check);return()=>{for(const event of events)window.removeEventListener(event,check)}},[]);
 return <NotificationAnalysisView key={savedInsightViewKey(summaryKind(0),summaryScope())} revision={revision}/>;
}
function NotificationAnalysisView({revision=0}:{revision?:number}){
  const[period,setPeriod]=useState(0);
  const[data,setData]=useState<any>(()=>savedSummary(0)?.value||null),[savedAt,setSavedAt]=useState(()=>savedSummary(0)?.savedAt||0),[loading,setLoading]=useState(true),[error,setError]=useState(""),requestSeq=useRef(0),controllerRef=useRef<AbortController|null>(null),lastChecked=useRef(0),busy=useRef(false);
  const owner=useRef(savedInsightViewKey(summaryKind(0),summaryScope())),denied=useRef(false),displayPeriod=useRef(period),dataRef=useRef(data);dataRef.current=data;
  const sameScope=()=>owner.current===savedInsightViewKey(summaryKind(0),summaryScope());
  function changePeriod(next:number){displayPeriod.current=next;requestSeq.current++;controllerRef.current?.abort();lastChecked.current=0;const saved=denied.current?null:savedSummary(next);dataRef.current=saved?.value||null;setSavedAt(saved?.savedAt||0);setData(dataRef.current);setPeriod(next)}
  async function load(force=false){
    if(!sameScope())return;
    const seq=++requestSeq.current,token=localStorage.getItem(INSIGHT_TOKEN_KEY),controller=new AbortController();
    controllerRef.current?.abort();controllerRef.current=controller;busy.current=true;
    const current=()=>sameScope()&&!controller.signal.aborted&&seq===requestSeq.current&&token===localStorage.getItem(INSIGHT_TOKEN_KEY);
    setLoading(true);setError("");
    try{const next=await loadNotificationSummary(period,force,controller.signal,revision);if(current()){lastChecked.current=Date.now();denied.current=false;setSavedAt(0);dataRef.current=next;setData(next);writeSavedInsightView(summaryKind(period),summaryScope(),next,lastChecked.current)}}
    catch(e){if(current()){const message=String((e as Error)?.message||"本人通知分析に失敗しました");if(memberReadAuthFailure(message)){denied.current=true;setSavedAt(0);dataRef.current=null;setData(null);lastChecked.current=0;for(const p of [0,7,30,90])removeSavedInsightView(summaryKind(p),summaryScope())}setError(message)}}
    finally{if(current()){setLoading(false);busy.current=false;controllerRef.current=null}}
  }
  useEffect(()=>{void load(revision>0);return()=>{requestSeq.current++;controllerRef.current?.abort();controllerRef.current=null;busy.current=false}},[period,revision]);
  useEffect(()=>{
    const restore=()=>{if(period!==displayPeriod.current||!sameScope()||denied.current||dataRef.current)return;const saved=savedSummary(period);if(saved){setSavedAt(saved.savedAt);dataRef.current=saved.value;setData(saved.value)}};
    window.addEventListener("mumei-insight-storage-hydrated",restore);restore();return()=>window.removeEventListener("mumei-insight-storage-hydrated",restore);
  },[period]);
  useEffect(()=>{
    const resume=(event:Event)=>{if(document.visibilityState!=="visible"||busy.current)return;if(event.type!=="online"&&isFreshInsightView(lastChecked.current))return;void load(event.type==="online")};
    for(const name of ["focus","pageshow","online"])window.addEventListener(name,resume);document.addEventListener("visibilitychange",resume);
    return()=>{for(const name of ["focus","pageshow","online"])window.removeEventListener(name,resume);document.removeEventListener("visibilitychange",resume)};
  },[period,revision]);
  const savedNotice=savedAt?<p role="status">前回の保存済み分析：{new Intl.DateTimeFormat("ja-JP",{timeZone:"Asia/Tokyo",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"}).format(new Date(savedAt))} 時点</p>:null;
  if(loading&&!data)return <section className="miah-notification"><b>🔔 本人通知分析を集計中…</b><span>保存済み通知の件数・日付・反応者を確認しています。</span></section>;
  if(error&&!data)return <section className="miah-notification error"><b>⚠ 本人通知分析</b><span>{error}</span><button className="miah-reload" onClick={()=>void load(true)}>再読込</button></section>;
  if(!data?.sample)return <section className="miah-notification"><b>🔔 本人通知分析</b><span>選択期間の本人通知はありません。</span>{savedNotice}{loading?<p role="status">最新の通知を確認中…</p>:null}{error?<p role="alert">{error}</p>:null}<label>対象期間 <select value={period} onChange={e=>{changePeriod(Number(e.target.value))}}><option value={0}>全保存履歴</option><option value={7}>直近7日</option><option value={30}>直近30日</option><option value={90}>直近90日</option></select></label><button onClick={()=>void load(true)}>↻ 再集計</button></section>;
  const delta=data.prev7?((data.recent7-data.prev7)/data.prev7*100):data.recent7?100:0,topTypes=Array.isArray(data.topTypes)?data.topTypes:[],topActors=Array.isArray(data.topActors)?data.topActors:[],last14=Array.isArray(data.last14)?data.last14:[],timeBands=Array.isArray(data.timeBands)?data.timeBands:[];
  return <section className="miah-notification"><header><div><small>NOTIFICATION DEEP ANALYSIS V5</small><h3>本人通知の人物・交流分析</h3></div><div className="miah-head-actions"><span>{data.truncated?`取得${n(data.sample)} / 元データ${n(data.sourceTotal)}`:`保存${n(data.sample)}件を全件分析`}</span><button onClick={()=>void load(true)}>↻ 再集計</button></div></header>
    {savedNotice}{loading?<p role="status">最新の通知を確認中… 前回の分析は操作できます。</p>:null}{error?<p role="alert">{error} <button onClick={()=>void load(true)}>再読込</button></p>:null}<label className="miah-period">対象期間 <select value={period} onChange={e=>{changePeriod(Number(e.target.value))}}><option value={0}>全保存履歴</option><option value={7}>直近7日</option><option value={30}>直近30日</option><option value={90}>直近90日</option></select></label><div className="miah-kpis"><article><small>直近7日</small><b>{n(data.recent7)}件</b><span>{data.prev7?`前7日比 ${delta>=0?"+":""}${delta.toFixed(0)}%`:"前7日が0件のため比率なし"}</span></article><article><small>反応者</small><b>{n(data.people)}人</b><span>通知内ユニーク</span></article><article><small>コメント系</small><b>{n(data.comments)}件</b><span>コメント・返信・掲示板返信</span></article><article><small>メンシプ系</small><b>{n(data.membership)}件</b><span>参加・反応・掲示板</span></article><article><small>購入/支援</small><b>{n(data.money)}件</b><span>購入＋チップ</span></article><article><small>自記事のマガジン追加</small><b>{n(data.ownArticleAdds)}件</b><span>お返し確認の対象</span></article><article><small>メンシプ参加</small><b>{n(data.membershipJoins)}件</b><span>保存された参加通知</span></article><article><small>複数回反応した人</small><b>{n(data.repeatPeople)}人</b><span>対象期間で2件以上</span></article><article><small>分類済み率</small><b>{Number(data.classifiedRate||0).toFixed(1)}%</b><span>その他 {n(data.other)}件</span></article></div>
    <InsightDonut label="本人通知の項目別構成比" items={[...topTypes.map(([k,v]:[string,number])=>({label:TYPE_LABEL[k]||k,value:Number(v)})),...(Number(data.sample)>topTypes.reduce((n:number,x:any)=>n+Number(x[1]),0)?[{label:"残りの項目",value:Number(data.sample)-topTypes.reduce((n:number,x:any)=>n+Number(x[1]),0)}]:[])]}/><div className="miah-grid"><article><h4>通知カテゴリ構成</h4>{topTypes.map(([k,v]:[string,number])=><div className="miah-bar" key={k}><span>{TYPE_LABEL[k]||k}</span><i><b style={{width:`${Math.max(0,Math.min(100,Number(v||0)/Math.max(1,Number(data.sample||0))*100))}%`}}/></i><em>{n(v)}件</em></div>)}</article><article><h4>反応が多い人</h4>{topActors.slice(0,10).map((a:any,i:number)=><div className="miah-actor-row" key={`${a.url||a.name}-${i}`}>
      <OwnerNoteActions creator={[a.url, a.noteId]} creatorName={a.name} className="miah-actor-trigger">
        <CreatorAvatar person={a} name={a.name} className="miah-actor-avatar" />
      </OwnerNoteActions>
      <a href={a.url||undefined} target="_blank" rel="noreferrer"><b>{i+1}</b><span>{a.name}</span><em>{n(a.count)}件</em></a>
    </div>)}</article><article><h4>直近14日の保存通知（選択期間内）</h4><InsightColumns label="14日の通知推移" items={last14.map((x:any)=>({label:x.label,value:x.v}))}/></article><article><h4>時間帯別の件数（日本時間）</h4><Bars items={timeBands}/></article><article><h4>曜日別の件数（日本時間）</h4><InsightColumns label="通知が届いた曜日" items={(data.week||[]).map((x:any)=>({label:x.k,value:x.v}))}/></article></div>
    <div className="miah-insights"><span><b>{n(data.peakHour)}時台</b>に通知が最も集中</span><span><b>{data.weekName||"—"}曜日</b>が最多</span><span><b>{Number(data.topActorShare||0).toFixed(1)}%</b>最多反応者への集中率</span><span><b>{Number(data.coverage||0).toFixed(1)}%</b>保存件数に対する分析取得率</span></div><p>本人通知では<strong>「誰が・何に・いつ反応したか」</strong>を分析します。相対日時は概算、日時未取得分は保存日時で集計します。直近7日の比較は対象期間にかかわらず前7日と比較します。分類済み率は分類の正答率ではありません。Dashboard同期が無くても利用できます。</p></section>;
}

function UnifiedNotificationDetails({data,loading,error,onRefresh,setupHref}:{data:any;loading:boolean;error:string;onRefresh:()=>void;setupHref:string}){
 const types=Array.isArray(data?.topTypes)?data.topTypes:[],actors=Array.isArray(data?.topActors)?data.topActors:[];
 const count=(key:string)=>data?.[key]==null?"未取得":n(data[key]);
 const kind=(key:string)=>{const row=types.find((x:any)=>x[0]===key);return data?.kindCounts?n(data.kindCounts[key]||0):row?n(row[1]):"未確認"};
 return <section className="miah-notification" aria-label="本人通知・反応の詳細"><header><div><h3>本人通知・反応の詳細</h3><small>{data?("直近"+(data.period??"未確認")+"日・保存通知 "+count("sample")+"件 ／ 集計 "+(data.computedAt?new Date(data.computedAt).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo"}):"日時未取得")):"保存通知の集計は未取得"}</small></div><a href={setupHref}>⚙ 通知設定</a><button disabled={loading} onClick={onRefresh}>再集計</button></header>
 {data?.__savedAt&&<small>前回の保存済み分析：{new Intl.DateTimeFormat("ja-JP",{timeZone:"Asia/Tokyo",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"}).format(new Date(data.__savedAt))} 時点</small>}{loading&&<p role="status">最新の通知を確認中…</p>}{error&&<p role="alert">{error}</p>}
 {!data?<p>ダッシュボード未連携でも、本人通知の保存分があれば集計できます。</p>:<>
 {Number(data.sample)===0&&<p>選択期間の本人通知はありません（保存記録上）。</p>}<div className="miah-kpis">{[["反応者",count("people")],["複数回反応",count("repeatPeople")],["スキ通知",kind("like")],["コメント・返信",count("comments")],["フォロー通知",kind("follow")],["自記事マガジン追加",count("ownArticleAdds")],["購入通知",kind("purchase")],["高評価通知",kind("rating")],["チップ通知",kind("tip")],["メンバー参加通知",count("membershipJoins")]].map(([label,value])=><article key={label}><small>{label}</small><b>{value}</b></article>)}</div>
 <details open><summary>通知の分類と反応者</summary><InsightDonut label="保存通知の分類" items={[...types.map(([k,v]:[string,number])=>({label:TYPE_LABEL[k]||k,value:Number(v)})),...(Number(data.sample)>types.reduce((n:number,x:any)=>n+Number(x[1]),0)?[{label:"その他の内訳",value:Number(data.sample)-types.reduce((n:number,x:any)=>n+Number(x[1]),0)}]:[])]}/>
 <div className="miah-grid"><article><h4>通知種別</h4><Bars items={types.map(([k,v]:[string,number])=>({k:TYPE_LABEL[k]||k,v}))}/></article><article><h4>反応の多い人</h4>{actors.slice(0,10).map((a:any,i:number)=><div className="miah-actor-row" key={(a.url||a.name)+i}><OwnerNoteActions creator={[a.url,a.noteId]} creatorName={a.name} className="miah-actor-trigger"><CreatorAvatar person={a} name={a.name} className="miah-actor-avatar"/></OwnerNoteActions><a href={a.url||undefined} target="_blank" rel="noreferrer"><span>{a.name}</span><em>{n(a.count)}件</em></a></div>)}</article><article><h4>直近14日の通知</h4><InsightColumns label="通知推移" items={(data.last14||[]).map((x:any)=>({label:x.label,value:x.v}))}/></article><article><h4>時間帯別（JST）</h4><Bars items={data.timeBands||[]}/></article><article><h4>曜日別（JST）</h4><InsightColumns label="曜日別の通知" items={(data.week||[]).map((x:any)=>({label:x.k,value:x.v}))}/></article></div></details>
 <p>本人通知の保存記録だけを集計。購入通知・高評価通知は公式購入数や高評価数ではありません。本人通知は直近7日または28日（日本時間の日付単位）。365日・全期間のダッシュボードとは範囲が異なります。集計は保存期間ごとの重複除外で、異なる保存期間の重複が残る可能性があります。</p></>}
 </section>;
}
type AnalysisPanel = "menu" | "dashboard" | "notifications" | "verdict" | "algorithm" | "studio";
function requestedPanel(): AnalysisPanel {
  const value = new URL(window.location.href).searchParams.get("analysisPanel");
  return value === "dashboard" || value === "notifications" || value === "verdict" || value === "algorithm" || value === "studio" ? value : "menu";
}
export function MemberInsightAnalysisHub({revision=0,noteId="",algorithmToken="",ownerToolsEnabled=false}:{revision?:number;algorithmToken?:string;ownerToolsEnabled?:boolean;onBack?:()=>void;noteId?:string;dashboardInstalled?:string;notificationInstalled?:string;dashboardLatest?:string;notificationLatest?:string}){
  const scene = useVisibleMotion<HTMLElement>(), [panel, setPanel] = useState<AnalysisPanel>(requestedPanel);
  const cleanNoteId=String(noteId||"").match(/[A-Za-z0-9_-]+/)?.[0]?.toLowerCase()||"",role=cleanNoteId==="ss_yr"?"owner":"member";
  // The common/legacy analysis menu is never an entrance to owner research. Only the verified new owner workspace can enable the panels.
  const [,recheckSession]=useState(0);
  useEffect(()=>{const check=()=>recheckSession(n=>n+1);const events=["storage","focus","pageshow","mumei-insight-accounts"];for(const event of events)window.addEventListener(event,check);return()=>{for(const event of events)window.removeEventListener(event,check)}},[]);
  const canLab = ownerToolsEnabled && cleanNoteId==="ss_yr" && currentStoredInsightAccount()?.noteId?.toLowerCase()==="ss_yr" && !!algorithmToken && algorithmToken===localStorage.getItem(INSIGHT_TOKEN_KEY) && localStorage.getItem(EXPLICIT_LOGOUT_KEY_PREFIX+"ss_yr")!=="1";
  const canStudio=canLab;
  const selectedPanel = (panel==="algorithm"&&!canLab||panel==="studio"&&!canStudio) ? "menu" : panel==="notifications"||panel==="verdict"?"dashboard":panel;
  const returnUrl = new URL(window.location.href); returnUrl.searchParams.set("insightMode", "analysis"); returnUrl.searchParams.delete("analysisPanel"); returnUrl.searchParams.delete("studioArticle"); returnUrl.hash = "dashboard";
  const setupHref=`./dashboard-setup.html?from=analysis&role=${role}&account=${encodeURIComponent(cleanNoteId)}&return=${encodeURIComponent(returnUrl.href)}&auto=0`;
  const normalHref=`./install-free-analysis-v3.html?account=${encodeURIComponent(cleanNoteId)}&return=${encodeURIComponent(returnUrl.href)}`;
  useEffect(() => { const restore = () => setPanel(requestedPanel()); const events=["popstate","mumei-insight-navigation"]; for(const event of events)window.addEventListener(event,restore); return () => {for(const event of events)window.removeEventListener(event,restore);}; }, []);
  function openPanel(next: AnalysisPanel, article="") {
    if (next==="algorithm"&&!canLab||next==="studio"&&!canStudio) return;
    if (next === panel) return;
    const url = new URL(window.location.href); url.searchParams.set("insightMode", "analysis");
    url.searchParams.delete("studioTask");
    if(next==="studio" && /^n[0-9a-f]{12}$/.test(article))url.searchParams.set("studioArticle",article);else url.searchParams.delete("studioArticle");
    if (next === "menu") url.searchParams.delete("analysisPanel"); else url.searchParams.set("analysisPanel", next);
    window.history.pushState({...window.history.state,route:"dashboard",insightMode:"analysis",analysisPanel:next,insightScrollY:window.scrollY}, "", url.href);
    setPanel(next);
  }
  useEffect(() => { const menu = () => openPanel("menu"); window.addEventListener("mumei-insight-analysis-menu", menu); return () => window.removeEventListener("mumei-insight-analysis-menu", menu); }, [panel]);
  useEffect(()=>{
    if((selectedPanel!=="algorithm"&&selectedPanel!=="studio"))return;
    const id=requestAnimationFrame(()=>document.querySelector(".miah-selected")?.scrollIntoView?.({block:"start",behavior:"instant"}));
    return ()=>cancelAnimationFrame(id);
  },[selectedPanel,canLab]);
  const choices = [
    { id: "normal", title: "通常分析", icon: "◈", copy: "公開記事・スキ・コメント", hint: "本人通知なしで利用", settings: "" },
    { id: "dashboard", title: "INSIGHT 分析", icon: "▥", copy: "公式ダッシュボード・本人通知・総合判定", hint: "保存データをまとめて確認", settings: "#dashboardTitle" },
  ];
  return <section ref={scene.ref} className="miah" data-panel={selectedPanel} data-motion={scene.motion ? "on" : "off"} aria-label="分析メニュー">
    <header className="miah-menu-heading"><span>分析を選ぶ</span></header>
    <nav className="miah-menu" aria-label="分析一覧">{choices.map((choice, order) => <article key={choice.id} className={`miah-menu-card miah-kind-${choice.id}`} data-choice={choice.id} data-selected={selectedPanel===choice.id} style={{ "--card-order": order } as React.CSSProperties}>
      {choice.id === "normal" ? <a className="miah-menu-main" href={normalHref}><i aria-hidden="true">{choice.icon}</i><strong>{choice.title}</strong><span>{choice.copy}</span><small>{choice.hint}</small></a> : <button className="miah-menu-main" onClick={() => openPanel(choice.id as AnalysisPanel)} aria-pressed={selectedPanel===choice.id}><i aria-hidden="true">{choice.icon}</i><strong>{choice.title}</strong><span>{choice.copy}</span><small>{choice.hint}</small></button>}
      {choice.id === "dashboard" && <a className="miah-menu-settings" href={setupHref+choice.settings} aria-label={`${choice.title}の設定`}>⚙</a>}
    </article>)}</nav>
    {selectedPanel==="menu"&&<TrafficDetails/>}
    {selectedPanel !== "menu" && <section key={`${cleanNoteId}:${selectedPanel}`} className={`miah-selected miah-kind-${selectedPanel}`} aria-label={selectedPanel==="studio"?"記事メーカー":selectedPanel==="algorithm"?"アルゴリズム研究":choices.find(choice=>choice.id===selectedPanel)?.title}>
      <button className="miah-menu-back" onClick={() => openPanel("menu")}>← 分析一覧</button>
      {(selectedPanel === "algorithm" || selectedPanel === "studio") ? <Suspense fallback={<p>研究室を読み込んでいます…</p>}>{selectedPanel==="studio"?<SavedArticleStudio key={cleanNoteId+algorithmToken} account={cleanNoteId} token={algorithmToken} initialArticle={new URL(window.location.href).searchParams.get("studioArticle")||""}/>:<AlgorithmLab key={algorithmToken} token={algorithmToken} openStudio={id=>openPanel("studio",id)}/>}</Suspense> : <MemberInsightAnalyticsProV3 revision={revision} view="unified" renderNotification={(data,loading,error,onRefresh)=><UnifiedNotificationDetails data={data} loading={loading} error={error} onRefresh={onRefresh} setupHref={setupHref+"#noticeTitle"}/>}/>}
    </section>}
  </section>;
}
