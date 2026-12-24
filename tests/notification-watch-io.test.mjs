import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';

const source = path => readFileSync(new URL('../supabase/functions/'+path, import.meta.url), 'utf8');
const js = stripTypeScriptTypes([
  source('_shared/egress-20260930.ts'), source('insight-notifications/install.ts'),
  source('insight-notifications/index.ts'),
].join('\n').replace(/^import .*;\s*$/gm,'').replace(/^export /gm,''));

function fixture({members=['owner'],maintenance=false,partial=false,duplicate=false}={}) {
  let handler;
  const heads=[], inserts=[], batches=[], runs=[], failures=[], network=[];
  const profile = member_id => ({member_id, note_urlname:member_id, verified_at:'2026-01-01',
    public_watch_initialized_at:member_id==='first'?null:'2026-01-01', watch_cursor:0});
  const client = {
    async rpc(name,args) {
      switch(name){
        case 'insight_egress_authorize': return {data:{authorized:args.p_secret==='ok',maintenance}};
        case 'is_owner_token': return {data:args.p_token==='owner-test'};
        case 'insight_egress_upsert': return {data:0};
        case 'insight_followers_refresh_batch':
          batches.push(args);
          return {data:{received:2,changed:2,newNotifications:args.p_baseline||duplicate?0:1}};
        default: throw Error(name);
      }
    },
    from(table){
      const fields={};
      let method='select', body, head=false;
      const q={
        select(_cols,options){head=options?.head===true;return q},
        eq(k,v){fields[k]=v;return q},not(){return q},in(){return q},limit(){return q},
        order(){return q},gte(){return q},maybeSingle(){return q},
        insert(row){method='insert';body=row;return q},update(row){method='update';body=row;return q},
        upsert(row){method='upsert';body=row;return q},
        then(ok,fail){return Promise.resolve().then(()=>{
          if(head){
            assert.equal(table,'insight_notifications');heads.push(fields.member_id);
            // Include unrelated concurrent changes only in the legacy interactive totals.
            return {count:heads.length===1?1200:1211};
          }
          if(table==='insight_notification_profiles'&&method==='select'){
            return {data:fields.member_id?profile(fields.member_id):members.map(profile)};
          }
          if(table==="insight_public_articles"&&method==="select")return {data:[{article_key:"n1234",like_count:0,comment_count:0}]};
          if(table==='insight_notifications'&&method==='insert'){
            if(duplicate)return {error:{code:'23505'}};
            if(partial&&body.fingerprint.endsWith('|second'))return {error:{code:'40001'}};
            inserts.push(body);
          }
          if(table==='insight_notification_sync_runs')runs.push(body);
          if(table==='insight_public_comments'&&method==='upsert')return {data:[body]};
          return {data:[]};
        }).then(ok,fail)}
      };
      return q;
    }
  };
  const context={
    Deno:{env:{get:()=>''},serve:h=>handler=h},createClient:()=>client,Request,Response,Headers,URL,
    AbortController,setTimeout:(fn,delay)=>{if(delay<1000)fn()},clearTimeout:()=>{},
    console:{error:(...args)=>failures.push(args)},
    async fetch(url){
      const path=new URL(url).pathname;
      network.push(path);
      const user={key:'one',urlname:'reader'};
      let data;
      if(path.endsWith('/contents'))data={contents:[{key:'n1234',likeCount:3,commentCount:3}],isLastPage:true};
      else if(path.endsWith('/likes'))data={likes:[{user},...(partial?[{user:{...user,key:'second'}}]:[])]};
      else if(path.endsWith('/note_comments'))data={comments:[{key:'root',user},{key:'reply',parent_key:'root',user}]};
      else if(path.endsWith('/followers'))data={followers:[user,{...user,key:'other'}],isLastPage:true};
      else if(path.startsWith('/api/v2/creators/'))data={urlname:path.split('/').at(-1)};
      else throw Error('Unexpected path '+path);
      return Response.json({data});
    },
  };
  vm.runInNewContext(js,context);
  const run=async(action='cron-public-watch',secret='ok')=>{
    const r=await handler(new Request('https://example.invalid/',{method:'POST',
      headers:{'X-Cron-Secret':secret,'X-Owner-Token':'owner-test'},body:JSON.stringify({action})}));
    return {status:r.status,payload:await r.json()};
  };
  return {run,heads,inserts,batches,runs,failures,network};
}

test('cron keeps member totals separate, counts detail, summaries, replies and follower inserts without any HEAD', async()=>{
  const x=fixture({members:['owner','first','member']});
  const {status,payload}=await x.run();
  assert.equal(status,200);
  assert.deepEqual(payload.results.map(r=>r.newNotifications),[6,0,6]);
  assert.deepEqual(x.heads,[]);
  assert.deepEqual(x.failures,[]);
  assert.equal(x.runs.length,3);
  assert.equal(x.batches.length,3);
  for(const id of ['owner','member'])assert.deepEqual(x.inserts.filter(r=>r.member_id===id).map(r=>r.notification_type),['like','like','comment','reply','comment']);
  assert.equal(x.inserts.filter(r=>r.member_id==='first').length,0);
});
test('duplicate fingerprints and unchanged follower batches do not inflate the count', async()=>{
  const x=fixture({duplicate:true});
  const {payload}=await x.run();
  assert.equal(payload.results[0].newNotifications,0);
  assert.deepEqual(x.heads,[]);assert.deepEqual(x.failures,[]);
});
test('earlier successful inserts survive a later partial article failure', async()=>{
  const x=fixture({partial:true});
  const {payload}=await x.run();
  assert.equal(payload.results[0].newNotifications,5);
  assert.equal(x.inserts.length,4);
  assert.equal(x.failures.length,1);
  assert.equal(x.failures[0][0],'article likes scan');
  assert.deepEqual(x.heads,[]);
});
test('interactive watch-now preserves both existing exact counts', async()=>{
  const x=fixture();
  const {status,payload}=await x.run('watch-now');
  assert.equal(status,200);
  assert.deepEqual(x.heads,['owner','owner']);
  assert.equal(payload.newNotifications,11);
  assert.deepEqual(x.failures,[]);
});
test('paused and unauthorized cron requests cannot begin a scan', async()=>{
  for(const [maintenance,secret,status] of [[true,'ok',200],[false,'invalid',401],[false,'',401]]){
    const x=fixture({maintenance});
    const r=await x.run('cron-public-watch',secret);
    assert.equal(r.status,status);
    if(maintenance)assert.equal(r.payload.paused,true);
    assert.deepEqual([x.heads,x.inserts,x.runs,x.batches,x.network],[[],[],[],[],[]]);
  }
});
