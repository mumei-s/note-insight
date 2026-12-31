-- Owner-only staged magazine-notice retention. No raw rows are deleted by this migration.
CREATE TABLE IF NOT EXISTS insight_notification_internal.owner_magazine_retention (
 id bigint PRIMARY KEY, fingerprint text NOT NULL, notice_identity text,
 dedup_key text NOT NULL, captured_at timestamptz NOT NULL, event_at timestamptz NOT NULL,
 exact_time boolean NOT NULL, eligible boolean NOT NULL, actor text NOT NULL, actor_name text NOT NULL, actor_url text NOT NULL,
 archive_month date NOT NULL, archive_page integer, row_hash text NOT NULL, retired_at timestamptz
);
ALTER TABLE insight_notification_internal.owner_magazine_retention ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON insight_notification_internal.owner_magazine_retention FROM PUBLIC,anon,authenticated;
GRANT SELECT ON insight_notification_internal.owner_magazine_retention TO service_role;
CREATE INDEX IF NOT EXISTS owner_magazine_retention_pending_idx ON insight_notification_internal.owner_magazine_retention (id) WHERE archive_page IS NULL;
CREATE INDEX IF NOT EXISTS owner_magazine_retention_captured_idx ON insight_notification_internal.owner_magazine_retention(captured_at) WHERE eligible;
CREATE INDEX IF NOT EXISTS owner_magazine_retention_fingerprint_idx ON insight_notification_internal.owner_magazine_retention(fingerprint);
CREATE INDEX IF NOT EXISTS owner_magazine_retention_notice_idx ON insight_notification_internal.owner_magazine_retention(notice_identity) WHERE notice_identity IS NOT NULL;
CREATE INDEX IF NOT EXISTS owner_magazine_retention_signature_idx ON insight_notification_internal.owner_magazine_retention(md5(dedup_key));
-- Explicitly exclude own-article evidence, membership notices and unproven legacy formats.
CREATE OR REPLACE FUNCTION insight_notification_internal.owner_magazine_retention_candidate(n public.insight_notifications)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $f$
 SELECT n.member_id='owner' AND n.notification_type='magazine_article_added'
 AND coalesce(n.meta->>'kind','') IN ('','jm_magazine_add','magazine_note_add_follow')
 AND (coalesce(n.meta->>'kind','') IN ('jm_magazine_add','magazine_note_add_follow')
      OR (n.raw_text ~ 'に[[:space:]]*(新しい)?記事を([0-9]+本)?追加しました'
          AND (coalesce(n.target_url,'') ~ '^https?://note[.]com/[^?#]*/m/' OR coalesce(n.target_url,'') ~ '^https?://note[.]com/[^?#]+/n/' OR coalesce(n.target_url,'')='')))
 AND n.raw_text !~ 'あなたの記事|自分の記事|メンバーシップ|メンバー特典マガジン'
 AND coalesce(n.actor_url,'') !~* '^https?://note[.]com/ss_yr([/?#]|$)'
 AND coalesce(n.target_url,'') !~* '^https?://note[.]com/ss_yr/n/'
 AND n.meta::text !~* '/ss_yr/n/'
 AND coalesce(n.meta->>'synced_note_id','ss_yr')='ss_yr'
$f$;
REVOKE ALL ON FUNCTION insight_notification_internal.owner_magazine_retention_candidate(public.insight_notifications) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION insight_notification_internal.owner_magazine_retention_candidate(public.insight_notifications) TO service_role;
-- Select exactly the previous-analysis input for each archive record.
CREATE OR REPLACE FUNCTION insight_notification_internal.owner_magazine_retention_enqueue(p_limit integer DEFAULT 100000)
RETURNS integer LANGUAGE plpgsql SET search_path='' AS $f$
DECLARE n integer;
BEGIN
 IF p_limit NOT BETWEEN 1 AND 100000 THEN RAISE EXCEPTION 'INVALID_LIMIT'; END IF;
 WITH boundary AS MATERIALIZED (
 SELECT coalesce(occurred_at,captured_at) at,id FROM public.insight_notifications
 WHERE member_id='owner' AND notification_type='magazine_article_added'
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
-- Link existing archive pages only if bytes reconstruct the exact staged row.
CREATE OR REPLACE FUNCTION insight_notification_internal.owner_magazine_retention_link_existing()
RETURNS integer LANGUAGE plpgsql SET search_path='' AS $f$
DECLARE n integer;
BEGIN
 WITH recovered AS MATERIALIZED (
 SELECT p.month_start,p.page,j.value FROM insight_archive_private.magazine_month_pages p
 CROSS JOIN LATERAL jsonb_array_elements(extensions.pgp_sym_decrypt(p.payload,p.passphrase)::jsonb) j
 ), updated AS (
 UPDATE insight_notification_internal.owner_magazine_retention r SET archive_page=a.page,archive_month=a.month_start
 FROM recovered a WHERE r.archive_page IS NULL AND r.id=(a.value->>'id')::bigint
 AND r.row_hash=md5(a.value::text) AND a.value->>'member_id'='owner' AND a.value->>'notification_type'='magazine_article_added'
 RETURNING r.id
 ) SELECT count(*) INTO n FROM updated; RETURN n;
END $f$;
REVOKE ALL ON FUNCTION insight_notification_internal.owner_magazine_retention_link_existing() FROM PUBLIC,anon,authenticated;
-- A bounded staging batch copies raw rows to 100-row pages, decrypts the result,
-- and associates only rows whose reconstructed JSON is byte-for-byte equivalent.
CREATE OR REPLACE FUNCTION insight_notification_internal.owner_magazine_retention_stage(p_limit integer DEFAULT 500)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' SET statement_timeout='60s' AS $f$
DECLARE result jsonb;
BEGIN
 IF p_limit NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'INVALID_LIMIT'; END IF;
 PERFORM pg_advisory_xact_lock(56261231);
 WITH picked AS MATERIALIZED (
 SELECT r.id,r.archive_month,to_jsonb(n) AS data FROM insight_notification_internal.owner_magazine_retention r
 JOIN public.insight_notifications n ON n.id=r.id
 WHERE r.archive_page IS NULL AND r.retired_at IS NULL AND n.member_id='owner'
 AND insight_notification_internal.owner_magazine_retention_candidate(n)
 AND r.row_hash=md5(to_jsonb(n)::text)
 ORDER BY r.id LIMIT p_limit
 ), numbered AS MATERIALIZED (
 SELECT *,((row_number() OVER(PARTITION BY archive_month ORDER BY ((data->>'occurred_at')::timestamptz) DESC NULLS LAST,id DESC)-1)/100+1)::integer AS slot FROM picked
 ), month_offsets AS (SELECT m.archive_month,coalesce(max(p.page),0) offset_pages FROM (SELECT DISTINCT archive_month FROM picked) m LEFT JOIN insight_archive_private.magazine_month_pages p ON p.month_start=m.archive_month GROUP BY 1),
 batches AS MATERIALIZED (
 SELECT n.archive_month,o.offset_pages+n.slot AS page,count(*)::integer row_count,jsonb_agg(n.data ORDER BY n.id DESC)::text AS body,encode(extensions.gen_random_bytes(32),'hex') AS password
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
