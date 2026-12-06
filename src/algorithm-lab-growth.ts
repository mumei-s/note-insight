import type { Snapshot } from "./algorithm-lab-diagnosis";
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
