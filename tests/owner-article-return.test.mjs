import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {runInNewContext} from 'node:vm';

const source=readFileSync('src/owner-note-status.ts','utf8');
const lamps=readFileSync('src/owner-note-lamps.ts','utf8');
const readerSource=stripTypeScriptTypes((lamps.slice(lamps.indexOf('export const savedKind'))+'\n'+source.slice(
  source.indexOf('export type OwnerStatus'),source.indexOf('export function useOwnerNoteStatus')
 )).replace(/^export /gm,''))+'\ngalleryReader';
const key='n0123456789ab', other='n0123456789ac';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const reply=liked=>({states:[{key,liked}]});

async function gallery(t) {
  let now=100000, lamps={}, visit=null;
  const reads=[], connected=[];
  const galleryReader=runInNewContext(readerSource,{
    AbortController,setTimeout,clearTimeout,
    Date:class extends Date { static now(){return now;} },
    ownerSessionActive:token=>token==='session',
    readSavedInsightView:kind=>({value:structuredClone(kind==='owner-gallery-visit'?visit:lamps)}),
    writeSavedInsightView:(kind,_scope,value)=>{
      if (kind==='owner-gallery-visit') visit=structuredClone(value);
      else lamps=structuredClone(value);
    },
  });
  const inline={states:[
    {key,liked:false,added:true,fresh:true},
    {key:other,liked:false,added:false,fresh:true},
  ]};
  const stale=async args=>{reads.push(args);return inline;};
  const device=(args,token,signal)=>new Promise(resolve=>{
    connected.push({args:structuredClone(args),token,signal,resolve});
  });
  const reader=galleryReader('session','',stale,stale,device);
  t.after(()=>reader.stop());
  reader.start();
  await reader.preparePage([key,other],new AbortController().signal,inline);
  reader.show(new Set([key,other]));
  await tick();
  assert.equal(reader.snapshot().articles[key].liked,false);
  assert.equal(connected.length,0);
  now+=100;
  return {reader,reads,connected,saved:()=>lamps[key],advance:()=>++now};
}

test('returning from note checks only that article once despite a fresh saved negative',async t=>{
  const {reader,reads,connected,saved}=await gallery(t);
  reader.checkReturnedLike(key);
  reader.checkReturnedLike(key);
  await tick();
  assert.equal(connected.length,1);
  assert.equal(connected[0].token,'session');
  assert.deepEqual(connected[0].args,{articles:[key],fields:['liked']});
  assert.notEqual(reader.snapshot().articles[key].liked,true);
  connected[0].resolve(reply(true));
  await tick();
  assert.deepEqual(structuredClone(reader.snapshot().articles),{
    [key]:{liked:true,added:true},[other]:{liked:false,added:false},
  });
  assert.equal(saved().liked.value,true);
  assert.equal(saved().added.value,true);
  assert.equal(reads.length,0);
  // A later visit is a new observation and may include a manual unlike.
  reader.checkReturnedLike(key);
  await tick();
  assert.equal(connected.length,2);
  connected[1].resolve(reply(false));
  await tick();
  assert.equal(reader.snapshot().articles[key].liked,false);
  assert.equal(saved().liked.value,false);
});

test('a queued device check confirms nothing until the matching status arrives',async t=>{
  const {reader,connected,advance,saved}=await gallery(t);
  const old=advance();
  advance();
  reader.checkReturnedLike(key);
  await tick();
  const requestedAt=advance();
  connected[0].resolve({waitingFor:[key]});
  await tick();
  reader.synchronized({action:'status',articles:[key],requestedAt:old,result:reply(true)});
  assert.notEqual(reader.snapshot().articles[key].liked,true);
  assert.equal(saved().liked.value,false);
  reader.synchronized({action:'status',articles:[key],requestedAt,result:reply(true)});
  assert.equal(reader.snapshot().articles[key].liked,true);
  assert.equal(saved().liked.value,true);
});

test('a late status job requested before returning cannot roll back the connected like',async t=>{
  const {reader,connected,advance,saved}=await gallery(t);
  const requestedAt=advance();
  advance();
  reader.checkReturnedLike(key);
  await tick();
  connected[0].resolve(reply(true));
  await tick();
  assert.equal(reader.snapshot().articles[key].liked,true);
  advance();
  reader.synchronized({action:'status',articles:[key],requestedAt,result:reply(false)});
  assert.equal(reader.snapshot().articles[key].liked,true);
  assert.equal(saved().liked.value,true);
});

test('a newer confirmed local unlike wins over a pending return check',async t=>{
  const {reader,connected,advance,saved}=await gallery(t);
  reader.checkReturnedLike(key);
  await tick();
  advance();
  reader.setArticle(key,{liked:false});
  advance();
  connected[0].resolve(reply(true));
  await tick();
  assert.equal(reader.snapshot().articles[key].liked,false);
  assert.equal(saved().liked.value,false);
});

