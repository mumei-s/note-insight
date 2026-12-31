CREATE OR REPLACE FUNCTION insight_notification_internal.owner_magazine_retention_retire(p_limit integer,p_cutoff_at timestamptz,p_cutoff_id bigint)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $f$
DECLARE result jsonb;
BEGIN
 IF p_limit NOT BETWEEN 1 AND 1500 OR p_cutoff_at IS NULL OR p_cutoff_id IS NULL THEN RAISE EXCEPTION 'INVALID_LIMIT'; END IF;
 PERFORM pg_advisory_xact_lock(56261231);
 WITH pending AS MATERIALIZED (
 SELECT r.id,r.row_hash FROM insight_notification_internal.owner_magazine_retention r
 WHERE r.retired_at IS NULL AND r.verified_at IS NOT NULL AND r.archive_page IS NOT NULL
 AND (r.event_at,r.id)<(p_cutoff_at,p_cutoff_id)
 ORDER BY r.id LIMIT p_limit
 ), batch AS MATERIALIZED (
 SELECT r.id,r.row_hash FROM pending r JOIN public.insight_notifications n ON n.id=r.id
 WHERE (coalesce(n.occurred_at,n.captured_at),n.id)<(p_cutoff_at,p_cutoff_id)
 AND n.member_id='owner' AND n.notification_type='magazine_article_added'
 AND insight_notification_internal.owner_magazine_retention_candidate(n)
 AND r.row_hash=md5(to_jsonb(n)::text)
 FOR UPDATE OF n SKIP LOCKED
 ), removed AS (
 DELETE FROM public.insight_notifications n USING batch b
 WHERE n.id=b.id AND n.member_id='owner' AND n.notification_type='magazine_article_added'
 RETURNING n.id
 ), marked AS (
 UPDATE insight_notification_internal.owner_magazine_retention r SET retired_at=clock_timestamp()
 FROM removed d WHERE r.id=d.id RETURNING r.id
 )
 SELECT jsonb_build_object('deleted',(SELECT count(*) FROM removed),'analysis_retained',(SELECT count(*) FROM marked)) INTO result;
 IF result->>'deleted'<>result->>'analysis_retained' THEN RAISE EXCEPTION 'RETENTION_TRANSACTION_MISMATCH'; END IF;
 RETURN result;
END $f$;
REVOKE ALL ON FUNCTION insight_notification_internal.owner_magazine_retention_retire(integer,timestamptz,bigint) FROM PUBLIC,anon,authenticated;
