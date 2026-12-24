const DAY=86400000,JST=9*3600000;
export const calendarDay=(ms:number)=>Math.floor((ms+JST)/DAY)*DAY-JST;
export const dateString=(ms:number)=>new Date(ms+JST).toISOString().slice(0,10);
const weekdays=["日","月","火","水","木","金","土"];
export function combine(parts:any[],period:number,now:number){
 const today=calendarDay(now),end=today+DAY,start=end-period*DAY,recent=end-7*DAY,previous=end-14*DAY;
 const day=(v:string)=>Date.parse(v+"T00:00:00+09:00"),selected=(v:string)=>day(v)>=start&&day(v)<end;
 const kinds:Record<string,number>=Object.create(null),days:Record<string,number>=Object.create(null),hours=Array(24).fill(0),week=Array(7).fill(0);
 const actors=new Map<string,{name:string,url:string,count:number,last:number}>();let exact=0,total=0,recent7=0,prev7=0;
 for(const part of parts){
  for(const [d,k,n,x] of part.k||[]){const at=day(d);if(at>=recent&&at<end)recent7+=n;else if(at>=previous&&at<recent)prev7+=n;if(!selected(d))continue;kinds[k]=(kinds[k]||0)+n;days[d]=(days[d]||0)+n;exact+=x;total+=n;week[new Date(at+JST).getUTCDay()]+=n;}
  for(const [d,key,n,last,name,url] of part.a||[]){if(!selected(d))continue;const old=actors.get(key);actors.set(key,{name:old&&old.last>last?old.name:name,url:old&&old.last>last?old.url:url,count:(old?.count||0)+n,last:Math.max(last,old?.last||0)});}
  for(const [d,h,n] of part.h||[]){if(selected(d)&&h>=0&&h<24)hours[h]+=n;}
 }
 const types=Object.entries(kinds).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])),people=[...actors.values()].sort((a,b)=>b.count-a.count||b.last-a.last),sum=(predicate:(k:string)=>boolean)=>types.reduce((n,[k,v])=>n+(predicate(k)?v:0),0),by=(k:string)=>kinds[k]||0;
 const last14=Array.from({length:Math.min(period,14)},(_,i)=>{const k=dateString(end-(Math.min(period,14)-i)*DAY);return{k,label:k.slice(5).replace("-","/"),v:days[k]||0}});
 return {sample:total,total,sourceTotal:total,truncated:false,coverage:100,period,scope:"saved-note-notifications",fullHistory:false,calendarDays:true,
  recent7,prev7,comments:sum(k=>["comment","reply","reply_self","reply_other","reply_unknown","membership_board_reply"].includes(k)),membership:sum(k=>k.startsWith("membership_")),money:by("purchase")+by("tip"),likes:sum(k=>["like","comment_like"].includes(k)||k.startsWith("membership_reaction")),follows:by("follow"),other:by("other"),ownArticleAdds:by("my_article_magazine_added"),membershipJoins:by("membership_join"),exactTimeCount:exact,classifiedRate:total?100*(total-by("other"))/total:0,
  people:people.length,repeatPeople:people.filter(x=>x.count>1).length,activeDays:Object.keys(days).length,kindCounts:kinds,topTypes:types.slice(0,10),topActors:people.slice(0,12),peakHour:total?hours.indexOf(Math.max(...hours)):null,weekName:total?weekdays[week.indexOf(Math.max(...week))]:null,topActorShare:total?(people[0]?.count||0)*100/total:0,week:week.map((v,i)=>({k:weekdays[i]+"曜",v})),timeBands:["深夜 0–5","朝 6–11","昼 12–17","夜 18–23"].map((k,i)=>({k,v:hours.slice(i*6,i*6+6).reduce((a,b)=>a+b,0)})),last14,dailyCounts:Object.entries(days).sort().map(([date,count])=>({date,count})),computedAt:new Date(now).toISOString(),aggregation:"capture-chunks",deduplication:"within-capture-chunk"};
}
