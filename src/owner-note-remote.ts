import {membershipStorageKey,memberships,recordMemberships,type MembershipMap} from "./owner-note-membership";
import { confirmedLike, ownerSessionActive, saveLamps, type SavedLamps } from "./owner-note-lamps";
export { ownerSessionActive } from "./owner-note-lamps";
import { savedInsightViewKey } from "./insight-saved-view";
import { fetchInsightResource } from "./insight-view-lifecycle";
import { listenForOwnerReceipts } from "./owner-note-wake";

const endpoint = "https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-owner-actions";
export const ownerSyncEvent = "insight-owner-sync";
export const ownerReceiptEvent = "insight-owner-receipts-changed";
const wakeEvent = "insight-owner-queue-changed";
const reads = new Set(["articles", "magazines", "status"]);
export type OwnerRelayRequest = { action: string; creator?: string; article?: string; articles?: string[]; fields?:("liked"|"added")[]; page?: number;
  magazine?: string; changes?: { magazine: string; added: boolean }[]; confirmed?: boolean };
export function coversLikeRead(request:OwnerRelayRequest,key:string) {
  return request.action==="status" && request.articles?.includes(key) && (!request.fields || request.fields.includes("liked"));
}
export type OwnerMagazineChange = { magazine: string; added?: boolean; verified?: boolean; pending?: boolean; error?: string };
export type OwnerRelayRow = { observedAt?:number; key: string; title: string; added?: boolean; editable?: boolean; publishedAt?: number;
  thumbnail?: string; url?: string; author?: string; excerpt?: string; owner?: boolean | string; owned?: boolean; relation?: string };
type Phases = Partial<Record<"preflightMs"|"mutationMs"|"confirmationMs",number>>;
export type OwnerRelayReply = { timings?:Phases; observedAt?: number; fresh?:boolean; added?: boolean; following?: boolean; liked?: boolean; states?: {key:string; liked?:boolean; added?:boolean; observedAt?:number; fresh?:boolean}[];
  magazine?: string; verified?: boolean; pending?: boolean; magazineTitle?: string; articles?: OwnerRelayRow[];
  magazines?: OwnerRelayRow[]; changes?: OwnerMagazineChange[]; hasMore?: boolean; already?: boolean; catalogOnly?: boolean; jobId?: string };
type DeliveryTiming = {acceptedAt?:string|null; firstClaimedAt?:string|null; lastClaimedAt?:string|null; finishedAt?:string|null; deviceReceivedAt?:string|null; deviceResultAt?:string|null; noteConfirmedAt?:string|null};
export type OwnerDeliveryTiming = DeliveryTiming & Phases & {jobId:string; action:string; receivedAt?:number; receiptAppliedAt:number; cardCommittedAt?:number};
type Job = { recheckIn?:number; timing?:DeliveryTiming; id: string; status: "queued"|"running"|"done"|"failed"; result?: OwnerRelayReply; error?: string; wake?:unknown };
export type OwnerSyncDetail = OwnerRelayRequest & {jobId:string; requestedAt?:number; result?:OwnerRelayReply; error?:string};
type Receipt = { statusHinted?:boolean; labels?:LocalLabels; id: string; request: OwnerRelayRequest; createdAt: number; running?:boolean; acknowledged?:boolean; authRequired?:boolean; unsent?:boolean };
// Only an explicit write from this mounted session can be submitted after a
// confirmed miss. A stored receipt or a storage event never grants that right.
const interrupted = new WeakMap<Receipt,{body:string; attempts:number}>();
export class OwnerRelayProblem extends Error {
  constructor(message: string, readonly code = "", readonly reason = "") { super(message); }
}
function guard(token: string, signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException("操作を閉じました", "AbortError");
  if (!ownerSessionActive(token)) throw new OwnerRelayProblem("ss_yr でINSIGHTにログインし直してください。", "AUTH");
}
async function send<T>(token: string, body: object, signal: AbortSignal): Promise<T> {
  guard(token, signal);
  const res = await fetchInsightResource(endpoint, {method:"POST",cache:"no-store",signal,
    headers:{"Content-Type":"application/json","X-Insight-Token":token},body:JSON.stringify(body)}, 15000);
  guard(token, signal);
  if (res.status === 401 || res.status === 403) throw new OwnerRelayProblem("ss_yr でINSIGHTにログインし直してください。","AUTH");
  const value = await res.json().catch(() => null);
  if (!res.ok || value?.ok !== true) throw new OwnerRelayProblem(
    res.status === 404 ? "操作の受付状況を確認できませんでした。" : "INSIGHTの同期に接続できませんでした。",
    String(res.status), typeof value?.error === "string" ? value.error : "");
  return value as T;
}
function scopeKey(token: string) { return savedInsightViewKey("owner-relay-receipts",{account:"ss_yr",token}); }
const memory = new Map<string, Map<string,Receipt>>();
const wakeConfigs = new Map<string,unknown>();
// A completed relay job can still contain unverified destinations. Keep these
// separately from live receipts: this list never authorizes another write.
type LocalLabels = {title:string; magazines?:Record<string,string>};
export type OwnerReview = {jobId?:string; since?:number; requestedAt?:number; checked?:boolean; article:string; magazine?:string; wanted:boolean; at:number;
  title:string; destination?:string; state:"unknown"|"failed"|"different"};
