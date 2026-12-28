-- PRODUCTION CANDIDATE; no backfill, retirement, or scheduled job auto-runs.
-- Exact scope authorized on 2026-12-28: magazine_article_added only.
create table if not exists insight_notification_internal.magazine_add_retired (
    id bigint primary key,
    member_id text not null,
    captured_at timestamptz not null,
    event_at timestamptz not null,
    exact_time boolean not null,
    eligible boolean not null,
    signature text,
    actor text,
    name text not null,
    url text not null,
    fingerprint text not null,
    notice_identity text
);
alter table insight_notification_internal.magazine_add_retired enable row level security;
revoke all on insight_notification_internal.magazine_add_retired from public,anon,authenticated;
grant select,insert on insight_notification_internal.magazine_add_retired to service_role;
create index if not exists mag_retired_member_capture on insight_notification_internal.magazine_add_retired(member_id,captured_at);
create index if not exists mag_retired_member_fingerprint on insight_notification_internal.magazine_add_retired(member_id,fingerprint);
create index if not exists mag_retired_member_signature on insight_notification_internal.magazine_add_retired(member_id,md5(signature)) where signature is not null;
create index if not exists mag_retired_member_notice on insight_notification_internal.magazine_add_retired(member_id,md5(notice_identity)) where notice_identity is not null;

-- A replay is suppressed only for this exact final category and same member.
-- No additional HTTP query. Use the existing ingest request and count the
-- null-returned INSERT as deduped, not as a new row.
create or replace function insight_notification_internal.magazine_add_skip_retired()
returns trigger language plpgsql volatile set search_path='' as $skip$
declare sig text := nullif(new.meta->>'client_signature','');
        notice text := case when new.meta->>'event_identity' like 'notice:%' then new.meta->>'event_identity' end;
        candidates text[] := array[new.fingerprint];
begin
 if new.notification_type is distinct from 'magazine_article_added' then
    if new.meta ? '_retention_fp_candidates' then new.meta := new.meta - '_retention_fp_candidates'; end if;
    return new;
 end if;
 -- The ingest service computes the up-to-three current/legacy fingerprints.
 -- Never store this transient lookup field.
 if jsonb_typeof(new.meta->'_retention_fp_candidates')='array' then
   candidates := candidates || array(select f from jsonb_array_elements_text(new.meta->'_retention_fp_candidates') f where f ~ '^[0-9a-f]{64}$' limit 3);
   new.meta := new.meta - '_retention_fp_candidates';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('insight-magazine-retention:'||new.member_id,0));
 if exists (
    select 1 from insight_notification_internal.magazine_add_retired r
    where r.member_id=new.member_id and (
      r.fingerprint=any(candidates) or
      (sig is not null and r.signature is not null and md5(r.signature)=md5(sig) and r.signature=sig) or
      (notice is not null and r.notice_identity is not null and md5(r.notice_identity)=md5(notice) and r.notice_identity=notice)
    )
 ) then return null; end if;
 return new;
end $skip$;
revoke all on function insight_notification_internal.magazine_add_skip_retired() from public,anon,authenticated;
grant execute on function insight_notification_internal.magazine_add_skip_retired() to service_role;
create trigger trg_zzzzzzz_magazine_add_skip_retired
before insert on public.insight_notifications
for each row execute function insight_notification_internal.magazine_add_skip_retired();

