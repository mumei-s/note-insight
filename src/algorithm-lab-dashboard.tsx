import {useEffect,useState} from "react";
import {compareImpact} from "../supabase/functions/insight-algorithm-research/papers";
import {ImpactView} from "./algorithm-lab-impact";
type Row={id:string;title:string;impressions:number|null;views:number|null;likes:number|null;comments:number|null};
type Data={at:string;savedAt:string;start:string;end:string;articleCount:number;totals:{impressions:number|null;views:number|null;likes:number|null};rows:Row[];daily:{date:string;impressions:number|null;views:number|null;likes:number|null}[];traffic:{source:string;pv:number}[];limits:string};
const fmt=(n:number|null|undefined)=>n==null?"未取得":n.toLocaleString("ja-JP");
const labels={impressions:"インプレッション",views:"PV",likes:"期間スキ"} as const;
export function DashboardResearch({token}:{token:string}){
 const [d,setD]=useState<Data|null>(null),[metric,setMetric]=useState<keyof typeof labels>("impressions"),[status,setStatus]=useState("公式データ取得中");
 useEffect(()=>{const controller=new AbortController();setD(null);void(async()=>{try{const r=await fetch("https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-algorithm-research",{method:"POST",headers:{"Content-Type":"application/json","X-Insight-Token":token},body:JSON.stringify({action:"dashboard-evidence"}),cache:"no-store",signal:controller.signal});const p=await r.json();if(!r.ok||!p.ok)throw Error("取得失敗");if(!controller.signal.aborted){setD(p.dashboard);setStatus(p.dashboard?"":"確認済みデータなし");}}catch{if(!controller.signal.aborted)setStatus("公式データ未取得");}})();return()=>controller.abort();},[token]);
 const sorted=d?[...d.rows].filter(x=>x[metric]!==null).sort((a,b)=>(b[metric]??0)-(a[metric]??0)).slice(0,10):[],max=Math.max(1,...sorted.map(x=>x[metric]??0));
 const days=(d?.daily||[]).filter(x=>x.date<d!.end&&x[metric]!==null),peak=Math.max(1,...days.map(x=>x[metric]??0));
 return <section className="alab-section"><h4>本人公式ダッシュボード・露出研究</h4>{!d?<p>{status}</p>:<>
 <small>{d.start}〜{d.end} ／ 公式取得 {new Date(d.at).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo"})} ／ {fmt(d.articleCount)}記事</small>
 <div className="alab-kpis"><b>表示 {fmt(d.totals.impressions)}</b><b>PV {fmt(d.totals.views)}</b><b>スキ {fmt(d.totals.likes)}</b></div>
 <ImpactView data={compareImpact(d)}/>
 <label>指標<select value={metric} onChange={e=>setMetric(e.target.value as keyof typeof labels)}>{Object.entries(labels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
 <h4>アカウント日別推移</h4><div style={{display:"flex",height:90,alignItems:"end",gap:2}}>{days.map(x=><div key={x.date} title={x.date+" "+fmt(x[metric])} style={{flex:1,minWidth:0,height:Math.max(1,(x[metric]??0)/peak*100)+"%",background:"#648cf1"}}/>)}</div><small>{days[0]?.date}〜{days.at(-1)?.date}（期間最終日の途中値は除外）</small>
 <h4>自記事上位10件・{labels[metric]}</h4>{sorted.map(x=><div key={x.id} className="alab-record"><b>{x.title}</b><small>表示 {fmt(x.impressions)} ／ PV {fmt(x.views)} ／ 期間スキ {fmt(x.likes)}</small><div style={{height:8,background:"#87959a33"}}><div style={{height:8,width:(x[metric]??0)/max*100+"%",background:"#648cf1"}}/></div></div>)}
 <details><summary>アカウント全体のPV流入元</summary>{d.traffic.map((x,i)=><p key={i}>{x.source}：{fmt(x.pv)} PV</p>)}</details><small>{d.limits}</small>
 </>}</section>
}
