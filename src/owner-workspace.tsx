import {useEffect,useRef,useState} from "react";
import {EXPLICIT_LOGOUT_KEY_PREFIX,INSIGHT_TOKEN_KEY,currentStoredInsightAccount} from "./insight-account-store";
import {readSavedInsightView,writeSavedInsightView,removeSavedInsightView} from "./insight-saved-view";
import {fetchInsightResource} from "./insight-view-lifecycle";
import "./owner-workspace.css";

const API="https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-owner-history";
const KEY="owner-history-v1", STYLE="insight-layout:ss_yr:v1";
const names={likes:"スキ",comments:"コメント",notifications:"本人通知",dm:"DM",social:"フォロー増減",articles:"記事",dashboard:"ダッシュボード",undated:"送信日時不明のDM"};
type Kind=keyof typeof names;
type Filter={kind:Kind;from:string;to:string;query:string};
type Cursor={at:string;skip:number}|null;
type Search=Filter&{cursor:Cursor};
type Row={at:string;title:string;detail:string;url:string};
type Page={filter:Search;rows:Row[];at:number;next:Cursor};
const empty:Filter={kind:"likes",from:"",to:"",query:""};
const format=new Intl.DateTimeFormat("ja-JP",{timeZone:"Asia/Tokyo",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"});
const time=(v:string|number)=>Number.isFinite(new Date(v).getTime())?format.format(new Date(v)):"日時不明";
const jst=(days=0)=>new Date(Date.now()+32400000+days*86400000).toISOString().slice(0,10);
const current=(token:string)=>!!token&&localStorage.getItem(INSIGHT_TOKEN_KEY)===token&&currentStoredInsightAccount()?.noteId?.toLowerCase()==="ss_yr"&&localStorage.getItem(EXPLICIT_LOGOUT_KEY_PREFIX+"ss_yr")!=="1";
const desc=(f:Filter)=>[names[f.kind],f.from===f.to?(f.from||"全期間"):(f.from||"最初")+" 〜 "+(f.to||"最新"),f.query].filter(Boolean).join(" ・ ");
const same=(a:Search,b:Search)=>a.kind===b.kind&&a.from===b.from&&a.to===b.to&&a.query===b.query&&a.cursor?.at===b.cursor?.at&&a.cursor?.skip===b.cursor?.skip;
const validRows=(v:unknown):v is Row[]=>Array.isArray(v)&&v.length<=40&&v.every(r=>r&&typeof r.title==="string"&&typeof r.detail==="string"&&typeof r.at==="string"&&typeof r.url==="string");
type Destination="algorithm"|"studio"|"prompt"|"dashboard";

function History({token,onDenied}:{token:string;onDenied:()=>void}){
 const scope={account:"ss_yr",token};
 function stored(){
  if(!current(token))return [];
  const pages=readSavedInsightView<Page[]>(KEY,scope)?.value;
  return Array.isArray(pages)?pages.filter(p=>p?.filter&&Object.hasOwn(names,p.filter.kind)&&p.at>0&&p.at<=Date.now()&&validRows(p.rows)).slice(0,8):[];
 }
 const [copies,setCopies]=useState(stored);
 const [filter,setFilter]=useState<Filter>(copies[0]?.filter||empty),[result,setResult]=useState<Page|null>(copies[0]||null);
 const [back,setBack]=useState<Search[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const retry=useRef<{filter:Search;stack:Search[]}|null>(null);
 const controller=useRef<AbortController|null>(null),top=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  const hydrate=()=>{const cache=stored();if(!controller.current&&cache.length){setCopies(old=>old.length?old:cache);setResult(p=>p||cache[0]);}};
  window.addEventListener("mumei-insight-storage-hydrated",hydrate);
  return()=>{controller.current?.abort();window.removeEventListener("mumei-insight-storage-hydrated",hydrate);};
 },[token]);
 useEffect(()=>{
  const resume=()=>{
   const job=retry.current;
   if(!job||controller.current||!current(token)||!same(job.filter,{...filter,cursor:job.filter.cursor}))return;
   retry.current=null;
   void search(job.filter,job.stack,true,true);
  };
  window.addEventListener("online",resume);
  return()=>window.removeEventListener("online",resume);
 });
 async function search(f:Search,stack:Search[]=[],force=false,resumed=false){
  if(!current(token))return;
  retry.current=null;
  const c=new AbortController();
  controller.current?.abort();controller.current=c;
  const valid=()=>current(token)&&controller.current===c&&!c.signal.aborted;
  const previous=copies.find(p=>same(p.filter,f));
  setFilter(f);setError("");setBusy(false);
  if(previous){
   setResult(previous);setBack(stack);
   if(!force&&Date.now()-previous.at<60000){controller.current=null;return;}
  }
  setBusy(true);
  try{
   const r=await fetchInsightResource(API,{method:"POST",headers:{"Content-Type":"application/json","X-Insight-Token":token},body:JSON.stringify(f),cache:"no-store",signal:c.signal},15000);
   if(!valid())return;
   if(r.status===401||r.status===403){removeSavedInsightView(KEY,scope);setCopies([]);setResult(null);onDenied();return;}
   if(r.status===400)throw Error("日付と検索語を確認してください。＊は使えません。");
   const b=await r.json().catch(()=>null);
   if(!r.ok||b?.ok!==true||!validRows(b.rows))throw Error();
   if(!valid())return;
   const page={filter:f,at:Date.now(),rows:b.rows,next:b.next};
   const next=[page,...copies.filter(p=>!same(p.filter,f))].slice(0,8);
   setResult(page);setBack(stack);setCopies(next);
   // Limit display copies only. No change to the server archive.
   const compact:Page[]=[];let bytes=0;
   for(const p of next){bytes+=JSON.stringify(p).length;if(bytes>360000)break;compact.push(p);}
   if(compact.length)writeSavedInsightView(KEY,scope,compact);
  }catch(e){
   if(valid()){
    const invalid=e instanceof Error&&e.message.startsWith("日付");
    if(!invalid&&!resumed)retry.current={filter:f,stack};
    setError(invalid?e.message:"取得できませんでした。表示中の保存分はそのまま使えます。"+(resumed?"条件を確認して再検索してください。":"通信が戻ると一度だけ再試行します。"));
   }
  }finally{if(controller.current===c){controller.current=null;setBusy(false);}}
 }
 function jump(days:number){
  const f={...filter,from:days<0?"":jst(-days),to:days<0?"":jst(),cursor:null};
  void search(f);
 }
 function page(f:Search,stack:Search[]){
  top.current?.scrollIntoView?.({block:"start"});void search(f,stack);
 }
 const capture=["notifications","undated","dashboard"].includes(filter.kind);
 return <div className="ow-history" ref={top}>
  <form onSubmit={e=>{e.preventDefault();void search({...filter,cursor:null});}}>
   <label>履歴の種類<select value={filter.kind} onChange={e=>setFilter({...filter,kind:e.target.value as Kind})}>{Object.entries(names).map(([k,n])=><option key={k} value={k}>{n}</option>)}</select></label>
   <label>検索語<input type="search" value={filter.query} maxLength={80} onChange={e=>setFilter({...filter,query:e.target.value})} placeholder={filter.kind==="likes"?"名前・ID":filter.kind==="dashboard"?"month など":"名前・本文など"}/></label>
   <label>開始日<input type="date" value={filter.from} onChange={e=>setFilter({...filter,from:e.target.value})}/></label>
   <label>終了日<input type="date" value={filter.to} min={filter.from} onChange={e=>setFilter({...filter,to:e.target.value})}/></label>
   <small>日本時間の{capture?"保存日":filter.kind==="social"?"検出日":filter.kind==="articles"?"公開日":"発生日"}で検索{filter.kind==="notifications"?"。通知の保存記録を個別に表示します。":""}</small>
   <div className="ow-row">{[[0,"今日"],[6,"7日"],[29,"30日"],[-1,"全期間"]].map(([days,label])=><button type="button" key={days} onClick={()=>jump(Number(days))}>{label}</button>)}<button className="ow-go" disabled={busy}>検索</button></div>
  </form>
  {copies.length>1&&<details><summary>最近開いた履歴</summary>{copies.map(p=><button key={p.at} onClick={()=>void search(p.filter)}>{desc(p.filter)} ・ {p.rows[0]?time(p.rows[0].at):"0件"}</button>)}</details>}
  <div role="status">{error|| (busy?"保存先を確認中…":!result?"期間を選ぶか、検索を押してください。":"")}</div>
  {result&&<><div className="ow-row"><div><b>{desc(result.filter)}</b><small>{time(result.at)} 確認分 ・ このページ {result.rows.length}件</small></div><button disabled={busy} onClick={()=>void search(result.filter,back,true)}>再確認</button></div>
   {!result.rows.length&&<p>この条件で保存された履歴はありません。</p>}
   {result.rows.map((r,i)=><article key={result.at+"-"+i}><time>{time(r.at)}</time><b>{r.title}</b>{r.detail.length>140?<details><summary>{r.detail.slice(0,115)}…</summary><p>{r.detail}</p></details>:<p>{r.detail}</p>}{/^https:\/\/note\.com\//i.test(r.url)&&<a href={r.url} target="_blank" rel="noreferrer">noteで開く ↗</a>}</article>)}
   <div className="ow-row">{back.length>0?<button disabled={busy} onClick={()=>page(back[back.length-1],back.slice(0,-1))}>新しいページ</button>:result.filter.cursor?<button disabled={busy} onClick={()=>page({...result.filter,cursor:null},[])}>最初のページ</button>:null}
   {result.next&&<button disabled={busy} onClick={()=>page({...result.filter,cursor:result.next},[...back,result.filter])}>さらに過去へ</button>}</div>
  </>}
 </div>;
}

export function OwnerWorkspace({token,open}:{token:string;open:(to:Destination)=>void}){
 const [classic,setClassic]=useState(()=>localStorage.getItem(STYLE)==="classic");
 const [allowed,setAllowed]=useState(()=>current(token)),[show,setShow]=useState(false);
 function toggle(){
  try{localStorage.setItem(STYLE,classic?"tools":"classic");}catch{}
  setClassic(!classic);setShow(false);
 }
 useEffect(()=>{
  const invalidate=()=>{if(!current(token))setAllowed(false);};
  const events=["storage","focus","pageshow","mumei-insight-accounts"];
  for(const event of events)window.addEventListener(event,invalidate);
  return()=>{for(const event of events)window.removeEventListener(event,invalidate);};
 },[token]);
 if(!allowed||!current(token))return null;
 if(classic)return <div className="ow-classic"><button onClick={toggle}>新しいメニューに戻す</button></div>;
 return <section className="ow" aria-label="本人専用メニュー">
  <header><strong>今日の作業</strong><button onClick={()=>open("dashboard")}>売上・PV</button><button onClick={toggle}>従来表示に戻す</button></header>
  <nav>
   <button aria-expanded={show} onClick={()=>setShow(!show)}><span>履歴を探す</span><small>{show?"検索を閉じる":"日付・キーワード"}</small></button>
   <button onClick={()=>open("studio")}><span>記事作成・添削</span><small>新規・下書き・公開済み</small></button>
   <button onClick={()=>open("prompt")}><span>プロンプト作成</span><small>目的・読者に合わせる</small></button>
   <button onClick={()=>open("algorithm")}><span>横断研究</span><small>公開面の比較と傾向</small></button>
  </nav>
  {show&&<History token={token} onDenied={()=>setAllowed(false)}/>}
 </section>;
}
