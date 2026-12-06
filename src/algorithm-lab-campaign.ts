import type {Feature,Surface} from "./algorithm-lab-diagnosis";
export const CAMPAIGN_KEYWORDS=["スキ動画コンテスト","タイミー","あの日の仕事をきっかけに"];
export const CAMPAIGN_ARTICLES=[
 {id:"n60c07768f8e0",label:"スキのお釣り",date:"2026-11-17"},
 {id:"nc378878ecc89",label:"秋の陣・関連記事",date:"2026-11-22"},
 {id:"n796f5377635f",label:"タイミー企画・対象記事",date:"2026-11-27"},
 {id:"nb57116101d79",label:"秋の陣・結果発表記事",date:"2026-12-01"},
 {id:"n98aaa61e2e71",label:"CNA選挙企画",date:"2026-11-20"},
 {id:"neec64924b060",label:"自転車・選挙",date:"2026-11-19"},
 {id:"ndeda8cecc14f",label:"一人じゃ続けられない",date:"2026-10-11"},
 {id:"nd5ec55f7a22c",label:"病院で働く人たちへ（看護師関連候補）",date:"2026-08-26"}
] as const;
export type CampaignDaily={id:string;label:string;published:string;ok:boolean;complete:boolean;through?:string;days:{day:string;count:number}[]};
export type CampaignOverlap={a:string;b:string;count:number;sizeA:number;sizeB:number};
export type CampaignSnapshot={readerOverlap?:{id:string;shared:number;target:number;other:number;laterShared:number}[];daily:CampaignDaily[];overlap:CampaignOverlap[];hashtagSurfaces:{keyword:string;ok:boolean;depth:number;ownListed:string[]}[]};
const norm=(s:string)=>s.normalize("NFKC").trim().toLowerCase().replace(/^[#＃]/,"");
const median=(a:number[])=>{const v=[...a].sort((x,y)=>x-y);return v.length>=3?(v.length%2?v[(v.length-1)/2]:(v[v.length/2-1]+v[v.length/2])/2):null};
export function campaignSummary(own:Feature[],benchmark:Feature[],surfaces:Surface[],campaign?:CampaignSnapshot){
 return CAMPAIGN_KEYWORDS.map(keyword=>{
  const s=surfaces.find(x=>x.keyword===keyword);
  const peers=benchmark.filter(x=>x.group!=="reference"&&typeof x.positions[keyword]==="number");
  const group=(rows:Feature[])=>{
   const known=rows.filter(x=>x.tags!==null),matches=known.filter(x=>x.tags!.some(t=>norm(t)===norm(keyword))).length;
   const values=rows.flatMap(x=>x.likes===null?[]:[x.likes]);
   return {n:rows.length,knownTags:known.length,matchingTag:matches,likeN:values.length,likeMedian:median(values)};
  };
  return {keyword,ok:s?.ok===true,depth:s?.depth??0,own:group(own.filter(x=>typeof x.positions[keyword]==="number")),top:group(peers.filter(x=>x.group==="top")),control:group(peers.filter(x=>x.group==="control")),hashtag:campaign?.hashtagSurfaces.find(x=>x.keyword===keyword)??null};
 });
}
export function overlapCount(a:string[],b:string[]){const A=new Set(a),B=new Set(b);return {count:[...A].filter(x=>B.has(x)).length,sizeA:A.size,sizeB:B.size};}
export function periodMean(d:CampaignDaily|undefined,from:string,to:string){
 if(!d?.ok||!d.complete)return null;
 const a=d.days.filter(x=>x.day>=from&&x.day<=to);
 const expected=Math.round((Date.parse(to)-Date.parse(from))/86400000)+1;
 return expected>0&&a.length===expected?a.reduce((sum,x)=>sum+x.count,0)/expected:null;
}
export function campaignWritingContext(own:Feature[],benchmark:Feature[],surfaces:Surface[],campaign?:CampaignSnapshot){
 if(!campaign)return null;
 const sample=campaignSummary(own,benchmark,surfaces,campaign).map(({hashtag,...x})=>({...x,hashtag:hashtag?{ok:hashtag.ok,depth:hashtag.depth,ownListed:hashtag.ownListed.length}:null}));
 const daily=campaign.daily.find(x=>x.id===CAMPAIGN_ARTICLES[0].id);
 return {cardHistoryNote:"本人申告：スキのお釣り以外の比較記事では最近カードを省いた。変更日・過去の枚数は未確認。現行のリンク数から過去のカード有無を判定しない。",currentLinks:own.filter(a=>CAMPAIGN_ARTICLES.some(c=>c.id===a.id)).map(a=>({label:CAMPAIGN_ARTICLES.find(c=>c.id===a.id)?.label,linkedNotes:a.linkedNotes??null})),sample,overlap:campaign.overlap,readerOverlap:campaign.readerOverlap?.map(x=>({label:CAMPAIGN_ARTICLES.find(a=>a.id===x.id)?.label,shared:x.shared,target:x.target,other:x.other,laterShared:x.laterShared})),ageComparison:campaign.daily.map(d=>({label:d.label,...ageWindows(d)})),ownCase:{before:periodMean(daily,"2026-11-19","2026-11-22"),after:periodMean(daily,"2026-11-23","2026-11-26"),later:periodMean(daily,"2026-11-27","2026-11-30"),unit:"保存済み日別スキ件数の平均"},events:CAMPAIGN_ARTICLES.map(x=>({date:x.date,label:x.label})),limits:"企画関連記事の公開日であり公式開始日ではない。タグ面への掲載・共通記事数は実際の流入クリック数ではない。既存履歴は保存済みの記録で公開スキ総数とは別。読者の重複は紹介カードをクリックした証拠ではない。第三者の非公開PVは不明。企画効果と本文の効果を混同せず、無関係タグや無関係企画参加を勧めない。"};
}

export function ageWindows(d:CampaignDaily){
 const start=Date.parse(d.published),end=Date.parse(d.through||"");
 const sum=(a:number,b:number)=>!d.ok||!d.complete||!Number.isFinite(start)||!Number.isFinite(end)||start+(b-1)*86400000>end?null:d.days.filter(p=>{const n=(Date.parse(p.day)-start)/86400000+1;return n>=a&&n<=b;}).reduce((n,p)=>n+p.count,0);
 const first=sum(1,3),middle=sum(4,7),late=sum(8,14),total=sum(1,14);
 return {first,middle,late,total,lateShare:late!==null&&total!==null&&total>0?late/total*100:null};
}
