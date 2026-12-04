import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
const source=readFileSync(new URL('../supabase/functions/insight-notification-feed-final/index.ts',import.meta.url),'utf8');
const row={id:49208,member_id:'owner',notification_type:'magazine_article_added',actor_name:'Fixture',actor_url:'https://note.com/fixture_actor',raw_text:'Fixture added an item',meta:{event_identity:'notice:9208'}};
const month='2026-10',archive={month,page:86};
function fixture(){
  const state={rpc:[],liveReads:0,writes:0,completions:new Map(),favorites:new Map(),archiveRow:row};
  const db={
   rpc:async(name,args)=>{state.rpc.push({name,args}); if(name==='insight_magazine_archive_months')return {data:[{month,total:8535}]};
     return {data:args?.p_month===month+'-01'&&args.p_page===86?[state.archiveRow,...Array.from({length:34},(_,i)=>({...row,id:90000+i,meta:{event_identity:'notice:'+(10000+i)}}))]:[]};},
   from(table){
    let eq={},ins={},op='select',data;
    const rows=()=>table==='insight_manual_completions'?state.completions:state.favorites;
    const chain={
     select:()=>chain,eq:(k,v)=>(eq[k]=v,chain),in:(k,v)=>(ins[k]=v,chain),or:()=>chain,
     match:(v)=>(Object.assign(eq,v),chain),
     upsert:(v)=>(op='upsert',data=v,chain),delete:()=>(op='delete',chain),
     async maybeSingle(){
      if(table==='insight_member_sessions')return {data:{application_id:state.as??'owner-app',expires_at:'2100-01-01'}};
      if(table==='insight_access_applications')return {data:{id:eq.id,status:'active',note_id:eq.id==='owner-app'?'ss_yr':'other'}};
      assert.equal(table,'insight_notifications');state.liveReads++;return {data:null};
     },
     then(resolve,reject){
      return Promise.resolve().then(()=>{
       const dbRows=rows(),k=table==='insight_manual_completions'?'item_key':'creator_key';
       const match=r=>Object.entries(eq).every(([key,v])=>r[key]===v)&&Object.entries(ins).every(([key,vs])=>vs.includes(r[key]));
       if(op==='upsert'){state.writes++;dbRows.set(data[k],data);}
       if(op==='delete'){state.writes++;for(const [k,r] of dbRows)if(match(r))dbRows.delete(k);}
       return {data:[...dbRows.values()].filter(match)};
      }).then(resolve,reject);
     }
    };return chain;
   }
  };
  let handler;
  runInNewContext(ts.transpileModule(source.replace(/^import[^\n]+\n/,''),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,{Deno:{env:{get:()=>''},serve:h=>handler=h},createClient:()=>db,Response,URL,Date,crypto,TextEncoder,console:{error:()=>{}}});
  const post=async body=>{const r=await handler(new Request('https://test.invalid',{method:'POST',headers:{'X-Insight-Token':'fixture'},body:JSON.stringify(body)}));return {status:r.status,body:await r.json()}};
  return {state,post};
}
test('archive-only final page reads, both controls persist, and both can be reverted',async()=>{
 const {post,state}=fixture();
 const read=async()=>(await post({action:'archive_page',...archive})).body;
 const before=await read();
 assert.equal(before.total,8535);assert.equal(before.rows.length,35);
 assert.equal(before.rows[0].confirmed,false);assert.equal(before.rows[0].favorite,false);
 assert.equal((await post({action:'completion',id:row.id,archive,completed:true})).status,200);
 assert.equal((await post({action:'favorite_toggle',id:row.id,archive,favorite:true})).status,200);
 assert.equal(state.completions.get('notice:9208').creator_urlname,'ss_yr');
 assert.equal(state.favorites.get('fixture_actor').member_id,'owner');
 const saved=(await read()).rows[0]; assert.equal(saved.confirmed,true);assert.equal(saved.favorite,true);
 assert.equal((await post({action:'completion',id:row.id,archive,completed:false})).status,200);
 assert.equal((await post({action:'favorite_toggle',id:row.id,archive,favorite:false})).status,200);
 const reverted=(await read()).rows[0];assert.equal(reverted.confirmed,false);assert.equal(reverted.favorite,false);
 assert.equal(state.liveReads,0);assert.equal(state.writes,4);
});
test('write scope is authenticated, page-bound, type-bound, and no-context remains live-only',async()=>{
 const {post,state}=fixture(),action={action:'completion',id:row.id,completed:true};
 state.as='non-owner';assert.equal((await post({...action,archive})).status,403);assert.equal(state.rpc.length,0);
 state.as='owner-app';
 assert.equal((await post({...action,archive:{month:'2026-13',page:86}})).status,400);
 assert.equal((await post({...action,archive:{month,page:85}})).status,404);
 assert.equal((await post({...action,id:8888,archive})).status,404);
 state.archiveRow={...row,notification_type:'my_article_magazine_added'};
 assert.equal((await post({...action,archive})).status,400);
 state.archiveRow={...row,member_id:'other'};
 assert.equal((await post({...action,archive})).status,400);
 assert.equal((await post(action)).status,404);assert.equal(state.liveReads,1);
 assert.equal(state.writes,0);
});
