-- Preserve identical analysis inputs when raw owner magazine notices move to verified cold storage.
CREATE OR REPLACE FUNCTION insight_notification_internal.notification_analysis_inputs(p_member_ids text[],p_note_id text,p_start timestamptz,p_end timestamptz,p_simulate boolean DEFAULT false)
RETURNS TABLE(id bigint,dedup_key text,captured_at timestamptz,at timestamptz,exact_time boolean,kind text,actor text,name text,url text)
LANGUAGE sql STABLE SET search_path='' AS $f$
  select n.id,coalesce(nullif(n.meta->>'client_signature',''),n.id::text) AS dedup_key,n.captured_at, coalesce(n.occurred_at,n.captured_at) as at,
    n.occurred_at is not null and coalesce(n.meta->>'time_estimated','false') not in ('true','1') as exact_time,
    case when n.notification_type='other' and n.meta->>'kind'='qa_answer' then 'question_answer'
      when n.notification_type='membership_reaction' then 'membership_reaction_' ||
        case when n.target_url ~ '^https://note[.]com/[^/]+/membership' then
          case when lower(split_part(n.target_url,'/',4))=lower(p_note_id) then 'self' else 'joined' end else 'unknown' end
      when n.notification_type='reply' then 'reply_' ||
        case when n.target_url ~ '^https?://[^/]+/[^/]+/n/' then
          case when lower(split_part(n.target_url,'/',4))=lower(p_note_id) then 'self' else 'other' end else 'unknown' end
      else coalesce(nullif(n.notification_type,''),'other') end as kind,
    coalesce(nullif(lower(regexp_replace(split_part(split_part(n.actor_url,'?',1),'#',1),'/$','')),''),
      lower(trim(regexp_replace(coalesce(n.actor_name,''),'\s+',' ','g')))) as actor,
    coalesce(nullif(trim(regexp_replace(n.actor_name,'\s+',' ','g')),''),'noteユーザー') as name,
    coalesce(n.actor_url,'') as url
  from public.insight_notifications n
  where n.member_id=any(p_member_ids)
    and coalesce(n.meta->>'noise_reason','') <> 'non-notification-api-capture'
    and coalesce(n.notification_type,'other') <> 'capture_noise'
    and n.captured_at >= p_start and n.captured_at < p_end
    and n.meta->>'source' like 'note-notification-%'
    and coalesce(n.raw_text,'') ~ '\S'
    and (n.member_id<>'owner' or lower(p_note_id)<>'ss_yr' or n.notification_type<>'magazine_article_added'
      or not exists(select 1 from insight_notification_internal.owner_magazine_retention r where r.id=n.id and (r.retired_at is not null or (p_simulate and r.archive_page is not null))))
UNION ALL
  select r.id,r.dedup_key,r.captured_at,r.event_at,r.exact_time,'magazine_article_added',r.actor,r.actor_name,r.actor_url
  from insight_notification_internal.owner_magazine_retention r
  where 'owner'=any(p_member_ids) and lower(p_note_id)='ss_yr' and r.eligible
    and r.captured_at>=p_start and r.captured_at<p_end
    and (r.retired_at is not null or (p_simulate and r.archive_page is not null))
