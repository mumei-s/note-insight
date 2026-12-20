-- Collapse the two note API IDs only for a verified 1:1 event. The raw history
-- and all explicit completions remain intact. Both views are server-only.
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';

CREATE INDEX IF NOT EXISTS insight_like_numeric_events_idx
  ON public.insight_public_likes (member_id, article_key, liked_at)
  WHERE length(liker_key)<32 AND liker_key ~ '^[0-9]{1,31}$'
    AND liked_at IS NOT NULL AND actor_url ~ '^https://note[.]com/[a-zA-Z0-9_-]+/?$';

CREATE OR REPLACE VIEW public.insight_like_history_pairs WITH (security_invoker=true) AS
SELECT n.member_id, n.article_key, n.liked_at, n.actor_url, n.liker_key AS numeric_key,
       other.hex_key, n.actor_name AS numeric_name, n.actor_image_url AS numeric_image
FROM public.insight_public_likes n
CROSS JOIN LATERAL (
  SELECT max(h.liker_key) FILTER (WHERE h.liker_key ~ '^[0-9a-f]{32}$') AS hex_key
  FROM public.insight_public_likes h
  WHERE h.member_id=n.member_id AND h.liked_at=n.liked_at
    AND h.article_key=n.article_key AND h.actor_url=n.actor_url
  HAVING count(*)=2
) other
WHERE length(n.liker_key) < 32 AND n.liker_key ~ '^[0-9]{1,31}$'
  AND n.liked_at IS NOT NULL AND n.actor_url ~ '^https://note[.]com/[a-zA-Z0-9_-]+/?$'
  AND other.hex_key IS NOT NULL;
REVOKE ALL ON public.insight_like_history_pairs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.insight_like_history_pairs TO service_role;

-- Return the same hex key regardless of which source received the manual mark.
-- Keep the alternate name searchable even after a change of display name.
CREATE OR REPLACE VIEW public.insight_like_history_rows WITH (security_invoker=true) AS
SELECT l.member_id,l.article_key,l.liked_at,l.liker_key,
       coalesce(nullif(l.actor_name,''),p.numeric_name) AS actor_name, p.numeric_name, l.actor_url,
       coalesce(nullif(l.actor_image_url,''),p.numeric_image) AS actor_image_url,
       c.item_key IS NOT NULL OR nc.item_key IS NOT NULL AS confirmed
FROM public.insight_public_likes l
LEFT JOIN public.insight_like_history_pairs p
  ON p.member_id=l.member_id AND p.article_key=l.article_key AND p.liked_at=l.liked_at AND p.actor_url=l.actor_url
LEFT JOIN public.insight_manual_completions c ON c.member_id=l.member_id AND c.creator_urlname='ss_yr'
 AND c.item_type='like' AND c.item_key=l.article_key||':'||l.liker_key
LEFT JOIN public.insight_manual_completions nc ON nc.member_id=p.member_id AND nc.creator_urlname='ss_yr'
 AND nc.item_type='like' AND nc.item_key=p.article_key||':'||p.numeric_key
WHERE l.liker_key IS DISTINCT FROM p.numeric_key;
REVOKE ALL ON public.insight_like_history_rows FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.insight_like_history_rows TO service_role;

-- Preserve signatures, grants, date bounds, page limits and all ordering modes.
CREATE OR REPLACE FUNCTION public.insight_fast_like_count_scoped_status(p_member text DEFAULT 'owner'::text, p_query text DEFAULT ''::text, p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_status text DEFAULT 'pending'::text)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
SELECT count(*)
FROM public.insight_like_history_rows l
LEFT JOIN public.insight_public_articles qa ON qa.member_id=l.member_id AND qa.article_key=l.article_key
 AND coalesce(p_query,'')<>''
WHERE l.member_id=p_member
 AND (p_from IS NULL OR l.liked_at>=p_from) AND (p_to IS NULL OR l.liked_at<p_to)
 AND (coalesce(p_query,'')='' OR coalesce(l.actor_name,'') ILIKE '%'||p_query||'%'
  OR l.numeric_name ILIKE '%'||p_query||'%'
  OR coalesce(l.actor_url,'') ILIKE '%'||p_query||'%' OR coalesce(qa.title,'') ILIKE '%'||p_query||'%')
 AND (p_status='all' OR (p_status='completed' AND l.confirmed)
  OR (p_status='pending' AND NOT l.confirmed));
$function$;

CREATE OR REPLACE FUNCTION public.insight_fast_like_page_scoped_status(p_member text DEFAULT 'owner'::text, p_offset integer DEFAULT 0, p_limit integer DEFAULT 30, p_query text DEFAULT ''::text, p_sort text DEFAULT 'newest'::text, p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_status text DEFAULT 'pending'::text)
 RETURNS TABLE(article_key text, article_title text, article_url text, liked_at timestamp with time zone, liker_key text, actor_name text, actor_url text, actor_image_url text, confirmed boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
WITH selected AS MATERIALIZED (
 SELECT l.member_id,l.article_key,l.liked_at,l.liker_key,l.actor_name,l.actor_url,l.actor_image_url,
        l.confirmed
 FROM public.insight_like_history_rows l
 LEFT JOIN public.insight_public_articles qa ON qa.member_id=l.member_id AND qa.article_key=l.article_key
  AND coalesce(p_query,'')<>''
 WHERE l.member_id=p_member
  AND (p_from IS NULL OR l.liked_at>=p_from) AND (p_to IS NULL OR l.liked_at<p_to)
  AND (coalesce(p_query,'')='' OR coalesce(l.actor_name,'') ILIKE '%'||p_query||'%'
   OR l.numeric_name ILIKE '%'||p_query||'%'
   OR coalesce(l.actor_url,'') ILIKE '%'||p_query||'%' OR coalesce(qa.title,'') ILIKE '%'||p_query||'%')
  AND (p_status='all' OR (p_status='completed' AND l.confirmed)
   OR (p_status='pending' AND NOT l.confirmed))
 ORDER BY CASE WHEN p_sort='oldest' THEN l.liked_at END ASC NULLS LAST,
  CASE WHEN p_sort='name' THEN lower(coalesce(l.actor_name,'')) END ASC,
  CASE WHEN p_sort='name-desc' THEN lower(coalesce(l.actor_name,'')) END DESC,
  CASE WHEN p_sort NOT IN ('oldest','name','name-desc') THEN l.liked_at END DESC NULLS LAST,
  l.article_key ASC,l.liker_key ASC
 OFFSET greatest(p_offset,0) LIMIT least(greatest(p_limit,1),100)
)
SELECT s.article_key,coalesce(a.title,'記事'),coalesce(a.url,''),s.liked_at,
 s.liker_key,coalesce(s.actor_name,'noteユーザー'),s.actor_url,s.actor_image_url,s.confirmed
FROM selected s LEFT JOIN public.insight_public_articles a ON a.member_id=s.member_id AND a.article_key=s.article_key
ORDER BY CASE WHEN p_sort='oldest' THEN s.liked_at END ASC NULLS LAST,
 CASE WHEN p_sort='name' THEN lower(coalesce(s.actor_name,'')) END ASC,
 CASE WHEN p_sort='name-desc' THEN lower(coalesce(s.actor_name,'')) END DESC,
 CASE WHEN p_sort NOT IN ('oldest','name','name-desc') THEN s.liked_at END DESC NULLS LAST,
 s.article_key ASC,s.liker_key ASC;
$function$;
