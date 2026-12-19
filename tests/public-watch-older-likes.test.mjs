import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';

const input=readFileSync(new URL('../supabase/functions/insight-notifications/index.ts',import.meta.url),'utf8').replace(/^import .*;\s*$/gm,'');
const api=stripTypeScriptTypes(input+'\nglobalThis.api={scanCatalog,pickActiveLikeKeys,refreshActiveOlderLikes,scanMember};',{mode:'strip'});
const now=Date.parse('2026-12-19T11:45:00Z');
function setup({cursor=0,last=20,likeError=null,recent=[],articleCounts=0}={}){
 const calls=[], inserts=[], batches=[], tableReads=[], profileWrites=[];
 function chain(table,action='read'){
  const filter={};
  const api={select:()=>api,eq:(k,v)=>(filter[k]=v,api),in:(k,v)=>(filter[k]=v,api),gte:()=>api,order:()=>api,limit:()=>api,maybeSingle:()=>api,
   then(resolve){
    tableReads.push([table,action,filter]);
    const profile={member_id:filter.member_id,note_urlname:'participant',verified_at:'2026-01-01',public_watch_initialized_at:'2026-01-01',watch_cursor:cursor};
    const articles=(Array.isArray(filter.article_key)?filter.article_key:[]).map(article_key=>({article_key,title:article_key,url:'https://note.com/participant/n/'+article_key,publish_at:'2026-06-22',like_count:0,comment_count:0}));
    resolve({data:table==='insight_notification_profiles'?profile:table==='insight_public_articles'?articles:table==='insight_public_likes'&&!filter.article_key?recent:[],error:null,count:0});
   }};
  return api;
 }
 const context=vm.createContext({URL,Response,AbortController,Date:class extends Date{static now(){return now}},clearTimeout(){},setTimeout(fn,ms){if(ms<1000)fn();return 0},console:{error(){}},
  batchUpsert:async(_db,t,rows)=>{batches.push([t,rows]);},rpcValue:async()=>0,quotaError:()=>false,checkedFetch(){},
  Deno:{env:{get:()=>''},serve(){}},
  createClient:()=>({from:t=>({...chain(t),update:v=>{profileWrites.push(v);return chain(t,'update')},upsert:async(v)=>{inserts.push([t,v]);return{error:likeError}},insert:async()=>({error:null})})}),
  fetch:async url=>{
   const u=new URL(url);calls.push(u);
   if(u.pathname.endsWith('/contents')){
    const p=Number(u.searchParams.get('page'));
    return Response.json({data:{contents:p<=last?[{key:'n'+p.toString(16),name:'Page '+p,publishAt:'2026-06-22',likeCount:articleCounts,commentCount:0}]:[],isLastPage:p>=last}});
   }
   if(u.pathname.endsWith('/likes'))return Response.json({data:{likes:[{user:{key:'reader',urlname:'reader'},created_at:'2026-12-19T11:40:00Z'},{user:{},created_at:'2026-12-19T11:40:00Z'},{user:{key:'reader'}}]}});
   if(u.pathname.endsWith('/followers'))return Response.json({data:{isLastPage:true,follows:[]}});
   return Response.json({data:{urlname:'participant',nickname:'Participant'}});
  }
 });
 vm.runInContext(api,context);
 return {api:context.api,calls,inserts,tableReads,batches,profileWrites};
}
const pages=r=>r.calls.filter(u=>u.pathname.endsWith('/contents')).map(u=>Number(u.searchParams.get('page')));
test('keeps pages one and two and advances by three older pages without gaps',async()=>{
 const r=setup();
 assert.equal((await r.api.scanCatalog('participant',0)).nextCursor,3);
 assert.equal((await r.api.scanCatalog('participant',3)).nextCursor,6);
 assert.deepEqual(pages(r),[1,2,3,4,5,1,2,6,7,8]);
 assert.ok(r.calls.every(u=>u.searchParams.get('disabled_pinned')==='true'));
});
test('the last old page ends the batch; short catalog does not make extra requests',async()=>{
 const r=setup({last:8});
 assert.equal((await r.api.scanCatalog('participant',5)).nextCursor,0);
 assert.deepEqual(pages(r),[1,2,8]);
 const short=setup({last:1});
 assert.equal((await short.api.scanCatalog('participant',22)).nextCursor,0);
 assert.deepEqual(pages(short),[1]);
});
test('recent older articles are sampled fairly with bounds and without duplicates',()=>{
 const {api}=setup();
 const rows=['n11','n11','n22','n33','n44','n55','bad'].map(article_key=>({article_key}));
 const picks=new Set();
 for(let i=0;i<3;i++){
  const keys=Array.from(api.pickActiveLikeKeys(rows,new Set(['n22']),i*900000));
  assert.equal(keys.length,2);
  for(const key of keys)picks.add(key);
 }
 assert.deepEqual([...picks].sort(),['n11','n33','n44','n55']);
});
test('same shared watcher recovers regular likes for owner and a participant without native bell',async()=>{
 for(const member of ['owner','participant']){
  const r=setup({recent:[{article_key:'nff'},{article_key:'nff'}]});
  const result=await r.api.scanMember(member);
  assert.equal(result.activeOlderChecked,1);
  assert.equal(r.inserts.length,1);
  assert.deepEqual(JSON.parse(JSON.stringify(r.inserts[0][1])),{member_id:member,article_key:'nff',liker_key:'reader',actor_name:'noteユーザー',actor_url:'https://note.com/reader',liked_at:'2026-12-19T11:40:00.000Z'});
  assert.ok(r.tableReads.every(([t,a])=>t!=='insight_notifications'||a==='read'));
 }
});
test('failed like writes do not mark the new counts as processed',async()=>{
 const r=setup({likeError:new Error('test database failure'),articleCounts:3});
 const result=await r.api.scanMember('participant');
 assert.equal(result.articles,5);
 const rows=r.batches.find(([t])=>t==='insight_public_articles')[1];
 assert.ok(rows.every(r=>r.like_count===0));
 assert.ok(r.profileWrites.some(r=>r.watch_cursor===3));
});
