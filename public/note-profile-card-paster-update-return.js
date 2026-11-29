/* Save the originating editor view before handing control to the script manager. */
(function(){
'use strict';
const page=typeof unsafeWindow!=='undefined'?unsafeWindow:window;
if(page.location.hostname!=='editor.note.com')return;
function create(environment={}){
 const w=environment.window||page,d=environment.document||w.document;
 let storage;try{storage=environment.storage||w.sessionStorage}catch{}
 const now=environment.now||(()=>Date.now());
 const navigate=environment.navigate||(url=>w.location.assign(url));
 const reload=environment.reload||(()=>w.location.reload());
 const hash=environment.hash||async function(value){
  if(!w.crypto?.subtle)throw Error('保存した画面の照合を準備できません');
  const bytes=await w.crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');
 };
 const prefix='mumei_profile_card_update_return_v1:',ttl=30*60*1000;
 let active=null,settling=null;
 function draft(value){try{const u=new URL(value);return u.protocol==='https:'&&u.hostname==='editor.note.com'&&!u.port&&!u.username&&!u.password&&/^\/notes\/n[0-9a-f]{12}\/edit$/.test(u.pathname)?u.origin+u.pathname:null}catch{return null}}
 const current=()=>draft(w.location.href);
 const key=url=>prefix+url;
 function read(){const url=current();if(!url)return null;try{const r=JSON.parse(storage.getItem(key(url))||'null');return r?.schema===1&&r.url===url&&Number.isFinite(r.at)&&now()-r.at>=0&&now()-r.at<ttl&&typeof r.fingerprint==='string'?r:null}catch{return null}}
 function write(r){storage.setItem(key(r.url),JSON.stringify(r));if(storage.getItem(key(r.url))!==JSON.stringify(r))throw Error('元の画面を記録できません')}
 function clear(url=current()){try{if(url)storage.removeItem(key(url))}catch{}}
 function status(options,text,bad=false){try{options.status?.(text,bad)}catch{}}
 function cleanup(task){if(!task)return;if(task.returned){
  w.removeEventListener('focus',task.returned);w.removeEventListener('pageshow',task.shown);w.removeEventListener('pagehide',task.departed);d.removeEventListener('visibilitychange',task.returned);
 }if(active===task)active=null}
 function cancel(reason){const task=active;cleanup(task);clear(task?.url||current());settling=null;if(reason&&task)status(task.options,reason,true);return true}
 const finite=value=>Number.isFinite(Number(value))?Math.max(0,Number(value)):0;
 function path(element){const result=[];let node=element;while(node&&node!==d.body&&result.length<24){const parent=node.parentElement;if(!parent)return null;result.unshift(Array.prototype.indexOf.call(parent.children,node));node=parent}return node===d.body?result:null}
 function locate(parts){if(!Array.isArray(parts)||parts.length>24)return null;let node=d.body;for(const index of parts){if(!Number.isInteger(index)||index<0)return null;node=node?.children?.[index]}return node||null}
 function identity(element){return element.tagName+'|'+element.id+'|'+element.className}
 function detailsKey(element){return element.id||Array.from(element.attributes).filter(a=>a.name.startsWith('data-')).map(a=>a.name+'='+a.value).sort().join('|')+'|'+element.querySelector('summary')?.textContent}
 function snapshot(panel){
  const containers=[];let node=d.querySelector('.ProseMirror')?.parentElement;
  while(node&&node!==d.body&&node!==d.documentElement){if(node.scrollHeight>node.clientHeight||node.scrollWidth>node.clientWidth){const p=path(node);if(p)containers.push({path:p,identity:identity(node),top:finite(node.scrollTop),left:finite(node.scrollLeft)})}node=node.parentElement}
  return{window:{x:finite(w.scrollX),y:finite(w.scrollY)},containers,panel:{top:finite(panel?.querySelector('.body')?.scrollTop),left:finite(panel?.querySelector('.body')?.scrollLeft),collapsed:!!panel?.classList.contains('collapsed'),tiny:!!panel?.classList.contains('tiny'),details:Array.from(panel?.querySelectorAll('details')||[],element=>({key:detailsKey(element),open:element.open}))}};
 }
 function state(options){const value=options.documentState?.();if(typeof value!=='string'||!value.length)throw Error('本文の編集状態を確認できません');return value}
 function savedContent(value){
  try{
   const parsed=JSON.parse(value);if(parsed?.body?.type!=='doc'||typeof parsed.title!=='string')return value;
   const canonical=(item,ignoreImageId=false)=>{
    if(Array.isArray(item))return item.map(entry=>canonical(entry));
    if(!item||typeof item!=='object')return item;
    const backedImage=item.type==='image'&&typeof item.attrs?.src==='string'&&item.attrs.src.length>0;
    return Object.fromEntries(Object.keys(item).sort().filter(key=>!(ignoreImageId&&key==='id')).map(key=>[key,canonical(item[key],key==='attrs'&&backedImage)]));
   };
   return JSON.stringify(canonical(parsed));
  }catch{return value}
 }
 function unchanged(task){
  if(current()!==task.url||task.options.isBusy?.())return false;
  const value=state(task.options);
  return value===task.document||task.saved&&savedContent(value)===savedContent(task.document);
 }
 function hasPending(){return !!active||!!read()}
 async function begin(panel,options={}){
  if(active?.handoff&&active.url===current()){active.checkReturn();return false}
  if(active||read()){status(options,'元の下書きで更新を確認しています');return false}
  const task={url:current(),options,left:false,handoff:false,reloaded:false,document:null};
  if(!task.url){status(options,'保存済みの下書きで更新してください',true);return false}
  active=task;
  try{
   if(options.isBusy?.())throw Error('作成を一時停止してから更新してください');
   task.document=state(options);
   status(options,'元の下書きを保存しています…');
   await options.flush?.();
   if(!unchanged(task))throw Error('編集内容や画面が変わったため、更新を開きませんでした');
   const saved=await options.save?.();
   if(saved!==true&&saved?.confirmed!==true)throw Error('下書き保存を確認できません。保存完了後に更新してください');
   task.saved=true;
   if(!unchanged(task))throw Error('保存中に編集内容が変わりました。もう一度保存して更新してください');
   task.document=state(options);
   const fingerprint=await hash(task.document);
   if(active!==task||!unchanged(task))throw Error('編集内容や画面が変わったため、更新を開きませんでした');
   const record={schema:1,url:task.url,at:now(),fromVersion:String(options.version||''),targetVersion:options.targetVersion?String(options.targetVersion):null,fingerprint,view:snapshot(panel),phase:'opened'};
   write(record);
   task.checkReturn=()=>{
    if(d.visibilityState==='hidden'||task.reloaded||active!==task)return;
    try{
     if(!unchanged(task)){cancel('更新前と編集内容が変わったため、再読み込みを止めました。本文を保存してください');return}
     task.reloaded=true;write({...record,phase:'reload'});cleanup(task);
     status(options,'元の下書きで更新内容を確認します…');reload();
    }catch{cancel('元の下書きの状態を確認できないため、再読み込みを止めました')}
   };
   task.departed=()=>{task.left=true};
   task.returned=()=>{
    if(d.visibilityState==='hidden'){task.left=true;return}
    if(task.left)task.checkReturn();
   };
   task.shown=event=>{if(event.persisted)task.left=true;task.returned()};
   w.addEventListener('focus',task.returned);w.addEventListener('pageshow',task.shown);w.addEventListener('pagehide',task.departed);d.addEventListener('visibilitychange',task.returned);
   const url=new URL('https://raw.githubusercontent.com/mumei-s/note-insight/main/public/note-profile-card-likes300-fix-v220.user.js');
   url.searchParams.set('v',String(options.version||'2.9.79'));url.searchParams.set('ts',String(now()));
   task.handoff=true;
   status(options,'このタブから更新します。更新後は「戻る」で元の下書きへ。編集画面のままなら更新ボタンで適用を確認できます');
   await navigate(url.href);
   return true;
  }catch(error){if(active===task){cleanup(task);clear(task.url);status(options,error?.message||'更新画面を開けませんでした',true)}return false}
 }
 function compare(a,b){if(!/^\d+(?:\.\d+){1,3}$/.test(a)||!/^\d+(?:\.\d+){1,3}$/.test(b))return null;const aa=a.split('.').map(Number),bb=b.split('.').map(Number);for(let i=0;i<Math.max(aa.length,bb.length);i++){const diff=(aa[i]||0)-(bb[i]||0);if(diff)return Math.sign(diff)}return 0}
 function scroll(element,left,top){if(!element)return;element.scrollLeft=Math.min(finite(left),Math.max(0,element.scrollWidth-element.clientWidth));element.scrollTop=Math.min(finite(top),Math.max(0,element.scrollHeight-element.clientHeight))}
 async function restore(panel,options={}){
  if(active)return false;const record=read();if(!record)return true;
  if(options.isBusy?.()||!panel?.isConnected)return false;
  let document;try{document=state(options)}catch{return false}
  let fingerprint;try{fingerprint=await hash(document);if(active||current()!==record.url||options.isBusy?.()||state(options)!==document)return false}catch{return false}
  const pending=read();if(!pending)return true;
  if(pending.at!==record.at||pending.fingerprint!==record.fingerprint)return false;
  if(fingerprint!==record.fingerprint){
   // A native save may assign image IDs or normalize otherwise unchanged nodes.
   // Wait for a stable mounted editor before restoring only its view, never its body.
   if(settling?.recordAt!==record.at||settling.url!==record.url||settling.fingerprint!==fingerprint){
    settling={recordAt:record.at,url:record.url,fingerprint,at:now()};return false;
   }
   if(now()-settling.at<800)return false;
  }
  settling=null;
  clear(record.url);
  for(const saved of record.view?.containers||[]){const element=locate(saved.path);if(element&&identity(element)===saved.identity)scroll(element,saved.left,saved.top)}
  const p=record.view?.panel||{};
  panel.classList.toggle('collapsed',p.collapsed===true);panel.classList.toggle('tiny',p.tiny===true);
  const details=Array.from(panel.querySelectorAll('details'));
  for(const saved of p.details||[]){const matching=details.filter(element=>detailsKey(element)===saved.key);if(matching.length===1)matching[0].open=saved.open===true}
  scroll(panel.querySelector('.body'),p.left,p.top);
  const root=d.scrollingElement||d.documentElement,position=record.view?.window||{};
  w.scrollTo(Math.min(finite(position.x),Math.max(0,root.scrollWidth-w.innerWidth)),Math.min(finite(position.y),Math.max(0,root.scrollHeight-w.innerHeight)));
  const version=String(options.version||''),newer=compare(version,record.fromVersion),target=record.targetVersion?compare(version,record.targetVersion):0;
  if(newer===1&&target!==null&&target>=0)status(options,'v'+version+'を確認しました。元の下書きと表示位置へ戻りました');
  else status(options,'元の下書きと表示位置へ戻りました。更新の適用は確認できません',true);
  return true;
 }
 return{begin,restore,cancel,hasPending,isUpdating:()=>!!active,validDraftUrl:draft};
}
const api=create();api.create=create;page.__MUMEI_PROFILE_CARD_UPDATE_RETURN__=api;
})();
