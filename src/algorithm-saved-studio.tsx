import {useEffect,useMemo,useRef,useState} from "react";
import {AlgorithmArticleStudio,type Prepared,type StudioLibrary,type PeerGrowth} from "./algorithm-article-studio";
import {publicPeerSample} from "./algorithm-lab-growth";
import {evidenceSummary,inferGenre,publicDraft,studioPrompt,type StudioMode} from "./algorithm-lab-studio";
import {readSavedInsightView,writeSavedInsightView} from "./insight-saved-view";
import {INSIGHT_TOKEN_KEY} from "./insight-account-store";
import type {Research} from "./algorithm-lab-impact";
import type {Access} from "./algorithm-knowledge-model";
import "./algorithm-lab.css";
import {categoryPath} from "./algorithm-lab-impact";

const usableTopic=(s:string)=>!!s&&s!=="テーマ未特定"&&s!=="."&&s!==".."&&s.length<=35&&!/[\s/?#@\p{Cc}]/u.test(s);
type PublicComparison={report:NonNullable<Prepared["report"]>;at:string};

// Compact aggregate, not raw article or participant data.
export type StudioTagTraffic={at:string;status:"ok"|"unavailable";articleCount:number;rankCount:number;tags:{term:string;directArticles:number;directPv:number|null;directPvPerDay:number|null;matchedArticles:number;matchedWindows:number;medianPvPerDay:number|null;medianImpressionsPerDay:number|null;medianConcurrentTags:number|null;at:string}[]};
export type StudioTagEvidence={kind:string;term:string;category:string;at:string;source:string;position?:number};
type Context={account:string;linked:boolean;at:string;entries:StudioTagEvidence[];status:Record<string,string>;articles:StudioLibrary["articles"];personal:any;tagTraffic?:StudioTagTraffic;knowledge?:unknown[];participantResearch?:any;comparison?:{key:string;archive:Prepared["archive"];prior:Prepared["prior"];peerGrowth?:PeerGrowth|null;available:boolean}};
const KEY="article-studio-context-v2";
const sessionChecked=new Map<string,Context>();
const kinds:Record<string,string>={trend:"公式急上昇",category:"カテゴリ注目",contest:"公式お題・コンテスト",popular:"人気順",new:"新着",saved:"保存面（順序未確認）",home:"本人ホーム"};
// Cached server observations may have aged since their last fetch. Legacy
// results without both cohort timestamps cannot qualify as current.
export function refreshPeerGrowthFreshness(p:PeerGrowth,now=Date.now()):PeerGrowth{
 const oldest=Date.parse(p.oldestAt||""),latest=Date.parse(p.at||"");
 const current=Number.isFinite(oldest)&&Number.isFinite(latest)&&oldest<=latest&&now>=latest&&now-oldest<=72*3600000;
 return {...p,freshness:p.status!=="ok"?"unavailable":current?"current":"historical"};
}
const time=(v:string)=>v?new Date(v).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo"}):"未取得";
const value=(v:unknown)=>v==null?"未取得":String(v);
type ArticleMetric={
 at:string;period:string;start:string;end:string;
 impressions:number|null;pv:number|null;likes:number|null;salesYen:number|null;shares:number|null;
 traffic?:{source:string;pv:number|null}[];
};
// Each selected article has its own history. A week and a month can arrive
// together, and re-saving one official reading is not another observation.
export function articleMetricHistory(metrics:readonly ArticleMetric[],paste?:{cutoff?:string|null}|null,now=Date.now()){
 const records=metrics.filter(m=>m&&Date.parse(m.at)<=now).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
 const latest=records[0];
 if(!latest?.period||!latest.start||!latest.end||!(Date.parse(latest.start)<=Date.parse(latest.end)))return {records,change:null};
 const previous=records.find(m=>m.period===latest.period&&m.start===latest.start&&m.end===latest.end&&Date.parse(m.at)<Date.parse(latest.at));
 if(!previous)return {records,change:null};
 const diff=(key:"impressions"|"pv"|"likes"|"salesYen")=>{
  const a=latest[key],b=previous[key];
  return a!=null&&b!=null&&Number.isFinite(a)&&Number.isFinite(b)?a-b:null;
 };
 const cutoff=Date.parse(paste?.cutoff||"");
 const pasteNote=paste&&(!Number.isFinite(cutoff)||cutoff<=Date.parse(latest.at))?
  (cutoff>=Date.parse(previous.at)?"比較中に紹介の貼付あり。":"紹介の貼付による影響は未確認。"):"";
 const trafficNote=latest.traffic?.some(x=>x.pv!=null&&x.pv>0)?"流入元の内訳は集計期間全体の値です。":"";
 return {records,change:{previous,latest,impressions:diff("impressions"),pv:diff("pv"),likes:diff("likes"),salesYen:diff("salesYen"),pasteNote,trafficNote}};
}
const signed=(v:number|null)=>v===null?"未比較":(v>0?"+":"")+String(v);
type StudioProps={account:string;token:string;initialArticle?:string};
export function SavedArticleStudio(props:StudioProps){return props.account==="ss_yr"?<OwnerSavedArticleStudio {...props}/>:null;}
function OwnerSavedArticleStudio({account,token,initialArticle=""}:StudioProps){
 const scope={account,token};
 const [context,setContext]=useState<Context|null>(()=>readSavedInsightView<Context>(KEY,scope)?.value||null);
 const [article,setArticle]=useState(initialArticle),[topic,setTopic]=useState(""),[tagLimit,setLimit]=useState(30),[status,setStatus]=useState("保存データを確認中"),[loading,setLoading]=useState(false);
 const flight=useRef<AbortController|null>(null);
 const lastPeers=useRef<{token:string;topic:string;access:Access;sample:PublicComparison}|null>(null);
 const current=()=>!!token&&localStorage.getItem(INSIGHT_TOKEN_KEY)===token;
 const oldLibrary=useMemo(()=>readSavedInsightView<StudioLibrary>("studio-shelf",scope)?.value,[account,token]);
 const research=useMemo(()=>readSavedInsightView<Research>("owner-research-papers-v1",scope)?.value,[account,token]);
 async function refresh(manual:boolean,selected=article,readBody=false,selectedTopic=topic,comparisonAccess?:Access,signal?:AbortSignal):Promise<Context|null>{
  if(!current()||signal?.aborted)return null;
  // A user-initiated comparison supersedes a slow initial context read.
  if(flight.current){
   if(!comparisonAccess)return null;
   flight.current.abort();
  }
  const c=new AbortController();const abort=()=>c.abort();signal?.addEventListener("abort",abort,{once:true});flight.current=c;setLoading(true);
  const timer=window.setTimeout(()=>{
   if(flight.current!==c)return;
   c.abort();flight.current=null;setLoading(false);setStatus("接続がタイムアウトしました。保存分から続けられます。");
  },manual?25000:12000);
  try{
   if(c.signal.aborted)return null;
   const r=await fetch("https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-algorithm-research",{method:"POST",headers:{"Content-Type":"application/json","X-Insight-Token":token},body:JSON.stringify({action:"studio-context",refresh:manual&&!comparisonAccess,topic:selectedTopic,articleId:selected,readBody,includeComparison:!!comparisonAccess,comparisonAccess,needKnowledge:account==="ss_yr"&&(!context?.knowledge||manual&&!comparisonAccess||!manual&&!comparisonAccess&&!context.knowledge.some(item=>!!item&&typeof item==="object"&&"id" in item&&item.id==="R-20270102-PRIVATE-TREND-V1"))}),signal:c.signal,cache:"no-store"});
   if(!r.ok)throw Error("保存データを取得できませんでした");
   const x=await r.json();if(!x.ok||x.account!==account)throw Error("利用者を確認できませんでした");
   if(c.signal.aborted||!current())return null;

   if(!x.tagTraffic&&context?.tagTraffic)x.tagTraffic=context.tagTraffic;if(!x.knowledge&&context?.knowledge)x.knowledge=context.knowledge;if(x.personal&&x.personal.articleId===context?.personal?.articleId&&!x.personal.publicBody&&context?.personal?.publicBody){x.personal.publicBody=context.personal.publicBody;x.personal.publicBodyAt=context.personal.publicBodyAt;}if(!x.comparison&&context?.comparison)x.comparison=context.comparison;sessionChecked.set(account+":"+token,x);if(sessionChecked.size>4)sessionChecked.delete(sessionChecked.keys().next().value!);setContext(x);writeSavedInsightView(KEY,scope,x);setStatus(x.linked?"他者の保存比較・共通データを優先。本人データは診断用":"未連携・公開データのみ使用");return x;
  }catch(e){if(!c.signal.aborted)setStatus("更新できませんでした。表示中の保存分は最新とみなしません。");return null;}
  finally{window.clearTimeout(timer);signal?.removeEventListener("abort",abort);if(flight.current===c){flight.current=null;setLoading(false);}}
 }
 useEffect(()=>{let closed=false;const checked=sessionChecked.get(account+":"+token);if(checked&&(!initialArticle||checked.personal?.articleId===initialArticle)){setContext(checked);setStatus(checked.linked?"他者の保存比較・共通データを優先。本人データは診断用":"未連携・公開データのみ使用");}else queueMicrotask(()=>{if(!closed)void refresh(false)});return()=>{closed=true;flight.current?.abort();flight.current=null};},[account,token]);
 const library:StudioLibrary={knowledge:context?.knowledge||oldLibrary?.knowledge||[],articles:context?.articles||oldLibrary?.articles||[],inventory:{at:context?.at||new Date().toISOString(),own:context?.articles.length??null,others:null,surfaces:context?.entries.length??null,listings:null,observations:null,runs:null}};
 // A separate, explicit, read-only check of one public topic. Only the anonymous
 // summary is reused in this mounted session. Never send a draft or creator ID.
 const readPeers=async(keyword:string,access:Access,signal:AbortSignal):Promise<PublicComparison>=>{
  if(!current()||signal.aborted||!usableTopic(keyword))throw Error("比較条件を確認してください");
  const response=await fetch("https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-algorithm-archive",{
   method:"POST",headers:{"Content-Type":"application/json","X-Insight-Token":token},cache:"no-store",signal,
   body:JSON.stringify({action:"observe",topic:keyword,focus:access==="free"?"free":"balanced"})
  });
  if(!response.ok)throw Error("公開面を取得できませんでした");
  const data=await response.json();
  if(!data.ok||signal.aborted||!current())throw Error("比較を中断しました");
  const rows=publicPeerSample(data.archive,keyword,access);
  const report=evidenceSummary(rows);
  if(!rows||!report)throw Error("比較できる他者記事がありません");
  const sample={report,at:rows.at};
  lastPeers.current={token,topic:keyword,access,sample};
  return sample;
 };
 const prepare=async(input:Record<string,unknown>,signal:AbortSignal):Promise<Prepared>=>{
  if(signal.aborted||localStorage.getItem(INSIGHT_TOKEN_KEY)!==token)throw Error("利用者を確認できませんでした");
  const mode=input.mode as StudioMode,raw=String(input.draft||""),access=mode==="new"?input.intent:mode==="draft"?input.draftAccess:input.publishedAccess;
  const boundary={intent:access==="free"?"free" as const:access==="paid"?"paid" as const:"unknown" as const,marked:publicDraft(raw)!==raw};
  const visible=access==="free"||publicDraft(raw)!==raw?publicDraft(raw):"";
  const selected=mode==="published"?String(input.articleId||""):"";
  const title=mode==="draft"?String(input.draftTitle||""):mode==="published"?library.articles.find(a=>a.id===selected)?.title||"":"";
  const cachedText=selected&&context?.personal?.articleId===selected?String(context.personal.publicBody||""):"";
  const materials=mode==="new"?String(input.publicMaterial||""):mode==="draft"?visible:cachedText;
  // Only public terms are sent for lookup. For an unmarked, unspecified draft
  // the body is private, even when the user asks to compare a particular topic.
  let keyword=String(input.topic||inferGenre(materials,title)?.sub||(mode==="new"?input.sub:"")||"テーマ未特定");
  const lookup=usableTopic(keyword)?keyword:"";
  const key=[lookup,selected,boundary.intent].join("|");
  // Only this explicit maker action may trigger a bounded common/archived lookup.
  // The draft and its private material are never sent to this endpoint.
  let saved=context,refreshFailed=false;
  if(input.refreshResearch===true){
   setArticle(selected);setTopic(lookup);
   const cachedBody=mode==="published"&&saved?.personal?.articleId===selected&&!!saved?.personal?.publicBody&&Date.now()-Date.parse(saved.personal.publicBodyAt||"")<600000;
   const updated=await refresh(true,selected,mode==="published"&&!cachedBody,lookup,boundary.intent,signal);refreshFailed=!updated;saved=updated||saved;
  }
  if(signal.aborted||!current())throw Error("利用者を確認できませんでした");
  const original=mode==="published"&&saved?.personal?.articleId===input.articleId?String(saved?.personal?.publicBody||""):"";
  if(!input.topic&&keyword==="テーマ未特定"&&original)keyword=inferGenre(original,title)?.sub||keyword;
  const material=mode==="new"?materials:mode==="draft"?visible:original;
  const evidence=saved?.entries||[];
  const personal=selected&&saved?.personal?.articleId===selected?saved.personal:null;
  const last=lastPeers.current;
  const recent=last?.token===token&&last.topic===keyword&&last.access===boundary.intent&&Date.now()-Date.parse(last.sample.at)>=0&&Date.now()-Date.parse(last.sample.at)<900000?last.sample:null;
  const comparison=lookup===keyword&&saved?.comparison?.key===key?saved.comparison:null;
  const archive=comparison?.archive?.keyword===keyword?comparison.archive:null;
  let rankEvidence:Prepared["rankEvidence"]=null;
  try{
   const url=new URL("algorithm-research-local.mjs",new URL(import.meta.env.BASE_URL,location.origin)).href;
   const module=await import(/* @vite-ignore */ url);
   rankEvidence=await module.readLocalRankEvidence(keyword,mode==="published"?input.articleId:null,undefined,signal,boundary.intent);
  }catch{/* This device may not have imported archived observations yet. */}
  if(signal.aborted||!current())throw Error("利用者を確認できませんでした");
  const localGrowth=(rankEvidence as (NonNullable<Prepared["rankEvidence"]>&{peerGrowth?:PeerGrowth})|null)?.peerGrowth;
  const peerGrowth=[comparison?.peerGrowth,localGrowth].filter((p):p is PeerGrowth=>!!p&&p.topic===keyword&&p.access===boundary.intent)
   .map(p=>refreshPeerGrowthFreshness(p)).sort((a,b)=>Number(b.freshness==="current")-Number(a.freshness==="current")||Number(b.status==="ok")-Number(a.status==="ok")||Date.parse(b.at||"1970-01-01")-Date.parse(a.at||"1970-01-01"))[0]||null;
  const peerInstruction="【他者のスキ増分・掲載記録と分ける】本人の記事は文体・内容・本人の流入と改善前後の診断専用。本人の題名・タグ・反応を成功例に使わない。"+(peerGrowth?.status==="ok"&&peerGrowth.freshness==="current"?"最終観測が直近72時間以内の同テーマ・同公開区分・近い公開後日数の他者、独立作者の実測スキ増分比較を参考に題材・タイトル・構成・関連タグを選ぶ。上位の掲載順・スキ増分は実PVや流入とは異なる。"+JSON.stringify(peerGrowth):peerGrowth?.status==="ok"?"現在の他者成長は未確認。以下は日付付きの過去の比較であり、最新の成長・需要・流入とみなさず、編集仮説の参考に限定する。本人データを代用しない。"+JSON.stringify(peerGrowth):"他者成長の時系列標本不足。保存されている同テーマ他者の上位・比較群は掲載順の参考であり、伸びの断定をしない。本人データを代用しない。");
  const prompt=studioPrompt(mode,keyword,recent?.report||archive,mode==="draft"?raw:original,null,[],String(input.memo||""),{peerFirst:true,tagLimit});
  const ownAlternative=(rankEvidence as {ownAlternative?:Prepared["ownAlternative"]}|null)?.ownAlternative;
  // Source observations are attached only to the editing instructions, not the final article.
  const fold=(x:string)=>x.normalize("NFKC").toLowerCase();
  const pub=fold(material.replace(/https?:\/\/\S+|(?:^|\s)[#@][^\s]+/gu," "));
  const related=evidence.filter(e=>pub.includes(fold(e.term))||fold(title).includes(fold(e.term))).slice(0,60);
  return {keyword,peerFirst:true,peerGrowth,ownAlternative,prompt:peerInstruction+"\n\n"+prompt+"\n\n【編集用・保存観測】本文に転載しない。端末の旧順位モデルと保存標本の比較は過去の参考であり、以下の最新検証仮説の検証結果とは分ける。参加者比較は匿名の標本・中央値で、公開区分不明、日付の異なる保存値を含むため順位や因果の確定に使用しない。旧順位式はログアウト側の掲載済み記事の隣接順の参考限定。高評価の倍率は未確定。タグ採否やログイン中の露出予測には使わない。一般の公開指標と本人の診断は混同しない。"+JSON.stringify({related,personal,commonStatus:saved?.status||{},participantResearch:saved?.participantResearch||null,archive,tagLimit})+"\n本人ログインホームは他者への露出ではない。公開記事で取り込んだ原稿は匿名公開範囲のみ。未取得の有料部分は補作せず、区分・価格・境界を変更しない。インプレッション、PV、スキ、回遊、購入、高評価を別指標として扱い、紹介作者の反応一致を直接流入と断定しない。取得できないものは未取得。",origin:recent?"この画面で確認した公開キーワード面":refreshFailed?"更新未完了・保存済み観測":input.refreshResearch===true?"保存済みの他者比較":"保存済み観測",report:recent?.report||null,archive,prior:null,archiveAvailable:comparison?.available===true,rankEvidence,knowledge:saved?.knowledge||library.knowledge,related:[],sourceScope:mode==="published"&&!original?"公開本文未取得・原稿を貼り付けてください":saved?.linked?"本人保存・公開データ":"公開データのみ",original, boundary,tagEvidence:evidence,tagTraffic:saved?.tagTraffic,tagLimit,personal,observedAt:recent?.at||evidence.filter(x=>fold(x.term)===fold(keyword)&&["popular","new","saved"].includes(x.kind)).map(x=>x.at).sort().at(-1)||null};
 };
 const p=context?.personal?.articleId===article?context.personal:null;
 const {records,change}=articleMetricHistory(p?.metrics||[],p?.paste);
return <><AlgorithmArticleStudio account={account} savedContext storedEntries={context?.entries} library={library} initialArticle={initialArticle} prepare={prepare} readPeers={readPeers} sessionToken={token} research={research} contextLoading={loading} promptFirst={new URL(location.href).searchParams.get("studioTask")==="prompt"}/><section className="alab" aria-label="記事メーカーの保存データ"><details className="alab-drawer"><summary>保存データ・研究の設定</summary><small>{status} ／ {context?time(context.at):"未取得"}</small>
 <label>共通掲載面を確認するキーワード（任意）<input value={topic} maxLength={35} onChange={e=>setTopic(e.target.value)}/></label><div className="alab-tabs"><button disabled={loading} onClick={()=>void refresh(true)}>保存データ・共通情報を更新</button></div>
 
 <label>編集画面のタグ上限（最大30）<input type="number" min={1} max={30} value={tagLimit} onChange={e=>setLimit(Math.max(1,Math.min(30,Number(e.target.value)||30)))}/></label>
 <details><summary>取得状況・カテゴリ横断</summary>{["trend","category","contest","popular","new","saved"].map(k=>{const list=(context?.entries||[]).filter(x=>x.kind===k);return <div className="alab-record" key={k}><b>{kinds[k]}</b><small>{list.length?list.map(x=>x.term+"（"+time(x.at)+(Date.now()-Date.parse(x.at)>86400000?"・古い保存分":"")+"）").join(" ／ "):"未取得・未確認"}</small></div>})}
 <small>{(()=>{const m=new Map<string,Set<string>>();for(const x of context?.entries||[])if(x.kind==="category"&&categoryPath(x.source)){const a=m.get(x.term)||new Set();a.add(categoryPath(x.source));m.set(x.term,a)}return [...m].filter(([,v])=>v.size>1).map(([k,v])=>k+"（"+[...v].join("・")+"）").join(" ／ ")||"複数カテゴリでの同じ話題のリンクは未確認"})()}</small></details>
 <details><summary>本人のタグ別流入・改善の診断</summary><small>{context?.tagTraffic?.status==="ok"?`直近の確認可能な本人記事 ${context.tagTraffic.articleCount}件／タグ掲載観測との一致 ${context.tagTraffic.rankCount}件／流入または同時観測のあるタグ ${context.tagTraffic.tags.length}件（${time(context.tagTraffic.at)}）`:"流入の照合は未取得。順位だけで流入を断定しません。"}</small><small>記事別のタグURL流入のみ直接PVとし、同時期の表示・PV増はタグの効果とみなしません。アカウント全体の流入割合はタグ別に配分しません。</small></details>
 <details><summary>参加者の匿名研究データ</summary><ParticipantEvidence data={context?.participantResearch}/></details>
 <details><summary>本人記事・紹介後の反応診断</summary><label>対象記事<select value={article} onChange={e=>setArticle(e.target.value)}><option value="">選択</option>{library.articles.map(a=><option key={a.id} value={a.id}>{a.title}</option>)}</select></label><button disabled={!article||loading} onClick={()=>void refresh(false,article)}>選択記事の保存履歴を照合</button><button disabled={!article||loading} onClick={()=>void refresh(false,article,true)}>選択記事の公開本文だけ取得</button>{p?.publicBodyAt&&<small>公開範囲の本文 {time(p.publicBodyAt)} 保存済み。有料本文は取得しません。</small>}{p?.publicBodyError&&<small>公開本文を取得できません。下書きモードに原文を貼ってください。</small>}
 {p?<>{change?<div className="alab-record">
  <b>同じ集計期間での差　{change.latest.start}〜{change.latest.end}</b>
  <small>{time(change.previous.at)} → {time(change.latest.at)}（日本時間）</small>
  <small>表示 {signed(change.impressions)} ／ PV {signed(change.pv)} ／ スキ {signed(change.likes)}</small>
  <small>売上差額（円） {signed(change.salesYen)} ／ この記事経由の購入・加入件数は未確認</small>
  <small>{change.pasteNote}{change.trafficNote}順位や急上昇のサムネイル掲載だけでは、増減の理由は特定できません。</small>
 </div>:<small>同じ集計期間で時刻の異なる記録が揃うまで、増減は未比較です。</small>}
 {records.map((m,i)=><div className="alab-record" key={i}><b>{m.start}〜{m.end} ／ {time(m.at)}</b><small>インプレッション {value(m.impressions)} ／ PV {value(m.pv)} ／ スキ {value(m.likes)} ／ 売上金額 {value(m.salesYen)} ／ 共有 {value(m.shares)}</small>{!!m.traffic?.length&&<small>記事別流入元：{m.traffic.map(x=>x.source+" "+value(x.pv)).join(" ／ ")}（直接の回遊とは別）</small>}</div>)}<small>回遊は直接経路の保存がないため未確認。共有数とは別です。</small>
 {p.positions.map((r:any,i:number)=><div key={i}>{kinds[r.kind]} {r.term}：{r.position}/{r.depth}（{time(r.at)}、{r.scope}）</div>)}
 {p.paste&&<small>実際の本文から確認した紹介作者 {p.paste.authors}人 ／ 記録 {time(p.paste.at)} ／ 貼付時刻 {p.paste.cutoff?time(p.paste.cutoff):"未確認"}</small>}
 {p.reactions&&<div className="alab-record"><b>保存された反応履歴</b><small>スキした人数 {value(p.reactions.savedLikeActors)} ／ 時刻不明 {value(p.reactions.unknownTime)} ／ 貼付前 {value(p.reactions.before)}・後 {value(p.reactions.after)} ／ 紹介作者一致 前 {value(p.reactions.matchedBefore)}・後 {value(p.reactions.matchedAfter)}</small><small>購入通知 {value(p.reactions.notificationTypes?.purchase)} ／ 高評価通知 {value(p.reactions.notificationTypes?.rating)}。その他の通知種別（最大90日以内の保存分）{Object.entries(p.reactions.notificationTypes||{}).map(([k,v])=>k+" "+v).join(" ／ ")||"未取得"}。購入・高評価の公式件数とは別です。</small></div>}</>:<small>対象記事を選んで照合してください。未連携・未取得は0件とみなしません。</small>}
 <small>過去の保存データは参照できます。端末からの新規観測の収集・同期は終了しました。</small></details>
 </details></section></>;
}

export function ParticipantEvidence({data}:{data:any}){
 if(!data||data.status!=="ok")return <p>比較標本は未取得です。</p>;
 return <div className="alab-record"><b>本人とは別の参加者集計（匿名）</b><small>{time(data.at)} ／ 対象 {data.activeParticipants}人 ／ 記事公開情報 {data.catalogParticipants}人・{data.catalogArticleSample}件（各最大20件）</small>
 {(data.articleAges||[]).map((r:any)=><small key={r.age}>{r.age}：{r.creators}人・{r.articles}記事 ／ 参加者単位のスキ中央値 {value(r.likes)}・コメント中央値 {value(r.comments)}</small>)}
 <small>本人ダッシュボード保存値の比較対象 {data.dashboardParticipants}人、通知標本 {data.notificationParticipants}人。3人未満の集計は非表示。{data.note}</small>
 {(data.dashboard||[]).map((r:any,i:number)=><small key={i}>{Object.entries(r).map(([k,v])=>k+" "+value(v)).join(" ／ ")}</small>)}
 {(data.notificationKinds||[]).map((r:any,i:number)=><small key={i}>{Object.entries(r).map(([k,v])=>k+" "+value(v)).join(" ／ ")}</small>)}</div>;
}


