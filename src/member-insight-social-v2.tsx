import { HistoryPager } from "./insight-history-pager";
import { OwnerNoteActions } from "./owner-note-actions";
import { CreatorAvatar, resolveCreatorIcons } from "./creator-avatar";
import { useEffect, useMemo, useRef, useState } from "react";
import { INSIGHT_TOKEN_KEY, readStoredInsightAccounts } from "./insight-account-store";
import { memberDbReadFallback, memberReadAuthFailure } from "./insight-member-db-fallback";
import { fetchInsightResource, canRetainInsightView } from "./insight-view-lifecycle";
import { readSavedInsightView, removeSavedInsightView, writeSavedInsightView, savedInsightViewKey } from "./insight-saved-view";
import "./member-insight-social-v2.css";
const EVENTS="https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-social-events",PAGE=50;type Row=Record<string,any>;type View="changes"|"people"|"investigate";
async function post(extra:Record<string,unknown>={}){const token=localStorage.getItem(INSIGHT_TOKEN_KEY)||"",scope=socialScope();if(!token)throw new Error("INSIGHT_LOGIN_REQUIRED");if(socialDenied(scope))throw socialDenial();try{const r=await fetchInsightResource(EVENTS,{method:"POST",headers:{"Content-Type":"application/json","X-Insight-Token":token},body:JSON.stringify(extra),cache:"no-store"}),p=await r.json().catch(()=>({}));if(r.status===401||r.status===403){denySocial(scope);throw socialDenial(p?.error)}if(r.status===400&&p?.error==="SOCIAL_QUERY_INVALID")throw new Error("名前かnote IDを100文字以内で入力してください。");if(r.status===402)throw new Error("BACKEND_RESTRICTED_402");if(!r.ok||p?.ok===false)throw new Error(p?.error||"INSIGHT_API_ERROR");if(localStorage.getItem(INSIGHT_TOKEN_KEY)!==token)throw new Error("アカウントが切り替わりました");if(socialDenied(scope))throw socialDenial();return p}catch(e){if(localStorage.getItem(INSIGHT_TOKEN_KEY)!==token)throw e;const msg=e instanceof Error?e.message:String(e);if((e as any)?.socialAuthDenied||memberReadAuthFailure(msg)){denySocial(scope);throw socialDenial(msg)}// The fallback only supports the old capped comparison windows.
 if(extra.action==="comparison"&&extra.window==="all"||msg==="名前かnote IDを100文字以内で入力してください。")throw e;
 try{const value=await memberDbReadFallback(EVENTS,extra,token);if(localStorage.getItem(INSIGHT_TOKEN_KEY)!==token)throw new Error("アカウントが切り替わりました");if(socialDenied(scope))throw socialDenial();return value}catch(fallback){const message=fallback instanceof Error?fallback.message:String(fallback);if((fallback as any)?.socialAuthDenied||memberReadAuthFailure(message)){denySocial(scope);throw socialDenial(message)}}throw e}}
