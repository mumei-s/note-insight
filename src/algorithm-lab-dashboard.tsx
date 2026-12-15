import {useEffect,useState} from "react";
import {compareImpact} from "../supabase/functions/insight-algorithm-research/papers";
import {ImpactView} from "./algorithm-lab-impact";
type Row={id:string;title:string;impressions:number|null;views:number|null;likes:number|null;comments:number|null};
type Point={date:string;impressions:number|null;views:number|null;likes:number|null};
type Bucket=Omit<Point,'date'>&{startDate:string;endDate:string;granularity:string};
type Data={periodType?:string;annualHistory?:{at:string;savedAt:string;start:string;end:string;rows:Bucket[]}|null;charts?:Bucket[];dailyHistory?:{at:string;savedAt:string;start:string;end:string;rows:Point[]}|null;at:string;savedAt:string;start:string;end:string;articleCount:number;totals:{impressions:number|null;views:number|null;likes:number|null};rows:Row[];daily:{date:string;impressions:number|null;views:number|null;likes:number|null}[];traffic:{source:string;pv:number}[];limits:string};
const fmt=(n:number|null|undefined)=>n==null?"未取得":n.toLocaleString("ja-JP");
const labels={impressions:"インプレッション",views:"PV",likes:"期間スキ"} as const;
export function DashboardResearch({token}:{token:string}){
 const [d,setD]=useState<Data|null>(null),[metric,setMetric]=useState<keyof typeof labels>("impressions"),[status,setStatus]=useState("公式データ取得中");
 useEffect(()=>{const controller=new AbortController();setD(null);void(async()=>{try{const r=await fetch("https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-algorithm-research",{method:"POST",headers:{"Content-Type":"application/json","X-Insight-Token":token},body:JSON.stringify({action:"dashboard-evidence"}),cache:"no-store",signal:controller.signal});const p=await r.json();if(!r.ok||!p.ok)throw Error("取得失敗");if(!controller.signal.aborted){setD(p.dashboard);setStatus(p.dashboard?"":"確認済みデータなし");}}catch{if(!controller.signal.aborted)setStatus("公式データ未取得");}})();return()=>controller.abort();},[token]);
 const sorted=d?[...d.rows].filter(x=>x[metric]!==null).sort((a,b)=>(b[metric]??0)-(a[metric]??0)).slice(0,10):[],max=Math.max(1,...sorted.map(x=>x[metric]??0));
 const history=d?.dailyHistory;
 const days=(history?.rows??d?.daily??[]).filter(x=>x[metric]!==null),peak=Math.max(1,...days.map(x=>x[metric]??0));
 const annual=d?.annualHistory;
 const buckets=(annual?.rows??d?.charts??[]).filter(x=>x.granularity!=="DAY"&&x[metric]!==null),bucketPeak=Math.max(1,...buckets.map(x=>x[metric]??0));
 const shortRead=()=>{const url=new URL("dashboard-setup.html",new URL(import.meta.env.BASE_URL,location.origin));url.searchParams.set("account","ss_yr");url.searchParams.set("period","month");url.searchParams.set("auto","1");url.searchParams.set("return",location.href);location.assign(url.href);};
 const stamp=(at:string)=>new Date(at).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo"});
 return <section className="alab-section"><h4>本人公式ダッシュボード・露出研究</h4>{!d?<p>{status}</p>:<>
 <small>{d.start}〜{d.end} ／ 公式取得 {new Date(d.at).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo"})} ／ {fmt(d.articleCount)}記事</small>
 <div className="alab-kpis"><b>表示 {fmt(d.totals.impressions)}</b><b>PV {fmt(d.totals.views)}</b><b>スキ {fmt(d.totals.likes)}</b></div>
 <ImpactView data={compareImpact(d)}/>
 <label>指標<select value={metric} onChange={e=>setMetric(e.target.value as keyof typeof labels)}>{Object.entries(labels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
 {buckets.length>0&&<><h4>{annual?"過去365日":"長期推移"}（公式の集計区間）</h4>{annual&&<small>{annual.start}〜{annual.end} ／ 公式 {stamp(annual.at)} ／ 保存 {stamp(annual.savedAt)}</small>}<div style={{display:"flex",height:90,alignItems:"end",gap:2}}>{buckets.map(x=><div key={x.granularity+x.startDate+x.endDate} title={x.startDate+"〜"+x.endDate+" "+fmt(x[metric])} style={{flex:1,minWidth:0,height:Math.max(1,(x[metric]??0)/bucketPeak*100)+"%",background:"#648cf1"}}/>)}</div><small>{buckets[0].startDate}〜{buckets.at(-1)?.endDate}／月・週等の公式集計。最終区間は途中値の場合あり。日別に換算しません。</small></>}
 <h4>アカウント日別推移</h4>
 {days.length>0?<><small>別期間の保存観測：{stamp(history?.at??d.at)} 公式集計 ／ 保存 {stamp(history?.savedAt??d.savedAt)} ／ {days.length}日</small><div style={{display:"flex",height:90,alignItems:"end",gap:2}}>{days.map(x=><div key={x.date} title={x.date+" "+fmt(x[metric])} style={{flex:1,minWidth:0,height:Math.max(1,(x[metric]??0)/peak*100)+"%",background:"#648cf1"}}/>)}</div><small>{days[0]?.date}〜{days.at(-1)?.date}（途中集計・未来日を除外）</small></>:<p>日別データ未取得。月別から推定しません。</p>}
 <button onClick={shortRead}>公式の過去28日間を読み込む</button>
 <h4>自記事上位10件・{labels[metric]}</h4>{sorted.map(x=><div key={x.id} className="alab-record"><b>{x.title}</b><small>表示 {fmt(x.impressions)} ／ PV {fmt(x.views)} ／ 期間スキ {fmt(x.likes)}</small><div style={{height:8,background:"#87959a33"}}><div style={{height:8,width:(x[metric]??0)/max*100+"%",background:"#648cf1"}}/></div></div>)}
 <details><summary>アカウント全体のPV流入元</summary>{d.traffic.map((x,i)=><p key={i}>{x.source}：{fmt(x.pv)} PV</p>)}</details><small>{d.limits}</small>
 </>}</section>
}
