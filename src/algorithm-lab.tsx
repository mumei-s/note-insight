import { useEffect, useMemo, useRef, useState } from "react";
import { INSIGHT_TOKEN_KEY, currentStoredInsightAccount, EXPLICIT_LOGOUT_KEY_PREFIX } from "./insight-account-store";
import { readInsightSession, verifiedInsightSessionIdentity } from "./insight-session-request";
import { fetchInsightResource } from "./insight-view-lifecycle";
import { diagnose, publicReport, type Snapshot } from "./algorithm-lab-diagnosis";
import { AlgorithmKnowledge } from "./algorithm-lab-knowledge";
import { campaignWritingContext } from "./algorithm-lab-campaign";
import { AlgorithmLabChart } from "./algorithm-lab-chart";
import { GENRES, type StudioMode, type evidenceSummary } from "./algorithm-lab-studio";
import { LAB_STORAGE } from "./algorithm-lab-model";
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
function cachedRuns():Run[]{try{const v=JSON.parse(localStorage.getItem(CACHE)||"[]");return Array.isArray(v)?v.slice(0,8):[]}catch{return []}}
function mergeRuns(a:Run[],b:Run[]){return [...new Map([...a,...b].map(r=>[r.at,r])).values()].sort((x,y)=>Date.parse(y.at)-Date.parse(x.at)).slice(0,10);}
function cacheRuns(v:Run[]){try{const s=JSON.stringify(v.slice(0,8));if(s.length<700000)localStorage.setItem(CACHE,s)}catch{}}
const STATUS:Record<string,string>={"read-only":"最新の観測を取得しました（サーバーへの追加保存なし）",collected:"最新の研究データを保存しました",cached:"同じ6時間枠の保存済み研究を表示",failed:"公開ページを取得できませんでした。前回データを維持しています", "retry-later":"観測間隔制限中。保存済みデータを表示",history:"保存済み研究データ"};
export function AlgorithmLab({token}:{token:string}){
 const [authorized,setAuthorized]=useState(false),[runs,setRuns]=useState<Run[]>([]),[selected,setSelected]=useState(""),[busy,setBusy]=useState(false),[message,setMessage]=useState("本人認証確認中"),[seed,setSeed]=useState<unknown[]>([]),[tab,setTab]=useState<"diagnosis"|"write"|"research"|"knowledge">("research");
 const [mode,setMode]=useState<StudioMode>("new"),[genre,setGenre]=useState("note運用"),[sub,setSub]=useState("アルゴリズム"),[draft,setDraft]=useState(""),[copyStatus,setCopyStatus]=useState(""),[prompt,setPrompt]=useState(""),[articleId,setArticleId]=useState(""),[catalog,setCatalog]=useState<{id:string;title:string;at:string|null}[]>([]),[search,setSearch]=useState(""),[studioEvidence,setStudioEvidence]=useState<ReturnType<typeof evidenceSummary>>(null),[sourceScope,setSourceScope]=useState("");
 const resetOutput=()=>{setPrompt("");setStudioEvidence(null);setCopyStatus("");setSourceScope("");};
 const active=useRef(false),generation=useRef(0),flight=useRef(false),controller=useRef<AbortController|null>(null);
 const snap=runs[0]?.snapshot;
 const ownId=selected&&snap?.own.some(x=>x.id===selected)?selected:snap?.own[0]?.id||"";
 const result=useMemo(()=>snap?diagnose(snap,ownId):null,[snap,ownId]);
 const report=useMemo(()=>snap?publicReport(snap,ownId):null,[snap,ownId]);
 const reference=snap?.benchmark.find(x=>x.group==="reference");
 const refFound=reference?snap!.surfaces.filter(x=>x.ok&&typeof reference.positions[x.keyword]==="number").length:null;
 const refHistory=runs.map(r=>{const ref=r.snapshot.benchmark.find(x=>x.group==="reference");return {at:r.at,found:ref?r.snapshot.surfaces.filter(x=>x.ok&&typeof ref.positions[x.keyword]==="number").length:null,covered:r.snapshot.surfaces.filter(x=>x.ok).length};});

 async function check(){
  if(!current(token))throw Error("ss_yrでログインしてください");
  const identity=verifiedInsightSessionIdentity(await readInsightSession(token));
  if(!current(token)||identity?.member.noteId!=="ss_yr"||identity.token!==token)throw Error("ss_yr本人の認証を確認できません");
 }
 async function api(body:Record<string,unknown>,signal:AbortSignal,timeout=85000){
  const response=await fetchInsightResource(ENDPOINT,{method:"POST",headers:{"Content-Type":"application/json","X-Insight-Token":token},body:JSON.stringify(body),cache:"no-store",signal},timeout);
  const p=await response.json().catch(()=>null);
  if(!response.ok||p?.ok!==true)throw Error(p?.error==="AI_NOT_CONFIGURED"?"AI連携用のAPIキーが未設定です":p?.error==="AI_OUTPUT_INCOMPLETE"?"AIの回答が完了しませんでした。入力を短くして再試行してください":"取得または生成に失敗しました。既存の原稿・データは維持しています");
  return p;
 }
 async function run(action:"research"|"studio"){
  if(!authorized||flight.current||!current(token))return;
  flight.current=true;setBusy(true);setMessage(action==="research"?"記事を分析・比較しています…":"比較データから執筆指示を作成しています…");
  const seq=generation.current,c=new AbortController();controller.current=c;
  const valid=()=>active.current&&seq===generation.current&&current(token)&&!c.signal.aborted;
  try{
   await check();if(!valid())return;
   const body=action==="research"?{action}:{action,mode,genre,sub,articleId,draft};
   const p=await api(body,c.signal,action==="studio"?145000:85000);
   await check();if(!valid())return;
   if(action==="studio"){setStudioEvidence(p.report||null);setSourceScope(p.sourceScope||"");if(typeof p.prompt!=="string"||!p.prompt)throw Error("プロンプト未取得");const ctx=snap?campaignWritingContext(snap.own,snap.benchmark,snap.surfaces,snap.campaign):null;const graph=report?{observedAt:report.observedAt,scope:report.scope,metrics:report.metrics,sample:report.sample,own:report.own}:null;setPrompt(p.prompt+"\n\n【INSIGHTで現在表示中の比較データ】\n"+JSON.stringify({comparison:mode==="published"&&ownId===articleId?graph:null,campaign:ctx})+"\n異なるテーマ・記事の比較数値は参考扱いにし、選択記事の実測値と混同しない。");setMessage("比較プロンプトを研究メーカーへ引き継ぎました。");setTab("knowledge");}
   else {if(!Array.isArray(p.runs))throw Error("研究データが不正です");const next=mergeRuns(p.runs,cachedRuns());setRuns(next);cacheRuns(next);setMessage(STATUS[p.status]||"研究データを更新しました");}
  }catch(e){if(valid())setMessage(String((e as Error).message||e));}
  finally{if(controller.current===c){controller.current=null;flight.current=false;if(active.current)setBusy(false);}}
 }
 useEffect(()=>{
  active.current=true;const seq=++generation.current,c=new AbortController();controller.current=c;
  const invalidate=()=>{if(!current(token)){generation.current++;controller.current?.abort();setAuthorized(false);setRuns([]);setDraft("");setPrompt("");setCatalog([]);setSeed([]);setStudioEvidence(null);setMessage("アカウントが変更されました");}};
  const valid=()=>active.current&&seq===generation.current&&current(token)&&!c.signal.aborted;
  const begin=async()=>{
   setBusy(true);flight.current=true;
   try{
    await check();if(!valid())return;
    const old=await api({action:"history"},c.signal);
    if(!valid())return;
    if(!Array.isArray(old.runs))throw Error("研究データが不正です");
    const prior=mergeRuns(old.runs,cachedRuns());setRuns(prior);setSeed(Array.isArray(old.knowledge)?old.knowledge:[]);setAuthorized(true);
    const list=await api({action:"catalog"},c.signal);if(!valid())return;if(Array.isArray(list.articles))setCatalog(list.articles);
    if(cachedRuns()[0]&&Date.now()-Date.parse(cachedRuns()[0].at)<6*3600000){setMessage("保存済みの比較データを表示しています");return;}
    const p=await api({action:"research"},c.signal);
    await check();if(!valid())return;
    if(!Array.isArray(p.runs))throw Error("研究データが不正です");const next=mergeRuns(p.runs,cachedRuns());setRuns(next);cacheRuns(next);setMessage(STATUS[p.status]||"研究データを更新しました");
   }catch(e){if(valid())setMessage(String((e as Error).message||e));}
   finally{if(controller.current===c){controller.current=null;flight.current=false;if(active.current)setBusy(false);}}
  };
  window.addEventListener("storage",invalidate);window.addEventListener("mumei-insight-accounts",invalidate);window.addEventListener("focus",invalidate);
  void begin();
  return()=>{active.current=false;generation.current++;c.abort();controller.current?.abort();window.removeEventListener("storage",invalidate);window.removeEventListener("mumei-insight-accounts",invalidate);window.removeEventListener("focus",invalidate);};
 },[token]);
 async function copy(value:string){try{await navigator.clipboard.writeText(value);setCopyStatus("コピーしました")}catch{setCopyStatus("コピーできませんでした。テキスト欄から選択してください")}}
 const validInput=mode==="new"?!!sub:mode==="published"?!!articleId:!!draft.trim();
 if(!authorized||!current(token))return <section className="alab"><h3>ALGORITHM LAB</h3><p role="status">{message}</p><button onClick={()=>location.reload()}>再確認</button></section>;
 return <section className="alab" aria-label="ss_yr専用アルゴリズム研究室">
  <header><small>SS_YR / PRIVATE RESEARCH</small><h3>ALGORITHM LAB</h3><p>他記事との比較から記事制作まで</p></header>
  <div className="alab-tabs">{([["research","比較グラフ"],["write","記事を作る・直す"],["knowledge","研究メーカー"],["diagnosis","自記事の診断"]] as const).map(([id,label])=><button key={id} aria-pressed={tab===id} onClick={()=>setTab(id)}>{label}</button>)}</div>
  <button disabled={busy} onClick={()=>void run("research")}>{busy?"処理中…":"研究データを自動取得"}</button>
  <p role="status" aria-live="polite">{message}</p>
  {snap?<div className="alab-kpis"><b>自記事 {snap.own.length}件</b><b>比較 {snap.benchmark.length}件</b><b>掲載面 {snap.surfaces.filter(x=>x.ok).length}/{snap.surfaces.length}</b></div>:<p>初回取得前です。研究結果がない状態で順位や効果は推定しません。</p>}
  {snap&&tab==="diagnosis"&&<><small>研究日時 {date(snap.at)} JST</small><label>分析する自分の記事<select value={ownId} onChange={e=>{setSelected(e.target.value);resetOutput();}}>{snap.own.map(a=><option key={a.id} value={a.id}>{a.title||a.id}</option>)}</select></label></>}
  {tab==="diagnosis"&&result&&<div className="alab-section">
   <h4>今回、何をどう改善するか</h4>
   <div className="alab-highlight"><b>確認できた掲載範囲 {result.found}/{result.covered}</b><p>{result.ageMatched?"テーマ・公開後日数が近い比較群":"同テーマ比較（公開後日数の一致不足）"}　{result.topCount}件</p><small>抽出結果はnote公式ランキング全体を示さず、因果関係も証明しません。</small></div>
   {result.actions.map((a,i)=><article key={i} className="alab-record"><b>{i+1}. {a.title}</b><p><strong>根拠：</strong>{a.evidence}</p><p><strong>実施：</strong>{a.do}</p><p><strong>検証：</strong>{a.verify}</p></article>)}
   <button onClick={()=>{setMode("published");setArticleId(ownId);resetOutput();setTab("write");}}>この記事を改稿する</button>
   <h4>比較データ（中央値）</h4><div className="alab-table-scroll"><table><thead><tr><th>指標</th><th>自記事</th><th>上位抽出群</th><th>下位抽出群</th></tr></thead><tbody>{result.metrics.map(m=><tr key={m.key}><th>{m.label}</th><td>{fmt(m.own)}</td><td>{m.n>=3?fmt(m.top):"不足"} ({m.n})</td><td>{m.controlN>=3?fmt(m.control):"不足"} ({m.controlN})</td></tr>)}</tbody></table></div>
   <h4>自記事の改善前後（同じ観測面だけを比較）</h4>{runs.slice(1,6).map(old=>{const past=old.snapshot.own.find(a=>a.id===ownId);if(!past||!snap)return null;const keys=snap.surfaces.filter(x=>x.ok&&old.snapshot.surfaces.some(y=>y.ok&&y.keyword===x.keyword)&&Object.prototype.hasOwnProperty.call(past.positions,x.keyword)&&Object.prototype.hasOwnProperty.call(result.own.positions,x.keyword)).map(x=>x.keyword);if(!keys.length)return null;const before=keys.filter(k=>typeof past.positions[k]==="number").length,after=keys.filter(k=>typeof result.own.positions[k]==="number").length;return <p key={old.slot}>{date(old.at)} → 最新：掲載 {before} → {after} / 共通{keys.length}面{past.likes!==null&&result.own.likes!==null?" ／ スキ "+(result.own.likes-past.likes>=0?"+":"")+(result.own.likes-past.likes):""}（変化の原因は未確定）</p>})}
   <p>自記事の公式表示数：{fmt(result.official?.impressions)} ／ PV：{fmt(result.official?.views)}{result.officialPeriod?.at?"（保存 "+date(result.officialPeriod.at)+"）":""}</p>
   <button disabled={!report} onClick={()=>download("algorithm-research-anonymous.json",JSON.stringify(report,null,2),"application/json")}>匿名化した研究・改善データを出力</button>
  </div>}
  {tab==="write"&&<div className="alab-section">
   <h4>何をしますか？</h4>
   <div className="alab-studio-actions">{([["new","新規記事を作成","ジャンル・副ジャンルを選ぶ"],["published","公開済み記事を改善","自分の記事を選ぶ"],["draft","投稿前の下書きを改善","下書きを貼り付ける"]] as const).map(([id,label,desc])=><button key={id} disabled={busy} aria-pressed={mode===id} onClick={()=>{setMode(id);resetOutput();}}><b>{label}</b><small>{desc}</small></button>)}</div>
   {mode==="new"&&<div className="alab-form"><label>ジャンル<select disabled={busy} value={genre} onChange={e=>{setGenre(e.target.value);setSub(GENRES[e.target.value][0]);resetOutput()}}>{Object.keys(GENRES).map(x=><option key={x}>{x}</option>)}</select></label><label>副ジャンル<select disabled={busy} value={sub} onChange={e=>{setSub(e.target.value);resetOutput()}}>{GENRES[genre].map(x=><option key={x}>{x}</option>)}</select></label></div>}
   {mode==="published"&&<><label>自分の記事を検索<input disabled={busy} value={search} onChange={e=>setSearch(e.target.value)} placeholder="タイトルで検索"/></label><label>公開済み記事（{catalog.length}件）<select disabled={busy} value={articleId} onChange={e=>{setArticleId(e.target.value);resetOutput()}}><option value="">記事を選ぶ</option>{catalog.filter(a=>a.title.includes(search)||a.id===articleId).map(a=><option key={a.id} value={a.id}>{a.title}</option>)}</select></label><small>無料記事・有料記事の公開部分を読み込みます。有料部分の無断取得・変更は行いません。</small></>}
   {mode==="draft"&&<label>下書き<textarea disabled={busy} rows={10} value={draft} maxLength={30000} onChange={e=>{setDraft(e.target.value);resetOutput()}} placeholder="ここに原稿を貼るだけ"/></label>}
   <p>選択した内容に合わせ、他のクリエイターの上位抽出記事・比較記事を新たに調査します。自記事の実績だけでは判定しません。</p>
   <p>AI APIは使用しません。比較データからプロンプトを作成し、研究メーカーへ自動で引き継ぎます。</p>
   <button className="alab-primary" disabled={busy||!validInput} onClick={()=>void run("studio")}>{busy?"比較分析中…":"比較プロンプトを作成して研究メーカーへ"}</button>
   {studioEvidence&&<div className="alab-highlight"><b>今回使用した他記事の実測データ</b><p>{studioEvidence.keyword} / 上位 {studioEvidence.top.n}件・比較 {studioEvidence.control.n}件</p><p>公開本文文字数（中央値）：上位 {fmt(studioEvidence.top.metrics.bodyChars?.median)} ／ 比較 {fmt(studioEvidence.control.metrics.bodyChars?.median)}</p><p>タグ数（中央値）：上位 {fmt(studioEvidence.top.tagCount.median)} ／ 比較 {fmt(studioEvidence.control.tagCount.median)}</p><p>頻出タグ：{studioEvidence.commonTags.map(x=>"#"+x.tag+"（"+x.n+"件）").join("、")||"未取得・標本不足"}</p><small>{studioEvidence.limits} / {sourceScope}</small></div>}
   {prompt&&<div className="alab-section"><button onClick={()=>setTab("knowledge")}>研究メーカーへ</button><button onClick={()=>void copy(prompt)}>比較プロンプトのみコピー</button><details><summary>指示内容を確認</summary><textarea rows={8} readOnly value={prompt}/></details></div>}
   <p role="status">{copyStatus}</p>
  </div>}
  {tab==="knowledge"&&<AlgorithmKnowledge incoming={prompt} seed={seed}/>}
  {tab==="research"&&<div className="alab-section">
   <AlgorithmLabChart runs={runs}/><h4>匿名比較・継続観測</h4><p>研究対象Aの掲載範囲：{fmt(refFound)} / {snap?.surfaces.filter(x=>x.ok).length||0}取得面</p>
   <p>上位抽出群 {snap?.benchmark.filter(x=>x.group==="top").length||0}件 ／ 下位抽出群 {snap?.benchmark.filter(x=>x.group==="control").length||0}件</p>
   <p>比較対象の個人名・記事URL・タイトルは表示・出力しません。</p>
   {snap?.surfaces.map(x=><div key={x.keyword} className="alab-record"><b>{x.keyword}</b><span>{x.ok?x.depth+"件抽出":"取得失敗（未掲載とは区別）"}</span></div>)}
   <h4>研究対象Aの特徴（非公開の研究画面のみ）</h4>{result?.referenceMetrics.length?<div className="alab-table-scroll"><table><thead><tr><th>指標</th><th>研究対象A</th><th>選択した自記事</th></tr></thead><tbody>{result.referenceMetrics.map(m=><tr key={m.key}><th>{m.label}</th><td>{fmt(m.value)}</td><td>{fmt(result.metrics.find(x=>x.key===m.key)?.own)}</td></tr>)}</tbody></table></div>:<p>比較対象の特徴は未取得です。</p>}
   <h4>研究対象Aの履歴（取得面が異なる場合は単純比較しない）</h4>{refHistory.map(x=><p key={x.at}>{date(x.at)}　{fmt(x.found)} / {x.covered}</p>)}
   <small>既存のサーバー履歴と端末内の直近観測を表示。容量対策のため新しい観測は端末へ最大8回保存し、大量定期収集は停止しています。</small>
   {legacyCount()>0&&<small>旧版の端末内観測 {legacyCount()}件は削除せず保管しています。新しい診断とは集計条件が異なるため混ぜません。</small>}
  </div>}
  <p className="alab-notice">自記事の公開反応・公開範囲の構造を比較します。非公開の購入・PV・高評価等は取得できた場合のみ表示。noteへの投稿やタグ変更は行いません。</p>
 </section>;
}
