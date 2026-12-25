import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";

const source=readFileSync(new URL("../public/insight-studio-capture-v1.js",import.meta.url),"utf8");
const tick=()=>new Promise(resolve=>setImmediate(resolve));

async function fixture({path="/",owner="ss_yr",enabled=true,notice=false}={}){
 let button=null,requests=0,writes=0,drawer=notice;
 const body={append(el){button=el;el.isConnected=true}};
 const panel={isConnected:true,getClientRects:()=>drawer?[{}]:[],parentElement:body,getAttribute:()=>null,hasAttribute:()=>false};
 const location={origin:"https://note.com",pathname:path,href:"https://note.com"+path};
 const events={};const window={addEventListener(k,fn){events[k]=fn}};
 class Element {}
 const document={
  readyState:"complete",body,documentElement:{},
  querySelector(sel){return sel==="main"?{}:null},
  querySelectorAll(sel){return sel.includes("m-navbarNotice")?[panel]:[]},
  getElementById(){return button},
  createElement(){return{style:{},setAttribute(){},remove(){button=null;this.isConnected=false}}},
  addEventListener(k,fn){events[k]=fn}
 };
 const context={document,window,location,Element,getComputedStyle:()=>({display:"block",visibility:"visible"}),
  GM:{getValue:async(k,fallback)=>k==="insight-studio-owner-enabled-v1"?enabled:fallback,setValue:async()=>{writes++}},
  fetch:async()=>{requests++;return{ok:true,json:async()=>({data:{user:{urlname:owner}}})}},
  AbortSignal,URL,MutationObserver:class{observe(){}},requestAnimationFrame:fn=>setImmediate(fn)};
 runInNewContext(source,context);await tick();await tick();
 return {button:()=>button,requests:()=>requests,writes:()=>writes,
  async notice(value){drawer=value;events.click?.();await tick();await tick()},
  async navigate(next){location.pathname=next;location.href=location.origin+next;events.popstate?.();await tick();await tick()}};
}

test("observation button is compact, disappears on notices and returns without another account request",async()=>{
 const f=await fixture();
 assert.equal(f.button().textContent,"観測");assert.equal(f.button().style.width,"52px");assert.equal(f.button().style.height,"30px");
 assert.equal(f.requests(),1);assert.equal(f.writes(),0);
 await f.notice(true);assert.equal(f.button(),null);
 await f.notice(false);assert.equal(f.button().textContent,"観測");assert.equal(f.requests(),1);assert.equal(f.writes(),0);
 await f.navigate("/messages/rooms");assert.equal(f.button(),null);
 await f.navigate("/tag/povo");assert.equal(f.button().textContent,"観測");assert.equal(f.requests(),1);
});

test("owner-only eligible surfaces, with no identity request if not enabled or not eligible",async()=>{
 for(const options of [{path:"/notifications"},{path:"/someone/n/n123456789abc"},{enabled:false},{notice:true}]){
  const f=await fixture(options);assert.equal(f.button(),null);assert.equal(f.requests(),0);assert.equal(f.writes(),0);
 }
 const other=await fixture({owner:"someone"});assert.equal(other.button(),null);assert.equal(other.requests(),1);
 for(const path of ["/tag/povo","/ss_yr/n/n123456789abc"]){
  const f=await fixture({path});assert.equal(f.button().textContent,"観測");assert.equal(f.writes(),0);
 }
});
