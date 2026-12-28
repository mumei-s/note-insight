create or replace function public.insight_notification_analysis_part(p_member_ids text[],p_note_id text,p_start timestamptz,p_end timestamptz)
returns jsonb language sql stable set search_path='' as $function$
with eligible as materialized (
  select distinct on (coalesce(nullif(n.meta->>'client_signature',''),n.id::text))
    n.id, coalesce(n.occurred_at,n.captured_at) as at,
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
  order by coalesce(nullif(n.meta->>'client_signature',''),n.id::text), n.captured_at desc, n.id asc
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
$function$;
revoke all on function public.insight_notification_analysis_part(text[],text,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.insight_notification_analysis_part(text[],text,timestamptz,timestamptz) to service_role;