// A saved page stays readable on reopening, separately from a verified current view.
const SOCIAL_CACHE=new Map<string,{value:any;at:number;revision:number;invalidated?:boolean}>(),SOCIAL_REQUESTS=new Map<string,Promise<any>>(),SOCIAL_READ_OWNERS=new Map<string,object>(),SOCIAL_CACHE_LIMIT=12;
const SOCIAL_DENIED=new Set<string>();
// A slow response may populate its cache entry but must not overwrite
// the search or page to restore when the user returns.
let lastSocialRequest="";
function socialScopeKey(scope:{account:string;token:string}){return JSON.stringify([scope.account,scope.token])}
function socialDenied(scope=socialScope()){return SOCIAL_DENIED.has(socialScopeKey(scope))}
function socialDenial(message?:string){return Object.assign(new Error(message||'フォロー履歴へのアクセスを確認できませんでした'),{socialAuthDenied:true})}
function denySocial(scope:{account:string;token:string}){SOCIAL_DENIED.add(socialScopeKey(scope));removeSavedInsightView('social-last',scope);for(const key of SOCIAL_CACHE.keys())try{const [account,token]=JSON.parse(key);if(account===scope.account&&token===scope.token)SOCIAL_CACHE.delete(key)}catch{}if(typeof window!=='undefined')window.dispatchEvent(new window.Event('mumei-insight-social-auth-denied'))}
function socialAccount(){const token=localStorage.getItem(INSIGHT_TOKEN_KEY);return token?readStoredInsightAccounts().find(a=>a.memberToken===token)?.noteId?.toLowerCase()||'':''}
function socialQueryKey(extra:Record<string,unknown>){return JSON.stringify(Object.fromEntries(Object.entries(extra).sort(([a],[b])=>a.localeCompare(b))))}
function socialScope(){return{account:socialAccount(),token:localStorage.getItem(INSIGHT_TOKEN_KEY)||''}}
function savedSocialView(){const scope=socialScope();if(socialDenied(scope))return null;const saved=readSavedInsightView<{query:Record<string,any>;payload:any;historyWindowVersion?:number;historyEvidenceVersion?:number}>('social-last',scope),value=saved?.value;
 if(!value||!value.query||!['comparison','people','events','investigation'].includes(value.query.action)||!Array.isArray(value.payload?.rows)||value.payload.rows.length>100||String(value.payload.noteId||'').toLowerCase()!==scope.account)return null;
 return saved;
}
function socialKey(extra:Record<string,unknown>){const scope=socialScope();return scope.account&&scope.token?JSON.stringify([scope.account,scope.token,socialQueryKey(extra)]):''}
function cachedSocial(extra:Record<string,unknown>,allowStale=false,revision=0){const key=socialKey(extra);if(!key||socialDenied())return null;const memory=SOCIAL_CACHE.get(key);if(memory&&(allowStale||memory.revision===revision&&!memory.invalidated&&canRetainInsightView(memory.at))){SOCIAL_CACHE.delete(key);SOCIAL_CACHE.set(key,memory);return memory.revision===revision&&!memory.invalidated&&canRetainInsightView(memory.at)?memory.value:{...memory.value,__savedViewAt:memory.at};}if(!allowStale)return null;const saved=savedSocialView();if(['comparison','events','investigation'].includes(String(extra.action))&&saved?.value.historyEvidenceVersion!==4)return null;return saved&&socialQueryKey(saved.value.query)===socialQueryKey(extra)?{...saved.value.payload,__savedViewAt:saved.savedAt}:null}
function sameSocialScope(key:string,scope:{account:string;token:string}){try{const [account,token]=JSON.parse(key);return account===scope.account&&token===scope.token}catch{return false}}
function socialDataVersion(value:any){const stableRun=(run:any)=>{if(!run)return run;const{live_count_at,...stable}=run;return stable},latest=value.latest?Object.fromEntries(Object.entries(value.latest).map(([direction,run])=>[direction,stableRun(run)])):value.latest;return JSON.stringify([value.total,value.counts,value.status,latest,stableRun(value.run),value.historySummary,value.rows.map(({actor_image_url,...row}:Row)=>row)])}
function invalidateRelatedSocialPages(scope:{account:string;token:string},except:string){for(const [key,record] of SOCIAL_CACHE)if(key!==except&&sameSocialScope(key,scope))record.invalidated=true;for(const key of SOCIAL_READ_OWNERS.keys())if(key!==except&&sameSocialScope(key,scope))SOCIAL_READ_OWNERS.delete(key)}
// Only a deliberate note recheck arms this one-return refresh. Ordinary tab
// switches keep their verified pages, and the marker never contains a token.
function socialRecheckKey(){return savedInsightViewKey('social-recheck-return',socialScope())}
function markSocialRecheck(){const key=socialRecheckKey();if(key)try{sessionStorage.setItem(key,JSON.stringify({left:false,startedAt:Date.now()}))}catch{}}
function markSocialRecheckDeparture(){const key=socialRecheckKey();if(key)try{const marker=JSON.parse(sessionStorage.getItem(key)||'null');if(marker)sessionStorage.setItem(key,JSON.stringify({...marker,left:true}))}catch{}}
function takeSocialRecheckReturn(){
 if(document.visibilityState!=='visible')return false;
 const scope=socialScope(),key=socialRecheckKey();if(!key||socialDenied(scope))return false;
 try{const marker=JSON.parse(sessionStorage.getItem(key)||'null');if(!marker?.left)return false;sessionStorage.removeItem(key)}catch{return false}
 invalidateRelatedSocialPages(scope,'');
 for(const requestKey of SOCIAL_REQUESTS.keys())try{if(JSON.parse(requestKey)[0]===socialScopeKey(scope))SOCIAL_REQUESTS.delete(requestKey)}catch{}
 return true;
}
function completeSocialPage(extra:Record<string,unknown>,value:any){const size=Math.max(20,Math.min(100,Number(extra.pageSize)||50)),page=Math.max(1,Number(extra.page)||1);return Array.isArray(value?.rows)&&Number.isSafeInteger(value.total)&&value.total>=0&&value.rows.length===Math.min(size,Math.max(0,value.total-(page-1)*size))}
function retainSocial(extra:Record<string,unknown>,value:any,revision=0,saveView=true){const scope=socialScope(),key=socialKey(extra);if(!key||socialDenied(scope)||!completeSocialPage(extra,value)||String(value.noteId||'').toLowerCase()!==scope.account)return;const previous=SOCIAL_CACHE.get(key);if(previous?.revision===revision&&socialDataVersion(previous.value)!==socialDataVersion(value))invalidateRelatedSocialPages(scope,key);const at=Date.now();SOCIAL_CACHE.delete(key);SOCIAL_CACHE.set(key,{value,at,revision});if(SOCIAL_CACHE.size>SOCIAL_CACHE_LIMIT)SOCIAL_CACHE.delete(SOCIAL_CACHE.keys().next().value!);if(saveView)writeSavedInsightView('social-last',scope,{historyWindowVersion:2,historyEvidenceVersion:4,query:extra,payload:{...value,rows:value.rows.slice(0,100)}},at)}
async function savedSocial(extra:Record<string,unknown>,revision=0,force=false){const token=localStorage.getItem(INSIGHT_TOKEN_KEY)||'',scope=socialScopeKey(socialScope()),key=JSON.stringify([scope,revision,socialQueryKey(extra)]),pending=SOCIAL_REQUESTS.get(key);lastSocialRequest=key;if(pending)return pending;const cached=cachedSocial(extra,false,revision);if(!force&&cached){const previous=savedSocialView(),record=SOCIAL_CACHE.get(socialKey(extra));if(record&&socialQueryKey(previous?.value.query||{})!==socialQueryKey(extra))writeSavedInsightView('social-last',socialScope(),{historyWindowVersion:2,historyEvidenceVersion:4,query:extra,payload:{...cached,rows:cached.rows.slice(0,100)}},record.at);return cached;}if(force){const previous=SOCIAL_CACHE.get(socialKey(extra));if(previous)previous.invalidated=true;}const cacheKey=socialKey(extra),owner={};SOCIAL_READ_OWNERS.set(cacheKey,owner);const job=post(extra).then(x=>{
 if(extra.window==="all"&&x.window&&x.window!=="all")throw new Error("全保存分を確認できませんでした。再度お試しください。");
 if(localStorage.getItem(INSIGHT_TOKEN_KEY)===token&&scope===socialScopeKey(socialScope())&&SOCIAL_READ_OWNERS.get(cacheKey)===owner)retainSocial(extra,x,revision,lastSocialRequest===key);return x}).finally(()=>{if(SOCIAL_REQUESTS.get(key)===job)SOCIAL_REQUESTS.delete(key);if(SOCIAL_READ_OWNERS.get(cacheKey)===owner)SOCIAL_READ_OWNERS.delete(cacheKey)});SOCIAL_REQUESTS.set(key,job);return job}
