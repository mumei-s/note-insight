import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import test from 'node:test';
const get=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const asset=get('public/insight-studio-capture-v1.js');
test('retired local observation capture does not read, write, call the network or register listeners',()=>{
  const fail=()=>{throw Error('retired observation touched a device/API');};
  for(const origin of ['https://note.com','https://mumei-s.github.io']){
    const location={origin,pathname:origin==='https://note.com'?'/':'/note-insight/'};
    runInNewContext(asset,{location,fetch:fail,GM:{getValue:fail,setValue:fail},window:{addEventListener:fail},document:{addEventListener:fail},MutationObserver:fail,setInterval:fail,setTimeout:fail});
  }
});
test('new installer no longer includes capture and article maker does not ask to sync device observations',()=>{
  assert.doesNotMatch(get('public/note-insight-notification-v3.user.js'),/insight-studio-capture-v1\.js/);
  const ui=get('src/algorithm-saved-studio.tsx');
  assert.doesNotMatch(ui,/insight-studio-request-observations|observeBridge|observationBridge|観測を保存/);
  assert.match(ui,/保存データ・研究の設定/);
  assert.match(ui,/includeComparison/);
});
test('retired backend ignores old capture payload and does not issue a delta write',async()=>{
 const {stripTypeScriptTypes}=await import('node:module');
 const source=get('supabase/functions/insight-algorithm-research/saved-studio.ts').replace('import {load} from "npm:cheerio@1.0.0/slim";','const load=()=>{throw Error("No network in test")};');
 const {savedStudio}=await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(source)).toString('base64'));
 const calls=[];
 const db={from(table){const q={};for(const method of ['select','eq','order','limit','in','or','like'])q[method]=()=>q;q.maybeSingle=()=>q;q.then=ok=>Promise.resolve({data:table==='insight_studio_observations'||table==='insight_notification_profiles'?null:[],error:null}).then(ok);return q;},
  rpc(name){calls.push(name);if(name==='insight_studio_participant_research')return Promise.resolve({data:null,error:null});throw Error('unexpected '+name);}};
 const result=await savedStudio(db,{account:'ss_yr',member:'owner'},{observations:[{kind:'home',at:new Date().toISOString(),positions:[{url:'https://note.com/ss_yr/n/n123456789abc'}]}]});
 assert.deepEqual(result.observationReceipt,{received:1,accepted:0,advanced:0,latestAt:null});
 assert.deepEqual(calls,['insight_studio_participant_research']);
});
