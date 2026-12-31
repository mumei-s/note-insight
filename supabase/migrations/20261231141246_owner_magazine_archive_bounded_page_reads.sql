CREATE OR REPLACE FUNCTION insight_notification_internal.owner_magazine_retention_stage(p_limit integer DEFAULT 500)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' SET statement_timeout='60s' AS $f$
DECLARE result jsonb;
BEGIN
 IF p_limit NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'INVALID_LIMIT'; END IF;
 PERFORM pg_advisory_xact_lock(56261231);
 WITH pending AS MATERIALIZED (
 SELECT id,archive_month,row_hash FROM insight_notification_internal.owner_magazine_retention
 WHERE archive_page IS NULL AND retired_at IS NULL
 ORDER BY archive_month DESC,event_at DESC,id DESC LIMIT p_limit
 ), picked AS MATERIALIZED (
 SELECT r.id,r.archive_month,to_jsonb(n) AS data FROM pending r
 JOIN public.insight_notifications n ON n.id=r.id
 WHERE n.member_id='owner'
 AND insight_notification_internal.owner_magazine_retention_candidate(n)
 AND r.row_hash=md5(to_jsonb(n)::text)
 ), numbered AS MATERIALIZED (
 SELECT *,((row_number() OVER(PARTITION BY archive_month ORDER BY coalesce((data->>'occurred_at')::timestamptz,(data->>'captured_at')::timestamptz) DESC,id DESC)-1)/100+1)::integer AS slot FROM picked
 ), month_offsets AS (SELECT m.archive_month,coalesce(max(p.page),0) offset_pages FROM (SELECT DISTINCT archive_month FROM picked) m LEFT JOIN insight_archive_private.magazine_month_pages p ON p.month_start=m.archive_month GROUP BY 1),
 batches AS MATERIALIZED (
 SELECT n.archive_month,o.offset_pages+n.slot AS page,count(*)::integer row_count,jsonb_agg(n.data ORDER BY coalesce((n.data->>'occurred_at')::timestamptz,(n.data->>'captured_at')::timestamptz) DESC,n.id DESC)::text AS body,encode(extensions.gen_random_bytes(32),'hex') AS password
 FROM numbered n JOIN month_offsets o USING(archive_month) GROUP BY 1,2
 ), encrypted AS MATERIALIZED (
 SELECT archive_month,page,row_count,extensions.pgp_sym_encrypt(body,password,'compress-algo=2,compress-level=3,cipher-algo=aes256') AS payload,password AS passphrase FROM batches
 ), inserted AS (
 INSERT INTO insight_archive_private.magazine_month_pages(month_start,page,row_count,payload,passphrase)
 SELECT archive_month,page,row_count,payload,passphrase FROM encrypted
 RETURNING month_start,page,row_count,payload,passphrase
 ), checked AS MATERIALIZED (
 SELECT i.month_start,i.page,a.value FROM inserted i CROSS JOIN LATERAL jsonb_array_elements(extensions.pgp_sym_decrypt(i.payload,i.passphrase)::jsonb) a
 ), linked AS (
 UPDATE insight_notification_internal.owner_magazine_retention r SET archive_month=c.month_start,archive_page=c.page
 FROM checked c WHERE r.id=(c.value->>'id')::bigint AND r.row_hash=md5(c.value::text)
 AND c.value->>'member_id'='owner' AND c.value->>'notification_type'='magazine_article_added' AND r.archive_page IS NULL RETURNING r.id
 ) SELECT jsonb_build_object('picked',(SELECT count(*) FROM picked),'verified',(SELECT count(*) FROM linked),'compressed_bytes',coalesce((SELECT sum(octet_length(payload)) FROM inserted),0)) INTO result;
 IF result->>'picked'<>result->>'verified' THEN RAISE EXCEPTION 'RESTORE_VALIDATION_FAILED'; END IF;
 RETURN result;
END $f$;
REVOKE ALL ON FUNCTION insight_notification_internal.owner_magazine_retention_stage(integer) FROM PUBLIC,anon,authenticated;
