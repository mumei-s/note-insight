import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const base=new URL('../',import.meta.url);
test('recovery claim and push batching preserve the original fenced jobs, owner grants and cooldown',async()=>{
 const db=new PGlite();
 try {
  const session='00000000-0000-4000-8000-000000000002',app='00000000-0000-4000-8000-000000000001';
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create table insight_access_applications(id uuid primary key,note_id text,status text,verified_at timestamptz,revoked_at timestamptz);
    create table insight_member_sessions(id uuid primary key,application_id uuid,expires_at timestamptz,revoked_at timestamptz);
    create table insight_magazine_cache(member_id text,payload jsonb,refreshed_at timestamptz);
    create table insight_relations(member_id text,direction text,active boolean,last_seen_at timestamptz,actor_url text);
    create table insight_owner_push_endpoints(endpoint_hash text primary key,endpoint text,session_id uuid,last_sent_at timestamptz);
    insert into insight_access_applications values ('${app}','ss_yr','active',now(),null);
    insert into insight_member_sessions values ('${session}','${app}',now()+interval '1 day',null);
    insert into insight_owner_push_endpoints values ('hash','https://example.invalid/push','${session}',null);`);
  for(const path of ['20261202120000_insight_owner_action_sync.sql','20261202133327_insight_owner_action_interactive_queue.sql',
    '20261202135244_insight_owner_action_write_slot.sql','20261202212206_insight_owner_action_confirmed_membership.sql',
    '20261203004701_insight_owner_action_interactive_claim.sql']) {
    await db.exec(await readFile(new URL('supabase/migrations/'+path,base),'utf8'));
  }
  await db.exec(await readFile(new URL('scripts/owner-device-recovery-20261227.sql',base),'utf8'));
  await db.exec(await readFile(new URL('supabase/migrations/20261229094015_owner_link_recovery.sql',base),'utf8'));
  const one=async(sql,params=[])=>(await db.query(sql,params)).rows[0];
  const first='00000000-0000-4000-8000-000000000010',second='00000000-0000-4000-8000-000000000011';
  async function insert(id,article) {
    await db.query('insert into insight_owner_action_jobs(id,session_id,request) values ($1,$2,$3)',[id,session,JSON.stringify({action:'like',article})]);
  }
  async function claim(worker) {return (await one('select insight_owner_action_claim($1) as job',[worker])).job;}
  async function ack(op,worker,j) {return (await one('select insight_owner_action_ack($1,$2,$3,$4,$5,null,$6,now()) as ok',[op,worker,j.id,j.lease,'{"already":true}','{}'])).ok;}
  await insert(first,'n000000000001');
  const initially=await claim('a');assert.equal(initially.id,first);assert.equal(initially.reclaimed,undefined);assert.equal(initially.queueEmpty,true);
  const state=async id=>one('select previous_claims,last_renewed_at,extract(epoch from lease_until-clock_timestamp())::float as ttl from insight_owner_action_jobs where id=$1',[id]);
  assert.ok((await state(first)).ttl<=35 && (await state(first)).ttl>30);
  assert.equal(await ack('renew','bad',initially),false);
  assert.equal(await ack('renew','a',initially),true);
  assert.ok((await state(first)).ttl<=45 && (await state(first)).ttl>40);
  assert.equal(await ack('release','a',initially),true);
  const reclaimed=await claim('b');assert.equal(reclaimed.id,first);assert.equal(reclaimed.reclaimed,true);
  assert.notEqual(reclaimed.lease,initially.lease);
  const retry=await state(first);
  assert.equal(retry.previous_claims[0].exit,'requeued');
  assert.ok(retry.previous_claims[0].renewed);
  assert.equal(retry.last_renewed_at,null);
  assert.equal(await ack('renew','a',initially),false);
  assert.equal(await ack('finish','a',initially),false);
  assert.equal(await ack('finish','b',reclaimed),true);
  await insert(second,'n000000000002');
  const due=await db.query('select * from insight_owner_push_due_batch($1::uuid[])',[[first,second]]);
  assert.equal(due.rows.length,1,'first job done, second queued must still notify');
  assert.equal((await db.query('select * from insight_owner_push_due_batch($1::uuid[])',[[second]])).rows.length,0,'existing cooldown unchanged');
  const last=await claim('c');assert.equal(last.queueEmpty,true);
  await db.query("update insight_owner_action_jobs set lease_until=now()-interval '1 second' where id=$1",[second]);
  assert.equal((await claim('d')).reclaimed,true,'hard-death fallback also marks a reclaimed job');
  assert.equal((await state(second)).previous_claims[0].exit,'expired');
  assert.equal(await ack('finish','c',last),false);
  for(let i=0;i<10;i++){
    await db.query("update insight_owner_action_jobs set lease_until=now()-interval '1 second' where id=$1",[second]);
    const next=await claim('d');assert.equal(next.id,second);
    if(i===9)assert.equal(await ack('finish','d',next),true);
  }
  assert.equal((await state(second)).previous_claims.length,8);
  const m='m000000000001', article='n000000000003';
  const batch={action:'magazine-batch',article,changes:[{magazine:m,added:true}]};
  await db.query("insert into insight_owner_action_snapshots(key,value,observed_at) values ('catalog','[]',now()-interval '2 days') on conflict (key) do update set observed_at=excluded.observed_at");
  for(const [suffix,meta,allowed] of [['20',{owned:true},true],['21',{owned:false},false],['22',{owned:true,editable:false},false],['23',{owned:true,relation:'participant'},false]]){
    await db.query('insert into insight_owner_action_snapshots(key,value,observed_at) values ($1,$2,now()) on conflict(key) do update set value=excluded.value,observed_at=excluded.observed_at',['magazines/'+article,JSON.stringify([{key:m,...meta}])]);
    await db.query('insert into insight_owner_action_jobs(id,session_id,request) values ($1,$2,$3)',[second.slice(0,-2)+suffix,session,JSON.stringify(batch)]);
    const firstTry=await claim('z');
    assert.deepEqual(firstTry.ownedMagazines,allowed?[m]:undefined);
    assert.equal(await ack('release','z',firstTry),true);
    const again=await claim('x');
    assert.equal(again.ownedMagazines,undefined);
    assert.equal(again.reclaimed,true);
    assert.equal(await ack('finish','x',again),true);
  }
  const permissions=await one("select has_function_privilege('anon','public.insight_owner_push_due_batch(uuid[])','execute') as anon, has_function_privilege('authenticated','public.insight_owner_push_due_batch(uuid[])','execute') as authenticated, has_function_privilege('service_role','public.insight_owner_push_due_batch(uuid[])','execute') as service");
  assert.deepEqual(permissions,{anon:false,authenticated:false,service:true});
 } finally {await db.close();}
});
