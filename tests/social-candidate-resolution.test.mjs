import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {PGlite} from "@electric-sql/pglite";
const migration=readFileSync("supabase/migrations/20261224093500_social_candidate_resolution.sql","utf8");
test("前後の保存人物の確認済み関係終了を未確認に重複計上しない",async()=>{
 const db=new PGlite();
 try{
 await db.exec(`
 create table insight_relation_history_rows(id text, member_id text,run_id bigint,direction text,event_type text,person_key text,actor_name text,actor_url text,actor_image_url text,detected_at timestamptz,change_count integer,evidence text,identity_exact boolean,source text,evidence_window_start timestamptz);
 create table insight_social_current_people(member_id text,person_key text,relation text,is_following boolean,is_follower boolean,checked_at timestamptz,following_verified_at timestamptz,follower_verified_at timestamptz,following_evidence text,follower_evidence text);
 create table insight_relations(member_id text,person_key text,direction text,actor_name text,actor_url text);
 create table insight_relation_sync_runs(member_id text,id bigint,direction text,received_count integer,expected_count integer,complete boolean,created_at timestamptz);
 insert into insight_relation_history_rows(id,member_id,direction,event_type,person_key,actor_name,detected_at,change_count,evidence,identity_exact,source)
 select k,'owner','followers','removed',k,k,'2026-12-20',case when k='unknown:1' then 3 else 0 end,'window_candidate',false,'relation_event'
 from unnest(array['negative','stale-negative','positive','stale-positive','missing','unknown:1']) k;
 insert into insight_relation_history_rows(id,member_id,direction,event_type,person_key,actor_name,detected_at,change_count,evidence,identity_exact,source) values
 ('verified:negative','owner','followers','removed','negative','negative','2026-12-21',1,'authenticated_relationship',true,'authenticated_history'),
 ('second-negative','owner','followers','removed','negative','negative','2026-12-19',0,'window_candidate',false,'relation_event'),
 ('foreign-negative','other','followers','removed','stale-negative','foreign','2026-12-20',0,'window_candidate',false,'relation_event'),
 ('followings-negative','owner','followings','removed','following-loss','following-loss','2026-12-20',0,'window_candidate',false,'relation_event');
 insert into insight_social_current_people(member_id,person_key,relation,is_following,is_follower,checked_at,following_verified_at,follower_verified_at) values
 ('owner','negative','following_only',true,false,'2026-12-21','2026-12-21','2026-12-21'),
 ('owner','stale-negative','following_only',true,false,'2026-12-19','2026-12-19','2026-12-19'),
 ('owner','positive','mutual',true,true,'2026-12-21','2026-12-21','2026-12-21'),
 ('owner','stale-positive','mutual',true,true,'2026-12-19','2026-12-19','2026-12-19'),
 ('other','stale-negative','none',false,false,'2026-12-21','2026-12-21','2026-12-21'),
 ('owner','following-loss','follower_only',false,true,'2026-12-21','2026-12-21','2026-12-19');
 `);
 await db.exec(migration);await db.exec(migration);
 const rows=(await db.query("select id,candidate_resolved from insight_relation_history_current where member_id='owner'")).rows;
 const resolved=new Map(rows.map(r=>[r.id,r.candidate_resolved]));
 for(const k of ['negative','second-negative','positive','stale-positive','followings-negative'])assert.equal(resolved.get(k),true,k);
 for(const k of ['stale-negative','missing','unknown:1','verified:negative'])assert.equal(resolved.get(k),false,k);
 const summary=(await db.query("select public.insight_social_history_summary('owner','followers') as s")).rows[0].s;
 assert.equal(summary.confirmedRemoved,1);assert.equal(summary.unknownDecrease,3);assert.equal(summary.unresolvedCandidates,2);assert.equal(summary.resolvedCandidates,3);assert.equal(summary.recheckCandidates,1);
 const other=(await db.query("select public.insight_social_history_summary('other','followers') as s")).rows[0].s;
 assert.equal(other.unresolvedCandidates,0);assert.equal(other.resolvedCandidates,1);
 assert.equal((await db.query("select count(*)::int as n from insight_relation_history_rows")).rows[0].n,10,"all original observations remain intact");
 }finally{await db.close()}
});
test("過去の照合結果で確認済みの減は重複表示の説明と再照合待ち件数を区別する",()=>{
 const ui=readFileSync("src/member-insight-social-v2.tsx","utf8");
 assert.match(ui,/r\.current_direction_present===false\?"一覧の取得範囲外の記録です。その後の照合で関係終了を確認済み/);
 assert.match(ui,/旧確認・再照合待ち/);
});