-- Manual/authorized, bounded retirement. Never schedules itself. Keep latest
-- 300 by captured_at then id, only for a single explicitly resolved member.
-- Atomically archive the exact projection then remove only returned IDs.
-- Skip rows locked by concurrent UPDATE; never block active ingestion.
create or replace function public.insight_retire_magazine_add_batch(p_member text,p_limit integer default 100)
returns integer language plpgsql volatile set search_path='' as $retire$
declare moved integer;
begin
 if p_member is null or p_member='' or p_limit is null or p_limit<1 or p_limit>200 then
    raise exception 'INVALID_RETENTION_SCOPE';
 end if;
 if not pg_try_advisory_xact_lock(hashtextextended('insight-magazine-retention:'||p_member,0)) then return 0; end if;
 with boundary as materialized (
   select captured_at,id from public.insight_notifications
   where member_id=p_member and notification_type='magazine_article_added' and captured_at is not null
   order by captured_at desc,id desc offset 299 limit 1
 ), batch as materialized (
   select n.* from public.insight_notifications n cross join boundary b
   where n.member_id=p_member and n.notification_type='magazine_article_added'
   and n.captured_at is not null and (n.captured_at,n.id)<(b.captured_at,b.id)
   order by n.captured_at asc,n.id asc limit p_limit for update of n skip locked
 ), archived as (
   insert into insight_notification_internal.magazine_add_retired(
       id,member_id,captured_at,event_at,exact_time,eligible,signature,actor,name,url,fingerprint,notice_identity)
   select n.id,n.member_id,n.captured_at,coalesce(n.occurred_at,n.captured_at),
     n.occurred_at is not null and coalesce(n.meta->>'time_estimated','false') not in ('true','1'),
     coalesce(n.meta->>'noise_reason','') <> 'non-notification-api-capture'
       and coalesce(n.meta->>'source','') like 'note-notification-%' and coalesce(n.raw_text,'') ~ '\S',
     nullif(n.meta->>'client_signature',''),
     coalesce(nullif(lower(regexp_replace(split_part(split_part(n.actor_url,'?',1),'#',1),'/$','')),''),
       lower(trim(regexp_replace(coalesce(n.actor_name,''),'\s+',' ','g')))),
     coalesce(nullif(trim(regexp_replace(n.actor_name,'\s+',' ','g')),''),'noteユーザー'),
     coalesce(n.actor_url,''),n.fingerprint,
     case when n.meta->>'event_identity' like 'notice:%' then n.meta->>'event_identity' end
   from batch n on conflict (id) do nothing returning id
 ), removed as (
   delete from public.insight_notifications n using archived a
   where n.id=a.id and n.member_id=p_member and n.notification_type='magazine_article_added'
   returning n.id
 )
 select count(*)::integer into moved from removed;
 return moved;
end $retire$;
revoke all on function public.insight_retire_magazine_add_batch(text,integer) from public,anon,authenticated;
grant execute on function public.insight_retire_magazine_add_batch(text,integer) to service_role;
-- Enable automatic cleanup only after the live cutover and validation.
-- One finalization RPC replaces the existing sync-run write, not an extra
-- per-notification request or a background poll.
create table if not exists insight_notification_internal.magazine_add_retention_enabled (
 member_id text primary key
);
alter table insight_notification_internal.magazine_add_retention_enabled enable row level security;
revoke all on insight_notification_internal.magazine_add_retention_enabled from public,anon,authenticated;
grant select on insight_notification_internal.magazine_add_retention_enabled to service_role;
create or replace function public.insight_magazine_retention_finalize(p_member text,p_inserted integer,p_received integer)
returns jsonb language plpgsql volatile set search_path='' as $finalize$
declare moved integer:=0; status text:='disabled';
begin
 if p_member is null or p_member='' then raise exception 'INVALID_RETENTION_SCOPE'; end if;
 insert into public.insight_notification_sync_runs(member_id,inserted_count,received_count,source)
 values (p_member,p_inserted,p_received,'browser-notification-stable-v3-confirmed');
 if exists (select 1 from insight_notification_internal.magazine_add_retention_enabled where member_id=p_member) then
   begin
      moved:=public.insight_retire_magazine_add_batch(p_member,200);
      status:='processed';
   exception when others then
      -- The nested subtransaction rolls back only retention. Do not repeat
      -- already-confirmed notification ingestion if maintenance is blocked.
      status:='deferred';
   end;
 end if;
 return jsonb_build_object('retired',moved,'retentionStatus',status);
