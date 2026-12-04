import { useEffect, useRef, useState, type FormEvent } from "react";
import { OwnerNoteActions } from "./owner-note-actions";
import { INSIGHT_TOKEN_KEY } from "./insight-account-store";
import { fetchInsightResource } from "./insight-view-lifecycle";

type Row = {url:string; title:string; key:string; creator:string; author:string; thumbnail?:string; publishedAt?:string};
const limit = 50;
const endpoint = "https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-tag-feed";
const articlePattern = /^https:\/\/note\.com\/([a-z0-9_-]+)\/n\/(n[0-9a-f]{12})\/?(?:[?#][^\s]*)?$/i;
const canonicalArticle = (s:string) => {const m=articlePattern.exec(s);return m&&{creator:m[1],key:m[2],url:`https://note.com/${m[1]}/n/${m[2]}`};};
const fmt = new Intl.DateTimeFormat("ja-JP",{timeZone:"Asia/Tokyo",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const format = (value?: string) => value && Number.isFinite(Date.parse(value)) ? fmt.format(new Date(value)) : "";

export function InsightTagDiscovery({showOwnerTools}:{showOwnerTools:boolean}) {
  const [tag,setTag] = useState("#タイミー"), [count,setCount] = useState("50"), [busy,setBusy] = useState(false);
  const [rows,setRows] = useState<Row[]>([]), [label,setLabel] = useState(""), [updated,setUpdated] = useState(""), [error,setError] = useState("");
  const [urls,setUrls] = useState("");
  const searchRef = useRef<AbortController|null>(null);
  const metas = useRef(new Map<string,Row>());
  useEffect(()=>()=>searchRef.current?.abort(),[]);
  async function search(e:FormEvent) {
    e.preventDefault();
    const target=tag.trim().replace(/^[#＃]/u,"").trim(), size=Number(count);
    if (!target || [...target].length > 80 || /[\p{Cc}\s]/u.test(target) || !Number.isInteger(size) || size<1 || size>limit) {setError("タグを1つと、1〜50件の件数を入力してください。");return;}
    const token=localStorage.getItem(INSIGHT_TOKEN_KEY)||"";
    if (!token){setError("INSIGHTのログイン状態を確認してください。");return;}
    searchRef.current?.abort();
    const controller=new AbortController();searchRef.current=controller;
    setBusy(true);setError("");
    try {
      const response=await fetchInsightResource(endpoint,{method:"POST",headers:{"Content-Type":"application/json","X-Insight-Token":token},body:JSON.stringify({tag:target,count:size}),cache:"no-store",signal:controller.signal},14000);
      if(controller.signal.aborted || token!==localStorage.getItem(INSIGHT_TOKEN_KEY))return;
      if(response.status===401||response.status===403){setError("INSIGHTのログイン状態を確認してください。");return;}
      if(!response.ok)throw Error("feed");
      const result=await response.json();
      if(controller.signal.aborted||token!==localStorage.getItem(INSIGHT_TOKEN_KEY))return;
      if(!result.ok||result.tag!==target||!Array.isArray(result.rows)||result.rows.length>size)throw Error("feed");
      const next:Row[]=[], seen=new Set<string>();
      for(const item of result.rows){
        const canonical=typeof item.url==="string"&&canonicalArticle(item.url);
        if(!canonical||canonical.key!==item.key||seen.has(item.key)||typeof item.title!=="string")continue;
        seen.add(item.key);
        const row={...canonical,title:item.title,author:typeof item.author==="string"?item.author:canonical.creator,thumbnail:typeof item.thumbnail==="string"&&item.thumbnail.startsWith("https://assets.st-note.com/production/uploads/images/")?item.thumbnail:"",publishedAt:item.publishedAt};
        next.push(row); metas.current.set(row.url,row);
      }
      setRows(next);setLabel("#"+target);setUpdated(format(result.checkedAt));
    } catch{if(!controller.signal.aborted)setError("noteの新着一覧を取得できませんでした。前の結果は残しています。");}
    finally{if(searchRef.current===controller)setBusy(false);}
  }
  function importUrls(e:FormEvent){
    e.preventDefault();
    const lines=urls.trim().split(/\s+/).filter(Boolean), list=lines.map(canonicalArticle);
    if(!lines.length||lines.length>limit||list.some(r=>!r)){setError("noteの記事URLを1〜50件入力してください。無効なURLがある場合は一覧を変更しません。");return;}
    searchRef.current?.abort();searchRef.current=null;setBusy(false);setError("");
    const seen=new Set<string>(), next:Row[]=[];
    for(const r of list){if(!r||seen.has(r.key))continue;seen.add(r.key);next.push(metas.current.get(r.url)||{...r,title:r.creator+" / "+r.key,author:"@"+r.creator});}
    setRows(next);setLabel("指定した記事");setUpdated("");
  }
  return <section className="insight-tag-panel" aria-labelledby="insight-tag-title" style={{padding:"14px",margin:"0 0 14px",border:"1px solid #43645a",borderRadius:14}}>
    <h2 id="insight-tag-title">#タグから記事を探す</h2>
    <form className="miu-tools" onSubmit={search}>
      <label>タグ <input value={tag} onChange={e=>setTag(e.target.value)} placeholder="#タイミー" required /></label>
      <label>件数 <input type="number" min={1} max={limit} value={count} onChange={e=>setCount(e.target.value)} style={{width:"5.5em"}} required /></label>
      <button type="submit" disabled={busy}>{busy?"取得中…":"新着を検索"}</button>
    </form>
    <details><summary>記事URLを直接指定</summary>
      <form onSubmit={importUrls} style={{display:"grid",gap:8,margin:"8px 0"}}>
        <label htmlFor="insight-tag-urls">記事URL（1行に1件）</label>
        <textarea id="insight-tag-urls" rows={3} value={urls} onChange={e=>setUrls(e.target.value)} />
        <button type="submit">指定した記事を表示</button>
      </form>
    </details>
    {error&&<p role="alert">{error}</p>}
    {label&&<p role="status">{label}　{rows.length}件{updated&&(" ・取得 "+updated)}{!rows.length&&" ・記事が見つかりませんでした"}</p>}
    <div className="insight-tag-grid" style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,240px),1fr))",gap:10}}> {rows.map(row=><article key={row.key} className="insight-tag-card" style={{minWidth:0,overflowWrap:"anywhere",padding:10,border:"1px solid #43645a",borderRadius:10}}>
      <a href={row.url} target="_blank" rel="noopener noreferrer">
        {row.thumbnail&&<img src={row.thumbnail} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" style={{width:"100%",aspectRatio:"128/67",objectFit:"contain"}}/>}
        <div><b>{row.title}</b><div>{row.author}{row.publishedAt&&(" ・"+format(row.publishedAt))}</div></div>
      </a>
      {showOwnerTools&&<OwnerNoteActions article={row.url} articleTitle={row.title} articleThumbnail={row.thumbnail}>記事の操作</OwnerNoteActions>}
    </article>)}</div>
  </section>;
}
