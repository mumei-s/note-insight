import { HistoryPager } from "./insight-history-pager";
import { useEffect, useState } from "react";
import { INSIGHT_TOKEN_KEY } from "./insight-account-store";
import { ownerSyncEvent, readOwnerOutgoingLikes, OwnerRelayProblem } from "./owner-note-remote";

export function MemberInsightOwnLikes({active}:{active:boolean}) {
  const [open,setOpen]=useState(false),[page,setPage]=useState(1),[from,setFrom]=useState("");
  const [refresh,setRefresh]=useState(0),[loading,setLoading]=useState(false),[error,setError]=useState(""),[checkedAt,setCheckedAt]=useState(0);
  const [articleUrl,setArticleUrl]=useState(""),[afterArticle,setAfterArticle]=useState("");
  const [draft,setDraft]=useState(""),[query,setQuery]=useState("");
  const [data,setData]=useState<Awaited<ReturnType<typeof readOwnerOutgoingLikes>>>({rows:[],total:0});
  useEffect(()=>{
    if(!active||!open)return;
    const controller=new AbortController();
    const token=localStorage.getItem(INSIGHT_TOKEN_KEY)||"";
    const date=from&&!afterArticle?new Date(from+"+09:00"):null;
    const since=date&&Number.isFinite(date.valueOf())?date.toISOString():undefined;
    setLoading(true);setError("");
    void readOwnerOutgoingLikes(page,since,token,controller.signal,afterArticle||undefined,query||undefined).then(value=>{if(!controller.signal.aborted&&localStorage.getItem(INSIGHT_TOKEN_KEY)===token){
      const last=Math.max(1,Math.ceil(value.total/30));
      if(page>last){setPage(last);return}
      setData(value);setCheckedAt(Date.now())
    }}).catch(e=>{
      if(!controller.signal.aborted){setError(e instanceof OwnerRelayProblem&&e.reason==="PUBLISHED_ARTICLE_NOT_FOUND"?"その記事の公開日時は保存されていません。公開日時を直接指定してください。":"履歴を取得できませんでした。")}
    }).finally(()=>{if(!controller.signal.aborted)setLoading(false)});
    return ()=>controller.abort();
  },[active,open,page,from,afterArticle,query,refresh]);
  useEffect(()=>{
    if(!active||!open)return;
    const updated=(event:Event)=>{
      const action=(event as CustomEvent).detail?.action;
      if(action==="like"||action==="unlike")setRefresh(x=>x+1);
    };
    window.addEventListener(ownerSyncEvent,updated);
    const native=()=>setRefresh(x=>x+1);
    document.addEventListener("insight-owner-native-like-saved",native);
    return()=>{window.removeEventListener(ownerSyncEvent,updated);document.removeEventListener("insight-owner-native-like-saved",native)};
  },[active,open]);
  function applyArticle() {
    const match=articleUrl.trim().match(/^https:\/\/note\.com\/ss_yr\/n\/(n[0-9a-f]{12})\/?(?:[?#].*)?$/);
    if(articleUrl.trim()&&!match){setError("ss_yrの公開記事URLを入力してください。");return;}
    setPage(1);setAfterArticle(match?.[1]||"");setRefresh(x=>x+1);
  }
  function applyQuery(term:string){
    if(term.includes("*")){setError("検索語には * を使えません。");return}
    setPage(1);setDraft(term);setQuery(term);setRefresh(x=>x+1);
  }
  const pages=Math.max(1,Math.ceil(data.total/30));
  return <details onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>自分が押したスキの履歴</summary>
    <p>INSIGHTまたは連携済みブラウザの記事画面で押し、反映を確認できた分。日時は日本時間。</p>
    {open&&<form className="insight-history-search" role="search" aria-label="自分が押したスキの検索" onSubmit={e=>{e.preventDefault();applyQuery(draft.trim())}}>
      <input type="search" aria-label="自分が押したスキの名前・ID・記事名" placeholder="名前・ID・記事名" value={draft} maxLength={100} autoComplete="off" onChange={e=>setDraft(e.target.value)}/>
      <button type="submit" disabled={loading||!draft.trim()}>検索</button>
      {(query||draft)&&<button type="button" onClick={()=>applyQuery("")}>検索解除</button>}
    </form>}
    {query&&!loading&&!error&&<p role="status">「{query}」に一致するスキ履歴 {data.total.toLocaleString("ja-JP")}件</p>}
    <div className="miu-tools">
      <label>この日時から <input type="datetime-local" value={from} onChange={e=>{setFrom(e.target.value);setAfterArticle("");setArticleUrl("");setPage(1)}}/></label>
      <button type="button" disabled={loading} onClick={()=>setRefresh(x=>x+1)}>更新</button>
      <label>自分の記事の公開後 <input type="url" placeholder="note記事URL" value={articleUrl} onChange={e=>setArticleUrl(e.target.value)}
        onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();applyArticle()}}}/></label>
      <button type="button" onClick={applyArticle}>記事で絞る</button>
    </div>
    {checkedAt>0?<p className="miu-source">最終確認：{new Date(checkedAt).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo"})}</p>:null}
    {!loading&&!error&&afterArticle&&data.since?<p>公開日時：{new Date(data.since).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo"})}</p>:null}
    {loading?<p role="status">履歴を確認中…</p>:error?<p role="status">{error}</p>:data.rows.length?<ul>
      {data.rows.map(row=><li key={row.id}><strong>{row.name||row.creator||"投稿者未確認"}</strong>{"　"}
        <a href={row.creator?"https://note.com/"+row.creator+"/n/"+row.article:"https://note.com/n/"+row.article} target="_blank" rel="noreferrer">{row.title||"記事を開く"}</a>{"　"}
        <time dateTime={row.at}>{new Date(row.at).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo"})}</time>{"　"}{row.liked?"スキ":"取り消し"}</li>)}
    </ul>:<p>この条件で確認済みのスキ記録はありません。未連携端末や未確認の操作は対応済みになりません。</p>}
    {!error?<HistoryPager className="miu-tools" page={page} pages={pages} total={data.total} busy={loading} onPage={setPage}/>:null}
  </details>;
}

