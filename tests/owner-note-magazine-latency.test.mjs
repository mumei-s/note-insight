import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../public/insight-owner-actions-runtime-v2.js',import.meta.url),'utf8');
const article='n123456789abc', keys=Array.from({length:159},(_,n)=>'m'+n.toString(16).padStart(12,'0')), target=keys.at(-1);
const picker='/api/v3/magazines/add_to_magazines', detail='/api/v3/notes/'+article;
const rows=keys.map(key=>({key,name:'保存済みの共同マガジン '+key,cover_image_url:'https://assets.st-note.com/'+key+'.jpg',owner:{urlname:'ss_yr'}}));
function fixture(options={}) {
  const calls=[], inside=new Set(options.initial || []),location=new URL(options.manager?'https://mumei-s.github.io/note-insight/':'https://note.com/notifications');
  const firstParty={addEventListener(){}};firstParty.top=firstParty.self=firstParty;
  let device, user='ss_yr';
  async function fetch(url,init) {
    const path=new URL(url).pathname,method=init.method;
    calls.push([method,path]);
    const status=options.status?.(path,method,inside) || 200;
    if(status!==200) return Response.json({error:'request rejected'},{status});
    if(path===picker && options.delayPicker) await new Promise(r=>setTimeout(r,options.delayPicker));
    if(path===detail && options.stallDetail) {
      await new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true}));
    }
    if(path===detail && options.delayDetail) await new Promise(r=>setTimeout(r,options.delayDetail));
    let data;
    if (path==='/api/v2/current_user') data={user:{urlname:user}};
    else if(path===picker) data={magazines:options.rows || rows,available_magazine_keys:options.available || keys,added_magazine_keys:[...inside]};
    else if(path===detail) data={key:article,...(options.detail ? options.detail(inside) : {belonging_magazine_keys:[...inside]})};
    else if(path==='/api/v3/magazines/'+target+'/notes' && method==='POST') {
      inside.add(target);
      if(options.ambiguous) throw new Error('lost response after commit');
      data={};
    } else if(path==='/api/v1/magazines/'+target+'/notes') {
      data={notes:options.recentNotes || []};
    } else if(path==='/api/v3/magazines/'+target+'/notes/'+article && method==='DELETE') {
      inside.delete(target);data={};
    } else if(path==='/api/v1/my/magazines') data={magazines:rows.map(r=>({...r,is_added:inside.has(r.key)}))};
    else assert.fail(path);
    return Response.json({data});
  }
  let managerAborts=0;
  const gm={xmlHttpRequest(q) {
    const controller=new AbortController();
    fetch(q.url,{method:q.method,signal:controller.signal}).then(async response=>q.onload({
      status:response.status,responseText:await response.text(),finalUrl:q.url
    }),q.onerror);
    return {abort(){ managerAborts++;controller.abort(); }};
  }};
  vm.runInNewContext(source+'\nInsightOwnerActions.install("notification");',{window:firstParty,location,document:{cookie:'',addEventListener(){}},
    localStorage:{getItem(key){return key==='mumei-insight-access-token'?'session':null;}},GM:gm,
    InsightOwnerDevice:{install(api){device=api;return {};}},URL,URLSearchParams,AbortController,Response,fetch,setTimeout,clearTimeout});
  const act=(q,ownedMagazines,reclaimed)=>device.act(q,async()=>{},async()=>{},ownedMagazines,reclaimed);
  return {inside,calls,get managerAborts(){return managerAborts;},account(id){user=id;},picker:(selected=article)=>act({action:'magazines',article:selected}),
    change:(added,ownedMagazines,reclaimed)=>act({action:'magazine-batch',article,changes:[{magazine:target,added}]},ownedMagazines,reclaimed)};
}
test('159-item cached picker authorizes the selection while fresh article evidence verifies the addition',async t=>{
  const h=fixture({initial:[target],delayPicker:120,delayDetail:6});
  await h.picker();h.inside.delete(target);h.calls.length=0;
  const result=await h.change(true);
  assert.equal(result.changes[0].verified,true);assert.equal(result.added,true);
  assert.equal(h.calls.filter(([,path])=>path===picker).length,0);
  assert.equal(h.calls.filter(([,path])=>path===detail).length,2);
  assert.equal(h.calls.filter(([method])=>method==='POST').length,1);
  assert.ok(Object.values(result.timings).every(ms=>Number.isFinite(ms)&&ms>=0));
  const cold=fixture({delayPicker:120,delayDetail:6,detail:()=>({})});
  const fallback=await cold.change(true);
  assert.equal(fallback.changes[0].verified,true);
  assert.equal(cold.calls.filter(([,path])=>path===picker).length,2);
  t.diagnostic('159-row fixture (picker 120 ms, article 6 ms), device phases in ms: cached positive '+JSON.stringify(result.timings)+'; uncached without article evidence '+JSON.stringify(fallback.timings));
});

