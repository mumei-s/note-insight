-- Queue bounded primary-key ranges rather than scanning and hashing all historical rows in one transaction.
CREATE OR REPLACE FUNCTION insight_notification_internal.owner_magazine_retention_enqueue_range(p_min bigint,p_max bigint,p_cutoff_at timestamptz,p_cutoff_id bigint)
RETURNS integer LANGUAGE plpgsql SET search_path='' AS $f$
DECLARE n integer;
BEGIN
 IF p_min>p_max OR p_min<1 OR p_max-p_min>15000 OR p_cutoff_at IS NULL OR p_cutoff_id IS NULL THEN RAISE EXCEPTION 'INVALID_RANGE'; END IF;
 WITH eligible AS MATERIALIZED (
 SELECT t.* FROM public.insight_notifications t
 WHERE t.id>=p_min AND t.id<=p_max AND t.member_id='owner' AND t.notification_type='magazine_article_added'
 AND (coalesce(t.occurred_at,t.captured_at),t.id)<(p_cutoff_at,p_cutoff_id)
 AND insight_notification_internal.owner_magazine_retention_candidate(t)
 AND NOT EXISTS(SELECT 1 FROM insight_notification_internal.owner_magazine_retention r WHERE r.id=t.id)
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
REVOKE ALL ON FUNCTION insight_notification_internal.owner_magazine_retention_enqueue_range(bigint,bigint,timestamptz,bigint) FROM PUBLIC,anon,authenticated;