const n=(v:any)=>new Intl.NumberFormat("ja-JP").format(Number(v||0)),date=(v:any)=>{if(!v)return"—";const d=new Date(String(v));return Number.isNaN(d.getTime())?"—":new Intl.DateTimeFormat("ja-JP",{timeZone:"Asia/Tokyo",year:"numeric",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}).format(d)},isoDay=(v:string)=>v?`${v}T00:00:00+09:00`:null,nextDay=(v:string)=>v?new Date(new Date(`${v}T00:00:00+09:00`).getTime()+86400000).toISOString():null;
function noteId(url:any){try{const id=new URL(String(url||"")).pathname.split("/").filter(Boolean)[0]||"";return /^[A-Za-z0-9_-]+$/.test(id)?id.toLowerCase():""}catch{return""}}
// Each fresh page gets its own minute icon check. Restoring a verified page
// keeps completed IDs, but cards not yet seen can still be checked on scroll.
const socialIconChecks=new WeakMap<object,Set<string>>();
type SocialIconPage={rows:Row[];checked:Set<string>;valid:()=>boolean;apply:(images:Map<string,string>)=>void};
function watchSocialIcons(list:HTMLElement|null,page:SocialIconPage){
 const allowed=()=>document.visibilityState==="visible"&&document.documentElement?.dataset?.insightLowData!=="1"&&page.valid();
 if(!list||!allowed())return;
 const pending=new Set<string>();
 let live=true,observer:IntersectionObserver|undefined;
 async function lookup(requested:string[]){
  if(!live||!allowed())return;
  const ids=[...new Set(requested)].filter(id=>id&&!page.checked.has(id)&&!pending.has(id));
  if(!ids.length)return;
  ids.forEach(id=>pending.add(id));
  try{
   const images=await resolveCreatorIcons(ids,60000);
   if(!live||!allowed())return;
   ids.forEach(id=>page.checked.add(id));
   if(ids.some(id=>images.get(id)))page.apply(images);
  }catch{/* Preserve supplied icons when the shared lookup is unavailable. */}
  finally{ids.forEach(id=>pending.delete(id))}
 }
 const ids=page.rows.map(row=>noteId(row.actor_url));
 const targets=new Map<Element,string>(),nearby=new Set<Element>();
 let first=true,timer:ReturnType<typeof setTimeout>|undefined;
 const flush=()=>{
  timer=undefined;
  const batch=Array.from(nearby,node=>targets.get(node)||"");
  nearby.clear();void lookup(batch);
 };
 if(typeof window.IntersectionObserver==="function"&&list.children.length===ids.length){
  try{
   observer=new window.IntersectionObserver(entries=>{
    if(!live||!allowed())return;
    for(const entry of entries){
     const id=targets.get(entry.target);
     if(entry.isIntersecting&&id&&!page.checked.has(id)&&!pending.has(id))nearby.add(entry.target);
     else nearby.delete(entry.target);
    }
    if(!nearby.size)return;
    // Keep first paint immediate. Coalesce scroll bursts and skip passed cards.
    if(first){first=false;flush()}
    else if(timer===undefined)timer=setTimeout(flush,100);
   },{rootMargin:"240px 0px"});
   for(const [i,id] of ids.entries())if(id&&!page.checked.has(id)){
    const node=list.children[i];targets.set(node,id);observer.observe(node);
   }
  }catch{observer?.disconnect();void lookup(ids)}
 }else void lookup(ids);
 return()=>{live=false;clearTimeout(timer);observer?.disconnect()};
}
function isUnknown(r:Row){return String(r.person_key||"").startsWith("unknown:")}
function isRemovalCandidate(r:Row){return r.event_type==="removed"&&!isUnknown(r)&&!r.identity_exact}
function isResolvedCandidate(r:Row){return isRemovalCandidate(r)&&r.candidate_resolved===true}
function isArchivedCandidate(r:Row){return isRemovalCandidate(r)&&r.source==="saved_archive"}
function actorLabel(r:Row){if(!isUnknown(r))return String(r.actor_name||"noteユーザー");const c=Math.max(1,Number(r.change_count||1));return r.event_type==="removed"?`不明 −${c}`:`不明 ＋${c}`}
function confirmationLabel(r:Row){return r.evidence==="authenticated_relationship"?"関係確認履歴で確認":"全件照合で確認"}
function directionLabel(direction:any){return direction==="followers"?"相手があなたをフォロー":"あなたが相手をフォロー"}
function presentAfterRemoval(r:Row){return r.event_type==="removed"&&r.identity_exact===true&&(r.direction==="followers"?r.current_is_follower:r.current_is_following)===true&&Date.parse(r.current_direction_verified_at||"")>Date.parse(r.detected_at||"")}
function changeLabel(r:Row){if(isUnknown(r))return"人数のみ・人物未特定";if(isResolvedCandidate(r))return"範囲外の記録・保存関係で確認済み";if(isRemovalCandidate(r))return"範囲外・要確認";const add=r.event_type==="added";return `${presentAfterRemoval(r)?"過去の":""}【${add?"増":"減"}】${directionLabel(r.direction)}`}
function currentRelationLabel(r:Row){if(isUnknown(r))return"";if(!r.current_following_verified_at&&!r.current_follower_verified_at&&!r.current_direction_verified_at)return"最新の関係：未確認";const following=r.current_is_following,follower=r.current_is_follower;if(following===true&&follower===true)return"最新確認：相互フォロー";if(follower===true)return"最新確認：フォローされています";if(following===true&&follower===false)return"最新確認：あなたのみフォロー中";if(following===false&&follower===false)return"最新確認：双方フォローなし";if(following===true)return"最新確認：あなたがフォロー中・相手は未確認";if(follower===false)return"最新確認：相手からのフォローなし";return"最新の関係：未確認"}
function CurrentRelationship({row}:{row:Row}){const label=currentRelationLabel(row),followingAt=row.current_following_verified_at,followerAt=row.current_follower_verified_at;return label?<p className={`mis2-current-relation ${presentAfterRemoval(row)?"restored":""}`}><b>{label}</b>{followingAt?<time>あなたのフォロー確認 {date(followingAt)}</time>:null}{followerAt?<time>相手からのフォロー確認 {date(followerAt)}</time>:null}{!followingAt&&!followerAt&&row.current_direction_verified_at?<time>{row.direction==="followers"?"相手からのフォロー確認":"あなたのフォロー確認"} {date(row.current_direction_verified_at)}</time>:null}{presentAfterRemoval(row)?<span>再フォロー確認済み。下の日時は過去の減少記録です。</span>:null}</p>:null}
function inspectionCurrentRow(inspection:Row){
 const original=inspection.row||{},hasCurrent=Object.prototype.hasOwnProperty.call(inspection,"currentRelationship");
 const current=hasCurrent?inspection.currentRelationship:(inspection.events||[]).find((row:Row)=>row.person_key===original.person_key&&(row.current_following_verified_at||row.current_follower_verified_at||row.current_direction_verified_at))||null;
 // Fresh unknown/null values are authoritative. Never revive the clicked
 // card's old relationship merely because the detail response has no history.
 const fresh=current&&(!current.person_key||current.person_key===original.person_key)?Object.fromEntries(Object.entries(current).filter(([key])=>key.startsWith("current_"))):{};
 const row={...original,...Object.fromEntries(Object.keys(original).filter(key=>key.startsWith("current_")).map(key=>[key,null])),...fresh};
 row.current_direction_present=original.direction==="followings"?row.current_is_following:row.current_is_follower;
 row.current_direction_verified_at=original.direction==="followings"?row.current_following_verified_at:row.current_follower_verified_at;
 return row;
}
function inspectionAuditRows(inspection:Row){return(inspection.events||[]).map((row:Row)=>inspectionCurrentRow({...inspection,row}))}
function HistoryRecheck({url}:{url:string}){return url?<div className="mis2-comparison-status"><a href={url} target="_blank" rel="noreferrer" onClick={markSocialRecheck}>保存人物の関係をnoteで確認 ↗</a></div>:null}
function HistorySummary({summary,direction,recheckUrl}:{summary:any;direction:string;recheckUrl:string}){const coverage=summary.coverage?.[direction];return <section className="mis2-history-summary" aria-label="全履歴の確認状況"><small>全履歴の確認状況（方向・日付・検索条件で集計）</small><dl><div><dt>人物確認済みの減少</dt><dd>{n(summary.confirmedRemoved)}件</dd></div><div><dt>人物未特定の減少</dt><dd>{n(summary.unknownDecrease)}人分</dd></div><div><dt>関係未確認</dt><dd>{n(summary.unresolvedCandidates)}人</dd></div>{summary.recheckCandidates>0?<div><dt>旧確認・再照合待ち</dt><dd>{n(summary.recheckCandidates)}人</dd></div>:null}<div><dt>保存人物</dt><dd>{n(summary.savedPeople)}人</dd></div></dl><p>人物範囲の選択にかかわらず全履歴を集計。未確認の候補人数は減った人数ではありません。</p>{coverage?<p>人物一覧の最終照合 {n(coverage.received)} / {n(coverage.expected)}人{coverage.complete?"（全件）":"（一部）"}{coverage.at?` · ${date(coverage.at)}`:""}</p>:null}<HistoryRecheck url={recheckUrl}/></section>}
function detailLabel(r:Row){if(isUnknown(r)&&r.direction==="followers"&&r.event_type==="removed")return"note公式フォロワー総数は減少しましたが、当時の取得範囲では人物を特定できませんでした。「不明分を調査」から過去の保存人物と照合できます。";if(isUnknown(r)&&r.direction==="followers"&&r.event_type==="added")return"note公式フォロワー総数の増加分のうち、最新1,000人差分だけでは人物を特定できなかった分です。";if(isResolvedCandidate(r))return r.current_direction_present===false?"一覧の取得範囲外の記録です。その後の照合で関係終了を確認済みです。この枠外記録は減少に重複計上しません。":"一覧の取得範囲外の記録です。保存済みの最新確認ではフォロー関係があり、減少・関係未確認には含めません。";if(isArchivedCandidate(r))return"過去に保存した人物ですが、最新の取得範囲に含まれていません。フォロー解除かどうかは未確認で、減少人数には含めません。";if(r.event_type==="removed")return r.identity_exact?"関係終了を検知（原因不明）":"最新1,000人の範囲外になった可能性があり、解除は未確定です。";const add=r.event_type==="added",followers=r.direction==="followers";if(followers)return add?"相手が本人をフォロー":"相手が本人のフォローを解除";return add?"本人が相手をフォロー":"本人が相手のフォローを解除"}
function historyTime(r:Row){if(isArchivedCandidate(r)){const confirmed=r.evidence_window_start||r.last_seen_at;return confirmed?`過去の存在確認 ${date(confirmed)}`:`範囲外の記録 ${date(r.detected_at)}`}return isRemovalCandidate(r)?`範囲外を検知 ${date(r.detected_at)}`:`変化を検知 ${date(r.detected_at)}`}
function Avatar({row}:{row:Row}) {
 const name = actorLabel(row);
 const icon = <CreatorAvatar person={row} name={name}/>;
 if (isUnknown(row)) return icon;
 return <OwnerNoteActions creator={[row.actor_url, row.actor_note_id]} creatorName={name} fallbackHref={row.actor_url}>
   {icon}
 </OwnerNoteActions>;
}
function officialCount(r:any){return Number(r?.live_expected_count??r?.expected_count??0)}
function syncText(r:any){if(!r)return"未照合";const got=Number(r.received_count||0),scanned=Number(r.expected_count||0),live=officialCount(r);if(r.complete&&scanned===live)return`完全照合 ${n(got)} / ${n(live)}`;if(r.live_count_at)return`公式現在 ${n(live)}人 / 人物最終照合 ${n(got)}人`;return`最新 ${n(got)}人を人物確認 / 公式 ${n(live)}人`}
function syncNote(r:any){if(!r)return"同期履歴なし";const a=Number(r.added_count||0),d=Number(r.removed_count||0),when=date(r.created_at),liveAt=r.live_count_at?date(r.live_count_at):"";const live=liveAt?`・公式値確認 ${liveAt}`:"";if(r.complete)return`${when}・${a||d?`今回 増${a} / 減${d}`:"今回の増減なし"}${live}`;if(String(r.error||"").startsWith("NOTE_IDENTITY_LIST_CAPPED_AT_1000:"))return`${when}・公式総数差分 ${a||d?`増${a} / 減${d}`:"増減なし"}・人物は最新1,000人で照合${live}`;return`${when}・人物差分は取得できた範囲のみ${live}`}
const RELATION_FILTERS=[['following_only','相手からフォローなし'],['lost','相互から減'],['mutual','相互フォロー'],['gained','相互に増'],['follower_only','相手だけフォロー'],['unknown','未確認'],['all','すべて']];
function relationLabel(r:Row){return r.lost_at?'相互から減':r.relation==='mutual'?'相互フォロー':r.relation==='following_only'?'相手からフォローなし':r.relation==='follower_only'?'相手だけフォロー':r.relation==='none'?'双方フォローなし':'相手の状態を未確認'}
function MutualComparison({revision,hydrationAllowed}:{revision:number;hydrationAllowed:{current:boolean}}){
 const [initial]=useState(()=>{const q=savedSocialView()?.value.query;return q?.action==='comparison'?{action:'comparison',window:['oldest','latest','all'].includes(q.window)?q.window:'oldest',relationship:RELATION_FILTERS.some(([key])=>key===q.relationship)?q.relationship:'following_only',query:String(q.query||'').slice(0,100),page:Math.max(1,Math.floor(Number(q.page)||1)),pageSize:PAGE}:{action:'comparison',window:'oldest',relationship:'following_only',query:'',page:1,pageSize:PAGE}});
 const [data,setData]=useState<any>(()=>cachedSocial(initial,true,revision)),[windowMode,setWindowMode]=useState(initial.window),[filter,setFilter]=useState(initial.relationship),[query,setQuery]=useState(initial.query),[page,setPage]=useState(initial.page),[busy,setBusy]=useState(true),[error,setError]=useState('');
 const request=useRef(0),previousQuery=useRef('');
 useEffect(()=>{let disposed=false;const token=localStorage.getItem(INSIGHT_TOKEN_KEY),scope=socialScopeKey(socialScope()),extra={action:'comparison',window:windowMode,relationship:filter,query,page,pageSize:PAGE};let retained=cachedSocial(extra,true,revision),authoritative=false;setData(retained);setBusy(true);setError("");
 const changed=query!==previousQuery.current;previousQuery.current=query;
 const restore=()=>{if(disposed||!hydrationAllowed.current||retained||authoritative||document.visibilityState!=='visible'||scope!==socialScopeKey(socialScope())||socialDenied())return;const copy=cachedSocial(extra,true,revision);if(copy){retained=copy;setData(copy)}};
 window.addEventListener('mumei-insight-storage-hydrated',restore);restore();const refresh=async(force=false)=>{
  if(document.visibilityState!=='visible')return;force=takeSocialRecheckReturn()||force;const id=++request.current;setBusy(true);try{const x=await savedSocial(extra,revision,force);if(!disposed&&request.current===id&&localStorage.getItem(INSIGHT_TOKEN_KEY)===token&&scope===socialScopeKey(socialScope())&&!socialDenied()){
    authoritative=true;
    const last=Math.max(1,Math.ceil(x.total/PAGE));
    if(page>last&&!x.rows.length){setPage(last);return}
    setData(x);setError('')
  }}catch(e){if(!disposed&&request.current===id&&localStorage.getItem(INSIGHT_TOKEN_KEY)===token&&scope===socialScopeKey(socialScope())&&!socialDenied()){const saved=cachedSocial(extra,true,revision);if(saved)setData(saved);setError(e instanceof Error?e.message:'照合結果を読み込めませんでした')}}finally{if(!disposed&&request.current===id)setBusy(false)}
 };const first=window.setTimeout(()=>void refresh(),changed&&query&&!retained?250:0),timer=window.setInterval(()=>void refresh(true),60000),focus=()=>void refresh();window.addEventListener('focus',focus);window.addEventListener('pageshow',focus);document.addEventListener('visibilitychange',focus);return()=>{disposed=true;request.current++;window.removeEventListener('mumei-insight-storage-hydrated',restore);window.clearTimeout(first);window.clearInterval(timer);window.removeEventListener('focus',focus);window.removeEventListener('pageshow',focus);document.removeEventListener('visibilitychange',focus)}},[revision,windowMode,filter,query,page]);
 const rows:Row[]=data?.rows||[],counts=data?.counts||{},status=data?.status,pages=Math.max(1,Math.ceil(Number(data?.total||0)/PAGE)),noteId=data?.noteId||'',scanUrl=noteId?`https://note.com/${encodeURIComponent(noteId)}?mumei_social_scan=1`:'';
 return <section id="mis2-social" className="mis2" aria-busy={busy}>
  <header className="mis2-head"><div><small>FOLLOW RELATIONSHIP</small><h2>フォローとフォロワーを照合</h2></div></header>
  <div className="mis2-window" role="group" aria-label="照合の順番"><button aria-pressed={windowMode==='oldest'} onClick={()=>{setWindowMode('oldest');setPage(1)}}>下から1,000人</button><button aria-pressed={windowMode==='latest'} onClick={()=>{setWindowMode('latest');setPage(1)}}>最新1,000人</button><button aria-pressed={windowMode==='all'} onClick={()=>{setWindowMode('all');setPage(1)}}>全保存人物</button></div>
  <div className="mis2-comparison-status"><span>{status?.complete?'照合保存済み':status?.following_checked?'下から照合中':'相手の状態を確認待ち'}{status?` · 自分のフォロー ${n(status.following_checked)} / ${n(Math.min(1000,Number(status.following_total||0)))}人`:''}</span>{scanUrl?<a href={scanUrl} target="_blank" rel="noreferrer">noteで照合 ↗</a>:null}</div>
  {status?.error?<p className="mis2-note-inline">{String(status.error).startsWith("SOCIAL_PROFILE_UNVERIFIED:")?`過去の人物のうち${String(status.error).split(":")[1]}人は現在の関係を確認できませんでした。解除と決めつけず未確認のまま残しています。`:"前回の照合は途中で停止しています。「noteで照合」から保存済みの続きへ進めます。"}</p>:null}{status?.following_total>1000?<p className="mis2-note-inline">noteから取得できた1,000人の下から照合しています。</p>:null}
  <label className="mis2-relationship-filter"><span>表示する関係</span><select value={filter} onChange={e=>{setFilter(e.target.value);setPage(1)}}>{RELATION_FILTERS.map(([value,label])=><option key={value} value={value}>{label} {n(counts[value]||0)}人</option>)}</select></label>
  <label className="mis2-search"><span>クリエイターを探す</span><input type="search" placeholder="名前・note ID" maxLength={100} value={query} onChange={e=>{
   if(!query.trim()&&e.target.value.trim()){setWindowMode("all");if(filter==="following_only")setFilter("all")}
   setQuery(e.target.value);setPage(1)
  }}/></label>
  {data?.__savedViewAt?<p className="mis2-note-inline" role="status">前回表示分・{busy?'最新確認中':'最新確認できず'}（確認 {date(new Date(data.__savedViewAt).toISOString())}）</p>:null}
  {error?<p className="mis2-error">{error}</p>:null}
  <HistoryPager className="mis2-pager" previous="←" next="→" page={page} pages={pages} total={data?.total} busy={busy} onPage={setPage}/>
  {!data&&busy?<p className="mis2-empty">保存した照合結果を読み込み中…</p>:rows.length?<div className="mis2-list people">{rows.map(r=><article key={r.person_key} className={r.lost_at?'removed':'person'}><Avatar row={r}/><div className="mis2-body"><div><b>{r.actor_name||'noteユーザー'}</b><strong>{relationLabel(r)}</strong></div><p>あなたが相手をフォロー {r.is_following===true?'✓':r.is_following===false?'なし':'未確認'} · 相手があなたをフォロー {r.is_follower===true?'✓':r.is_follower===false?'なし':'未確認'}</p><div className="mis2-row-actions"><a href={r.actor_url} target="_blank" rel="noreferrer">プロフィール ↗</a></div>
    <time>{r.lost_at?`相互から減を確認 ${date(r.lost_at)}`:`照合 ${date(r.checked_at)}`}</time></div></article>)}</div>:<p className="mis2-empty">{filter==='lost'?'以前の相互フォローから減ったと確認できた人はいません。':'この条件に一致する人はいません。'}{counts.unknown>0?'未確認の人は「noteで照合」で確認できます。':''}</p>}
  <HistoryPager className="mis2-pager" previous="←" next="→" page={page} pages={pages} total={data?.total} busy={busy} onPage={setPage}/>
  <p className="mis2-note">「相互から減」は、以前の相互フォローと今回の相手からのフォローなしを確認した人です。</p>
 </section>
}
export function MemberInsightSocialV2({revision=0}:{revision?:number}){
 const scope=socialScopeKey(socialScope()),[deniedScope,setDeniedScope]=useState('');
 useEffect(()=>{const denied=()=>{if(socialDenied())setDeniedScope(scope)};window.addEventListener('mumei-insight-social-auth-denied',denied);return()=>window.removeEventListener('mumei-insight-social-auth-denied',denied)},[scope]);
 if(deniedScope===scope||socialDenied())return <section className="mis2"><h2>フォロー・フォロワー</h2><p className="mis2-error" role="status">フォロー履歴へのアクセスを確認できませんでした。アカウントの状態を確認してください。</p></section>;
 return <SocialViews key={JSON.stringify(socialScope())} revision={revision}/>;
}
function SocialViews({revision}:{revision:number}){
 useEffect(()=>{const depart=()=>markSocialRecheckDeparture(),visibility=()=>{if(document.visibilityState==='hidden')depart()};window.addEventListener('blur',depart);window.addEventListener('pagehide',depart);document.addEventListener('visibilitychange',visibility);return()=>{window.removeEventListener('blur',depart);window.removeEventListener('pagehide',depart);document.removeEventListener('visibilitychange',visibility)}},[]);
 const hydrationAllowed=useRef(true),initialRevision=useRef(revision);if(initialRevision.current!==revision)hydrationAllowed.current=false;
 const [history,setHistory]=useState(()=>{const action=savedSocialView()?.value.query.action;return Boolean(action&&action!=='comparison')});
 return <div className="mis2-social-root" onClickCapture={()=>{hydrationAllowed.current=false}} onChangeCapture={()=>{hydrationAllowed.current=false}}><div className="mis2-viewtabs"><button className={!history?'active':''} aria-pressed={!history} onClick={()=>setHistory(false)}>相互の照合・減を確認</button><button className={history?'active':''} aria-pressed={history} onClick={()=>setHistory(true)}>個別の履歴</button></div>{history?<SocialHistory revision={revision} hydrationAllowed={hydrationAllowed}/>:<MutualComparison revision={revision} hydrationAllowed={hydrationAllowed}/>}</div>
}
function SocialHistory({revision=0,hydrationAllowed}:{revision?:number;hydrationAllowed:{current:boolean}}){
 const[initialQuery]=useState(()=>{const saved=savedSocialView(),q=saved?.value.query;if(q&&q.action!=='comparison')return saved.value.historyWindowVersion!==2&&['events','investigation'].includes(q.action)&&q.window==='latest'?{...q,window:'all',page:1}:q;return{action:'people',window:'latest',query:'',page:1,pageSize:PAGE,direction:'followers'}});
 const initial=cachedSocial(initialQuery,true,revision),initialView:View=initialQuery.action==='events'?'changes':initialQuery.action==='investigation'?'investigate':'people';
 const[rows,setRows]=useState<Row[]>(initial?.rows||[]),[total,setTotal]=useState(initial?.total||0),[page,setPage]=useState(Math.max(1,Math.floor(Number(initialQuery.page)||1))),[direction,setDirection]=useState(['followers','followings','all'].includes(initialQuery.direction)?initialQuery.direction:'followers'),[change,setChange]=useState(['all','added','removed'].includes(initialQuery.change)?initialQuery.change:'all'),[day,setDay]=useState(()=>{const raw=String(initialQuery.dateFrom||'');return /^\d{4}-\d{2}-\d{2}T00:00:00\+09:00$/.test(raw)?raw.slice(0,10):''}),[latest,setLatest]=useState<Record<string,any>>(initial?.latest||{[initialQuery.direction||'followers']:initial?.run}),[loading,setLoading]=useState(!initial),[error,setError]=useState(""),[view,setView]=useState<View>(initialView),[savedAt,setSavedAt]=useState(Number(initial?.__savedViewAt||0)),[historySummary,setHistorySummary]=useState<any>(initial?.historySummary||null);
 const[windowMode,setWindowMode]=useState(['oldest','latest','all'].includes(initialQuery.window)?initialQuery.window:'latest'),[query,setQuery]=useState(String(initialQuery.query||'').slice(0,100)),[inspection,setInspection]=useState<any>(null),request=useRef(0),inspectionRequest=useRef(0),firstLoad=useRef(true);
 const lateView=useRef({scope:socialScopeKey(socialScope()),query:initialQuery,resolved:Boolean(initial)});
 const listRoot=useRef<HTMLDivElement>(null),[iconPage,setIconPage]=useState<SocialIconPage|null>(null);
 useEffect(()=>iconPage?watchSocialIcons(listRoot.current,iconPage):undefined,[iconPage]);
 const range=useMemo(()=>day?{dateFrom:isoDay(day),dateTo:nextDay(day)}:{dateFrom:null,dateTo:null},[day]);
 async function load(p=1,silent=false,force=false){
  if(document.visibilityState!=="visible")return;
  force=takeSocialRecheckReturn()||force;
  const id=++request.current,token=localStorage.getItem(INSIGHT_TOKEN_KEY),scope=socialScopeKey(socialScope()),valid=()=>request.current===id&&localStorage.getItem(INSIGHT_TOKEN_KEY)===token&&scope===socialScopeKey(socialScope())&&!socialDenied();
  if(!silent)setLoading(true);setError("");
  const peopleDirection=direction==="followings"?"followings":"followers";
  const extra=view==="people"?{action:"people",window:windowMode,query,page:p,pageSize:PAGE,direction:peopleDirection}:{action:view==="investigate"?"investigation":"events",window:windowMode,query,page:p,pageSize:PAGE,direction,change:view==="investigate"?"removed":change,...range};
  const cached=cachedSocial(extra,true,revision),key=socialQueryKey(extra);
  if(socialQueryKey(lateView.current.query)!==key)lateView.current={scope:socialScopeKey(socialScope()),query:extra,resolved:Boolean(cached)};
  else if(cached)lateView.current.resolved=true;
  try{
   if(!silent&&(cached||p===page)){setRows(cached?.rows||[]);setTotal(cached?.total||0);setSavedAt(Number(cached?.__savedViewAt||0));setHistorySummary(cached?.historySummary||null);}
   const x=await savedSocial(extra,revision,force);
   if(!valid())return;lateView.current.resolved=true;
   const last=Math.max(1,Math.ceil(x.total/PAGE));
   if(p>last&&!x.rows.length){await load(last,false,true);return}
   const list=(x.rows||[]).filter((r:Row)=>!String(r.person_key||"").startsWith("aggregate:"));setRows(list);setTotal(Number(x.total||0));setPage(p);setSavedAt(0);setHistorySummary(x.historySummary||null);if(x.latest)setLatest(x.latest);else if(x.run)setLatest(v=>({...v,[peopleDirection]:x.run}));
   const entry=SOCIAL_CACHE.get(socialKey(extra)),record=entry?.value===x?entry:undefined;
   const checked=record&&socialIconChecks.get(record)||new Set<string>();
   if(record)socialIconChecks.set(record,checked);
   setIconPage({rows:list,checked,valid,apply(images){
    const merge=(row:Row)=>{const image=images.get(noteId(row.actor_url));return image&&image!==row.actor_image_url?{...row,actor_image_url:image}:row};
    setRows(current=>current.map(merge));
    if(record)record.value={...record.value,rows:record.value.rows.map(merge)};
   }});
  }catch(e){if(valid()){const saved=cachedSocial(extra,true,revision);if(saved){setPage(p);setRows(saved.rows||[]);setTotal(Number(saved.total||0));setSavedAt(Number(saved.__savedViewAt||0));setHistorySummary(saved.historySummary||null);if(saved.latest)setLatest(saved.latest);else if(saved.run)setLatest(v=>({...v,[peopleDirection]:saved.run}))}setError(e instanceof Error?e.message:"読込失敗")}}finally{if(valid())setLoading(false)}
 }
 async function inspectPerson(row:Row,candidatePage=1,query=""){
  const id=++inspectionRequest.current,token=localStorage.getItem(INSIGHT_TOKEN_KEY),scope=socialScopeKey(socialScope()),valid=()=>id===inspectionRequest.current&&localStorage.getItem(INSIGHT_TOKEN_KEY)===token&&scope===socialScopeKey(socialScope())&&!socialDenied();setInspection({row,query,loading:true});
  try{
   const data=await post({action:"investigate",personKey:row.person_key,page:candidatePage,...(query?{query}:{})});
   if(query&&query!==data.appliedQuery)throw new Error("調査候補を検索できませんでした。再度お試しください。");
   if(valid())setInspection({row,...data,query,loading:false})
  }
  catch(e){if(valid())setInspection({row,query,loading:false,error:e instanceof Error?e.message:"調査失敗"})}
 }
 useEffect(()=>{
  const restore=()=>{const state=lateView.current;if(!hydrationAllowed.current||state.resolved||document.visibilityState!=='visible'||state.scope!==socialScopeKey(socialScope())||socialDenied())return;
   const copy=cachedSocial(state.query,true,revision);if(!copy)return;state.resolved=true;
   setRows((copy.rows||[]).filter((row:Row)=>!String(row.person_key||'').startsWith('aggregate:')));setTotal(Number(copy.total||0));setSavedAt(Number(copy.__savedViewAt||0));setHistorySummary(copy.historySummary||null);if(copy.latest)setLatest(copy.latest);else if(copy.run)setLatest(value=>({...value,[state.query.direction==='followings'?'followings':'followers']:copy.run}));
  };
  window.addEventListener('mumei-insight-storage-hydrated',restore);restore();return()=>window.removeEventListener('mumei-insight-storage-hydrated',restore);
 },[]);
 useEffect(()=>{const p=firstLoad.current?page:1;
  if(!firstLoad.current){inspectionRequest.current++;setInspection(null);setRows([]);setTotal(0);setHistorySummary(null);setSavedAt(0)}
  firstLoad.current=false;setPage(p);setLoading(true);const timer=window.setTimeout(()=>void load(p),query?250:0);return()=>{window.clearTimeout(timer);request.current++}},[direction,change,day,revision,view,windowMode,query]);
 useEffect(()=>{const refresh=()=>{if(document.visibilityState==="visible")void load(page,true)},timer=window.setInterval(()=>void load(page,true,true),60000);window.addEventListener("focus",refresh);window.addEventListener("pageshow",refresh);document.addEventListener("visibilitychange",refresh);return()=>{window.clearInterval(timer);window.removeEventListener("focus",refresh);window.removeEventListener("pageshow",refresh);document.removeEventListener("visibilitychange",refresh)}},[page,direction,change,day,view,windowMode,query,revision]);
 useEffect(()=>()=>{request.current++;inspectionRequest.current++},[]);
 const pages=Math.max(1,Math.ceil(total/PAGE)),followers=latest.followers,followings=latest.followings,account=socialAccount(),historyScanUrl=account?`https://note.com/${encodeURIComponent(account)}?mumei_social_scan=history`:"";
 return <section id="mis2-social" className="mis2">
  <header className="mis2-head"><div><small>SOCIAL LIVE</small><h2>フォロー・フォロワー</h2><p>フォロー・フォロワーそれぞれの保存履歴。</p></div></header>
  <div className="mis2-counts"><span className={followers?.complete&&Number(followers?.expected_count)===officialCount(followers)?"exact":"partial"}><small>相手があなたをフォロー</small><b>{followers?n(officialCount(followers)):"—"}</b><em>{syncText(followers)}</em><i>{syncNote(followers)}</i></span><span className={followings?.complete&&Number(followings?.expected_count)===officialCount(followings)?"exact":"partial"}><small>あなたが相手をフォロー</small><b>{followings?n(officialCount(followings)):"—"}</b><em>{syncText(followings)}</em><i>{syncNote(followings)}</i></span></div>
  <div className="mis2-viewtabs">{([["people","人物一覧","人物一覧"],["changes","増減履歴","【増】【減】履歴"],["investigate","未確認・人数のみ","拾えなかった減少・不明人物を再調査"]] as [View,string,string][]).map(([value,label,description])=><button key={value} className={view===value?"active":""} aria-pressed={view===value} aria-label={description} title={description} onClick={()=>{setView(value);setInspection(null);if(value!=="people")setWindowMode("all");if(value==="people"&&direction==="all")setDirection("followers")}}>{label}</button>)}</div>
  <div className="mis2-peoplefilter"><button className={direction==="followers"?"active":""} aria-label="相手があなたをフォロー" title="相手があなたをフォロー" onClick={()=>setDirection("followers")}>フォロワー</button><button className={direction==="followings"?"active":""} aria-label="あなたが相手をフォロー" title="あなたが相手をフォロー" onClick={()=>setDirection("followings")}>フォロー中</button><b>{view==="people"?`${n(total)}人`:view==="changes"?`${change==="removed"?"確認済み":change==="added"?"増加記録":"増減記録"} ${n(total)}件`:`調査記録 ${n(total)}件`}</b></div>
  <div className="mis2-window" role="group" aria-label="照合する人物の範囲"><button aria-pressed={windowMode==="latest"} onClick={()=>setWindowMode("latest")}>最新1,000人</button><button aria-pressed={windowMode==="oldest"} onClick={()=>setWindowMode("oldest")}>過去から1,000人</button><button aria-pressed={windowMode==="all"} onClick={()=>setWindowMode("all")}>{view==="people"?"全保存人物":"全履歴"}</button></div>
  <p className="mis2-note-inline">{windowMode==="oldest"?"保存開始時からの1,000人を対象に表示します。現在の一覧から外れた人も含みます。":windowMode==="latest"?"現在の最新1,000人を対象に表示します。枠外の人物や人物不明の増減は「全履歴」で確認できます。":view==="people"?"現在の一覧から外れた人も含め、過去に保存した全人物を表示します。":view==="changes"?"増加と確認済みの減少を表示します。「減」は当時の関係終了を確認した記録だけです。":"未確認の一覧外人物と、人物を特定できない人数差分を表示します。"}</p>
  {view!=="people"?<div className="mis2-filters">{view==="changes"?<div className="mis2-tabs">{[["all","すべて"],["added","【増】"],["removed","【減】"]].map(x=><button key={x[0]} className={change===x[0]?"active":""} onClick={()=>setChange(x[0])}>{x[1]}</button>)}</div>:<div className="mis2-investigate-guide"><strong>未確認の人物・人数だけの減少</strong><span>一覧の範囲外になった人物と、人物を特定できない総数減少の記録です。解除した人数や本人と確定したものではありません。</span></div>}<label><span>変化を検知した日</span><input type="date" value={day} onChange={e=>setDay(e.target.value)}/></label>{day?<button className="mis2-clear" onClick={()=>setDay("")}>日付解除</button>:null}</div>:null}
  <label className="mis2-search"><span>クリエイターを探す</span><input type="search" placeholder="名前・note ID" maxLength={100} value={query} onChange={e=>{
   if(!query.trim()&&e.target.value.trim())setWindowMode("all");
   setQuery(e.target.value)
  }}/></label>
  {view!=="people"&&historySummary?<HistorySummary summary={historySummary} direction={direction} recheckUrl={historyScanUrl}/>:view!=="people"?<HistoryRecheck url={historyScanUrl}/>:null}
  {view==="changes"?<p className="mis2-history-scope" role="note">表示件数は増加と確認済みの減少の記録数です。INSIGHT開始以降に減った全人数ではありません。未確認分は「未確認・人数のみ」で別に確認できます。</p>:null}
  {savedAt?<p className="mis2-note-inline" role="status">前回表示分・{loading?'最新確認中':'最新確認できず'}（確認 {date(new Date(savedAt).toISOString())}）</p>:null}
  {inspection?<section className="mis2-inspection" aria-live="polite"><header><Avatar row={inspection.row}/><b>{actorLabel(inspection.row)}の調査</b><button onClick={()=>{inspectionRequest.current++;setInspection(null)}}>閉じる</button></header>
    {isUnknown(inspection.row)?<form key={inspection.row.person_key} className="mis2-search" onSubmit={event=>{
     event.preventDefault();
     const input=event.currentTarget.elements.namedItem("candidate") as HTMLInputElement;
     void inspectPerson(inspection.row,1,input.value.trim())
    }}>
     <input type="search" name="candidate" aria-label="調査候補を検索" placeholder="名前・note ID" maxLength={100} defaultValue={inspection.query}/>
     <button type="submit" disabled={inspection.loading}>検索</button>
     {inspection.query?<button type="reset" disabled={inspection.loading} onClick={()=>void inspectPerson(inspection.row)}>解除</button>:null}
    </form>:null}
    {inspection.loading?<p>保存した照合履歴を確認中…</p>:inspection.error?<p className="mis2-error">{inspection.error}</p>:<><p>{inspection.note}</p><CurrentRelationship row={inspectionCurrentRow(inspection)}/>{inspection.relations?.map((r:Row)=><p key={r.direction}><b>{r.direction==="followers"?"相手があなたをフォロー":"あなたが相手をフォロー"}</b> · {r.active?"最新照合に含まれています":"過去の保存一覧です（取得範囲外の場合があります）"}<time>初回 {date(r.first_seen_at)} / 最終確認 {date(r.last_seen_at)}</time></p>)}{inspection.relationshipHistory?.length?<div><b>本人の関係確認履歴</b><ol>{inspection.relationshipHistory.map((r:Row)=><li key={r.id}><strong>{r.observation_kind==="baseline"?"保存開始時の確認":"前回から関係が変化"}</strong><span>あなたが相手をフォロー {r.is_following===true?"フォロー中":r.is_following===false?"フォローなし":"未確認"} · 相手があなたをフォロー {r.is_follower===true?"フォロー中":r.is_follower===false?"フォローなし":"未確認"}</span><time>確認 {date(r.observed_at)}</time></li>)}</ol></div>:null}<ol>{inspectionAuditRows(inspection).map((r:Row)=><li key={r.id}><strong>{changeLabel(r)}</strong><span>{r.direction==="followers"?"相手があなたをフォロー":"あなたが相手をフォロー"} · {r.identity_exact?confirmationLabel(r):isResolvedCandidate(r)?"解決済みの範囲外記録":isUnknown(r)?"人物未特定の人数差分":"取得範囲外の観測"}</span><time>{historyTime(r)}</time></li>)}</ol><HistoryPager className="mis2-pager" label="人物調査のページ送り" page={inspection.inspectionPage} pages={inspection.inspectionPages} onPage={p=>void inspectPerson(inspection.row,p)}/>{inspection.basis==="count_only_investigation"?<><p>最終確認でフォローなし {inspection.verifiedAbsent}人 · 関係未確認 {inspection.unverified}人</p><p>この記録の減少：{n(inspection.event?.change_count)}人。下の候補数は減少人数ではありません。同じ同期で枠外になった人物 {n(inspection.sameScanCandidates||0)}人を優先して表示します。</p>{inspection.query?<p>「{inspection.query}」の検索結果 {n(inspection.candidateTotal)}人</p>:null}{inspection.candidates?.map((r:Row)=><article key={r.person_key}><Avatar row={r}/><b>{r.actor_name||"noteユーザー"}</b>{r.candidate_source==="same_scan_window_exit"?<p>同じ同期で最新1,000人の取得枠から外れた候補（解除した本人とは未確定）</p>:null}<p>{r.current_relation==="absent"?`フォローなしを確認 ${date(r.verified_at)}`:"関係は未確認・一覧の範囲外の可能性"}</p><small>過去の確認 {date(r.last_seen_at)}</small><div className="mis2-row-actions"><a href={r.actor_url} target="_blank" rel="noreferrer">プロフィール ↗</a><button onClick={()=>void inspectPerson(r)}>人物の履歴</button></div>
    </article>)}{!inspection.query&&!inspection.candidates?.length?<p>保存済みの証拠では候補を絞れません。過去の保存記録がない人物は特定できません。</p>:null}<HistoryPager className="mis2-pager" label="調査候補のページ送り" page={inspection.candidatePage} pages={inspection.candidatePages} total={inspection.candidateTotal} onPage={p=>void inspectPerson(inspection.row,p,inspection.query)}/></>:!inspection.events?.length&&!inspection.relationshipHistory?.length?<p>保存された増減の記録はありません。</p>:null}</>}</section>:null}
  {error?<p className="mis2-error">{error}</p>:null}
  <HistoryPager className="mis2-pager" previous="←" next="→" choices page={page} pages={pages} total={total} busy={loading} onPage={p=>void load(p)}/>
  {loading&&!rows.length?<p className="mis2-empty">保存履歴を読み込み中…</p>:rows.length?<div ref={listRoot} className={`mis2-list ${view==="people"?"people":""}`}>{rows.map((r,i)=><article key={r.id||r.person_key||i} className={view==="people"?"person":isRemovalCandidate(r)?"candidate":isUnknown(r)?"count-only":r.event_type==="added"?"added":"removed"}><Avatar row={r}/><div className="mis2-body"><div><b>{actorLabel(r)}</b><strong>{view==="people"?(r.active?"最新照合":"過去の保存"):changeLabel(r)}</strong></div>{view!=="people"?<p>{detailLabel(r)}{r.event_type==="removed"&&!isUnknown(r)&&!isResolvedCandidate(r)?<em className={r.identity_exact?"confirmed":"candidate"}>{r.identity_exact?confirmationLabel(r):"候補・未確定"}</em>:null}</p>:null}{view!=="people"||r.current_relation||r.current_direction_verified_at||r.current_following_verified_at||r.current_follower_verified_at?<CurrentRelationship row={r}/>:null}<div className="mis2-row-actions">{r.actor_url?<a href={r.actor_url} target="_blank" rel="noreferrer">プロフィール ↗</a>:null}<button onClick={()=>void inspectPerson(r)}>{isUnknown(r)?"不明分を調査":"調査"}</button></div>
    <time>{view==="people"?`最終確認 ${date(r.last_seen_at)} / 初回 ${date(r.first_seen_at)}`:historyTime(r)}</time></div></article>)}</div>:<p className="mis2-empty">この条件の保存履歴はありません。</p>}
  <HistoryPager className="mis2-pager" previous="←" next="→" choices page={page} pages={pages} total={total} busy={loading} onPage={p=>void load(p)}/>
  <p className="mis2-note">最新1,000人枠から外れただけではフォロワー解除扱いにしません。過去の関係終了と最新確認の状態を分けて表示します。解除・退会・ブロック等の原因は特定できません。</p>
 </section>
}

