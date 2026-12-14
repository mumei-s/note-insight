import {useState} from "react";
import {readSavedInsightView,writeSavedInsightView} from "./insight-saved-view";
type Cohort={n:number;daysN?:number;chars:number|null;days:number|null;digits:number|null;topic:number|null};
export type Wide={at:string;observed:number;total:number;official?:{at:string;status:string;terms:string[];cacheAgeSeconds?:number|null};selection?:{baseline:number;trend:number;availableTrend:number;totalTopics:number;rule:string};groups:{genre:string;keyword:string;ok:boolean;n:number;top:Cohort;control:Cohort}[]};
export type RankCheck={eligible:number;pairs:number;model:{wins:number;ties:number};likes:{wins:number;ties:number}};
const key="ssyr-panorama-v1";
export function recentWide(token:string){
 const list=readSavedInsightView<Wide[]>(key,{account:"ss_yr",token})?.value;
 return Array.isArray(list)?list.filter(w=>Array.isArray(w?.groups)&&w.observed>0&&Number.isFinite(Date.parse(w.at))):[];
}
export function keepWide(token:string,report:Wide){
 const prior=recentWide(token);
 if(!(report?.observed>0&&report.groups?.length))return prior;
 const list=[report,...prior.filter(w=>w.at!==report.at)].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)).slice(0,48);
 writeSavedInsightView(key,{account:"ss_yr",token},list);
 return list;
}
export const stamp=(date:string)=>new Date(date).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
export function Panorama({reports}:{reports:Wide[]}){
 const [at,setAt]=useState(""),[field,setField]=useState<"chars"|"days"|"digits"|"topic">("chars");
 const r=reports.find(x=>x.at===at)||reports[0];
 if(!r)return <p>横断観測の成功記録はまだありません。</p>;
 const rate=(g:Cohort)=>g[field]==null?"不足":field==="digits"||field==="topic"?Math.round(g[field]!*100/g.n)+"%":String(g[field]);
 return <section className="alab-section">
  <h4>noteの公開面を分野別に比較</h4>
  <div className="alab-form">
   <label>観測日時（日本時間）<select value={r.at} onChange={e=>setAt(e.target.value)}>{reports.map((x,i)=><option value={x.at} key={x.at}>{stamp(x.at)}{i===0?"（直近）":""}</option>)}</select></label>
   <label>比較する項目<select value={field} onChange={e=>setField(e.target.value as typeof field)}><option value="chars">タイトル字数の中央値</option><option value="days">公開後日数の中央値</option><option value="digits">数字を含む割合</option><option value="topic">テーマ語を含む割合</option></select></label>
  </div>
  <b>{r.observed} / {r.groups.length} 掲載面を取得 ・ 延べ {r.total}件</b>
  <div className="alab-record"><b>調査対象を選んだ理由</b><small>定点観測：{r.selection?.baseline??r.groups.filter(g=>g.genre!=="公式急上昇").length}面。分野ごとの比較を続けるための標本であり、人気ランキングではありません。</small><small>端末の保存観測：{new Set(reports.flatMap(x=>x.groups.filter(g=>g.ok&&g.genre!=="公式急上昇").map(g=>g.keyword))).size}テーマを確認済み{r.selection?" ／ 設定"+r.selection.totalTopics+"テーマ":""}。同一テーマは重複除外。</small><small>公式急上昇：{r.official?.status==="observed"?stamp(r.official.at)+" JST ／ "+r.official.terms.join(" ／ "):"今回の取得未確認・旧観測には含まれません"}</small>{r.selection&&<small>急上昇の追加比較 {r.selection.trend}面（取得できた候補 {r.selection.availableTrend}件から定点と重複しない最大5面）</small>}</div>
  <div className="alab-record"><b>人気と今後の伸びの見方</b><small>掲載順は露出の代替指標。人気は公開スキ・コメント等、伸びは同一記事の時系列増分で評価する必要があります。</small><small>新着性・季節・開催中の企画は先読み候補。時系列未取得のものを急上昇率や予測確率として表示しません。制作時は関連面の公開反応を別途確認します。</small></div>
  <div className="aw-grid"><b>テーマ</b><b>1〜8番</b><b>16〜23番</b>
   {r.groups.map(g=><div className="aw-group" key={g.genre+":"+g.keyword}>
    <span>{g.keyword}<small>{g.genre}</small></span>
    {[g.top,g.control].map((c,i)=><span key={i}>{g.ok?rate(c):"未取得"}<small>{g.ok?(field==="days"?(c.daysN==null?"件数不明":c.daysN+"件"):c.n+"件"):"—"}</small></span>)}
   </div>)}
  </div>
  <small>定点観測は各分野で6時間ごとに対象を交代し、公式急上昇面とは区別します。公開ページで見つけた順に、同じ面の投稿者は1人1記事。無料と有料を含み、取得値が3件未満なら比較を保留します。表示順と公式の推薦スコアは区別してください。</small>
 </section>;
}
