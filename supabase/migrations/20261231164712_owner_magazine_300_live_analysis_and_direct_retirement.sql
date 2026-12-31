SELECT pg_advisory_xact_lock(56261231);
DO $$ BEGIN IF EXISTS(SELECT 1 FROM insight_notification_internal.owner_magazine_retention WHERE retired_at IS NULL OR verified_at IS NULL OR eligible IS NOT TRUE OR archive_page IS NULL) THEN RAISE EXCEPTION 'pending or unsafe retirement'; END IF; END $$;
INSERT INTO insight_notification_internal.owner_magazine_retired_keys SELECT extensions.digest(fingerprint,'sha256'),CASE WHEN notice_identity ~ '^notice:[0-9]+$' THEN extensions.digest(notice_identity,'sha256') END,CASE WHEN dedup_key<>id::text THEN extensions.digest(dedup_key,'sha256') END FROM insight_notification_internal.owner_magazine_retention WHERE retired_at IS NOT NULL ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION insight_notification_internal.notification_analysis_inputs(p_member_ids text[], p_note_id text, p_start timestamp with time zone, p_end timestamp with time zone, p_simulate boolean DEFAULT false)
 RETURNS TABLE(id bigint, dedup_key text, captured_at timestamp with time zone, at timestamp with time zone, exact_time boolean, kind text, actor text, name text, url text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select n.id,coalesce(nullif(n.meta->>'client_signature',''),n.id::text) AS dedup_key,n.captured_at, coalesce(n.occurred_at,n.captured_at) as at,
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

$function$;
CREATE OR REPLACE FUNCTION insight_notification_internal.owner_magazine_replay_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 IF NEW.member_id='owner' AND NEW.notification_type='magazine_article_added' AND insight_notification_internal.owner_magazine_retention_candidate(NEW)
 AND EXISTS(SELECT 1 FROM insight_notification_internal.owner_magazine_retired_keys r WHERE r.fingerprint_hash=extensions.digest(NEW.fingerprint,'sha256') OR (NEW.meta->>'event_identity' ~ '^notice:[0-9]+$' AND r.notice_hash=extensions.digest(NEW.meta->>'event_identity','sha256')) OR (nullif(NEW.meta->>'client_signature','') IS NOT NULL AND r.signature_hash=extensions.digest(NEW.meta->>'client_signature','sha256'))) THEN RETURN NULL; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.insight_owner_magazine_retention_after_sync() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' SET statement_timeout TO '25s' AS $$
DECLARE cutoff_at timestamptz;cutoff_id bigint;deleted_count int;key_count int;
BEGIN
 IF NOT pg_try_advisory_xact_lock(56261231) THEN RETURN jsonb_build_object('ok',true,'busy',true); END IF;
 WITH newest AS MATERIALIZED (SELECT t.* FROM public.insight_notifications t WHERE member_id='owner' AND notification_type='magazine_article_added' ORDER BY coalesce(occurred_at,captured_at) DESC,id DESC LIMIT 1000)
 SELECT coalesce(occurred_at,captured_at),id INTO cutoff_at,cutoff_id FROM newest t WHERE insight_notification_internal.owner_magazine_retention_candidate(t) ORDER BY coalesce(occurred_at,captured_at) DESC,id DESC OFFSET 299 LIMIT 1;
 IF cutoff_id IS NULL THEN RETURN jsonb_build_object('ok',true,'deleted',0); END IF;
 WITH picked AS MATERIALIZED (SELECT n.id,n.fingerprint,n.meta->>'event_identity' notice_identity,n.meta->>'client_signature' signature FROM public.insight_notifications n WHERE n.member_id='owner' AND n.notification_type='magazine_article_added' AND (coalesce(n.occurred_at,n.captured_at),n.id)<(cutoff_at,cutoff_id) AND insight_notification_internal.owner_magazine_retention_candidate(n) ORDER BY coalesce(n.occurred_at,n.captured_at),n.id LIMIT 1000 FOR UPDATE OF n SKIP LOCKED),
 keys AS (INSERT INTO insight_notification_internal.owner_magazine_retired_keys(fingerprint_hash,notice_hash,signature_hash) SELECT extensions.digest(fingerprint,'sha256'),CASE WHEN notice_identity ~ '^notice:[0-9]+$' THEN extensions.digest(notice_identity,'sha256') END,CASE WHEN nullif(signature,'') IS NOT NULL THEN extensions.digest(signature,'sha256') END FROM picked ON CONFLICT(fingerprint_hash) DO UPDATE SET notice_hash=coalesce(EXCLUDED.notice_hash,owner_magazine_retired_keys.notice_hash),signature_hash=coalesce(EXCLUDED.signature_hash,owner_magazine_retired_keys.signature_hash) RETURNING fingerprint_hash),
 removed AS (DELETE FROM public.insight_notifications n USING picked p WHERE n.id=p.id AND n.member_id='owner' AND n.notification_type='magazine_article_added' RETURNING n.id)
 SELECT (SELECT count(*) FROM removed),(SELECT count(*) FROM keys) INTO deleted_count,key_count;
 IF deleted_count<>key_count THEN RAISE EXCEPTION 'retirement key mismatch';END IF;
 RETURN jsonb_build_object('ok',true,'deleted',deleted_count,'retired',jsonb_build_object('deleted',deleted_count));
END $$;