test('a slow full article aborts the optional read and uses the ready picker once per phase',async t=>{
  for (const manager of [false,true]) {
    const h=fixture({stallDetail:true,manager});
    const catalog=await h.picker();
    assert.equal(catalog.complete,true);
    h.calls.length=0;
    const r=await h.change(true);
    assert.equal(r.changes[0].verified,true);
    assert.equal(h.calls.filter(([,p])=>p===detail).length,1);
    assert.equal(h.calls.filter(([,p])=>p===picker).length,2);
    assert.equal(h.calls.filter(([m])=>m==='POST').length,1);
    assert.ok(r.timings.preflightMs<3500,'the stalled optional read must not consume the 12s general timeout');
    assert.equal(h.managerAborts,manager?1:0);
    t.diagnostic('stalled '+(manager?'manager':'first-party')+' detail, immediate pickers: '+JSON.stringify(r.timings));
  }
});

test('a membership key with no visible magazine row cannot retire saved membership in missing rows',async()=>{
  const h=fixture({initial:['m999999999999']});
  const catalog=await h.picker();
  assert.equal(catalog.added,true);
  assert.equal(catalog.magazines.length,159);
  assert.equal(catalog.magazines.some(row=>row.added),false);
  assert.equal(catalog.complete,undefined);
});

test('a stale permission cache cannot produce a stale no-op; missing detail never confirms an actual removal',async()=>{
  const h=fixture({initial:[target],detail:()=>({belonging_magazine_keys:[]})});
  await h.picker();h.calls.length=0;
  const result=await h.change(false);
  assert.equal(result.changes[0].verified,true);
  assert.equal(h.calls.filter(([m])=>m==='DELETE').length,1);
  assert.equal(h.calls.filter(([,p])=>p===picker).length,2);
});

test('401, 403 and 429 on preflight deny the write; postwrite uncertainty never replays a committed mutation',async()=>{
  for(const status of [401,403,429]) {
    const h=fixture({status:p=>p===picker?status:0});
    await assert.rejects(h.change(true));assert.equal(h.calls.filter(([m])=>m==='POST').length,0);
    assert.equal(h.calls.filter(([,p])=>p==='/api/v1/my/magazines').length,0);
  }
  for(const status of [401,429]) {
    const h=fixture({ambiguous:true,status:(p,m,inside)=>inside.has(target)&&p===detail?status:0});
    const r=await h.change(true);assert.equal(r.changes[0].verified,false);
    assert.equal(h.calls.filter(([m])=>m==='POST').length,1);
    assert.equal(h.calls.filter(([,p])=>p===picker).length,1);
  }
  const h=fixture();
  await h.picker();h.account('another');h.calls.length=0;
  await assert.rejects(h.change(true));
  assert.equal(h.calls.filter(([m])=>m==='POST').length,0);
});

test('unbound transport failure is confirmed by current article membership with a single POST',async()=>{
  const h=fixture({ambiguous:true});const r=await h.change(true);
  assert.equal(r.changes[0].verified,true);
  assert.equal(h.calls.filter(([m])=>m==='POST').length,1);
  assert.equal(h.calls.filter(([,p])=>p===picker).length,1);
});

