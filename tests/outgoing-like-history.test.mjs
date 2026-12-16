import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { PGlite } from '@electric-sql/pglite';
import ts from 'typescript';
const protocol=await readFile(new URL('../supabase/functions/insight-owner-actions/protocol.ts',import.meta.url),'utf8');
const {outgoingLikeEvent}=await import('data:text/javascript;base64,'+Buffer.from(ts.transpileModule(protocol,
  {compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText).toString('base64'));
const article='n000000000001', job='10000000-0000-4000-8000-000000000001', at='2026-12-15T04:25:00.000Z';
test('only a new, verified exact owner write is eligible for append-only recording',()=>{
  const q={article,action:'like'}, e={already:false,likeEvent:{creator:'alice',name:'Alice',title:'文章',at}};
  assert.equal(outgoingLikeEvent(q,e,job,Date.parse(at)).value.creator,'alice');
  for(const v of [null,{...e,already:true},{...e,pending:true},{...e,verified:false},{already:false}])
    assert.equal(outgoingLikeEvent(q,v,job,Date.parse(at)),null);
  assert.equal(outgoingLikeEvent(q,e,job,Date.parse(at)+86400000),null);
  assert.equal(outgoingLikeEvent({...q,action:'unlike'},e,job,Date.parse(at)).value.liked,false);
  assert.equal(outgoingLikeEvent({...q,article:'bad'},e,job,Date.parse(at)),null);
  assert.equal(outgoingLikeEvent(q,{...e,likeEvent:{...e.likeEvent,creator:'malicious.example'}},job,Date.parse(at)).value.creator,'');
});
test('native observer only recognizes the current note article write with exact origin and article',async()=>{
  const root={URL,Date};runInNewContext(await readFile(new URL('../public/insight-own-like-capture-v1.js',import.meta.url),'utf8'),root);
  const {target,install}=root.InsightOwnLikeCapture, page='https://note.com/alice/n/'+article, route='/api/v3/notes/'+article+'/likes';
  assert.equal(target(route,'POST',page).article,article);
  assert.equal(target(route,'POST','https://note.com/n/'+article).creator,'');
  assert.equal(target(route,'DELETE',page).liked,false);
  for(const [url,method,href] of [[route,'GET',page],[route+'?x=1','POST',page],['https://evil.example'+route,'POST',page],
    [route+'/comment','POST',page],[route,'POST','https://note.com/alice'],[route,'POST',page.replace('alice','ss_yr')]])assert.equal(target(url,method,href),null);
  let clicked, paired='one', results=[], checks=0;
  const response={ok:true,status:200,url:'https://note.com'+route,clone:()=>({json:async()=>({success:true})})};
  const native=Promise.resolve(response);
  const surface={location:new URL(page),document:{addEventListener:(name,fn)=>clicked=fn},fetch:()=>native};
  root.crypto={randomUUID:()=>job};
  install(surface,{tracked:()=>false,paired:async()=>paired,confirm:async()=>{checks++;return {at,creator:'alice'}},
    upload:async e=>results.push(e)});
  assert.equal(surface.fetch(route,{method:'POST'}),native);
  await new Promise(r=>setImmediate(r)); assert.equal(checks,0);
  clicked({isTrusted:false});surface.fetch(route,{method:'POST'});
  await new Promise(r=>setImmediate(r)); assert.equal(checks,0);
  clicked({isTrusted:true});paired='';surface.fetch(route,{method:'POST'});
  await new Promise(r=>setImmediate(r)); assert.equal(checks,0);
  paired='one';surface.fetch(route,{method:'GET'});
  await new Promise(r=>setImmediate(r)); assert.equal(checks,0);
  assert.equal(surface.fetch(route,{method:'POST'}),native);
  await new Promise(r=>setImmediate(r)); assert.equal(results.length,1);
  assert.equal(results[0].article,article);assert.equal(results[0].liked,true);
});
test('native timeline capture binds a trusted card click to one exact article',async()=>{
  const root={URL,Date,crypto:{randomUUID:()=>job}};runInNewContext(await readFile(new URL('../public/insight-own-like-capture-v1.js',import.meta.url),'utf8'),root);
  const route='/api/v3/notes/'+article+'/likes',other='/api/v3/notes/n000000000002/likes';
  let clicked,links=[{href:'https://note.com/alice/n/'+article}],saved=[];
  const card={querySelectorAll:()=>links,parentElement:null};
  const button={parentElement:card};
  const surface={location:new URL('https://note.com/'),document:{body:{},addEventListener:(name,fn)=>clicked=fn},fetch:input=>Promise.resolve({ok:true,url:'https://note.com'+input,clone:()=>({json:async()=>({success:true})})})};
  root.InsightOwnLikeCapture.install(surface,{tracked:()=>false,paired:async()=>'owner',confirm:async meta=>({creator:meta.creator,at}),upload:async e=>saved.push(e)});
  clicked({isTrusted:true,target:{closest:()=>button}});surface.fetch(other,{method:'POST'});await new Promise(r=>setImmediate(r));assert.equal(saved.length,0);
  links.push({href:'https://note.com/bob/n/n000000000002'});clicked({isTrusted:true,target:{closest:()=>button}});surface.fetch(route,{method:'POST'});await new Promise(r=>setImmediate(r));assert.equal(saved.length,0);
  links=links.slice(0,1);clicked({isTrusted:true,target:{closest:()=>button}});surface.fetch(route,{method:'POST'});await new Promise(r=>setImmediate(r));assert.equal(saved.length,1);assert.equal(saved[0].article,article);
});
test('SQL saves the history and completes only the latest matching prior owner row; manual reset survives retries',async()=>{
  const db=new PGlite();
  try{
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table insight_public_likes(member_id text,article_key text,liker_key text,actor_url text,liked_at timestamptz);
      create table insight_owner_action_snapshots(key text primary key,value jsonb not null,observed_at timestamptz not null);
      create table insight_manual_completions(member_id text,creator_urlname text,item_type text,item_key text,completed_at timestamptz,
        primary key(member_id,creator_urlname,item_type,item_key));
      create function insight_owner_action_store(p jsonb,at timestamptz) returns void language sql as
        $$ insert into public.insight_owner_action_snapshots select key,value,at from jsonb_each(p)
           on conflict(key) do update set value=excluded.value,observed_at=excluded.observed_at
           where insight_owner_action_snapshots.observed_at<=excluded.observed_at $$;
      insert into insight_public_likes values
       ('owner','old','alice','https://note.com/alice','2026-12-14T01:00:00Z'),
       ('owner','latest','alice','https://note.com/alice/','2026-12-15T04:00:00Z'),
       ('owner','future','alice','https://note.com/alice','2026-12-15T05:00:00Z'),
       ('other','other','alice','https://note.com/alice','2026-12-15T04:21:00Z'),
       ('owner','wrong','bob','https://note.com/bob','2026-12-15T04:22:00Z');
    `);
    await db.exec(await readFile(new URL('../supabase/migrations/20261215044608_owner_outgoing_likes.sql',import.meta.url),'utf8'));
    const row={article,creator:'alice',at,liked:true,source:'native'};
    const insert=(id,value)=>db.query(
      'insert into insight_owner_action_snapshots values ($1,$2,$3) on conflict(key) do nothing',
      ['outgoing-like/'+id,JSON.stringify(value),value.at]);
    const done=async()=> (await db.query('select item_key from insight_manual_completions order by item_key')).rows;
    await insert('like',{...row});
    assert.deepEqual(await done(),[{item_key:'latest:alice'}]);
    await insert('unlike',{...row,liked:false,at:'2026-12-15T04:26:00.000Z'});
    assert.deepEqual(await done(),[{item_key:'latest:alice'}]);
    assert.equal((await db.query('select value from insight_owner_action_snapshots where key=$1',['liked/'+article])).rows[0].value,false);
    await db.exec('delete from insight_manual_completions');
    await insert('like',{...row});
    assert.deepEqual(await done(),[]);
    await insert('ambiguous',{...row,creator:''});
    assert.deepEqual(await done(),[]);
    assert.equal((await db.query("select count(*)::int as n from insight_owner_action_snapshots where key like 'outgoing-like/%'")).rows[0].n,3);
  }finally{await db.close()}
});
