import { createClient } from "npm:@supabase/supabase-js@2.112.4";
import { ownerWake } from './wake.ts';
import { newPushSigner, pushEndpoint, sendPush } from './push.ts';
import { Fault, check, observation, outgoingLikeEvent, reads, request, statusFields, uuid } from './protocol.ts';

const secret=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const db=createClient(Deno.env.get('SUPABASE_URL')!,secret,{auth:{persistSession:false}});
const headers={'Access-Control-Allow-Origin':'https://mumei-s.github.io','Access-Control-Allow-Headers':'content-type,x-insight-token,x-owner-worker','Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8','Vary':'Origin'};
const out=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
const hex=(x:ArrayBuffer)=>[...new Uint8Array(x)].map(b=>b.toString(16).padStart(2,'0')).join('');
const bytes=new TextEncoder();
const sha=async (s:string)=>hex(await crypto.subtle.digest('SHA-256',bytes.encode(s)));
const hmac=crypto.subtle.importKey('raw',bytes.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
const wake = ownerWake(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY') || '', hmac);
declare const EdgeRuntime: { waitUntil(work:Promise<unknown>):void };
function announce(work:Promise<void>) {
  if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(work);
}
const deviceTable='insight_owner_action_devices',jobTable='insight_owner_action_jobs',snapTable='insight_owner_action_snapshots';
const receiptFields='id,status,result,error,expires_at,created_at,first_claimed_at,last_claimed_at,finished_at';
const jobFields=receiptFields+',request';
type Row=Record<string,any>;
function data<T>(reply:{data:T,error:unknown}) { if(reply.error)throw new Fault(503,'SYNC_UNAVAILABLE');return reply.data; }

const signerTable='insight_owner_push_signer', endpointTable='insight_owner_push_endpoints';
async function pushSigner() {
  const read=async()=>data(await db.from(signerTable).select('private_jwk,public_key').eq('singleton',true).maybeSingle());
  const existing=await read();
  if (existing) return existing;
  data(await db.from(signerTable).upsert(await newPushSigner(),{onConflict:'singleton',ignoreDuplicates:true}));
  const signer=await read();
  if (!signer) throw new Fault(503,'PUSH_UNAVAILABLE');
  return signer;
}
async function wakeSleepingDevice(id:string) {
  await new Promise(resolve=>setTimeout(resolve,8000));
  const due=data(await db.rpc('insight_owner_push_due',{p_job:id}));
  if (!due?.length) return;
  const signer=await pushSigner();
  await Promise.all(due.map(async (row:{endpoint:string;endpoint_hash:string})=>{
    const status=await sendPush(row.endpoint,signer);
    if (status===404 || status===410)
      data(await db.from(endpointTable).delete().eq('endpoint_hash',row.endpoint_hash));
    else if (status<200 || status>=300) console.warn('Device push unavailable',status);
  }));
}

async function activeSession(field:'token_hash'|'id',value:string) {
  const s=data(await db.from('insight_member_sessions').select('id,application_id').eq(field,value)
    .is('revoked_at',null).gt('expires_at',new Date().toISOString()).maybeSingle());
  if(!s)throw new Fault(401,'OWNER_SESSION_REQUIRED');
  const app=data(await db.from('insight_access_applications').select('id').eq('id',s.application_id).eq('status','active')
    .eq('note_id','ss_yr').is('revoked_at',null).not('verified_at','is',null).maybeSingle());
  if(!app)throw new Fault(403,'OWNER_REQUIRED');
  return s.id;
}
async function owner(req:Request) {
  const token=req.headers.get('X-Insight-Token');if(!token||token.length>512)throw new Fault(401,'OWNER_SESSION_REQUIRED');
  return {token,id:await activeSession('token_hash',await sha(token))};
}
async function worker(req:Request){
  const token=req.headers.get('X-Owner-Worker');if(!token||!/^w1_[0-9a-f]{64}$/.test(token))throw new Fault(401,'OWNER_WORKER_REQUIRED');
  const hash=await sha(token),device=data(await db.from(deviceTable).select('session_id').eq('token_hash',hash).maybeSingle());
  if(!device)throw new Fault(401,'OWNER_WORKER_REQUIRED');
  await activeSession('id',device.session_id);
  return hash;
}
async function bodyOf(req:Request){
  const limit=2_000_000;
  if(Number(req.headers.get('content-length'))>limit)throw new Fault(413,'PAYLOAD_TOO_LARGE');
  if(!req.body)throw new Fault(400,'INVALID_REQUEST');
  const reader=req.body.getReader(),parts:Uint8Array[]=[];let total=0;
  try {for(;;){const item=await reader.read();if(item.done)break;total+=item.value.byteLength;
    if(total>limit){await reader.cancel();throw new Fault(413,'PAYLOAD_TOO_LARGE');}parts.push(item.value);}}
  finally{reader.releaseLock();}
  const buffer=new Uint8Array(total);let at=0;for(const p of parts){buffer.set(p,at);at+=p.length;}
  try {const b=JSON.parse(new TextDecoder().decode(buffer));if(!b||typeof b!=='object'||Array.isArray(b))throw 0;return b;}
  catch{throw new Fault(400,'INVALID_REQUEST');}
}
const observed=(val:unknown)=>{const time=typeof val==='string'?Date.parse(val):NaN;return new Date(Number.isFinite(time)?Math.min(time,Date.now()):Date.now()).toISOString();};
async function snapshots(keys:string[]){
  const rows=data(await db.from(snapTable).select('key,value,observed_at').in('key',keys));
  return new Map<string,Row>(rows!.map(r=>[r.key,r]));
}
async function readSnapshot(q:Row) {
  if(q.action==='articles'||q.action==='catalog'){
    const key=q.action==='catalog'?'catalog':'articles/'+q.creator+'/'+q.page, row=(await snapshots([key])).get(key);
    return {result:row?(q.action==='catalog'?{magazines:row.value}:row.value):null,updatedAt:row?.observed_at??null};
  }
  if(q.action==='status'){
    const keys=q.articles||[],following='following/'+q.creator, requested=statusFields(q);
    const fields=await snapshots([...(q.creator?[following]:[]),...keys.flatMap((k:string)=>requested.map(field=>field+'/'+k))]);
    const readAt=Date.now();
    const result:Row={states:keys.map((k:string)=>{
      const state:Row={key:k};
      for(const field of requested){
        const row=fields.get(field+'/'+k);
        if(typeof row?.value!=='boolean')continue;
        state[field]=row.value;
        if(field==='liked'){
          // The batch updatedAt below can belong to a different article or field.
          const at=Date.parse(row.observed_at);
          if(at>0 && at<=readAt)state.observedAt=at;
          state.fresh=state.observedAt!==undefined && readAt-at<300000;
        }
      }
      return state;
    })};
    if(typeof fields.get(following)?.value==='boolean')result.following=fields.get(following)!.value;
    return {result:fields.size?result:null,updatedAt:[...fields.values()].map(r=>r.observed_at).sort()[0]??null};
  }
  check(q.action==='magazines');
  const listKey='magazines/'+q.article,addedKey='added/'+q.article, prefix='member/'+q.article+'/';
  const fields=await snapshots([listKey,addedKey,'catalog']);
  const list=fields.get(listKey),catalog=fields.get('catalog'),source=list||catalog;
  if(!source)return {result:null,updatedAt:null};
  const overrides=new Map<string,boolean>();
  for(let n=0;;n+=500){
    let query=db.from(snapTable).select('key,value').like('key',prefix+'%').order('key').range(n,n+499);
    if(list)query=query.gte('observed_at',list.observed_at);
    const rows=data(await query)!;for(const row of rows)if(typeof row.value==='boolean')overrides.set(row.key.slice(prefix.length),row.value);
    if(rows.length<500)break;
  }
  const catalogByKey=new Map<string,Row>((catalog?.value||[]).map((row:Row)=>[row.key,row]));
  const ownedOrder=new Map<string,number>();(catalog?.value||[]).forEach((row:Row,i:number)=>ownedOrder.set(row.key,i));
  const magazines:Row[]=source.value.map((row:Row)=>({...catalogByKey.get(row.key),...row,...(overrides.has(row.key)?{added:overrides.get(row.key)}:{})}));
  // Stable sort retains the article-specific order of editors and new magazines.
  magazines.sort((a,b)=>Number(b.owned===true)-Number(a.owned===true)||
    (a.owned===true&&b.owned===true?(ownedOrder.get(a.key)??Infinity)-(ownedOrder.get(b.key)??Infinity):0));
  const added=fields.get(addedKey)?.value;
  return {result:{magazines,...(typeof added==='boolean'?{added}:{}),...(!list?{catalogOnly:true}:{})},updatedAt:source.observed_at};
}
async function archive(q:Row) {
  check(q.action==='articles');
  const offset=(q.page-1)*24;
  if(q.creator==='ss_yr'){
    const rows=await db.from('insight_public_articles').select('article_key,title,url,publish_at,last_seen_at',{count:'exact'})
      .eq('member_id','owner').like('url','https://note.com/ss_yr/n/%').order('publish_at',{ascending:false,nullsFirst:false})
      .order('article_key').range(offset,offset+23);
    const list=data(rows)!;const articles=list.filter(r=>typeof r.article_key==='string'&&/^n[0-9a-f]{12}$/.test(r.article_key)
      && r.url.replace(/\/$/,'')==='https://note.com/ss_yr/n/'+r.article_key)
      .map(r=>({key:r.article_key,title:r.title||r.article_key,author:q.creator,url:r.url,
        ...(Number.isFinite(Date.parse(r.publish_at))?{publishedAt:Date.parse(r.publish_at)}:{})}));
    const total=rows.count??0;
    return {result:total?{source:'archive',archived:true,total,articles,hasMore:offset+24<total}:null,
      updatedAt:list.map(r=>r.last_seen_at).filter(Boolean).sort().at(-1)??null};
  }
  const key='archive/'+q.creator+'/'+q.page,row=(await snapshots([key])).get(key);
  if(!row)return {result:null,updatedAt:null};
  const articles=row.value.articles.map(({publishAt,...v}:Row)=>({...v,...(Number.isFinite(Date.parse(publishAt))?{publishedAt:Date.parse(publishAt)}:{})}));
  return {result:{...row.value,articles},updatedAt:row.observed_at};
}
function jobTiming(j:Row) {
  // These are stored server timestamps, not a guessed duration from a lease.
  return {acceptedAt:j.created_at??null,firstClaimedAt:j.first_claimed_at??null,
    lastClaimedAt:j.last_claimed_at??null,finishedAt:j.finished_at??null,
    noteConfirmedAt:j.result?.noteConfirmedAt??null};
}
function view(j:Row){if(['queued','running'].includes(j.status)&&Date.parse(j.expires_at)<=Date.now())
  return {id:j.id,status:'failed',error:'操作の有効期限が切れました。',timing:jobTiming(j)};
  // A queued write can finish long after submission. A late status read,
  // however, must keep its original request time rather than delivery time.
  const at=Date.parse(j.finished_at);
  const result=j.status==='done' && j.result?.verified===true && at>0
    ? {...j.result,observedAt:at} : j.result;
  return {id:j.id,status:j.status,timing:jobTiming(j),...(result!==null?{result}:{}),...(j.error?{error:j.error}:{})};}
function canonical(value:unknown):string {
  if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
  if(value&&typeof value==='object')return '{'+Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>JSON.stringify(k)+':'+canonical(v)).join(',')+'}';
  return JSON.stringify(value);
}
Deno.serve(async req=>{
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'Access-Control-Max-Age':'600'}});
  if(req.method!=='POST')return out({ok:false,error:'METHOD_NOT_ALLOWED'},405);
  try {
    const b=await bodyOf(req);
    if(['claim','finish','publish','renew','release'].includes(b.op)){
      const who=await worker(req);
      if(b.op==='claim') {
        const args=b.writesOnly===true ? {p_worker:who,p_writes_only:true} : {p_worker:who};
        const job=data(await db.rpc('insight_owner_action_claim',args));
        return out({ok:true,job,wake:await wake.config()});
      }
      if(b.op==='publish'){
        const q=request(b.request);check(reads.has(q.action),'READ_SNAPSHOTS_ONLY');
        const {items}=observation(q,b.result);
        data(await db.rpc('insight_owner_action_apply',{p_items:items,p_at:observed(b.observedAt)}));
        return out({ok:true});
      }
      check(uuid.test(b.id)&&uuid.test(b.lease));
      let result:Row|null=null,items:Row={},error:string|null=null,finishedWrite=false;
      if(b.op==='finish'){
        const current=data(await db.from(jobTable).select('request,last_claimed_at').eq('id',b.id).eq('lease',b.lease).eq('lease_owner',who).maybeSingle());
        if(!current)throw new Fault(409,'LEASE_LOST');
        finishedWrite=!reads.has(current.request.action);
        if(typeof b.error==='string'&&b.error)error=b.error.slice(0,350);
        else {
          ({result,items}=observation(current.request,b.result));
          // A complete, matching verification must precede this time. Do not
          // invent a note timestamp for old clients, partial or failed writes.
          const confirmed=result.verified===true || (current.request.action==='magazine-batch' &&
            !result.pending && result.changes?.length===current.request.changes.length &&
            result.changes.every((c:Row)=>c.verified===true&&!c.pending&&!c.error));
          const noteAt=typeof b.noteResultAt==='string'?Date.parse(b.noteResultAt):NaN;
          const claimedAt=Date.parse(current.last_claimed_at);
          if(finishedWrite&&confirmed&&Number.isFinite(claimedAt)&&noteAt>=claimedAt&&noteAt<=Date.now())
            result.noteConfirmedAt=new Date(noteAt).toISOString();
          const event=outgoingLikeEvent(current.request,b.result,b.id);
          if(event)items[event.key]=event.value;
        }
      }
      const ok=data(await db.rpc('insight_owner_action_ack',{p_op:b.op,p_worker:who,p_id:b.id,p_lease:b.lease,p_result:result,p_error:error,p_items:items,p_at:observed(b.observedAt)}));
      if(!ok)throw new Fault(409,'LEASE_LOST');
      if (finishedWrite) announce(wake.config().then(channel=>wake.broadcast('settled',channel)));
      return out({ok:true});
    }
    if(b.op==='record-like'){
      await worker(req);
      check(typeof b.liked==='boolean'&&typeof b.id==='string'&&uuid.test(b.id));
      const q=request({action:b.liked?'like':'unlike',article:b.article});
      const event=outgoingLikeEvent(q,{already:false,likeEvent:b.event},b.id,Date.now(),7*86400000);
      check(event?.value.creator,'INVALID_LIKE_EVENT');if(!event)throw new Fault(400,'INVALID_LIKE_EVENT');
      // Inserting the event once is enough; retries cannot mark a manually restored item again.
      data(await db.from(snapTable).upsert({key:event.key,value:{...event.value,source:"native"},observed_at:event.value.at},
        {onConflict:'key',ignoreDuplicates:true}));
      return out({ok:true,id:b.id});
    }
    const session=await owner(req);
    if(b.op==='pair'){
      const workerToken='w1_'+hex(await crypto.subtle.sign('HMAC',await hmac,bytes.encode('insight-owner-actions-worker-v1\u0000'+session.token)));
      data(await db.from(deviceTable).upsert({token_hash:await sha(workerToken),session_id:session.id},{onConflict:'token_hash',ignoreDuplicates:true}));
      return out({ok:true,workerToken});
    }
    if (['push-key','push-enable','push-disable','push-status','push-wake'].includes(b.op)) {
      const paired=data(await db.from(deviceTable).select('session_id').eq('session_id',session.id).limit(1).maybeSingle());
      if (!paired) throw new Fault(403,'PAIRED_DEVICE_REQUIRED');
      if (b.op==='push-key') return out({ok:true,publicKey:(await pushSigner()).public_key});
      const endpoint=pushEndpoint(b.endpoint);
      check(!!endpoint,'INVALID_PUSH_ENDPOINT');
      const hash=await sha(endpoint);
      if (b.op==='push-status'||b.op==='push-wake') {
        const registered=data(await db.from(endpointTable).select('endpoint_hash').eq('endpoint_hash',hash).eq('session_id',session.id).maybeSingle());
        if(b.op==='push-wake'&&registered){
          // This is the same owner-only queue the paired device can claim.
          // A wake hint is not a lease: no operation details, results or credentials.
          const waiting=data(await db.from(jobTable).select('id').eq('status','queued')
            .gt('expires_at',new Date().toISOString()).in('request->>action',['like','unlike','add','remove','magazine-batch','follow','unfollow'])
            .order('created_at').limit(1).maybeSingle());
          return out({ok:true,ready:waiting?.id||null});
        }
        return out({ok:true,enabled:!!registered});
      }
      if (b.op==='push-enable') data(await db.from(endpointTable).upsert({endpoint_hash:hash,endpoint,session_id:session.id},{onConflict:'endpoint_hash'}));
      else data(await db.from(endpointTable).delete().eq('endpoint_hash',hash).eq('session_id',session.id));
      return out({ok:true});
    }
    if(b.op==='outgoing-likes'){
      const page=b.page??1;
      check(Number.isSafeInteger(page)&&page>0&&page<=10000);
      let query=db.from(snapTable).select('key,value',{count:'exact'}).like('key','outgoing-like/%');
      let from=b.from;
      if(b.afterArticle!==undefined){
        check(typeof b.afterArticle==='string'&&/^n[0-9a-f]{12}$/.test(b.afterArticle)&&from===undefined);
        const saved=data(await db.from('insight_public_articles').select('publish_at')
          .eq('member_id','owner').eq('article_key',b.afterArticle)
          .eq('url','https://note.com/ss_yr/n/'+b.afterArticle).maybeSingle());
        if(!saved?.publish_at||!Number.isFinite(Date.parse(saved.publish_at)))throw new Fault(404,'PUBLISHED_ARTICLE_NOT_FOUND');
        from=new Date(saved.publish_at).toISOString();
      }
      if(from!==undefined){
        check(typeof from==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(from)&&Number.isFinite(Date.parse(from)));
        query=query.gte('value->>at',from);
      }
      const rows=await query.order('value->>at',{ascending:false}).order('key').range((page-1)*30,page*30-1);
      return out({ok:true,rows:data(rows)?.map(r=>({id:r.key.slice('outgoing-like/'.length),...r.value})),total:rows.count??0,since:from??null});
    }
    if(b.op==='archive')return out({ok:true,...await archive(request(b.request))});
    if(b.op==='read'){const q=request(b.request);check(reads.has(q.action));return out({ok:true,...await readSnapshot(q)});}
    if(b.op==='jobs'){
      const ids=b.ids;
      check(Array.isArray(ids) && ids.length>0 && ids.length<=40 &&
        ids.every(id=>typeof id==='string' && uuid.test(id)) && new Set(ids).size===ids.length);
      const rows=data(await db.from(jobTable).select(receiptFields).eq('session_id',session.id).in('id',ids));
      const jobs=rows!.map(view);
      const channel=jobs.some(job=>job.status==='queued'||job.status==='running') ? await wake.config() : null;
      if(b.wakeQueued===true&&jobs.some(j=>j.status==='queued'))announce(wake.broadcast('queued',channel));
      return out({ok:true,jobs,...(channel?{wake:channel}:{})});
    }
    if(b.op==='job'||b.op==='enqueue'){
      check(typeof b.id==='string'&&uuid.test(b.id));
      const q=b.op==='enqueue'?request(b.request):null;
      const inserted=q ? data(await db.from(jobTable).upsert({id:b.id,session_id:session.id,request:q},
        {onConflict:'id',ignoreDuplicates:true}).select(jobFields).maybeSingle()) : null;
      const job=inserted || data(await db.from(jobTable).select(jobFields).eq('session_id',session.id).eq('id',b.id).maybeSingle());
      if(!job)throw new Fault(404,'JOB_NOT_FOUND');
      if(q&&canonical(q)!==canonical(job.request))throw new Fault(409,'REQUEST_ID_CONFLICT');
      const receipt=view(job);
      const channel=receipt.status==='queued'||receipt.status==='running' ? await wake.config() : null;
      if(!q&&b.wakeQueued===true&&receipt.status==='queued'&&!reads.has(job.request?.action))announce(wake.broadcast('queued',channel));
      if(q&&receipt.status==='queued') {
        announce(wake.broadcast('queued',channel));
        if (inserted && !reads.has(q.action)) announce(wakeSleepingDevice(b.id).catch(()=>console.warn('Device push unavailable')));
      }
      return out({ok:true,...receipt,...(channel?{wake:channel}:{})});
    }
    throw new Fault(400,'UNKNOWN_OPERATION');
  }catch(e){return out({ok:false,error:e instanceof Fault?e.message:'SYNC_UNAVAILABLE'},e instanceof Fault?e.status:503);}
});
