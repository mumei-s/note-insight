import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import vm from 'node:vm';

const read=(name,ref)=>ref?execFileSync('git',['show',ref+':public/'+name],{encoding:'utf8'}):
  readFileSync(new URL('../public/'+name,import.meta.url),'utf8');
const article='n123456789abc',magazine='m123456789abc',slot='insight-owner-device-v1';
const batch={action:'magazine-batch',article,changes:[{magazine,added:true}]};
const status={action:'status',articles:[article],fields:['liked']};
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');

// No note tab. Run the installed notification entry with private manager
// storage, a simulated clock and isolated HTTP handlers only.
function fixture({stall='',held=false,noteTab=false,dropRPC='',visibility='visible',focus=true,marker=false,dropRead=false,dropPost=false,ref=process.env.OWNER_FIXTURE_REF}={}) {
  let now=0,seq=0,inside=false,posts=0,bytes=0,calls=0,holds=0;
  const tasks=new Map(),queue=[],messages=[],ops=[],unexpected=[];
  const epoch=Date.UTC(2026,11,29);
  class Clock extends Date {
    constructor(...args){super(...(args.length?args:[epoch+now]));}
    static now(){return epoch+now;}
  }
  const later=(fn,ms,interval=0)=>{tasks.set(++seq,{fn,at:now+ms,interval});return seq;};
  const cancel=id=>tasks.delete(id);
  const window=new EventTarget();window.self=window.top=window;
  const document=Object.assign(new EventTarget(),{cookie:'',visibilityState:visibility,hasFocus:()=>focus,documentElement:{setAttribute(){}}});
  const values=new Map([[slot,{workerToken:'fixture',session:createHash('sha256').update('session').digest('hex')}],
    ['mumei_insight_notification_sync_token_v2:ss_yr','paired']]);
  if(marker)values.set(slot+':note-active',{tab:'closed',visible:true,at:epoch});
  function record(req,res){calls++;bytes+=Buffer.byteLength(req||'')+Buffer.byteLength(JSON.stringify(res));}
  let resolveStall,reads=0;
  const GM={async getValue(k,d){
    if(k===slot)reads++;
    if(k===slot && (stall==='permanent'||stall==='token' && reads===1))return new Promise(resolve=>{resolveStall=()=>resolve(values.get(k));});
    return values.get(k)??d;},async setValue(k,v){values.set(k,v);if(k===slot+':signal')messages.push(v);},
    addValueChangeListener(){return 1;},xmlHttpRequest(q){
      if(q.url.endsWith('/functions/v1/insight-owner-actions')){
        const op=JSON.parse(q.data).op;
        const lost=dropRPC===op;
        if(lost)dropRPC='';
        fetch(q.url,{headers:q.headers,body:q.data}).then(async response=>{
          const reply={status:response.status,responseText:await response.text(),finalUrl:q.url};
          if(lost)resolveStall=()=>q.onload(reply);else q.onload(reply);
        });
        return {};
      }
      const u=new URL(q.url);assert.equal(u.origin,'https://note.com');
      let data;
      if(u.pathname==='/api/v2/current_user')data={user:{urlname:'ss_yr'}};
      else if(u.pathname==='/api/v3/notes/lookup')data=[{key:article,is_liked:true}];
      else if(u.pathname==='/api/v3/notes/'+article)data={key:article,is_liked:true,belonging_magazine_keys:inside?[magazine]:[]};
      else if(u.pathname==='/api/v3/magazines/'+magazine+'/notes'&&q.method==='POST'){
        posts++;inside=true;data={};
      }else if(u.pathname==='/api/v3/magazines/add_to_magazines'){
        data={magazines:[{key:magazine,name:'fixture'}],available_magazine_keys:[magazine],added_magazine_keys:inside?[magazine]:[]};
      }else {unexpected.push(q.url);throw Error('unexpected path');}
      record(q.data,{data});
      if(dropPost && q.method==='POST')return {};
      if(dropRead && u.pathname==='/api/v2/current_user'){dropRead=false;return {};}
      later(()=>q.onload({status:200,responseText:JSON.stringify({data}),finalUrl:q.url}),q.method==='POST'?500:10);
    }};
  async function fetch(url,init){
    if(noteTab&&url.startsWith('https://note.com/'))return new Promise((resolve,reject)=>GM.xmlHttpRequest({url,method:init.method,data:init.body,onload:r=>resolve(new Response(r.responseText,{status:r.status})),onerror:reject}));
    assert.ok(url.endsWith('/functions/v1/insight-owner-actions'));
    assert.equal(init.headers['X-Owner-Worker'],'fixture');
    const body=JSON.parse(init.body),res={ok:true};ops.push(body);
    if(body.op==='claim'){
      const job=queue.find(j=>!j.done && (!j.lease||j.until<=now) && (!body.writesOnly||j.request===batch));
      if(job){
        const reclaimed=job.first!=null;job.first??=now;job.lease='lease'+(++holds);job.until=now+90000;
        res.job={id:job.id,request:job.request,lease:job.lease,ownedMagazines:[magazine],reclaimed,queueEmpty:queue.every(j=>j===job||j.done)};
      }else res.job=null;
    }else{
      const j=queue.find(j=>j.id===body.id);
      if(!j||j.lease!==body.lease||now>=j.until)return Response.json({ok:false},{status:409});
      if(body.op==='finish'){j.done??=now;j.result=body.result;}
      else if(body.op==='release')j.lease=null;
      else if(body.op==='renew')j.until=now+90000;
      else unexpected.push(body.op);
    }
    record(init.body,res);
    if(body.op==='finish')queue.find(j=>j.id===body.id).cost={calls,bytes};
    return Response.json(res);
  }
  let peer,events='[]',backup=false;
  class Channel {
    constructor(){peer=this;}
    postMessage(data){if(data==='check' && held==='healthy')later(()=>this.onmessage({data:'active'}),5);}
    close(){peer=null;}
  }
  const locks={async request(name,options,cb){
    assert.equal(options.ifAvailable,true);assert.equal(options.steal,undefined);
    if(name==='insight-owner-cloud-device-v1'||backup||held==='taken')return cb(null);
    assert.equal(name,'insight-owner-standby-v1');backup=true;
    try{return await cb({name});}finally{backup=false;}
  }};
  const realm=vm.createContext({navigator:held?{locks}:{},BroadcastChannel:Channel,
    sessionStorage:{getItem:()=>events,setItem:(_,v)=>{events=v;}},
    window,document,location:new URL(noteTab?'https://note.com/notifications':'https://mumei-s.github.io/note-insight/'),
    Date:Clock,GM,fetch,localStorage:{getItem:k=>k==='mumei-insight-access-token'?'session':null},
    URL,URLSearchParams,AbortController,Response,TextEncoder,CustomEvent,
    crypto:{subtle:{digest:async(_,data)=>createHash('sha256').update(data).digest()}},
    setTimeout:later,clearTimeout:cancel,setInterval:(fn,ms)=>later(fn,ms,ms),clearInterval:cancel});
  const installer=read('note-insight-notification-v3.user.js',ref);
  for(const name of ['insight-owner-device-v1.js','insight-owner-actions-runtime-v2.js']){
    assert.ok(installer.includes('/'+name+'?v='));
    vm.runInContext(read(name,ref),realm);
  }
  vm.runInContext(installer.split('\n').find(line=>line.startsWith('globalThis.InsightOwnerActions?.install')),realm);
  async function advance(ms){
    const end=now+ms;
    for(let i=0;i<500;i++){
      await new Promise(resolve=>setImmediate(resolve));
      const next=[...tasks].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];
      if(!next){now=end;return;}
      const [key,t]=next;tasks.delete(key);now=Math.max(t.at,now);
      if(t.interval)tasks.set(key,{...t,at:now+t.interval});
      t.fn();
    }
    throw Error('timer loop');
  }
  return {advance,document,window,queue,ops,messages,late:()=>resolveStall?.(),reads:()=>reads,
    sleep(ms){now+=ms;},events:()=>JSON.parse(events),primary(){peer.onmessage({data:'active'});},
    backup:()=>backup,submit(request,notify=true){
    const job={id:id(queue.length+1),request,created:now};queue.push(job);
    if(notify)document.dispatchEvent(new CustomEvent('insight-owner-job-ready',{detail:JSON.stringify({id:job.id})}));
  },stats(){
    assert.deepEqual(unexpected,[]);
    return {calls,bytes,throughFinish:queue.at(-1)?.cost,posts,lag:queue.map(j=>[j.first-j.created,j.done-j.created])};
  }};
}

