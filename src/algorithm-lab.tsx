import { useEffect, useRef, useState, type FormEvent } from "react";
import { INSIGHT_TOKEN_KEY, currentStoredInsightAccount, EXPLICIT_LOGOUT_KEY_PREFIX } from "./insight-account-store";
import { readInsightSession, verifiedInsightSessionIdentity } from "./insight-session-request";
import { LAB_MODES, LAB_STORAGE, LAB_LIMIT, validateObservation, optionalCount, labCsv, previousObservation, delta, feedObservation, autoObservations, mergeAutoRows, AUTO_TARGET, AUTO_KEYWORDS, type LabObservation, type LabMode, type LabStatus } from "./algorithm-lab-model";
import { fetchInsightResource } from "./insight-view-lifecycle";
import "./algorithm-lab.css";

const AUTO_CHECK_KEY=LAB_STORAGE+":auto-last-success";
const AUTO_ATTEMPT_KEY=LAB_STORAGE+":auto-last-attempt";
const empty={article:"",keyword:"",mode:"keyword-popular" as LabMode,status:"unknown" as LabStatus,rank:"",depth:"",likes:"",ratings:"",comments:"",views:"",impressions:"",price:"",tags:"",event:"",source:""};
function current(token:string){return !!token&&localStorage.getItem(INSIGHT_TOKEN_KEY)===token&&currentStoredInsightAccount()?.noteId?.toLowerCase()==="ss_yr"&&localStorage.getItem(EXPLICIT_LOGOUT_KEY_PREFIX+"ss_yr")!=="1";}
function readRows():LabObservation[]{
  const raw=localStorage.getItem(LAB_STORAGE);
  if(!raw)return [];
  const data=JSON.parse(raw);
  if(data?.version!==1||!Array.isArray(data.rows)||data.rows.length>LAB_LIMIT)throw Error("研究データの形式を確認してください。上書きせず停止しました。");
  return data.rows.map(validateObservation);
}
function saveRows(rows:LabObservation[]){
  if(rows.length>LAB_LIMIT)throw Error("保存上限です。CSVを保存してください。");
  localStorage.setItem(LAB_STORAGE,JSON.stringify({version:1,rows}));
}
function localTime(){const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);}
function fmt(v:number|null){return v===null?"未取得":v.toLocaleString("ja-JP");}
function download(name:string,content:string,mime:string){
  const url=URL.createObjectURL(new Blob([content],{type:mime})),a=document.createElement("a");
  a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export function AlgorithmLab({token}:{token:string}){
  const [authorized,setAuthorized]=useState(false),[rows,setRows]=useState<LabObservation[]>([]),[form,setForm]=useState(empty),[at,setAt]=useState(localTime),[message,setMessage]=useState("認証確認中"),[busy,setBusy]=useState(false),[filter,setFilter]=useState(""),[ownArticles,setOwnArticles]=useState<{url:string;title:string}[]>([]);
  const active=useRef(false),generation=useRef(0),flight=useRef(false);
  const check=async()=>{
    if(!current(token))throw Error("ss_yrでログインしてください");
    const identity=verifiedInsightSessionIdentity(await readInsightSession(token));
    if(!current(token)||identity?.member.noteId!=="ss_yr"||identity.token!==token)throw Error("ss_yr本人の認証を確認できません");
  };
  useEffect(()=>{
    active.current=true;
    const verify=async()=>{
      const seq=++generation.current;
      setAuthorized(false);setRows([]);
      try{await check();if(active.current&&generation.current===seq){const data=readRows();setRows(data);setAuthorized(true);setMessage("");}}
      catch(e){if(active.current&&generation.current===seq)setMessage(String((e as Error).message||e));}
    };
    const invalidate=()=>{if(!current(token)){generation.current++;setAuthorized(false);setRows([]);setMessage("アカウントが変更されました");}};
    const refresh=(e:StorageEvent)=>{if(e.key===LAB_STORAGE&&current(token))void verify();else invalidate();};
    window.addEventListener("storage",refresh);window.addEventListener("mumei-insight-accounts",invalidate);window.addEventListener("focus",invalidate);
    void verify();
    return()=>{active.current=false;generation.current++;window.removeEventListener("storage",refresh);window.removeEventListener("mumei-insight-accounts",invalidate);window.removeEventListener("focus",invalidate);};
  },[token]);
  const set=(key:keyof typeof empty,value:string)=>setForm(f=>({...f,[key]:value,...(key==="status"?{rank:"",depth:""}:{})}));
  async function run(fn:(stillCurrent:()=>boolean)=>void|Promise<void>){
    if(!authorized||flight.current)return;
    flight.current=true;setBusy(true);setMessage("");
    const seq=generation.current;
    try{await check();const stillCurrent=()=>active.current&&seq===generation.current&&current(token);if(!stillCurrent())return;await fn(stillCurrent);}
    catch(e){if(active.current)setMessage(String((e as Error).message||e));}
    finally{flight.current=false;if(active.current)setBusy(false);}
  }
  function persist(o:LabObservation){
    const old=readRows();
    if(old.some(x=>x.at===o.at&&x.article===o.article&&x.keyword===o.keyword&&x.mode===o.mode))throw Error("同じ日時・記事・検索条件の記録があります。観測日時を確認してください。");
    const next=[...old,o];saveRows(next);setRows(next);setMessage("観測データを保存しました");setAt(localTime());
  }
  function autoFeed(){void run(async stillCurrent=>{
    const keyword=form.keyword.trim().replace(/^[#＃]/u,"").trim();
    if(!keyword||[...keyword].length>80||/[\p{Cc}\s]/u.test(keyword))throw Error("タグを1つ入力してください");
    const article=form.article;
    const response=await fetchInsightResource("https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-tag-feed",{method:"POST",headers:{"Content-Type":"application/json","X-Insight-Token":token},body:JSON.stringify({tag:keyword,count:50}),cache:"no-store"},14000);
    if(!response.ok)throw Error("新着一覧を取得できませんでした。既存記録は変更しません。");
    const result=await response.json();if(!stillCurrent())return;
    const row=feedObservation({article,keyword,result,requested:50,id:crypto.randomUUID()});
    await check();if(stillCurrent())persist(row);
  });}
  function autoResearch(force=false){void run(async stillCurrent=>{
    const last=Number(localStorage.getItem(AUTO_CHECK_KEY)||0),attempt=Number(localStorage.getItem(AUTO_ATTEMPT_KEY)||0);
    if(!force&&(Date.now()-last<6*3600000||Date.now()-attempt<15*60000))return;
    localStorage.setItem(AUTO_ATTEMPT_KEY,String(Date.now()));
    const response=await fetchInsightResource("https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-algorithm-observe",{method:"POST",headers:{"Content-Type":"application/json","X-Insight-Token":token},body:"{}",cache:"no-store"},35000);
    if(!response.ok)throw Error("自動観測に失敗しました。前回の記録は維持しています。");
    const payload=await response.json();if(!stillCurrent())return;
    const result=autoObservations(payload,()=>crypto.randomUUID());
    await check();if(!stillCurrent())return;
    const merged=mergeAutoRows(readRows(),result.rows);saveRows(merged.rows);setRows(merged.rows);setOwnArticles(result.own);
    if(!result.failed.length)localStorage.setItem(AUTO_CHECK_KEY,String(Date.now()));
    setMessage("自動観測："+merged.added+"件保存"+(result.failed.length?" / 取得失敗："+result.failed.join("、"):" / 5語取得成功"));
  });}
  useEffect(()=>{if(authorized)autoResearch();},[authorized,token]);
  function submit(e:FormEvent){e.preventDefault();void run(()=>{
    const o=validateObservation({id:crypto.randomUUID(),at:new Date(at).toISOString(),article:form.article,keyword:form.keyword,mode:form.mode,status:form.status,rank:optionalCount(form.rank),depth:optionalCount(form.depth),likes:optionalCount(form.likes),ratings:optionalCount(form.ratings),comments:optionalCount(form.comments),views:optionalCount(form.views),impressions:optionalCount(form.impressions),price:optionalCount(form.price),tags:form.tags,event:form.event,source:form.source});
    persist(o);
  });}
  if(!authorized||!current(token))return <section className="alab"><h3>ALGORITHM LAB</h3><p role="status">{message||"認証確認中"}</p></section>;
  const visible=rows.filter(o=>!filter||[o.article,o.keyword,o.event].some(v=>v.toLowerCase().includes(filter.toLowerCase()))).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
  const own=/^https:\/\/note\.com\/ss_yr\//i.test(form.article);
  const field=(key:"rank"|"depth"|"likes"|"ratings"|"comments"|"views"|"impressions"|"price",label:string,disabled=false)=><label>{label}<input inputMode="numeric" pattern="[0-9]*" value={form[key]} onChange={e=>set(key,e.target.value)} disabled={disabled} placeholder="未取得"/></label>;
  const exportRows=()=>void run(()=>{const data=readRows();download("algorithm-lab-"+new Date().toISOString().slice(0,10)+".csv",labCsv(data),"text/csv;charset=utf-8");});
  return <section className="alab" aria-label="ss_yr専用アルゴリズム研究室">
    <header><small>SS_YR RESEARCH / PILOT 1</small><h3>ALGORITHM LAB</h3><p>観測記録・比較・記事用データ出力</p></header>
    <p className="alab-notice">自動観測：研究室を開くと、前回の全件成功から6時間以上経過している場合に取得します。端末内保存。研究室を閉じている間の定期収集とサーバー同期は未実装。空欄は未取得であり、0ではありません。</p>
    <div className="alab-kpis"><b>{rows.length}件の観測</b><b>{new Set(rows.map(x=>x.article)).size}記事</b><b>{new Set(rows.map(x=>x.keyword)).size}語</b></div>
    <section className="alab-auto"><h4>自動観測（手入力不要）</h4><p>自分の最新10記事・中野氏の対象記事・各ページの上位抽出10記事を比較します。</p><p>{AUTO_KEYWORDS.join(" ／ ")}</p><button disabled={busy} onClick={()=>autoResearch(true)}>{busy?"観測中…":"今すぐ全自動観測"}</button><small>取得失敗は未掲載として記録しません。公開ページの抽出順は公式人気順位と区別します。</small></section>
    <details><summary>任意の追加観測（手入力・新着取得）</summary><form onSubmit={submit}>
      <h4>観測を追加</h4>
      <label>記事を選ぶ<select value={form.article} onChange={e=>setForm(f=>({...f,article:e.target.value,views:"",impressions:""}))}><option value="">選択・URL直接入力</option><option value={AUTO_TARGET}>中野氏の対象記事</option>{ownArticles.map(a=><option key={a.url} value={a.url}>{a.title||a.url}</option>)}</select></label>
      <div className="alab-form">
        <label className="alab-wide">記事URL<input type="url" required value={form.article} onChange={e=>setForm(f=>({...f,article:e.target.value,...(!/^https:\/\/note\.com\/ss_yr\//i.test(e.target.value)?{views:"",impressions:""}:{})}))} placeholder="https://note.com/ss_yr/n/…"/></label>
        <label>観測日時（端末の時刻）<input type="datetime-local" required value={at} onChange={e=>setAt(e.target.value)}/></label>
        <label>キーワード<input required maxLength={150} value={form.keyword} onChange={e=>set("keyword",e.target.value)}/></label>
        <label>掲載面<select value={form.mode} onChange={e=>set("mode",e.target.value)}>{Object.entries(LAB_MODES).filter(([k])=>!["feed-new","keyword-page","article-archive"].includes(k)).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <label>掲載状態<select value={form.status} onChange={e=>set("status",e.target.value)}><option value="unknown">未確認</option><option value="found">掲載あり</option><option value="not-found">確認範囲内にない</option></select></label>
        {field("rank","掲載順位",form.status!=="found")}{field("depth","確認範囲（上位何件）",form.status==="unknown")}
        {field("likes","スキ")}{field("ratings","高評価")}{field("comments","コメント・返信合計")}{field("price","価格（円）")}
        {field("views","自記事PV",!own)}{field("impressions","自記事表示数",!own)}
        <label className="alab-wide">タグ（観測時の一覧）<textarea value={form.tags} onChange={e=>set("tags",e.target.value)} maxLength={5000}/></label>
        <label className="alab-wide">変更・条件メモ（タグ変更、X拡散、マガジン追加等）<textarea value={form.event} onChange={e=>set("event",e.target.value)} maxLength={2000}/></label>
        <label className="alab-wide">取得元の公開URL<input type="url" required value={form.source} onChange={e=>set("source",e.target.value)} placeholder="https://note.com/tag/…"/></label>
      </div>
      <button disabled={busy} type="submit">手動観測を保存</button>
      <button disabled={busy||!form.article||!form.keyword} type="button" onClick={autoFeed}>新着50件を取得して観測を保存</button>
      <small>新着取得順はAPI補完を含む可能性があるため、note画面の人気順とは別集計です。記事URL・タグだけで取得できます。</small>
    </form></details>
    <p role="status" aria-live="polite">{message}</p>
    <div className="alab-listhead"><h4>観測履歴・前回比較</h4><button disabled={busy||!rows.length} onClick={exportRows}>CSV出力（全件）</button></div>
    <label>絞り込み<input value={filter} onChange={e=>setFilter(e.target.value)} placeholder="記事URL・キーワード・メモ"/></label>
    {!visible.length?<p>観測はまだありません。</p>:<p>表示 {Math.min(visible.length,100)} / {visible.length} 件（全件CSVで取得可能）</p>}
    {visible.slice(0,100).map(o=>{const prev=previousObservation(rows,o),d=prev?delta(o.likes,prev.likes):null,rank=prev?delta(prev.rank,o.rank):null;return <article key={o.id} className="alab-record"><b>{o.keyword} / {LAB_MODES[o.mode]}</b><small>{new Date(o.at).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo"})} JST</small><a href={o.article} target="_blank" rel="noreferrer">{o.article}</a><p>{o.status==="found"?o.rank+(o.mode==="keyword-page"?"番目（抽出":"位（上位")+o.depth+"件）":o.status==="not-found"?(o.mode==="keyword-page"?"抽出":"上位")+o.depth+"件に含まれない":"順位未確認"}　{rank===null?"":"順位変化 "+(rank>0?"↑"+rank:rank<0?"↓"+Math.abs(rank):"変化なし")}</p><p>スキ {fmt(o.likes)} {d===null?"": "（前回比 "+(d>0?"+":"")+d+"）"} / 高評価 {fmt(o.ratings)} / コメント {fmt(o.comments)}</p><p>PV {fmt(o.views)} / 表示 {fmt(o.impressions)} / 価格 {fmt(o.price)}</p>{o.tags&&<p>タグ：{o.tags}</p>}{o.event&&<p>メモ：{o.event}</p>}<a href={o.source} target="_blank" rel="noreferrer">観測元 ↗</a></article>})}
    <p className="alab-notice">前回比較は同一記事・同一キーワード・同一掲載面に限定します。順位変化と反応の相関は因果関係を証明しません。</p>
  </section>;
}
