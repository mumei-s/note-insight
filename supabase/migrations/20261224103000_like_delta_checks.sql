-- Authenticated edge-only, per-member article delta checkpoints.
create table if not exists public.insight_like_delta_checks(
 member_id text not null,article_key text not null,notice_at timestamptz,official_count integer,
 frontier timestamptz,next_page integer not null default 1,checked_at timestamptz not null default now(),
 primary key(member_id,article_key),check(next_page>=1 and next_page<=101)
);
alter table public.insight_like_delta_checks enable row level security;
revoke all on public.insight_like_delta_checks from public,anon,authenticated;
grant select,insert,update on public.insight_like_delta_checks to service_role;
create or replace function public.insight_like_delta_notice_targets(p_member text,p_note_id text,p_limit integer default 12)
returns table(article_key text,title text,url text,publish_at timestamptz,like_count integer,notice_at timestamptz)
language sql stable security invoker set search_path='' as $function$
 with bounds as (
   select greatest(coalesce((select p.last_watch_at from public.insight_notification_profiles p where p.member_id=p_member),now()-interval '1 day'),now()-interval '7 days') as since
 ), notices as (
   select substring(n.target_url from '^https://note[.]com/[A-Za-z0-9_-]+/n/(n[0-9a-fA-F]+)(?:[/?#]|$)') as key,
      max(n.captured_at) as captured
   from public.insight_notifications n cross join bounds b
   where n.member_id=p_member and n.notification_type='like' and n.captured_at>=b.since
     and split_part(n.target_url,'/',4)=p_note_id
     and coalesce(n.meta->>'derived','false')<>'true'
     and exists (
       select 1 from (
         select n.actor_url as actor_url
         union select actor->>'url' from jsonb_array_elements(
          case when jsonb_typeof(n.meta->'action_users')='array' then n.meta->'action_users' else '[]'::jsonb end
         ) actor
       ) u where u.actor_url ~ '^https://note[.]com/[A-Za-z0-9_-]+/?$'
        and not exists(select 1 from public.insight_public_likes l where l.member_id=p_member
          and l.article_key=substring(n.target_url from '^https://note[.]com/[A-Za-z0-9_-]+/n/(n[0-9a-fA-F]+)(?:[/?#]|$)')
          and l.actor_url in (rtrim(u.actor_url,'/'),rtrim(u.actor_url,'/')||'/'))
     )
   group by 1
 ), eligible as (
   select a.article_key,a.title,a.url,a.publish_at,a.like_count,n.captured
   from notices n join public.insight_public_articles a on a.member_id=p_member and a.article_key=n.key
   left join public.insight_like_delta_checks c on c.member_id=p_member and c.article_key=a.article_key
   where c.notice_at is null or c.notice_at<n.captured or c.next_page>1
   union all
   select a.article_key,a.title,a.url,a.publish_at,a.like_count,c.notice_at
   from public.insight_like_delta_checks c join public.insight_public_articles a on a.member_id=c.member_id and a.article_key=c.article_key
   where c.member_id=p_member and c.next_page>1 and not exists(select 1 from notices n where n.key=c.article_key)
 )
 select e.article_key,e.title,e.url,e.publish_at,e.like_count,e.captured
 from eligible e order by e.captured desc nulls last,e.article_key limit greatest(1,least(coalesce(p_limit,12),30));
$function$;
revoke all on function public.insight_like_delta_notice_targets(text,text,integer) from public,anon,authenticated;
grant execute on function public.insight_like_delta_notice_targets(text,text,integer) to service_role;

create or replace function public.insight_like_delta_saved_counts(p_member text,p_keys text[])
returns table(article_key text,saved_count bigint)
language sql stable security invoker set search_path='' as $function$
 select l.article_key,count(*) from public.insight_public_likes l
 where l.member_id=p_member and l.article_key=any(p_keys[1:20]) group by l.article_key;
$function$;
revoke all on function public.insight_like_delta_saved_counts(text,text[]) from public,anon,authenticated;
grant execute on function public.insight_like_delta_saved_counts(text,text[]) to service_role;
