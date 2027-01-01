import {useEffect,useRef,useState} from "react";
import {recoverOwnerReviews,ownerReceiptEvent,ownerSessionActive,ownerSyncEvent,pendingOwnerRequests,ownerReviews,checkOwnerReview,type OwnerReview,remindOwnerDevice,ownerPush,type OwnerSyncDetail} from "./owner-note-remote";

const verbs:Record<string,string>={like:"スキ",unlike:"スキ取消",add:"マガジン追加",remove:"マガジン解除","magazine-batch":"マガジン",follow:"フォロー",unfollow:"フォロー解除"};
const queued=(token:string)=>pendingOwnerRequests(token).filter(x=>Object.hasOwn(verbs,x.action)||x.action==="status");
function lastReceiverEvent(){
 try{
  const names:Record<string,string>={"suspend":"ページ中断","resume":"ページ復帰","rpc-timeout":"通信応答なし","storage-timeout":"端末内の応答なし","standby-start":"受信担当の引き継ぎ開始","primary-returned":"元の受信担当が復帰"};
  const [at,event]=JSON.parse(sessionStorage.getItem("insight-owner-events-v1")||"[]").at(-1);
  if(Number.isFinite(at)&&Object.hasOwn(names,event))return names[event]+"（"+new Date(at).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo"})+" JST）";
 }catch{/* Optional local trace only. */}
 return "";
}
function verified(d:OwnerSyncDetail){
 if(!d.result||d.error||d.result.pending||d.result.verified===false)return false;
 if(d.action==="magazine-batch")return !!d.changes?.length&&d.changes.every(x=>d.result?.changes?.some(y=>x.magazine===y.magazine&&y.verified===true&&!y.pending&&!y.error&&y.added===x.added));
 return d.result.verified===true||typeof d.result.already==="boolean";
}
const capable=()=>typeof window!=="undefined"&&!!window.navigator.serviceWorker&&"Notification" in window&&"PushManager" in window;
function keyBytes(key:string){
 const b=atob(key.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(key.length/4)*4,"="));
 const bytes=Uint8Array.from(b,c=>c.charCodeAt(0));
 if(bytes.length!==65||bytes[0]!==4)throw Error("KEY");
 return bytes;
}
export function OwnerDelivery({token}:{token:string}){
 const [all,setJobs]=useState(()=>queued(token)),[recent,setRecent]=useState(""),[status,setStatus]=useState("");
 const jobs=all.filter(x=>x.action!=="status"),checks=all.filter(x=>x.action==="status");
 const waitingChecks=checks.filter(x=>x.acknowledged&&!x.running&&!x.authRequired);
 const [eventLabel,setEventLabel]=useState(""),[hint,setHint]=useState("");
 const [checking,setChecking]=useState(""), [reviewMessage,setReviewMessage]=useState("");
 const reviews=ownerReviews(token), receipts=reviews.length ? pendingOwnerRequests(token) : [];
 const verifying=useRef(new Map<string,OwnerReview>());
 function reviewed(row:OwnerReview){
   const match=ownerReviews(token).find(r=>r.article===row.article&&r.magazine===row.magazine);
   setRecent("");
   setReviewMessage(!match?"反映を確認しました。":match.state==="different"?"未反映です。記事を開いて操作を確認してください。":"状態を確認できませんでした。");
 }
 const [busy,setBusy]=useState(false),[enabled,setEnabled]=useState<boolean|null>(null);
 const operation=useRef<AbortController|null>(null),last=useRef(0);
 const [paired,setPaired]=useState(false);
 const [offer,setOffer]=useState(false);
 const [blocked,setBlocked]=useState(false);
 // Local checks only. Neither permission nor a server registration is
 // requested on mount, login, focus or a late userscript injection.
 useEffect(()=>{
  let disposed=false,revision=0;
  const root=document.documentElement;
  async function inspect(){
   const id=++revision;
   const local=root.getAttribute("data-insight-owner-device")==="1"&&ownerSessionActive(token);
   setPaired(local);
   if(!local||!capable()){setOffer(false);return;}
   const permission=window.Notification.permission;
   setBlocked(permission==="denied");
   if(permission!=="granted"){
    setEnabled(false);setOffer(true);return;
   }
   try{
    const reg=await window.navigator.serviceWorker.getRegistration();
    const sub=await reg?.pushManager?.getSubscription();
    if(!disposed&&!operation.current&&id===revision&&ownerSessionActive(token)){
     setOffer(!sub);
     if(sub)setEnabled(previous=>previous===false?null:previous);
     if(!sub)setEnabled(false);
    }
   }catch{/* Explicit settings remain available. */}
  }
  const changed=()=>{if(!operation.current)void inspect();};
  const observer=new MutationObserver(changed);
  observer.observe(root,{attributes:true,attributeFilter:["data-insight-owner-device"]});
  window.navigator.serviceWorker?.addEventListener?.("controllerchange",changed);
  window.addEventListener("focus",changed);
  changed();
  return()=>{disposed=true;observer.disconnect();window.removeEventListener("focus",changed);
   window.navigator.serviceWorker?.removeEventListener?.("controllerchange",changed);};
 },[token]);
 useEffect(()=>{
  function refresh(){setJobs(queued(token));setHint("");}
  function complete(e:Event){
   const d=(e as CustomEvent<OwnerSyncDetail>).detail;
   if(!ownerSessionActive(token)||!d)return;
   if(d.action==="membership"){
     setRecent("");setReviewMessage("");refresh();return;
   }
   const row=verifying.current.get(d.jobId);
   if(row){verifying.current.delete(d.jobId);reviewed(row);return;}
   if(!Object.hasOwn(verbs,d.action))return;
   setReviewMessage("");
   setRecent(verbs[d.action]+(verified(d)?" ・ 反映済み":d.error?" ・ 失敗":" ・ 結果を要確認"));
   refresh();
  }
  window.addEventListener(ownerReceiptEvent,refresh);
  window.addEventListener(ownerSyncEvent,complete);
  void recoverOwnerReviews(token);
  return()=>{window.removeEventListener(ownerReceiptEvent,refresh);window.removeEventListener(ownerSyncEvent,complete);operation.current?.abort();};
 },[token]);
 async function verify(row:OwnerReview){
  if(checking || !ownerSessionActive(token))return;
  setChecking(row.article);setReviewMessage("");
  try{
   const result=await checkOwnerReview(token,row,new AbortController().signal);
   if(!ownerSessionActive(token))return;
   if(result.jobId)verifying.current.set(result.jobId,row);
   else reviewed(row);
  }catch{if(ownerSessionActive(token))setReviewMessage("状態を確認できませんでした。");}
  finally{setChecking("");}
 }
 async function manage(action:"check"|"on"|"off"){
  if(operation.current||!ownerSessionActive(token))return;
  const local=document.documentElement.getAttribute("data-insight-owner-device")==="1";
  setPaired(local);
  if(!capable()){setStatus("このブラウザでは端末通知を利用できません。");return;}
  if(!local&&action==="on"){setStatus("本人通知を連携した端末で開いてください。");return;}
  const c=new AbortController();operation.current=c;setBusy(true);
  const valid=()=>!c.signal.aborted&&ownerSessionActive(token);
  const api=(op:"push-key"|"push-enable"|"push-disable"|"push-status",sub?:PushSubscription)=>ownerPush(token,op,sub?.endpoint,c.signal);
  let created:PushSubscription|null=null;
  try{
   if(action==="on"&&window.Notification.permission!=="granted"&&(await window.Notification.requestPermission())!=="granted"){
    if(valid()){setBlocked(String(window.Notification.permission)==="denied");setStatus("通知は許可されていません。");}return;
   }
   if(!valid())return;
   const reg=await window.navigator.serviceWorker.getRegistration();
   if(!reg?.active||!reg.pushManager||!valid())throw Error("START");
   let sub=await reg.pushManager.getSubscription();
   if(action==="check"){
    const on=sub&&window.Notification.permission==="granted"?(await api("push-status",sub)).enabled===true:false;
    if(valid()){setEnabled(on);setStatus(on?"この端末への通知は有効です。":local?"この端末の通知はオフです。":"通知の設定は、本人通知を連携したEdgeで開いてください。");}
    return;
   }
   if(action==="off"){
    if(sub){
     if((await api("push-status",sub)).enabled!==true)throw Error("SCOPE");
     await api("push-disable",sub);
     if(valid())await sub.unsubscribe().catch(()=>false);
    }
    if(valid()){setEnabled(false);setOffer(true);setStatus("端末への通知を停止しました。");}return;
   }
   if(!valid()||document.documentElement.getAttribute("data-insight-owner-device")!=="1")throw Error("START");
   const bytes=keyBytes((await api("push-key")).publicKey||"");
   if(!valid())return;
   if(sub){
    const key=sub.options.applicationServerKey;
    if(!key||key.byteLength!==bytes.length||!new Uint8Array(key).every((x,i)=>x===bytes[i]))throw Error("SCOPE");
   }else sub=created=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes});
   if(!valid()){if(created)await created.unsubscribe();return;}
   await api("push-enable",sub);
   if(valid()){setEnabled(true);setOffer(false);setStatus("この端末の通知を登録しました。");}
  }catch{
   if(created)await created.unsubscribe().catch(()=>false);
   if(valid())setStatus("設定を確認できませんでした。本人通知を連携したEdgeで、接続と通知の許可を確認してください。");
  }finally{operation.current=null;if(valid())setBusy(false);}
 }
 const counts=[
   ["未送信",jobs.filter(x=>x.unsent&&!x.authRequired).length],
   ["受付確認中",jobs.filter(x=>!x.unsent&&!x.acknowledged&&!x.authRequired).length],
   ["保留（連携端末待ち）",jobs.filter(x=>x.acknowledged&&!x.running&&!x.authRequired).length],
   ["処理中",jobs.filter(x=>x.running&&!x.authRequired).length],
   ["再ログイン",jobs.filter(x=>x.authRequired).length]
 ] as const;
 const waiting=counts[2][1];
 const setup=paired&&offer&&capable()&&ownerSessionActive(token);
 return <>
 {setup&&<div className="insight-delivery insight-push-offer">
  <strong>操作待ちの通知はオフです</strong>
  <p>{blocked?"ブラウザのサイト設定でINSIGHTの通知を許可してください。":"タブを閉じた後も、スキやマガジンの処理が始まらないときに通知します。休止中はタップでINSIGHTに戻れます。"}</p>
  {!blocked&&<button type="button" disabled={busy} onClick={()=>void manage("on")}>この端末の通知をオン</button>}
  <small role="status">{busy?"確認中…":status}</small>
 </div>}
 {checks.length>0&&<div className="insight-delivery">
  <strong>このタブの状態確認　{checks.length}件</strong>
  {checks.slice(-4).map(x=><small key={x.jobId}>{new Date(x.createdAt).toLocaleTimeString("ja-JP",{timeZone:"Asia/Tokyo"})} JST　{x.authRequired?"再ログイン":x.unsent?"未送信":x.running?"処理中":x.acknowledged?"連携端末待ち":"受付確認中"}</small>)}
  {waitingChecks.length>0&&<>
   <p>状態確認だけでは通知は届きません。連携済みのスマホかPCでINSIGHTが受信すると進みます。</p>
   {paired&&<button type="button" onClick={()=>{
     if(Date.now()-last.current<5000||document.documentElement.getAttribute("data-insight-owner-device")!=="1")return;
     if(remindOwnerDevice(token,true)){last.current=Date.now();setHint("この端末に合図しました。受信結果を待っています。");}
   }}>この端末で状態確認の受信を再開</button>}
   {hint&&<small role="status">{hint}</small>}
  </>}
 </div>}
 <details className="insight-delivery" onToggle={e=>{if(e.currentTarget.open)setEventLabel(lastReceiverEvent());if(e.currentTarget.open&&enabled===null)void manage("check");}}>
  <summary>操作の反映状況・端末通知{enabled===true?"　通知登録済み":paired&&!offer&&enabled===null?"　登録を確認":""}{reviews.length>0 && <strong>　要確認 {reviews.length}件</strong>}{jobs.length?"　"+jobs.length+"件待ち":!reviews.length && recent?"　"+recent:""}</summary>
  <p>{paired?"このタブで本人通知を検出しました。接続の継続は未確認です。":"このタブで本人通知を検出できません。連携済みのブラウザでINSIGHTを開いてください。"} ここには他の端末や外部からの依頼は表示されない場合があります。</p>
  {paired&&eventLabel&&<small>このタブの直近の診断記録　{eventLabel}</small>}
  {reviews.length>0 && <div className="insight-owner-review">
    {reviews.slice().reverse().map(r=>{
      const read=receipts.find(j=>r.magazine ? j.action==="magazines" && j.article===r.article :
        j.action==="status" && j.articles?.includes(r.article));
      const writing=jobs.some(j=>j.article===r.article && (r.magazine ? j.changes?.some(c=>c.magazine===r.magazine) : ["like","unlike"].includes(j.action)));
      const verb=r.magazine?(r.wanted?"追加":"解除"):(r.wanted?"スキ":"スキ取消");
      return <div key={r.article+"/"+(r.magazine||"like")}>
        <span>{r.title}　{r.destination||r.magazine}　{verb}・{r.state==="failed"?"失敗":r.state==="different"?"未反映":"未確認"}</span>
        <button type="button" disabled={!!checking||!!read||writing} onClick={()=>void verify(r)}>
          {writing?"同期中":read?.authRequired?"要ログイン":read||checking===r.article?"確認中":"状態を再確認"}
        </button>
      </div>;
    })}
  </div>}
  {reviewMessage&&<p role="status">{reviewMessage}</p>}
  {jobs.length>0&&<p role="status">{counts.filter(([,n])=>n>0).map(([label,n])=>label+" "+n+"件").join("・")}。次の記事に進めます。</p>}
  {jobs.some(x=>x.authRequired)&&<p>ログインの再確認が必要です。</p>}
  {jobs.slice(-6).map(x=><small key={x.jobId}>{verbs[x.action]}　{new Date(x.createdAt).toLocaleTimeString("ja-JP",{timeZone:"Asia/Tokyo"})}　{x.authRequired?"再ログイン":x.unsent?"未送信":x.running?"処理中":x.acknowledged?"保留（連携端末待ち）":"受付確認中"}</small>)}
  {waiting>0&&paired&&<button onClick={()=>{
    if(Date.now()-last.current<5000)return;
    if(remindOwnerDevice(token)){last.current=Date.now();setStatus("端末へ合図しました。操作の重複送信はありません。");}
  }}>この端末に再通知</button>}
  {counts[0][1]>0&&<p>未送信の操作があります。通信が戻るまでこのタブを閉じずにお待ちください。</p>}
  {waiting>0&&<p>連携端末で実行できるようになったら再開します。Edgeが休止中なら、連携済みのタブを開くと再開できます。再操作は不要です。</p>}
  {jobs.length>0&&recent&&<small>直近の確認結果　{recent}</small>}
  <p>登録後、書き込みが約8秒以上待機すると通知します。同じ端末への通知は2分に1回までです。状態確認だけでは通知しません。休止中や終了時は通知をタップしてください。記事名や相手の情報は通知に含めません。</p>
  {!setup&&enabled!==null&&(paired||enabled)&&<button type="button" disabled={busy} onClick={()=>void manage(enabled?"off":"on")}>{enabled?"この端末の通知をオフ":"この端末の通知をオン"}</button>}
  {!setup&&<small role="status">{busy?"確認中…":status}</small>}
  {!busy&&enabled===null&&capable()&&<button onClick={()=>void manage("check")}>設定を再確認</button>}
 </details></>;
}
