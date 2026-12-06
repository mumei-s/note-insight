import { useEffect, useMemo, useRef, useState } from "react";
import { INSIGHT_TOKEN_KEY, currentStoredInsightAccount, EXPLICIT_LOGOUT_KEY_PREFIX } from "./insight-account-store";
import { readInsightSession, verifiedInsightSessionIdentity } from "./insight-session-request";
import { fetchInsightResource } from "./insight-view-lifecycle";
import { diagnose, publicReport, writingPrompt, type Snapshot } from "./algorithm-lab-diagnosis";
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
const STATUS:Record<string,string>={collected:"最新の研究データを保存しました",cached:"同じ6時間枠の保存済み研究を表示",failed:"公開ページを取得できませんでした。前回データを維持しています", "retry-later":"観測間隔制限中。保存済みデータを表示",history:"保存済み研究データ"};
export function AlgorithmLab({token}:{token:string}){
 const [authorized,setAuthorized]=useState(false),[runs,setRuns]=useState<Run[]>([]),[selected,setSelected]=useState(""),[busy,setBusy]=useState(false),[message,setMessage]=useState("本人認証確認中"),[aiAvailable,setAiAvailable]=useState(false),[tab,setTab]=useState<"diagnosis"|"write"|"research">("diagnosis");
 const [mode,setMode]=useState<"new"|"rewrite">("new"),[topic,setTopic]=useState(""),[draft,setDraft]=useState(""),[generated,setGenerated]=useState(""),[consent,setConsent]=useState(false),[copyStatus,setCopyStatus]=useState("");
 const active=useRef(false),generation=useRef(0),flight=useRef(false),controller=useRef<AbortController|null>(null);
 const snap=runs[0]?.snapshot;
 const ownId=selected&&snap?.own.some(x=>x.id===selected)?selected:snap?.own[0]?.id||"";
 const result=useMemo(()=>snap?diagnose(snap,ownId):null,[snap,ownId]);
 const report=useMemo(()=>snap?publicReport(snap,ownId):null,[snap,ownId]);
 const reference=snap?.benchmark.find(x=>x.group==="reference");
 const refFound=reference?snap!.surfaces.filter(x=>x.ok&&typeof reference.positions[x.keyword]==="number").length:null;
 const refHistory=runs.map(r=>{const ref=r.snapshot.benchmark.find(x=>x.group==="reference");return {at:r.at,found:ref?r.snapshot.surfaces.filter(x=>x.ok&&typeof ref.positions[x.keyword]==="number").length:null,covered:r.snapshot.surfaces.filter(x=>x.ok).length};});
 const prompt=report?writingPrompt(report,mode,topic,draft):"";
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
 async function run(action:"research"|"generate"){
  if(!authorized||flight.current||!current(token))return;
  flight.current=true;setBusy(true);setMessage(action==="research"?"記事を分析・比較しています…":"診断結果を使って原稿を作成しています…");
  const seq=generation.current,c=new AbortController();controller.current=c;
  const valid=()=>active.current&&seq===generation.current&&current(token)&&!c.signal.aborted;
  try{
   await check();if(!valid())return;
   const body=action==="research"?{action}:{action,mode,topic,draft,ownId,consent};
   const p=await api(body,c.signal);
   await check();if(!valid())return;
   if(action==="generate"){if(typeof p.draft!=="string"||!p.draft.trim())throw Error("完成稿を取得できませんでした");setGenerated(p.draft);setMessage("完成下書きができました。原稿は上書きしていません。");}
   else {if(!Array.isArray(p.runs))throw Error("研究データが不正です");setRuns(p.runs);setAiAvailable(p.aiAvailable===true);setMessage(STATUS[p.status]||"研究データを更新しました");}
  }catch(e){if(valid())setMessage(String((e as Error).message||e));}
  finally{if(controller.current===c){controller.current=null;flight.current=false;if(active.current)setBusy(false);}}
 }
 useEffect(()=>{
  active.current=true;const seq=++generation.current,c=new AbortController();controller.current=c;
  const invalidate=()=>{if(!current(token)){generation.current++;controller.current?.abort();setAuthorized(false);setRuns([]);setGenerated("");setDraft("");setTopic("");setMessage("アカウントが変更されました");}};
  const valid=()=>active.current&&seq===generation.current&&current(token)&&!c.signal.aborted;
  const begin=async()=>{
   setBusy(true);flight.current=true;
   try{
    await check();if(!valid())return;
    const old=await api({action:"history"},c.signal);
    if(!valid())return;
    if(!Array.isArray(old.runs))throw Error("研究データが不正です");
    setRuns(old.runs);setAiAvailable(old.aiAvailable===true);setAuthorized(true);
    // Server owns the six-hour lock; no repeated browser-based writes.
    const p=await api({action:"research"},c.signal);
    await check();if(!valid())return;
    if(!Array.isArray(p.runs))throw Error("研究データが不正です");setRuns(p.runs);setAiAvailable(p.aiAvailable===true);setMessage(STATUS[p.status]||"研究データを更新しました");
   }catch(e){if(valid())setMessage(String((e as Error).message||e));}
   finally{if(controller.current===c){controller.current=null;flight.current=false;if(active.current)setBusy(false);}}
  };
  window.addEventListener("storage",invalidate);window.addEventListener("mumei-insight-accounts",invalidate);window.addEventListener("focus",invalidate);
  void begin();
  return()=>{active.current=false;generation.current++;c.abort();controller.current?.abort();window.removeEventListener("storage",invalidate);window.removeEventListener("mumei-insight-accounts",invalidate);window.removeEventListener("focus",invalidate);};
 },[token]);
 async function copy(value:string){try{await navigator.clipboard.writeText(value);setCopyStatus("コピーしました")}catch{setCopyStatus("コピーできませんでした。テキスト欄から選択してください")}}
 const validInput=mode==="rewrite"?!!draft.trim():!!(topic.trim()||draft.trim());
 if(!authorized||!current(token))return <section className="alab"><h3>ALGORITHM LAB</h3><p role="status">{message}</p><button onClick={()=>location.reload()}>再確認</button></section>;
 return <section className="alab" aria-label="ss_yr専用アルゴリズム研究室">
  <header><small>SS_YR / PRIVATE RESEARCH</small><h3>ALGORITHM LAB</h3><p>研究・自己診断・記事制作</p></header>
  <div className="alab-tabs">{([["diagnosis","改善診断"],["write","記事制作・改稿"],["research","研究データ"]] as const).map(([id,label])=><button key={id} aria-pressed={tab===id} onClick={()=>setTab(id)}>{label}</button>)}</div>
  <button disabled={busy} onClick={()=>void run("research")}>{busy?"処理中…":"研究データを自動取得"}</button>
  <p role="status" aria-live="polite">{message}</p>
  {snap?<div className="alab-kpis"><b>自記事 {snap.own.length}件</b><b>比較 {snap.benchmark.length}件</b><b>掲載面 {snap.surfaces.filter(x=>x.ok).length}/{snap.surfaces.length}</b></div>:<p>初回取得前です。研究結果がない状態で順位や効果は推定しません。</p>}
  {snap&&<><small>研究日時 {date(snap.at)} JST</small><label>分析する自分の記事<select value={ownId} onChange={e=>{setSelected(e.target.value);setGenerated("");setCopyStatus("");}}>{snap.own.map(a=><option key={a.id} value={a.id}>{a.title||a.id}</option>)}</select></label></>}
  {tab==="diagnosis"&&result&&<div className="alab-section">
   <h4>今回、何をどう改善するか</h4>
   <div className="alab-highlight"><b>確認できた掲載範囲 {result.found}/{result.covered}</b><p>{result.ageMatched?"テーマ・公開後日数が近い比較群":"同テーマ比較（公開後日数の一致不足）"}　{result.topCount}件</p><small>抽出結果はnote公式ランキング全体を示さず、因果関係も証明しません。</small></div>
   {result.actions.map((a,i)=><article key={i} className="alab-record"><b>{i+1}. {a.title}</b><p><strong>根拠：</strong>{a.evidence}</p><p><strong>実施：</strong>{a.do}</p><p><strong>検証：</strong>{a.verify}</p></article>)}
   <button onClick={()=>setTab("write")}>この診断を使って記事を作る・改稿する</button>
   <h4>比較データ（中央値）</h4><div className="alab-table-scroll"><table><thead><tr><th>指標</th><th>自記事</th><th>上位抽出群</th><th>下位抽出群</th></tr></thead><tbody>{result.metrics.map(m=><tr key={m.key}><th>{m.label}</th><td>{fmt(m.own)}</td><td>{m.n>=3?fmt(m.top):"不足"} ({m.n})</td><td>{m.controlN>=3?fmt(m.control):"不足"} ({m.controlN})</td></tr>)}</tbody></table></div>
   <h4>自記事の改善前後（同じ観測面だけを比較）</h4>{runs.slice(1,6).map(old=>{const past=old.snapshot.own.find(a=>a.id===ownId);if(!past||!snap)return null;const keys=snap.surfaces.filter(x=>x.ok&&old.snapshot.surfaces.some(y=>y.ok&&y.keyword===x.keyword)&&Object.prototype.hasOwnProperty.call(past.positions,x.keyword)&&Object.prototype.hasOwnProperty.call(result.own.positions,x.keyword)).map(x=>x.keyword);if(!keys.length)return null;const before=keys.filter(k=>typeof past.positions[k]==="number").length,after=keys.filter(k=>typeof result.own.positions[k]==="number").length;return <p key={old.slot}>{date(old.at)} → 最新：掲載 {before} → {after} / 共通{keys.length}面{past.likes!==null&&result.own.likes!==null?" ／ スキ "+(result.own.likes-past.likes>=0?"+":"")+(result.own.likes-past.likes):""}（変化の原因は未確定）</p>})}
   <p>自記事の公式表示数：{fmt(result.official?.impressions)} ／ PV：{fmt(result.official?.views)}{result.officialPeriod?.at?"（保存 "+date(result.officialPeriod.at)+"）":""}</p>
   <button disabled={!report} onClick={()=>download("algorithm-research-anonymous.json",JSON.stringify(report,null,2),"application/json")}>匿名化した研究・改善データを出力</button>
  </div>}
  {tab==="write"&&<div className="alab-section">
   <h4>記事制作スタジオ</h4>
   <div className="alab-tabs"><button aria-pressed={mode==="new"} onClick={()=>{setMode("new");setGenerated("")}}>新規記事</button><button aria-pressed={mode==="rewrite"} onClick={()=>{setMode("rewrite");setGenerated("")}}>下書き改稿</button></div>
   <label>テーマ・目的（本人の言葉で）<textarea value={topic} maxLength={1500} onChange={e=>{setTopic(e.target.value);setGenerated("")}} placeholder="例：共同マガジンを研究した結果を記事にする"/></label>
   <label>{mode==="rewrite"?"元の下書き（必須）":"体験・事実・入れたい内容"}<textarea rows={9} value={draft} maxLength={20000} onChange={e=>{setDraft(e.target.value);setGenerated("")}} placeholder="原稿を貼り付ける。未確認の事実を自動で追加しません。"/></label>
   <p>選んだ自記事の診断を反映します。テーマが異なる場合、数値を別テーマへそのまま適用しないでください。</p>
   <label className="alab-consent"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>AIへ匿名集計と入力原稿を送ることに同意（API利用料が発生する場合があります）</label>
   <button disabled={busy||!report||!validInput||!aiAvailable||!consent} onClick={()=>void run("generate")}>{mode==="rewrite"?"診断に基づき改稿する":"診断に基づき完成下書きを作る"}</button>
   {!aiAvailable&&<p className="alab-notice">AI API連携が未設定です。直接生成は利用できません。以下の診断付きプロンプトをChatGPTへ貼り付ける方法は利用できます。</p>}
   {generated&&<><h4>完成稿（編集可能・未投稿）</h4><textarea rows={14} value={generated} onChange={e=>setGenerated(e.target.value)}/><button onClick={()=>void copy(generated)}>完成稿をコピー</button><button onClick={()=>download("note-draft.md",generated,"text/markdown;charset=utf-8")}>完成稿を保存</button></>}
   <details><summary>診断付きChatGPT執筆指示</summary><textarea readOnly rows={8} value={prompt}/><button disabled={!report||!validInput} onClick={()=>void copy(prompt)}>指示と診断をコピー</button><a href="https://chatgpt.com/" target="_blank" rel="noreferrer">ChatGPTを開く ↗</a></details>
   <p role="status">{copyStatus}</p>
  </div>}
  {tab==="research"&&<div className="alab-section">
   <h4>匿名比較・継続観測</h4><p>研究対象Aの掲載範囲：{fmt(refFound)} / {snap?.surfaces.filter(x=>x.ok).length||0}取得面</p>
   <p>上位抽出群 {snap?.benchmark.filter(x=>x.group==="top").length||0}件 ／ 下位抽出群 {snap?.benchmark.filter(x=>x.group==="control").length||0}件</p>
   <p>比較対象の個人名・記事URL・タイトルは表示・出力しません。</p>
   {snap?.surfaces.map(x=><div key={x.keyword} className="alab-record"><b>{x.keyword}</b><span>{x.ok?x.depth+"件抽出":"取得失敗（未掲載とは区別）"}</span></div>)}
   <h4>研究対象Aの特徴（非公開の研究画面のみ）</h4>{result?.referenceMetrics.length?<div className="alab-table-scroll"><table><thead><tr><th>指標</th><th>研究対象A</th><th>選択した自記事</th></tr></thead><tbody>{result.referenceMetrics.map(m=><tr key={m.key}><th>{m.label}</th><td>{fmt(m.value)}</td><td>{fmt(result.metrics.find(x=>x.key===m.key)?.own)}</td></tr>)}</tbody></table></div>:<p>比較対象の特徴は未取得です。</p>}
   <h4>研究対象Aの履歴（取得面が異なる場合は単純比較しない）</h4>{refHistory.map(x=><p key={x.at}>{date(x.at)}　{fmt(x.found)} / {x.covered}</p>)}
   <small>サーバーに研究履歴を保存します。研究室を開いた時の収集は6時間枠で重複防止。閉じている間の収集は未実装。最新20回を表示。</small>
   {legacyCount()>0&&<small>旧版の端末内観測 {legacyCount()}件は削除せず保管しています。新しい診断とは集計条件が異なるため混ぜません。</small>}
  </div>}
  <p className="alab-notice">自記事の公開反応・公開範囲の構造を比較します。非公開の購入・PV・高評価等は取得できた場合のみ表示。noteへの投稿やタグ変更は行いません。</p>
 </section>;
}