function reviewKey(token:string) { return savedInsightViewKey("owner-write-review",{account:"ss_yr",token}); }
const volatileReviews=new Map<string,OwnerReview[]>();
export function ownerReviews(token:string):OwnerReview[] {
  if (!ownerSessionActive(token)) return [];
  const key=reviewKey(token);
  if (volatileReviews.has(key)) return volatileReviews.get(key)!;
  try {
    const rows=JSON.parse(localStorage.getItem(key)||"[]");
    return Array.isArray(rows) ? rows.filter(r=>r && /^n[0-9a-f]{12}$/.test(r.article) &&
      (r.magazine===undefined||/^m[0-9a-f]{12}$/.test(r.magazine)) && typeof r.wanted==="boolean" &&
      typeof r.title==="string" && (r.destination===undefined||typeof r.destination==="string") && Number.isFinite(r.at) &&
      ["unknown","failed","different"].includes(r.state)) : [];
  } catch { return []; }
}
function saveReviews(token:string,rows:OwnerReview[]) {
  const key=reviewKey(token), keep=rows.slice(-100);
  try {
    if (keep.length) localStorage.setItem(key,JSON.stringify(keep));
    else localStorage.removeItem(key);
    volatileReviews.delete(key);
  } catch { volatileReviews.set(key,keep); }
}
function reviewResult(token:string,receipt:Receipt,job:Job) {
  if (!ownerSessionActive(token)) return;
  const q=receipt.request, result=job.result;
  if(q.action==="magazine-batch" && q.article) {
    const article=q.article, proved=memberships(token,article);
    let rows=ownerReviews(token);
    for (const c of q.changes||[]) {
      const key=c.magazine, old=rows.find(r=>r.article===article && r.magazine===key);
      const known=proved[key];
      if(old?.jobId===job.id || (old?.requestedAt??old?.at??0)>receipt.createdAt ||
          known && known.requestedAt>receipt.createdAt)continue;
      rows=rows.filter(r=>r!==old);
      if(known?.jobId===job.id && known.added===c.added)continue;
      const change=result?.changes?.find(r=>r.magazine===key);
      const failed=job.status==="failed" || !!change?.error;
      const since=operationAt(receipt,job);
      if(known && known.at>since)continue;
      rows.push({jobId:job.id,article,magazine:key,wanted:c.added,at:Date.now(),since,
        requestedAt:receipt.createdAt,title:receipt.labels?.title||article,
        destination:receipt.labels?.magazines?.[key],state:failed?"failed":"unknown"});
    }
    saveReviews(token,rows);
    return;
  }
  if (!["like","unlike","status"].includes(q.action)) return;
  let rows=ownerReviews(token);
  if (reads.has(q.action)) {
    if (!rows.length || job.status!=="done" || !result || result.pending || result.catalogOnly) return;
    let changed=false;
    const next:OwnerReview[]=[];
    for (const r of rows) {
      const actual=receipt.createdAt<r.at ? undefined :
        r.magazine ? undefined :
        q.action==="status" && (!q.fields || q.fields.includes("liked")) && q.articles?.includes(r.article) ?
          confirmedLike(result,r.article,receipt.createdAt,r.at)?.liked : undefined;
      if (typeof actual!=="boolean") { next.push(r); continue; }
      changed=true;
      if (actual!==r.wanted) next.push({...r,state:"different",at:receipt.createdAt});
    }
    if (changed) saveReviews(token,next);
    return;
  }
  const article=q.article;
  if (!article) return;
  let changed=false;
  function record(wanted:boolean,verified:boolean,magazine?:string,error?:string) {
    const previous=rows.find(r=>r.article===article && r.magazine===magazine);
    if (previous && previous.at>receipt.createdAt) return;
    if (previous) rows=rows.filter(r=>r!==previous);
    if (!verified) rows.push({article:article!,magazine,wanted,at:Date.now(),
      title:receipt.labels?.title||article!,destination:magazine && receipt.labels?.magazines?.[magazine],
      state:job.status==="failed" || error ? "failed" : "unknown"});
    if (previous || !verified) changed=true;
  }
  record(q.action==="like",job.status==="done" && !!result && !result.pending && result.verified!==false &&
    (result.verified===true || typeof result.already==="boolean"));
  if (changed) saveReviews(token,rows);
}
function operationAt(receipt:Receipt,job:Job) {
  const at=job.result?.observedAt??Date.parse(job.timing?.finishedAt||"");
  return Number.isSafeInteger(at)&&at>0 ? at : receipt.createdAt;
}

// A read is evidence only for its own dated destination. A newer queue
// request must not be cleared by an earlier selection or an old snapshot.
export function acceptMagazineRead(token:string,article:string,result:OwnerRelayReply,readAt?:number) {
  if(!ownerSessionActive(token)||!result.magazines?.length||result.pending||result.catalogOnly||result.verified===false)return;
  const saved=memberships(token,article),reviews=ownerReviews(token);
  const updates:MembershipMap={}, pending=pendingOwnerRequests(token);
  for(const row of result.magazines){
    const old=saved[row.key], review=reviews.find(r=>r.article===article && r.magazine===row.key);
    const at=row.observedAt??result.observedAt??readAt;
    if((!old&&!review)||typeof row.added!=="boolean"||!at||!Number.isSafeInteger(at)||at<=0||
        at<(review?.since??review?.at??0) || (old && at<=old.at))continue;
    if(pending.some(p=>p.article===article&&p.changes?.some(c=>c.magazine===row.key)))continue;
    updates[row.key]={at,added:row.added,requestedAt:at,
      ...(typeof result.added==="boolean"?{anyAdded:result.added}:{}),
      ...(review && review.wanted===row.added && review.jobId?{jobId:review.jobId}:{})};
  }
  if(!recordMemberships(token,article,updates))return;
  const current=memberships(token,article);
  let changed=false;
  const next:OwnerReview[]=[];
  for(const r of reviews){
    const m=r.magazine, proof=r.article===article&&m&&updates[m] && current[m];
    if(!proof||!m||proof.at!==updates[m].at){next.push(r);continue;}
    changed=true;
    if(proof.added!==r.wanted)next.push({...r,state:"different",at:proof.at,since:proof.at});
  }
  if(changed)saveReviews(token,next);
  window.dispatchEvent(new Event(ownerReceiptEvent));
  if(changed)window.dispatchEvent(new CustomEvent(ownerSyncEvent,{detail:{
    action:"membership",article,jobId:"",result:{changes:Object.entries(updates).filter(([m,r])=>
      current[m]?.at===r.at).map(([magazine,r])=>({magazine,added:r.added,verified:true}))}
  }}));
}

const checks=new Map<string,Promise<OwnerRelayReply>>();
function readMembership(token:string,row:OwnerReview,signal:AbortSignal):Promise<OwnerRelayReply>{
  const {article,magazine}=row;
  const live=ownerReviews(token).find(r=>r.article===article && r.magazine===magazine);
  if(!magazine||!live||live.jobId!==row.jobId || pendingOwnerRequests(token).some(
      p=>p.article===article&&p.changes?.some(c=>c.magazine===magazine)))return Promise.resolve({});
  const since=live.since??live.at;
  const key=scopeKey(token)+"/"+article+"/"+magazine+"/"+since;
  const flight=checks.get(key);
  if(flight)return flight;
  const check=send<{article:string;magazine:string;added?:boolean;observedAt?:number;pending?:boolean;verified?:boolean}>(token,
    {op:"membership",article,magazine,since},signal).then(data=>{
    if(data.pending||data.verified===false||data.article!==article||data.magazine!==magazine||!ownerSessionActive(token))return {};
    const rows=ownerReviews(token);
    const current=rows.find(r=>r.article===article&&r.magazine===magazine);
    if(!current||current.jobId!==live.jobId||(current.since??current.at)!==since)return {};
    // Mark only a completed, matching read. A reload must not skip the
    // remaining destinations that have not yet left the local queue.
    const at=data.observedAt;
    if(typeof data.added!=="boolean" || !at || !Number.isSafeInteger(at)||at<since){
      if(!current.checked)saveReviews(token,rows.map(r=>r===current?{...r,checked:true}:r));
      return {};
    }
    acceptMagazineRead(token,article,{observedAt:at,magazines:[{key:magazine,title:magazine,added:data.added}]});
    return {};
  }).finally(()=>checks.delete(key));
  checks.set(key,check);
  return check;
}

