import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
const get=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const server=get('supabase/functions/insight-owner-actions/index.ts');
const source=server.slice(server.indexOf('function deviceDeliveryTiming('),server.indexOf('async function snapshots('));
const {deviceDeliveryTiming}=await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(source+'\nexport {deviceDeliveryTiming};')).toString('base64'));
test('device times are kept separate from server acceptance and acknowledgement; invalid timestamps stay missing',()=>{
 const a=Date.UTC(2026,11,26,12,7,6),b=a+3000;
 const iso=x=>new Date(x).toISOString();
 assert.deepEqual(deviceDeliveryTiming(iso(a),iso(b),b+100),{deviceReceivedAt:iso(a),deviceResultAt:iso(b)});
 for(const args of [[null,iso(b),b],[iso(b),iso(a),b],[iso(a),iso(b+600000),b],[iso(a-2*86400000),iso(b),b]])assert.deepEqual(deviceDeliveryTiming(...args),{});
});
test('device timing is attached to the existing receipt and local diagnostic ring, not a new RPC',()=>{
 assert.match(server,/if\(finishedWrite&&result\)\s*\{[\s\S]*?deviceDeliveryTiming\(b\.observedAt,b\.noteResultAt\)/);
 assert.match(server,/finishedAt:j\.finished_at,\.\.\.\(j\.result\?\.deliveryTiming\|\|\{\}\)/);
 assert.match(get('src/owner-note-remote.ts'),/"finishedAt","deviceReceivedAt","deviceResultAt","noteConfirmedAt"/);
});

test('only expired running leases are claimable; timing never discloses lease or owner',async()=>{
 const projection=server.slice(server.indexOf('function view('),server.indexOf('function canonical('));
 const {view}=await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(projection+'\nexport {view};')).toString('base64'));
 const now=Date.now(),time=n=>new Date(now+n).toISOString();
 const row={id:'fixture',status:'running',created_at:time(-30000),expires_at:time(60000),lease_until:time(5000),lease_owner:'private',lease:'token'};
 const live=view(row);
 assert.equal(live.status,'running');
 assert.ok(live.recheckIn>0&&live.recheckIn<=5000);
 assert.deepEqual(view({...row,lease_until:time(-10)}),{id:'fixture',status:'queued'});
 assert.equal(view({...row,expires_at:time(-100)}).status,'failed');
 assert.equal(JSON.stringify(live).includes('private'),false);
 assert.equal(JSON.stringify(live).includes('token'),false);
});
