import {useEffect,useState} from "react";
const ENDPOINT="https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-algorithm-archive";
type Row={label:string;group:string;likes:number|null;tags:number|null;bodyChars:number|null;comments:number|null;linkedNotes:number|null;price:number|null;ageDays:number|null};
type Summary={topic:string;at:string;observed:number;articles:number;rows:Row[];surfaces:{kind:string;status:string;depth:number;referenceRank:number|null}[]};
type Item={name:string;summary:Summary};
const labels={likes:"スキ",comments:"コメント",tags:"タグ数",bodyChars:"公開本文文字数",linkedNotes:"本文内noteリンク数",price:"価格",ageDays:"公開後日数"} as const;
const fmt=(v:number|null)=>v===null?"未取得":v.toLocaleString("ja-JP",{maximumFractionDigits:1});
type LocalReport={files:number;peerCreators:number;peerArticles:number;observations:number;pairs:number;topics:{topic:string;top:{n:number;metrics:Record<string,{median:number|null;n:number}>};control:{n:number;metrics:Record<string,{median:number|null;n:number}>};ownBest:number|null;referenceBest:number|null}[];comparisons:{key:string;label:string;n:number;higher:number;ties:number;lower:number}[];repeat:{day:number}};
function localReport():LocalReport|null{try{const d=JSON.parse(localStorage.getItem("insight-algorithm-local-report:ss_yr:v1")||"null");return d&&Array.isArray(d.comparisons)&&Array.isArray(d.topics)&&d.files>0?d:null}catch{return null}}
function LocalResearchComparison(){
 const [d,setD]=useState(localReport),[topic,setTopic]=useState("");
 useEffect(()=>{const refresh=()=>setD(localReport());window.addEventListener("focus",refresh);window.addEventListener("storage",refresh);window.addEventListener("algorithm-research-updated",refresh);return()=>{window.removeEventListener("focus",refresh);window.removeEventListener("storage",refresh);window.removeEventListener("algorithm-research-updated",refresh)}},[]);
 if(!d)return <p>独立研究ツールを開くと、既存の観測を端末へ取り込み、自動で横断分析と記事メーカーへの反映を行います。</p>;
 const t=d.topics.find(x=>x.topic===topic)||d.topics[0];
 return <div className="alab-section"><h4>端末内・他者横断分析</h4><small>他者 {d.peerCreators}人・{d.peerArticles}記事 ／ {d.topics.length}テーマ ／ {d.observations}延べ観測</small><p>同じ掲載面・公開後日数が近い・無料有料区分一致：{d.pairs}組</p>
 {d.comparisons.map(m=><div key={m.key} className="alab-chart-row"><span>{m.label}</span><b>{m.higher}/{m.n}組</b><div className="alab-track"><i style={{width:(m.n?m.higher/m.n*100:0)+"%",background:"#648cf1"}}/></div></div>)}
 <small>上位側の値が比較側より大きい割合。因果関係・公式の採点比率ではありません。24時間以上の再観測 {d.repeat.day}件。</small>
 {t&&<><label>テーマ別比較<select value={t.topic} onChange={e=>setTopic(e.target.value)}>{d.topics.map(t=><option key={t.topic}>{t.topic}</option>)}</select></label><small>自記事抽出位置 {fmt(t.ownBest)} ／ 研究対象A {fmt(t.referenceBest)}</small><div className="alab-table-scroll"><table><thead><tr><th>中央値</th><th>上位 {t.top.n}件</th><th>比較 {t.control.n}件</th></tr></thead><tbody>{d.comparisons.map(m=><tr key={m.key}><th>{m.label}</th><td>{fmt(t.top.metrics[m.key]?.median??null)}</td><td>{fmt(t.control.metrics[m.key]?.median??null)}</td></tr>)}</tbody></table></div><small>テーマ別は年齢・価格未調整の記述比較です。</small></>}
 </div>
}
export function ArchiveComparison({token}:{token:string}){
 const [items,setItems]=useState<Item[]>([]),[selected,setSelected]=useState(""),[metric,setMetric]=useState<keyof typeof labels>("likes"),[state,setState]=useState("読み込み中"),[count,setCount]=useState(0),[bytes,setBytes]=useState(0);
 useEffect(()=>{const c=new AbortController();setItems([]);setState("読み込み中");void(async()=>{try{const r=await fetch(ENDPOINT,{method:"POST",headers:{"Content-Type":"application/json","X-Insight-Token":token},body:JSON.stringify({action:"status"}),cache:"no-store",signal:c.signal});const p=await r.json();if(!r.ok||!p.ok||!Array.isArray(p.latest))throw Error("取得失敗");if(c.signal.aborted)return;setItems(p.latest);setCount(p.files.length);setBytes(p.files.reduce((n:number,x:{bytes:number|null})=>n+(x.bytes||0),0));setSelected(p.latest[0]?.name||"");setState("");}catch{if(!c.signal.aborted)setState("圧縮観測の取得を確認できませんでした");}})();return()=>c.abort();},[token]);
 const s=items.find(x=>x.name===selected)?.summary,max=Math.max(1,...(s?.rows||[]).map(x=>x[metric]??0));
 return <section className="alab-section"><h4>全ジャンル研究・圧縮観測</h4><a href={import.meta.env.BASE_URL+"algorithm-research.html"}>研究資料の管理・追加（独立ツール）</a><LocalResearchComparison/>{state?<p>{state}</p>:<small>保存 {count}ファイル ／ {(bytes/1024).toFixed(1)} KB（記事数ではありません）</small>}
 {items.length>0&&<><label>観測テーマ<select value={selected} onChange={e=>setSelected(e.target.value)}>{items.map(x=><option value={x.name} key={x.name}>{x.summary.topic} ／ {new Date(x.summary.at).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo"})}</option>)}</select></label><label>指標<select value={metric} onChange={e=>setMetric(e.target.value as keyof typeof labels)}>{Object.entries(labels).map(([key,label])=><option value={key} key={key}>{label}</option>)}</select></label>{s&&<div className="alab-highlight"><small>{s.observed}/{s.articles}記事取得。抽出順は公式順位と断定しません。</small>{s.surfaces.map((x,i)=><p key={i}>{x.kind}：{x.status==="ok"?x.depth+"件"+(x.referenceRank!==null?" ／ 研究対象A "+x.referenceRank+"番目":""):"未取得・"+x.status}</p>)}{s.rows.map((x,i)=><div key={i} className="alab-chart-row"><span>{x.label}</span><b>{fmt(x[metric])}</b><div className="alab-track"><i style={{width:(x[metric]??0)/max*100+"%",background:x.group==="reference"?"#32ae8a":x.group==="own"?"#a77fe0":"#6a91c5"}}/></div></div>)}</div>}</>}
 </section>;
}
