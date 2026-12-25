import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";

const source=readFileSync(new URL("../public/insight-studio-capture-v1.js",import.meta.url),"utf8");
const tick=()=>new Promise(resolve=>setImmediate(resolve));

async function fixture({path="/",owner="ss_yr",enabled=true,notice=false,storage=new Map(),sort="人気順",empty=false}={}){
 let button=null,requests=0,writes=0,drawer=notice,activeOwner=owner,enableListener,alerts=[];
 storage.set("insight-studio-owner-enabled-v1",enabled);
 const body={append(el){button=el;el.isConnected=true}};
 const panel={isConnected:true,getClientRects:()=>drawer?[{}]:[],parentElement:body,getAttribute:()=>null,hasAttribute:()=>false};
 const location={origin:"https://note.com",pathname:path,href:"https://note.com"+path};
 const events={};const window={addEventListener(k,fn){events[k]=fn},alert:m=>alerts.push(m),prompt:(_message,initial)=>initial??"",confirm:()=>true};
 const own="https://note.com/ss_yr/n/n123456789abc",peer="https://note.com/fixture_peer/n/n000000000001";
 const link=url=>({getAttribute:k=>k==="href"?url:null});
 const content={querySelectorAll:sel=>sel==="iframe"?[]:empty?[]:[link(peer),link(own),link(peer)]};
 const main={querySelector:()=>content,querySelectorAll:sel=>sel.startsWith("[aria-selected")?[{textContent:sort}]:content.querySelectorAll(sel)};
 class Element {}
 const document={
  readyState:"complete",visibilityState:"visible",body,documentElement:{},
  querySelector(sel){return sel==="main"?main:null},
  querySelectorAll(sel){return sel.includes("m-navbarNotice")?[panel]:[]},
  getElementById(){return button},
  createElement(){return{style:{},setAttribute(){},remove(){button=null;this.isConnected=false}}},
  addEventListener(k,fn){events[k]=fn}
 };
 const context={document,window,location,Element,getComputedStyle:()=>({display:"block",visibility:"visible"}),
  GM:{getValue:async(k,fallback)=>storage.has(k)?storage.get(k):fallback,setValue:async(k,v)=>{writes++;storage.set(k,v)},addValueChangeListener:async(_k,fn)=>{enableListener=fn}},
  fetch:async()=>{requests++;return{ok:true,json:async()=>({data:{user:{urlname:activeOwner}}})}},
  AbortSignal,URL,MutationObserver:class{observe(){}},requestAnimationFrame:fn=>setImmediate(fn)};
 runInNewContext(source,context);await tick();await tick();
 return {button:()=>button,requests:()=>requests,writes:()=>writes,storage,alerts,own,peer,
  setOwner(value){activeOwner=value},
  async visible(value){document.visibilityState=value?"visible":"hidden";events.visibilitychange?.();await tick();await tick()},
  async enable(value){storage.set("insight-studio-owner-enabled-v1",value);enableListener?.("insight-studio-owner-enabled-v1",!value,value);await tick();await tick()},
  async click(){await button?.onclick?.();await tick();await tick()},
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

const CAPTURE_KEY="insight-studio-local-v1:ss_yr";
test("account change hides an enabled owner button and prevents saves",async()=>{
 const f=await fixture();assert.ok(f.button());
 await f.visible(false);assert.equal(f.button(),null);f.setOwner("fixture_member");
 await f.visible(true);assert.equal(f.button(),null);assert.equal(f.requests(),2);assert.equal(f.writes(),0);
 f.setOwner("ss_yr");await f.visible(false);await f.visible(true);assert.ok(f.button());
 f.setOwner("fixture_member");await f.click();assert.equal(f.button(),null);assert.equal(f.writes(),0);
});
test("an already-open note tab becomes eligible only after the owner enables observations",async()=>{
 const f=await fixture({enabled:false});assert.equal(f.button(),null);assert.equal(f.requests(),0);
 await f.enable(true);assert.equal(f.button().textContent,"観測");assert.equal(f.requests(),1);
 await f.enable(false);assert.equal(f.button(),null);
 const m=await fixture({enabled:false,owner:"fixture_member"});await m.enable(true);assert.equal(m.button(),null);assert.equal(m.writes(),0);
});
test("explicit home, popular, new and own article observations store real scoped rows; empty pages do not claim success",async()=>{
 for(const [path,kind,sort] of [["/","home","人気順"],["/tag/povo","popular","人気順"],["/tag/povo","new","新着順"],["/ss_yr/n/n123456789abc","paste","人気順"]]){
  const f=await fixture({path,sort});await f.click();assert.equal(f.alerts.length,0);assert.equal(f.button().textContent,"保存済");
  const rows=f.storage.get(CAPTURE_KEY);assert.equal(rows.length,1);assert.equal(rows[0].kind,kind);assert.ok(Number.isFinite(Date.parse(rows[0].at)));
  if(kind==="paste"){assert.equal(rows[0].articleUrl,f.own);assert.ok(rows[0].links.includes(f.peer))}else{assert.equal(rows[0].positions.length,2);assert.equal(rows[0].positions[1].url,f.own);}
  await f.click();assert.equal(f.storage.get(CAPTURE_KEY).length,1);
 }
 const bad=await fixture({empty:true});await bad.click();assert.equal(bad.button().textContent,"観測");assert.equal(bad.writes(),0);assert.ok(bad.alerts.length);
});
test("saved device observations cross to INSIGHT only for the matching ss_yr account",async()=>{
 const f=await fixture();await f.click();
 const events={},sent=[],ls=new Map([["mumei-insight-active-account-v3","ss_yr"],["mumei-insight-access-token","fixture-token"]]);let writes=0;
 const window={addEventListener:(k,fn)=>{events[k]=fn},dispatchEvent:e=>sent.push(e)};
 runInNewContext(source,{location:{origin:"https://mumei-s.github.io",pathname:"/note-insight/"},window,localStorage:{getItem:k=>ls.get(k)??null},GM:{getValue:async(k,def)=>f.storage.get(k)??def,setValue:async(k,v)=>{writes++;f.storage.set(k,v)}},CustomEvent:class{constructor(type,{detail}){this.type=type;this.detail=detail}},URL});
 const request=(account)=>events["insight-studio-request-observations"]({detail:{account,nonce:"fixture-nonce"}});
 await request("fixture_member");assert.equal(sent.length,0);assert.equal(writes,0);
 await request("ss_yr");assert.equal(sent.length,1);assert.equal(sent[0].detail.rows[0].kind,"home");
 ls.set("mumei-insight-active-account-v3","fixture_member");await request("ss_yr");assert.equal(sent.length,1);
 ls.set("mumei-insight-active-account-v3","ss_yr");ls.set("mumei-insight-explicit-logout:ss_yr","1");await request("ss_yr");assert.equal(sent.length,1);
});