// One read per unresolved write, including records left by the previous
// release. Do not schedule retries, re-enqueue a write or scan the catalog.
function checkUnresolved(token:string,jobId?:string) {
  const rows=ownerReviews(token), targets=rows.filter(r=>r.magazine && !r.checked && r.state==="unknown" &&
    (!jobId || r.jobId===jobId) && !pendingOwnerRequests(token).some(p=>
      p.article===r.article&&p.changes?.some(c=>c.magazine===r.magazine)));
  if(!targets.length)return;
  const signal=new AbortController().signal;
  async function drain(){
    while(targets.length&&ownerSessionActive(token)){
      const row=targets.shift()!;
      const read=async()=>{
        if(!ownerReviews(token).some(r=>r.article===row.article&&r.magazine===row.magazine&&
            r.jobId===row.jobId&&!r.checked&&r.state==="unknown"&&r.at===row.at))return;
        await readMembership(token,row,signal);
      };
      try{
        // Another active tab can settle the same receipt. Recheck after it
        // releases the lock so it cannot start a redundant read.
        if(window.navigator?.locks?.request)await window.navigator.locks.request("insight-review:"+scopeKey(token)+":"+row.article+":"+row.magazine,read);
        else await read();
      }catch{/* The exact destination remains available for a manual check. */}
    }
  }
  for(let i=0,n=Math.min(2,targets.length);i<n;i++)void drain();
}
// Re-authentication changes the local storage scope. Import only unresolved
// destinations of this same verified owner once, without reattaching another
// session's job IDs, credentials or send queue.
const recovering=new Map<string,Promise<void>>();
const recovered=new Set<string>();
export function recoverOwnerReviews(token:string):Promise<void>{
  if(!ownerSessionActive(token))return Promise.resolve();
  const key=savedInsightViewKey("owner-destination-recovery", {account:"ss_yr",token});
  const flight=recovering.get(key);
  if(flight)return flight;
  async function restore(){
    if(!ownerSessionActive(token)||recovered.has(key))return;
    try{if(localStorage.getItem(key)==="done")return;}catch{/* Storage can be unavailable. */}
    const {targets}=await send<{targets:Partial<OwnerReview>[]}>(token,{op:"membership-recovery"},new AbortController().signal);
    if(!ownerSessionActive(token)||!Array.isArray(targets))return;
    const rows=ownerReviews(token),pending=pendingOwnerRequests(token);
    const missing:OwnerReview[]=[];
    for(const {article,magazine,wanted,since,requestedAt} of targets.slice(0,12)){
      if(!article||!/^n[0-9a-f]{12}$/.test(article)||!magazine||!/^m[0-9a-f]{12}$/.test(magazine)||
          typeof wanted!=="boolean"||!since||!requestedAt||!Number.isSafeInteger(since)||!Number.isSafeInteger(requestedAt)||
          requestedAt<=0||since<requestedAt||since>Date.now()+60000||
          (memberships(token,article)[magazine]?.at||0)>=since||
          pending.some(p=>p.article===article&&p.changes?.some(c=>c.magazine===magazine))||
          [...rows,...missing].some(r=>r.article===article&&r.magazine===magazine))continue;
      missing.push({article,magazine,wanted,title:article,since,requestedAt,at:since,state:"unknown"});
    }
    if(missing.length){
      saveReviews(token,[...missing.reverse(),...rows]);
      window.dispatchEvent(new Event(ownerReceiptEvent));
      checkUnresolved(token);
    }
    recovered.add(key);
    try{localStorage.setItem(key,"done");}catch{/* In-memory guard still applies. */}
  }
  const run=Promise.resolve().then(async()=>{
    if(window.navigator?.locks?.request)await window.navigator.locks.request(key,restore);
    else await restore();
  }).catch(()=>{/* The existing queue remains usable. */})
    .finally(()=>recovering.delete(key));
  recovering.set(key,run);
  return run;
}

export function checkOwnerReview(token:string,row:OwnerReview,signal:AbortSignal) {
  return row.magazine ? readMembership(token,row,signal) :
    requestOwnerRefresh("status",{articles:[row.article],fields:["liked"]},token,signal);
}

