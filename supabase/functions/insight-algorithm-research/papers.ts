// No raw text, identifiers, URLs, or individual results leave the public report reader.
export function summarizePapers(bodies:string[]){
 const result={read:0,numeric:0,period:0,paired:0,tags:0,titles:0,exposure:0};
 for(const body of bodies){
  const t=body.slice(0,50000).normalize("NFKC").replace(/https?:\/\/\S+/g," ").replace(/[,，](?=\d{3})/g,"").replace(/\s+/g," ");
  if(!t.trim())continue;
  result.read++;
  const pv=/(?:PV|ページビュー|ビュー数)\s*(?:数|が|は|[:=])?\s*\d|\d\s*(?:PV|ページビュー|ビュー)/i.test(t);
  const imp=/(?:表示回数|表示数|インプレッション|impressions?)\s*(?:数|が|は|[:=])?\s*\d|\d\s*(?:回表示|インプレッション|impressions?)/i.test(t);
  if(!(pv||imp||/\d\s*(?:記事|本の記事|スキ|件の投稿)|スキ数\s*[:=]?\s*\d/.test(t)))continue;
  result.numeric++;
  if(/\d+\s*(?:日間|週間|か月間|ヶ月間|カ月間|時間後|日後)|\d+月\d+日\s*[~〜～−-]/.test(t))result.period++;
  if(pv&&imp)result.paired++;
  if(/ハッシュタグ|タグ付け|タグの|タグを|タグ数/.test(t))result.tags++;
  if(/タイトル|見出し|冒頭|導入文/.test(t))result.titles++;
  if(imp)result.exposure++;
 }
 return result;
}
export type Papers=ReturnType<typeof summarizePapers>&{at:string;topic:string;screened:number;attempted:number};
type Row={id:string;title:string;impressions:number|null;views:number|null};
type Dashboard={at:string;start:string;end:string;articleCount:number|null;rows:Row[]};
const valid=(n:unknown):n is number=>typeof n==="number"&&Number.isFinite(n)&&n>=0;
const ratio=(r:Row)=>valid(r.impressions)&&r.impressions>0&&valid(r.views)?100*r.views/r.impressions:null;
function median(values:(number|null)[]){
 const v=values.filter(valid).sort((a,b)=>a-b),n=v.length;
 return {n,value:n>=3?(v[Math.floor(n/2)]+v[Math.floor((n-1)/2)])/2:null};
}
const fold=(s:string)=>s.normalize("NFKC").toLowerCase().trim();
export function compareImpact(data:Dashboard,topic="",articleId=""){
 const rows=[...new Map(data.rows.filter(x=>x.id).map(x=>[x.id,x])).values()];
 const id=articleId.split("/").pop(),item=rows.find(r=>r.id===id);
 const rest=rows.filter(r=>r.id!==id);
 const kw=fold(topic),matches=kw?rest.filter(r=>fold(r.title).includes(kw)):[];
 const byTopic=matches.filter(x=>valid(x.impressions)).length>=3;
 const group=byTopic?matches:rest;
 return {at:data.at,start:data.start,end:data.end,total:data.articleCount,identified:rows.length,
  matched:matches.length,byTopic,base:group.length,imp:median(group.map(r=>r.impressions)),rate:median(group.map(ratio)),
  selected:item?{impressions:item.impressions,views:item.views,rate:ratio(item)}:null};
}
export type Impact=ReturnType<typeof compareImpact>;

export type Shape={chars:number;front:boolean;digit:boolean;question:boolean};
export type PageSample={surface:{ok:boolean;keyword:string;at:string;depth:number};urls:string[];shapes?:Shape[]};
// Check the requested keyword itself, even if a neighbouring page supplies more peers.
// A public listing is one observation, never a reconstruction of a signed-in feed.
export function targetListing(page:PageSample|null|undefined,target:string){
 if(!target||!page?.surface.ok||!page.surface.depth||!page.urls.length)return null;
 const index=page.urls.indexOf(target);
 const other=page.urls.findIndex(url=>url!==target&&url.startsWith("https://note.com/ss_yr/n/"));
 const {keyword,at,depth}=page.surface;
 return {keyword,at,depth,position:index<0?null:index+1,otherPosition:other<0?null:other+1};
}
export function titleShape(title:string,keyword:string):Shape{
 const t=fold(title);
 return {chars:[...title.trim()].length,front:[...t].slice(0,16).join("").includes(fold(keyword)),digit:/[0-9]/.test(t),question:t.includes("?")};
}
// Compare only within one observation. An unlisted article could be filtered out;
// it does not rank after the last visible card.
export function higherOnPage(page:PageSample,selected:string){
 const mine=(url:string)=>url.startsWith("https://note.com/ss_yr/n/");
 const anchor=page.urls.findIndex(url=>mine(url)&&(!selected||url===selected));
 const authors=new Set<string>();
 const indexes:number[]=[];
 if(anchor>=0)for(let i=0;i<anchor&&indexes.length<8;i++){
  const url=page.urls[i],author=url.split("/")[3];
  if(!author||mine(url)||authors.has(author))continue;
  authors.add(author);indexes.push(i);
 }
 const shapes=indexes.flatMap(i=>page.shapes?.[i]?[page.shapes[i]]:[]);
 const traits={n:shapes.length,front:shapes.filter(x=>x.front).length,digit:shapes.filter(x=>x.digit).length,question:shapes.filter(x=>x.question).length,chars:median(shapes.map(x=>x.chars)).value};
 const summary={keyword:page.surface.keyword,at:page.surface.at,depth:page.surface.depth,position:anchor<0?null:anchor+1,
  explicit:!!selected,positions:indexes.map(i=>i+1),traits,own:page.shapes?.[anchor]??null};
 return {summary,urls:indexes.map(i=>page.urls[i]),anchor:page.urls[anchor]};
}

