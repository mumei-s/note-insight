-- An archived owner magazine notification must not be resurrected by a reader replay.
CREATE OR REPLACE FUNCTION insight_notification_internal.owner_magazine_replay_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF NEW.member_id='owner' AND NEW.notification_type='magazine_article_added'
 AND insight_notification_internal.owner_magazine_retention_candidate(NEW)
 AND EXISTS (
 SELECT 1 FROM insight_notification_internal.owner_magazine_retention r
 WHERE r.retired_at IS NOT NULL AND (
 r.fingerprint=NEW.fingerprint
 OR (NEW.meta->>'event_identity' ~ '^notice:[0-9]+$' AND r.notice_identity=NEW.meta->>'event_identity')
 OR (nullif(NEW.meta->>'client_signature','') IS NOT NULL
     AND md5(r.dedup_key)=md5(NEW.meta->>'client_signature') AND r.dedup_key=NEW.meta->>'client_signature')))
 THEN RETURN NULL; END IF;
 RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION insight_notification_internal.owner_magazine_replay_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER trg_zzzzzzz_owner_magazine_replay_guard BEFORE INSERT ON public.insight_notifications
FOR EACH ROW EXECUTE FUNCTION insight_notification_internal.owner_magazine_replay_guard();