end $finalize$;
revoke all on function public.insight_magazine_retention_finalize(text,integer,integer) from public,anon,authenticated;
grant execute on function public.insight_magazine_retention_finalize(text,integer,integer) to service_role;


create or replace function public.insight_notification_analysis_part(p_member_ids text[],p_note_id text,p_start timestamptz,p_end timestamptz)
returns jsonb language sql stable set search_path='' as $function$
with live_projection as materialized (
  select coalesce(nullif(n.meta->>'client_signature',''),n.id::text) as sig, n.captured_at,
    n.id, coalesce(n.occurred_at,n.captured_at) as at,
    n.occurred_at is not null and coalesce(n.meta->>'time_estimated','false') not in ('true','1') as exact_time,
    case when n.notification_type='other' and n.meta->>'kind'='qa_answer' then 'question_answer'
      when n.notification_type='membership_reaction' then 'membership_reaction_' ||
        case when n.target_url ~ '^https://note[.]com/[^/]+/membership' then
          case when lower(split_part(n.target_url,'/',4))=lower(p_note_id) then 'self' else 'joined' end else 'unknown' end
      when n.notification_type='reply' then 'reply_' ||
        case when n.target_url ~ '^https?://[^/]+/[^/]+/n/' then
          case when lower(split_part(n.target_url,'/',4))=lower(p_note_id) then 'self' else 'other' end else 'unknown' end
      else coalesce(nullif(n.notification_type,''),'other') end as kind,
    coalesce(nullif(lower(regexp_replace(split_part(split_part(n.actor_url,'?',1),'#',1),'/$','')),''),
      lower(trim(regexp_replace(coalesce(n.actor_name,''),'\s+',' ','g')))) as actor,
    coalesce(nullif(trim(regexp_replace(n.actor_name,'\s+',' ','g')),''),'noteユーザー') as name,
    coalesce(n.actor_url,'') as url
  from public.insight_notifications n
  where n.member_id=any(p_member_ids)
    and coalesce(n.meta->>'noise_reason','') <> 'non-notification-api-capture'
    and coalesce(n.notification_type,'other') <> 'capture_noise'
    and n.captured_at >= p_start and n.captured_at < p_end
    and n.meta->>'source' like 'note-notification-%'
    and coalesce(n.raw_text,'') ~ '\S'
), projection as materialized (
  select sig,captured_at,id,at,exact_time,kind,actor,name,url from live_projection
  union all
  select coalesce(signature,id::text),captured_at,id,event_at,exact_time,'magazine_article_added'::text,actor,name,url
  from insight_notification_internal.magazine_add_retired
  where member_id=any(p_member_ids) and captured_at >= p_start and captured_at < p_end and eligible
), eligible as materialized (
  select distinct on (sig) id,at,exact_time,kind,actor,name,url
  from projection order by sig,captured_at desc,id asc
), base as materialized (
 select *, (at at time zone 'Asia/Tokyo')::date as day,extract(hour from at at time zone 'Asia/Tokyo')::int as hour
 from eligible where at is not null
), kinds as (select day,kind,count(*)::int as n,count(*) filter(where exact_time)::int as exact from base group by 1,2),
actors as (select day,actor,count(*)::int as n,max(at) as last,(array_agg(name order by at desc,id))[1] as name,(array_agg(url order by at desc,id))[1] as url from base where actor<>'' group by 1,2),
hours as (select day,hour,count(*)::int as n from base group by 1,2)
select jsonb_build_object(
 'k',coalesce((select jsonb_agg(jsonb_build_array(day,kind,n,exact)) from kinds),'[]'::jsonb),
 'a',coalesce((select jsonb_agg(jsonb_build_array(day,actor,n,extract(epoch from last)*1000,name,url)) from actors),'[]'::jsonb),
 'h',coalesce((select jsonb_agg(jsonb_build_array(day,hour,n)) from hours),'[]'::jsonb)
)
$function$;
revoke all on function public.insight_notification_analysis_part(text[],text,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.insight_notification_analysis_part(text[],text,timestamptz,timestamptz) to service_role;

