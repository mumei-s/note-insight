/* Explicit local observations for the existing INSIGHT article maker. No polling. */
(function(){
 "use strict";
 const key=account=>"insight-studio-local-v1:"+account;
 const ENABLE="insight-studio-owner-enabled-v1";
 const read=async k=>{try{return typeof GM!=="undefined"&&GM.getValue?await GM.getValue(k,[]):typeof GM_getValue==="function"?GM_getValue(k,[]):[]}catch{return[]}};
 const write=async(k,v)=>{if(typeof GM!=="undefined"&&GM.setValue)return GM.setValue(k,v);if(typeof GM_setValue==="function")return GM_setValue(k,v);throw Error("保存機能がありません")};
 const article=/^https:\/\/note\.com\/([a-z0-9_-]+)\/n\/(n[0-9a-f]{12})(?:[/?#]|$)/i;
 const canonical=h=>{try{const m=new URL(h,location.origin).href.match(article);return m?"https://note.com/"+m[1].toLowerCase()+"/n/"+m[2].toLowerCase():""}catch{return""}};
 const links=(root,limit)=>Array.from(new Set(Array.from(root.querySelectorAll("a[href],iframe[src],[data-url]")).map(el=>canonical(el.getAttribute("href")||el.getAttribute("src")||el.getAttribute("data-url")||"")).filter(Boolean))).slice(0,limit);
 if(location.origin==="https://mumei-s.github.io"&&location.pathname.startsWith("/note-insight/")){
  window.addEventListener("insight-studio-request-observations",async e=>{
   const x=e.detail||{},account=String(x.account||"").toLowerCase(),token=localStorage.getItem("mumei-insight-access-token");
   const current=()=>account==="ss_yr"&&typeof x.nonce==="string"&&Boolean(token)&&localStorage.getItem("mumei-insight-active-account-v3")===account&&localStorage.getItem("mumei-insight-access-token")===token&&localStorage.getItem("mumei-insight-explicit-logout:ss_yr")!=="1";
   if(!current())return;
   await write(ENABLE,true);let rows=await read(key(account));if(!current())return;if(!Array.isArray(rows))rows=[];
   window.dispatchEvent(new CustomEvent("insight-studio-observations",{detail:{account,nonce:x.nonce,rows:rows.slice(0,12)}}));
  });return;
 }
 if(location.origin!=="https://note.com")return;
 async function identity(){
  const r=await fetch("/api/v2/current_user",{credentials:"include",cache:"no-store",signal:AbortSignal.timeout(8000)});
  if(!r.ok)return "";const j=await r.json(),u=(j.data??j).user||(j.data??j);
  const id=String(u?.urlname||u?.url_name||u?.username||"").replace(/^@/,"").toLowerCase();return /^[a-z0-9_-]+$/.test(id)?id:"";
 }
 const BUTTON="insight-studio-local-capture";
 const NOTICE='[data-mumei-notice-shell-v2958="1"],.m-navbarNotice,.m-navbarNoticeItem,[class*="navbarNoticeItem"],[class*="notificationList" i],[class*="noticeList" i],[data-testid*="notification-item" i],[data-testid*="notice-item" i],#mumei-inline-notification-controls-v1,[data-mumei-notification-controls="1"]';
 const visible=el=>{if(!el?.isConnected||!el.getClientRects().length)return false;for(let p=el;p&&p!==document.body;p=p.parentElement){const cs=getComputedStyle(p);if(p.hidden||p.getAttribute("aria-hidden")==="true"||p.hasAttribute("inert")||cs.display==="none"||cs.visibility==="hidden")return false}return true};
 function eligibleRoute(){
  const a=location.href.match(article);
  return location.pathname==="/"||/^\/(?:tag|hashtag)\/[^/]+\/?$/.test(location.pathname)||Boolean(a&&a[1].toLowerCase()==="ss_yr");
 }
 function noticeOpen(){
  if(/^\/(?:notifications|notices)(?:\/|$)/i.test(location.pathname))return true;
  try{const p=window.__mumeiNotificationReaderV4?.findPanel?.();if(p&&visible(p))return true}catch{}
  if(Array.from(document.querySelectorAll(NOTICE)).some(visible))return true;
  let n=false,o=false;for(const el of document.querySelectorAll('button,[role="tab"],a')){const t=el.textContent.trim();if(!/^(?:通知|お知らせ)(?:\s*\d+)?$/.test(t)||!visible(el))continue;if(t.startsWith("通知"))n=true;else o=true;if(n&&o)return true}
  return false;
 }
 function eligible(){return eligibleRoute()&&Boolean(document.querySelector("main"))&&!noticeOpen()}
 function install(){
  if(document.getElementById("insight-studio-local-capture"))return;
  const button=document.createElement("button");button.id=BUTTON;button.type="button";button.textContent="観測";button.title="INSIGHT 観測を保存";button.setAttribute("aria-label","INSIGHT 観測を保存");
  Object.assign(button.style,{position:"fixed",bottom:"max(66px,env(safe-area-inset-bottom,0px))",right:"8px",font:"600 11px/1 system-ui",padding:"0",width:"52px",height:"30px",boxSizing:"border-box",zIndex:"10001",background:"#12474d",color:"#fff",border:"1px solid #a5cecf",borderRadius:"5px",boxShadow:"0 1px 3px #0002",whiteSpace:"nowrap",touchAction:"manipulation"});
  button.onclick=async()=>{
   if(!enabled||!verified||!eligible())return;
   const generation=identityGeneration;button.disabled=true;
   try{
    const account=await identity();if(account!=="ss_yr"){invalidateIdentity();throw Error("無名S note 本人専用です");}
    if(generation!==identityGeneration||!enabled||!verified||!eligible())throw Error("本人の観測対象画面を開き直してください");
    const now=new Date().toISOString(),a=location.href.match(article),main=document.querySelector("main");if(!main)throw Error("本文・一覧を開いてください");
    let row;
    if(a&&a[1].toLowerCase()===account){
     const body=main.querySelector(".note-common-styles__textnote-body,[data-name='body'].note-common-styles__textnote-body");if(!body)throw Error("公開記事本文を確認できません");
     const urls=links(body,250);for(const f of body.querySelectorAll("iframe")){try{const d=f.contentDocument;if(d)for(const u of links(d,250))if(!urls.includes(u)&&urls.length<250)urls.push(u)}catch{}}
     const chosen=window.prompt("実際に追加した紹介記事のURLだけ残してください（1行1記事）。元から本文にあるリンクは削除してください。",urls.join("\n"));if(chosen===null)return;const selected=[...new Set(chosen.split(/\s+/).map(canonical).filter(u=>urls.includes(u)))];
     const exact=window.prompt("この記事の紹介リンクを保存します。実際に貼り付けた日時が分かる場合のみ入力（例 2026-12-23T20:00+09:00）。不明なら空欄。");
     if(exact===null)return;
     let cutoff=null;if(exact.trim()){const ms=Date.parse(exact);if(!Number.isFinite(ms)||ms>Date.now())throw Error("貼付日時を確認してください");cutoff=new Date(ms).toISOString();}
     if(!window.confirm("本文内のnote記事リンク "+selected.length+"件。紹介した記事が含まれていることを確認して保存しますか？"))return;
     row={kind:"paste",at:now,articleUrl:canonical(location.href),links:selected,cutoff,surface:a[2]};
    }else if(location.pathname==="/"){
     row={kind:"home",at:now,surface:"home",positions:links(main,20).map(url=>({url}))};
    }else{
     const m=location.pathname.match(/^\/(?:tag|hashtag)\/([^/]+)\/?$/);if(!m)throw Error("本人ホーム・タグ一覧・本人の公開記事で使用できます");
     const active=Array.from(main.querySelectorAll("[aria-selected=true],[aria-current=page],[aria-current=true]")).map(e=>e.textContent.trim()).find(t=>/^(人気|人気順|新着|新着順)$/.test(t));
     const sort=active&&active.startsWith("人気")?"popular":active&&active.startsWith("新着")?"new":"";
     if(!sort)throw Error("人気順／新着の選択状態が確認できません");
     row={kind:sort,at:now,surface:decodeURIComponent(m[1]),positions:links(main,20).map(url=>({url}))};
    }
    if(row.kind!=="paste"&&!row.positions.length)throw Error("観測対象の記事が読み込まれていません");
    let past=await read(key(account));if(!Array.isArray(past))past=[];
    if(generation!==identityGeneration||!enabled||!verified||!eligible())throw Error("本人の観測対象画面を開き直してください");
    await write(key(account),[row,...past.filter(x=>!(x.kind===row.kind&&x.surface===row.surface))].slice(0,12));
    button.textContent="保存済";button.title="端末に保存済み・INSIGHTの記事メーカーで保存データを更新";button.setAttribute("aria-label","端末に保存済み・INSIGHTの記事メーカーで保存データを更新");
   }catch(e){window.alert(String(e?.message||e));}finally{button.disabled=false;}
  };
  document.body.append(button);
 }
 let verified=false,identityAttempted=false,scheduled=false,lastPath="",identityGeneration=0,enabled=false,watching=false;
 const accountRoute=path=>/^\/(?:login|logout|sign_in|sign_out|account|accounts|settings)(?:\/|$)/i.test(path);
 function invalidateIdentity(){identityGeneration++;verified=false;identityAttempted=false;document.getElementById(BUTTON)?.remove()}
 function reconcile(){
  scheduled=false;const previous=lastPath;lastPath=location.pathname;
  if(previous!==lastPath&&(accountRoute(previous)||accountRoute(lastPath)))invalidateIdentity();
  const button=document.getElementById(BUTTON);
  if(!enabled||document.visibilityState==="hidden"||!eligible()){button?.remove();return}
  if(verified){install();return}
  if(identityAttempted)return;
  identityAttempted=true;
  // One check per eligible document/account lifecycle; no polling or reads on ordinary notice open/close.
  const generation=identityGeneration;void identity().then(id=>{if(generation!==identityGeneration||!enabled)return;verified=id==="ss_yr";if(verified)reconcile()}).catch(()=>{});
 }
 function schedule(){if(scheduled)return;scheduled=true;requestAnimationFrame(reconcile)}
 function relevant(record){
  if(location.pathname!==lastPath)return true;
  const el=record.target instanceof Element?record.target:record.target.parentElement;
  if(el?.closest("#"+BUTTON))return false;
  if(el?.closest(NOTICE))return true;
  if(record.type==="attributes")return Boolean(el?.querySelector?.(NOTICE));
  if(record.type!=="childList")return false;
  for(const n of [...record.addedNodes,...record.removedNodes]){
   if(!(n instanceof Element)||n.id===BUTTON)continue;
   if(n.matches(NOTICE+",main,[role=tab],[role=dialog]")||n.querySelector(NOTICE+",main,[role=tab],[role=dialog]"))return true;
  }
  return false;
 }
 function startWatching(){
  if(watching)return;watching=true;
  new MutationObserver(records=>{if(enabled&&records.some(relevant))schedule()}).observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:["class","style","hidden","aria-hidden","aria-expanded","inert"]});
  document.addEventListener("click",schedule,{capture:true,passive:true});
  window.addEventListener("popstate",schedule);
  // A hidden tab may return under a different note login. Remove the old
  // control immediately and verify once on return, including BFCache restores.
  document.addEventListener("visibilitychange",()=>{invalidateIdentity();if(document.visibilityState!=="hidden"&&enabled)schedule()});
  window.addEventListener("pageshow",e=>{if(e.persisted)invalidateIdentity();if(enabled)schedule()});
 }
 function setEnabled(next){
  if(enabled===next)return;enabled=next;invalidateIdentity();
  if(enabled){startWatching();schedule()}
 }
 async function ownerInstall(){
  // A note tab that was already open can become enabled when the owner
  // requests observations in INSIGHT. Managers without change events still
  // initialize correctly on reload; never poll shared storage.
  try{if(typeof GM!=="undefined"&&GM.addValueChangeListener)await GM.addValueChangeListener(ENABLE,(_k,_old,value)=>setEnabled(value===true));else if(typeof GM_addValueChangeListener==="function")GM_addValueChangeListener(ENABLE,(_k,_old,value)=>setEnabled(value===true))}catch{}
  setEnabled(await read(ENABLE)===true);
 }
 if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",ownerInstall,{once:true});else void ownerInstall();
})();
