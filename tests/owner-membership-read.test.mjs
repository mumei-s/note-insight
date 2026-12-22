import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const compile = async file => ts.transpileModule(await readFile(
  new URL('../supabase/functions/insight-owner-actions/' + file, import.meta.url), 'utf8'
), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const protocol = {};
runInNewContext(await compile('protocol.ts'), { exports: protocol });
const source = await compile('index.ts');
const article='naaaaaaaaaaaa', magazine='mbbbbbbbbbbbb', second='mcccccccccccc';
const now=1800000000000, since=now-4000, iso=at=>new Date(at).toISOString();
const pair='member/'+article+'/'+magazine, picker='magazines/'+article;
const query={op:'membership',article,magazine,since};
const unknown={ok:true,article,magazine};
const saved=(key,value,at=now-2000)=>({key,value,observed_at:iso(at)});
const selection=(added,at)=>saved(picker,[{key:second,added:true},{key:magazine,added}],at);
const match=(added=true,observedAt=now-2000)=>({...unknown,added,observedAt});

function fixture({rows=[],responses=[],jobs=[]}={}) {
  let serve;
  const gets=[], reads=[], errors=[];
  const db={from(table){
    const call={table,eq:{}};
    const result=()=>{
      if(table==='insight_member_sessions')return [{id:'owner-session',application_id:'application'}];
      if(table==='insight_access_applications')return [{id:'application'}];
      if(table==='insight_owner_action_jobs')return jobs.filter(j=>!call.ids||call.ids.includes(j.id))
        .map(row=>call.select.includes('action:request->>action') ? {...row,request:undefined,action:row.request.action} : row);
      assert.equal(table,'insight_owner_action_snapshots');
      return rows.filter(r=>{
        if(call.eq.key && r.key!==call.eq.key || call.keys && !call.keys.includes(r.key))return false;
        if(call.prefix && !r.key.startsWith(call.prefix))return false;
        if(call.after && r.observed_at<call.after && !(call.includeProtected && r.confirmed_at))return false;
        if(call.contains && !r.value.some(m=>m.key===call.contains.key && m.added===call.contains.added))return false;
        return true;
      }).map(row=>Object.fromEntries(call.select.split(',').map(name=>[name,row[name]])));
    };
    return {
      select(v){call.select=v;reads.push(call);return this;},
      eq(k,v){call.eq[k]=v;return this;},gt(){return this;},is(){return this;},not(){return this;},
      in(k,values){call[k==='id'?'ids':'keys']=values;return this;},
      contains(field,v){assert.equal(field,'value');[call.contains]=JSON.parse(v);return this;},
      like(k,v){assert.equal(k,'key');call.prefix=v.slice(0,-1);return this;},
      or(filter){
        const parsed=/^observed_at\.gte\."([^"]+)",confirmed_at\.not\.is\.null$/.exec(filter);
        assert.ok(parsed);
        call.after=parsed[1];call.includeProtected=true;return this;
      },
      gte(k,v){assert.equal(k,'observed_at');call.after=v;return this;},order(){return this;},range(){return this;},
      async maybeSingle(){return {data:result()[0]??null};},
      then(resolve){resolve({data:result()});}
    };
  }};
  runInNewContext(source,{
    exports:{},crypto,TextEncoder,TextDecoder,Request,Response,AbortSignal,
    Date:class extends Date {static now(){return now;}},
    Deno:{env:{get:()=>'fixture'},serve(fn){serve=fn;}},
    require(name){
      if(name==='./protocol.ts')return protocol;
      if(name==='./wake.ts')return {ownerWake:()=>({})};
      if(name==='./push.ts')return {};
      assert.match(name,/^npm:@supabase\/supabase-js@/);
      return {createClient:()=>db};
    },
    async fetch(url,init){
      gets.push(url);
      if(init.method!=='GET'||init.credentials!=='omit'||init.redirect!=='error'||!init.signal||init.cache!=='no-store')
        errors.push('unexpected transport');
      const answer=responses[gets.length-1];
      if(answer instanceof Response)return answer;
      if(!answer)throw Error('no network allowed');
      return Response.json({data:answer});
    }
  });
  async function send(payload=query,authenticated=true,status=200){
    const response=await serve(new Request('https://fixture.test/function',{method:'POST',
      headers:authenticated?{'X-Insight-Token':'fixture'}:{},body:JSON.stringify(payload)}));
    const body=await response.json();
    assert.equal(response.status,status,JSON.stringify(body));
    assert.deepEqual(errors,[]);
    return body;
  }
  return {send,gets,reads};
}

test('membership requires the authenticated owner and a valid single pair and lower time bound',async()=>{
  const f=fixture();
  await f.send(query,false,401);
  for(const invalid of [{article:'../bad'},{magazine:second+'?'},{magazine:[magazine]},{since:0},{since:1.5},{since:'invalid'}])
    await f.send({...query,...invalid},true,400);
  assert.deepEqual(await f.send({...query,since:now+1}),unknown);
  assert.deepEqual(f.gets,[]);
  assert.ok(!f.reads.some(r=>r.table==='insight_owner_action_snapshots'));
});

test('the later article picker resolves one previously unconfirmed destination without reading the catalog',async()=>{
  const f=fixture({rows:[selection(true),saved('added/'+article,false)]});
  assert.deepEqual(await f.send(),match());
  const reads=f.reads.filter(r=>r.table==='insight_owner_action_snapshots');
  assert.deepEqual(reads.map(r=>r.eq.key).sort(),[pair,picker,picker].sort());
  for(const call of reads.filter(r=>r.eq.key===picker)) {
    assert.equal(call.select,'observed_at');
    assert.equal(call.contains.key,magazine);
    assert.equal(typeof call.contains.added,'boolean');
  }
  assert.deepEqual(f.gets,[]);
});

