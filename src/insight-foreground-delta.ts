import { INSIGHT_TOKEN_KEY } from "./insight-account-store";
import { fetchInsightResource } from "./insight-view-lifecycle";
type Kind="likes"|"comments";
type DeltaResult={ok:boolean;complete?:boolean;partial?:boolean;paused?:boolean;skipped?:boolean;pendingArticles?:number;newLikes?:number;articles?:number;inserted?:number;changed?:number;[key:string]:any};
const BASE="https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/";
const inFlight=new Map<string,Promise<DeltaResult>>(),once=new Map<string,DeltaResult>();
export function foregroundDelta(kind:Kind,manual=false):Promise<DeltaResult>{
 const token=localStorage.getItem(INSIGHT_TOKEN_KEY)||"";
 if(!token)return Promise.reject(new Error("INSIGHT_LOGIN_REQUIRED"));
 const key=token+"|"+kind,flight=inFlight.get(key);
 if(flight)return flight;
 const prior=once.get(key);
 if(!manual&&prior)return Promise.resolve(prior);
 const url=BASE+(kind==="likes"?"insight-member-api":"insight-comment-refresh");
 const task=(async()=>{
  const r=await fetchInsightResource(url,{method:"POST",headers:{"Content-Type":"application/json","X-Insight-Token":token},body:JSON.stringify(kind==="likes"?{action:"like_delta"}:{action:"refresh",delta:true}),cache:"no-store"},45000);
  const p=await r.json();
  if(localStorage.getItem(INSIGHT_TOKEN_KEY)!==token)throw new Error("INSIGHT_ACCOUNT_CHANGED");
  if(!r.ok||(p?.ok!==true&&!(kind==="comments"&&p?.partial===true&&Number.isSafeInteger(p?.failedArticles))))throw new Error(p?.error||"差分確認に失敗しました");
  once.set(key,p);return p as DeltaResult;
 })();
 inFlight.set(key,task);void task.finally(()=>inFlight.delete(key)).catch(()=>{});
 return task;
}
export function deltaResultMessage(result:DeltaResult){
 if(result.paused)return "保存先のメンテナンス中です。";
 if(result.skipped)return "直前に確認済みです。少し待ってから再確認してください。";
 if(result.complete===false||result.partial||result.truncated)return "差分確認は途中です。もう一度更新してください。"+(result.pendingArticles?" 残り"+result.pendingArticles+"記事。":"");
 return "";
}
