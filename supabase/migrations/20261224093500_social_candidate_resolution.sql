-- Resolve archived window candidates on dated relationship-end evidence.
-- Preserve raw observations, known-positive restoration, and count-only drops.
-- A prior positive with no later verification remains a separate recheck queue.
create or replace view public.insight_relation_history_current as
 SELECT h.id,
    h.member_id,
    h.run_id,
    h.direction,
    h.event_type,
    h.person_key,
    h.actor_name,
    h.actor_url,
    h.actor_image_url,
    h.detected_at,
    h.change_count,
    h.evidence,
    h.identity_exact,
    h.source,
    h.evidence_window_start,
    COALESCE(p.relation, 'unknown'::text) AS current_relation,
    p.is_following AS current_is_following,
    p.is_follower AS current_is_follower,
    p.checked_at AS current_verified_at,
    p.following_verified_at AS current_following_verified_at,
    p.follower_verified_at AS current_follower_verified_at,
        CASE
            WHEN h.direction = 'followers'::text THEN p.follower_evidence
            ELSE p.following_evidence
        END AS current_evidence,
        CASE
            WHEN h.direction = 'followers'::text THEN p.is_follower
            ELSE p.is_following
        END AS current_direction_present,
        CASE
            WHEN h.direction = 'followers'::text THEN p.follower_verified_at
            ELSE p.following_verified_at
        END AS current_direction_verified_at,
    h.event_type = 'removed'::text AND h.identity_exact IS NOT TRUE AND h.person_key !~~ 'unknown:%'::text AND (COALESCE(
        CASE
            WHEN h.direction = 'followers'::text THEN p.is_follower IS TRUE
            ELSE p.is_following IS TRUE
        END, false) OR COALESCE(
        CASE
            WHEN h.direction = 'followers'::text THEN p.is_follower IS FALSE AND p.follower_verified_at >= h.detected_at
            ELSE p.is_following IS FALSE AND p.following_verified_at >= h.detected_at
        END, false)) AS candidate_resolved
   FROM insight_relation_history_rows h
     LEFT JOIN insight_social_current_people p ON p.member_id = h.member_id AND p.person_key = h.person_key;

CREATE OR REPLACE FUNCTION public.insight_social_history_summary(p_member text, p_direction text DEFAULT 'all'::text, p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_query text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with filtered as not materialized (
  select h.* from public.insight_relation_history_current h
  where h.member_id=p_member
    and (p_direction not in ('followers','followings') or h.direction=p_direction)
    and h.event_type='removed'
    and (p_from is null or h.detected_at>=p_from)
    and (p_to is null or h.detected_at<p_to)
    and (nullif(p_query,'') is null or h.actor_name ilike '%'||p_query||'%'
      or h.actor_url ilike '%'||p_query||'%')
 ), totals as (
  select coalesce(sum(greatest(change_count,0)) filter(where identity_exact is true),0) as confirmed,
    coalesce(sum(greatest(change_count,0)) filter(where person_key like 'unknown:%'),0) as unknown_count,
    count(distinct person_key) filter(where identity_exact is not true
      and person_key not like 'unknown:%' and candidate_resolved is not true) as unresolved,
    count(distinct person_key) filter(where candidate_resolved is true) as resolved,
    count(distinct person_key) filter(where identity_exact is not true and person_key not like 'unknown:%'
      and current_direction_present is true and current_direction_verified_at<detected_at) as recheck
  from filtered
 ), saved as (
  select count(distinct r.person_key) as n from public.insight_relations r
  where r.member_id=p_member
    and (p_direction not in ('followers','followings') or r.direction=p_direction)
    and (nullif(p_query,'') is null or r.actor_name ilike '%'||p_query||'%'
      or r.actor_url ilike '%'||p_query||'%')
 ), latest as (
  select distinct on(s.direction) s.direction,s.received_count,s.expected_count,s.complete,s.created_at
  from public.insight_relation_sync_runs s where s.member_id=p_member
    and (p_direction not in ('followers','followings') or s.direction=p_direction)
  order by s.direction,s.created_at desc,s.id desc
 )
 select jsonb_build_object(
  'confirmedRemoved',totals.confirmed,'unknownDecrease',totals.unknown_count,
  'unresolvedCandidates',totals.unresolved,'resolvedCandidates',totals.resolved,'recheckCandidates',totals.recheck,
  'savedPeople',saved.n,
  'coverage',coalesce((select jsonb_object_agg(direction,jsonb_build_object(
    'received',received_count,'expected',expected_count,'complete',complete,'at',created_at))
    from latest),'{}'::jsonb)
 ) from totals cross join saved;
$function$;
