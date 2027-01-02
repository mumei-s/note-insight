import { createClient } from "npm:@supabase/supabase-js@2.112.4";
import { ownerWake, ownerPushWindow } from './wake.ts';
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
const receiptFields='id,status,result,error,expires_at,lease_until,finished_at,created_at,first_claimed_at,last_claimed_at';
const jobFields=`${receiptFields},request` as const;
const batchFields=`${receiptFields},action:request->>action` as const;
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
async function wakeSleepingDevice(ids:string[]) {
  const due=data(await db.rpc('insight_owner_push_due_batch',{p_jobs:ids}));
  if (!due?.length) return;
  const signer=await pushSigner();
  await Promise.all(due.map(async (row:{endpoint:string;endpoint_hash:string})=>{
    const status=await sendPush(row.endpoint,signer);
    if (status===404 || status===410)
      data(await db.from(endpointTable).delete().eq('endpoint_hash',row.endpoint_hash));
    else if (status<200 || status>=300) console.warn('Device push unavailable',status);
  }));
}

const scheduleSleepingWake=ownerPushWindow(wakeSleepingDevice);
  
async function activeSession(field:'token_hash'|'id',value:string) {
  const s=data(await db.from('insight_member_sessions').select('id,application_id').eq(field,value)
    .is('revoked_at',null).gt('expires_at',new Date().toISOString()).maybeSingle());
  if(!s)throw new Fault(401,'OWNER_SESSION_REQUIRED');
  const app=data(await db.from('insight_access_applications').select('id').eq('id',s.application_id).eq('status','active')
    .eq('note_id','ss_yr').is('revoked_at',null).not('verified_at','is',null).maybeSingle());
  if(!app)throw new Fault(403,'OWNER_REQUIRED');
  return {id:s.id,applicationId:s.application_id};
}
async function owner(req:Request) {
  const token=req.headers.get('X-Insight-Token');if(!token||token.length>512)throw new Fault(401,'OWNER_SESSION_REQUIRED');
  return {token,...await activeSession('token_hash',await sha(token))};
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
// Store only two small timestamps inside the existing authenticated receipt.
 // They are sampled on the device; do not manufacture a value or assume its
 // clock is synchronized with the server. No additional request or row.
function deviceDeliveryTiming(received:unknown,completed:unknown,now=Date.now()) {
  const first=typeof received==='string'?Date.parse(received):NaN;
  const last=typeof completed==='string'?Date.parse(completed):NaN;
  if(!Number.isFinite(first)||!Number.isFinite(last)||last<first||last-first>3600000||
     last>now+300000||first<now-86400000)return {};
  return {deviceReceivedAt:new Date(first).toISOString(),deviceResultAt:new Date(last).toISOString()};
}
async function snapshots(keys:string[]){
  const rows=data(await db.from(snapTable).select('key,value,observed_at').in('key',keys));
  return new Map<string,Row>(rows!.map(r=>[r.key,r]));
}

// Restore just enough context for a read after the initiating session changed.
// Include every status: a later failed, pending or verified edit supersedes an
// older uncertain one. No cross-session receipt or session ID leaves this path.
async function membershipRecovery(applicationId:string) {
  const now=Date.now();
  const rows=data(await db.from(jobTable)
    .select('status,created_at,finished_at,request,result,error,insight_member_sessions!inner(application_id)')
    .eq('insight_member_sessions.application_id',applicationId)
    .in('request->>action',['magazine-batch','add','remove'])
    .gte('created_at',new Date(now-72*3600000).toISOString()).lte('created_at',new Date(now).toISOString())
    .order('created_at',{ascending:false}).order('id',{ascending:false}).limit(160));
  const seen=new Set<string>(), targets=[];
  for(const row of rows!) {
    const q=row.request, article=q?.article, result=row.result;
    if(typeof article!=='string'||!/^n[0-9a-f]{12}$/.test(article))continue;
    const batch=q.action==='magazine-batch';
    const edits=batch?q.changes:[{magazine:q.magazine,added:q.action==='add'}];
    if(!Array.isArray(edits))continue;
    const outcomes=new Map<string,Row>();
    if(batch&&Array.isArray(result?.changes))for(const change of result.changes)
      if(change?.magazine)outcomes.set(change.magazine,change);
    const since=Date.parse(row.finished_at), requestedAt=Date.parse(row.created_at);
    for(const edit of edits) {
      const magazine=edit?.magazine, wanted=edit?.added;
      if(typeof magazine!=='string'||!/^m[0-9a-f]{12}$/.test(magazine))continue;
      const key=article+'/'+magazine;
      if(seen.has(key))continue;
      seen.add(key);
      const change=batch?outcomes.get(magazine):result;
      if(row.status!=='done'||row.error||!(requestedAt<=since && since<=now)||typeof wanted!=='boolean'||
        result?.pending||result?.error||change?.verified!==false||change.pending||change.error||
        (batch && change.added!==wanted))continue;
      targets.push({article,magazine,wanted,since,requestedAt});
      if(targets.length===12)return targets;
    }
  }
  return targets;
}

// A positive public match is useful if the linked device could not verify an
// addition. Neither an omitted destination nor a short page can prove removal.
async function publicMembership(article:string,magazine:string,detailFirst:boolean) {
  const signal=AbortSignal.timeout(1800);
  async function get(path:string) {
    const response=await fetch('https://note.com'+path,{method:'GET',credentials:'omit',redirect:'error',
      cache:'no-store',signal,headers:{Accept:'application/json'}}).catch(()=>null);
    if(response?.status===429)throw Error('NOTE_RATE_LIMIT');
    if(!response?.ok || !response.body)return null;
    const reader=response.body.getReader(), decoder=new TextDecoder();
    let size=0, text='';
    try {
      for(;;) {
        const {done,value}=await reader.read();
        if(done)break;
        size+=value.byteLength;
        if(size>256*1024){await reader.cancel();throw Error('NOTE_RESPONSE_TOO_LARGE');}
        text+=decoder.decode(value,{stream:true});
      }
    } finally {reader.releaseLock();}
    try { return JSON.parse(text+decoder.decode())?.data; } catch { return null; }
  }
  function matches(entry?:Row) {
    const keys=[entry?.key,entry?.note_key,entry?.noteKey,entry?.note?.key,entry?.note?.note_key,entry?.note?.noteKey];
    return keys.includes(article) && keys.every(key=>key===undefined || key===article);
  }
  async function inPage() {
    const page=await get('/api/v1/magazines/'+magazine+'/notes?page=1&limit=10');
    return Array.isArray(page?.notes) && [page.key,page.magazine?.key,page.magazine_key,page.magazineKey]
      .every(key=>key===undefined || key===magazine) && page.notes.slice(0,10).some(matches);
  }
  async function inDetail() {
    const detail=await get('/api/v3/notes/'+article);
    if(!matches(detail))return false;
    return [detail.note,detail].some(part=>[part?.belonging_magazine_keys,part?.belongingMagazineKeys]
      .some(keys=>Array.isArray(keys)&&keys.includes(magazine)));
  }
  // Older notes may have left the first page. Never paginate or read a picker.
  return detailFirst ? await inDetail() || await inPage() : await inPage() || await inDetail();
}

// Read-only. Never enqueue a mutation or publish a partial picker. JSONB
// containment selects only this article/target pair, without transferring
// the article's other magazine rows, titles or thumbnails to the function.
async function membership(b:Row) {
  const {article,magazine,since}=b;
  check(typeof article==='string' && /^n[0-9a-f]{12}$/.test(article) &&
    typeof magazine==='string' && /^m[0-9a-f]{12}$/.test(magazine) && Number.isSafeInteger(since) && since>0);
  const key={article,magazine};
  if(since>Date.now())return key;
  const picker=async (added:boolean)=>data(await db.from(snapTable).select('observed_at')
    .eq('key','magazines/'+article).contains('value',JSON.stringify([{key:magazine,added}])).maybeSingle());
  const [memberResult,yes,no]=await Promise.all([
    db.from(snapTable).select('value,observed_at,confirmed_at').eq('key','member/'+article+'/'+magazine).maybeSingle(),
    picker(true),picker(false)
  ]);
  const member=data(memberResult);
  const now=Date.now();
  const memberAt=Date.parse(member?.observed_at);
  const listAt=Date.parse((yes||no)?.observed_at);
  const hasPicker=!!yes!==!!no && listAt>=since && listAt<=now;
  if(typeof member?.value==='boolean' && memberAt>=since && memberAt<=now &&
      (!hasPicker || memberAt>=listAt || member.confirmed_at))return {...key,added:member.value,observedAt:memberAt};
  // A guarded picker can include a projection of an older confirmed write.
  // Its newer download time does not date that particular destination.
  if(!member?.confirmed_at && hasPicker)
    return {...key,added:!!yes,observedAt:listAt};
  try {
    if(await publicMembership(article,magazine,now-since>600000))return {...key,added:true,observedAt:now};
  } catch { /* Private, unavailable or rate-limited results stay unknown. */ }
  return key;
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
  const overrides=new Map<string,Row>();
  for(let n=0;;n+=500){
    let query=db.from(snapTable).select('key,value,observed_at').like('key',prefix+'%').order('key').range(n,n+499);
    // project_read copies protected values into a newer picker without
    // re-observing them. Only unprotected rows may age out behind that picker.
    if(list)query=query.or(`observed_at.gte."${list.observed_at}",confirmed_at.not.is.null`);
    const rows=data(await query)!;for(const row of rows)if(typeof row.value==='boolean')overrides.set(row.key.slice(prefix.length),row);
    if(rows.length<500)break;
  }
  const catalogByKey=new Map<string,Row>((catalog?.value||[]).map((row:Row)=>[row.key,row]));
  const ownedOrder=new Map<string,number>();(catalog?.value||[]).forEach((row:Row,i:number)=>ownedOrder.set(row.key,i));
  const magazines:Row[]=source.value.map((row:Row)=>{
    const override=overrides.get(row.key);
    const observedAt=Date.parse(override?.observed_at);
    return {...catalogByKey.get(row.key),...row,...(override?{added:override.value}:{}),
      ...(observedAt>0?{observedAt}:{})};
  });
  // Stable sort retains the article-specific order of editors and new magazines.
  magazines.sort((a,b)=>Number(b.owned===true)-Number(a.owned===true)||
    (a.owned===true&&b.owned===true?(ownedOrder.get(a.key)??Infinity)-(ownedOrder.get(b.key)??Infinity):0));
  const added=fields.get(addedKey)?.value;
  const observedAt=Date.parse(list?.observed_at);
  return {result:{magazines,...(typeof added==='boolean'?{added}:{}),...(!list?{catalogOnly:true}:{}),
    ...(observedAt>0?{observedAt}:{})},updatedAt:source.observed_at};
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
function view(j:Row){if(['queued','running'].includes(j.status)&&Date.parse(j.expires_at)<=Date.now())
  return {id:j.id,status:'failed',error:'操作の有効期限が切れました。'};
  // A running row with an expired lease is claimable. Expose it to the
  // existing bounded queued-wake path. Only the DB can give out a new lease.
  // No owner/lease identifier is ever returned to a controller.
  if(j.status==='running'){
    const now=Date.now(),remaining=Date.parse(j.lease_until)-now;
    if(remaining<=0)return {id:j.id,status:'queued'};
    // Align a long wait's next fallback with the current lease boundary.
    // The duration is advisory. The server checks the lease again on wake.
    if(remaining<=10000 && now-Date.parse(j.created_at)>=20000)
      return {id:j.id,status:'running',recheckIn:remaining};
  }
  // A queued write can finish long after submission. A late status read,
  // however, must keep its original request time rather than delivery time.
  const at=Date.parse(j.finished_at);
  const action=j.request?.action??j.action;
  const result=j.status==='done' && (j.result?.verified===true || (action==='magazine-batch' && Array.isArray(j.result?.changes))) && at>0
    ? {...j.result,observedAt:at} : j.result;
  // The server records acknowledgement, not the time note committed the
  // operation, the client received it, or the card became visible.
  const timing=action && (action==='magazines'||!reads.has(action)) && (j.status==='done'||j.status==='failed')
    ? {acceptedAt:j.created_at,firstClaimedAt:j.first_claimed_at,lastClaimedAt:j.last_claimed_at,finishedAt:j.finished_at,...(j.result?.deliveryTiming||{})}
    : undefined;
  // Keep the validated receipt in storage, but send the device timestamps
  // only once. All versions of the observer consume the top-level timing.
  const payload=timing && result?.deliveryTiming ? {...result} : result;
  if(payload!==result)delete payload.deliveryTiming;
  return {id:j.id,status:j.status,...(payload!==null?{result:payload}:{}),...(j.error?{error:j.error}:{}),...(timing?{timing}:{})};}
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
        const current=data(await db.from(jobTable).select('request').eq('id',b.id).eq('lease',b.lease).eq('lease_owner',who).maybeSingle());
        if(!current)throw new Fault(409,'LEASE_LOST');
        finishedWrite=!reads.has(current.request.action);
        if(typeof b.error==='string'&&b.error)error=b.error.slice(0,350);
        else {
          ({result,items}=observation(current.request,b.result));
          if(finishedWrite&&result) {
            const sample=deviceDeliveryTiming(b.observedAt,b.noteResultAt);
            if(sample.deviceReceivedAt)result.deliveryTiming=sample;
          }
          const event=outgoingLikeEvent(current.request,b.result,b.id);
          if(event)items[event.key]=event.value;
        }
      }
      const ok=data(await db.rpc('insight_owner_action_ack',{p_op:b.op,p_worker:who,p_id:b.id,p_lease:b.lease,p_result:result,p_error:error,p_items:items,p_at:observed(b.observedAt)}));
      if(!ok)throw new Fault(409,'LEASE_LOST');
      if (finishedWrite) announce(wake.config().then(channel=>wake.broadcast('settled',channel)));
      else if (b.op==='release') announce(wake.config().then(channel=>wake.broadcast('queued',channel)));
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
    if(b.op==='membership-recovery')return out({ok:true,targets:await membershipRecovery(session.applicationId)});
    if(b.op==='membership')return out({ok:true,...await membership(b)});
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
      check(Number.isSafeInteger(page)&&page>0&&Number.isSafeInteger(page*30));
      let query=db.from(snapTable).select('key,value',{count:'exact'}).like('key','outgoing-like/%');
      check(b.query===undefined||(typeof b.query==='string'&&b.query.length<=100&&!/[\p{Cc}*]/u.test(b.query)));
      const term:string=b.query?.trim()||'';
      if(term){
        // Escape LIKE wildcards first, then quote the value for PostgREST's or expression.
        const pattern=term.replace(/^@(?=[a-z0-9_-]+$)/i,'').replace(/[\\%_]/g,'\\$&').replace(/[\\"]/g,'\\$&');
        query=query.or(['name','creator','title','article'].map(k=>'value->>'+k+'.ilike."%'+pattern+'%"').join(','));
      }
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
      return out({ok:true,rows:data(rows)?.map(r=>({id:r.key.slice('outgoing-like/'.length),...r.value})),total:rows.count??0,since:from??null,...(term?{appliedQuery:term}:{})});
    }
    if(b.op==='archive')return out({ok:true,...await archive(request(b.request))});
    if(b.op==='read'){const q=request(b.request);check(reads.has(q.action));return out({ok:true,...await readSnapshot(q)});}
    if(b.op==='jobs'){
      const ids=b.ids;
      check(Array.isArray(ids) && ids.length>0 && ids.length<=40 &&
        ids.every(id=>typeof id==='string' && uuid.test(id)) && new Set(ids).size===ids.length);
      const rows=data(await db.from(jobTable).select(batchFields).eq('session_id',session.id).in('id',ids));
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
        if (inserted && !reads.has(q.action)) announce(scheduleSleepingWake(b.id));
      }
      return out({ok:true,...receipt,...(channel?{wake:channel}:{})});
    }
    throw new Fault(400,'UNKNOWN_OPERATION');
  }catch(e){return out({ok:false,error:e instanceof Fault?e.message:'SYNC_UNAVAILABLE'},e instanceof Fault?e.status:503);}
});