function validReceipt(receipt:Receipt) {
  return /^[a-f\d-]{36}$/i.test(receipt?.id) && typeof receipt.request?.action === "string" && Number.isFinite(receipt.createdAt);
}
function receipts(token:string) {
  const scope = scopeKey(token);
  let entries = memory.get(scope);
  if (!entries) {
    entries = new Map();
    try {
      const saved: Receipt[] = JSON.parse(sessionStorage.getItem(scope) || "[]");
      for (const receipt of saved) if (validReceipt(receipt)) entries.set(receipt.id,receipt);
    } catch { /* In-memory receipts still work when browser storage is unavailable. */ }
    // A closed tab loses sessionStorage, but its write still executes on the device.
    // Independent keys prevent concurrent tabs from overwriting other receipts.
    try {
      for (const key of Object.keys(localStorage)) {
        if (!key.startsWith(scope + ":")) continue;
        const receipt = JSON.parse(localStorage.getItem(key) || "null");
        if (validReceipt(receipt) && key === scope + ":" + receipt.id) entries.set(receipt.id,receipt);
      }
    } catch { /* The session copy remains usable. */ }
    memory.set(scope,entries);
  }
  return entries;
}
function persist(token: string, receipt:Receipt) {
  const scope = scopeKey(token), entries = receipts(token);
  try { sessionStorage.setItem(scope, JSON.stringify([...entries.values()])); } catch { /* volatile session */ }
  if (!reads.has(receipt.request.action)) try {
    if (entries.has(receipt.id)) localStorage.setItem(scope + ":" + receipt.id,JSON.stringify(receipt));
    else localStorage.removeItem(scope + ":" + receipt.id);
  } catch { /* Retain the in-memory or session copy. */ }
  window.dispatchEvent(new Event(ownerReceiptEvent));
}
export function pendingOwnerRequests(token: string) {
  return ownerSessionActive(token) ? [...receipts(token).values()].map(item => ({...item.request,jobId:item.id,
    running:item.running===true,createdAt:item.createdAt,acknowledged:item.acknowledged===true,authRequired:item.authRequired===true,
    unsent:item.unsent===true&&!item.acknowledged})) : [];
}
// Keep a small private, per-session diagnostic ring. No history/thumbnail
// download and no extra requests; only timestamps from authenticated receipts.
function timingKey(token:string) { return savedInsightViewKey("owner-delivery-timing",{account:"ss_yr",token}); }
export function ownerDeliveryTimings(token:string):OwnerDeliveryTiming[] {
  if(!ownerSessionActive(token))return [];
  try {
    const rows=JSON.parse(localStorage.getItem(timingKey(token))||"[]");
    return Array.isArray(rows)?rows.filter(r=>r&&typeof r.jobId==="string"&&typeof r.action==="string"&&Number.isFinite(r.receiptAppliedAt)).slice(-40):[];
  } catch { return []; }
}
function rememberTiming(token:string, receipt:Receipt, job:Job, receivedAt:number) {
  if(reads.has(receipt.request.action)||!job.timing||!ownerSessionActive(token))return;
  try {
    const row:OwnerDeliveryTiming={jobId:receipt.id,action:receipt.request.action,receivedAt,receiptAppliedAt:Date.now()};
    for(const key of ["preflightMs","mutationMs","confirmationMs"] as const) {
      const ms=job.result?.timings?.[key];
      if(typeof ms==="number" && Number.isSafeInteger(ms) && ms>=0 && ms<=43200000)row[key]=ms;
    }
    for(const key of ["acceptedAt","firstClaimedAt","lastClaimedAt","finishedAt","deviceReceivedAt","deviceResultAt","noteConfirmedAt"] as const) {
      const value=job.timing[key];
      if(typeof value==="string"&&Number.isFinite(Date.parse(value)))row[key]=value;
    }
    localStorage.setItem(timingKey(token),JSON.stringify([...ownerDeliveryTimings(token).filter(r=>r.jobId!==receipt.id),row].slice(-40)));
  } catch { /* Diagnostics must never block confirmation. */ }
}
// Record a committed, visible card separately from receipt handling. No network.
export function markMagazineCard(token:string,ids:string[]){
  if(!ids.length||document.hidden||!ownerSessionActive(token))return;
  const rows=ownerDeliveryTimings(token);
  let changed=false;
  for(const row of rows)if(!row.cardCommittedAt&&ids.includes(row.jobId)){
    row.cardCommittedAt=Date.now();changed=true;
  }
  if(changed)try{localStorage.setItem(timingKey(token),JSON.stringify(rows));}catch{/* Optional diagnostics. */}
}
function notify(receipt:Receipt, job:Job) {
  const detail:OwnerSyncDetail = {...receipt.request, jobId:job.id, requestedAt:receipt.createdAt, ...(job.status === "failed" ?
    {error:job.error || "連携端末で操作を完了できませんでした。"} : {result:job.result || {}})};
  window.dispatchEvent(new CustomEvent<OwnerSyncDetail>(ownerSyncEvent, {detail}));
}
// The receipt often outlives the dialog. Commit its exact viewer flags before
// dropping the pending marker, even when no card is currently subscribed.
function rememberResult(token:string,receipt:Receipt,job:Job) {
  const result=job.result, q=receipt.request;
  if(job.status!=="done"||!result)return;
  if(q.action==="magazine-batch" && q.article){
    const updates:MembershipMap={}, at=operationAt(receipt,job);
    for(const desired of q.changes||[]){
      const row=result.changes?.find(r=>r.magazine===desired.magazine);
      if(row?.verified!==true||row.pending||row.error||row.added!==desired.added)continue;
      updates[desired.magazine]={added:desired.added,at,requestedAt:receipt.createdAt,jobId:job.id,
        ...(typeof result.added==="boolean"?{anyAdded:result.added}:{})};
    }
    recordMemberships(token,q.article,updates);
    return;
  }
  if(q.action==="magazines"&&q.article){
    const started=Date.parse(job.timing?.lastClaimedAt||job.timing?.firstClaimedAt||"");
    acceptMagazineRead(token,q.article,result,Number.isFinite(started)?started:receipt.createdAt);
    return;
  }
  if(result.pending || result.verified===false)return;
  const changes:SavedLamps={};
  if ((q.action==="like" || q.action==="unlike") && q.article &&
      (result.verified===true || typeof result.already==="boolean")) {
    const at=result.observedAt ?? receipt.createdAt;
    changes[q.article]={liked:{value:q.action==="like",at,verified:true,actionAt:at}};
  } else if (q.action==="status" && (!q.fields || q.fields.includes("liked"))) {
    for (const row of result.states||[]) {
      const known=confirmedLike(result,row.key,receipt.createdAt);
      if (!q.articles?.includes(row.key) || !known) continue;
      changes[row.key]={liked:{value:known.liked,at:known.observedAt,verified:true}};
    }
  }
  saveLamps(token,changes);
}
function settle(receipt:Receipt,job:Job,token:string,announce:boolean):OwnerRelayReply {
  if (job.id !== receipt.id || !["queued","running","done","failed"].includes(job.status))
    throw new Error("INSIGHTの受付番号を確認できませんでした。");
  interrupted.delete(receipt);
  if (job.status === "queued" || job.status === "running") {
    const current=receipts(token).get(receipt.id);
    if (current && (!current.acknowledged || current.authRequired || !!current.running!==(job.status==="running"))) {
      current.running=job.status==="running";
      current.acknowledged = true;
      delete current.authRequired;
      delete current.unsent;
      persist(token,current);
    }
    return {pending:true,jobId:job.id};
  }
  // Both the durable copy and the mounted card use the same clock for
  // a completed write. Bound a server clock slightly ahead of the device.
  if (job.result?.observedAt && job.result.verified && (receipt.request.action==="like" || receipt.request.action==="unlike"))
    job={...job,result:{...job.result,observedAt:Math.min(job.result.observedAt,Date.now())}};
  if (receipts(token).delete(receipt.id)) {
    const receivedAt=Date.now();
    rememberResult(token,receipt,job);
    reviewResult(token,receipt,job);
    rememberTiming(token,receipt,job,receivedAt);
    persist(token,receipt);
    if (announce) notify(receipt,job);
    if(receipt.request.action==="magazine-batch")checkUnresolved(token,job.id);
  }
  if (job.status === "failed") throw new OwnerRelayProblem(job.error || "連携端末で操作を完了できませんでした。");
  const result=job.result || {};
  if(receipt.request.action==="magazine-batch")return {...result,observedAt:operationAt(receipt,job)};
  if (receipt.request.action==="like" || receipt.request.action==="unlike")
    return {...result,observedAt:result.observedAt??receipt.createdAt};
  if (receipt.request.action==="status" && result.states)
    return {...result,states:result.states.map(row=>({...row,observedAt:row.observedAt??receipt.createdAt}))};
  return result;
}
function signature(request: OwnerRelayRequest) {
  return JSON.stringify([request.action,request.creator,request.article,request.page,request.magazine,request.fields && [...request.fields].sort(),
    request.articles && [...request.articles].sort(), request.changes && [...request.changes].sort((a,b)=>a.magazine.localeCompare(b.magazine))]);
}
function signalDevice(id:string) {
  document.dispatchEvent(new CustomEvent("insight-owner-job-ready",{detail:JSON.stringify({id})}));
}
// Re-notify the locally installed worker only. Never submit a second operation.
export function remindOwnerDevice(token:string,statusOnly=false) {
  if(!ownerSessionActive(token))return false;
  const receipt=[...receipts(token).values()].find(r=>r.acknowledged&&!r.running&&!r.authRequired&&(statusOnly?r.request.action==='status':!reads.has(r.request.action)));
  if(!receipt)return false;
  signalDevice(receipt.id);return true;
}
async function enqueue(request:OwnerRelayRequest,token:string,signal:AbortSignal,nudgeRead=false,labels?:LocalLabels,statusSince=0) {
  guard(token,signal);
  const entries = receipts(token), signatureKey=signature(request);
  const previous = [...entries.values()].find(row => signature(row.request) === signatureKey &&
    (request.action!=="status" || row.createdAt>=statusSince));
  // Resending the same id to enqueue also resolves an acknowledgement lost in transit.
  const receipt:Receipt = previous || {id:window.crypto.randomUUID(),request,createdAt:Date.now(),labels};
  const recoverable=!receipt.acknowledged && !receipt.authRequired &&
    ["like","magazine-batch","add"].includes(request.action);
  if(recoverable && window.navigator.onLine===false){
    receipt.unsent=true;
    interrupted.set(receipt,{body:JSON.stringify(receipt.request),attempts:0});
    entries.set(receipt.id,receipt);persist(token,receipt);
    return {pending:true,jobId:receipt.id};
  }
  delete receipt.unsent;
  interrupted.delete(receipt);
  entries.set(receipt.id,receipt); persist(token,receipt);
  // Closing the panel may cancel a read. A write the owner already confirmed
  // keeps its single bounded acknowledgement request and its original ID.
  const deliverySignal=reads.has(request.action)?signal:new AbortController().signal;
  try {
    let job = await send<Job>(token,{op:"enqueue",id:receipt.id,request:receipt.request},deliverySignal);
    // The receipt observer can finish a previous submission while its repeated
    // acknowledgement is still in transit. Never replace that result with "waiting".
    if (!entries.has(receipt.id) && (job.status === "queued" || job.status === "running")) {
      job = await send<Job>(token,{op:"job",id:receipt.id},deliverySignal);
    }
    const result = settle(receipt, job, token, signal.aborted && !reads.has(request.action));
    if (result.pending) {
      if (!reads.has(request.action) && job.wake) wakeConfigs.set(scopeKey(token),job.wake);
      if(job.status==="queued" && (!reads.has(request.action) || nudgeRead)) signalDevice(receipt.id);
    }
    return result;
  } catch(error) {
    if (previous && error instanceof OwnerRelayProblem && error.code==="AUTH") {
      previous.authRequired=true;persist(token,previous);
    } else if (error instanceof OwnerRelayProblem && ["400","401","403","AUTH","409","422"].includes(error.code)) {
      if (entries.delete(receipt.id)) {
        reviewResult(token,receipt,{id:receipt.id,status:"failed",error:error.message});
        persist(token,receipt);
      }
    } else if(recoverable && !receipt.acknowledged && entries.get(receipt.id)===receipt) {
      interrupted.set(receipt,{body:JSON.stringify(receipt.request),attempts:0});
    }
    throw error;
  } finally { window.dispatchEvent(new Event(wakeEvent)); }
}
function completeRead(request:OwnerRelayRequest, data:OwnerRelayReply) {
  if (request.action === "magazines") return !data.catalogOnly;
  if (request.action !== "status") return true;
  const fields=request.fields || ["liked","added"] as const;
  return (!request.creator || typeof data.following === "boolean") && (request.articles || []).every(key=>
    data.states?.some(row=>row.key===key && fields.every(field=>typeof row[field]==="boolean")));
}
const refreshed = new Map<string,number>();
const pendingPickers = new Map<string,number>();
// The creator gallery asks only for already recorded states here. It must not
// start a note-side magazine scan just because an article is on screen.
export async function readSavedOwnerArticleStatus(args:object,token:string,signal:AbortSignal) {
  const {result,updatedAt}=await send<{result:OwnerRelayReply|null;updatedAt?:string|null}>(token,{op:"read",request:{...args,action:"status"}},signal);
  const at=Date.parse(updatedAt || "");
  return {...result,observedAt:Number.isFinite(at)?at:undefined,
    fresh:result?.fresh!==false && (!Number.isFinite(at) || (Date.now()-at>=0 && Date.now()-at<300000))};
}

