CREATE OR REPLACE FUNCTION insight_notification_internal.owner_magazine_retention_enqueue(p_limit integer DEFAULT 100000)
RETURNS integer LANGUAGE plpgsql SET search_path='' AS $f$
DECLARE n integer;
BEGIN
 IF p_limit NOT BETWEEN 1 AND 100000 THEN RAISE EXCEPTION 'INVALID_LIMIT'; END IF;
 WITH newest AS MATERIALIZED (
 SELECT t.* FROM public.insight_notifications t WHERE member_id='owner' AND notification_type='magazine_article_added'
 ORDER BY coalesce(occurred_at,captured_at) DESC,id DESC LIMIT 1000
 ), boundary AS MATERIALIZED (
 SELECT coalesce(occurred_at,captured_at) at,id FROM newest t WHERE insight_notification_internal.owner_magazine_retention_candidate(t)
 ORDER BY coalesce(occurred_at,captured_at) DESC,id DESC OFFSET 299 LIMIT 1
 ), eligible AS MATERIALIZED (
 SELECT t.* FROM public.insight_notifications t CROSS JOIN boundary b
 WHERE t.member_id='owner' AND t.notification_type='magazine_article_added'
 AND (coalesce(t.occurred_at,t.captured_at),t.id)<(b.at,b.id)
 AND insight_notification_internal.owner_magazine_retention_candidate(t)
 AND NOT EXISTS(SELECT 1 FROM insight_notification_internal.owner_magazine_retention r WHERE r.id=t.id)
 ORDER BY t.id LIMIT p_limit
 )
 INSERT INTO insight_notification_internal.owner_magazine_retention(id,fingerprint,notice_identity,dedup_key,captured_at,event_at,exact_time,eligible,actor,actor_name,actor_url,archive_month,row_hash)
 SELECT id,fingerprint,case when meta->>'event_identity' ~ '^notice:[0-9]+$' then meta->>'event_identity' end,
 coalesce(nullif(meta->>'client_signature',''),id::text),captured_at,coalesce(occurred_at,captured_at),
 occurred_at IS NOT NULL AND coalesce(meta->>'time_estimated','false') NOT IN ('true','1'),
 coalesce(meta->>'noise_reason','') <> 'non-notification-api-capture' AND coalesce(meta->>'source','') LIKE 'note-notification-%' AND coalesce(raw_text,'') ~ '\S',
 coalesce(nullif(lower(regexp_replace(split_part(split_part(actor_url,'?',1),'#',1),'/$','')),''),
      lower(trim(regexp_replace(coalesce(actor_name,''),'\s+',' ','g')))),
 coalesce(nullif(trim(regexp_replace(actor_name,'\s+',' ','g')),''),'noteユーザー'),coalesce(actor_url,''),
 date_trunc('month',coalesce(occurred_at,captured_at) at time zone 'Asia/Tokyo')::date,md5(to_jsonb(eligible)::text)
 FROM eligible ON CONFLICT(id) DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $f$;
REVOKE ALL ON FUNCTION insight_notification_internal.owner_magazine_retention_enqueue(integer) FROM PUBLIC,anon,authenticated;

-- Runs only after a confirmed ss_yr notification ingestion, never from a cron/patrol.
CREATE OR REPLACE FUNCTION public.insight_owner_magazine_retention_after_sync()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET statement_timeout='25s' AS $f$
DECLARE cutoff_at timestamptz;cutoff_id bigint;queued integer;staged jsonb;verified jsonb;retired jsonb;
BEGIN
 IF NOT pg_try_advisory_xact_lock(56261231) THEN RETURN jsonb_build_object('ok',true,'busy',true); END IF;
 WITH newest AS MATERIALIZED (
 SELECT t.* FROM public.insight_notifications t WHERE member_id='owner' AND notification_type='magazine_article_added'
 ORDER BY coalesce(occurred_at,captured_at) DESC,id DESC LIMIT 1000)
 SELECT coalesce(occurred_at,captured_at),id INTO cutoff_at,cutoff_id FROM newest t
 WHERE insight_notification_internal.owner_magazine_retention_candidate(t)
 ORDER BY coalesce(occurred_at,captured_at) DESC,id DESC OFFSET 299 LIMIT 1;
 IF cutoff_id IS NULL THEN RETURN jsonb_build_object('ok',true,'queued',0,'deleted',0); END IF;
 -- Remove only abandoned, unarchived staging metadata; no source records touched.
 DELETE FROM insight_notification_internal.owner_magazine_retention r
 WHERE archive_page IS NULL AND retired_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM public.insight_notifications n WHERE n.id=r.id AND r.row_hash=md5(to_jsonb(n)::text));
 queued:=insight_notification_internal.owner_magazine_retention_enqueue(300);
 IF queued=0 AND NOT EXISTS(SELECT 1 FROM insight_notification_internal.owner_magazine_retention WHERE retired_at IS NULL AND (event_at,id)<(cutoff_at,cutoff_id))
 THEN RETURN jsonb_build_object('ok',true,'queued',0,'deleted',0); END IF;
 staged:=insight_notification_internal.owner_magazine_retention_stage(300);
 verified:=insight_notification_internal.owner_magazine_retention_verify(300);
 retired:=insight_notification_internal.owner_magazine_retention_retire(300,cutoff_at,cutoff_id);
 RETURN jsonb_build_object('ok',true,'queued',queued,'staged',staged,'verified',verified,'retired',retired);
END $f$;
REVOKE ALL ON FUNCTION public.insight_owner_magazine_retention_after_sync() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.insight_owner_magazine_retention_after_sync() TO service_role;
NOTIFY pgrst,'reload schema';
