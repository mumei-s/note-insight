import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync,readdirSync} from 'node:fs';
import ts from 'typescript';
const root='supabase/functions/insight-notification-feed-final/index.ts';
test('Search routes through the scoped RPC even after jumping directly to the last page',async()=>{
 const source=readFileSync(root,'utf8').replace(/^import.*\n/,'');
 const calls=[];let callback,rpcError=null;
 const dbMock={from(table){assert.ok(['insight_member_sessions','insight_access_applications'].includes(table),'unexpected full-history read: '+table);const q={select(){return q},eq(){return q},async maybeSingle(){return {data:table==='insight_member_sessions'?{application_id:'owner-app',expires_at:'2099-01-01'}:{id:'owner-app',note_id:'ss_yr',status:'active'}}}};return q},async rpc(name,params){calls.push({name,params});return rpcError?{error:rpcError}:{data:{ok:true,rows:[{id:1}],total:1}}}};
 const sandbox=vm.createContext({createClient:()=>dbMock,Deno:{env:{get:()=>''},serve:f=>{callback=f}},Response,Request,URL,Date,Intl,Set,Map,crypto,TextEncoder,console:{error(){}}});
 vm.runInContext(ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,sandbox);
 const request=body=>callback(new Request('https://example.invalid',{method:'POST',headers:{'X-Insight-Token':'valid'},body:JSON.stringify(body)}));

 const response=await request({memberIds:['unrelated'],scope:'unrelated',query:' マガジン ',page:3,pageSize:100,kind:'magazine_join'});
 assert.equal(response.status,200);assert.equal(calls.length,1);
 assert.equal(calls[0].name,'insight_notification_search_page');
 assert.equal(calls[0].params.p_scope,'owner');
 assert.equal(calls[0].params.p_query,'マガジン');
 assert.equal(calls[0].params.p_page,3);
 await request({historySearch:true});
 assert.equal(calls[1].name,'insight_notification_search_page');
 assert.equal(calls[1].params.p_query,'');
 await request({});
 assert.equal(calls[2].name,'insight_notification_feed_page');
});
