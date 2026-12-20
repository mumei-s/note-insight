import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';

const source=stripTypeScriptTypes(readFileSync('src/insight-view-lifecycle.ts','utf8').replace(/^export /gm,''));
const body=JSON.stringify({action:'likes',query:'検索用ひみつ'});
const payload=JSON.stringify({value:'💡データと個人名'});
function fixture(storage=new Map()) {
  let now=Date.parse('2026-12-20T14:59:59Z'), calls=0, reads=0;
  const localStorage={getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)};
  const fetch=async url=>{
    calls++;
    return {ok:true,status:200,headers:new Headers(url.endsWith('history')?{'content-length':'15'}:{}),
      text:async()=>{reads++; return payload}};
  };
  const h=vm.runInNewContext(source+'\n({fetchInsightResource,insightTraffic,recordInsightDelta})',{
    localStorage,Date:class extends Date{static now(){return now}},fetch,URL,AbortController,setTimeout,clearTimeout
  });
  const send=(endpoint='insight-member-history')=>h.fetchInsightResource('https://example.com/'+endpoint,{body,method:'POST',headers:{Authorization:'secret'}});
  return {...h,send,storage,advance:ms=>now+=ms,counts:()=>[calls,reads]};
}

test('one body read per API response, local UTF-8 counters only, no payload, URL or token',async()=>{
  const h=fixture();
  const r=await h.send();
  assert.equal((await r.json()).value,JSON.parse(payload).value);
  assert.equal(await r.text(),payload);
  await h.send('insight-dm-feed');
  h.recordInsightDelta(321);h.recordInsightDelta(-1);
  const report=h.insightTraffic(1);
  assert.equal(report.total.sent,2*Buffer.byteLength(body));
  assert.equal(report.total.received,2*Buffer.byteLength(payload));
  assert.equal(report.rows['スキ'].calls,1);
  assert.equal(report.rows.DM.calls,1);
  assert.equal(report.known,1);
  assert.equal(report.length,15);
  assert.equal(report.delta,320);
  assert.doesNotMatch(JSON.stringify([...h.storage]),/example|secret|個人名|検索用|insight-member-history/);
  assert.deepEqual(h.counts(),[2,2]);
});

test('today changes at midnight JST and the visible window excludes day eight',async()=>{
  const h=fixture();await h.send();
  assert.equal(fixture(h.storage).insightTraffic(1).total.calls,1);
  h.advance(1000);
  assert.equal(h.insightTraffic(1).total.calls,0);
  assert.equal(h.insightTraffic(7).total.calls,1);
  h.advance(6*86400000);await h.send();
  assert.equal(h.insightTraffic(7).total.calls,1);
  assert.equal(Object.keys(JSON.parse([...h.storage.values()][0])).length,1);
});

test('storage denial and quota cannot interrupt reads or diagnostics',async()=>{
  for(const storage of [{get(){throw Error('unavailable')}},{get(){return null},set(){throw Error('full')}}]){
    const h=fixture(storage);
    assert.equal(await (await h.send()).text(),payload);
    assert.equal(h.insightTraffic(1).total.calls,1);
    assert.equal(h.insightTraffic(1).volatile,true);
  }
});
