import { useState } from "react";
import type { Snapshot, Feature } from "./algorithm-lab-diagnosis";
import { pairedGrowth } from "./algorithm-lab-growth";
import { median } from "./algorithm-lab-diagnosis";
type Run={slot:number;at:string;snapshot:Snapshot};
type Metric="likes"|"comments"|"titleChars"|"bodyChars"|"headings"|"tags";
const labels:Record<Metric,string>={likes:"公開スキ数",comments:"公開コメント数",titleChars:"タイトル文字数",bodyChars:"公開本文文字数",headings:"見出し数",tags:"タグ数"};
const groups=[["top","上位抽出群","#32ae8a"],["own","自分の記事","#648cf1"],["control","下位抽出群","#a3a3a3"]] as const;
function value(x:Feature,k:Metric){return k==="tags"?x.tags===null?null:x.tags.length:x[k];}
function group(s:Snapshot,g:string){return g==="own"?s.own:s.benchmark.filter(x=>x.group===g);}
const fmt=(v:number|null)=>v===null?"未取得":v.toLocaleString("ja-JP",{maximumFractionDigits:1});
export function AlgorithmLabChart({runs}:{runs:Run[]}){
 const [metric,setMetric]=useState<Metric>("likes"),[growthMetric,setGrowthMetric]=useState<"likes"|"comments">("likes");
 const s=runs[0]?.snapshot;
 if(!s)return <p>研究データ取得後、グラフを表示します。</p>;
 const bars=groups.map(([id,label,color])=>{const rows=group(s,id),v=rows.map(a=>value(a,metric)),n=v.filter(x=>x!==null).length;return {id,label,color,n,total:rows.length,v:n>=3?median(v):null};});
 const max=Math.max(1,...bars.map(x=>x.v??0));
 const ordered=[...runs].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
 const pairs=ordered.slice(1).map((r,i)=>({at:r.at,prev:ordered[i].at,values:groups.map(([id,label,color])=>({id,label,color,...pairedGrowth(ordered[i].snapshot,r.snapshot,id,growthMetric)}))}));
 const graphMax=Math.max(1,...pairs.flatMap(p=>p.values.map(v=>Math.abs(v.value??0))));
 const date=(v:string)=>new Date(v).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
 const ref=s.benchmark.find(a=>a.group==="reference"),count=s.surfaces.filter(x=>x.ok).length;
 const coverage=groups.map(([id,label,color])=>{const a=group(s,id);const rates=a.flatMap(x=>{const keys=s.surfaces.filter(k=>k.ok&&Object.prototype.hasOwnProperty.call(x.positions,k.keyword));return keys.length?[keys.filter(k=>typeof x.positions[k.keyword]==="number").length/keys.length*100]:[]});return {label,color,n:rates.length,v:rates.length>=3?median(rates):null};});
 return <section className="alab-section"><h4>記事の比較グラフ</h4><small>取得した記事群の実測値。note全体の統計や公式推薦スコアではありません。</small>
 <div className="alab-highlight"><b>データ取得状況</b>{(["likes","comments","tags","bodyChars","headings"] as Metric[]).map(k=>{const a=[...s.own,...s.benchmark],n=a.filter(x=>value(x,k)!==null).length;return <div className="alab-chart-row" key={k}><span>{labels[k]}</span><b>{n}/{a.length}件</b><div className="alab-track"><i style={{width:(a.length?n/a.length*100:0)+"%",background:"#32ae8a"}}/></div></div>})}</div><div className="alab-highlight"><b>現在の実績（中央値）</b><label>指標<select value={metric} onChange={e=>setMetric(e.target.value as Metric)}>{Object.entries(labels).map(([k,l])=><option value={k} key={k}>{l}</option>)}</select></label>
 {bars.map(b=><div key={b.id} className="alab-chart-row"><span>{b.label}</span><b>{fmt(b.v)} <small>{b.n}/{b.total}件</small></b><div className="alab-track"><i style={{width:b.v===null?"0%":(b.v/max*100)+"%",background:b.color}}/></div></div>)}
 <small>3件未満は中央値を表示しません。累計スキ数は公開からの日数が異なるため、伸び率とは別です。</small></div>
 <div className="alab-highlight"><b>掲載面の確認割合（記事別の中央値）</b>{coverage.map(b=><div className="alab-chart-row" key={b.label}><span>{b.label}</span><b>{b.v===null?"未取得":fmt(b.v)+"%"} <small>{b.n}件</small></b><div className="alab-track"><i style={{width:(b.v??0)+"%",background:b.color}}/></div></div>)}<small>研究対象A：{ref?s.surfaces.filter(x=>x.ok&&typeof ref.positions[x.keyword]==="number").length:"未取得"} / {count}取得面。掲載面は観測対象キーワードに限ります。</small></div>
 <div className="alab-highlight"><b>伸び方の推移（同じ記事の1日あたり増減）</b><label>指標<select value={growthMetric} onChange={e=>setGrowthMetric(e.target.value as "likes"|"comments")}><option value="likes">スキの増減</option><option value="comments">コメントの増減</option></select></label>
 {!pairs.length?<p>観測はまだ1回です。2回目以降、同じ記事の増減を比較します。</p>:pairs.slice(-8).map(p=><div key={p.at} className="alab-period"><small>{date(p.prev)} → {date(p.at)}</small>{p.values.map(v=><div key={v.id} className="alab-chart-row"><span>{v.label}</span><b>{v.value===null?"未取得":(v.value>0?"+":"")+fmt(v.value)} <small>{v.n}件</small></b><div className="alab-diverge"><i style={{left:v.value!==null&&v.value<0?(50-Math.abs(v.value)/graphMax*50)+"%":"50%",width:(v.value===null?0:Math.abs(v.value)/graphMax*50)+"%",background:v.color}}/></div></div>)}</div>)}
 <small>前後両方で反応数を取得できた同一記事のみ。群の入れ替わりによる単純な中央値差を伸びとみなしません。マイナスもそのまま表示。</small></div>
 <div className="alab-highlight"><b>自分の記事別の実績</b><small>最新の自記事サンプルのみ。値が確認できた記事を表示。</small>{s.own.slice().sort((a,b)=>(b.likes??-1)-(a.likes??-1)).map(a=>{const mx=Math.max(1,...s.own.map(x=>x.likes??0));const old=ordered.length>1?ordered[ordered.length-2].snapshot.own.find(x=>x.id===a.id):null;const change=old&&old.likes!==null&&a.likes!==null&&Date.parse(a.metadataAt||"")>Date.parse(old.metadataAt||"")?a.likes-old.likes:null;return <div key={a.id} className="alab-chart-row"><span>{a.title||"自記事"}</span><b>{fmt(a.likes)}<small>　前回差 {change===null?"未取得":(change>0?"+":"")+fmt(change)}</small></b><div className="alab-track"><i style={{width:(a.likes===null?0:a.likes/mx*100)+"%",background:"#648cf1"}}/></div></div>})}</div>
 </section>;
}
