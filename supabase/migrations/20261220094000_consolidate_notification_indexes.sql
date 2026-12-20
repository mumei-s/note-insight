-- Two full B-tree copies of each notification lookup existed. Keep one usable
-- copy of each. Do nothing on installations with different definitions.
SET LOCAL lock_timeout='1s';
DO $guard$
DECLARE pair record;
BEGIN
 FOR pair IN SELECT * FROM (VALUES
   ('idx_insight_notifications_owner_type_time','insight_notifications_member_type_time_idx'),
   ('insight_notifications_member_read_idx','idx_insight_notifications_owner_unread')
 ) AS names(redundant,retained)
 LOOP
  IF EXISTS (
    SELECT 1 FROM pg_index d JOIN pg_index k ON k.indrelid=d.indrelid
    WHERE d.indrelid='public.insight_notifications'::regclass
      AND d.indexrelid=to_regclass('public.'||pair.redundant)
      AND k.indexrelid=to_regclass('public.'||pair.retained)
      AND d.indexrelid<>k.indexrelid AND k.indisvalid AND k.indisready AND k.indislive
      AND NOT (d.indisunique OR d.indisprimary OR d.indisclustered OR d.indisreplident OR d.indisexclusion)
      AND split_part(pg_get_indexdef(k.indexrelid),' ON ',2)=split_part(pg_get_indexdef(d.indexrelid),' ON ',2)
      AND NOT EXISTS(SELECT 1 FROM pg_depend x WHERE x.refobjid=d.indexrelid)
  ) THEN
   EXECUTE format('DROP INDEX public.%I RESTRICT',pair.redundant);
  END IF;
 END LOOP;
END
$guard$;
-- Reversal if a previous release specifically needs these names:
-- CREATE INDEX idx_insight_notifications_owner_type_time ON public.insight_notifications USING btree (member_id, notification_type, captured_at DESC);
-- CREATE INDEX insight_notifications_member_read_idx ON public.insight_notifications USING btree (member_id, is_read, captured_at DESC);
