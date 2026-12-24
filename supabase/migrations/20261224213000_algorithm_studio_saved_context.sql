-- Compact observations, not a second notification or dashboard history.
create table if not exists public.insight_studio_observations (
  member_id text not null,
  kind text not null check (kind in ('common','home','popular','new','paste')),
  surface_key text not null,
  observed_at timestamptz not null,
  payload jsonb not null check (octet_length(payload::text)<=65536),
  primary key(member_id,kind,surface_key)
);
alter table public.insight_studio_observations enable row level security;
revoke all on public.insight_studio_observations from public,anon,authenticated;
grant select,insert,update,delete on public.insight_studio_observations to service_role;
create or replace function public.insight_studio_article_reactions(p_member text,p_article text,p_authors text[],p_cutoff timestamptz)
returns jsonb language sql stable security invoker set search_path=public as $$
with likes as (
 select lower(substring(actor_url from '^https?://note\.com/([a-zA-Z0-9_-]+)')) as actor, liked_at
 from public.insight_public_likes where member_id=p_member and article_key=p_article
), notices as (
 select notification_type, occurred_at, lower(substring(actor_url from '^https?://note\.com/([a-zA-Z0-9_-]+)')) as actor
 from public.insight_notifications
 where member_id=p_member and target_url ~ ('^https?://note\.com/[a-zA-Z0-9_-]+/n/'||p_article||'([/?#]|$)')
 and notification_type in ('like','note_like','article_like','purchase','rating','comment','reply')
 and captured_at >= greatest(now()-interval '90 days',coalesce((select publish_at from public.insight_public_articles where member_id=p_member and article_key=p_article),now()-interval '90 days'))
), actors as (
 select actor,min(occurred_at) as at from notices where notification_type in ('like','note_like','article_like') and actor is not null group by actor
), combined as (
 select actor,min(at) as at from (
 select actor,liked_at as at from likes where actor is not null
 union all select actor,at from actors
 ) u group by actor
)
select jsonb_build_object(
 'savedLikeActors',(select count(*) from combined),
 'unknownTime',(select count(*) from combined where at is null),
 'before',(select case when p_cutoff is null then null else count(*) filter(where at<p_cutoff) end from combined),
 'after',(select case when p_cutoff is null then null else count(*) filter(where at>=p_cutoff) end from combined),
 'matchedBefore',(select case when p_cutoff is null then null else count(*) filter(where at<p_cutoff and actor=any(p_authors)) end from combined),
 'matchedAfter',(select case when p_cutoff is null then null else count(*) filter(where at>=p_cutoff and actor=any(p_authors)) end from combined),
 'notificationTypes',(select coalesce(jsonb_object_agg(notification_type,n),'{}'::jsonb) from (select notification_type,count(*) n from notices group by notification_type) n),
 'noticeWindowDays',90
);
$$;
revoke all on function public.insight_studio_article_reactions(text,text,text[],timestamptz) from public,anon,authenticated;
grant execute on function public.insight_studio_article_reactions(text,text,text[],timestamptz) to service_role;
create or replace function public.insight_studio_claim_common()
returns boolean language sql volatile security invoker set search_path=public as $$
with claim as (
 insert into public.insight_studio_observations(member_id,kind,surface_key,observed_at,payload)
 values ('public','common','refresh-lease',now(),'{}')
 on conflict(member_id,kind,surface_key) do update set observed_at=excluded.observed_at
 where insight_studio_observations.observed_at < now()-interval '15 minutes'
 returning 1
) select exists(select 1 from claim);
$$;
revoke all on function public.insight_studio_claim_common() from public,anon,authenticated;
grant execute on function public.insight_studio_claim_common() to service_role;