$f$;
REVOKE ALL ON FUNCTION insight_notification_internal.notification_analysis_inputs(text[],text,timestamptz,timestamptz,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION insight_notification_internal.notification_analysis_inputs(text[],text,timestamptz,timestamptz,boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.insight_notification_analysis_part(p_member_ids text[], p_note_id text, p_start timestamp with time zone, p_end timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
with eligible as materialized (
  select distinct on (x.dedup_key) x.id,x.at,x.exact_time,x.kind,x.actor,x.name,x.url
  from insight_notification_internal.notification_analysis_inputs(p_member_ids,p_note_id,p_start,p_end,false) x
  order by x.dedup_key,x.captured_at desc,x.id asc
), base as materialized (
 select *, (at at time zone 'Asia/Tokyo')::date as day,extract(hour from at at time zone 'Asia/Tokyo')::int as hour
 from eligible where at is not null
), kinds as (select day,kind,count(*)::int as n,count(*) filter(where exact_time)::int as exact from base group by 1,2),
actors as (select day,actor,count(*)::int as n,max(at) as last,(array_agg(name order by at desc,id))[1] as name,(array_agg(url order by at desc,id))[1] as url from base where actor<>'' group by 1,2),
hours as (select day,hour,count(*)::int as n from base group by 1,2)
select jsonb_build_object(
 'k',coalesce((select jsonb_agg(jsonb_build_array(day,kind,n,exact)) from kinds),'[]'::jsonb),
 'a',coalesce((select jsonb_agg(jsonb_build_array(day,actor,n,extract(epoch from last)*1000,name,url)) from actors),'[]'::jsonb),
 'h',coalesce((select jsonb_agg(jsonb_build_array(day,hour,n)) from hours),'[]'::jsonb)
)
$function$
;
CREATE OR REPLACE FUNCTION public.insight_notification_analysis_summary(p_member_ids text[], p_note_id text, p_period integer DEFAULT 0, p_now timestamp with time zone DEFAULT now())
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
with eligible as materialized (
  select distinct on (x.dedup_key) x.id,x.at,x.exact_time,x.kind,x.actor,x.name,x.url
  from insight_notification_internal.notification_analysis_inputs(p_member_ids,p_note_id,p_now-make_interval(days=>greatest(14,case when p_period in (7,28,30,90) then p_period else 28 end)),'infinity'::timestamptz,false) x
  order by x.dedup_key,x.captured_at desc,x.id asc
), selected as materialized (
  select *, (at at time zone 'Asia/Tokyo')::date as day,
    extract(hour from at at time zone 'Asia/Tokyo')::integer as hour,
    extract(dow from at at time zone 'Asia/Tokyo')::integer as dow
  from eligible where at between p_now-make_interval(days=>case when p_period in (7,28,30,90) then p_period else 28 end) and p_now
), kinds as (select kind,count(*) as n from selected group by kind),
actors as (select actor,(array_agg(name order by at desc,id))[1] as name,
  (array_agg(url order by at desc,id))[1] as url,count(*) as n,max(at) as last from selected where actor<>'' group by actor),
days as (select day,count(*) as n from selected where day is not null group by day),
hours as (select i, count(s.id) as n from generate_series(0,23) i left join selected s on s.hour=i group by i),
week as (select i,count(s.id) as n from generate_series(0,6) i left join selected s on s.dow=i group by i),
stats as (select count(*) as n, count(*) filter(where kind='other') as other,
  count(*) filter(where kind in ('comment','reply','reply_self','reply_other','reply_unknown','membership_board_reply')) as comments,
  count(*) filter(where kind like 'membership_%') as membership,
  count(*) filter(where kind in ('purchase','tip')) as money,
  count(*) filter(where kind in ('like','comment_like') or kind like 'membership_reaction%') as likes,
  count(*) filter(where kind='follow') as follows,
  count(*) filter(where kind='my_article_magazine_added') as adds,
  count(*) filter(where kind='membership_join') as joins,
  count(*) filter(where exact_time) as exact from selected)
select jsonb_build_object(
  'sample',s.n,'total',s.n,'sourceTotal',s.n,'truncated',false,'coverage',100,
  'period',case when p_period in (7,28,30,90) then p_period else 28 end,
  'scope','saved-note-notifications','fullHistory',false,
  'recent7',(select count(*) from eligible where at between p_now-interval '7 days' and p_now),
  'prev7',(select count(*) from eligible where at>=p_now-interval '14 days' and at<p_now-interval '7 days'),
  'comments',s.comments,'membership',s.membership,'money',s.money,'likes',s.likes,'follows',s.follows,
  'other',s.other,'ownArticleAdds',s.adds,'membershipJoins',s.joins,'exactTimeCount',s.exact,
  'classifiedRate',case when s.n>0 then 100.0*(s.n-s.other)/s.n else 0 end,
  'people',(select count(*) from actors),'repeatPeople',(select count(*) from actors where n>1),
  'activeDays',(select count(*) from days),
  'topTypes',coalesce((select jsonb_agg(jsonb_build_array(kind,n) order by n desc,kind) from (select * from kinds order by n desc,kind limit 10) k),'[]'::jsonb),
  'topActors',coalesce((select jsonb_agg(jsonb_build_object('name',name,'url',url,'count',n,'last',extract(epoch from last)*1000) order by n desc,last desc,actor) from (select * from actors order by n desc,last desc,actor limit 12) a),'[]'::jsonb),
  'peakHour',(select i from hours where n>0 order by n desc,i limit 1),
  'weekName',(array['日','月','火','水','木','金','土'])[(select i+1 from week where n>0 order by n desc,i limit 1)],
  'topActorShare',case when s.n>0 then coalesce((select max(n) from actors),0)*100.0/s.n else 0 end,
  'week',(select jsonb_agg(jsonb_build_object('k',(array['日','月','火','水','木','金','土'])[i+1]||'曜','v',n) order by i) from week),
  'timeBands',(select jsonb_agg(jsonb_build_object('k',(array['深夜 0–5','朝 6–11','昼 12–17','夜 18–23'])[band+1],'v',n) order by band) from (select i/6 as band,sum(n) as n from hours group by i/6) b),
  'last14',(select jsonb_agg(jsonb_build_object('k',to_char(day,'YYYY-MM-DD'),'label',to_char(day,'MM/DD'),'v',n) order by day) from (
    select (p_now at time zone 'Asia/Tokyo')::date-i as day,coalesce(d.n,0) as n from generate_series(0,13) i left join days d on d.day=(p_now at time zone 'Asia/Tokyo')::date-i) d),
  'dailyCounts',coalesce((select jsonb_agg(jsonb_build_object('date',to_char(day,'YYYY-MM-DD'),'count',n) order by day) from days),'[]'::jsonb),
  'computedAt',p_now
) from stats s
$function$
;
NOTIFY pgrst, 'reload schema';