test('exact new membership and removal win, a protected old projection is not re-dated',async()=>{
  for(const [rows,expected] of [
    [[selection(false)],match(false)],
    [[saved(pair,true),selection(false,now-3000)],match()],
    [[saved(pair,false),selection(true,now-3000)],match(false)],
    [[saved(pair,false,now-3000),selection(true)],match()],
    [[{...saved(pair,true,since-1000),confirmed_at:iso(since-1000)},selection(true)],unknown],
    [[saved(pair,true,since-1),selection(false,since-1)],unknown],
    [[selection(true,now+100)],unknown]
  ]) {
    const f=fixture({rows});
    assert.deepEqual(await f.send(),expected);
    if(expected!==unknown)assert.deepEqual(f.gets,[]);
  }
});

test('a targeted GET can only confirm the exact addition, including an article no longer on the first page',async()=>{
  const pageUrl='https://note.com/api/v1/magazines/'+magazine+'/notes?page=1&limit=10';
  const detailUrl='https://note.com/api/v3/notes/'+article;
  const f=fixture({rows:[saved(pair,false,since-100)],responses:[{notes:[{note:{key:article}}]}]});
  assert.deepEqual(await f.send(),match(true,now));
  assert.deepEqual(f.gets,[pageUrl]);
  const g=fixture({responses:[{notes:[]},{note:{key:article,belongingMagazineKeys:[second,magazine]}}]});
  assert.deepEqual(await g.send(),match(true,now));
  assert.deepEqual(g.gets,[pageUrl,detailUrl]);
  const h=fixture({responses:[{notes:[]},{key:article,belonging_magazine_keys:[magazine]}]});
  assert.deepEqual(await h.send(),match(true,now));
});

test('unrelated records, missing rows, invalid data, blocked reads and private responses never establish OFF',async()=>{
  for(const responses of [
    [{notes:[{key:'ncccccccccccc'}]},{key:article,belonging_magazine_keys:[second]}],
    [{notes:[]},{key:'ncccccccccccc',belonging_magazine_keys:[magazine]}],
    [{notes:[{key:article}],magazine:{key:second}}],
    [{notes:[{key:article,note:{key:'ncccccccccccc'}}]},{key:article,note:{key:'ncccccccccccc'},belongingMagazineKeys:[magazine]}],
    [{notes:[]},{key:article,belongingMagazineKeys:[]}],
    [new Response(null,{status:429})], [new Response('x'.repeat(300000))], []
  ]) {
    const f=fixture({responses,rows:[saved('added/'+article,true),saved(picker,[{key:second,added:true}])]});
    assert.deepEqual(await f.send(),unknown);
    assert.ok(f.gets.length<=2);
    if(responses.length<2)assert.equal(f.gets.length,1);
  }
});

test('a regular saved picker and a newer per-destination override retain their distinct observation times',async()=>{
  const f=fixture({rows:[saved(pair,true,now-1000),selection(false)]});
  const {result}=await f.send({op:'read',request:{action:'magazines',article}});
  assert.equal(result.observedAt,now-2000);
  assert.deepEqual(result.magazines,[{key:second,added:true},{key:magazine,added:true,observedAt:now-1000}]);
  assert.deepEqual(f.gets,[]);
});

test('a later picker projecting a protected OFF cannot re-date it past a recovered ON',async()=>{
  const oldAt=now-3500, recoveredAt=now-3000, listAt=now-1000;
  const f=fixture({rows:[
    {...saved(pair,false,oldAt),confirmed_at:iso(oldAt)},
    saved('member/'+article+'/'+second,false,oldAt),
    selection(false,listAt)
  ]});
  const {result}=await f.send({op:'read',request:{action:'magazines',article}});
  assert.equal(result.observedAt,listAt);
  const [fresh,projected]=result.magazines;
  assert.deepEqual(fresh,{key:second,added:true});
  assert.deepEqual(projected,{key:magazine,added:false,observedAt:oldAt});
  assert.ok((projected.observedAt??result.observedAt)<recoveredAt);
  assert.equal(f.reads.filter(r=>r.table==='insight_owner_action_snapshots').length,2);
  assert.deepEqual(f.gets,[]);
});

test('a delayed batch gets its completion time while a read keeps its claim time separate from completion',async()=>{
  const timing={acceptedAt:iso(now-3000),firstClaimedAt:iso(now-2000),lastClaimedAt:iso(now-1500),finishedAt:iso(now-1000)};
  const jobs=['magazines','magazine-batch'].map((action,i)=>({
    id:'00000000-0000-0000-0000-00000000000'+i,request:{action},status:'done',
    result:i?{changes:[{magazine,added:true,verified:true},{magazine:second,added:true,verified:false}]}:{magazines:[]},
    created_at:timing.acceptedAt,first_claimed_at:timing.firstClaimedAt,last_claimed_at:timing.lastClaimedAt,finished_at:timing.finishedAt
  }));
  const f=fixture({jobs});
  const reply=await f.send({op:'jobs',ids:jobs.map(j=>j.id)});
  for (const [i,job] of reply.jobs.entries()) {
    assert.deepEqual(job.timing,timing);
    assert.deepEqual(job.result,i?{...jobs[i].result,observedAt:now-1000}:jobs[i].result);
    assert.ok(!('request' in job));
  }
  const single=await f.send({op:'job',id:jobs[0].id});
  assert.deepEqual(single.timing,timing);
  assert.deepEqual(single.result,jobs[0].result);
});
