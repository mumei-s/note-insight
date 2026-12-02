import { ACTIVE_ACCOUNT_KEY, EXPLICIT_LOGOUT_KEY_PREFIX, INSIGHT_TOKEN_KEY } from "./insight-account-store";
import { savedInsightViewKey } from "./insight-saved-view";
import { fetchInsightResource } from "./insight-view-lifecycle";

const endpoint = "https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-owner-actions";
export const ownerSyncEvent = "insight-owner-sync";
const wakeEvent = "insight-owner-queue-changed";
const reads = new Set(["articles", "magazines", "status"]);
export type OwnerRelayRequest = { action: string; creator?: string; article?: string; articles?: string[]; page?: number;
  magazine?: string; changes?: { magazine: string; added: boolean }[]; confirmed?: boolean };
export type OwnerMagazineChange = { magazine: string; added?: boolean; verified?: boolean; error?: string };
export type OwnerRelayRow = { key: string; title: string; added?: boolean; editable?: boolean; publishedAt?: number;
  thumbnail?: string; url?: string; author?: string; excerpt?: string; owner?: boolean | string; owned?: boolean; relation?: string };
export type OwnerRelayReply = { added?: boolean; following?: boolean; liked?: boolean; states?: {key:string; liked?:boolean; added?:boolean}[];
  magazine?: string; verified?: boolean; pending?: boolean; magazineTitle?: string; articles?: OwnerRelayRow[];
  magazines?: OwnerRelayRow[]; changes?: OwnerMagazineChange[]; hasMore?: boolean; already?: boolean; catalogOnly?: boolean; jobId?: string };