for(const mode of ['foreground','no-focus','hidden']){
  test('closed note, fresh visible marker, '+mode,async t=>{
    const h=fixture({marker:true,focus:mode==='foreground',visibility:mode==='hidden'?'hidden':'visible'});
    h.submit(batch);await h.advance(125000);
    t.diagnostic(JSON.stringify(h.stats()));
    assert.equal(h.queue[0].result.changes[0].verified,true);
    assert.equal(h.stats().posts,1);
    assert.ok(h.queue[0].first<500);
  });
}
test('status wake during a queueEmpty batch survives writesOnly',async t=>{
  const h=fixture();h.submit(batch);await h.advance(150);
  h.submit(status);await h.advance(672000);
  h.window.dispatchEvent(new Event('focus'));await h.advance(1000);
  t.diagnostic(JSON.stringify(h.stats()));
  assert.equal(h.stats().posts,1);
  assert.equal(h.queue[1].result.states[0].liked,true);
  assert.ok(h.queue[1].done-h.queue[1].created<1000);
});
test('freeze during POST, resume before response, reconcile without replay',async t=>{
  const h=fixture();h.submit(batch);await h.advance(150);
  assert.equal(h.stats().posts,1);
  h.document.dispatchEvent(new Event('freeze'));await h.advance(150);
  assert.equal(h.ops.some(b=>b.op==='release'),false);
  h.document.dispatchEvent(new Event('resume'));await h.advance(2000);
  t.diagnostic(JSON.stringify(h.stats()));
  assert.equal(h.stats().posts,1);
  assert.equal(h.queue[0].result.changes[0].verified,true);
  assert.equal(h.messages.filter(m=>m.type==='done').length,1);
  assert.equal(h.ops.filter(b=>b.op==='release').length,1);
});
test('screen off with all receivers frozen waits for resume and never fabricates completion',async()=>{
  const h=fixture({visibility:'hidden',focus:false});
  h.document.dispatchEvent(new Event('freeze'));h.submit(batch);await h.advance(672000);
  assert.equal(h.stats().calls,0);assert.equal(h.queue[0].done,undefined);
  h.document.visibilityState='visible';h.document.dispatchEvent(new Event('resume'));await h.advance(1000);
  assert.equal(h.queue[0].first,672010);assert.equal(h.stats().posts,1);
});
test('manager loses a GET callback, release the busy flag after local timeout',async()=>{
  const h=fixture({dropRead:true});h.submit(batch);await h.advance(12010);
  assert.equal(h.stats().posts,0);
  h.window.dispatchEvent(new Event('online'));await h.advance(1000);
  assert.equal(h.queue[0].result.changes[0].verified,true);assert.equal(h.stats().posts,1);
});
test('missing POST callback after commit is verified by GET without a second POST',async()=>{
  const h=fixture({dropPost:true});h.submit(batch);await h.advance(13000);
  assert.equal(h.queue[0].result.changes[0].verified,true);
  assert.equal(h.stats().posts,1);assert.equal(h.ops.some(b=>b.op==='release'),false);
});
test('active hidden receiver with one missing manager storage reply',async t=>{
  const h=fixture({visibility:'hidden',focus:false,stall:'token'});
  h.submit(batch);await h.advance(960000);
  t.diagnostic(JSON.stringify({...h.stats(),reads:h.reads()}));
  assert.equal(h.queue[0].result?.changes[0].verified,true);
  const count=h.stats().calls;h.late();await h.advance(1000);
  assert.equal(h.stats().posts,1);assert.equal(h.stats().calls,count);
});
test('a silent primary yields leased work only to a single hidden substitute',async t=>{
  const h=fixture({visibility:'hidden',held:true,focus:false});h.submit(batch);
  await h.advance(2500);t.diagnostic(JSON.stringify(h.stats()));
  assert.equal(h.backup(),true);assert.equal(h.queue[0].result.changes[0].verified,true);
  assert.equal(h.stats().posts,1);
  h.primary();await h.advance(100);
  assert.equal(h.backup(),false);
  assert.deepEqual(h.events().map(r=>r[1]),['standby-start','primary-returned']);
  assert.ok(h.ops.every(q=>['claim','renew','finish'].includes(q.op)));
});
test('a silent primary and no local signal recover on the existing lock check',async t=>{
  const h=fixture({visibility:'hidden',held:true});h.submit(batch,false);
  await h.advance(130000);t.diagnostic(JSON.stringify(h.stats()));
  assert.ok(h.queue[0].first>=120000);assert.equal(h.queue[0].result.changes[0].verified,true);
  assert.equal(h.stats().posts,1);
});
for(const state of ['healthy','taken'])test('no network on a hidden follower with '+state+' lock',async t=>{
  const h=fixture({visibility:'hidden',held:state});h.submit(batch);
  await h.advance(960000);
  assert.equal(h.stats().calls,0);assert.equal(h.events().length,0);
  t.diagnostic(JSON.stringify({reads:h.reads(),...h.stats()}));
});
test('primary returns mid-POST without interrupting the existing fenced job',async()=>{
  const h=fixture({visibility:'hidden',held:true});h.submit(batch);
  await h.advance(1700);assert.equal(h.stats().posts,1);h.primary();
  await h.advance(1200);
  assert.equal(h.stats().posts,1);assert.equal(h.backup(),false);
  assert.equal(h.queue[0].result.changes[0].verified,true);
  assert.equal(h.ops.filter(q=>q.op==='finish').length,1);
});
for(const op of ['claim','finish','renew'])test('lost GM '+op+' callback and late delivery never replay the write',async t=>{
  const h=fixture({noteTab:true,dropRPC:op});h.submit(batch);
  await h.advance(180000);h.late();await h.advance(500);
  t.diagnostic(JSON.stringify(h.stats()));
  assert.ok(h.events().some(e=>e[1]==='rpc-timeout'));
  assert.equal(h.stats().posts,1);assert.equal(h.queue[0].result.changes[0].verified,true);
  assert.equal(h.messages.filter(q=>q.type==='done').length,1);
  const finishes=h.ops.filter(q=>q.op==='finish');
  assert.equal(finishes.length,op==='finish'?2:1);
  if(op==='finish')assert.deepEqual(finishes[0],finishes[1]);
});
test('lost POST callback then suspended beyond lease, exact readback and pending status',async t=>{
  const h=fixture({dropPost:true});h.submit(batch);await h.advance(150);
  assert.equal(h.stats().posts,1);h.submit(status);await h.advance(50);
  h.document.visibilityState='hidden';h.document.dispatchEvent(new Event('freeze'));
  const calls=h.stats().calls;h.sleep(100000);assert.equal(h.stats().calls,calls);
  h.document.visibilityState='visible';h.document.dispatchEvent(new Event('resume'));
  await h.advance(3000);t.diagnostic(JSON.stringify(h.stats()));
  assert.equal(h.stats().posts,1);assert.equal(h.queue[0].result.changes[0].verified,true);
  assert.equal(h.queue[1].result.states[0].liked,true);
  assert.equal(h.messages.filter(m=>m.type==='done').length,1);
  assert.deepEqual(h.events().map(e=>e[1]),['suspend','resume']);
});
test('a permanently silent credential store never permits a request',async()=>{
  const h=fixture({visibility:'hidden',focus:false,stall:'permanent'});
  h.submit(batch);await h.advance(960000);
  assert.equal(h.stats().calls,0);assert.equal(h.queue[0].first,undefined);
  assert.equal(h.stats().posts,0);
});
