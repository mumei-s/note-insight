const { readFile } = require('node:fs/promises');
const { PGlite } = require('@electric-sql/pglite');
const { build } = require('esbuild');

// Only the queue and its grants come from the migrations. The existing INSIGHT
// tables below provide a disposable, verified owner session for the browser.
async function openOwnerQueue() {
  const db = new PGlite();
  const session = '00000000-0000-4000-8000-000000000002';
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create table insight_access_applications(id uuid primary key,note_id text,status text,verified_at timestamptz,revoked_at timestamptz);
      create table insight_member_sessions(id uuid primary key,application_id uuid,expires_at timestamptz,revoked_at timestamptz);
      create table insight_magazine_cache(member_id text,payload jsonb,refreshed_at timestamptz);
      create table insight_relations(member_id text,direction text,active boolean,last_seen_at timestamptz,actor_url text);
      insert into insight_access_applications values ('00000000-0000-4000-8000-000000000001','ss_yr','active',now(),null);
      insert into insight_member_sessions values ('${session}','00000000-0000-4000-8000-000000000001',now()+interval '1 day',null);`);
    for (const file of [
      '20261202120000_insight_owner_action_sync.sql',
      '20261202133327_insight_owner_action_interactive_queue.sql',
      '20261202135244_insight_owner_action_write_slot.sql',
      '20261202212206_insight_owner_action_confirmed_membership.sql',
      '20261203004701_insight_owner_action_interactive_claim.sql'
    ]) await db.exec(await readFile('supabase/migrations/'+file, 'utf8'));
    const bundle = await build({entryPoints:['supabase/functions/insight-owner-actions/protocol.ts'],platform:'node',format:'esm',write:false});
    const protocol = await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
    async function row(sql, args) { return (await db.query(sql,args)).rows[0]; }
    return {
      close: () => db.close(),
      async enqueue(id, request) {
        await db.query('insert into insight_owner_action_jobs(id,session_id,request) values ($1,$2,$3)',[id,session,JSON.stringify(protocol.request(request))]);
      },
      async claim(writesOnly) {
        return (await row('select insight_owner_action_claim($1,$2) as job',['device',writesOnly])).job;
      },
      job: id => row('select id,request,status,result,lease from insight_owner_action_jobs where id=$1',[id]),
      async ack(body, request) {
        const seen = body.op === 'finish' && !body.error ? protocol.observation(request,body.result) : {result:null,items:{}};
        return (await row('select insight_owner_action_ack($1,$2,$3,$4,$5,$6,$7,$8) as accepted',[
          body.op,'device',body.id,body.lease,JSON.stringify(seen.result),body.error||null,JSON.stringify(seen.items),body.observedAt||new Date()
        ])).accepted;
      },
      async snapshot(key) {
        return (await row('select value from insight_owner_action_snapshots where key=$1',[key]))?.value;
      }
    };
  } catch(error) { await db.close(); throw error; }
}

module.exports = {openOwnerQueue};
