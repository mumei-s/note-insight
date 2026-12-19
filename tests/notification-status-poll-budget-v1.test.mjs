import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync('public/note-insight-notification-status-bridge-v1.js','utf8');
const screen=readFileSync('src/member-insight-notifications-final.tsx','utf8');
test('status bridge never reads the entire saved-notification array for each poll',async()=>{
 const records=[],posted=[],storage=new Map(),CHECK='mumei_insight_notification_checkpoint_v2922:tester',SAVED='mumei_insight_notification_saved_v2919:tester';
 storage.set(CHECK,{lastSaveAt:100});
 storage.set(SAVED,Array.from({length:15000},(_,i)=>i));
 const win={postMessage:v=>posted.push(v)};
 const ctx={window:win,location:{hostname:'mumei-s.github.io',origin:'https://mumei-s.github.io'},addEventListener(){},GM:{getValue:async(k,fallback)=>{records.push(k);return storage.has(k)?storage.get(k):fallback}}};
 vm.runInNewContext(source,ctx);
 await Promise.all(Array.from({length:9},()=>win.__mumeiNotificationStatusBridgeV1.send('tester')));
 assert.equal(posted.at(-1).status.savedTotal,15000);
 assert.equal(records.filter(k=>k===SAVED).length,1,'concurrent or repeated reads must share/cached legacy array');
 await win.__mumeiNotificationStatusBridgeV1.send('tester');
 assert.equal(records.filter(k=>k===SAVED).length,1);
 storage.set(CHECK,{lastSaveAt:200,savedCount:15321,lastRunAt:200});
 await win.__mumeiNotificationStatusBridgeV1.send('tester');
 assert.equal(posted.at(-1).status.savedTotal,15321);
 assert.equal(records.filter(k=>k===SAVED).length,1,'a confirmed saved count avoids the large array');
 storage.set(CHECK,{lastSaveAt:300});
 await win.__mumeiNotificationStatusBridgeV1.send('tester');
 assert.equal(records.filter(k=>k===SAVED).length,2,'legacy count is rechecked only after a genuine save');
});
test('notification scene is bounded and empty recents avoid costly board work',()=>{
 assert.doesNotMatch(screen,/window\.setInterval\(refresh,30000\)/);
 assert.doesNotMatch(screen,/\},600000\)/);
 assert.doesNotMatch(screen,/window\.setInterval\(ask,6000\)/);
 // A valid empty response can advance the saved cursor, but must exit before board work.
 const emptyGuard=screen.match(/if\(!serverIncoming\.length\)\{([^\n]*)\}/);
 assert.ok(emptyGuard);
 assert.match(emptyGuard[1],/^recentRequest\.current\.checkpoint=saveRecentCheckpoint\([^\n]*,\[\]\);setCheckedAt\(new Date\(\)\);return$/);
 assert.ok(screen.indexOf(emptyGuard[0])<screen.indexOf("rememberPersonalFresh(serverIncoming"));
 assert.match(screen,/signature!==lastReaderStatusSignature\.current/);
 assert.match(screen,/next\?\.lastRunComplete\|\|Date\.now\(\)-lastReaderRefreshAt\.current>=30000/);
});
test('owner dashboard reads existing enabled groups locally without exposing settings to other routes or accounts',async()=>{
 const posted=[],subscriptions=new Map();
 const values=new Map([
  ['mumei_insight_magazine_filter_enabled_v3:ss_yr',true],
  ['mumei_insight_notification_groups_v1:ss_yr',[{ids:['hidden']},{enabled:false,ids:['allowed']}]],
  ['mumei_insight_magazine_mute_profiles_v5:ss_yr',[{id:'hidden',name:'表示名',image:'not serialized'},{id:'allowed',name:'対象外'}]]
 ]);
 let receive;
 const location={hostname:'mumei-s.github.io',origin:'https://mumei-s.github.io',pathname:'/note-insight/',hash:'#dashboard'};
 const win={postMessage:v=>posted.push(JSON.parse(JSON.stringify(v)))};
 const ctx={window:win,location,addEventListener(_,fn){receive=fn},GM:{getValue:async(k,fallback)=>values.has(k)?values.get(k):fallback,addValueChangeListener(k,fn){subscriptions.set(k,fn);return k}}};
 vm.runInNewContext(source,ctx);
 const read=async(noteId,ownerInbox)=>{receive({origin:location.origin,data:{source:'mumei-notification-status-ui-v1',type:'read',noteId,ownerInbox}});await win.__mumeiNotificationStatusBridgeV1.send(noteId);return posted.at(-1)};
 assert.equal((await read('tester',true)).ownerInboxFilter,undefined);
 location.hash='#other';
 assert.equal((await read('ss_yr',true)).ownerInboxFilter,undefined);
 location.hash='#dashboard';
 assert.deepEqual((await read('ss_yr',true)).ownerInboxFilter,{enabled:true,ids:['hidden'],names:{hidden:'表示名'}});
 assert.equal((await read('tester',true)).ownerInboxFilter,undefined);
 values.set('mumei_insight_magazine_filter_enabled_v3:ss_yr',false);
 subscriptions.get('mumei_insight_magazine_filter_enabled_v3:ss_yr')();
 assert.equal((await win.__mumeiNotificationStatusBridgeV1.send('ss_yr'),posted.at(-1)).ownerInboxFilter.enabled,false);
});
