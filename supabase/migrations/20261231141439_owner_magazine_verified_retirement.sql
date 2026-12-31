-- Independent full restore and source-input verification before retirement.
ALTER TABLE insight_notification_internal.owner_magazine_retention ADD COLUMN IF NOT EXISTS verified_at timestamptz;
CREATE OR REPLACE FUNCTION insight_notification_internal.owner_magazine_retention_verify(p_limit integer DEFAULT 1000)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $f$
DECLARE result jsonb;
BEGIN
 IF p_limit NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'INVALID_LIMIT'; END IF;
 PERFORM pg_advisory_xact_lock(56261231);
 WITH pending AS MATERIALIZED (
 SELECT * FROM insight_notification_internal.owner_magazine_retention
 WHERE verified_at IS NULL AND archive_page IS NOT NULL AND retired_at IS NULL
 ORDER BY archive_month,archive_page,id LIMIT p_limit
 ), pages AS MATERIALIZED (
 SELECT p.month_start,p.page,extensions.pgp_sym_decrypt(p.payload,p.passphrase)::jsonb recovered
 FROM (SELECT DISTINCT archive_month,archive_page FROM pending) m
 JOIN insight_archive_private.magazine_month_pages p ON (p.month_start,p.page)=(m.archive_month,m.archive_page)
 ), restored AS MATERIALIZED (
 SELECT p.month_start,p.page,a.value FROM pages p CROSS JOIN LATERAL jsonb_array_elements(p.recovered) a
 ), verified AS (
 UPDATE insight_notification_internal.owner_magazine_retention r SET verified_at=clock_timestamp()
 FROM pending q JOIN restored a ON (a.month_start,a.page)=(q.archive_month,q.archive_page) AND (a.value->>'id')::bigint=q.id
 JOIN public.insight_notifications n ON n.id=q.id
 WHERE r.id=q.id AND n.member_id='owner' AND insight_notification_internal.owner_magazine_retention_candidate(n)
 AND a.value=to_jsonb(n) AND a.value=to_jsonb(jsonb_populate_record(NULL::public.insight_notifications,a.value))
 AND q.row_hash=md5(a.value::text) AND q.fingerprint=n.fingerprint
 AND q.dedup_key=coalesce(nullif(n.meta->>'client_signature',''),n.id::text)
 AND q.captured_at=n.captured_at AND q.event_at=coalesce(n.occurred_at,n.captured_at)
 AND q.exact_time=(n.occurred_at IS NOT NULL AND coalesce(n.meta->>'time_estimated','false') NOT IN ('true','1'))
 AND q.eligible=(coalesce(n.meta->>'noise_reason','') <> 'non-notification-api-capture' AND coalesce(n.meta->>'source','') LIKE 'note-notification-%' AND coalesce(n.raw_text,'') ~ '\S')
 AND q.actor=coalesce(nullif(lower(regexp_replace(split_part(split_part(n.actor_url,'?',1),'#',1),'/$','')),''),lower(trim(regexp_replace(coalesce(n.actor_name,''),'\s+',' ','g'))))
 AND q.actor_name=coalesce(nullif(trim(regexp_replace(n.actor_name,'\s+',' ','g')),''),'noteユーザー')
 AND q.actor_url=coalesce(n.actor_url,'')
 RETURNING r.id
 )
 SELECT jsonb_build_object('picked',(SELECT count(*) FROM pending),'verified',(SELECT count(*) FROM verified)) INTO result;
 IF result->>'picked'<>result->>'verified' THEN RAISE EXCEPTION 'ARCHIVE_OR_ANALYSIS_VERIFICATION_FAILED'; END IF;
 RETURN result;
END $f$;
REVOKE ALL ON FUNCTION insight_notification_internal.owner_magazine_retention_verify(integer) FROM PUBLIC,anon,authenticated;
-- Retire only explicitly verified owner rows older than the safe newest-300 boundary.
CREATE OR REPLACE FUNCTION insight_notification_internal.owner_magazine_retention_retire(p_limit integer,p_cutoff_at timestamptz,p_cutoff_id bigint)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $f$
DECLARE result jsonb;
BEGIN
 IF p_limit NOT BETWEEN 1 AND 1500 OR p_cutoff_at IS NULL OR p_cutoff_id IS NULL THEN RAISE EXCEPTION 'INVALID_LIMIT'; END IF;
 PERFORM pg_advisory_xact_lock(56261231);
 WITH batch AS MATERIALIZED (
 SELECT r.id,r.row_hash FROM insight_notification_internal.owner_magazine_retention r JOIN public.insight_notifications n ON n.id=r.id
 WHERE r.retired_at IS NULL AND r.verified_at IS NOT NULL AND r.archive_page IS NOT NULL
 AND (coalesce(n.occurred_at,n.captured_at),n.id)<(p_cutoff_at,p_cutoff_id)
 AND n.member_id='owner' AND n.notification_type='magazine_article_added'
 AND insight_notification_internal.owner_magazine_retention_candidate(n)
 AND r.row_hash=md5(to_jsonb(n)::text)
 ORDER BY r.id LIMIT p_limit FOR UPDATE OF n SKIP LOCKED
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
