// Best-effort first-party capture; observes only an article's own verified like request.
// Never issue a new like or unlike. No background note requests or cross-account storage.
(function(root) {
'use strict';
function target(input,method,href) {
  if(!['POST','DELETE'].includes(method))return null;
  try {
    const page=new URL(href), url=new URL(typeof input==='string'?input:input?.url||input?.href,href);
    const here=page.pathname.match(/^\/(?:(?!n\/)([\w-]{1,80})\/)?n\/(n[0-9a-f]{12})\/?$/);
    const there=url.pathname.match(/^\/api\/v3\/notes\/(n[0-9a-f]{12})\/likes\/?$/);
    if(page.origin!=='https://note.com'||url.origin!==page.origin||url.search||url.username||url.password||
      !here||here[1]?.toLowerCase()==='ss_yr'||!there||here[2]!==there[1])return null;
    return {creator:here[1]?.toLowerCase()||'',article:here[2],liked:method==='POST',at:new Date().toISOString()};
  }catch{return null;}
}
function install(page,api) {
  let gesture=0, clickedArticle='', last='', lastAt=0;
  function cardArticle(element) {
    // On a timeline, only accept a button in a small containing card with
    // one exact article URL. Do not infer the author from a display name.
    const button=element?.closest?.('button,[role="button"]');
    if(!button)return '';
    for(let el=button.parentElement, depth=0;el&&depth<6&&el!==page.document.body;el=el.parentElement,depth++){
      const links=el.querySelectorAll?.('a[href*="/n/"]')||[];
      if(links.length>16)return '';
      const byKey=new Map();
      for(const link of links)try{
        const u=new URL(link.href,page.location.href);
        const match=u.pathname.match(/^\/([\w-]{1,80})\/n\/(n[0-9a-f]{12})\/?$/);
        if(u.origin==='https://note.com'&&match)byKey.set(match[2],u.href);
      }catch{}
      if(byKey.size>1)return '';
      if(byKey.size===1)return [...byKey.values()][0];
    }
    return '';
  }
  page.document.addEventListener('click',e=>{
    if(e.isTrusted){gesture=Date.now();clickedArticle=cardArticle(e.target);}
  },true);
  function identify(input,method) {
    if(Date.now()-gesture>2000)return null;
    const verb=String(method).toUpperCase(),here=page.location.href;
    const href=target(input,verb,here)?here:clickedArticle;
    const meta=href&&target(input,verb,href);
    if(!meta||api.tracked(meta.article))return null;
    return {...meta,href};
  }
  async function finish(meta,reply,ok,pair) {
    if(!ok||!pair)return;
    if(page.location.origin!=='https://note.com'||pair!==await api.paired())return;
    // The request was identified against the article at click time.
    // A navigation inside note must not discard a verified receipt.
    if(reply?.already===true||reply?.data?.already===true)return;
    const key=meta.article+':'+meta.liked;
    if(last===key&&Date.now()-lastAt<4000)return;
    const event=await api.confirm(meta,reply);
    if(!event||pair!==await api.paired())return;
    if(last===key&&Date.now()-lastAt<4000)return;
    last=key;lastAt=Date.now();
    const record={id:crypto.randomUUID(),article:meta.article,liked:meta.liked,event};
    try { await api.upload(record,pair); }
    catch(e) {
      // Retry one lost acknowledgement with the same ID, not the note operation.
      if(![400,401,403].includes(e?.status)&&pair===await api.paired())await api.upload(record,pair);
    }
  }
  const original=page.fetch;
  if(typeof original==='function') {
    const wrapped=function(input,init) {
      const meta=identify(input,init?.method||input?.method||'GET');
      const reply=Reflect.apply(original,this,arguments);
      if(meta){
        let pairing;
        try{pairing=Promise.resolve(api.paired()).catch(()=>null);}catch{return reply;}
        // Attach directly to the page's promise before returning it. The caller
        // can consume the response while the manager is still reading its pair.
        void reply.then(async r=>{
          if(!r?.ok||r.redirected||!r.url||
              !target(r.url,meta.liked?'POST':'DELETE',meta.href))return;
          const copy=r.clone();
          const pair=await pairing;
          if(!pair){await copy.body?.cancel?.();return;}
          const json=await copy.json().catch(()=>null);
          await finish(meta,json,true,pair);
        }).catch(()=>{});
      }
      return reply;
    };
    try{page.fetch=wrapped;}catch{}
  }
  const proto=page.XMLHttpRequest?.prototype;
  if(proto&&typeof proto.open==='function'&&typeof proto.send==='function'){
    const originalOpen=proto.open,originalSend=proto.send,map=new WeakMap();
    function open(method,input){
      const previous=map.get(this);
      const output=Reflect.apply(originalOpen,this,arguments);
      if(previous?.done)this.removeEventListener('loadend',previous.done);
      map.set(this,{method,input});return output;
    }
    function send(){
      const entry=map.get(this),meta=entry&&!entry.done&&identify(entry.input,entry.method);
      if(!meta)return Reflect.apply(originalSend,this,arguments);
      const pair=Promise.resolve(api.paired()).catch(()=>null);
      const done=()=>{
        map.delete(this);
        if(this.status<200||this.status>=300||!target(this.responseURL,meta.liked?'POST':'DELETE',meta.href))return;
        let data=null;
        try{if(this.responseType==='json')data=this.response;
          else if(!this.responseType||this.responseType==='text')data=JSON.parse(this.responseText);}catch{}
        void pair.then(token=>finish(meta,data,true,token)).catch(()=>{});
      };
      entry.done=done;this.addEventListener('loadend',done,{once:true});
      try{return Reflect.apply(originalSend,this,arguments);}
      catch(error){this.removeEventListener('loadend',done);map.delete(this);throw error;}
    }
    try{proto.open=open;proto.send=send;}catch{}
  }
}
root.InsightOwnLikeCapture={target,install};
})(globalThis);
