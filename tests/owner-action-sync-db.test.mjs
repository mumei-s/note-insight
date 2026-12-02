import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
import {PGlite} from '@electric-sql/pglite';
const base=new URL('../',import.meta.url);
const protocol=await readFile(new URL('supabase/functions/insight-owner-actions/protocol.ts',base),'utf8');
const {request,observation}=await import('data:text/javascript;base64,'+
  Buffer.from(ts.transpileModule(protocol,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText).toString('base64'));
const a='n000000000001',m='m000000000001',m2='m000000000002';
test('only the specified article and verified magazine outcomes can change the stored lamps',()=>{
  const q=request({action:'magazine-batch',article:a,changes:[{magazine:m,added:true},{magazine:m2,added:false}]});
  const {items,result}=observation(q,{changes:[{magazine:m,added:true,verified:true}]});
  assert.equal(items['member/'+a+'/'+m],true);
  assert.equal(result.changes[1].verified,false);
  assert.equal(items['member/'+a+'/'+m2],undefined);
  assert.throws(()=>observation(q,{changes:[{magazine:m,added:false,verified:true}]}));
  assert.throws(()=>request({action:'follow',creator:'anyone',actor:'ss_yr'}));
  assert.deepEqual(observation(request({action:'unlike',article:a}),{already:false,verified:false}).items,{});
});
test('catalog strips per-article membership while article snapshots retain known facts',()=>{
  const magazines=[{key:m,title:'Owner',owned:true,added:false,editable:true}];
  const c=observation(request({action:'catalog'}),{magazines});
  assert.equal(c.result.magazines[0].added,undefined);
  assert.equal(c.items.catalog[0].owned,true);
  const v=observation(request({action:'magazines',article:a}),{magazines,added:false});
  assert.equal(v.items['magazines/'+a][0].added,false);
  assert.equal(v.items['added/'+a],false);
  assert.throws(()=>observation(request({action:'articles',creator:'alice'}),{articles:[{key:a,title:'Test',url:'https://note.com/bob/n/'+a}],hasMore:false}));
});
test('PostgreSQL priority, lease fencing, atomic independent observations, privacy and archive seed',async()=>{
  const db=new PGlite();
  try{
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create table insight_access_applications(id uuid primary key,note_id text,status text,verified_at timestamptz,revoked_at timestamptz);
      create table insight_member_sessions(id uuid primary key,application_id uuid,expires_at timestamptz,revoked_at timestamptz);
      create table insight_magazine_cache(member_id text,payload jsonb,refreshed_at timestamptz);
      create table insight_relations(member_id text,direction text,active boolean,last_seen_at timestamptz,actor_url text);
      insert into insight_access_applications values ('00000000-0000-4000-8000-000000000001','ss_yr','active',now(),null);
      insert into insight_member_sessions values ('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001',now()+interval '1 day',null);`);
    await db.query('insert into insight_magazine_cache values ($1,$2,now()-interval \'1 day\')',['owner',JSON.stringify([
      {key:m,title:'Participating',relation:'participant',recentArticles:[{key:a,title:'Card',url:'https://note.com/alice/n/'+a}]},
      {key:m2,title:'Owned',relation:'owner',coverImageUrl:'https://example.com/img'}])]);
    await db.exec(await readFile(new URL('supabase/migrations/20261202120000_insight_owner_action_sync.sql',base),'utf8'));
    async function one(sql,params=[]){return (await db.query(sql,params)).rows[0];}
    async function value(k){return (await one('select value from insight_owner_action_snapshots where key=$1',[k]))?.value;}
    assert.deepEqual((await value('catalog')).map(r=>r.key),[m2,m]);
    assert.equal(await value('member/'+a+'/'+m),true);
    assert.equal(await value('member/'+a+'/'+m2),undefined);
    assert.equal((await value('archive/alice/1')).articles[0].url,'https://note.com/alice/n/'+a);
    await db.query('select insight_owner_action_apply($1,now())',[JSON.stringify({catalog:[{key:m,title:'New'},{key:m2,title:'Owned'}]})]);
    assert.equal((await value('catalog'))[0].thumbnail,'https://example.com/img');
    assert.equal((await value('catalog'))[0].owned,true);
    assert.equal(await value('following/not_observed'),undefined);
    const id='00000000-0000-4000-8000-000000000010',id2='00000000-0000-4000-8000-000000000011',sid='00000000-0000-4000-8000-000000000002';
    for(const k of [id,id2])await db.query('insert into insight_owner_action_jobs(id,session_id,request) values ($1,$2,$3)',[k,sid,JSON.stringify({action:'like',article:a})]);
    const claim=async worker=>(await one('select insight_owner_action_claim($1) as job',[worker])).job;
    const ack=async(op,worker,k,l,observations={})=>(await one('select insight_owner_action_ack($1,$2,$3,$4,$5,null,$6,now()) as ack',[op,worker,k,l,'{"verified":true}',JSON.stringify(observations)])).ack;
    const j1=await claim('first');assert.equal(j1.id,id);assert.equal(await claim('second'),null);
    assert.equal(await ack('renew','second',id,j1.lease),false);assert.equal(await ack('renew','first',id,j1.lease),true);
    assert.equal(await ack('release','first',id,j1.lease),true);
    const j2=await claim('second');assert.equal(j2.id,id);assert.notEqual(j2.lease,j1.lease);
    assert.equal(await ack('finish','first',id,j1.lease),false);
    assert.equal(await ack('finish','second',id,j2.lease,{['liked/'+a]:true}),true);
    assert.equal(await ack('finish','second',id,j2.lease,{['liked/'+a]:false}),true);
    await db.query('select insight_owner_action_apply($1,now()-interval \'5 minutes\')',[JSON.stringify({['liked/'+a]:false})]);
    assert.equal(await value('liked/'+a),true);
    await db.query('update insight_member_sessions set revoked_at=now() where id=$1',[sid]);
    assert.equal(await claim('second'),null);assert.equal((await one('select status from insight_owner_action_jobs where id=$1',[id2])).status,'failed');
    await db.exec('set role anon');
    await assert.rejects(db.query('select value from insight_owner_action_snapshots'),/permission denied/);
    await assert.rejects(db.query("select insight_owner_action_claim('first')"),/permission denied/);
  } finally {await db.close();}
});
