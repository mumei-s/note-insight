const {PGlite}=require('@electric-sql/pglite');
const fs=require('fs'),assert=require('node:assert/strict');
(async()=>{
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema insight_notification_internal; grant usage on schema insight_notification_internal to service_role;create table public.insight_notifications(id bigint primary key,member_id text,notification_type text,occurred_at timestamptz,captured_at timestamptz,raw_text text,actor_url text,actor_name text,target_url text,meta jsonb,fingerprint text,unique(member_id,fingerprint));grant select,insert,update,delete on public.insight_notifications to service_role;create table public.insight_notification_sync_runs(member_id text,inserted_count integer,received_count integer,source text);grant insert,select on public.insight_notification_sync_runs to service_role;`);
 const kind='magazine_article_added', rows=[];
 const legacy='a'.repeat(64);
 function row(id,member,k,cap,at,sig,actor='test',extra={}) {
   return [id,member,k,at,cap,extra.raw===undefined?'fixture notice':extra.raw,'https://note.com/'+actor,actor,'https://note.com/example/m/m123',JSON.stringify({source: 'note-notification-fixture',client_signature:sig,event_identity:'notice:'+id,...extra.meta}), extra.fp||'fp'+id];
 }
 for(let i=1;i<=510;i++){
   let cap=new Date(Date.UTC(2026,11,1,14,59)+i*60*60*1000).toISOString();
   let at=i%13===0?null:new Date(Date.parse(cap)-(i%7===0?1000*3600*48:0)).toISOString();
   rows.push(row(i,'owner',kind,cap,at,i===2||i===211?'split':i%17===0?null:'sig'+i,'actor'+(i%12),i===5?{fp:legacy}:i%31===0?{raw:''}:{}));
 }
 for(let i=1001;i<=1310;i++) {
   let cap=new Date(Date.UTC(2026,11,1,14,59)+(i-1000)*60*60*1000).toISOString();rows.push(row(i,'alias',kind,cap,cap,i===1001?'split':'sig'+i,'act'+i%10));
 }
 for(let i=2001;i<=2300;i++) {
   let cap='2026-12-15T15:00:00Z';rows.push(row(i,'edge',kind,cap,cap,'sig'+i,'edge'));
 }
 // Non-target notices, including multiple exact times, same signature, and own article.
 rows.push(row(3001,'owner','my_article_magazine_added','2026-12-02T12:00:00Z',null,'my','own'));
 rows.push(row(3002,'owner','like','2026-12-02T12:00:00Z',null,'liked','person'));
 rows.push(row(3003,'owner','comment','2026-12-02T12:00:00Z',null,'comment','person'));
 rows.push(row(3004,'owner','magazine_article_added',null,null,'nullcap','person'));
 rows.push(row(3005,'other',kind,'2026-12-02T12:00:00Z',null,'other','person'));
 // Tie at cutoff: newest id wins.
 rows[209][4]=rows[210][4];
 // Deliberate same-signature pair straddles 300-row cutoff; earliest id is baseline dedup winner.
 rows[209][9]=JSON.stringify({...JSON.parse(rows[209][9]),client_signature:'cutoff-same'});
 rows[210][9]=JSON.stringify({...JSON.parse(rows[210][9]),client_signature:'cutoff-same'});
 const vals=rows.map((r,i)=>'('+r.map((_,j)=>'$'+(i*r.length+j+1)).join(',')+')').join(',');
 await db.query('insert into insight_notifications values'+vals,rows.flat());
 await db.exec(fs.readFileSync(__dirname+'/baseline.sql','utf8'));
 const canon=x=>Object.fromEntries(Object.entries(x).map(([k,v])=>[k,v.map(JSON.stringify).sort()]));
 const ranges=[['2026-12-01','2026-12-05'],['2026-12-05','2026-12-09'],['2026-12-09','2026-12-13'],['2026-12-13','2026-12-17'],['2026-12-17','2026-12-21'],['2026-12-21','2026-12-25'],['2026-12-25','2026-12-29'],['2026-12-22','2026-12-29'],['2026-12-01','2026-12-29'],['2026-11-29','2026-12-29']];
 async function snapshot(){
  const out=[];
  for(const range of ranges)for(const members of [['owner'],['owner','alias'],['other'],['edge']]){
    const {rows}=await db.query('select public.insight_notification_analysis_part($1,$2,$3,$4) as result',[members,'example',...range]);out.push(canon(rows[0].result));
  }return out;
 }
 async function query(sql,args=[]){return (await db.query(sql,args)).rows}
 const boundaryWindow=['2026-12-09','2026-12-13'];
 const boundaryBefore=(await query('select public.insight_notification_analysis_part($1,$2,$3,$4) as result',[['owner'],'example',...boundaryWindow]))[0].result;
 const winnerRow=await query("select id from insight_notifications where member_id='owner' and meta->>'client_signature'='cutoff-same' order by captured_at desc,id asc limit 1");
 assert.equal(Number(winnerRow[0].id),210);
 const before=await snapshot(), expected=await query("select id from insight_notifications where member_id='owner' and notification_type='magazine_article_added' and captured_at is not null order by captured_at desc,id desc limit 300");
 await db.exec(fs.readFileSync(__dirname+'/candidate.sql','utf8'));
 assert.deepEqual(await snapshot(),before,'no archived rows');
 async function retire(member,limit){return Number((await query('select public.insight_retire_magazine_add_batch($1,$2) moved',[member,limit]))[0].moved)}
 await assert.rejects(()=>retire('owner',201),/INVALID_RETENTION_SCOPE/);
 await assert.rejects(()=>retire('',100),/INVALID_RETENTION_SCOPE/);
 assert.equal(await retire('owner',100),100);
 assert.deepEqual(await snapshot(),before,'first batch analysis equality');
 assert.equal(await retire('owner',200),110);
 assert.equal(await retire('owner',200),0);
 assert.equal(await retire('alias',200),10);
 assert.equal(await retire('edge',200),0);
 assert.deepEqual(await snapshot(),before,'finished analysis equality');
 assert.equal(Number((await query('select id from insight_notification_internal.magazine_add_retired where signature=\'cutoff-same\''))[0].id),210);
 assert.equal(Number((await query("select id from insight_notifications where meta->>'client_signature'='cutoff-same'"))[0].id),211);
 assert.deepEqual(canon((await query('select public.insight_notification_analysis_part($1,$2,$3,$4) as result',[['owner'],'example',...boundaryWindow]))[0].result),canon(boundaryBefore),'four-day boundary exact equality');
 assert.deepEqual(await query("select id from insight_notifications where member_id='owner' and notification_type='magazine_article_added' and captured_at is not null order by captured_at desc,id desc"),expected);
 assert.deepEqual((await query("select id from insight_notifications where id>=3001 order by id")).map(r=>Number(r.id)),[3001,3002,3003,3004,3005]);
 assert.equal(Number((await query('select count(*) c from insight_notification_internal.magazine_add_retired'))[0].c),220);
 // Three distinct replay identities. New unrelated, wrong member and wrong category are not suppressed.
 const cap='2026-12-29T00:00:00Z';
 const insert=async r=>(await query('insert into insight_notifications values('+r.map((_,i)=>'$'+(i+1)).join(',')+') returning id',r)).length;
 assert.equal(await insert(row(4001,'owner',kind,cap,cap,'changed','x',{fp:'fp1'})),0,'fingerprint replay');
 assert.equal(await insert(row(4002,'owner',kind,cap,cap,'sig3','x')),0,'client signature replay');
 assert.equal(await insert(row(4003,'owner',kind,cap,cap,'changed','x',{meta:{event_identity:'notice:4'}})),0,'native notice replay');
 assert.equal(await insert(row(4007,'owner',kind,cap,cap,null,'x',{meta:{_retention_fp_candidates:[legacy]}})),0,'legacy alternate fingerprint replay');
 assert.equal(await insert(row(4008,'owner',kind,cap,cap,'new-transient','x',{meta:{_retention_fp_candidates:['b'.repeat(64)]}})),1,'new event not suppressed');
 assert.deepEqual(await query("select meta ? '_retention_fp_candidates' as stored from insight_notifications where id=4008"),[{stored:false}]);
 assert.equal(await insert(row(4004,'owner','my_article_magazine_added',cap,cap,'sig3','x')),1,'untargeted type kept');
 assert.equal(await insert(row(4005,'other',kind,cap,cap,'sig3','x')),1,'other member kept');
 assert.equal(await insert(row(4006,'owner',kind,cap,cap,'new-signature','x')),1,'new target event kept');
 assert.equal(await retire('owner',100),2);
 assert.equal(Number((await query("select count(*) c from insight_notifications where member_id='owner' and notification_type='magazine_article_added' and captured_at is not null"))[0].c),300);
 await db.exec('set role anon');
 await assert.rejects(()=>query('select * from insight_notification_internal.magazine_add_retired'),/permission denied/);
 await assert.rejects(()=>retire('owner',100),/permission denied/);
 await db.exec('reset role; set role service_role');
 assert.equal(await retire('owner',100),0);
 await db.exec('reset role');
 const newTarget=row(4010,'owner',kind,cap,cap,'auto-1','x');
 assert.equal(await insert(newTarget),1);
 assert.equal((await query("select public.insight_magazine_retention_finalize('owner',1,1) result"))[0].result.retentionStatus,'disabled');
 assert.equal(Number((await query("select count(*) c from insight_notifications where member_id='owner' and notification_type='magazine_article_added' and captured_at is not null"))[0].c),301);
 await db.exec("insert into insight_notification_internal.magazine_add_retention_enabled values('owner')");
 await db.exec("set role service_role");
 assert.deepEqual((await query("select public.insight_magazine_retention_finalize('owner',1,1) result"))[0].result,{retired:1,retentionStatus:'processed'});
 await db.exec("reset role");
 assert.equal(Number((await query("select count(*) c from insight_notifications where member_id='owner' and notification_type='magazine_article_added' and captured_at is not null"))[0].c),300);
 assert.equal(Number((await query("select count(*) c from public.insight_notification_sync_runs"))[0].c),2);
 console.log('PASS: 120 metric comparisons (40 scope/window results × 3 stages); 300 cap, exact category/account, 220 retired, batch/restart, invalid limit, tie, null dates, three replay identities plus legacy alternate fingerprint, transient removal, other type/account, new event, permissions, disabled/active batch finalization. Synthetic PGlite only, not concurrency or live deployment.');
 await db.close();
})().catch(e=>{console.error(e);process.exit(1)});

