import { ACTIVE_ACCOUNT_KEY, EXPLICIT_LOGOUT_KEY_PREFIX, INSIGHT_TOKEN_KEY } from "./insight-account-store";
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
export type OwnerMagazineChange = { magazine: string; added?: boolean; verified?: boolean; error?: string };
export type OwnerRelayRow = { key: string; title: string; added?: boolean; editable?: boolean; publishedAt?: number;
  thumbnail?: string; url?: string; author?: string; excerpt?: string; owner?: boolean | string; owned?: boolean; relation?: string };
export type OwnerRelayReply = { added?: boolean; following?: boolean; liked?: boolean; states?: {key:string; liked?:boolean; added?:boolean}[];
  magazine?: string; verified?: boolean; pending?: boolean; magazineTitle?: string; articles?: OwnerRelayRow[];
  magazines?: OwnerRelayRow[]; changes?: OwnerMagazineChange[]; hasMore?: boolean; already?: boolean; catalogOnly?: boolean; jobId?: string };
type Job = { id: string; status: "queued"|"running"|"done"|"failed"; result?: OwnerRelayReply; error?: string; wake?:unknown };
export type OwnerSyncDetail = OwnerRelayRequest & {jobId:string; requestedAt?:number; result?:OwnerRelayReply; error?:string};
type Receipt = { id: string; request: OwnerRelayRequest; createdAt: number; acknowledged?:boolean; authRequired?:boolean };
export class OwnerRelayProblem extends Error {
  constructor(message: string, readonly code = "", readonly reason = "") { super(message); }
}
export function ownerSessionActive(token: string) {
  const account = localStorage.getItem(ACTIVE_ACCOUNT_KEY);
  return !!token && localStorage.getItem(INSIGHT_TOKEN_KEY) === token &&
    (!account || account.toLowerCase() === "ss_yr") && localStorage.getItem(EXPLICIT_LOGOUT_KEY_PREFIX + "ss_yr") !== "1";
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
    acknowledged:item.acknowledged===true,authRequired:item.authRequired===true})) : [];
}
function notify(receipt:Receipt, job:Job) {
  const detail:OwnerSyncDetail = {...receipt.request, jobId:job.id, requestedAt:receipt.createdAt, ...(job.status === "failed" ?
    {error:job.error || "連携端末で操作を完了できませんでした。"} : {result:job.result || {}})};
  window.dispatchEvent(new CustomEvent<OwnerSyncDetail>(ownerSyncEvent, {detail}));
}
function settle(receipt:Receipt,job:Job,token:string,announce:boolean):OwnerRelayReply {
  if (job.id !== receipt.id || !["queued","running","done","failed"].includes(job.status))
    throw new Error("INSIGHTの受付番号を確認できませんでした。");
  if (job.status === "queued" || job.status === "running") {
    const current=receipts(token).get(receipt.id);
    if (current && (!current.acknowledged || current.authRequired)) {
      current.acknowledged = true;
      delete current.authRequired;
      persist(token,current);
    }
    return {pending:true,jobId:job.id};
  }
  if (receipts(token).delete(receipt.id)) {
    persist(token,receipt);
    if (announce) notify(receipt,job);
  }
  if (job.status === "failed") throw new OwnerRelayProblem(job.error || "連携端末で操作を完了できませんでした。");
  return job.result || {};
}
function signature(request: OwnerRelayRequest) {
  return JSON.stringify([request.action,request.creator,request.article,request.page,request.magazine,request.fields && [...request.fields].sort(),
    request.articles && [...request.articles].sort(), request.changes && [...request.changes].sort((a,b)=>a.magazine.localeCompare(b.magazine))]);
}
async function enqueue(request:OwnerRelayRequest,token:string,signal:AbortSignal) {
  guard(token,signal);
  const entries = receipts(token), signatureKey=signature(request);
  const previous = [...entries.values()].find(row => signature(row.request) === signatureKey);
  // Resending the same id to enqueue also resolves an acknowledgement lost in transit.
  const receipt = previous || {id:window.crypto.randomUUID(),request,createdAt:Date.now()};
  entries.set(receipt.id,receipt); persist(token,receipt);
  try {
    let job = await send<Job>(token,{op:"enqueue",id:receipt.id,request:receipt.request},signal);
    // The receipt observer can finish a previous submission while its repeated
    // acknowledgement is still in transit. Never replace that result with "waiting".
    if (!entries.has(receipt.id) && (job.status === "queued" || job.status === "running")) {
      job = await send<Job>(token,{op:"job",id:receipt.id},signal);
    }
    const result = settle(receipt, job, token, false);
    if (result.pending && !reads.has(request.action)) {
      if (job.wake) wakeConfigs.set(scopeKey(token),job.wake);
      document.dispatchEvent(new CustomEvent("insight-owner-job-ready",{detail:JSON.stringify({id:receipt.id})}));
    }
    return result;
  } catch(error) {
    if (previous && error instanceof OwnerRelayProblem && error.code==="AUTH") {
      previous.authRequired=true;persist(token,previous);
    } else if (error instanceof OwnerRelayProblem && ["400","401","403","AUTH","422"].includes(error.code)) {
      entries.delete(receipt.id); persist(token,receipt);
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
export async function readOwnerSnapshot(action:string,args:object,token:string,signal:AbortSignal) {
  const request={...args,action};
  const data = await send<{result:OwnerRelayReply|null;updatedAt?:string|null}>(token,{op:"read",request},signal);
  if (!data.result || action==="catalog") return data.result;
  const savedAt=Date.parse(data.updatedAt || "");
  const maxAge=action==="articles" ? 900000 : 300000;
  if (!completeRead(request,data.result) || Number.isFinite(savedAt) && Date.now()-savedAt>maxAge) {
    const signatureKey=signature(request), scopedKey=scopeKey(token)+":"+signatureKey;
    const active=[...receipts(token).values()].some(row=>signature(row.request)===signatureKey);
    const requestedAt=Date.now();
    if (!active && requestedAt-(refreshed.get(scopedKey)||0)>60000) {
      refreshed.set(scopedKey,requestedAt);
      if (refreshed.size>1024) refreshed.delete(refreshed.keys().next().value!);
      void enqueue(request,token,signal).then(result=>{
        if (!result.jobId && !signal.aborted && ownerSessionActive(token))
          notify({id:"",createdAt:requestedAt,request},{id:"",status:"done",result});
      }).catch(()=>{});
    }
  }
  return data.result;
}
export async function readOwnerArchive(creator:string,page:number,token:string,signal:AbortSignal) {
  const {result}=await send<{result:OwnerRelayReply|null}>(token,{op:"archive",request:{action:"articles",creator,page}},signal);
  return result;
}
export async function requestOwnerRefresh(action:"articles"|"magazines"|"status",args:object,token:string,signal:AbortSignal) {
  return enqueue({...args,action},token,signal);
}
export async function callOwnerRelay(action:string,args:object,token:string,signal:AbortSignal):Promise<OwnerRelayReply> {
  if (reads.has(action)) {
    const snapshot = await readOwnerSnapshot(action,args,token,signal);
    if (snapshot) return snapshot;
  }
  return enqueue({...args,action},token,signal);
}

// A mounted owner session keeps watching receipts after a gallery was closed or
// reloaded. The worker owns execution; closing a browser never resubmits writes.
export function observeOwnerQueue(token:string) {
  const controller = new AbortController();
  const pending = receipts(token), scope = scopeKey(token);
  const urgent = new Set<string>();
  const lanes = [{read:false,max:40,busy:false,nextFallback:0},{read:true,max:4,busy:false,nextFallback:0}];
  let batchSupported=true;
  const nextChecks = new WeakMap<Receipt,{at:number; delay:number}>();
  let subscription:ReturnType<typeof listenForOwnerReceipts> | undefined;
  let subscriptionIdle:ReturnType<typeof setTimeout> | undefined;
  let timer:ReturnType<typeof setTimeout> | undefined;

  function visible() { return !document.hidden && !controller.signal.aborted && ownerSessionActive(token); }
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
      next={at:Date.now()+600,delay:600};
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
      persist(token,receipt);
      notify(receipt,{id:receipt.id,status:"failed",error:"受付を確認できませんでした。もう一度お試しください。"});
    }
  }
  async function verify(group:Receipt[],lane:typeof lanes[number]) {
    try {
      let jobs:Job[], wake:unknown;
      if (group.length===1) {
        const job=await send<Job>(token,{op:"job",id:group[0].id},controller.signal);
        jobs=[job];wake=job.wake;
      } else {
        const reply=await send<{jobs:Job[];wake?:unknown}>(token,{op:"jobs",ids:group.map(r=>r.id)},controller.signal);
        if (!Array.isArray(reply.jobs)) throw new Error("受付一覧を確認できませんでした。");
        jobs=reply.jobs;wake=reply.wake;
      }
      if (wake && !lane.read) wakeConfigs.set(scope,wake);
      const byId=new Map(jobs.map(job=>[job.id,job]));
      for (const receipt of group) {
        const job=byId.get(receipt.id);
        if (job) {
          try { settle(receipt,job,token,true); } catch { /* Terminal failures were reported by settle. */ }
        } else if (group.length>1) reportProblem(receipt,new OwnerRelayProblem("","404"));
      }
    } catch(error) {
      if (group.length>1 && error instanceof OwnerRelayProblem && error.code==="400" && error.reason==="UNKNOWN_OPERATION") {
        batchSupported=false;
        for (const receipt of group) urgent.add(receipt.id);
      } else {
        for (const receipt of group) reportProblem(receipt,error);
      }
    } finally {
      lane.busy=false;
      if (!controller.signal.aborted) {
        for (const receipt of group) {
          if (!pending.has(receipt.id)) { urgent.delete(receipt.id); continue; }
          const recentWrite=!lane.read && Date.now()-receipt.createdAt<30000;
          const delay=Math.min(recentWrite?1500:10000,nextCheck(receipt).delay*1.5);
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
    if (!ownerSessionActive(token) || !event.key?.startsWith(scope+":")) return;
    const id=event.key.slice(scope.length+1);
    if (!event.newValue) {
      const receipt=pending.get(id);
      if (receipt) checkNow([receipt]);
      return;
    }
    try {
      const receipt=JSON.parse(event.newValue);
      if (validReceipt(receipt) && receipt.id===id && !reads.has(receipt.request.action)) {
        pending.set(id,receipt);wake();
      }
    } catch { /* Ignore a malformed storage event. */ }
  }
  function resume() {
    syncSubscription();
    if (visible()) checkNow([...pending.values()]);
  }
  window.addEventListener(wakeEvent,wake);
  window.addEventListener("storage",otherTab);
  document.addEventListener("insight-owner-job-updated",completed);
  document.addEventListener("visibilitychange",resume);
  window.addEventListener("pageshow",resume);
  window.addEventListener("online",resume);
  wake();
  return ()=>{
    controller.abort(); clearTimeout(timer); disconnect(); wakeConfigs.delete(scope);
    window.removeEventListener(wakeEvent,wake);
    window.removeEventListener("storage",otherTab);
    document.removeEventListener("insight-owner-job-updated",completed);
    document.removeEventListener("visibilitychange",resume);
    window.removeEventListener("pageshow",resume);
    window.removeEventListener("online",resume);
  };
}
