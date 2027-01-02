import { createClient } from "npm:@supabase/supabase-js@2.112.4";
const U=Deno.env.get("SUPABASE_URL")!,K=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,NOTE="https://note.com";
const db=createClient(U,K,{auth:{persistSession:false}}),ORIGIN="https://mumei-s.github.io",H={"Access-Control-Allow-Origin":ORIGIN,"Access-Control-Allow-Headers":"content-type,x-insight-token","Access-Control-Allow-Methods":"POST,OPTIONS","Content-Type":"application/json; charset=utf-8","Vary":"Origin"},out=(x:unknown,s=200)=>new Response(JSON.stringify(x),{status:s,headers:H});
async function sha(v:string){const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v));return[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("")}
async function auth(req:Request){const raw=req.headers.get("X-Insight-Token")||"";if(!raw)throw new Error("INSIGHT_LOGIN_REQUIRED");const{data:s}=await db.from("insight_member_sessions").select("application_id,expires_at,revoked_at").eq("token_hash",await sha(raw)).maybeSingle();if(!s||s.revoked_at||Date.parse(s.expires_at)<=Date.now())throw new Error("INSIGHT_SESSION_INVALID");const{data:a}=await db.from("insight_access_applications").select("id,note_id,status").eq("id",s.application_id).maybeSingle();if(!a||a.status!=="active")throw new Error("INSIGHT_MEMBER_INACTIVE");const noteId=String(a.note_id||"").toLowerCase();return{id:String(a.id),scope:noteId==="ss_yr"?"owner":String(a.id),noteId}}
function valid(v:any){if(!v)return null;const d=new Date(String(v));return Number.isNaN(d.getTime())?null:d.toISOString()}
const num=(v:any)=>Number.isFinite(Number(v))?Number(v):0;
async function liveCounts(noteId:string){const c=new AbortController(),timer=setTimeout(()=>c.abort(),12000);try{const r=await fetch(`${NOTE}/api/v2/creators/${encodeURIComponent(noteId)}`,{headers:{Accept:"application/json","User-Agent":"Mumei-S-note-INSIGHT/6.0 (+live-social-counts)"},cache:"no-store",signal:c.signal});if(!r.ok)throw new Error(`NOTE_${r.status}`);const j:any=await r.json(),d=j?.data??j??{};return{followers:num(d.followerCount??d.follower_count),followings:num(d.followingCount??d.following_count),at:new Date().toISOString()}}catch{return null}finally{clearTimeout(timer)}}
async function latestRuns(scope:string,noteId:string,refreshLive=true){const{data,error}=await db.from("insight_relation_sync_runs").select("direction,expected_count,received_count,complete,baseline,error,created_at,added_count,removed_count").eq("member_id",scope).order("created_at",{ascending:false}).limit(20);if(error)throw error;const latest:any={followers:null,followings:null};for(const r of data||[]){const d=String(r.direction||"");if((d==="followers"||d==="followings")&&!latest[d])latest[d]=r}const live=refreshLive?await liveCounts(noteId):null;if(live){for(const d of ["followers","followings"] as const){const count=live[d];latest[d]={...(latest[d]||{direction:d,received_count:0,complete:false,baseline:true,error:"RELATION_SCAN_PENDING",created_at:null,added_count:0,removed_count:0}),live_expected_count:count,live_count_at:live.at}}}return latest}
const PERSON_FIELDS="person_key,actor_name,actor_url,actor_image_url,active,last_seen_at,first_seen_at,last_changed_at,source_rank,direction";
function searchText(v:any){return String(v||"").normalize("NFKC").replace(/[^\p{L}\p{N}_@ -]/gu,"").trim().replace(/^@/,"").trim().slice(0,100)}
function evidence(row:any,run:any){
 const unknown=String(row.person_key||"").startsWith("unknown:"),provided=["authenticated_relationship","complete_snapshot","window_candidate"].includes(row.evidence)?row.evidence:null;
 const kind=unknown?"count_only":provided||(run?.complete===true?"complete_snapshot":"window_candidate");
 const exact=!unknown&&kind!=="window_candidate"&&(provided?row.identity_exact===true:run?.complete===true);
 return{...row,evidence:kind,identity_exact:exact,comparison_at:run?.created_at||null,comparison_complete:kind==="complete_snapshot"&&exact};
}
async function annotate(scope:string,rows:any[]){const ids=[...new Set(rows.map(r=>r.run_id).filter(Boolean))];if(!ids.length)return rows.map(r=>evidence(r,null));const{data,error}=await db.from("insight_relation_sync_runs").select("id,complete,created_at").eq("member_id",scope).in("id",ids);if(error)throw error;const runs=new Map((data||[]).map(r=>[String(r.id),r]));return rows.map(r=>evidence(r,runs.get(String(r.run_id))))}
async function savedPeople(scope:string,direction:string){
 const rows:any[]=[];for(let start=0;;start+=1000){const{data,error}=await db.from("insight_relations").select(PERSON_FIELDS).eq("member_id",scope).eq("direction",direction).order("person_key").range(start,start+999);if(error)throw error;rows.push(...(data||[]));if((data||[]).length<1000)break}return rows;
}
function investigationCandidates(people:any[],verified:any[],event:any){
 const byKey=new Map(verified.map(r=>[String(r.person_key),r])),eventAt=Date.parse(String(event.detected_at||""));
 if(!Number.isFinite(eventAt))return [];
 return people.flatMap(r=>{
  const first=Date.parse(r.first_seen_at||''),seen=Date.parse(r.last_seen_at||'');
  // A later positive list observation cannot establish this older drop. Keep
  // each observation in individual history, but don't reuse it as a candidate
  // for an unrelated count-only event.
  if(!Number.isFinite(first)||first>eventAt||Number.isFinite(seen)&&seen>=eventAt)return [];
  const v=byKey.get(String(r.person_key)),field=event.direction==='followers'?'is_follower':'is_following',verifiedAt=v?.[event.direction==='followers'?'follower_verified_at':'following_verified_at'],checked=Date.parse(verifiedAt||'');
  const known=typeof v?.[field]==='boolean'&&Number.isFinite(checked)&&(!Number.isFinite(seen)||checked>=seen);
  // A confirmed positive after the drop, or a confirmed negative before it,
  // does not bound a loss around this event.
  if(known&&(v[field]===true&&checked>=eventAt||v[field]===false&&checked<eventAt))return [];
  const absent=known&&v[field]===false&&checked>=eventAt;
  if(!absent&&r.active)return [];
  return [{...r,current_relation:absent?'absent':'unverified',verified_at:absent?verifiedAt:null,evidence:absent?(v?.[event.direction==='followers'?'follower_evidence':'following_evidence']||'saved_relationship'):'saved_window',assigned_to_event:false,candidate_source:'historical_interval',identity_exact:false}];
 }).sort((a,b)=>Number(b.current_relation==='absent')-Number(a.current_relation==='absent')||
  (a.current_relation==='absent'&&b.current_relation==='absent'?String(a.verified_at).localeCompare(String(b.verified_at)):0)||
  String(b.last_seen_at).localeCompare(String(a.last_seen_at))||a.person_key.localeCompare(b.person_key));
}
function sameRunWindowCandidates(people:any[],verified:any[],event:any,exits:any[]){
 const saved=new Map(people.map((r:any)=>[String(r.person_key),r])),checks=new Map(verified.map((r:any)=>[String(r.person_key),r]));
 const eventAt=Date.parse(String(event.detected_at||""));
 return exits.map((observation:any)=>{
  const key=String(observation.person_key||"");if(!key||key.startsWith("unknown:"))return null;
  const previous:any=saved.get(key)||{},check:any=checks.get(key)||{};
  const present=event.direction==="followers"?check.is_follower:check.is_following;
  const verifiedAtText=event.direction==="followers"?check.follower_verified_at:check.following_verified_at;
  const verifiedAt=Date.parse(String(verifiedAtText||""));
  const newer=Number.isFinite(eventAt)&&Number.isFinite(verifiedAt)&&verifiedAt>=eventAt;
  const laterSaved=Date.parse(String(previous.last_seen_at||""))>=eventAt;
  if(laterSaved||newer&&present===true||present===false&&Number.isFinite(verifiedAt)&&verifiedAt<eventAt)return null;
  const absent=newer&&present===false;
  return{...previous,person_key:key,actor_name:observation.actor_name||previous.actor_name||"noteユーザー",actor_url:observation.actor_url||previous.actor_url||null,actor_image_url:observation.actor_image_url||previous.actor_image_url||null,last_seen_at:previous.last_seen_at||null,current_relation:absent?"absent":"unverified",verified_at:absent?verifiedAtText:null,candidate_source:"same_scan_window_exit",identity_exact:false};
 }).filter(Boolean);
}
function matchingSocialPeople(rows:any[],query:string){
 const term=searchText(query).toLowerCase();
 if(!term)return rows;
 return rows.filter(row=>String(row.actor_name||"").normalize("NFKC").toLowerCase().includes(term)||String(row.actor_url||"").split("/")[3]?.toLowerCase().includes(term));
}
async function investigateUnknown(scope:string,key:string,page=1,query=""){
 const{data:event,error}=await db.from("insight_relation_events").select(EVENT_FIELDS).eq("member_id",scope).eq("person_key",key).order("detected_at",{ascending:false}).limit(1).maybeSingle();if(error)throw error;if(!event)throw new Error("EVENT_NOT_FOUND");
 const people=await savedPeople(scope,event.direction),verified:any[]=[];
 for(let start=0;;start+=1000){const r=await db.from("insight_social_current_people").select("person_key,is_following,is_follower,following_verified_at,follower_verified_at,following_evidence,follower_evidence").eq("member_id",scope).order("person_key").range(start,start+999);if(r.error)throw r.error;verified.push(...(r.data||[]));if((r.data||[]).length<1000)break}
 const{data:exits,error:exitError}=event.run_id==null?{data:[],error:null}:await db.from("insight_relation_events").select("person_key,actor_name,actor_url,actor_image_url").eq("member_id",scope).eq("run_id",event.run_id).eq("direction",event.direction).eq("event_type","removed").eq("change_count",0).limit(1000);
 if(exitError)throw exitError;
 const sameScan=sameRunWindowCandidates(people,verified,event,exits||[]),seen=new Set<string>();
 const candidates=[...sameScan,...investigationCandidates(people,verified,event)].filter((r:any)=>{const k=String(r.person_key||"");if(!k||seen.has(k))return false;seen.add(k);return true}),size=50;
 // Search after evidence checks and deduplication, before slicing. The
 // verification counts still describe the original unidentified event.
 const matches=matchingSocialPeople(candidates,query),candidatePages=Math.max(1,Math.ceil(matches.length/size)),candidatePage=Math.min(page,candidatePages);
 return{ok:true,personKey:key,event,relations:[],events:[],appliedQuery:query,candidates:matches.slice((candidatePage-1)*size,candidatePage*size),candidateTotal:matches.length,sameScanCandidates:sameScan.length,candidatePage,candidatePages,verifiedAbsent:candidates.filter(r=>r.current_relation==='absent').length,unverified:candidates.filter(r=>r.current_relation==='unverified').length,basis:"count_only_investigation",note:"最新と過去の保存名簿を照合し、同じ同期で枠外になった人物と、減少時点を挟む関係確認の候補を表示します。前後の証拠が一致しない人物は除外しますが、人数だけの減少を個人に割り当てるものではありません。"};
}
function currentRelationship(key:string,row:any){
 return{person_key:key,current_relation:row?.relation||"unknown",
  current_is_following:typeof row?.is_following==="boolean"?row.is_following:null,
  current_is_follower:typeof row?.is_follower==="boolean"?row.is_follower:null,
  current_verified_at:row?.checked_at||null,
  current_following_verified_at:row?.following_verified_at||null,
  current_follower_verified_at:row?.follower_verified_at||null,
  current_evidence:row?.evidence||null};
}
async function investigate(scope:string,key:string,page=1,query=""){
 if(key.startsWith("unknown:"))return investigateUnknown(scope,key,page,query);
 if(!key||key.length>400||key.startsWith("unknown:"))throw new Error("PERSON_REQUIRED");
 const [relations,events,history,current]=await Promise.all([
  db.from("insight_relations").select(PERSON_FIELDS).eq("member_id",scope).eq("person_key",key),
  db.from("insight_relation_history_current").select(HISTORY_FIELDS,{count:"exact"}).eq("member_id",scope).eq("person_key",key).order("detected_at",{ascending:false}).order("id",{ascending:false}).range((page-1)*50,page*50-1),
  db.from("insight_social_comparison_history").select("id,previous_following,previous_follower,is_following,is_follower,observed_at,observation_kind",{count:"exact"}).eq("member_id",scope).eq("person_key",key).order("observed_at",{ascending:false}).order("id",{ascending:false}).range((page-1)*50,page*50-1),
  db.from("insight_social_current_people").select("person_key,relation,is_following,is_follower,checked_at,following_verified_at,follower_verified_at,evidence").eq("member_id",scope).eq("person_key",key).maybeSingle()
 ]);if(relations.error)throw relations.error;// A common page can run past the shorter of these two histories.
 const pastEnd=(result:any)=>page>1&&result.error?.code==="PGRST103";
 if(events.error&&!pastEnd(events))throw events.error;
 if(history.error&&!pastEnd(history))throw history.error;if(current.error)throw current.error;
 return{ok:true,personKey:key,currentRelationship:currentRelationship(key,current.data),relations:relations.data||[],relationshipHistory:history.data||[],inspectionPage:page,inspectionPages:Math.max(1,Math.ceil(Math.max(history.count||0,events.count||0)/50)),events:await annotate(scope,events.data||[]),basis:"saved_comparisons",note:"保存した一覧と照合記録です。最新の関係は方向ごとの確認日時で別表示します。一覧から外れただけでは解除と決めつけません。解除・退会・ブロックなどの原因は断定しません。"};
}
async function windowPeople(scope:string,direction:string,window:string){
 let q=db.from("insight_relations").select(PERSON_FIELDS).eq("member_id",scope).eq("direction",direction);
 // The historic window must retain people who left the current note list.
 // Reversing the ranks of the active latest window returned the same 1,000
 // people twice and excluded precisely the archived identities being sought.
 if(window==="oldest")q=q.order("first_seen_at",{ascending:true}).order("person_key");
 else q=q.eq("active",true).order("source_rank",{ascending:true}).order("person_key");
 const{data,error}=await q.limit(1000);if(error)throw error;return data||[];
}
const EVENT_FIELDS="id,run_id,direction,event_type,person_key,actor_name,actor_url,actor_image_url,detected_at,change_count";
const HISTORY_FIELDS=EVENT_FIELDS+",evidence,identity_exact,source,evidence_window_start,current_relation,current_is_following,current_is_follower,current_verified_at,current_following_verified_at,current_follower_verified_at,current_evidence,current_direction_present,current_direction_verified_at,candidate_resolved";
async function windowEvents(scope:string,b:any,keys:string[]|null,offset:number,size:number){
 const direction=String(b.direction||"all"),change=b.action==="investigation"?"removed":String(b.change||"all"),from=valid(b.dateFrom),to=valid(b.dateTo),term=searchText(b.query);
 const chunks:(string[]|null)[]=keys===null?[null]:Array.from({length:Math.ceil(keys.length/80)},(_,i)=>keys.slice(i*80,(i+1)*80));
 let total=0;const rows:any[]=[];
 for(let i=0;i<chunks.length;i+=3){
  const results=await Promise.all(chunks.slice(i,i+3).map(async chunk=>{
   let q=db.from("insight_relation_history_current").select(HISTORY_FIELDS,{count:"exact"}).eq("member_id",scope).not("person_key","like","aggregate:%");
   if(chunk)q=q.in("person_key",chunk);
   
   if(direction==="followers"||direction==="followings")q=q.eq("direction",direction);
   if(change==="added"||change==="removed")q=q.eq("event_type",change);
   // Unidentified count drops and finite-window removal observations are a separate
   // investigation queue, never verified changes. Resolve candidates using the
   // latest dated relationship evidence in SQL before counting or paginating.
   if(b.action==="investigation")q=q.eq("identity_exact",false).eq("candidate_resolved",false);
   else if(change==="removed")q=q.eq("identity_exact",true);
   const policy=b.action!=="investigation"&&change!=="removed"&&change!=="added"?"event_type.eq.added,identity_exact.eq.true":null;
   const literal=term.replaceAll("_","\\_");
   const search=term?`actor_name.ilike.%${literal}%,actor_url.ilike.%${literal}%`:null;
   // PostgREST receives one logical parameter so a searched all-history view
   // cannot replace its confirmed-removal policy with the search condition.
   if(policy&&search)q=q.or(`and(or(${policy}),or(${search}))`);
   else if(policy||search)q=q.or((policy||search)!);
   if(from)q=q.gte("detected_at",from);if(to)q=q.lt("detected_at",to);
   q=q.order("detected_at",{ascending:false}).order("id",{ascending:false});
   if(chunk===null)return await q.range(offset,offset+size-1);
   const result=await q.range(0,Math.min(999,offset+size-1));if(result.error)return result;
   const data=[...(result.data||[])],needed=Math.min(result.count||0,offset+size);
   for(let start=data.length;start<needed;start+=1000){const next=await q.range(start,Math.min(start+999,needed-1));if(next.error)return next;if(!next.data?.length)break;data.push(...next.data)}
   return{...result,data};
  }));
  for(const r of results){if(r.error)throw r.error;total+=r.count||0;rows.push(...(r.data||[]))}
 }
 rows.sort((a,b)=>String(b.detected_at).localeCompare(String(a.detected_at))||String(b.id).localeCompare(String(a.id)));
 return{total,rows:await annotate(scope,keys===null?rows:rows.slice(offset,offset+size))};
}
async function historySummary(scope:string,b:any){
 const direction=["followers","followings"].includes(b.direction)?String(b.direction):"all";
 const{data,error}=await db.rpc("insight_social_history_summary",{p_member:scope,p_direction:direction,p_from:valid(b.dateFrom),p_to:valid(b.dateTo),p_query:searchText(b.query)||null});
 if(error)throw error;return data;
}
function comparisonWindow(current:any[],b:any){
 const window=b.window==='all'?'all':b.window==='latest'?'latest':'oldest',ascending=window!=='oldest',rank=(r:any)=>Number(r.following_rank??r.follower_rank??0);
 const all=current.filter(r=>window==='all'||r.relation!=='none').map(r=>({...r,lost_at:r.relation==='following_only'?r.lost_at||null:null,gained_at:r.relation==='mutual'?r.gained_at||null:null})).sort((a,b)=>Number(b.is_following===true)-Number(a.is_following===true)||(ascending?rank(a)-rank(b):rank(b)-rank(a))||a.person_key.localeCompare(b.person_key));
 // Select one shared window before tabs/search so changing filters cannot
 // silently substitute a different set of people.
 const selected=window==='all'?all:all.slice(0,1000),counts:any={all:selected.length,lost:0,following_only:0,mutual:0,follower_only:0,unknown:0,gained:0};
 for(const r of selected){counts[r.relation]=(counts[r.relation]||0)+1;if(r.lost_at)counts.lost++;if(r.gained_at)counts.gained++}
 const filter=String(b.relationship||'following_only'),term=searchText(b.query).toLowerCase();
 const rows=selected.filter(r=>(filter==='all'||filter==='lost'&&r.lost_at||filter==='gained'&&r.gained_at||r.relation===filter)&&(!term||String(r.actor_name||'').normalize('NFKC').toLowerCase().includes(term)||String(r.actor_url||'').split('/')[3]?.toLowerCase().includes(term)));
 return{rows,counts,window,windowTotal:selected.length,selfFollowingCount:all.filter(r=>r.is_following===true).length};
}
async function comparison(scope:string,noteId:string,b:any,page:number,pageSize:number){
 const allRows=async(table:string,fields:string)=>{const rows:any[]=[];for(let from=0;;from+=1000){const q=db.from(table).select(fields).eq('member_id',scope);const{data,error}=await q.order('person_key').range(from,from+999);if(error)throw error;rows.push(...(data||[]));if(!data||data.length<1000)break}return rows};
 const [current,runs,statusResult]=await Promise.all([
  allRows('insight_social_current_people','*'),
  db.from('insight_relation_sync_runs').select('direction,expected_count,received_count,complete,created_at,error').eq('member_id',scope).order('created_at',{ascending:false}).limit(20),
  db.from('insight_social_comparison_status').select('checked_at,complete,following_total,follower_total,following_checked,follower_checked,error').eq('member_id',scope).maybeSingle()
 ]);
 if(runs.error)throw runs.error;if(statusResult.error)throw statusResult.error;
 const latest:any={};for(const r of runs.data||[])if(!latest[r.direction])latest[r.direction]=r;
 const selected=comparisonWindow(current,b),rows=selected.rows;
 return{ok:true,...selected,rows:rows.slice((page-1)*pageSize,page*pageSize),total:rows.length,page,pageSize,latest,status:statusResult.data,noteId,basis:'mutual_relationship'};
}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:H});
 try{
  if(req.method!=="POST")return out({ok:false,error:"METHOD_NOT_ALLOWED"},405);
  const m=await auth(req),b=await req.json().catch(()=>({})),action=String(b.action||"events"),page=Math.max(1,Number(b.page||1)),pageSize=Math.min(100,Math.max(20,Number(b.pageSize||50))),offset=(page-1)*pageSize;
  const query=String(b.query||"").trim();
  if(query&&(!searchText(query)||query.length>100))return out({ok:false,error:"SOCIAL_QUERY_INVALID"},400);
  if(action==="comparison")return out(await comparison(m.scope,m.noteId,b,page,pageSize));
  if(action==="investigate")return out(await investigate(m.scope,String(b.personKey||""),page,query));
  const window=["latest","oldest","all"].includes(b.window)?String(b.window):action==="people"?"latest":"all",direction=b.direction==="followings"?"followings":"followers";
  const [latest,people]=await Promise.all([query&&b.refreshLive!==true?latestRuns(m.scope,m.noteId,false):latestRuns(m.scope,m.noteId,page===1||b.refreshLive===true),window==="all"?(action==="people"?savedPeople(m.scope,direction):Promise.resolve(null)):windowPeople(m.scope,direction,window)]);
  if(action==="people"){
   const list=matchingSocialPeople(people||[],b.query);
   return out({ok:true,page,pageSize,total:list.length,windowTotal:people?.length||0,rows:list.slice(offset,offset+pageSize),direction,run:latest[direction],latest,noteId:m.noteId,window,basis:window==="all"?"all_saved_people":window==="oldest"?"first_saved_people":"latest_snapshot"});
  }
  const historyFilters={...b,action,direction:window==="all"?String(b.direction||"all"):direction};
  const [result,summary]=await Promise.all([windowEvents(m.scope,historyFilters,people?.map((r:any)=>r.person_key)||null,offset,pageSize),historySummary(m.scope,historyFilters)]);
  return out({ok:true,...result,historySummary:summary,page,pageSize,latest,noteId:m.noteId,window,windowTotal:people?.length??null});
 }catch(e){const msg=e instanceof Error?e.message:String(e);console.error(msg);return out({ok:false,error:msg},/LOGIN|SESSION|INACTIVE/.test(msg)?401:500)}
});

