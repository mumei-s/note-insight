import type { Snapshot } from "./algorithm-lab-diagnosis";
import type { Sample, StudioEvidence } from "./algorithm-lab-studio";

// A code identifies one observed article within this memo, never its author.
export type PeerPlacement={day:string;kind:"home"|"category";term:string;code:string;category:string};
export function parsePeerPlacements(input:string):{rows:PeerPlacement[];ignored:number}{
 const today=new Date(Date.now()+9*3600000).toISOString().slice(0,10);
 const label=(s:string)=>/^[\p{L}\p{N}ー・]{1,35}$/u.test(s)&&
  !/^(?:n[0-9a-f]{12}|[0-9a-f]{16,}|\d+|https?|www)$/i.test(s);
 const rows:PeerPlacement[]=[],seen=new Set<string>();
 let ignored=0;
 for(const line of input.split(/\r\n?|\n/)){
  if(!line.trim())continue;
  const fields=line.trim().split(/\s+/);
  const [day,where,rawTerm="",code="",rawCategory=""]=fields;
  const term=rawTerm.normalize("NFKC"),category=rawCategory.normalize("NFKC");
  const kind=where==="ホーム"?"home":where==="カテゴリ"?"category":null;
  const date=Date.parse(day+"T00:00:00Z");
  if(!kind||fields.length!==(kind==="home"?4:5)||!/^\d{4}-\d{2}-\d{2}$/.test(day)||
     !Number.isFinite(date)||new Date(date).toISOString().slice(0,10)!==day||day>today||
     !label(term)||!(/^[A-Z]\d{0,3}$/.test(code))||kind==="category"&&!label(category)){
   ignored++;continue;
  }
  const key=[day,kind,term.toLowerCase(),code,category.toLowerCase()].join("|");
  if(seen.has(key)){ignored++;continue;}
  seen.add(key);rows.push({day,kind,term,code,category});
 }
 return {rows,ignored};
}

// Preserve the public listing's positions even when some authors or observations are excluded.
export function publicPeerSample(archive:unknown,topic:string,access:"free"|"paid"|"unknown"):StudioEvidence|null {
 const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
 const validTime=(v:unknown):v is string=>typeof v==="string"&&/^\d{4}-\d\d-\d\dT/.test(v)&&Number.isFinite(Date.parse(v));
 const count=(v:unknown)=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0?v:null;
 const keyword=topic.normalize("NFKC").trim();
 if(!record(archive)||archive.kind!=="topic"||!keyword||archive.topic!==keyword||!validTime(archive.at)||
    !Array.isArray(archive.surfaces)||!Array.isArray(archive.articles))return null;
 const page=archive.surfaces.find(s=>s?.kind==="keyword"&&s.status==="ok");
 if(!page||!validTime(page.at)||!Array.isArray(page.urls))return null;
 const rows=new Map<string,Record<string,unknown>>();
 for(const a of archive.articles){
  if(a?.group==="peer"&&a.status==="ok"&&typeof a.url==="string"&&validTime(a.observedAt)&&record(a.metrics))rows.set(a.url,a.metrics);
 }
 const authors=new Set<string>(),top:Sample[]=[],control:Sample[]=[];
 for(const [i,url] of page.urls.slice(0,23).entries()){
  if(i>=8&&i<15)continue;
  const author=typeof url==="string"&&/^https:\/\/note\.com\/([a-z0-9_-]+)\/n\/n[a-f0-9]{12}$/i.exec(url)?.[1].toLowerCase();
  const m=rows.get(url);
  if(!author||author==="ss_yr"||authors.has(author)||!m)continue;
  const price=count(m.price);
  if(access==="free"&&price!==0||access==="paid"&&(price===null||price===0))continue;
  const tags=Array.isArray(m.tags)?[...new Set(m.tags.filter((v):v is string=>typeof v==="string"&&/^[\p{L}\p{N}ー_]{2,35}$/u.test(v)&&v.toLowerCase()!==author&&!/^n[a-f0-9]{12}$/i.test(v)))]:null;
  const sample:Sample={titleChars:count(m.titleChars),bodyChars:count(m.bodyChars),introChars:count(m.introChars),headings:count(m.headings),linkedNotes:count(m.linkedNotes),
   likes:count(m.likes),comments:count(m.comments),ratings:count(m.ratings),price,tags};
  if(Object.values(sample).every(v=>v===null))continue;
  authors.add(author);
  (i<8?top:control).push(sample);
 }
 return authors.size?{keyword,at:page.at,depth:page.urls.length,top,control}:null;
}

function median(v:number[]){const a=[...v].sort((a,b)=>a-b);return a.length%2?a[(a.length-1)/2]:(a[a.length/2-1]+a[a.length/2])/2;}
function group(s:Snapshot,g:string){return g==="own"?s.own:s.benchmark.filter(x=>x.group===g);}
export function pairedGrowth(previous:Snapshot,current:Snapshot,g:string,metric:"likes"|"comments"){
 if(Date.parse(current.at)<=Date.parse(previous.at))return {n:0,value:null};
 const prev=new Map(group(previous,g).map(a=>[a.id,a]));
 const data=group(current,g).flatMap(a=>{const b=prev.get(a.id);const x=a[metric],y=b?.[metric],days=(Date.parse(a.metadataAt||"")-Date.parse(b?.metadataAt||""))/86400000;return typeof x==="number"&&typeof y==="number"&&Number.isFinite(days)&&days>0?[(x-y)/days]:[];});
 return {n:data.length,value:data.length>=3?median(data):null};
}

export type TrendMetric="likes"|"comments"|"coverage";
export function articleTrends(runs:{at:string;snapshot:Snapshot}[],metric:TrendMetric){
 const ordered=[...runs].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
 // Coverage must use the same successful, confirmed surfaces across the selected runs.
 const common=ordered.length?ordered[0].snapshot.surfaces.filter(s=>s.ok&&ordered.every(r=>r.snapshot.surfaces.some(x=>x.ok&&x.keyword===s.keyword))).map(s=>s.keyword):[];
 const all=new Map<string,{id:string;label:string;group:string;points:{at:string;value:number|null}[]}>();
 for(const r of ordered){
  for(const a of [...r.snapshot.own,...r.snapshot.benchmark]){
   let row=all.get(a.id);
   if(!row){row={id:a.id,label:a.group==="own"?a.title||"自記事":a.group==="reference"?"研究対象A":"比較記事 "+String([...all.values()].filter(x=>x.group!=="own"&&x.group!=="reference").length+1).padStart(2,"0"),group:a.group,points:[]};all.set(a.id,row);}
   row.group=a.group;
   if(a.group==="own"&&a.title)row.label=a.title;
   const value=metric==="coverage"?common.length&&common.every(k=>Object.prototype.hasOwnProperty.call(a.positions,k))?common.filter(k=>typeof a.positions[k]==="number").length:null:a[metric];
   const at=metric==="coverage"?r.at:a.metadataAt;
   if(at&&Number.isFinite(Date.parse(at))&&typeof value==="number"&&Number.isFinite(value)&&!row.points.some(p=>p.at===at))row.points.push({at,value});
  }
 }
 return {rows:[...all.values()],common:common.length};
}
