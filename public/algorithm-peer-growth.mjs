// Measured growth of independent other creators, never own data or rank alone.
// Only compact aggregates leave this module.
const valid=n=>typeof n==="number"&&Number.isFinite(n)&&n>=0;
const normal=s=>String(s||"").normalize("NFKC").trim().toLowerCase();
const med=a=>{a=a.filter(valid).sort((x,y)=>x-y);return a.length<3?null:a.length%2?a[(a.length-1)/2]:(a[a.length/2-1]+a[a.length/2])/2};
const summary=rows=>{
 const keys=["titleChars","bodyChars","introChars","headings","comments","linkedNotes"];
 const stat=key=>{const a=rows.map(x=>x[key]).filter(valid);return {n:a.length,median:med(a)}};
 return {n:rows.length,metrics:Object.fromEntries(keys.map(k=>[k,stat(k)])),growthPerDay:stat("rate"),tagCount:stat("tagCount")};
};
export function peerGrowthSummary(rows,topic,access,now=Date.now()){
 const empty={status:"insufficient",topic,access,at:null,oldestAt:null,freshness:"unavailable",pairedArticles:0,pairs:0,top:null,control:null,commonTags:[],tagSample:0};
 if(!["free","paid"].includes(access)||!topic)return empty;
 const byArticle=new Map();
 for(const r of rows||[]){
  if(r.group!=="peer"||!r.id||!r.author||normal(r.author)==="ss_yr"||normal(r.topic)!==normal(topic)||!valid(r.likes)||!valid(r.price)||!valid(r.age)||!Number.isFinite(Date.parse(r.at))||(access==="free"?r.price!==0:r.price<=0))continue;
  const z=byArticle.get(r.id)||[];z.push(r);byArticle.set(r.id,z);
 }
 const eligible=[];
 for(const copies of byArticle.values()){
  const observations=[...new Map(copies.sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)).map(x=>[x.at,x])).values()];
  const current=observations.at(-1);if(!current)continue;
  const previous=observations.slice(0,-1).reverse().find(x=>{
   const h=(Date.parse(current.at)-Date.parse(x.at))/3600000;
   return h>=24&&h<=168&&x.author===current.author&&x.price===current.price;
  });
  if(!previous||current.likes<previous.likes)continue;
  const hours=(Date.parse(current.at)-Date.parse(previous.at))/3600000;
  eligible.push({...current,rate:(current.likes-previous.likes)*24/hours,tagCount:Array.isArray(current.tags)?current.tags.length:valid(current.tags)?current.tags:null});
 }
 const at=eligible.map(x=>x.at).sort((a,b)=>Date.parse(a)-Date.parse(b)).at(-1)||null;
 const sorted=eligible.filter(x=>Date.parse(at)-Date.parse(x.at)<=72*3600000).sort((a,b)=>b.rate-a.rate||Date.parse(b.at)-Date.parse(a.at));
 const used=new Set(),high=[],low=[];
 for(const a of sorted){
  if(used.has(a.author)||a.rate<=0)continue;
  const b=[...sorted].reverse().find(x=>x.author!==a.author&&!used.has(x.author)&&x.rate<a.rate&&Math.abs(a.age-x.age)<=Math.max(3,.25*Math.max(a.age,x.age))&&Math.abs(Date.parse(a.at)-Date.parse(x.at))<=48*3600000);
  if(!b)continue;
  high.push(a);low.push(b);used.add(a.author);used.add(b.author);if(high.length===8)break;
 }
 if(high.length<3)return {...empty,at,pairedArticles:eligible.length,pairs:high.length};
 const named=high.filter(x=>Array.isArray(x.tags)),counts=new Map();
 for(const r of named)for(const tag of new Set(r.tags.filter(t=>typeof t==="string"&&/^[\p{L}\p{N}ー_]{2,35}$/u.test(t))))counts.set(tag,(counts.get(tag)||0)+1);
 const pairedTimes=[...high,...low].map(r=>r.at).sort((a,b)=>Date.parse(a)-Date.parse(b));
 const oldestAt=pairedTimes[0],cohortAt=pairedTimes.at(-1);
 const age=now-Date.parse(oldestAt),latestAge=now-Date.parse(cohortAt);
 const freshness=age>=0&&latestAge>=0&&age<=72*3600000?"current":"historical";
 return {status:"ok",topic,access,at:cohortAt,oldestAt,freshness,pairedArticles:eligible.length,pairs:high.length,top:summary(high),control:summary(low),commonTags:[...counts].filter(([,n])=>n>=3).sort((a,b)=>b[1]-a[1]).slice(0,12).map(([tag,n])=>({tag,n})),tagSample:named.length,limits:"同テーマ・同無料有料区分の他者、1作者1記事。24〜168時間の実測スキ増分を日換算し、近い公開後日数と観測時刻の対で比較。PV・流入・因果・順位保証ではない。"};
}