test('closing the gallery cancels a return check and ignores its late result',async t=>{
  const {reader,connected,saved}=await gallery(t);
  reader.checkReturnedLike(key);
  await tick();
  reader.stop();
  assert.equal(connected[0].signal.aborted,true);
  connected[0].resolve(reply(true));
  await tick();
  assert.notEqual(reader.snapshot().articles[key].liked,true);
  assert.equal(saved().liked.value,false);
});

test('a count alone or an unrelated viewer flag never confirms a like, and a retry is a read',async t=>{
  const {reader,connected,saved}=await gallery(t);
  reader.checkReturnedLike(key);
  connected[0].resolve({states:[{key,likeCount:25},{key:other,liked:true}]});
  await tick();
  assert.equal(reader.snapshot().returnChecks[key],'retry');
  assert.equal(saved().liked.value,false);
  reader.checkReturnedLike(key);
  assert.deepEqual(connected[1].args,{articles:[key],fields:['liked']});
  connected[1].resolve({states:[{key,liked:true,likeCount:25}]});
  await tick();
  assert.equal(reader.snapshot().counts[key],25);
  assert.equal(reader.snapshot().returnChecks[key],undefined);
  assert.equal(saved().liked.value,true);
});

test('a new visit replaces an unfinished read, duplicate focus and earlier receipts do not',async t=>{
  const {reader,connected,reads,advance,saved}=await gallery(t);
  reader.visitArticle(key);
  const old=advance();
  assert.equal(reader.restoreVisit(),true);
  assert.equal(reader.restoreVisit(),false);
  assert.equal(connected.length,1);
  advance();
  reader.visitArticle(key);
  advance();
  assert.equal(reader.restoreVisit(),true);
  assert.equal(connected.length,2);
  assert.equal(connected[0].signal.aborted,true);
  connected[1].resolve(reply(true));
  await tick();
  connected[0].resolve(reply(false));
  await reader.nativeSaved(key,old);
  await tick();
  assert.equal(reader.snapshot().articles[key].liked,true);
  assert.equal(saved().liked.value,true);
  assert.deepEqual(reads,[]);
});

test('first paint after a reload compares each article clock and resolves a saved native hint once', async t=>{
  const now=1800000000000, reads=[], live=[];
  let lamps={
    [key]:{liked:{value:false,verified:true,at:now-2000,actionAt:now-3000,pendingAt:now-2100}},
    [other]:{liked:{value:true,verified:true,at:now-400000}},
  };
  const make=runInNewContext(readerSource,{
    AbortController,setTimeout,clearTimeout,
    Date:class extends Date {static now(){return now;}},
    ownerSessionActive:()=>true,
    readSavedInsightView:kind=>kind==='owner-gallery-lamps'?{value:structuredClone(lamps)}:null,
    writeSavedInsightView:(_kind,_scope,value)=>{lamps=structuredClone(value);},
    reconcileDeviceLike(){},
  });
  const saved=async args=>{reads.push(args);return {...reply(true),observedAt:now-2100};};
  const device=async args=>{live.push(args);return {};};
  const reader=make('session','',device,saved,device);
  t.after(()=>reader.stop());
  reader.start();
  await reader.preparePage([key,other],new AbortController().signal,{states:[
    {key,liked:false,fresh:true,observedAt:now-4000},
    {key:other,liked:false,fresh:false,observedAt:now-600000},
  ]});
  await tick();
  assert.equal(reader.snapshot().articles[key].liked,true);
  assert.equal(lamps[key].liked.pendingAt,undefined);
  assert.equal(reader.snapshot().articles[other].liked,true);
  assert.deepEqual(structuredClone(reads),[{articles:[key],fields:['liked']}]);
  assert.deepEqual(live,[]);
});

test('a legacy OFF cannot mask an actual like, and a later dated unlike wins on the first page', async t=>{
  const now=Date.now(), requests=[];
  let lamps={
    [key]:{liked:{value:false,at:now-10}},
    [other]:{liked:{value:true,at:now-900000,verified:true,actionAt:now-900000}},
  };
  const make=runInNewContext(readerSource,{
    AbortController,setTimeout,clearTimeout,ownerSessionActive:()=>true,
    readSavedInsightView:kind=>kind==='owner-gallery-lamps'?{value:structuredClone(lamps)}:null,
    writeSavedInsightView:(_kind,_scope,value)=>{lamps=structuredClone(value);},
  });
  const read=async args=>{requests.push(args);return {};};
  const reader=make('owner','',read,read,read);
  t.after(()=>reader.stop());
  reader.start();
  await reader.preparePage([key,other],new AbortController().signal,{states:[
    {key,liked:true,fresh:true,observedAt:now-2000},
    {key:other,liked:false,fresh:false,observedAt:now-600000},
  ]});
  assert.equal(reader.snapshot().articles[key].liked,true);
  assert.equal(reader.snapshot().articles[other].liked,false);
  assert.equal(lamps[key].liked.at,now-2000);
  assert.equal(lamps[other].liked.at,now-600000);
  assert.deepEqual(requests,[]);
});
