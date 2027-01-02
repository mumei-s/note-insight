import {GENRES,publicDraft,isNarrativeTopic,type StudioMode} from "./algorithm-lab-studio";
import {stamp} from "./algorithm-lab-panorama";
import type {Access} from "./algorithm-knowledge-model";
import type {Prepared} from "./algorithm-article-studio";
import type {Brief} from "./algorithm-lab-editor";
import type {Impact,Papers} from "../supabase/functions/insight-algorithm-research/papers";

export type Research={last?:Papers;pending?:boolean;failed?:boolean;empty?:Papers};
const number=(n:number|null)=>n==null?"未確認":n.toLocaleString("ja-JP",{maximumFractionDigits:2});
const percent=(n:number|null)=>n==null?"未確認":number(n)+"%";
const fold=(s:string)=>s.normalize("NFKC").toLowerCase().trim();
const contains=(s:string,k:string)=>!!k&&fold(s).includes(fold(k));
// Deliberately retain no author identifiers, article text or article-level links.
// These are reports with differing populations, not independent experimental replications.
const reviewed=[
 ["タグ","287記事の比較。タグあり150記事となし137記事で累積PV中央値は37.5と21。記事の内容や時期も違う。"],
 ["タグ","別々の3記事でタグを変更。最も閲覧された記事も88ビューで購入0件。購入は別に記録する。"],
 ["タグ","13記事の運用記録。タグ変更前後で累積表示は163から691へ。時間経過と投稿増の影響を切り離せない。"],
 ["表示・PV","28日で26本を投稿した事例。期間の表示6,866回、PV223回。表示が多い記事でも読まれる割合に差がある。"],
 ["表示・PV","24本の記録。全体で表示3,348回、閲覧332回。記事ごとの表示と閲覧を分けて点検する。"],
 ["表示・PV","5日間の経過を追った事例。最終日の表示154回とPV8回は、その日に表示された人を追跡した結果ではない。"],
 ["タイトル","225記事で題名を分類した報告。具体的な不具合や解決に触れた群は10本。読者の困りごとを題名に出す案を試す。"]
];
const synthesis="noteの数値報告7件を確認（2026年12月14日）。タグ比較3件は内容や経過時間が揃わないため、数を増やすより無料本文と一致するものを選ぶ。表示・閲覧の報告3件から両者を別に記録。タイトル分類1件から読者の具体的な困りごとを題名に使う案を検討。閲覧と購入を別に測る。";
function autoSummary(p:Papers){
 return stamp(p.at)+" JST「"+p.topic+"」一覧"+p.screened+"件、本文"+p.read+"/"+p.attempted+"件、数値記載"+p.numeric+"件。期間表現"+p.period+"件、表示と閲覧の両方"+p.paired+"件。タグ"+p.tags+"件、タイトル・導入"+p.titles+"件、表示"+p.exposure+"件（重複あり）。";
}
export function Reports({data={},savedOnly=false}:{data?:Research;savedOnly?:boolean}){
 const p=data.last;
 return <details className="alab-drawer"><summary>noteの検証記事　確認済み {reviewed.length}件{p?" ／ 自動抽出 "+p.numeric+"件":""}</summary>
  <p>{synthesis}</p>
  <small>9件を読み、数値を確認できた7件を主題別に整理。期間、母数、ビューの定義が異なるため、割合の平均は出していません。</small>
  {["タグ","表示・PV","タイトル"].map(label=><details key={label}><summary>{label}の事例</summary>
   {reviewed.filter(x=>x[0]===label).map(([,t])=><p key={t}>{t}</p>)}</details>)}
  <h4>公開本文の自動集計</h4>
  {data.pending&&<small>公開記事を確認中。原稿はそのまま作成できます。</small>}
  {data.failed&&<small>今回の更新は未完了です。前回分があれば残します。</small>}
  {data.empty&&<small>{autoSummary(data.empty)} 該当する数値を確認できませんでした。</small>}
  {p?<p>{data.failed||data.empty?"前回分　":""}{autoSummary(p)}</p>:!data.pending&&!data.empty&&<small>数値を含む自動抽出分は未取得です。</small>}
  {savedOnly?<small>ここでは保存済みの調査だけを表示します。</small>:<small>この端末で研究か記事作成を開くと原則1日1回、7テーマのうち1面を順番に調べます。検証に関する題名から本人を除き1人1本、公開本文を最大3本確認。数値や語の出現を数え、効果の判定や確認済み事例との合算はしません。</small>}
 </details>;
}
export function Method(){
 return <details className="alab-drawer"><summary>集計方法と精度の見方</summary>
  <h4>どの記事を比べたか</h4>
  <p>公開ページの抽出順で1〜8番と16〜23番を比較。各面で本人を除き、同じ投稿者は最初の1本まで。分野横断は8分野から6時間ごとにテーマを交代し、無料・有料を含めて集計します。note全件を表す標本ではありません。</p>
  <h4>何を「一致」と数えるか</h4>
  <p>同テーマで価格0円を確認でき、公開日の差が3日か古い方の経過日数の25%の大きい方以内の組を比較。先に表示された方の点が高ければ1組一致。同点は別に数え、分母は比較できた全組です。</p>
  <p>過去比較用の旧式の暫定点 ＝（スキ ＋ 0.2 × コメント）÷（1 ＋ 経過日数）の0.9乗。スキだけの判定と比べます。同じ記事を含む組があり、過去の並びへの一致率から次の掲載確率や売上は予測できません。</p>
  <small>同テーマの本文調査は各群の先頭3本まで。項目ごとに欠損を除外し、中央値は3件以上で表示。公式の重みや読者ごとの表示順は不明です。</small>
 </details>;
}
export function impactLines(d?:Impact|null){
 if(!d)return ["本人の確定した期間データは未取得。表示やPVの不足は判定しません。"];
 const s=d.selected;
 return [
  d.start+"〜"+d.end+" ／ "+stamp(d.at)+" JST 取得"+(Date.now()-Date.parse(d.at)>172800000?"・保存分（取得から48時間以上）":""),
  "全"+number(d.total)+"件・記事を特定 "+d.identified+"件。"+(d.byTopic?"題名にテーマ語を含む":"本人の全分野を参考にした")+"比較 "+d.base+"件。",
  "表示の中央値 "+number(d.imp.value)+"（"+d.imp.n+"件） ／ PV÷表示の中央値 "+percent(d.rate.value)+"（"+d.rate.n+"件）",
  ...(s?["選択記事　表示 "+number(s.impressions)+" ／ PV "+number(s.views)+" ／ PV÷表示 "+percent(s.rate)]:[])
 ];
}
export function ImpactView({data}:{data?:Impact|null}){
 return <div className="alab-record"><b>本人の表示と閲覧</b>{impactLines(data).map(x=><small key={x}>{x}</small>)}
 {data&&<details><summary>比較に使ったデータと欠損</summary><p>同じ期間内で記事IDを重複除外し、選択記事は比較から外します。題名にテーマ語を含む記事で表示を確認できたものが3件未満なら全分野を参考にします。期間中の掲載日数の差は未調整です。</p>
 <p>表示が正でPVが確認できた記事ごとにPV÷表示を計算。どちらかが未確認の行、未取得と区別できないゼロは除きます。表示から直接開いた人を追跡できないため、クリック率とは区別します。値が少ない場合は偏りが残ります。</p>
 {Date.now()-Date.parse(data.at)>172800000&&<small>直近の記事を確認するには、本人のnoteダッシュボードで対象期間を開き、連携後にもう一度観測してください。</small>}</details>}</div>;
}
function publicText(value:string){
 return publicDraft(value).normalize("NFKC").replace(/https?:\/\/\S+|\$\$[\s\S]*?\$\$|【[^】]*】|(?:^|\s)[#@][^\s#@]+/gu," ").trim();
}
export function relevantTerms(value:string){
 const cleaned=publicText(value);
 return Object.values(GENRES).flat().filter(k=>contains(cleaned,k)).slice(0,8);
}
// Two independent comparisons: reaction growth over time, then placement in
// a saved topic list. Neither requires finding an article by the editor.
export function peerComparison(r:Prepared,access=r.boundary?.intent){
 const g=r.peerGrowth;
 const growth=g?.status==="ok"&&g.freshness==="current"&&g.topic===r.keyword&&g.access!=="unknown"&&g.access===access&&
  g.pairs>=3&&g.top&&g.control&&Math.min(g.top.n,g.control.n)>=3?g:null;
 const samples=[r.report,r.archive].filter(x=>x&&x.keyword===r.keyword);
 const matched=samples.find(x=>x&&Math.min(x.top?.n,x.control?.n)>=3)??samples[0]??null;
 const enough=!!matched&&Math.min(matched.top?.n,matched.control?.n)>=3;
 return {growth,matched,enough};
}
// A topic link, an anonymous article observed on a surface and a measured
// increase in reactions are different evidence. None of these measures PV.
export function categoryPath(source:string){
 const match=/^(?:https:\/\/note\.com)?\/(?:category|categories)\/([a-z0-9_-]+)\/?(?:[?#].*)?$/i.exec(source||"");
 return match?.[1].toLowerCase()||"";
}
export function reviewTerms(input:string){
 const tags=new Map<string,string>();
 for(const term of input.normalize("NFKC").replace(/https?:\/\/\S+|@\S+/gi," ").split(/[\s,、#]+/)){
  if(/^[\p{L}\p{N}ー_]{2,35}$/u.test(term)&&!/^n[a-f0-9]{12}$/i.test(term)&&!tags.has(fold(term)))tags.set(fold(term),term);
  if(tags.size>=30)break;
 }
 return [...tags.values()];
}
export function placementSummary(rows:Prepared["peerPlacements"],term:string,now=Date.now()){
 const bySlot=new Map<string,Set<string>>(),home=new Set<string>(),categories=new Set<string>();
 let latest="",homeDay="",crossDay="";
 const firstDay=new Date(now+9*3600000-2*86400000).toISOString().slice(0,10);
 const recent=(d:string)=>d>=firstDay;
 const today=new Date(now+9*3600000).toISOString().slice(0,10);
 for(const row of rows||[]){
  if(fold(row.term)!==fold(term)||!/^\d{4}-\d{2}-\d{2}$/.test(row.day)||row.day>today)continue;
  if(row.day>latest)latest=row.day;
  if(row.kind==="home"){
   if(row.day>homeDay)homeDay=row.day;
   home.add(row.code);
  }else if(row.kind==="category"&&row.category){
   categories.add(row.category);
   const k=row.day+"|"+row.code;
   const names=bySlot.get(k)||new Set<string>();
   names.add(row.category);bySlot.set(k,names);
   if(names.size>=2&&row.day>crossDay)crossDay=row.day;
  }
 }
 const details=[];
 if(home.size)details.push("本人のログインホームで他者"+home.size+"記事（最終 "+homeDay+"）");
 if(categories.size)details.push("他者記事のカテゴリ掲載 "+[...categories].join("・")+"（"+(crossDay?"同一記事が複数面 "+crossDay:"複数面の同一記事は未確認")+"）");
 return {details:details.join(" ／ "),latest,home:!!homeDay&&recent(homeDay),cross:!!crossDay&&recent(crossDay),hasHome:!!homeDay,hasCategory:categories.size>0};
}
// Topic ideas are separate from tags. Nothing is applied to a draft here.
export function savedTopicIdeas(entries:Prepared["tagEvidence"],rows:Prepared["peerPlacements"],now=Date.now()){
 const byTerm=new Map<string,{term:string;paths:Set<string>;trend:boolean;contest:boolean;at:number}>();
 function add(term:string){
  const key=fold(term),v=byTerm.get(key)||{term,paths:new Set<string>(),trend:false,contest:false,at:0};
  byTerm.set(key,v);return v;
 }
 for(const row of rows||[])add(row.term);
 for(const e of entries||[]){
  const t=Date.parse(e.at);
  if(!Number.isFinite(t)||t>now||now-t>86400000||!e.term||reviewTerms(e.term)[0]!==e.term)continue;
  const path=e.kind==="category"?categoryPath(e.source):"";
  if(!path&&e.kind!=="trend"&&e.kind!=="contest")continue;
  const v=add(e.term);
  if(path)v.paths.add(path);
  if(e.kind==="trend")v.trend=true;
  if(e.kind==="contest")v.contest=true;
  v.at=Math.max(v.at,t);
 }
 return [...byTerm.values()].map(v=>{
  const p=placementSummary(rows,v.term,now);
  const reasons=[p.details,v.paths.size?"カテゴリの話題 "+v.paths.size+"面":"",v.trend?"急上昇":"",v.contest?"お題・企画":"",v.at?stamp(new Date(v.at).toISOString()):""].filter(Boolean);
  const priority=p.home?5:p.cross?4:v.paths.size>=2?3:v.trend?2:v.at?1:0;
  return {term:v.term,priority,at:v.at||Date.parse(p.latest),info:reasons.join(" ／ ")};
 }).filter(x=>x.priority>0).sort((a,b)=>b.priority-a.priority||b.at-a.at).slice(0,6);
}

// A topic on the trending screen can contain punctuation or spaces that a tag
// cannot. Only a separately observed count is eligible for comparison.
function screenTopics(input:Prepared["trendInput"]){
 const topics=new Map<string,{term:string;count?:number;valid:boolean}>();
 for(const line of (input?.text||"").normalize("NFKC").split(/\r?\n/).filter(x=>x.trim()).slice(0,5)){
  const [name,count,...extra]=line.split("|").map(x=>x.trim()),term=name.replace(/^#/,"");
  if(!/^[\p{L}\p{N}\p{M}ー_. +・-]{2,60}$/u.test(term)||/^n[a-f0-9]{12}$/i.test(term)||topics.has(fold(term)))continue;
  const total=!extra.length&&/^(?:\d{1,9}|\d{1,3}(?:,\d{3}){1,2})件?$/.test(count||"")?Number(count.replace(/[,件]/g,"")):undefined;
  topics.set(fold(term),{term,count:total,valid:reviewTerms(term)[0]===term});
 }
 const age=Date.now()-Date.parse(input?.at||"");
 return {topics,current:age>=0&&age<=86400000};
}
type Candidate={trend?:boolean;count?:number;term:string;reason:string;weight:number;support:"高"|"中"|"低";target:string;priority:number;signal:string};

export function tagPlan(r:Prepared,value:string,access=r.boundary?.intent){
 const source=publicText(value),out=new Map<string,Candidate>();
 const add=(term:string,reason:string,weight:number)=>{
  term=term.normalize("NFKC").trim().replace(/^#/,"");
  if(!/^[\p{L}\p{N}ー_]{2,35}$/u.test(term)||!contains(source,term)||term==="テーマ未特定")return;
  if(/^[a-z0-9_]+$/i.test(term)&&!new RegExp("(^|[^a-z0-9_])"+fold(term)+"(?=$|[^a-z0-9_])","i").test(fold(source)))return;
  const key=fold(term),old=out.get(key);
  if(old){if(!old.reason.includes(reason))old.reason+="・"+reason;old.weight=Math.max(old.weight,weight);return;}
  out.set(key,{term,reason,weight,support:"低",target:"キーワード",priority:0,signal:""});
 };
 if(r.keyword)add(r.keyword,"無料範囲の主題・比較テーマと一致",12);
 const p=r.peerFirst?null:r.above;
 if(p&&p.tagSample>=3)for(const x of p.commonTags)if(x.n>=3)add(x.tag,"本人より前の "+x.n+"/"+p.tagSample+"本",4);
 const e=r.exposure;
 const screen=screenTopics(r.peerFirst?r.trendInput:undefined);
 if(screen.current)for(const item of screen.topics.values())if(item.valid){
  add(item.term,"本人が急上昇で確認（入力 "+stamp(r.trendInput!.at)+" JST、"+(item.count===undefined?"記事数不明":item.count+"件")+"）",10);
  const c=out.get(fold(item.term));if(c)c.count=item.count;
 }
 const trendAge=Date.now()-Date.parse(e?.official?.at||"");
 if(e?.official?.status==="observed"&&trendAge>=0&&trendAge<=86400000)for(const k of e.official.terms)add(k,"公式急上昇で観測（"+stamp(e.official.at)+" JST）",10);
 const past=r.peerFirst?null:r.prior;
 if((!p||p.traits.n<3)&&past&&past.tagSample>=3)for(const x of past.commonTags)if(x.n>=3)add(x.tag,"過去に本人より前の "+x.n+"/"+past.tagSample+"本",3);
 const peers=peerComparison(r,access),growth=r.peerFirst?peers.growth:r.peerGrowth;
 const growthTags=new Set<string>();
 if(growth?.status==="ok"&&growth.freshness==="current"&&growth.topic===r.keyword&&growth.tagSample>=3)for(const x of growth.commonTags)if(x.n>=3){
  add(x.tag,"同テーマで実測スキ増分が高い他者 "+x.n+"/"+growth.tagSample+"本（保存観測 "+stamp(growth.at||"")+"、他者の流入は未計測）",8);
  if(r.peerFirst)growthTags.add(fold(x.tag));
 }
 const report=r.peerFirst?peers.matched:r.report||r.archive;
 if(r.peerFirst){
  for(const term of r.reviewTags||[])add(term,"入力タグと公開範囲が一致",1);
  for(const row of r.peerPlacements||[])add(row.term,"他者記事の掲載テーマと一致",1);
 }
 if(!p?.position&&!past?.position&&report&&report.tagSample>=3)for(const x of report.commonTags||[])if(x.n>=3)add(x.tag,(r.archive===report?"同テーマの保存観測・上位側 "+report.date:r.origin?.includes("保存")?"保存分":"一般の上位側")+" "+x.n+"/"+report.tagSample+"件",4);
 for(const x of e?.candidates||[])if(x.ok&&x.depth>0)add(x.keyword,"無料範囲と関連し、公開面の取得あり",5);
 // A single incidental word in an unrelated field is not a second theme.
 const genres=Object.values(GENRES);
 const words=r.peerFirst?genres.flatMap(group=>{
  const hits=group.filter(k=>contains(source,k));
  const distinct=hits.filter(k=>!hits.some(longer=>longer!==k&&contains(longer,k)));
  return group.some(k=>fold(k)===fold(r.keyword))||distinct.length>=2||!genres.some(g=>g.some(k=>fold(k)===fold(r.keyword)))?hits:[];
 }):relevantTerms(source);
 for(const k of words)add(k,"無料部分の語",1);
 const surfaceWeights:Record<string,number>={trend:10,category:9,contest:5,popular:1,new:2,saved:1};
 const labels:Record<string,string>={trend:"公式急上昇",category:"カテゴリ注目",contest:"公式お題",popular:"人気順",new:"新着",saved:"保存掲載面（順序未確認）"};
 const latest=new Map<string,NonNullable<Prepared["tagEvidence"]>[number]>();
 for(const x of r.tagEvidence||[]){
  if(!labels[x.kind]||!x.term||!Number.isFinite(Date.parse(x.at))||Date.parse(x.at)>Date.now())continue;
  if(x.kind==="contest"&&!/参加|応募|企画|お題|コンテスト/.test(source))continue;
  const key=[fold(x.term),x.kind,x.kind==="category"?(r.peerFirst?categoryPath(x.source):fold(x.category)):""].join("|");
  const old=latest.get(key);if(!old||Date.parse(x.at)>Date.parse(old.at))latest.set(key,x);
 }
 const corroborated=new Map<string,{kinds:Set<string>;categories:Set<string>}>();
 const demand=new Set<string>(),trending=new Set<string>();
 if(screen.current)for(const [key,item] of screen.topics)if(item.valid&&out.has(key)){trending.add(key);demand.add(key);}
 if(e?.official?.status==="observed"&&trendAge>=0&&trendAge<=86400000)for(const term of e.official.terms)if(out.has(fold(term))){demand.add(fold(term));trending.add(fold(term));}
 for(const x of latest.values()){
  const age=Date.now()-Date.parse(x.at);if(age<0)continue;
  const key=fold(x.term);
  const path=x.kind==="category"&&r.peerFirst?categoryPath(x.source):"";
  const label=!r.peerFirst?labels[x.kind]:x.kind==="category"?(path?"カテゴリ内の話題":"公開面の話題"):x.kind==="popular"||x.kind==="new"?labels[x.kind]+"一覧の存在を確認":labels[x.kind];
  add(x.term,label+(x.category?"・"+x.category:"")+"（"+stamp(x.at)+"、"+(age>86400000?"古い保存分":"取得時点")+"）",age>86400000||r.peerFirst&&x.kind==="category"&&!path?1:surfaceWeights[x.kind]);
  if(!out.has(key)||age>86400000||x.kind==="saved")continue;
  if(r.peerFirst&&x.kind==="category"&&!path)continue;
  if(x.kind==="trend")trending.add(key);
  if(["trend","category","contest"].includes(x.kind))demand.add(key);
  const item=corroborated.get(key)||{kinds:new Set<string>(),categories:new Set<string>()};
  item.kinds.add(x.kind);if(x.kind==="category"&&x.category)item.categories.add(path||fold(x.category));corroborated.set(key,item);
 }
 for(const [key,x] of corroborated){
  const candidate=out.get(key)!;
  if(x.kinds.size>=2){candidate.weight+=Math.min(4,x.kinds.size-1);candidate.reason+="・独立した掲載面"+x.kinds.size+"種（需要・因果は未確認）";}
  if(x.categories.size>=2){candidate.weight+=Math.min(3,x.categories.size-1);candidate.reason+="・複数カテゴリ"+x.categories.size+"面で一致"+(r.peerFirst?"（話題のリンク。記事の掲載は別）":"");}
 }
 // A ranking is a possible entrance, not demand or actual traffic. Current
 // official trend/category corroboration comes before ranking-only evidence.
 // The peer-first editor annotates relevant terms with the owner's traffic
 // but does not derive recommendations or rankings from personal history.
 const traffic=r.tagTraffic?.status==="ok"&&Date.now()-Date.parse(r.tagTraffic.at)<=28*86400000?r.tagTraffic.tags:[];
 for(const x of traffic||[]){
  const direct=x.directArticles>0&&x.directPv!==null&&x.directPv>0&&x.directPvPerDay!==null&&x.directPvPerDay>0;
  const matched=x.matchedArticles>=2&&x.medianPvPerDay!==null&&x.medianPvPerDay>0;
  if(!r.peerFirst&&(direct||matched))add(x.term,"無料範囲と一致する過去の流入照合",0);
  const c=out.get(fold(x.term));if(!c)continue;
  if(x.directArticles>0&&x.directPv!==null){
   if(direct&&!r.peerFirst){demand.add(fold(x.term));c.weight+=22+Math.min(12,Math.log2(1+x.directPvPerDay!)*3)+Math.min(4,x.directArticles);}
   c.reason+="・本人のタグURL直接流入 "+x.directPv+"PV／"+x.directArticles+"記事（重複期間除外・"+stamp(x.at)+"）";
  }
  if(x.matchedArticles>0){
   c.reason+="・掲載と同時間帯の記事PV変化 "+x.matchedArticles+"記事・"+x.matchedWindows+"区間"+(x.medianPvPerDay!==null?"、増分の日換算中央値 "+Math.round(x.medianPvPerDay*10)/10:"")+(x.medianConcurrentTags!==null?"・同時観測タグ中央値 "+x.medianConcurrentTags+"件":"")+"（複数経路を含む・タグへの帰属不可）";
   if(matched&&!r.peerFirst)c.weight+=(Math.min(6,Math.log2(1+x.medianPvPerDay!))+Math.min(2,x.matchedArticles-1))/Math.sqrt(Math.max(1,x.medianConcurrentTags||1));
  }
 }
 for(const c of out.values())if(!traffic?.some(x=>fold(x.term)===fold(c.term)&&x.directPv!==null))c.reason+="・タグ別直接PV未計測";
 const primary=fold(r.keyword||"");
 if(r.peerFirst)for(const [key,c] of out){
  const placement=placementSummary(r.peerPlacements,c.term);
  const surface=corroborated.get(key),kinds=surface?.kinds;
  const onTrend=c.trend=trending.has(key),cross=(surface?.categories.size||0)>=2;
  const reportAge=Date.now()-Date.parse(report?.date||"");
  const onList=!!report&&reportAge>=0&&reportAge<=72*3600000&&peers.enough&&report.tagSample>=3&&report.commonTags?.some(x=>fold(x.tag)===key&&x.n>=3);
  const grew=growthTags.has(key);
  if(placement.details)c.reason+="・"+placement.details+"。掲載メモは話題の記録で、実際の設定タグは未確認";
  if(placement.home||placement.cross)demand.add(key);
  c.target=[onTrend?"急上昇の話題":"",placement.hasHome?"ホームの話題":"",placement.hasCategory||kinds?.has("category")?"カテゴリ":"",kinds?.has("contest")?"お題・企画":"","キーワード"].filter(Boolean).join(" ／ ");
  // Evidence levels concern relevance only. Stale observations never imply current reach.
  c.priority=placement.home?6:placement.cross?5:grew?4:cross?3:demand.has(key)?2:onList?1:0;
  c.support=(placement.home||placement.cross)&&grew?"高":grew||placement.home||placement.cross||cross||onTrend||onList?"中":"低";
  c.signal=placement.home?"他者のホーム掲載":placement.cross?"同一記事が複数カテゴリ":grew?"他者のスキ増":cross?"複数カテゴリの話題":onTrend?"急上昇の話題":kinds?.has("contest")?"公式企画":kinds?.has("category")?"カテゴリの話題":onList?"上位側の共通タグ":placement.latest?"過去の掲載メモ":"本文と一致";
  if(key===primary)c.signal="主題 ／ "+c.signal;
 }
 const picks=[...out.values()].sort((a,b)=>Number(fold(b.term)===primary)-Number(fold(a.term)===primary)||b.priority-a.priority||Number(growthTags.has(fold(b.term)))-Number(growthTags.has(fold(a.term)))||Number(demand.has(fold(b.term)))-Number(demand.has(fold(a.term)))||b.weight-a.weight||b.term.length-a.term.length);
 const limit=Math.max(1,Math.min(30,r.tagLimit??30));
 // Do not consume all available slots just because narrow tags are easy to rank.
 // At most a third (at least one) are rank/content-only experiments; no forced fill.
 let exploratory=0;
 const chosen:typeof picks=[];
 for(const x of picks){
  if(chosen.length>=(r.peerFirst?30:limit))break;
  if(chosen.some(y=>contains(y.term,x.term)&&!contains(fold(source).replaceAll(fold(y.term),""),x.term)))continue;
  const key=fold(x.term);
  if(key!==primary&&!growthTags.has(key)&&!demand.has(key)){
   if(!r.peerFirst&&exploratory>=Math.max(1,Math.floor(limit/3)))continue;
   exploratory++;x.reason+="・検証枠（実流入の裏付け不足）";
  }
  chosen.push(x);
 }
 return chosen.slice(0,limit);

}

export function peerLines(r:Prepared){
 if(r.peerFirst){
  const {growth,matched,enough}=peerComparison(r);
  const lines:string[]=[];
  if(growth)lines.push("「"+r.keyword+"」で公開後の日数が近い他者 "+growth.pairs+"組のスキ増分を比較（"+stamp(growth.at||"")+"）。");
  if(matched)lines.push(matched.date+"の「"+r.keyword+"」の掲載順　上位側 "+matched.top.n+"本・比較側 "+matched.control.n+"本。"+(enough?"":"比較標本不足。"));
  if(!growth&&!enough)lines.push("同テーマの他者比較は標本不足です。原稿の内容と確認できた掲載情報を使います。");
  return lines;
 }
 const p=r.above;
 if(!p)return ["自記事の位置を確認できる掲載面は未取得です。"];
 const label="「"+p.keyword+"」"+stamp(p.at)+" JST ／ "+p.depth+"件を確認";
 if(!p.position)return [label,"対象の自記事は確認範囲にありません。誰が自分より上かは判定できません。"];
 const t=p.traits,metrics=p.sample?.metrics;
 const lines=[label,(p.explicit?"指定記事":"最初に掲載された自記事")+"が"+p.position+"番目。本人より前の他者 "+p.positions.length+"人を抽出。"];
 if(p.referenceTitle)lines.push("基準　"+p.referenceTitle);
 if(t.n)lines.push("他者の題名 "+t.n+"本中、冒頭16字にテーマ語 "+t.front+"本、数字 "+t.digit+"本、疑問符 "+t.question+"本。");
 if(p.own)lines.push("自記事は"+p.own.chars+"字・冒頭にテーマ語"+(p.own.front?"あり":"なし")+"・数字"+(p.own.digit?"あり":"なし")+"・疑問符"+(p.own.question?"あり":"なし"));
 if(t.chars!==null)lines.push("他者の題名の中央値 "+t.chars+"字"+(metrics?.introChars?.median!=null?" ／ 最初の段落 "+metrics.introChars.median+"字（"+metrics.introChars.n+"本）":""));
 if(t.n<3)lines.push(t.n?"3件未満のため共通傾向の判定を保留します。":"この面で本人より前に比較できる他者はいません。");
 return lines;
}
const goals:Record<string,string>={
 "Monetize Crewへの参加につなぐ":"読者が無料で試せる一例から、参加後も続けられる具体的な活動へ。募集先の案内は末尾に1か所。加入件数は別に確認する。",
 "急上昇の掲載を試す":"公開範囲と一致した話題で、掲載の前後を記録する。掲載先と記事への流入を分ける。",
 "最後まで読んでもらう":"見出しの順に答えへ進めるか、冒頭で投げかけた問いを結末で回収しているか確かめる。",
 "関連記事へつなぐ":"読み終えた後の疑問と、それに答える関連記事1本だけを末尾に置く。",
 "有料記事の購入につなぐ":"無料範囲で対象者、買うと使える具体例、向かない人を示す。購入件数はPVと分けて追う。",
 "メンバー募集につなぐ":"参加後にできることを実例で示し、募集先は最後に1か所。加入実績を別に確認する。",
 "検索から読者を集める":"読者が検索する具体的な悩みと、その答えがある段落を対応させる。"
};
const tidy=(s:string)=>s.trim().replace(/^#+\s*/,"").replace(/。$/,"");
const plain=(s:string)=>!!s.trim()&&!/^\s*[#>*+\-]|https?:|\$|\x60|【|】|@|!\[/.test(s);
function clauses(lines:string[]){
 return lines.map(x=>x.trim()).filter(plain).flatMap(s=>s.split(/(?<=[。！？!?])/)).map(tidy).filter(x=>[...x].length>=4&&[...x].length<=55);
}
const accessNames={free:"無料",paid:"有料",unknown:"区分未確認"};
const conditions="同じキーワード・並び順・ログイン状態・公開区分で、公開後日数の近い他者と比較。3日・7日・14日・28日の掲載と再浮上を別々に確認。";
function decide(r:Prepared,mode:StudioMode,access:Access,terms:string[],locked:string){
 const published=mode==="published",paid=access==="paid";
 const entry=terms.find(t=>fold(t)===fold(r.keyword))||terms[0];
 const theme=entry?"「"+entry+"」":"無料部分の主題";
 const page=published&&r.listing?.keyword===r.keyword?r.listing:null;
 const records:string[]=[];
 const {matched,growth,enough}=peerComparison(r,access);
 const observed=growth||(r.peerGrowth?.status==="ok"&&r.peerGrowth.freshness==="historical"&&r.peerGrowth.topic===r.keyword&&r.peerGrowth.access===access?r.peerGrowth:null);
 if(observed)records.push((growth?"他者の実測成長 ":"過去の他者成長比較（現在の成長は未確認） ")+observed.pairs+"組。公開後日数が近い別作者のスキ増分を比較（流入は未確定）。");
 if(matched&&matched.keyword===r.keyword){
  const small=Math.min(matched.top.n,matched.control.n)<3;
  records.push(matched.date+" "+(matched===r.archive?"保存比較（取得時点）":r.origin)+"「"+r.keyword+"」上位側"+matched.top.n+"本、比較側"+matched.control.n+"本"+(small?"。標本不足。":"。"));
 }else records.push("同じテーマの掲載順比較は未取得。");
 if(page)records.push(stamp(page.at)+" JST 公開面"+page.depth+"件のうち"+(page.position?"対象を"+page.position+"番目に抽出。":"対象は確認できず。")+(page.otherPosition?"別の自記事を"+page.otherPosition+"番目に抽出。":""));
 else if(published)records.push("主題の公開面での位置は未確認。");
 const other=r.ownAlternative;
 if(r.peerFirst&&other&&other.term===r.keyword)records.push(stamp(other.at)+"の保存一覧で本人の"+(published?"別の":"既存の")+"記事を"+other.depth+"件中"+other.position+"番目に確認。人気順・現在の掲載・競合の有無は未確認。");
 const order=paid&&!r.peerFirst?r.paidCheck:null;
 if(order)records.push(stamp(order.at)+" JST 同じ面で公開時期の近い有料記事"+order.pairs+"組"+(order.pairs?"の順序一致は、スキのみ"+order.likes+"組、高評価のみ"+order.ratings+"組、スキ×(1＋0.05×高評価)で"+order.weighted+"組。重複を含み得る参考比較。":"。倍率の判断は保留。")+"高評価未取得"+order.missing+"本。");
 const low=!r.peerFirst&&access==="free"?r.rankEvidence?.freeStudy?.low.sameTopic.filter(x=>x.topic===r.keyword):null;
 if(low?.length)records.push("保存分でスキ200以下の無料上位例が"+low.length+"本。反応数だけで候補外と決めない。");
 const d=published?r.impact:null,s=d?.selected;
 const span=d?.start&&d.end?(Date.parse(d.end)-Date.parse(d.start))/86400000+1:NaN;
 // Do not diagnose a new piece using the reference article or a year of totals.
 const age=Date.now()-Date.parse(d?.at||"");
 const usable=d&&s&&d.byTopic&&span>=1&&span<=31&&age>=0&&age<=48*3600000;
 const comparable=usable&&d.imp.n>=3&&d.imp.value!=null&&s.impressions!=null;
 const ratio=comparable&&s.impressions!>0&&s.views!=null&&s.rate!=null&&d.rate.n>=3&&d.rate.value!=null;
 if(s&&d)records.push((d.start||"期間不明")+"〜"+(d.end||"未確定")+"　表示"+number(s.impressions)+"、PV"+number(s.views)+(comparable?"。同テーマの表示中央値"+number(d.imp.value)+"（"+d.imp.n+"本）。"+(ratio?"PV÷表示 "+percent(s.rate)+"、中央値 "+percent(d.rate.value)+"（"+d.rate.n+"本）。":""):"。直近の同条件比較には使えません。"));
 const verify=paid?"表示・PVと購入数・売上・公開高評価を分ける。通知件数で補わず、購入率は分母と購入数が確認できる場合だけ。":
  access==="free"?"表示・PV・新規反応・回遊を別々に見る。高評価は対象外。":"区分が確定するまで価格と有料境界を維持する。";
 const step=(focus:string,hypothesis:string,action:string,benefit:string,test:string)=>({
  focus,access:accessNames[access],records,hypothesis,action,benefit,test:test+verify
 });
 if(access==="unknown")return step("公開範囲を確認","無料で示せる材料が不足している可能性。","公開済みの範囲と指定タイトルを守り、未確認の本文を題名やタグに使わない。","限定した内容を明かさず、読める範囲が分かる。","原稿の区分と公開範囲を照合。");
 if(page&&!page.position&&page.otherPosition)return step("同じ作者の別記事を確認",
  "別の自記事が選ばれた可能性。対象記事の順位低下は未確認。",
  "今回は改稿を保留し、同じ画面で選ばれた自記事の主題を照合する。",
  "記事ごとの役割を保ち、似た題名への変更を避けられる。",
  "同時刻に本垢・サブ垢・ログアウトを別々に確認し、記事の入れ替わりと上位全体の違いを分ける。");
 if(page&&!page.position||comparable&&s.impressions!<d.imp.value!)return step("掲載先を点検",
  page&&!page.position?"抽出範囲外、候補の違い、表示条件の差が考えられる。":"表示差には公開期間や配信先の違いも影響し得る。",
  theme+"で探す人の疑問に無料部分が答えるか確認し、合わない掲載先だけを候補から外す。",
  "探していた話題と冒頭の食い違いを減らせる。","同じ面での掲載有無と表示の差を別に追う。");
 if(ratio&&s.rate!<d.rate.value!&&!isNarrativeTopic(r.keyword))return step("表示から閲覧へ",
  "題名だけでは誰のどんな疑問に答えるか伝わりにくい可能性。",
  locked?"固定タイトルに答える一文だけを冒頭に移す。":"無料部分の具体的な事実を一つ選び、題名の前半だけで伝える。画像・タグ・本文は維持。",
  "記事を開く前に自分に役立つか判断できる。","等しい期間の表示増とPV増を比較。PV÷表示はクリック率ではない。");
 if(mode!=="new"&&(isNarrativeTopic(r.keyword)||(!growth&&!enough)))return step("原文維持・掲載先を点検",
  "実体験・作品の語り、または比較標本の不足により、本文を書き換える十分な根拠がない。",
  "本文と有料境界を維持。明確な誤字・誤読だけを校正し、主題に合う掲載先とタグを点検する。購入文句・教訓・締めを新たに作らない。",
  "本人の体験や作品の魅力を損なわず、関心のある読者に届ける。","原文を基準にし、変更なしでも観測を続ける。");
 if(isNarrativeTopic(r.keyword))return step("体験・作品の入口を点検","作品の味わいや体験の共有は、問題解決型の記事とは異なる。","本人の材料と語りを中心にし、掲載先・タグの一致と読みやすさだけを点検する。売り文句や結論を強制しない。","関心のある読者が内容を自然に判断できる。","本文の改変を前提にせず、公開後の反応を観測する。");
 if(paid)return step("購入前の判断材料",
  "無料の範囲で得られる答えと有料部分の使い道を分けると選びやすい。購入不足を確認したわけではない。",
  "無料部分の末尾に、どんな人が続きで何を使えるかを提供済みの事実だけで一文にする。価格と境界は維持。",
  "無料範囲で一つ解決でき、続きが必要かも分かる。","同期間で購入の実測がなければ販売効果は保留。");
 if(published)return step("本文と約束を照合",
  "今の比較だけでは表示減や読み飛ばしの原因は決められない。",
  "題名の問いに答える最初の箇所を確認し、前置きで隠れている場合だけ一文を前へ移す。",
  "読み始めてすぐに記事の要点をつかめる。","変更しなければ現状を基準にする。");
 return step(mode==="new"?"読者の入口を決める":"導入を点検",
  theme+"で読者が知りたい場面を一つ示すと、本文の価値が伝わりやすい。",
  mode==="new"?"本人の材料から一場面を選び、最初の段落で読者の疑問に一つ答える。":
   (locked?"指定タイトルを残し、":"")+"本文にある具体的な一文を冒頭に置く。実体験を補作しない。",
  "本文を読むと何が分かるかを早く判断できる。","他者の実績から今回の表示数を推定しない。");
}
export function planFor(r:Prepared,b:Brief,mode:StudioMode,value:string,locked="",unknown=false,access:Access=unknown?"unknown":"free"){
 const p=r.peerFirst?null:r.above,t=p?.traits,enough=!!t&&t.n>=3;
 const narrative=isNarrativeTopic(r.keyword);
 const {matched,growth,enough:hasPeers}=peerComparison(r,access);
 const preserve=mode!=="new"&&(narrative||unknown||access==="unknown"||(!(enough&&p?.keyword===r.keyword)&&!growth&&!hasPeers));
 const favored=(k:"front"|"digit"|"question")=>!!t&&enough&&t[k]*2>t.n;
 const pub=unknown&&publicDraft(value)===value?locked:publicDraft(value);
 const crew=r.peerFirst&&b.goal==="Monetize Crewへの参加につなぐ";
 const basis=mode==="new"&&!value?[b.facts,b.takeaway,...(crew?[b.crewExample,b.crewActivity]:[])].filter(Boolean).join("\n"):pub;
 const clean=publicText(locked+"\n"+basis),lines=basis.split(/\r?\n/).filter(s=>s.trim());
 const kw=[p?.keyword,r.keyword].find(k=>k&&k!=="テーマ未特定"&&contains(clean,k))||"";
 const choices=tagPlan(r.peerFirst?{...r,tagLimit:30}:r,locked+"\n"+basis,access);
 const limit=Math.max(1,Math.min(30,r.tagLimit??30));
 const trial=r.peerFirst&&b.goal==="急上昇の掲載を試す";
 const conversion=r.peerFirst&&(crew||b.goal==="メンバー募集につなぐ"||b.goal==="有料記事の購入につなぐ");
 const subject=publicText([locked,mode==="new"?b.takeaway:mode==="published"?lines[0]||"":"",b.reader,...lines.filter(l=>/^#{1,4}\s+/u.test(l))].join("\n"));
 const passages=clean.split(/[。！？!?\n]+/u);
 const relevant=(t:Candidate)=>fold(t.term)===fold(kw)||contains(subject,t.term)||passages.filter(x=>contains(x,t.term)).length>=2;
 // Keep incidental matches reviewable. In a reach trial, compare only the
 // known counts inside a tie. Unknown counts keep their original positions.
 let suggested=choices;
 if(conversion||trial){
  suggested=choices.filter(t=>{
   if(relevant(t))return true;
   t.reason+="・主題や読者とのつながりが弱いため手動候補";
   return false;
  });
  if(trial){
   const tier=(x:Candidate)=>fold(x.term)===fold(kw)?2:x.trend?1:0;
   suggested.sort((a,b)=>tier(b)-tier(a));
   const groups=new Map<number,Candidate[]>();
   for(const t of suggested)if(tier(t)===1&&t.count!==undefined){
    const group=groups.get(t.priority)||[];group.push(t);groups.set(t.priority,group);
   }
   for(const group of groups.values())group.sort((a,b)=>a.count!-b.count!);
   suggested=suggested.map(t=>tier(t)===1&&t.count!==undefined?groups.get(t.priority)!.shift()!:t);
  }
 }
 const topics=!r.peerFirst?choices:r.selectedTags?choices.filter(x=>r.selectedTags!.includes(x.term)).slice(0,limit):suggested.slice(0,Math.min(5,limit));
 const screen=screenTopics(r.peerFirst?r.trendInput:undefined);
 const checkedTopics=[...screen.topics.values()].map(t=>{
  const match=choices.find(c=>fold(c.term)===fold(t.term));
  const reason=!screen.current?"入力から24時間超または日時不明":!contains(clean,t.term)?"公開部分に一致なし":!t.valid?"話題名のみ。空白や記号を分割・削除しません":!match?"単語の一部・重複・候補枠外":topics.includes(match)?"選択中":"手動候補";
  return t.term+"（"+(t.count===undefined?"記事数不明":t.count+"件")+"）　"+reason;
 });
 const policy=crew?"無料で一つ試せる例から、Monetize Crewで継続できる活動へ。困りごと・活動の実例・募集先が不足していれば編集メモで指摘。末尾の案内は1か所。加入数を別に確かめる。":
  conversion?"購入・参加する読者の目的を優先。主題、見出し、想定読者や複数の文で扱う語を推奨し、一度触れた話題は手動候補に残す。":
  trial?"主題を先頭に、公開部分で具体的に扱う直近の話題を優先。根拠が同程度で件数も分かれば、記事数の少ない話題から試す。記事数と高評価の効果は未検証。":"";
 const omitted=(r.reviewTags||[]).filter(t=>!choices.some(x=>fold(x.term)===fold(t))).map(term=>({
  term,reason:!clean?"公開範囲が未確認":!contains(clean,term)?"タイトル・公開部分に一致する語がない":"長い語との重複、単語の一部、または候補枠外"
 }));
 const opening=publicText(locked+" "+lines.slice(0,2).join(" ")),ending=publicText(lines.at(-1)||"");
 const headings=publicText(lines.filter(l=>/^#{1,4}\s+/u.test(l)).join(" "));
 const themes=(conversion||trial?topics:choices).map(x=>{
  const score=Number(fold(x.term)===fold(kw))*100+Number(contains(opening,x.term))*6+Number(contains(headings,x.term))*4+Number(contains(ending,x.term))*2+Math.min(4,fold(clean).split(fold(x.term)).length-1);
  return {term:x.term,score};
 }).sort((a,b)=>b.score-a.score).slice(0,3).map(x=>x.term);
 const words=clauses(lines);
 const direct=words.filter(x=>!kw||contains(x,kw));
 const specific=(s:string)=>/[0-9０-９]/.test(s);
 const question=(s:string)=>/[?？]$/.test(s);
 const main=mode==="new"&&plain(b.takeaway)&&[...b.takeaway].length<=55?tidy(b.takeaway):"";
 const hook=(favored("question")&&direct.find(question))||(favored("digit")&&direct.find(specific))||main||direct[0]||words[0]||"";
 const knownTitle=mode!=="draft"||!!locked;
 const current=locked||((mode==="published"||mode==="new"&&value)?tidy(lines[0]||""):"");
 const titleWords=clauses([main,...words]).filter(x=>x!==current);
 const other=titleWords.find(x=>contains(x,kw)&&((favored("digit")&&specific(x))||(favored("question")&&question(x))))||titleWords.find(x=>contains(x,kw))||titleWords[0];
 const anchor=kw||topics[0]?.term||"";
 const wrap=(s:string)=>!anchor||contains(s,anchor)?s:(favored("front")||!enough?anchor+"｜"+s:s+"｜"+anchor);
 const example=titleWords.find(x=>x!==hook&&x!==main&&x!==other)||titleWords.find(x=>x!==hook);
 const reader=tidy(b.reader);
 const readerAngle=reader&&plain(reader)&&reader.length<=22&&hook&&!contains(hook,reader)?reader+"へ　"+hook:"";
 const putFirst=favored("front")&&anchor&&hook&&contains(hook,anchor)&&!contains(hook.slice(0,16),anchor)&&other&&!contains(other,anchor)?anchor+"｜"+other:"";
 const options=locked?[]:[putFirst,hook,other,main,words.find(question),words.find(specific),example,readerAngle].filter((x):x is string=>!!x).map(wrap);
 const titles=(preserve?[]:[...new Set(options)]).filter(x=>x!==current&&(mode==="new"||x!==tidy(lines[0]||""))&&[...x].length<=65).slice(0,2);
 const intro=growth?.top?.metrics?.introChars||(r.peerFirst&&hasPeers?matched?.top.metrics?.introChars:p?.sample?.metrics?.introChars);
 const bodyLines=lines.slice(knownTitle&&!locked?1:0);
 const first=bodyLines.find(plain)||"";
 const lead=preserve?"":bodyLines.filter(plain).map(x=>x.trim()).filter(x=>x&&x!==first.trim()&&x!==current&&[...x].length<=200&&(!kw||contains(x,kw)))
  .sort((a,c)=>{const score=(x:string)=>+(favored("digit")&&specific(x))*3+ +(favored("question")&&question(x))*3+(intro?.median!=null&&x.length<=intro.median?1:0);return score(c)-score(a);})[0]||"";
 const next:string[]=[];
 if(!preserve&&growth&&growth.top&&growth.control){
  const t=growth.top.metrics.titleChars,c=growth.control.metrics.titleChars;
  next.push("同テーマ・同公開区分、近い公開後日数の他者のスキ増分比較 "+growth.pairs+"組を先に参考にする。流入の因果は未確認。"+(t?.median!=null&&c?.median!=null?"題名文字数の中央値：高成長側"+t.median+"字、比較側"+c.median+"字。":"題名文字数は標本不足。"));
 }
 if(!preserve&&enough&&!growth){
  if(favored("front"))next.push("先に表示された記事の過半数が題名の冒頭に「"+p!.keyword+"」を使用。"+(contains(current.slice(0,16),p!.keyword)?"現在の配置を維持する。":kw===p!.keyword?"主題と一致するので冒頭に置く案を試す。":"無料範囲にない場合は追加しない。"));
  if(favored("digit"))next.push("数字を含む題名が過半数。"+(words.some(specific)?"原稿で確認できる数字だけを候補にする。":"実測がなければ数字は足さない。"));
  if(favored("question"))next.push("疑問形が多いので、本文で答えられる問いがあれば題名に使う。");
  if(intro?.median!=null&&first.length>intro.median)next.push("最初の段落は"+first.length+"字。先行記事の中央値 "+intro.median+"字より長いので、答えを最初の一文に出す案を試す。");
 }
 if(r.peerFirst&&!preserve&&!growth&&matched&&hasPeers){
  const title=matched.top.metrics?.titleChars;
  next.push(matched.date+"の同テーマの他者を掲載順で比較。"+(title?.median!=null?"上位側の題名は中央値 "+title.median+"字（"+title.n+"本）。":"")+"掲載順からPVや伸びは判断できません。");
 }
 const saved=r.peerFirst?null:r.prior;
 if(!preserve&&!enough&&saved&&saved.sample.n>=3){
  const m=saved.sample.metrics;
  next.push("保存時点（"+stamp(saved.at)+"）の「"+saved.keyword+"」で本人は"+saved.position+"番目。前に出た他者"+saved.sample.n+"人の題名の中央値は"+(m.titleChars?.median!=null?m.titleChars.median+"字":"不明")+"。現在の位置とは分けて確認。");
  if(m.introChars?.median!=null&&first.length>m.introChars.median)next.push("過去の先行記事より冒頭が長め。結論を前へ移す方法を試す。");
 }
 if(preserve)next.push((narrative?"実体験や作品の語りを尊重します。":unknown||access==="unknown"?"公開範囲を確認できません。":"同テーマの比較標本が不足しています。")+"題名・導入を維持し、必要な校正と掲載先の点検にとどめます。");
 if(!next.length)next.push("原稿の具体例が伝わる題名を優先します。");
 if(unknown&&pub===locked)next.push("公開区分が未指定です。無料と確認できるタイトルだけで候補を作ります。");
 if(locked)next.push("指定タイトルは固定し、導入と本文を点検します。");
 const decision=decide(r,mode,access,topics.map(x=>x.term),locked);
 return {titles,lead,next,decision,topics,themes,choices,limit,omitted,policy,checkedTopics,tagCopy:topics.map(x=>"#"+x.term).join("\n"),goal:narrative?"実体験・作品の流れと語りを尊重。読者の悩みや答えの前出しを強制しない。":preserve?"原文維持を基本とし、問題が確認できた場合だけ修正する。":goals[b.goal],locked,mode,knownTitle,tagLine:topics.map(x=>"#"+x.term).join(" ")};
}
export type Plan=ReturnType<typeof planFor>;
export function editTitle(value:string,title:string,plan:Plan){
 const pub=publicDraft(value);
 if(plan.locked||!plan.titles.includes(title)||!pub.trim())return value;
 if(plan.mode==="draft")return title+"\n\n"+value;
 const first=pub.split(/\r?\n/)[0];
 if(!plain(first))return value;
 return title+value.slice(first.length);
}
export function moveLead(value:string,plan:Plan){
 const pub=publicDraft(value),lines=pub.split(/(\r?\n)/);
 if(!plan.lead)return value;
 const first=lines.findIndex((line,i)=>i%2===0&&(i>0||plan.mode==="draft")&&plain(line));
 const chosen=lines.findIndex((line,i)=>i%2===0&&line.trim()===plan.lead);
 if(first<0||chosen<=first||lines.slice(first,chosen).some(s=>/^\s*(?:#|>|[-*]|【|\x60)|https?:|\$/.test(s)))return value;
 const part=lines.splice(chosen,1)[0];
 const end=lines[chosen]?.match(/^\r?\n$/)?lines.splice(chosen,1)[0]:"\n";
 lines.splice(first,0,part,end,end);
 return lines.join("")+value.slice(pub.length);
}
export function editBrief(r:Prepared,p:Plan,research?:Research){
 const stats=research?.last,d=p.decision;
 const scope=(x:NonNullable<Prepared["periods"]>["daily"],unit:string)=>x?
  (x.start||"開始不明")+"〜"+(x.end||"終了不明")+"・"+x.count+unit+"（公式 "+stamp(x.at)+"、保存 "+stamp(x.savedAt)+" JST）":"未取得";
 return ["【結論と今回の一手・投稿本文には入れない】"+d.access+" ／ "+d.focus,
  ...d.records.map(x=>"観測　"+x),"仮説　"+d.hypothesis,"今回の一手　"+d.action,"読者の利点　"+d.benefit,"検証　"+d.test+conditions,
  "【最新研究の使い方・編集メモ限定】公式：キーワード面は内容との関連性でも候補に入り、人気順は同じ作者から1記事。タグは候補への入口の一つで掲載・順位を保証しない。検索・急上昇・新着・個人向け推薦・企画は別。ログイン条件と並び順を記録し、抽出順と実画面の順位を区別する。",
  "観測の解釈：表示上位とPV上位は一致しない例がある。長く掲載された記事もあり、一律28日終了を前提にしない。本人のデータは本人の診断に限る。外部の上位標本はジャンル差を比較する参考で、成功率・閲覧率・フォロワー外到達率には使わない。有料の高評価は欠測と0、無料の対象外を分け、通知数で補完しない。暫定式は同じ面の順序比較に限り、12月7日の変更、ログアウト面への移送、高評価の固定倍率・有料化の効果は未確認。",
  "診断順：候補入り→面内順位→配信（表示）→PV→読後反応・回遊／有料の購入・購入後評価。継続と再浮上は別に確認。表示不足なら主題と掲載先、表示の割にPVが弱ければタイトルか見出し画像の片方、PVはあるが同期間・同テーマで反応が弱ければ導入か本文の一箇所を検討。購入は実測がある場合だけ診断し、無料範囲と有料部分の追加価値を分ける。根拠が足りなければ仮説または保留とし、一度に複数を試さない。",
  p.mode==="new"?(isNarrativeTopic(r.keyword)?"新規：同テーマの他者から掲載先と読者の関心を探す。実体験・作品の語りと出来事の流れを優先し、未提供の体験は作らない。":"新規：同テーマ・同公開区分の他者から、読者が知りたいことと未回答の問いを探す。本文で実際に答えられる問いを一つ選び、冒頭で答えの一部、本文で具体例・条件・限界を出す。本人の未提供の体験や実績は作らない。"):"添削：本人の主旨・事実・固定タイトル・URL・KaTeX・公開区分と境界を維持。必要な箇所だけを直し、未取得の有料本文を補作しない。本人の顔文字・絵文字・語り・オチを残し、改稿の必要性が未確認なら原文を全文採用する。",
  r.peerFirst?"タグ・掲載先は保存資料と今回の本人入力で判断。公開部分で取り上げた主題を優先し、流入の経路は分ける。新規観測・投稿や自動変更をしない。タグ別PVは記事単位で直接参照を確認できる場合に限り、記事全体のPVや同時増加から按分しない。":
  "タグ・掲載先：主題を表すタグを先頭にし、無料範囲で実質的に扱う隣接語だけ追加。同テーマの他者が実際に伸びた記事の共通タグを先に照合する。本人のタグURLからの実測PVは補足に限り、複数記事での同期間の記事PV増は弱い関連証拠、公式急上昇・カテゴリ注目は需要の参考、人気順位・競合の弱さは候補入りの参考にとどめる。流入未取得を0とせず、上位でも流入が確認できないタグだけで枠を埋めない。表示とPVを別々に追い、note.com全体の流入をタグへ配分しない。実際に参加した企画は公式の対象・締切・指定タグまで確認。公式急上昇・関連面の観測は日付と条件を示し、今後1〜2週間の季節／企画候補は日時や関連する新着を根拠に別枠の仮説とする。語が一致するだけの流行語・同義語の水増しは除外。設定タグは重複なしで1行、実際の編集画面の上限以下、通常28個以下、最大30個。",
  "アカウントの日別 "+scope(r.periods?.daily??null,"日")+" ／ 365日 "+scope(r.periods?.annual??null,"区間")+"。月別から日別や記事別の増分を作らない。",
  r.peerFirst?"【急上昇の検証・編集メモ限定】話題を押した先は話題一覧。サムネイル掲載と記事の順位・表示回数・PV・購入・加入を分ける。掲載前後の同じ集計期間を比べ、他の紹介や貼り付け、同時編集の影響を残す。少ない記事数や高評価による順位上昇は仮説。記号や空白を含む話題名を勝手にタグ化しない。":"",
  p.policy?"【今回の目的別の判断】"+p.policy+" 無関係な話題を足さず、公開済みなら再投稿せず一度に一つの変更だけを検討する。":"",
  r.peerFirst?"【今回の優先順位】タイトルと一般公開範囲に沿う主題を先頭にし、本人画面での他者掲載、同じ他者記事の複数カテゴリ掲載、同条件の他者のスキ増分を順に照合。掲載枠の話題と記事に付いたタグは区別。根拠の強さは選定根拠の重なりで、流入の予測値ではない。記録がなければ未確認。過去の順位式はログアウトした公開一覧の掲載済み隣接順の参考のみ。ログイン人気・ホーム・初掲載・タグ採否には使用禁止。保存資料と本人の入力を使い、自動観測や変更を行わない。":
  "【今回の優先順位】同テーマ・同公開区分・近い公開後日数の他者の実測成長比較を最初に検討。未取得なら同じ掲載面の他者比較を掲載順の参考とする。本人の実績は差の点検だけに使う。掲載順の比較から実際の他者インプレッション、因果、売上を推定しない。サンプル不足なら一般例と区別する。",
  ...peerLines(r),"以下は比較用の候補。複数の変更を同時に採用せず、保留なら原稿を維持する。",...p.next,p.goal,
  ...(p.mode==="published"?impactLines(r.impact):[]),
  r.peerFirst&&p.themes.length?"公開部分の主題候補　"+p.themes.join(" ／ "):"",
  r.peerFirst&&r.selectedTags?"設定タグは本人が選択した候補だけ。未選択の語を戻さない。選択が空ならタグなし。":p.policy?"タグは今回の推奨候補だけから選ぶ。手動候補は自動で追加しない。":"",
  ...(r.peerFirst?p.topics.map(t=>"#"+t.term+" 候補の根拠 "+t.support+" ／ 照合先 "+t.target+" ／ "+t.signal):[]),
  ...p.titles.map(t=>"原稿から組み直した題名案　"+t),p.lead?"導入の候補　"+p.lead:"",
  "無料範囲に合うタグの候補　"+((r.peerFirst?p.tagCopy:p.tagLine)||"未確認。水増ししない。"),...p.topics.map(x=>x.term+"　"+x.reason),
  synthesis,stats?"別集計の自動抽出。数値の記載数であり、効果の裏付けには使わない。"+autoSummary(stats):""
 ].filter(Boolean).join("\n");
}
export function Advice({r,plan}:{r:Prepared;plan:Plan}){
 const [head,...lines]=peerLines(r);
 const comparison=r.peerFirst?null:r.above,d=plan.decision;
 const common=(comparison?.commonTags||[]).filter(x=>x.n>=3);
 const absent=common.filter(x=>!plan.topics.some(c=>fold(c.term)===fold(x.tag))).length;
 return <section className="alab-section ai-advice">
  <div className="alab-highlight">
   <b>{d.access} ／ {d.focus}</b><span>{d.action}</span>
   <details className="alab-drawer"><summary>根拠・仮説・検証方法</summary>
    {d.records.map(line=><p key={line}>{line}</p>)}
    <p>仮説　{d.hypothesis}</p><p>読者の利点　{d.benefit}</p><p>検証　{d.test}{conditions}</p>
   </details>
  </div>
  <details className="alab-drawer"><summary>同じテーマの他者比較と編集案</summary>
  <div className="alab-record"><small>{head}</small>{lines.map(x=><span key={x}>{x}</span>)}
   {comparison?.position&&comparison.positions.length>0?<small>タグを読めた記事 {comparison.tagSample}本。3本以上で共通した語 {common.length}個{absent?"。本文との照合や重複の整理で "+absent+"個を見送り":""}。</small>:null}
   <small>作者ごとに1本を比較。掲載順やスキの増加から、他者の表示回数やPVは判断できません。</small>
   {!!comparison?.otherPages?.length&&<details><summary>ほかの掲載面</summary>{comparison.otherPages.map(s=><p key={s.keyword}>{s.keyword}　{s.position?s.position+"番目・前に"+s.above+"人を抽出":"自記事を確認できず"}（{stamp(s.at)}）</p>)}</details>}
  </div>
  <div className="alab-highlight"><b>比較用の候補</b>{plan.next.map(x=><span key={x}>{x}</span>)}<small>{plan.goal}</small></div></details>
  {(!r.peerFirst||r.impact)&&<details className="alab-drawer"><summary>{plan.mode==="published"?"本人の表示・PVと集計期間":"参考記事の実績（今回の原稿とは別）"}</summary><ImpactView data={r.impact}/></details>}
 </section>;
}


