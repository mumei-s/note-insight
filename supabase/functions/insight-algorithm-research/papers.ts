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
