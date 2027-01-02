import {HistoryPager} from "./insight-history-pager";
import {OwnerDelivery} from "./owner-note-delivery";
import {OwnerNoteActions} from "./owner-note-actions";
import {CreatorAvatar} from "./creator-avatar";
import {MemberInsightOwnLikes} from "./member-insight-own-likes";
import {noticeGroups,noticeInfo,SIZE} from "../supabase/functions/insight-owner-history/history";
import {useEffect,useRef,useState,type ReactNode} from "react";
import {EXPLICIT_LOGOUT_KEY_PREFIX,INSIGHT_TOKEN_KEY,currentStoredInsightAccount} from "./insight-account-store";
import {readSavedInsightView,writeSavedInsightView,removeSavedInsightView} from "./insight-saved-view";
import {fetchInsightResource} from "./insight-view-lifecycle";
import {shouldRecheckConfirmedSave} from "./insight-confirmed-save";
import "./owner-workspace.css";

const API="https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-owner-history";
const KEY="owner-history-v1", STYLE="insight-layout:ss_yr:v1";
const names={comments:"コメント",notifications:"本人通知",dm:"DM",social:"フォロー増減",articles:"記事",dashboard:"ダッシュボード",undated:"送信日時不明のDM"};
type Kind=keyof typeof names;
type Filter={group?:string;subtype?:string;kind:Kind;from:string;to:string;query:string};
type Cursor={at:string;skip:number}|null;
type Search=Filter&{cursor:Cursor;page?:number;anchor?:string};
type Row={actor?:string;icon?:string;code?:string;occurred?:string;target?:string;at:string;title:string;detail:string;url:string};
type Page={filter:Search;rows:Row[];at:number;readStartedAt?:number;next:Cursor;total?:number;anchor?:string};
const empty:Filter={kind:"notifications",from:"",to:"",query:""};
const format=new Intl.DateTimeFormat("ja-JP",{timeZone:"Asia/Tokyo",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"});
const time=(v:string|number)=>Number.isFinite(new Date(v).getTime())?format.format(new Date(v)):"日時不明";
const jst=(days=0)=>new Date(Date.now()+32400000+days*86400000).toISOString().slice(0,10);
const current=(token:string)=>!!token&&localStorage.getItem(INSIGHT_TOKEN_KEY)===token&&currentStoredInsightAccount()?.noteId?.toLowerCase()==="ss_yr"&&localStorage.getItem(EXPLICIT_LOGOUT_KEY_PREFIX+"ss_yr")!=="1";
const desc=(f:Filter)=>[names[f.kind],groupName(f),f.from===f.to?(f.from||"全期間"):(f.from||"最初")+" 〜 "+(f.to||"最新"),f.query].filter(Boolean).join(" ・ ");
const same=(a:Search,b:Search)=>(a.page||1)===(b.page||1)&&a.anchor===b.anchor&&a.kind===b.kind&&(a.group||"")===(b.group||"")&&(a.subtype||"")===(b.subtype||"")&&a.from===b.from&&a.to===b.to&&a.query===b.query&&a.cursor?.at===b.cursor?.at&&a.cursor?.skip===b.cursor?.skip;
const validRows=(v:unknown):v is Row[]=>Array.isArray(v)&&v.length<=40&&v.every(r=>r&&typeof r.title==="string"&&typeof r.detail==="string"&&typeof r.at==="string"&&typeof r.url==="string");
type Destination="algorithm"|"studio"|"prompt"|"dashboard";
const imagesKey="insight-owner-light-images-v2";
const imageAddress=(source:unknown,width:number)=>{
 if(typeof source!=="string"||!/^https:\/\/assets\.st-note\.com\//i.test(source)||source.length>1200)return "";
 try{
  const u=new URL(source);
  if(u.hostname!=="assets.st-note.com"||u.username||u.password)return "";
  for(const k of ["height","dpr","w","h"])u.searchParams.delete(k);
  u.searchParams.set("width",String(width));u.searchParams.set("quality","60");
  return u.href;
 }catch{return "";}
};
function shownImages(){
 try{const setting=localStorage.getItem(imagesKey);return setting?setting==="show":!(window.navigator as any).connection?.saveData;}catch{return false;}
}
function SmallPicture({src,shape}:{src:string;shape:"face"|"cover"}){
 const frame=useRef<HTMLSpanElement>(null);
 const [visible,setVisible]=useState(false),[failed,setFailed]=useState("");
 useEffect(()=>{
  if(!src||!frame.current)return;
  if(!window.IntersectionObserver){setVisible(true);return;}
  const observer=new window.IntersectionObserver(rows=>{
   if(rows.some(r=>r.isIntersecting)){setVisible(true);observer.disconnect();}
  },{rootMargin:"24px 0px"});
  observer.observe(frame.current);
  return()=>observer.disconnect();
 },[src]);
 if(!src||failed===src)return null;
 return <span ref={frame} className={"ow-"+shape}>{visible&&<img alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" src={src} onError={()=>setFailed(src)}/>}</span>;
}
const types:Record<Kind,string>={comments:"✎",notifications:"◇",articles:"▤",dm:"✉",undated:"✉",social:"⇅",dashboard:"▥"};
function groupName(f:Filter){
 const g=f.group&&noticeGroups[f.group];
 return g?[g.label,f.subtype&&g.types[f.subtype]].filter(Boolean).join(" / "):"";
}
function articleOf(link:string){return /^https:\/\/note\.com\/[a-z0-9_-]+\/n\/(n[0-9a-f]{12})(?:[?#/]|$)/i.exec(link)?.[1]||"";}
function rowsForDisplay(p:Page){
 const merged:{row:Row;copies:Row[]}[]=[],exact=new Map<string,Row[]>();
 for(const r of p.rows){
  const key=p.filter.kind==="notifications"&&r.occurred&&r.code&&r.url&&r.detail?
   JSON.stringify([r.code,r.occurred,r.actor,r.title,r.url,r.detail,r.target]):"";
  const older=key&&exact.get(key);
  if(older){older.push(r);continue;}
  const copies:Row[]=[];merged.push({row:r,copies});
  if(key)exact.set(key,copies);
 }
 return merged;
}
function PageContent({page,token,images}:{page:Page;token:string;images:boolean}){
 const [covers,setCovers]=useState<Record<string,string>>(()=>{
  try{
   const local=readSavedInsightView<Record<string,{at:number;src:string}>>("owner-history-small-covers-v2",{account:"ss_yr",token})?.value||{};
   const recent=Object.entries(local).filter(([,v])=>v.src&&Date.now()-v.at<7*86400000).map(([key,v])=>[key,v.src]);
   return Object.fromEntries(recent);
  }catch{return {};}
 });
 const [notice,setNotice]=useState<Record<string,string>>({});
 const inflight=useRef<AbortController|null>(null);
 useEffect(()=>()=>{inflight.current?.abort();},[]);
 async function preview(key:string,link:string){
  if(!current(token)||inflight.current||!key||key!==articleOf(link))return;
  const scope={account:"ss_yr",token},shelf="owner-history-small-covers-v2";
  const controller=new AbortController();inflight.current=controller;
  setNotice(v=>({...v,[key]:"確認中…"}));
  try{
   const cached=readSavedInsightView<Record<string,{at:number;src:string}>>(shelf,scope)?.value||{};
   const saved=cached[key],valid=saved&&Date.now()-saved.at<(saved.src?7*86400000:3600000);
   let src=valid?saved.src:"";
   if(!valid){
    const r=await fetchInsightResource(API.replace("owner-history","article-thumbnails"),{method:"POST",headers:{"Content-Type":"application/json","X-Insight-Token":token},body:JSON.stringify({articles:[{key,url:link.split(/[?#]/)[0]}]}),signal:controller.signal,cache:"no-store"},9000);
    const b=await r.json();
    if(!r.ok||!b?.ok||b.rows?.[0]?.key!==key)throw Error();
    if(controller.signal.aborted||!current(token))return;
    src=imageAddress(b.rows[0].thumbnail,144);
    const prior=Object.entries(cached).filter(([k])=>k!==key).slice(-79);
    writeSavedInsightView(shelf,scope,{...Object.fromEntries(prior),[key]:{at:Date.now(),src}});
   }
   if(!current(token)||controller.signal.aborted)return;
   if(src)setCovers(v=>({...v,[key]:src}));
   setNotice(v=>({...v,[key]:src?"":"画像なし"}));
  }catch{if(current(token)&&!controller.signal.aborted)setNotice(v=>({...v,[key]:"画像を再試行"}));}
  finally{inflight.current=null;}
 }
 const compact=rowsForDisplay(page);
 return <>
  {compact.some(x=>x.row.actor||articleOf(x.row.url))&&<details className="ow-card-guide"><summary>履歴カードの使い方</summary><small>アイコンでクリエイターの記事一覧を開きます。自記事と相手の記事を区別して表示します。</small></details>}
  {compact.length!==page.rows.length&&<small>同じ種類・人物・発生日時・文面・リンクの記録を、このページで{compact.length}件にまとめました。元の保存記録は残ります。</small>}
  {compact.map(({row:r,copies},i)=>{
   const kind=page.filter.kind,meta=kind==="notifications"?noticeInfo(r.code||""):{icon:types[kind],label:names[kind]};
   const key=articleOf(r.url),cover=images&&key?imageAddress(covers[key]||covers[r.url],144):"";
   const icon=images?imageAddress(r.icon,64):"";
   const profileId=kind==="articles"?"ss_yr":r.actor||"";
   const long=r.detail.length>125,actor=typeof r.actor==="string"&&/^[a-z0-9_-]{1,80}$/i.test(r.actor)?r.actor:"";
   const title=kind==="articles"?r.title:kind==="comments"?r.detail.split("\n")[0]:r.target||"";
   const mark=<span className="ow-mark" aria-hidden="true"><b>{[...r.title][0]||"•"}</b>{images&&(profileId?<CreatorAvatar noteId={profileId} name={kind==="articles"?"無名S note":r.title} image={icon} className="ow-face-avatar"/>:<SmallPicture src={icon} shape="face"/>)}<i>{meta.icon}</i></span>;
   return <article className="ow-event" key={i}>
    {actor||key?<OwnerNoteActions creator={actor} creatorName={actor?r.title:""} article={key&&kind!=="comments"?r.url:""} articleTitle={title} articleThumbnail={cover} className="ow-open-person">{mark}</OwnerNoteActions>:mark}
    <div className="ow-body">
     <div className="ow-meta"><strong>{meta.label}</strong><time>{time(r.at)}</time></div>
     <b>{r.title}</b>
     {r.target&&r.detail!==r.target&&!r.detail.includes(r.target)&&r.target!==r.title&&<small>{r.target}</small>}
     {r.detail&&(long?<details><summary>{r.detail.slice(0,90)}… 続き</summary><p>{r.detail}</p></details>:<p>{r.detail}</p>)}
     {r.occurred&&time(r.occurred)!==time(r.at)&&<small>発生 {time(r.occurred)} ／ 上記は保存時刻</small>}
     {copies.length>0&&<details><summary>同じ内容の保存記録 {copies.length+1}件</summary>{[r,...copies].map((v,j)=><small key={j}>保存 {time(v.at)}</small>)}</details>}
     {cover&&<div className="ow-article-preview"><SmallPicture shape="cover" src={cover}/></div>}
     <div className="ow-links">
      {key&&kind!=="comments"&&<OwnerNoteActions article={r.url} articleTitle={title} articleThumbnail={cover} className="ow-open-article">{kind==="articles"?"自記事を確認":"記事を操作"}</OwnerNoteActions>}
      {(kind==="comments")&&actor&&<OwnerNoteActions creator={actor} creatorName={r.title} className="ow-open-article">相手の記事一覧</OwnerNoteActions>}
      {images&&key&&!cover&&<button type="button" disabled={Object.values(notice).includes("確認中…")||notice[key]==="画像なし"} onClick={()=>void preview(key,r.url)}>{notice[key]||"▧ サムネ"}</button>}
      {/^https:\/\/note\.com\//i.test(r.url)&&<a href={r.url} target="_blank" rel="noreferrer">noteで開く ↗</a>}
     </div>
    </div>
   </article>;
  })}
 </>;
}

function History({token,onDenied}:{token:string;onDenied:()=>void}){
 const scope={account:"ss_yr",token};
 function stored(){
  if(!current(token))return [];
  const pages=readSavedInsightView<Page[]>(KEY,scope)?.value;
  return Array.isArray(pages)?pages.filter(p=>p?.filter&&Object.hasOwn(names,p.filter.kind)&&p.at>0&&p.at<=Date.now()&&validRows(p.rows)).slice(0,8):[];
 }
 const [images,setImages]=useState(shownImages);
 const [copies,setCopies]=useState(stored);
 const [filter,setFilter]=useState<Filter>(empty),[result,setResult]=useState<Page|null>(null);
 const [back,setBack]=useState<Search[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const retry=useRef<{filter:Search;stack:Search[]}|null>(null);
 const controller=useRef<AbortController|null>(null),top=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  const hydrate=()=>{const cache=stored();if(!controller.current&&cache.length){setCopies(old=>old.length?old:cache);}};
  window.addEventListener("mumei-insight-storage-hydrated",hydrate);
  return()=>{controller.current?.abort();window.removeEventListener("mumei-insight-storage-hydrated",hydrate);};
 },[token]);
 useEffect(()=>{
  const resume=()=>{
   const job=retry.current;
   if(!job||controller.current||!current(token)||!same(job.filter,{...filter,cursor:job.filter.cursor,page:job.filter.page,anchor:job.filter.anchor}))return;
   retry.current=null;
   void search(job.filter,job.stack,{resumed:true});
  };
  window.addEventListener("online",resume);
  return()=>window.removeEventListener("online",resume);
 });
 const bellSaveAt=useRef(0),bellAppliedAt=useRef(0),recheckBell=useRef<()=>void>(()=>{});
 const bellView=useRef({result,filter,search});
 bellView.current={result,filter,search};
 useEffect(()=>{
  const ask=()=>{
   if(current(token)&&document.visibilityState==="visible")window.postMessage({source:"mumei-notification-status-ui-v1",type:"read",noteId:"ss_yr"},location.origin);
  };
  const refresh=()=>{
   const v=bellView.current,p=v.result,stamp=bellSaveAt.current;
   if(!current(token)||document.visibilityState!=="visible"||controller.current||!p||p.filter.cursor||(p.filter.page||1)>1||
      p.filter.kind!=="notifications"||!same(p.filter,{...v.filter,cursor:null})||
      !shouldRecheckConfirmedSave(stamp,p.readStartedAt??p.at,bellAppliedAt.current))return;
   bellAppliedAt.current=stamp;
   void v.search(p.filter,[],{background:true});
  };
  const saved=(e:MessageEvent)=>{
   if(e.source!==window||e.origin!==location.origin||e.data?.source!=="mumei-notification-status-bridge-v1"||
      e.data.type!=="state"||e.data.noteId!=="ss_yr"||!current(token))return;
   const stamp=Number(e.data?.status?.lastSaveAt||0);
   if(!Number.isSafeInteger(stamp)||stamp<=0||stamp> Date.now()||stamp<bellSaveAt.current)return;
   bellSaveAt.current=stamp;
   refresh();
  };
  const resume=()=>{refresh();ask();};
  recheckBell.current=refresh;
  window.addEventListener("message",saved);
  window.addEventListener("focus",resume);
  window.addEventListener("pageshow",resume);
  document.addEventListener("visibilitychange",resume);
  resume();
  return()=>{recheckBell.current=()=>{};window.removeEventListener("message",saved);window.removeEventListener("focus",resume);window.removeEventListener("pageshow",resume);document.removeEventListener("visibilitychange",resume);};
 },[token]);
 useEffect(()=>{if(!busy&&!error)recheckBell.current()},[result,busy,error]);
 async function search(f:Search,stack:Search[]=[],{resumed=false,background=false}={}){
  if(!current(token))return;
  retry.current=null;
  const c=new AbortController();
  controller.current?.abort();controller.current=c;
  const valid=()=>current(token)&&controller.current===c&&!c.signal.aborted;
  // Keep numbered-page state out of the editable filters. Every new search starts on page one.
  const {cursor:_,page:pageNumber,anchor:__,...criteria}=f;
  setFilter(criteria);setError("");
  if(!background){setResult(null);setBack(stack);}
  setBusy(true);
  const readStartedAt=Date.now();
  try{
   const r=await fetchInsightResource(API,{method:"POST",headers:{"Content-Type":"application/json","X-Insight-Token":token},body:JSON.stringify(f.cursor?f:{...f,page:pageNumber||1}),cache:"no-store",signal:c.signal},15000);
   if(!valid())return;
   if(r.status===401||r.status===403){removeSavedInsightView(KEY,scope);setCopies([]);setResult(null);onDenied();return;}
   if(r.status===400)throw Error("日付を確認し、検索語を絞ってください。＊は使えません。");
   const b=await r.json().catch(()=>null);
   if(!r.ok||b?.ok!==true||!validRows(b.rows))throw Error();
   if(!valid())return;
   const numbered=b.page!=null||b.pageSize!=null||b.total!=null;
   if(numbered&&(b.page!==(pageNumber||1)||b.pageSize!==SIZE||!Number.isSafeInteger(b.total)||b.total<0||
      b.rows.length!==Math.min(SIZE,Math.max(0,b.total-(b.page-1)*SIZE))))throw Error();
   if(!numbered&&(pageNumber||1)>1)throw Error();
   const page:Page={filter:f,at:Date.now(),readStartedAt,rows:b.rows,next:b.next,
      ...(numbered?{total:b.total,anchor:typeof b.anchor==="string"?b.anchor:undefined}:{})};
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
    setError(invalid?e.message:"取得できませんでした。"+(resumed?"条件を確認して再検索してください。":"通信が戻ると一度だけ再試行します。"));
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
 const paging=()=>result&&result.total!==undefined?
  <HistoryPager label="詳細履歴のページ送り" page={result.filter.page||1} pages={Math.ceil(result.total/SIZE)}
   busy={busy} total={result.total} onPage={n=>page({...result.filter,cursor:null,page:n,anchor:n>1?result.anchor:undefined},[])}/>:null;
 const capture=["notifications","undated","dashboard"].includes(filter.kind);
 return <div className="ow-history" ref={top}>
  <form onSubmit={e=>{e.preventDefault();void search({...filter,cursor:null});}}>
   <label>履歴の種類<select value={filter.kind} onChange={e=>setFilter({...filter,kind:e.target.value as Kind,group:"",subtype:""})}>{Object.entries(names).map(([k,n])=><option key={k} value={k}>{n}</option>)}</select></label>
   <label>検索語<input type="search" value={filter.query} maxLength={80} onChange={e=>setFilter({...filter,query:e.target.value})} placeholder={filter.kind==="dashboard"?"month など":filter.kind==="articles"?"記事名・記事ID・URL":filter.kind==="social"?"名前・note ID":filter.kind==="comments"?"名前・ID・本文・記事名":"名前・ID・本文など"}/></label>
   {filter.kind==="notifications"&&<div className="ow-kinds">
    <label>本人通知の中分類<select value={filter.group||""} onChange={e=>void search({...filter,group:e.target.value,subtype:"",cursor:null})}>
     <option value="">すべての通知</option>
     {Object.entries(noticeGroups).map(([k,g])=><option key={k} value={k}>{g.icon} {g.label}</option>)}
    </select></label>
    {filter.group&&noticeGroups[filter.group]&&Object.keys(noticeGroups[filter.group].types).length>1&&<label>さらに絞る<select value={filter.subtype||""} onChange={e=>void search({...filter,subtype:e.target.value,cursor:null})}>
     <option value="">分類内すべて</option>{Object.entries(noticeGroups[filter.group].types).map(([key,label])=><option key={key} value={key}>{label}</option>)}
    </select></label>}
   </div>}
   <label>開始日<input type="date" value={filter.from} onChange={e=>setFilter({...filter,from:e.target.value})}/></label>
   <label>終了日<input type="date" value={filter.to} min={filter.from} onChange={e=>setFilter({...filter,to:e.target.value})}/></label>
   <small>日本時間の{capture?"保存日":filter.kind==="social"?"検出日":filter.kind==="articles"?"公開日":"発生日"}で検索{filter.kind==="notifications"?"。分類変更は指定期間全体に適用します。":""}</small>
   <div className="ow-row">{[[0,"今日"],[6,"7日"],[29,"30日"],[-1,"全期間"]].map(([days,label])=><button type="button" key={days} onClick={()=>jump(Number(days))}>{label}</button>)}<button className="ow-go" disabled={busy}>検索</button></div>
  </form>
  <div className="ow-media"><button aria-pressed={images} onClick={()=>{setImages(!images);try{localStorage.setItem(imagesKey,images?"hide":"show");}catch{}}}>画像 {images?"ON":"OFF"}</button>
   <small>{images?"アイコン・保存済み画像を小さく表示。未取得のサムネは押した記事だけ確認。":"画像通信を停止。種類マークと先頭文字で表示。"}</small></div>
  {copies.length>0&&<details><summary>最近開いた履歴</summary>{copies.map(p=><button key={p.at} onClick={()=>void search(p.filter)}>{desc(p.filter)} ・ {p.rows[0]?time(p.rows[0].at):"0件"}</button>)}</details>}
  <div role="status">{error|| (busy?(!result?"保存先を確認中…":""):!result?"期間を選ぶか、検索を押してください。":"")}</div>
  {result&&<><div className="ow-result-head">
    <div className="ow-result-title"><b>{desc(result.filter)}</b><small>{result.rows.length}件／ページ</small></div>
    <button type="button" disabled={busy} onClick={()=>void search(result.filter,back)}>再確認</button>
    <div className="ow-result-times"><small>{busy?"保存先を確認中":"保存先を確認 "+time(result.at)}</small>{result.filter.kind==="notifications"&&result.rows[0]&&<small>先頭の記録：{time(result.rows[0].at)}</small>}</div>
   </div>
   {paging()}
   {!result.rows.length&&<p>この条件で通常の履歴に保存された記録はありません。</p>}
   <PageContent key={JSON.stringify(result.filter)} page={result} token={token} images={images}/>
   {result.total!==undefined?paging():<div className="ow-row">{back.length>0?<button disabled={busy} onClick={()=>page(back[back.length-1],back.slice(0,-1))}>新しいページ</button>:result.filter.cursor?<button disabled={busy} onClick={()=>page({...result.filter,cursor:null},[])}>最初のページ</button>:null}
   {result.next&&<button disabled={busy} onClick={()=>page({...result.filter,cursor:result.next},[...back,result.filter])}>さらに過去へ</button>}</div>}
  </>}
 </div>;
}

const historyItems=([["likes","スキ履歴"],["supporters","スキ順位"],["comments","コメント"],["commentRanking","コメント順位"],["magazines","マガジン"],["favorites","お気に入り"],["social","フォロー"],["notifications","本人通知"],["dm","DM"],["articles","記事"]] as const);
export function OwnerWorkspace({token,open,activeItem="likes",analysisEntry,notificationEntry}:{token:string;open:(to:Destination)=>void;activeItem?:string;analysisEntry?:ReactNode;notificationEntry?:ReactNode}){
 const [classic,setClassic]=useState(()=>localStorage.getItem(STYLE)==="classic");
 const [allowed,setAllowed]=useState(()=>current(token)),[show,setShowState]=useState(false),[detail,setDetail]=useState(false);
 function setShow(open:boolean){setShowState(open);setDetail(false);}
 useEffect(()=>setShow(false),[activeItem]);
 useEffect(()=>{
  const close=()=>setShow(false);
  window.addEventListener("mumei-insight-root",close);
  window.addEventListener("mumei-insight-close-items",close);
  return()=>{window.removeEventListener("mumei-insight-root",close);window.removeEventListener("mumei-insight-close-items",close)};
 },[token]);
 function toggle(){
  try{localStorage.setItem(STYLE,classic?"tools":"classic");}catch{}
  setClassic(!classic);setShow(false);
  window.dispatchEvent(new Event("mumei-insight-owner-layout"));
 }
 useEffect(()=>{
  const invalidate=()=>{if(!current(token)){setAllowed(false);}};
  const events=["storage","focus","pageshow","mumei-insight-accounts"];
  for(const event of events)window.addEventListener(event,invalidate);
  return()=>{for(const event of events)window.removeEventListener(event,invalidate);};
 },[token]);
 if(!allowed||!current(token))return null;
 if(classic)return <div className="ow-classic"><button onClick={toggle}>新しいメニューに戻す</button></div>;
 return <section className={`ow${show&&detail?" ow-history-open":""}`} aria-label="本人専用メニュー">
  <style>{`
    body:has(.miv5 .ow) .app-bottom-nav .app-bottom-item-toggle,body:has(.miv5 .ow) .app-bottom-nav .app-bottom-item-sheet{display:none!important}
    .miv5:has(.ow) .miu-stats{display:none!important}
    .miv5:has(.ow-history-open) .miv5-unified-slot,.miv5:has(.ow-history-open) .miv5-final-slot{display:none!important}
    .owner-panel-shell:has(>.ow){margin:10px 0;border:1px solid #30505a;border-radius:16px;background:#0b2329;min-width:0;max-width:100%;box-sizing:border-box;overflow:clip}
    .owner-panel-shell:has(>.ow)>.ow{border:0;border-radius:0;box-shadow:none;margin:0;padding:8px;background:transparent}
    .owner-panel-shell:has(>.ow)>.miv5-unified-slot,.owner-panel-shell:has(>.ow)>.miv5-final-slot{min-width:0;max-width:100%;box-sizing:border-box;padding:0 6px 6px}
    .ow nav button:first-child,.ow nav button:hover{background:#15303d;border-color:#42616c}
    .ow nav button[aria-pressed="true"],.ow nav button[aria-expanded="true"],.ow header button[aria-pressed="true"]{background:#104d48;border-color:#60c5b1;box-shadow:inset 0 0 0 1px #60c5b155}
    .ow .ow-history nav.insight-history-pager{display:flex;gap:4px}
    .ow .ow-history .insight-history-jump{display:flex;gap:4px;padding:0;border:none;margin:0}
    .ow .insight-history-pager button{padding:5px 7px;font-size:13px;min-height:36px;text-align:center}
    .ow .ow-existing-nav{margin-top:7px;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px}
    .ow .ow-existing-nav button{text-align:center;padding:5px 2px;min-height:34px;font-size:12px}
    @media(min-width:720px){.ow .ow-existing-nav{grid-template-columns:repeat(5,minmax(0,1fr))}}
  `}</style>
  <header className="ow-heading"><strong>今日の作業</strong>{notificationEntry}</header>
  <nav className="ow-tools">
   <button className="ow-search" aria-expanded={show} onClick={()=>setShow(!show)}><span>履歴を探す</span><small>{show?"履歴メニューを閉じる":(historyItems.find(([key])=>key===activeItem)?.[1]||"各履歴")+"・日付検索"}</small></button>
   <button aria-pressed={!show&&activeItem==="studio"} onClick={()=>{setShow(false);open("studio")}}><span>記事作成・添削</span><small>新規・下書き・公開済み</small></button>
   <button aria-pressed={!show&&activeItem==="prompt"} onClick={()=>{setShow(false);open("prompt")}}><span>プロンプト作成</span><small>目的・読者に合わせる</small></button>
   <button aria-pressed={!show&&activeItem==="dashboard"} onClick={()=>{setShow(false);open("dashboard")}}><span>売上・PV</span><small>公式ダッシュボード</small></button>
   <div className="ow-research" role="group" aria-label="分析と研究">
   <button aria-pressed={!show&&activeItem==="algorithm"} onClick={()=>{setShow(false);open("algorithm")}}><span>横断研究</span><small>公開面の比較と傾向</small></button>
    {analysisEntry}
   </div>
  </nav>
  {show&&<nav className="ow-existing-nav" aria-label="従来の各機能">
   {historyItems.map(([key,label])=>
    <button key={key} type="button" aria-pressed={activeItem===key} onClick={()=>{setShow(false);window.dispatchEvent(new CustomEvent("mumei-insight-select-item",{detail:key}));}}>{label}</button>
   )}
  </nav>}
  {show&&<div className="ow-own-like-entry"><MemberInsightOwnLikes active={show}/></div>}
  <OwnerDelivery token={token}/>
  {!show&&<details className="ow-help"><summary>どこから始める？</summary>
   <p>「履歴を探す」から各履歴を開けます。スキ履歴は「スキ履歴」の1画面です。本人通知などは開始日・終了日でも検索できます。本人通知の設定と新着は「今日の作業」の右側から開けます。</p>
   <p>読まれ方は「売上・PV」、公開面の比較は「横断研究」。記事作成とプロンプト作成は同じ画面で切り替えられます。</p>
  </details>}
  {show&&<div className="ow-row">
    <button type="button" aria-expanded={detail} aria-controls="ow-detailed-history" onClick={()=>setDetail(!detail)}>{detail?"詳細検索を閉じる":"本人通知などを期間指定で検索"}</button>
  </div>}
  {show&&detail&&<div id="ow-detailed-history"><History token={token} onDenied={()=>setAllowed(false)}/></div>}
  <footer className="ow-display-options"><button type="button" onClick={toggle}>従来表示に戻す</button></footer>
 </section>;
}

