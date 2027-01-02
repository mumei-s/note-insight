import { useEffect, useState } from "react";
import "./insight-history-pager.css";

type HistoryPagerProps={
 page:number; pages:number; onPage:(page:number)=>void; busy?:boolean;
 className?:string; label?:string; total?:number;
 previous?:string; next?:string; choices?:boolean;
};

export function HistoryPager({page,pages,onPage,busy=false,className="",label="履歴のページ送り",total,previous="← 前",next="次 →",choices=false}:HistoryPagerProps){
 const max=Math.max(1,Math.floor(pages)||1),current=Math.min(max,Math.max(1,Math.floor(page)||1));
 const [draft,setDraft]=useState("");
 useEffect(()=>setDraft(""),[current,max]);
 if(max===1)return null;
 const requested=Number(draft),valid=/^\d+$/.test(draft)&&Number.isSafeInteger(requested)&&requested>=1&&requested<=max;
 const jump=(n:number)=>{if(!busy&&n!==current&&n>=1&&n<=max){setDraft("");onPage(n)}};
 // Keep the previous pop-up for quick nearby jumps, without thousands of options.
 const start=Math.max(1,Math.min(current-10,max-20));
 return <nav className={"insight-history-pager "+className} aria-label={label}>
  <div className="insight-history-turn">
   <button type="button" disabled={busy||current===1} onClick={()=>jump(current-1)}>{previous}</button>
   {choices?<select aria-label="近くのページ" value={current} disabled={busy} onChange={e=>jump(Number(e.target.value))}>
    {Array.from({length:Math.min(21,max)},(_,i)=><option key={start+i} value={start+i}>{start+i} / {max}</option>)}
   </select>:<span>{current} / {max}{className==="midm-message-pages"?"ページ":""}</span>}
   <button type="button" disabled={busy||current===max} onClick={()=>jump(current+1)}>{next}</button>
  </div>
  <form className="insight-history-jump" onSubmit={event=>{event.preventDefault();if(valid)jump(requested)}}>
   <button type="button" disabled={busy||current===1} onClick={()=>jump(1)}>最初</button>
   <input type="text" inputMode="numeric" enterKeyHint="go" pattern="[0-9]*" aria-label="ページ番号" placeholder="番号" value={draft} onChange={e=>setDraft(e.target.value.normalize("NFKC"))} disabled={busy}/>
   <button type="submit" disabled={busy||!valid||requested===current}>移動</button>
   <button type="button" disabled={busy||current===max} onClick={()=>jump(max)}>最後</button>
  </form>
  {total!==undefined&&<small>全{total.toLocaleString("ja-JP")}件</small>}
 </nav>;
}

// Lists already delivered with the view can page locally without another request.
export function useHistorySlice<T>(rows:T[],size:number,scope:string){
 const [cursor,setCursor]=useState({scope,page:1});
 const pages=Math.max(1,Math.ceil(rows.length/size));
 const page=cursor.scope===scope?Math.min(cursor.page,pages):1;
 useEffect(()=>{if(cursor.scope!==scope||cursor.page!==page)setCursor({scope,page})},[scope,page,cursor]);
 return {items:rows.slice((page-1)*size,page*size),pager:{page,pages,total:rows.length,onPage:(p:number)=>setCursor({scope,page:p})}};
}

// Apply only on submit, including when the user is composing Japanese text.
export function HistorySearch({value,onSearch,label,placeholder,busy=false}:{value:string;onSearch:(query:string)=>void;label:string;placeholder:string;busy?:boolean}){
 const [draft,setDraft]=useState(value);
 useEffect(()=>setDraft(value),[value]);
 return <form className="insight-history-search" role="search" aria-label={label} onSubmit={e=>{
  e.preventDefault();
  if(!busy){const next=draft.trim();setDraft(next);onSearch(next)}
 }}>
  <input aria-label={label} type="search" autoComplete="off" maxLength={80} value={draft} placeholder={placeholder} onChange={e=>setDraft(e.target.value)}/>
  <button type="submit" disabled={busy}>検索</button>
  {(value||draft)&&<button type="button" onClick={()=>{setDraft("");if(value)onSearch("")}}>解除</button>}
 </form>
}

export function matchesHistory(query:string,...values:unknown[]){
 const q=query.trim().normalize("NFKC").toLowerCase();
 return !q||values.some(v=>String(v??"").normalize("NFKC").toLowerCase().includes(q));
}
