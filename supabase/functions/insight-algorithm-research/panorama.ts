// Only anonymous summaries leave the worker. Sampling units are public cards,
// not creators. Do not infer the paywall or a like count from a missing label.
type Card={author:string;key:string;rank:number;chars:number;digit:boolean;topic:boolean;age:number|null};
type Peer={price:number|null;likes:number|null;comments:number|null;published:string|null};
const median=(xs:number[])=>{
 if(xs.length<3)return null;
 const sorted=[...xs].sort((a,b)=>a-b),mid=Math.floor(xs.length/2);
 return (sorted[mid]+sorted[sorted.length-mid-1])/2;
};
export function topicWindow(groups:Record<string,string[]>,now:number){
 const slot=Math.floor(now/21600000);
 return Object.entries(groups).map(([genre,topics],i)=>({genre,keyword:topics[(slot+i)%topics.length]}));
}
export function summarizeCards(cards:Card[]){
 const authors=new Set<string>(),keys=new Set<string>();
 const unique=cards.filter(c=>{
  if(!c.author||!c.key||c.author==="ss_yr"||authors.has(c.author)||keys.has(c.key))return false;
  authors.add(c.author);keys.add(c.key);return true;
 });
 const series=(rows:Card[])=>({
  n:rows.length,chars:median(rows.map(r=>r.chars)),
  digits:rows.length>=3?rows.filter(r=>r.digit).length:null,
  topic:rows.length>=3?rows.filter(r=>r.topic).length:null,
  daysN:rows.filter(r=>r.age!==null).length,days:median(rows.flatMap(r=>r.age===null?[]:[Math.floor(r.age)]))
 });
 return {n:unique.length,top:series(unique.filter(c=>c.rank<=8)),control:series(unique.filter(c=>c.rank>=16&&c.rank<=23))};
}
export function compareOrder(rows:{rank:number;item:Peer}[],at:string){
 const available=rows.flatMap(({rank,item:r})=>{
  const days=(Date.parse(at)-Date.parse(r.published||""))/86400000;
  if(r.price!==0||r.likes===null||r.comments===null||!Number.isFinite(days)||days<0)return [];
  return [{rank,days,likes:r.likes,score:(r.likes+.2*r.comments)/Math.pow(1+days,.9)}];
 });
 const pairs=[];
 for(const a of available.filter(x=>x.rank<=8))for(const b of available.filter(x=>x.rank>=16&&x.rank<=23)){
  if(Math.abs(a.days-b.days)>Math.max(3,.25*Math.max(a.days,b.days)))continue;
  pairs.push({diff:a.score-b.score,likes:a.likes-b.likes});
 }
 const tally=(key:"diff"|"likes")=>({wins:pairs.filter(p=>p[key]>0).length,ties:pairs.filter(p=>p[key]===0).length});
 return {eligible:available.length,pairs:pairs.length,model:tally("diff"),likes:tally("likes")};
}