// A year is sometimes stored as "custom". Never infer a year from the latest
// snapshot or split the official month/week totals into individual days.
type Source={official_collected_at?:string;captured_at:string;period_start:string;period_end:string;period_type:string;
 raw_data?:{chartSeries?:unknown;availableTotals?:Record<string,boolean>}};
export const periodInfo=(s:Source)=>({at:s.official_collected_at||s.captured_at,savedAt:s.captured_at,start:s.period_start,end:s.period_end,periodType:s.period_type});
export function chartBuckets(s:Source){
 const flags=s.raw_data?.availableTotals||{};
 const series=s.raw_data?.chartSeries;
 if(!Array.isArray(series))return [];
 const day=(v:unknown):v is string=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v));
 const cutoff=new Date(Date.parse(periodInfo(s).at)+9*3600000).toISOString().slice(0,10);
 return series.flatMap(x=>{
  if(!["DAY","WEEK","MONTH","YEAR"].includes(x?.granularity)||!day(x.startDate)||!day(x.endDate)||x.startDate>x.endDate||x.startDate>cutoff)return [];
  const impressions=flags.impressions===true&&valid(x.impressions)?x.impressions:null;
  const views=flags.pageViews===true&&valid(x.pageViews)?x.pageViews:null;
  const likes=flags.likes===true&&valid(x.likes)?x.likes:null;
  if(impressions===null&&views===null&&likes===null)return [];
  return [{granularity:x.granularity,startDate:x.startDate,endDate:x.endDate,impressions,views,likes}];
 }).sort((a,b)=>a.startDate.localeCompare(b.startDate));
}
export function yearHistory(source:Source){
 if(!source.period_start||!source.period_end||source.period_type==="all"||
   Date.parse(source.period_end)-Date.parse(source.period_start)!==364*86400000)return null;
 const rows=chartBuckets(source).filter(x=>x.granularity!=="DAY");
 return rows.length?{...periodInfo(source),rows}:null;
}

type ArticleSignals={price:number|null;likes:number|null;ratings:number|null;published:string|null};
export function sameAccess(x:{price:number|null},intent:string){
 return intent==="paid"?valid(x.price)&&x.price>0:intent==="free"?x.price===0:false;
}
// Diagnostic only. Each row is a different author on one public page. Missing
// ratings (including free articles) must never be converted into zero.
export function paidOrder(rows:{rank:number;item:ArticleSignals}[],at:string){
 const paid=rows.filter(r=>sameAccess(r.item,"paid"));
 const observed=paid.flatMap(({rank,item:x})=>{
  const age=(Date.parse(at)-Date.parse(x.published||""))/86400000;
  return valid(x.likes)&&valid(x.ratings)&&valid(age)?
    [{rank,age,likes:x.likes,ratings:x.ratings,weighted:x.likes*(1+0.05*x.ratings)}]:[];
 }).sort((a,b)=>a.rank-b.rank);
 const result={at,articles:observed.length,missing:paid.filter(x=>!valid(x.item.ratings)).length,pairs:0,likes:0,ratings:0,weighted:0};
 for(let i=0;i<observed.length;i++)for(let j=i+1;j<observed.length;j++){
  const a=observed[i],b=observed[j];
  if(a.rank===b.rank||Math.abs(a.age-b.age)>Math.max(3,0.25*Math.max(a.age,b.age)))continue;
  result.pairs++;
  for(const key of ["likes","ratings","weighted"] as const)if(a[key]>b[key])result[key]++;
 }
 return result;
}