test('a cold worker adds to one server-confirmed owned magazine without downloading 159 unrelated rows',async t=>{
  for(const manager of [false,true]) {
    const h=fixture({manager,delayPicker:120,delayDetail:6});
    const r=await h.change(true,[target]);
    assert.equal(r.changes[0].verified,true);
    assert.equal(h.calls.filter(([,p])=>p===picker).length,0);
    assert.equal(h.calls.filter(([,p])=>p===detail).length,2);
    assert.equal(h.calls.filter(([m])=>m==='POST').length,1);
    const repeated=await h.change(true,[target]);
    assert.equal(repeated.changes[0].verified,true);
    assert.equal(h.calls.filter(([m])=>m==='POST').length,1);
    t.diagnostic('cold owned selection ('+(manager?'manager':'note')+') '+JSON.stringify(r.timings));
  }
});

test('permission on a different article never overrides a missing server grant, even for the owner',async()=>{
  const otherArticle='n000000000002';
  for(const owned of [true,false]) {
    const h=fixture({rows:rows.map(row=>({...row,owner:{urlname:owned?'ss_yr':'another'}}))});
    await h.picker(otherArticle);h.calls.length=0;
    assert.equal((await h.change(true)).changes[0].verified,true);
    assert.equal(h.calls.filter(([,p])=>p===picker).length,1);
  }
});

test('ownership alone never overrides an exact denial, a foreign login, or an unknown removal',async()=>{
  const denied=fixture({available:keys.slice(0,-1)});
  await denied.picker();denied.calls.length=0;
  const rejected=await denied.change(true,[target]);
  assert.equal(rejected.changes[0].verified,false);
  assert.equal(denied.calls.filter(([m])=>m==='POST').length,0);
  const wrong=fixture();wrong.account('another');
  await assert.rejects(wrong.change(true,[target]));
  assert.equal(wrong.calls.filter(([m])=>m==='POST').length,0);
  const removal=fixture({initial:[target]});
  assert.equal((await removal.change(false,[target])).changes[0].verified,true);
  assert.equal(removal.calls.filter(([,p])=>p===picker).length,2);
  const revoked=fixture({status:(_,method)=>method==='POST'?403:0});
  const r=await revoked.change(true,[target]);
  assert.equal(r.changes[0].verified,false);
  assert.equal(revoked.calls.filter(([m])=>m==='POST').length,1);
});

test('a selected magazine can confirm a committed POST when article membership is stale; other article keys cannot',async()=>{
  for (const key of [article,'n000000000002']) {
    const h=fixture({ambiguous:true,detail:()=>({belonging_magazine_keys:[]}),recentNotes:[{key}]});
    const r=await h.change(true,[target]);
    assert.equal(r.changes[0].verified,true);
    assert.equal(h.calls.filter(([m,p])=>m==='GET' && p==='/api/v1/magazines/'+target+'/notes').length,1);
    assert.equal(h.calls.filter(([,p])=>p===picker).length,key===article?0:1);
    assert.equal(h.calls.filter(([m])=>m==='POST').length,1);
  }
});


test('reclaimed batch verifies exact current membership even when detail omits an already-added target',async()=>{
  const h=fixture({initial:[target],detail:()=>({belonging_magazine_keys:[]})});
  const result=await h.change(true,[target],true);
  assert.equal(result.changes[0].verified,true);
  assert.equal(h.calls.filter(([,path])=>path===picker).length,1);
  assert.equal(h.calls.filter(([method])=>method==='POST').length,0);
});
test('reclaimed batch with confirmed absence makes exactly one selected mutation',async()=>{
  const h=fixture();
  const result=await h.change(true,[target],true);
  assert.equal(result.changes[0].verified,true);
  assert.equal(h.calls.filter(([method])=>method==='POST').length,1);
});