type Job = { id: string; status: "queued"|"running"|"done"|"failed"; result?: OwnerRelayReply; error?: string };
export type OwnerSyncDetail = OwnerRelayRequest & {jobId:string; requestedAt?:number; result?:OwnerRelayReply; error?:string};
type Receipt = { id: string; request: OwnerRelayRequest; createdAt: number };
export class OwnerRelayProblem extends Error {
  constructor(message: string, readonly code = "") { super(message); }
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
    res.status === 404 ? "操作の受付状況を確認できませんでした。" : "INSIGHTの同期に接続できませんでした。", String(res.status));
  return value as T;
}
function scopeKey(token: string) { return savedInsightViewKey("owner-relay-receipts",{account:"ss_yr",token}); }
const memory = new Map<string, Map<string,Receipt>>();
function receipts(token:string) {
  const scope = scopeKey(token);
  let entries = memory.get(scope);
  if (!entries) {
    entries = new Map();
    try {
      const saved: Receipt[] = JSON.parse(sessionStorage.getItem(scope) || "[]");
      for (const receipt of saved) if (/^[a-f\d-]{36}$/i.test(receipt?.id) && typeof receipt.request?.action === "string"
          && Number.isFinite(receipt.createdAt)) entries.set(receipt.id,receipt);
    } catch { /* In-memory receipts still work when browser storage is unavailable. */ }
    memory.set(scope,entries);
  }
  return entries;
}
function persist(token: string) {
  try { sessionStorage.setItem(scopeKey(token), JSON.stringify([...receipts(token).values()])); } catch { /* volatile session */ }
}
export function pendingOwnerRequests(token: string): (OwnerRelayRequest & {jobId:string})[] {
  return ownerSessionActive(token) ? [...receipts(token).values()].map(item => ({...item.request,jobId:item.id})) : [];
}
function notify(receipt:Receipt, job:Job) {
  const detail:OwnerSyncDetail = {...receipt.request, jobId:job.id, requestedAt:receipt.createdAt, ...(job.status === "failed" ?
    {error:job.error || "連携端末で操作を完了できませんでした。"} : {result:job.result || {}})};
  window.dispatchEvent(new CustomEvent<OwnerSyncDetail>(ownerSyncEvent, {detail}));
}
function settle(receipt:Receipt,job:Job,token:string,announce:boolean):OwnerRelayReply {
  if (job.id !== receipt.id || !["queued","running","done","failed"].includes(job.status))
    throw new Error("INSIGHTの受付番号を確認できませんでした。");
  if (job.status === "queued" || job.status === "running") return {pending:true,jobId:job.id};
  if (receipts(token).delete(receipt.id)) {
    persist(token);
    if (announce) notify(receipt,job);
  }
  if (job.status === "failed") throw new OwnerRelayProblem(job.error || "連携端末で操作を完了できませんでした。");
  return job.result || {};
}
function signature(request: OwnerRelayRequest) {
  return JSON.stringify([request.action,request.creator,request.article,request.page,request.magazine,
    request.articles && [...request.articles].sort(), request.changes && [...request.changes].sort((a,b)=>a.magazine.localeCompare(b.magazine))]);
}
async function enqueue(request:OwnerRelayRequest,token:string,signal:AbortSignal) {
  guard(token,signal);
  const entries = receipts(token), signatureKey=signature(request);
  const previous = [...entries.values()].find(row => signature(row.request) === signatureKey);
  // Resending the same id to enqueue also resolves an acknowledgement lost in transit.
  const receipt = previous || {id:window.crypto.randomUUID(),request,createdAt:Date.now()};
  entries.set(receipt.id,receipt); persist(token);
  try {
    const job = await send<Job>(token,{op:"enqueue",id:receipt.id,request:receipt.request},signal);
    return settle(receipt, job, token, false);
  } catch(error) {
    if (error instanceof OwnerRelayProblem && ["400","401","403","AUTH","422"].includes(error.code)) {
      entries.delete(receipt.id); persist(token);
    }
    throw error;
  } finally { window.dispatchEvent(new Event(wakeEvent)); }
}
function completeRead(request:OwnerRelayRequest, data:OwnerRelayReply) {
  if (request.action === "magazines") return !data.catalogOnly;
  if (request.action !== "status") return true;
  return (!request.creator || typeof data.following === "boolean") && (request.articles || []).every(key=>
    data.states?.some(row=>row.key===key && typeof row.liked==="boolean" && typeof row.added==="boolean"));
}
const refreshed = new Map<string,number>();
export async function readOwnerSnapshot(action:string,args:object,token:string,signal:AbortSignal) {
  const request={...args,action};
  const data = await send<{result:OwnerRelayReply|null;updatedAt?:string|null}>(token,{op:"read",request},signal);
  if (!data.result) return null;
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
  let timer:ReturnType<typeof setTimeout> | undefined, checking=false, interval=900;
  function schedule(delay:number) {
    if (timer || checking || document.hidden || controller.signal.aborted || !ownerSessionActive(token) || !receipts(token).size) return;
    timer = setTimeout(()=>{ timer=undefined; void check(); },delay);
  }
  async function check() {
    checking=true;
    const existing=[...receipts(token).values()];
    for (let i=0; i<existing.length && !controller.signal.aborted && ownerSessionActive(token); i+=4) {
      await Promise.all(existing.slice(i,i+4).map(async receipt=>{
        try {
          const job=await send<Job>(token,{op:"job",id:receipt.id},controller.signal);
          settle(receipt,job,token,true);
        } catch(error) {
          if (error instanceof OwnerRelayProblem && error.code==="404" && Date.now()-receipt.createdAt>60000) {
            if (receipts(token).delete(receipt.id)) {
              persist(token); notify(receipt,{id:receipt.id,status:"failed",error:"受付を確認できませんでした。もう一度お試しください。"});
            }
          }
        }
      }));
    }
    checking=false;
    schedule(interval=Math.min(10000,interval*1.5));
  }
  const wake=()=>{ interval=900; schedule(interval); };
  window.addEventListener(wakeEvent,wake); document.addEventListener("visibilitychange",wake);
  wake();
  return ()=>{controller.abort();clearTimeout(timer);window.removeEventListener(wakeEvent,wake);document.removeEventListener("visibilitychange",wake);};
}
