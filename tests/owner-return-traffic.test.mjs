import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source=readFileSync('src/member-insight-live-v2.tsx','utf8');
const start=source.indexOf('    const visible=()=>{\n      if(document.visibilityState!=="visible"||!autoSyncEnabledRef.current)return;');
const end=source.indexOf('\n    document.addEventListener("visibilitychange",visible)',start);
assert.ok(start>=0&&end>start);
const listener=ts.transpileModule(source.slice(start,end)+'\nthis.resume=visible;',{
  compilerOptions:{target:ts.ScriptTarget.ES2022}
}).outputText;

function fixture({scope='ss_yr',mode='normal',tab='likes',visible=true,enabled=true,manual=false,pending=false}={}){
 let now=61_000;
 const calls=[];
 const env={Date:{now:()=>now},document:{visibilityState:visible?'visible':'hidden'},navigation:{current:{mode,tab}},
  currentStoredInsightAccount:()=>({noteId:scope}),lastSavedCheck:{current:0},lastOwnerResumeSessionCheck:{current:0},
  autoSyncEnabledRef:{current:enabled},manualRefreshRunning:{current:manual},officialRequest:{current:{controller:pending?{}:null}},
  refreshSavedData:()=>calls.push('global'),loadOfficial:()=>calls.push('session')};
 vm.runInNewContext(listener,env);
 return{...env,calls,advance:ms=>{now+=ms}};
}

for(const [mode,tab] of [['normal','likes'],['notifications','notifications'],['comments','comments']]){
 test(`ss_yr ${tab}: shared event burst does not invalidate the panel's own delta check`,()=>{
  const h=fixture({mode,tab});
  h.resume();h.resume();h.resume();
  assert.deepEqual(h.calls,['session']);
  h.advance(60_000);h.resume();
  assert.deepEqual(h.calls,['session','session']);
  h.navigation.current={mode:'normal',tab:'articles'};h.resume();
  assert.deepEqual(h.calls,['session','session','global'],'a session-only check must not mark unrelated data as checked');
 });
}
test('other users and scenes without their own return check still refresh',()=>{
 for(const params of [{scope:'another_member'},{tab:'articles'},{mode:'social'},{mode:'analysis'}]){
  const h=fixture(params);h.resume();assert.deepEqual(h.calls,['global']);
 }
});
test('hidden, disabled, or already running work does not start another owner check',()=>{
 for(const params of [{visible:false},{enabled:false},{manual:true},{pending:true}]){
  const h=fixture(params);h.resume();assert.deepEqual(h.calls,[]);
 }
});