// A card may be part of a multi-article receipt restored after a reload.
// Read just this viewer flag. Reuse that receipt even while its initial
// acknowledgement is in flight; the single-key signature would be different.
export async function recheckOwnerLike(key:string,token:string,signal:AbortSignal,since=0):Promise<OwnerRelayReply|undefined> {
  guard(token,signal);
  const entries=receipts(token);
  const receipt=[...entries.values()].find(r=>r.createdAt>=since && coversLikeRead(r.request,key));
  const args={articles:[key],fields:["liked"]};
  if (!receipt) return requestOwnerRefresh("status",args,token,signal,since);
  const saved=await readSavedOwnerArticleStatus(args,token,signal);
  guard(token,signal);
  const row=confirmedLike(saved,key,saved.observedAt,since);
  if (row) return {states:[row]};
  if (!entries.has(receipt.id)) return; // The queue observer already applied it.
  const {jobs}=await send<{jobs:Job[]}>(token,{op:"jobs",ids:[receipt.id],wakeQueued:true},signal);
  guard(token,signal);
  const job=jobs.find(j=>j.id===receipt.id);
  if (!entries.has(receipt.id)) return;
  if (!job) return {};
  return settle(receipt,job,token,true);
}

export async function readOwnerSnapshot(action:string,args:object,token:string,signal:AbortSignal) {
  const request:OwnerRelayRequest={...args,action};
  const data = await send<{result:OwnerRelayReply|null;updatedAt?:string|null}>(token,{op:"read",request},signal);
  if (!data.result || action==="catalog") return data.result;
  const savedAt=Date.parse(data.updatedAt || "");
  if(action==="magazines"&&request.article&&!data.result.catalogOnly){
    if(!data.result.observedAt && Number.isFinite(savedAt))data.result.observedAt=savedAt;
    acceptMagazineRead(token,request.article,data.result);
  }
  const maxAge=action==="articles" ? 900000 : 300000;
  if (!completeRead(request,data.result) || Number.isFinite(savedAt) && Date.now()-savedAt>maxAge) {
    const signatureKey=signature(request), scopedKey=scopeKey(token)+":"+signatureKey;
    const active=[...receipts(token).values()].some(row=>signature(row.request)===signatureKey);
    const requestedAt=Date.now();
    if (!active && requestedAt-(refreshed.get(scopedKey)||0)>60000) {
      refreshed.set(scopedKey,requestedAt);
      if (refreshed.size>1024) refreshed.delete(refreshed.keys().next().value!);
      const refresh=()=>enqueue(request,token,signal).then(result=>{
        if (!result.jobId && !signal.aborted && ownerSessionActive(token))
          notify({id:"",createdAt:requestedAt,request},{id:"",status:"done",result});
      }).catch(()=>{});
      // A batch claim invalidates a running picker for this article. When
      // saved destinations are already selectable, give the click priority.
      // A read queued behind the batch sees its final, fenced membership.
      if (action==="magazines" && data.result.catalogOnly &&
          data.result.magazines?.some(row=>row.editable!==false)) {
        const timer=window.setTimeout(()=>{
          if(pendingPickers.get(scopedKey)!==timer)return;
          pendingPickers.delete(scopedKey);
          if(signal.aborted || !ownerSessionActive(token) || refreshed.get(scopedKey)!==requestedAt)return;
          if([...receipts(token).values()].some(row=>signature(row.request)===signatureKey))return;
          return refresh();
        },9000);
        pendingPickers.set(scopedKey,timer);
      } else void refresh();
    }
  }
  // Do not turn an old saved status into a live device observation. A mixed
  // batch timestamp belongs to its oldest field, not necessarily this like.
  if (action==="status" && Number.isFinite(savedAt))
    return {...data.result,fresh:Date.now()>=savedAt && Date.now()-savedAt<300000};
  return data.result;
}
export async function readOwnerArchive(creator:string,page:number,token:string,signal:AbortSignal) {
  const {result}=await send<{result:OwnerRelayReply|null}>(token,{op:"archive",request:{action:"articles",creator,page}},signal);
  return result;
}
// A local device check has no queue receipt. Resolve only reviews that predate
// this observation, with the same rules used by the remote device.
export function reconcileDeviceLike(token:string,article:string,liked:boolean,at:number) {
  if (!ownerSessionActive(token) || !ownerReviews(token).some(row=>!row.magazine && row.article===article && row.at<=at)) return;
  reviewResult(token,{id:"",createdAt:at,request:{action:"status",articles:[article],fields:["liked"]}},
    {id:"",status:"done",result:{states:[{key:article,liked}]}});
  window.dispatchEvent(new Event(ownerReceiptEvent));
}
export async function requestOwnerRefresh(action:"articles"|"magazines"|"status",args:object,token:string,signal:AbortSignal,statusSince=0) {
  const request={...args,action};
  if(action==="magazines"){
    const key=scopeKey(token)+":"+signature(request);
    window.clearTimeout(pendingPickers.get(key));
    pendingPickers.delete(key);
  }
  if(action==="status" || action==="magazines") {
    const active=[...receipts(token).values()].find(row=>row.acknowledged && !row.authRequired &&
      (action!=="status" || row.createdAt>=statusSince) && signature(row.request)===signature(request));
    if(active) { if(!active.running) signalDevice(active.id); return {pending:true,jobId:active.id}; }
  }
  return enqueue(request,token,signal,action==="status" || action==="magazines",undefined,statusSince);
}
export async function callOwnerRelay(action:string,args:object,token:string,signal:AbortSignal,labels?:LocalLabels):Promise<OwnerRelayReply> {
  if (reads.has(action)) {
    const snapshot = await readOwnerSnapshot(action,args,token,signal);
    if (snapshot) return snapshot;
    const sig=signature({...args,action});
    const active=[...receipts(token).values()].find(r=>r.acknowledged&&!r.authRequired&&signature(r.request)===sig);
    if(active)return {pending:true,jobId:active.id};
  }
  return enqueue({...args,action},token,signal,false,labels);
}

