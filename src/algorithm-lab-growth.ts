import type { Snapshot } from "./algorithm-lab-diagnosis";
function median(v:number[]){const a=[...v].sort((a,b)=>a-b);return a.length%2?a[(a.length-1)/2]:(a[a.length/2-1]+a[a.length/2])/2;}
function group(s:Snapshot,g:string){return g==="own"?s.own:s.benchmark.filter(x=>x.group===g);}
export function pairedGrowth(previous:Snapshot,current:Snapshot,g:string,metric:"likes"|"comments"){
 if(Date.parse(current.at)<=Date.parse(previous.at))return {n:0,value:null};
 const prev=new Map(group(previous,g).map(a=>[a.id,a]));
 const data=group(current,g).flatMap(a=>{const b=prev.get(a.id);const x=a[metric],y=b?.[metric],days=(Date.parse(a.metadataAt||"")-Date.parse(b?.metadataAt||""))/86400000;return typeof x==="number"&&typeof y==="number"&&Number.isFinite(days)&&days>0?[(x-y)/days]:[];});
 return {n:data.length,value:data.length>=3?median(data):null};
}
