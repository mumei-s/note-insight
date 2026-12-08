import {useEffect,useState,useRef} from "react";
import type {RankEvidence} from "./algorithm-knowledge-model";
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

export function RankResearch(){
 const [data,setData]=useState<RankEvidence|null>(null),[trial,setTrial]=useState<RankEvidence|null>(null),[status,setStatus]=useState("端末観測を確認中"),[topic,setTopic]=useState("");
 const [c,setC]=useState("0.2"),[h,setH]=useState("5"),[d,setD]=useState("0.9"),[running,setRunning]=useState(false);
 const seq=useRef(0);
 async function read(parameters?:{commentWeight:number;ratingWeight:number;decay:number}){
  const id=++seq.current;setRunning(true);
  try{
   const url=new URL("algorithm-research-local.mjs",new URL(import.meta.env.BASE_URL,location.origin)).href;
   const module=await import(/* @vite-ignore */ url);
   const result=await module.readLocalRankEvidence("",null,parameters);
   if(id!==seq.current)return;
   if(parameters)setTrial(result);else{setData(result);setTrial(null);}
   setStatus(result?"":"端末内の観測資料がありません。研究資料の管理・追加から取り込んでください。");
  }catch{if(id===seq.current)setStatus("順位計算用の端末観測を読み込めませんでした。既存資料は変更していません。");}
  finally{if(id===seq.current)setRunning(false)}
 }
 useEffect(()=>{const refresh=()=>{void read()};refresh();window.addEventListener("algorithm-research-updated",refresh);window.addEventListener("storage",refresh);window.addEventListener("focus",refresh);return()=>{seq.current++;window.removeEventListener("algorithm-research-updated",refresh);window.removeEventListener("storage",refresh);window.removeEventListener("focus",refresh)}},[]);
 const current=trial||data,selected=current?.byTopic?.find(x=>x.topic===topic);
 const groups=current?[["無料記事・全テーマ",current.free],["無料記事・公開後日数を合わせた比較",current.freeMatched],["有料記事・高評価取得済み",current.paid],["無料／有料混在",current.mixed],...(selected?[[selected.topic+"・無料",selected.free],[selected.topic+"・有料",selected.paid],[selected.topic+"・混在",selected.mixed]]:[])]:[];
 const valid=[c,h,d].every(x=>x.trim()!==""&&Number.isFinite(Number(x))&&Number(x)>=0)&&Number(c)<=100&&Number(h)<=100&&Number(d)<=5;
 return <section className="alab-section" aria-label="暫定順位モデルの検証">
  <h4>暫定順位モデルの検証</h4>
  <p><b>記事メーカー採用式</b><br/>S = (スキ + 0.2 × コメント) × (1 + 0.05 × 高評価) ÷ (1 + 公開後日数)^0.9</p>
  <small>無料記事は高評価補正1倍。有料で高評価未取得は計算不能。4記事の順序に合わせた仮説で、公式式ではありません。</small>
  <div className="alab-form"><label>コメント係数<input type="number" min="0" max="100" step="0.1" value={c} onChange={e=>setC(e.target.value)}/></label><label>高評価補正（1件あたり％）<input type="number" min="0" max="100" step="0.1" value={h} onChange={e=>setH(e.target.value)}/></label><label>時間減衰<input type="number" min="0" max="5" step="0.05" value={d} onChange={e=>setD(e.target.value)}/></label></div>
  <div className="alab-tabs"><button disabled={running||!valid} onClick={()=>void read({commentWeight:Number(c),ratingWeight:Number(h)/100,decay:Number(d)})}>試算する</button><button disabled={running} onClick={()=>{setC("0.2");setH("5");setD("0.9");void read()}}>採用式に戻す・再集計</button></div>
  <small>試算は研究画面だけに適用。記事メーカーの採用係数は自動変更しません。</small>
  {status&&<p role="status">{status}</p>}
  {current&&<><small>観測最終 {current.at?new Date(current.at).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo"}):"未取得"} JST ／ {trial?"試算":"採用式"}：コメント {current.coefficients.commentWeight}・高評価 {(current.coefficients.ratingWeight*100).toFixed(1)}％・時間 {current.coefficients.decay}</small>
  <p>他者の無料 {current.freeArticles}記事 ／ 有料 {current.paidArticles}記事（高評価未取得 {current.paidRatingsMissing}記事）</p>
  <label>テーマ別検証<select value={topic} onChange={e=>setTopic(e.target.value)}><option value="">全体</option>{current.byTopic?.map(x=><option key={x.topic}>{x.topic}</option>)}</select></label>
  <div className="alab-table-scroll"><table><thead><tr><th>比較対象</th><th>暫定式 一致／組数</th><th>スキのみ 一致／組数</th></tr></thead><tbody>{groups.map(([label,value])=>{const x=value as RankEvidence["free"]|undefined;return <tr key={String(label)}><th>{String(label)}</th><td>{x?.n?x.modelWins+"/"+x.n+"（"+(100*x.modelWins/x.n).toFixed(1)+"%）":"未検証"}</td><td>{x?.n?x.likesWins+"/"+x.n+"（"+(100*x.likesWins/x.n).toFixed(1)+"%）":"未検証"}</td></tr>})}</tbody></table></div>
  <small>最新の各面内の他者記事ペア。同値は一致に含めません。抽出順の再現であり、初期露出・因果・将来の順位は保証しません。テーマをまたぐ同じ記事は別観測です。</small></>}
 </section>
}

export function ArchiveComparison({token}:{token:string}){
 const [items,setItems]=useState<Item[]>([]),[selected,setSelected]=useState(""),[metric,setMetric]=useState<keyof typeof labels>("likes"),[state,setState]=useState("読み込み中"),[count,setCount]=useState(0),[bytes,setBytes]=useState(0);
 useEffect(()=>{const c=new AbortController();setItems([]);setState("読み込み中");void(async()=>{try{const r=await fetch(ENDPOINT,{method:"POST",headers:{"Content-Type":"application/json","X-Insight-Token":token},body:JSON.stringify({action:"status"}),cache:"no-store",signal:c.signal});const p=await r.json();if(!r.ok||!p.ok||!Array.isArray(p.latest))throw Error("取得失敗");if(c.signal.aborted)return;setItems(p.latest);setCount(p.files.length);setBytes(p.files.reduce((n:number,x:{bytes:number|null})=>n+(x.bytes||0),0));setSelected(p.latest[0]?.name||"");setState("");}catch{if(!c.signal.aborted)setState("圧縮観測の取得を確認できませんでした");}})();return()=>c.abort();},[token]);
 const s=items.find(x=>x.name===selected)?.summary,max=Math.max(1,...(s?.rows||[]).map(x=>x[metric]??0));
 return <section className="alab-section"><h4>全ジャンル研究・圧縮観測</h4><RankResearch/><a href={import.meta.env.BASE_URL+"algorithm-research.html"}>研究資料の管理・追加（独立ツール）</a><LocalResearchComparison/>{state?<p>{state}</p>:<small>保存 {count}ファイル ／ {(bytes/1024).toFixed(1)} KB（記事数ではありません）</small>}
 {items.length>0&&<><label>観測テーマ<select value={selected} onChange={e=>setSelected(e.target.value)}>{items.map(x=><option value={x.name} key={x.name}>{x.summary.topic} ／ {new Date(x.summary.at).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo"})}</option>)}</select></label><label>指標<select value={metric} onChange={e=>setMetric(e.target.value as keyof typeof labels)}>{Object.entries(labels).map(([key,label])=><option value={key} key={key}>{label}</option>)}</select></label>{s&&<div className="alab-highlight"><small>{s.observed}/{s.articles}記事取得。抽出順は公式順位と断定しません。</small>{s.surfaces.map((x,i)=><p key={i}>{x.kind}：{x.status==="ok"?x.depth+"件"+(x.referenceRank!==null?" ／ 研究対象A "+x.referenceRank+"番目":""):"未取得・"+x.status}</p>)}{s.rows.map((x,i)=><div key={i} className="alab-chart-row"><span>{x.label}</span><b>{fmt(x[metric])}</b><div className="alab-track"><i style={{width:(x[metric]??0)/max*100+"%",background:x.group==="reference"?"#32ae8a":x.group==="own"?"#a77fe0":"#6a91c5"}}/></div></div>)}</div>}</>}
 </section>;
}