// A mounted owner session keeps watching receipts after a gallery was closed or
// reloaded. The worker owns execution; closing a browser never resubmits writes.
export function observeOwnerQueue(token:string) {
  const controller = new AbortController();
  const pending = receipts(token), scope = scopeKey(token);
  const urgent = new Set<string>();
  const lanes = [{read:false,max:40,busy:false,nextFallback:0},{read:true,max:4,busy:false,nextFallback:0}];
  let batchSupported=true,lastHint=0;
  const hints=new WeakMap<Receipt,number>();
  const broadcasts=new WeakMap<Receipt,number>();
  const leaseChecks=new WeakMap<Receipt,number>();
  let lastBroadcast=0, lastStatusHint=0;
  // Recover a lost initial realtime hint on an already due status lookup.
  // The batch endpoint checks session and queued state before broadcasting.
  // No push, timer, new job or additional receipt request.
  function statusHint(group:Receipt[]) {
    const now=Date.now();
    if(!batchSupported || now-lastStatusHint<60000 || now-lastBroadcast<3000 ||
       !group.every(r=>r.request.action==="status" && r.acknowledged && !r.running &&
         !r.unsent && !r.authRequired && !r.statusHinted && now-r.createdAt>=15000) ||
       writes().length)return false;
    lastStatusHint=now;
    for(const r of group){r.statusHinted=true;persist(token,r);}
    return true;
  }
  function retryHint(group:Receipt[]){
    const now=Date.now();
    if(now-lastBroadcast<3000)return {};
    const waiting=group.filter(r=>{
      const attempts=broadcasts.get(r)||0;
      if(reads.has(r.request.action)||!r.acknowledged)return false;
      if(r.running)return now>=(leaseChecks.get(r)??Infinity);
      return attempts<3&&now-r.createdAt>=[3000,15000,60000][attempts];
    });
    if(!waiting.length)return {};
    for(const r of waiting){
      if(r.running)leaseChecks.delete(r);
      else broadcasts.set(r,(broadcasts.get(r)||0)+1);
    }
    lastBroadcast=now;
    return {wakeQueued:true};
  }
  // Sleeping tabs can lose both the initial DOM event and the realtime hint.
  // Piggyback on existing authenticated checks, with one shared backoff.
  function nudge(r:Receipt) {
    const age=Date.now()-r.createdAt;
    if(reads.has(r.request.action)||r.running||!r.acknowledged||r.authRequired||!visible())return;
    const n=hints.get(r)||0;
    if(n>=3||age<[3000,15000,60000][n]||Date.now()-lastHint<3000)return;
    if(document.documentElement.getAttribute("data-insight-owner-device")!=="1")return;
    hints.set(r,n+1);lastHint=Date.now();signalDevice(r.id);
  }
  const nextChecks = new WeakMap<Receipt,{at:number; delay:number}>();
  let subscription:ReturnType<typeof listenForOwnerReceipts> | undefined;
  let subscriptionIdle:ReturnType<typeof setTimeout> | undefined;
  let timer:ReturnType<typeof setTimeout> | undefined;

  function visible() { return !document.hidden && window.navigator.onLine!==false && !controller.signal.aborted && ownerSessionActive(token); }
  function writes() { return [...pending.values()].filter(entry => !entry.authRequired && !reads.has(entry.request.action)); }
  function disconnect() {
    clearTimeout(subscriptionIdle); subscriptionIdle=undefined;
    subscription?.stop(); subscription=undefined;
    if (!writes().length) wakeConfigs.delete(scope);
  }
  function syncSubscription() {
    if (!visible()) { disconnect(); return; }
    if (!writes().length) {
      // Reuse the joined socket as the owner moves from article to article.
      if (subscription && !subscriptionIdle) subscriptionIdle=setTimeout(disconnect,30000);
      return;
    }
    clearTimeout(subscriptionIdle); subscriptionIdle=undefined;
    const config=wakeConfigs.get(scope);
    if (config) {
      subscription ??= listenForOwnerReceipts(() => {
        const items=writes();
        checkNow(batchSupported ? items : items.slice(0,1));
      });
      subscription.update(config);
    }
  }
  function nextCheck(receipt:Receipt) {
    let next=nextChecks.get(receipt);
    if (!next) {
      // On a return or slow acknowledgement the initial interval already elapsed.
      // The same batch and backoff limits still apply to every subsequent check.
      const now=Date.now();
      const start=!reads.has(receipt.request.action) && receipt.acknowledged ? Math.min(now,receipt.createdAt) : now;
      next={at:start+600,delay:600};
      nextChecks.set(receipt,next);
    }
    return next;
  }
  function checkNow(entries:Receipt[]) {
    if (!visible()) return;
    for (const receipt of entries) urgent.add(receipt.id);
    poll();
  }
  // Each lane makes at most one authenticated request at a time. An outstanding
  // gallery read cannot block writes, and a completion hint collects all due
  // write receipts into one request instead of issuing one POST per article.
  function poll() {
    clearTimeout(timer); timer=undefined;
    if (!visible()) return;
    const now=Date.now();
    let earliest=Infinity;
    for (const lane of lanes) {
      if (lane.busy) continue;
      const entries=[...pending.values()].filter(receipt=>reads.has(receipt.request.action)===lane.read &&
        (!receipt.authRequired || urgent.has(receipt.id)));
      const due=(r:Receipt)=>urgent.has(r.id)?0:nextCheck(r).at;
      entries.sort((a,b)=>due(a)-due(b) || nextCheck(a).at-nextCheck(b).at);
      if (!entries.length) continue;
      const hinted=urgent.has(entries[0].id);
      const at=hinted ? now : Math.max(lane.nextFallback,due(entries[0]));
      if (at>now) { earliest=Math.min(earliest,at); continue; }
      // Share one fallback check across staggered timers. An explicit hint
      // bypasses the gap so a confirmed action can be shown immediately.
      const group=entries.slice(0,batchSupported?lane.max:1).filter(receipt=>due(receipt)<=now+(hinted?0:600));
      lane.busy=true;
      lane.nextFallback=now+600;
      for (const receipt of group) urgent.delete(receipt.id);
      void verify(group,lane);
    }
    if (earliest<Infinity) timer=setTimeout(poll,Math.max(0,earliest-now));
  }
  function reportProblem(receipt:Receipt,error:unknown) {
    const current=pending.get(receipt.id);
    if (error instanceof OwnerRelayProblem && error.code==="AUTH" && current) {
      if (!current.authRequired) { current.authRequired=true; persist(token,current); }
    } else if (error instanceof OwnerRelayProblem && error.code==="404" && Date.now()-receipt.createdAt>60000 && pending.delete(receipt.id)) {
      const failed:Job={id:receipt.id,status:"failed",error:"受付を確認できませんでした。もう一度お試しください。"};
      reviewResult(token,receipt,failed);
      persist(token,receipt);
      notify(receipt,failed);
    }
  }
  async function missing(receipt:Receipt) {
    const saved=interrupted.get(receipt);
    const age=Date.now()-receipt.createdAt;
    if(!saved || saved.attempts>=2 || age<0 || age>=12*3600000 || receipt.acknowledged || receipt.authRequired ||
       pending.get(receipt.id)!==receipt || saved.body!==JSON.stringify(receipt.request)) {
      reportProblem(receipt,new OwnerRelayProblem("","404"));return;
    }
    if(!visible())return;
    // A transport failure alone never triggers a second submission. We must
    // have a scoped, successful lookup that found no job (or a JOB_NOT_FOUND).
    saved.attempts++;
    delete receipt.unsent;
    persist(token,receipt);
    try {
      const job=await send<Job>(token,{op:"enqueue",id:receipt.id,request:receipt.request},controller.signal);
      if(pending.get(receipt.id)!==receipt)return;
      const reply=settle(receipt,job,token,true);
      if(reply.pending && job.wake)wakeConfigs.set(scope,job.wake);
      if(job.status==="queued")signalDevice(receipt.id);
    } catch(error) {
      if(error instanceof OwnerRelayProblem && ["400","AUTH","403","409","422"].includes(error.code)) interrupted.delete(receipt);
      reportProblem(receipt,error);
    }
  }
  async function verify(group:Receipt[],lane:typeof lanes[number]) {
    try {
      let jobs:Job[], wake:unknown;
      const recover=lane.read && statusHint(group);
      if (group.length===1 && !recover) {
        const job=await send<Job>(token,{op:"job",id:group[0].id,...retryHint(group)},controller.signal);
        jobs=[job];wake=job.wake;
      } else {
        const reply=await send<{jobs:Job[];wake?:unknown}>(token,{op:"jobs",ids:group.map(r=>r.id),...(recover?{wakeQueued:true}:retryHint(group))},controller.signal);
        if (!Array.isArray(reply.jobs)) throw new Error("受付一覧を確認できませんでした。");
        jobs=reply.jobs;wake=reply.wake;
      }
      if (wake && !lane.read) wakeConfigs.set(scope,wake);
      const byId=new Map(jobs.map(job=>[job.id,job]));
      for (const receipt of group) {
        const job=byId.get(receipt.id);
        if (job) {
          leaseChecks.delete(receipt);
          if(!lane.read && job.status==="running" && typeof job.recheckIn==="number" &&
              Number.isFinite(job.recheckIn) && job.recheckIn>0 && job.recheckIn<=10000)
            leaseChecks.set(receipt,Date.now()+job.recheckIn+200);
          const returned=receipt.running && job.status==="queued";
          try {
            settle(receipt,job,token,true);
            if(returned){
              broadcasts.delete(receipt);hints.delete(receipt);
              nextChecks.set(receipt,{at:Date.now(),delay:1500});
            }
            if(job.status==="queued"&&pending.has(receipt.id))nudge(receipt);
          } catch { /* Terminal failures were reported by settle. */ }
        } else if (group.length>1) await missing(receipt);
      }
    } catch(error) {
      if (group.length>1 && error instanceof OwnerRelayProblem && error.code==="400" && error.reason==="UNKNOWN_OPERATION") {
        batchSupported=false;
        for (const receipt of group) urgent.add(receipt.id);
      } else if(group.length===1 && error instanceof OwnerRelayProblem && error.code==="404" && error.reason==="JOB_NOT_FOUND") {
        await missing(group[0]);
      } else {
        for (const receipt of group) reportProblem(receipt,error);
      }
    } finally {
      lane.busy=false;
      if (!controller.signal.aborted) {
        for (const receipt of group) {
          if (!pending.has(receipt.id)) { urgent.delete(receipt.id); continue; }
          // The joined socket can interrupt every fallback. Never poll a
          // stranded running lease at 1.5 s for its entire lifetime.
          const age=Date.now()-receipt.createdAt;
          const ceiling=lane.read ? 10000 : age<5000 ? 1500 : age<20000 ? 3000 : 10000;
          const boundary=leaseChecks.get(receipt);
          const delay=boundary ? Math.max(1500,boundary-Date.now()) : Math.min(ceiling,nextCheck(receipt).delay*1.5);
          nextChecks.set(receipt,{at:Date.now()+delay,delay});
        }
        syncSubscription(); poll();
      }
    }
  }
  function wake() { syncSubscription(); poll(); }
  function completed(event:Event) {
    const detail=(event as CustomEvent).detail;
    if (!visible() || typeof detail !== "string" || detail.length>80) return;
    try {
      const receipt=pending.get(JSON.parse(detail)?.id);
      if (receipt) checkNow([receipt]);
    } catch { /* Only an id for a receipt in this session can trigger a check. */ }
  }
  function otherTab(event:StorageEvent) {
    if (!ownerSessionActive(token)) return;
    if (event.key===reviewKey(token)||event.key===membershipStorageKey(token)) { window.dispatchEvent(new Event(ownerReceiptEvent));return; }
    if (!event.key?.startsWith(scope+":")) return;
    const id=event.key.slice(scope.length+1);
    if (!event.newValue) {
      const receipt=pending.get(id);
      if (receipt) checkNow([receipt]);
      return;
    }
    try {
      const receipt=JSON.parse(event.newValue);
      if (validReceipt(receipt) && receipt.id===id && !reads.has(receipt.request.action)) {
        const old=pending.get(id);
        pending.set(id,receipt);
        window.dispatchEvent(new Event(ownerReceiptEvent));
        if(visible()&&receipt.acknowledged&&!receipt.running&&!old?.acknowledged&&document.documentElement.getAttribute("data-insight-owner-device")==="1")signalDevice(receipt.id);
        wake();
      }
    } catch { /* Ignore a malformed storage event. */ }
  }
  let lastResume=0;
  function resume() {
    syncSubscription();
    if (!visible()) { lastResume=0; return; }
    if (visible()){
      if(Date.now()-lastResume<250)return;
      lastResume=Date.now();
      if(Date.now()-lastHint>=3000&&remindOwnerDevice(token))lastHint=Date.now();
      checkNow([...pending.values()]);
    }
  }
  let remoteHintAt=0;
  async function remoteHint() {
    if(Date.now()-remoteHintAt<5000||document.documentElement.getAttribute("data-insight-owner-device")!=="1")return;
    remoteHintAt=Date.now();
    try {
      const reg=await window.navigator.serviceWorker.getRegistration();
      const sub=await reg?.pushManager?.getSubscription();
      if(!sub||controller.signal.aborted||!ownerSessionActive(token))return;
      const lookup=async()=>{
        const {ready}=await send<{ready?:string}>(token,{op:"push-wake",endpoint:sub.endpoint},controller.signal);
        guard(token,controller.signal);
        if(ready&&/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(ready))signalDevice(ready);
      };
      // The worker notifies every client. Coalesce concurrent lookups only
      // within this login. A parked tab cannot hold the next alert's lock.
      const locks=window.navigator.locks;
      if(locks?.request)await locks.request("insight-push:"+scope+":"+Math.floor(remoteHintAt/5000),
        {ifAvailable:true},async lock=>{if(lock)await lookup();});
      else await lookup();
    }catch{/* An optional wake cannot modify or replay an owner operation. */}
  }
  function onPush(event:MessageEvent){
    if(event.data?.type!=="insight-owner-action-waiting-v1"||!ownerSessionActive(token))return;
    if(!window.navigator.serviceWorker?.controller||event.source!==window.navigator.serviceWorker.controller)return;
    if(Date.now()-lastHint<2000)return;
    if(remindOwnerDevice(token))lastHint=Date.now();
    else void remoteHint();
    if(visible()&&writes().length)checkNow(writes());
  }
  window.navigator.serviceWorker?.addEventListener?.("message",onPush);
  window.addEventListener(wakeEvent,wake);
  window.addEventListener("storage",otherTab);
  document.addEventListener("insight-owner-job-updated",completed);
  document.addEventListener("visibilitychange",resume);
  window.addEventListener("pageshow",resume);
  window.addEventListener("focus",resume);
  window.addEventListener("online",resume);
  checkUnresolved(token);
  wake();
  return ()=>{
    controller.abort(); clearTimeout(timer); disconnect(); wakeConfigs.delete(scope);
    window.navigator.serviceWorker?.removeEventListener?.("message",onPush);
    window.removeEventListener(wakeEvent,wake);
    window.removeEventListener("storage",otherTab);
    document.removeEventListener("insight-owner-job-updated",completed);
    document.removeEventListener("visibilitychange",resume);
    window.removeEventListener("pageshow",resume);
    window.removeEventListener("focus",resume);
    window.removeEventListener("online",resume);
  };
}

// Registration is requested only after the owner opens settings on a paired device.
export function ownerPush(token:string,op:"push-key"|"push-enable"|"push-disable"|"push-status",endpoint:string|undefined,signal:AbortSignal) {
  return send<{enabled?:boolean;publicKey?:string}>(token,{op,...(endpoint?{endpoint}:{})},signal);
}

export type OwnerOutgoingLike={id:string;article:string;creator:string;name:string;title:string;at:string;liked:boolean};
export async function readOwnerOutgoingLikes(page:number,from:string|undefined,token:string,signal:AbortSignal,afterArticle?:string,query?:string) {
  const result=await send<{rows:OwnerOutgoingLike[];total:number;since?:string|null;appliedQuery?:string}>(token,{op:"outgoing-likes",page,from,afterArticle,query},signal);
  if(query&&result.appliedQuery!==query)throw new OwnerRelayProblem("検索条件を確認できませんでした。");
  return result;
}

