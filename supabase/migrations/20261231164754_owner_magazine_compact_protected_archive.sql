CREATE TEMP TABLE owner_archive_page_counts ON COMMIT DROP AS
SELECT p.month_start,p.page,p.row_count,coalesce(r.c,0) retired_count FROM insight_archive_private.magazine_month_pages p LEFT JOIN
(SELECT archive_month,archive_page,count(*) c FROM insight_notification_internal.owner_magazine_retention WHERE retired_at IS NOT NULL GROUP BY 1,2) r ON r.archive_month=p.month_start AND r.archive_page=p.page;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM owner_archive_page_counts WHERE retired_count>row_count) OR (SELECT sum(retired_count) FROM owner_archive_page_counts)<>(SELECT count(*) FROM insight_notification_internal.owner_magazine_retention) THEN RAISE EXCEPTION 'archive coverage mismatch'; END IF; END $$;
CREATE TEMP TABLE owner_archive_keep ON COMMIT DROP AS
WITH mixed AS MATERIALIZED (SELECT p.* FROM insight_archive_private.magazine_month_pages p JOIN owner_archive_page_counts c USING(month_start,page) WHERE c.row_count<>c.retired_count),
vals AS MATERIALIZED (SELECT p.month_start,p.page,j.value FROM mixed p CROSS JOIN LATERAL jsonb_array_elements(extensions.pgp_sym_decrypt(p.payload,p.passphrase)::jsonb) j)
SELECT v.month_start,v.value FROM vals v WHERE NOT EXISTS(SELECT 1 FROM insight_notification_internal.owner_magazine_retention r WHERE r.id=(v.value->>'id')::bigint AND r.retired_at IS NOT NULL AND r.archive_month=v.month_start AND r.archive_page=v.page AND r.row_hash=md5(v.value::text));
DO $$ BEGIN
 IF (SELECT count(*) FROM owner_archive_keep)<>(SELECT sum(row_count-retired_count) FROM owner_archive_page_counts) THEN RAISE EXCEPTION 'archive protected count mismatch'; END IF;
 IF EXISTS(SELECT 1 FROM owner_archive_keep k LEFT JOIN public.insight_notifications n ON n.id=(k.value->>'id')::bigint WHERE k.value->>'member_id' IS DISTINCT FROM 'owner' OR k.value->>'notification_type' IS DISTINCT FROM 'magazine_article_added' OR to_jsonb(n) IS DISTINCT FROM k.value) THEN RAISE EXCEPTION 'protected archive row missing or changed'; END IF;
END $$;
CREATE TABLE insight_archive_private.owner_magazine_protected_pages (LIKE insight_archive_private.magazine_month_pages INCLUDING ALL);
ALTER TABLE insight_archive_private.owner_magazine_protected_pages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON insight_archive_private.owner_magazine_protected_pages FROM public,anon,authenticated;
INSERT INTO insight_archive_private.owner_magazine_protected_pages(month_start,page,row_count,payload,passphrase)
WITH numbered AS (SELECT month_start,value,((row_number() OVER(PARTITION BY month_start ORDER BY (value->>'id')::bigint DESC)-1)/100+1)::int page FROM owner_archive_keep),
packed AS (SELECT month_start,page,count(*)::int row_count,jsonb_agg(value ORDER BY (value->>'id')::bigint DESC)::text body,encode(extensions.gen_random_bytes(32),'hex') passphrase FROM numbered GROUP BY month_start,page)
SELECT month_start,page,row_count,extensions.pgp_sym_encrypt(body,passphrase,'compress-algo=2,cipher-algo=aes256') payload,passphrase FROM packed;
DO $$ BEGIN IF EXISTS((SELECT month_start,value FROM owner_archive_keep EXCEPT ALL SELECT p.month_start,j.value FROM insight_archive_private.owner_magazine_protected_pages p CROSS JOIN LATERAL jsonb_array_elements(extensions.pgp_sym_decrypt(p.payload,p.passphrase)::jsonb) j) UNION ALL (SELECT p.month_start,j.value FROM insight_archive_private.owner_magazine_protected_pages p CROSS JOIN LATERAL jsonb_array_elements(extensions.pgp_sym_decrypt(p.payload,p.passphrase)::jsonb) j EXCEPT ALL SELECT month_start,value FROM owner_archive_keep)) THEN RAISE EXCEPTION 'protected archive roundtrip mismatch'; END IF; END $$;