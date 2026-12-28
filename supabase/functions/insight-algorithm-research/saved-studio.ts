import {load} from "npm:cheerio@1.0.0/slim";
const ROOT="https://note.com";
const idRE=/^n[0-9a-f]{12}$/i, accountRE=/^[a-z0-9_-]{1,80}$/i;
const clean=(v:unknown,n=100)=>typeof v==="string"?v.normalize("NFKC").trim().slice(0,n):"";
const iso=(v:unknown)=>typeof v==="string"&&Number.isFinite(Date.parse(v))&&Date.parse(v)<=Date.now()+60000?new Date(v).toISOString():null;
const parseArticle=(v:unknown)=>{const m=clean(v,400).match(/^https:\/\/note\.com\/([a-z0-9_-]+)\/n\/(n[0-9a-f]{12})(?:[/?#]|$)/i);return m?{account:m[1].toLowerCase(),id:m[2].toLowerCase()}:null};
const tag=(v:unknown)=>{const t=clean(v,80).replace(/^[#＃]/,"");return /^[\p{L}\p{N}ー_]{2,35}$/u.test(t)?t:""};
const uniq=<T>(v:T[])=>[...new Set(v)];
type Row={member_id:string;kind:string;surface_key:string;observed_at:string;payload:any};
const check=(r:any)=>{if(r.error)throw Error(r.error.code||"SAVED_CONTEXT");return r.data||[]};
export function normalizeObservation(input:any,account:string,member:string):Row|null{
 const at=iso(input?.at),kind=clean(input?.kind),surface=clean(input?.surface,120);
 if(!at||!["home","popular","new","paste"].includes(kind))return null;
 if(kind==="paste"){
  const a=parseArticle(input.articleUrl);if(!a||a.account!==account)return null;
  const authors=uniq((Array.isArray(input.links)?input.links.slice(0,250):[]).map(parseArticle).filter((x:any)=>x&&x.account!==account).map((x:any)=>x.account)) as string[];
  const cutoff=iso(input.cutoff);
  return {member_id:member,kind,surface_key:a.id,observed_at:at,payload:{authors,cutoff:cutoff&&cutoff<=at?cutoff:null,articleId:a.id}};
 }
 if(kind!=="home"&&!tag(surface))return null;
 const positions=(Array.isArray(input.positions)?input.positions.slice(0,20):[]).flatMap((v:any,i:number)=>{const a=parseArticle(v?.url);return a&&a.account===account?[{id:a.id,position:i+1}]:[]});
 return {member_id:member,kind,surface_key:kind==="home"?"home":surface,observed_at:at,payload:{positions,scope:"本人ログイン画面の抽出順",depth:Math.min(20,Array.isArray(input.positions)?input.positions.length:0)}};
}
async function refreshCommon(db:any,previous:Row|null,topic:string){
 // One shared successful cache, and only on explicit update; no user-specific crawl.
 if(previous&&Date.now()-Date.parse(previous.observed_at)<6*3600000&&(!topic||previous.payload?.topic===topic))return previous;
 const claim=await db.rpc("insight_studio_claim_common");if(claim.error||!claim.data)return previous;
 const at=new Date().toISOString(),entries:any[]=[],status:Record<string,string>={};
 async function page(path:string){const r=await fetch(ROOT+path,{headers:{Accept:"text/html","Accept-Language":"ja"},redirect:"error",signal:AbortSignal.timeout(4000)});if(!r.ok)throw Error("HTTP");if(Number(r.headers.get("age")||0)>3600)throw Error("STALE_CACHE");return load(await r.text());}
 const safePath=(v:string)=>{try{const u=new URL(v,ROOT);return u.origin===ROOT?u.pathname+u.search:""}catch{return ""}};
 const getTag=(href:string)=>{const m=safePath(href).match(/^\/(?:tag|hashtag)\/([^/?#]+)\/?(?:\?|$)/);try{return m?tag(decodeURIComponent(m[1])):""}catch{return ""}};
 const add=(kind:string,term:string,source:string,category="",position?:number)=>{if(term&&!entries.some(e=>e.kind===kind&&e.term===term&&e.category===category))entries.push({kind,term,source:ROOT+source,category,at,position})};
 const jobs=await Promise.allSettled([page("/trend"),page("/")]);
 if(jobs[0].status==="fulfilled"){
  const $=jobs[0].value;
  for(const a of $("a[href]").toArray()){const t=getTag($(a).attr("href")||""),label=$(a).text().trim();if(t&&/^\d{1,2}\s*\S/.test(label))add("trend",t,"/trend","",entries.filter(x=>x.kind==="trend").length+1);if(entries.length>=20)break;}
  status.trend=entries.length?"observed":"unparsed";
 }else status.trend="unavailable";
 if(jobs[1].status==="fulfilled"){
  const $=jobs[1].value;const categories=new Map<string,string>();let contest="";
  for(const a of $("a[href]").toArray()){
   const path=safePath($(a).attr("href")||""),label=clean($(a).text(),35);
   if(/^\/(?:category|categories)\/[a-z0-9_-]+\/?$/i.test(path)&&label)categories.set(path,label);
   if(/^\/contest\/?$/i.test(path))contest=path;
  }
  // Explicitly labeled official category sections on the public home, with a bounded number of linked category pages.
  const sections=$("main section,main [data-name]").toArray().slice(0,150);
  for(const s of sections){const heading=clean($(s).find("h2,h3").first().text(),45);if(!heading||!/(注目|トピック|カテゴリ)/.test(heading))continue;for(const a of $(s).find("a[href]").toArray().slice(0,30))add("category",getTag($(a).attr("href")||""),"/",heading);}
  const tasks=[...Array.from(categories).slice(0,2).map(([p,c])=>({p,c,kind:"category"})),...(contest?[{p:contest,c:"公式お題・コンテスト",kind:"contest"}]:[])];
  await Promise.allSettled(tasks.map(async({p,c,kind})=>{const $=await page(p);for(const a of $("main a[href]").toArray().slice(0,180))add(kind,getTag($(a).attr("href")||""),p,c);}));
  status.category=entries.some(x=>x.kind==="category")?"observed":"unparsed";
  status.contest=entries.some(x=>x.kind==="contest")?"observed":"unparsed";
 }else{status.category="unavailable";status.contest="unavailable";}
 // Keyword lists saved by the current research collector have no verified sort label.
 // Never re-label those as popular/new. Actual signed-in ranks arrive via a local capture.
 status.popular="unverified";status.new="unverified";
 const rankings:any[]=[];
 if(tag(topic))try{
  const path="/hashtag/"+encodeURIComponent(topic),$=await page(path);
  const tabs=new Map<string,string>();
  for(const a of $("a[href]").toArray()){
   const title=clean($(a).text(),16),href=safePath($(a).attr("href")||"");
   if(!href.startsWith(path)&&!href.startsWith("/tag/"+encodeURIComponent(topic)))continue;
   if(/^(人気|人気順)$/.test(title))tabs.set("popular",href);
   if(/^(新着|新着順)$/.test(title))tabs.set("new",href);
  }
  await Promise.allSettled([...tabs].map(async([kind,href])=>{
   const $=await page(href);
   const selected=$("[aria-selected=true],[aria-current=page],[aria-current=true]").toArray().some(el=>kind==="popular"?/^(人気|人気順)$/.test(clean($(el).text(),16)):/^(新着|新着順)$/.test(clean($(el).text(),16)));
   if(!selected)return;
   const urls=uniq($("main a[href]").toArray().map(a=>{try{return new URL($(a).attr("href")||"",ROOT).href}catch{return""}}).filter(u=>parseArticle(u))).slice(0,20);
   if(!urls.length)return;
   add(kind,topic,href);status[kind]="observed";
   rankings.push({kind,term:topic,at,depth:urls.length,positions:urls.map((u,i)=>({...parseArticle(u),position:i+1}))});
  }));
 }catch{/* No verified public rank */}

 const preserved=(previous?.payload?.entries||[]).filter((x:any)=>status[x.kind]!=="observed");
 const all=[...entries,...preserved].slice(0,160);
 const row:Row={member_id:"public",kind:"common",surface_key:"shared",observed_at:at,payload:{entries:all,status,topic,rankings:[...rankings,...(previous?.payload?.rankings||[]).filter((x:any)=>!rankings.some(y=>y.kind===x.kind&&y.term===x.term&&y.at===x.at))].slice(0,12)}};
 check(await db.from("insight_studio_observations").upsert(row,{onConflict:"member_id,kind,surface_key"}));return row;
}

// Evidence is article-level, never account-level referrer totals. Only an explicit
// note tag-page URL can be counted as direct traffic; a domain such as note.com
// or no referrer cannot identify a tag. All other observations are associations.
function tagSource(v:unknown){
 if(typeof v!=="string")return "";
 try{
  const u=new URL(v);if(u.origin!==ROOT||u.username||u.password)return "";
  const m=u.pathname.match(/^\/(?:tag|hashtag)\/([^/]+)\/?$/u);
  return m?tag(decodeURIComponent(m[1])):"";
 }catch{return "";}
}
const nonnegative=(v:unknown)=>typeof v==="number"&&Number.isFinite(v)&&v>=0;
function metricValue(m:any,s:any,k:string,alias:string):number|null{
 const v=m[k],available=m.extra?.availableMetrics;
 if(typeof v!=="number"||!Number.isFinite(v)||v<0)return null;
 if(available?.[alias]===false||available?.[k]===false)return null;
 if(available?.[alias]===true||available?.[k]===true)return v;
 return s.dashboard_schema_version>=5&&s.available?.[alias]===true&&v>0?v:null;
}
export type TagTraffic={at:string;status:"ok"|"unavailable";articleCount:number;rankCount:number;tags:{term:string;directArticles:number;directPv:number|null;directPvPerDay:number|null;matchedArticles:number;matchedWindows:number;medianPvPerDay:number|null;medianImpressionsPerDay:number|null;medianConcurrentTags:number|null;at:string}[]};
export function summarizeTagTraffic(account:string,snapshots:any[],rows:any[],common:any[],observations:any[],now=Date.now()):TagTraffic{
 const result:TagTraffic={at:new Date(now).toISOString(),status:"ok",articleCount:0,rankCount:0,tags:[]};
 const isoTime=(v:unknown)=>typeof v==="string"?Date.parse(v):NaN;
 const validTime=(t:number)=>Number.isFinite(t)&&t<=now&&t>=now-28*86400000;
 const snapshotsById=new Map(snapshots.map(s=>[String(s.id),s]));
 const byArticle=new Map<string,any[]>();
 for(const m of rows){
  const a=parseArticle(m.url),s=snapshotsById.get(String(m.snapshot_id));if(!a||a.account!==account||!s||m.content_type!=="article")continue;
  // Official collection time, not the device capture time. Incomplete windows
  // are not zeros; a missing article never becomes a zero-PV measurement.
  const t=isoTime(s.official_collected_at),start=isoTime(s.period_start),end=isoTime(s.period_end);
  const days=(end-start)/86400000+1;
  if(!validTime(t)||!Number.isFinite(days)||days<1||days>31)continue;
  const list=byArticle.get(a.id)||[];
  list.push({m,s,t,days,period:[s.period_type,s.period_start,s.period_end].join("|"),pv:metricValue(m,s,"page_views","pageViews"),impressions:metricValue(m,s,"impressions","impressions")});
  byArticle.set(a.id,list);
 }
 result.articleCount=byArticle.size;
 const events=new Map<string,{id:string;term:string;t:number}>();
 const add=(kind:any,term:any,at:any,positions:any,depth:any,publicPage:boolean)=>{
  const k=tag(term),t=isoTime(at);
  if(!["popular","new"].includes(kind)||!k||!validTime(t)||!Array.isArray(positions)||!Number.isInteger(depth)||depth<1)return;
  for(const p of positions.slice(0,50)){
   if(publicPage&&p.account!==account)continue;
   if(!idRE.test(String(p.id))||!byArticle.has(String(p.id))||!Number.isInteger(p.position)||p.position<1||p.position>Math.min(depth,50))continue;
   const id=String(p.id);events.set([id,k.toLowerCase(),t].join("|"),{id,term:k,t});
  }
 };
 for(const r of common.slice(0,24))add(r.kind,r.term,r.at,r.positions,r.depth,true);
 for(const o of observations.slice(0,40))for(const h of [{at:o.observed_at,data:o.payload},...(Array.isArray(o.payload?.history)?o.payload.history.slice(0,12):[])])add(o.kind,o.surface_key,h.at,h.data?.positions,h.data?.depth,false);
 result.rankCount=events.size;
 const stats=new Map<string,{term:string;direct:Map<string,{pv:number;rate:number;t:number}>;matched:Map<string,{pv:number;imps:number|null;concurrent:number;t:number}>;windows:Set<string>;t:number}>();
 const item=(term:string,t:number)=>{
  const key=term.toLowerCase(),x=stats.get(key)||{term,direct:new Map(),matched:new Map(),windows:new Set(),t};
  x.t=Math.max(x.t,t);stats.set(key,x);return x;
 };
 for(const [id,list] of byArticle){
  list.sort((a,b)=>b.t-a.t||a.days-b.days);
  // The most recent comparable observation for each article only. Never add
  // overlapping 7/28-day totals, or infer a missing source from other articles.
  const latest=list.find(x=>x.pv!==null&&Array.isArray(x.m.traffic_sources)&&x.m.traffic_sources.some((f:any)=>tagSource(f?.source)&&nonnegative(f.pv)))||list[0],direct=new Map<string,number>();
  for(const f of Array.isArray(latest.m.traffic_sources)?latest.m.traffic_sources.slice(0,50):[]){
   const k=tagSource(f?.source);
   if(k&&nonnegative(f.pv))direct.set(k,Math.max(direct.get(k)||0,f.pv));
  }
  for(const [k,pv] of direct){
   if(latest.pv===null||pv>latest.pv)continue;
   item(k,latest.t).direct.set(id,{pv,rate:pv/latest.days,t:latest.t});
  }
  // Same official period, 30 min–48 h, article present and both exact PVs.
  // At most one non-overlapping most recent interval per tag/article.
  const found=new Set<string>();
  for(const end of list){
   const start=list.find(x=>x.period===end.period&&x.t<end.t&&end.t-x.t>=1800000&&end.t-x.t<=172800000&&x.pv!==null);
   if(!start||end.pv===null||end.pv<start.pv)continue;
   if(start.impressions!==null&&end.impressions!==null&&end.impressions<start.impressions)continue;
   const relevant=[...events.values()].filter(x=>x.id===id&&x.t>=start.t&&x.t<=end.t);
   const distinct=new Map(relevant.map(e=>[e.term.toLowerCase(),e]));
   const hours=(end.t-start.t)/3600000;
   for(const [key,e] of distinct){
    if(found.has(key))continue;found.add(key);
    const s=item(e.term,end.t);
    // Multiple simultaneously observed tags share one interval; the values are
    // descriptive article-growth rates, not PVs delivered by the tag.
    s.matched.set(id,{pv:(end.pv-start.pv)*24/hours,imps:start.impressions!==null&&end.impressions!==null?(end.impressions-start.impressions)*24/hours:null,concurrent:distinct.size,t:end.t});
    s.windows.add(id+"|"+start.t+"|"+end.t);
   }
  }
 }
 const median=(ns:number[])=>{ns.sort((a,b)=>a-b);return ns.length?(ns[Math.floor((ns.length-1)/2)]+ns[Math.ceil((ns.length-1)/2)])/2:null;};
 result.tags=[...stats.values()].map(s=>{
  const d=[...s.direct.values()],m=[...s.matched.values()];
  return {term:s.term,directArticles:d.length,directPv:d.length?d.reduce((n,x)=>n+x.pv,0):null,directPvPerDay:median(d.map(x=>x.rate)),matchedArticles:m.length,matchedWindows:s.windows.size,medianPvPerDay:median(m.map(x=>x.pv)),medianImpressionsPerDay:median(m.flatMap(x=>x.imps===null?[]:[x.imps])),medianConcurrentTags:median(m.map(x=>x.concurrent)),at:new Date(s.t).toISOString()};
 }).sort((a,b)=>b.directArticles-a.directArticles||b.matchedArticles-a.matchedArticles||Date.parse(b.at)-Date.parse(a.at)).slice(0,80);
 return result;
}
async function readTagTraffic(db:any,account:string,member:string,snapshots:any[],catalog:any[],common:Row|null):Promise<TagTraffic>{
 try{
  const ids=snapshots.map(s=>s.id),urls=uniq(catalog.map(x=>x.url)).slice(0,20);
  const [metric,obs]=await Promise.all([
   ids.length&&urls.length?db.from("insight_dashboard_article_snapshots").select("snapshot_id,url,content_type,impressions,page_views,traffic_sources,extra").in("snapshot_id",ids).in("url",urls).eq("content_type","article").limit(240):Promise.resolve({data:[]}),
   db.from("insight_studio_observations").select("kind,surface_key,observed_at,payload").eq("member_id",member).in("kind",["popular","new"]).order("observed_at",{ascending:false}).limit(40)
  ]);
  return summarizeTagTraffic(account,snapshots,check(metric),common?.payload?.rankings||[],check(obs));
 }catch{return {at:new Date().toISOString(),status:"unavailable",articleCount:0,rankCount:0,tags:[]};}
}

export async function savedStudio(db:any,identity:{account:string;member:string},b:any,readPublicBody?:(url:string)=>Promise<{markdown:string}>){
 const {account,member}=identity;
 const needTraffic=account==="ss_yr"&&(b.includeComparison===true||b.refresh===true);
 const article=idRE.test(clean(b.articleId))?clean(b.articleId).toLowerCase():"";
 const base=await Promise.all([
  db.from("insight_studio_observations").select("member_id,kind,surface_key,observed_at,payload").eq("member_id","public").eq("kind","common").eq("surface_key","shared").maybeSingle(),
  db.from("insight_notification_profiles").select("verified_at").eq("member_id",member).eq("note_urlname",account).maybeSingle(),
  db.from("insight_dashboard_snapshots").select("id,period_type,period_start,period_end,captured_at,official_collected_at,dashboard_schema_version,available:raw_data->availableTotals").eq("member_id",member).eq("confirmed",true).order("captured_at",{ascending:false}).limit(needTraffic?12:4),
  db.from("insight_public_articles").select("article_key,title,url,publish_at").eq("member_id",member).order("last_seen_at",{ascending:false}).limit(20),
  db.from("insight_algorithm_listing_observations").select("keyword,kind,observed_at").eq("status","ok").order("observed_at",{ascending:false}).limit(20),
 ]);
 let common:Row|null=base[0].error?null:base[0].data;
 const profile=base[1].error?null:base[1].data;
 const snapshots=check(base[2]),catalog=check(base[3]).filter((x:any)=>parseArticle(x.url)?.account===account);
 let linked=snapshots.length>0;
 if(!linked&&profile?.verified_at){
  // Public watchers also create profiles. A profile alone is not a proof of private note linkage.
  const [notice,previous]=await Promise.all([
   db.from("insight_notifications").select("id").eq("member_id",member).like("meta->>source","note-notification%").order("captured_at",{ascending:false}).limit(1),
   db.from("insight_studio_observations").select("surface_key").eq("member_id",member).limit(1)
  ]);
  linked=!!notice.data?.length||!!previous.data?.length;
 }
 let knowledge:unknown[]|undefined;if(account==="ss_yr"&&b.needKnowledge===true){const k=await db.from("insight_algorithm_lab_config").select("knowledge_seed").eq("owner_id","ss_yr").maybeSingle();if(!k.error&&Array.isArray(k.data?.knowledge_seed))knowledge=k.data.knowledge_seed;}
 if(b.refresh===true)common=await refreshCommon(db,common,clean(b.topic));
 // Device observation uploads are retired; old clients cannot cause new writes. Historical rows remain readable.
 const personal:any={linked,articleId:article||null,metrics:[],positions:[],reactions:null,paste:null};
 if(article){
  const match=catalog.find((x:any)=>x.article_key===article);
  // A selected older own article is verified by its owner-scoped catalog as well.
  const known=match||check(await db.from("insight_public_articles").select("article_key,url,title").eq("member_id",member).eq("article_key",article).limit(1))[0];
  if(known&&parseArticle(known.url)?.account===account){
   if(!match)catalog.push(known);
   if(b.readBody===true&&readPublicBody)try{const result=await readPublicBody(known.url);personal.publicBody=result.markdown.slice(0,30000);personal.publicBodyAt=new Date().toISOString();}catch{personal.publicBodyError=true;}
   if(linked){
   const ids=snapshots.slice(0,4).map((s:any)=>s.id);
   const [metric,obs]=await Promise.all([
    ids.length?db.from("insight_dashboard_article_snapshots").select("snapshot_id,article_key,url,impressions,page_views,likes,sales_yen,shares,traffic_sources,extra").in("snapshot_id",ids).in("article_key",[article,ROOT+"/"+account+"/n/"+article]).limit(4):Promise.resolve({data:[]}),
    db.from("insight_studio_observations").select("kind,surface_key,observed_at,payload").eq("member_id",member).or("kind.in.(home,popular,new),and(kind.eq.paste,surface_key.eq."+article+")").order("observed_at",{ascending:false}).limit(24)
   ]);
   personal.metrics=check(metric).flatMap((m:any)=>{if(parseArticle(m.url)?.account!==account)return [];const s=snapshots.find((x:any)=>x.id===m.snapshot_id);const available=m.extra?.availableMetrics;const val=(k:string,alias:string)=>{const v=m[k];if(available?.[alias]===true||available?.[k]===true)return v??null;if(available?.[alias]===false||available?.[k]===false)return null;return s.dashboard_schema_version>=5&&s.available?.[alias]===true&&typeof v==="number"&&v>0?v:null;};return [{at:s.official_collected_at||s.captured_at,period:s.period_type,start:s.period_start,end:s.period_end,impressions:val("impressions","impressions"),pv:val("page_views","pageViews"),likes:val("likes","likes"),salesYen:val("sales_yen","salesYen"),shares:val("shares","shares"),traffic:Array.isArray(m.traffic_sources)?m.traffic_sources.slice(0,12).map((x:any)=>({source:clean(x.source,60),pv:typeof x.pv==="number"?x.pv:null})):[]}];});
   for(const r of common?.payload?.rankings||[])for(const x of r.positions||[])if(x.account===account&&x.id===article)personal.positions.push({kind:r.kind,term:r.term,at:r.at,position:x.position,depth:r.depth,scope:"ログアウト公開面"});
   for(const o of check(obs)){if(o.kind==="paste"){personal.paste={at:o.observed_at,cutoff:o.payload.cutoff,authors:o.payload.authors.length};const r=await db.rpc("insight_studio_article_reactions",{p_member:member,p_article:article,p_authors:o.payload.authors,p_cutoff:o.payload.cutoff});if(!r.error)personal.reactions=r.data;}else for(const h of [{at:o.observed_at,data:o.payload},...(o.payload.history||[])])for(const p of h.data.positions||[])if(p.id===article)personal.positions.push({kind:o.kind,term:o.surface_key,at:h.at,position:p.position,depth:h.data.depth,scope:"本人ログイン画面の抽出順"});}
   if(!personal.reactions){const r=await db.rpc("insight_studio_article_reactions",{p_member:member,p_article:article,p_authors:[],p_cutoff:null});if(!r.error)personal.reactions=r.data;}
   }
  }
 }
 const entries=[...(common?.payload?.entries||[]),...(base[4].error?[]:base[4].data||[]).flatMap((x:any)=>tag(x.keyword)?[{kind:"saved",term:tag(x.keyword),category:"",at:x.observed_at,source:"保存済み掲載面（並び順未確認）"}]:[])];
 const tagTraffic=needTraffic&&linked?await readTagTraffic(db,account,member,snapshots,catalog,common):undefined;
 const participant=account==="ss_yr"?await db.rpc("insight_studio_participant_research",{p_keyword:clean(b.topic,35),p_refresh:b.refresh===true}):{data:null,error:null};
 const observationReceipt={received:Array.isArray(b.observations)?Math.min(12,b.observations.length):0,accepted:0,advanced:0,latestAt:null};
 return {ok:true,account,linked,knowledge,tagTraffic,observationReceipt,participantResearch:participant.error?null:participant.data,at:new Date().toISOString(),entries,status:common?.payload?.status||{},articles:catalog.map((x:any)=>({id:x.article_key,title:x.title})),personal};
}

