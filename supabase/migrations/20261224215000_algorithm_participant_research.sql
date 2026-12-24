-- Research-only anonymized participant statistics. No member identifiers, personal
-- text, actor names or individual financial results leave the database.
create or replace function public.insight_studio_participant_research(p_keyword text default '',p_refresh boolean default false)
returns jsonb language plpgsql volatile security invoker set search_path=public as $$
declare cached jsonb; cached_at timestamptz; result jsonb; stamp timestamptz:=now(); kw text:=left(trim(coalesce(p_keyword,'')),35);
begin
 select payload,observed_at into cached,cached_at from public.insight_studio_observations where member_id='owner' and kind='common' and surface_key='participant-research';
 if cached is not null and (cached_at>stamp-interval '15 minutes' or (not p_refresh and cached_at>stamp-interval '6 hours')) then return cached; end if;
 if not pg_try_advisory_xact_lock(hashtextextended('insight-studio-participant-research',0)) then return coalesce(cached,jsonb_build_object('status','busy'));end if;
 with members as materialized (
  select id::text as member_id from public.insight_access_applications where status='active' and lower(note_id)<>'ss_yr'
 ), articles as materialized (
  select m.member_id,a.title,a.like_count,a.comment_count,a.publish_at,a.last_seen_at
  from members m cross join lateral (
   select title,like_count,comment_count,publish_at,last_seen_at from public.insight_public_articles
   where member_id=m.member_id order by last_seen_at desc limit 20
  ) a where a.publish_at is not null and a.last_seen_at>=a.publish_at
 ), buckets as (
  select *,case when last_seen_at-publish_at<interval '2 days' then '0–1日' when last_seen_at-publish_at<interval '8 days' then '2–7日' when last_seen_at-publish_at<interval '15 days' then '8–14日' else '15日以上' end as age
  from articles
 ), article_groups as (
  select member_id,age,count(*) n,percentile_cont(.5) within group(order by like_count) filter(where like_count is not null) likes,
   percentile_cont(.5) within group(order by comment_count) filter(where comment_count is not null) comments
  from buckets group by member_id,age
 ), cohort_groups as (
  select age,count(*) creators,sum(n) articles,case when count(likes)>=3 then round((percentile_cont(.5) within group(order by likes))::numeric,1) end likes,
   case when count(comments)>=3 then round((percentile_cont(.5) within group(order by comments))::numeric,1) end comments
  from article_groups group by age having count(*)>=3
 ), themes as (
  select member_id,count(*) n,percentile_cont(.5) within group(order by like_count) filter(where like_count is not null) likes from articles where kw<>'' and strpos(lower(title),lower(kw))>0 group by member_id
 ), snapshots as materialized (
  select m.member_id,s.* from members m cross join lateral (
   select period_type,period_start,period_end,captured_at,official_collected_at,total_page_views,total_impressions,total_likes,raw_data->'availableTotals' as available,dashboard_schema_version
   from public.insight_dashboard_snapshots where member_id=m.member_id and confirmed and captured_at>=stamp-interval '30 days'
   order by captured_at desc limit 4
  ) s
 ), latest as (
  select distinct on(member_id,period_type) * from snapshots order by member_id,period_type,captured_at desc
 ), measured as (
  select member_id,period_type,period_start,period_end,coalesce(official_collected_at,captured_at) as at,
   case when available->>'impressions'='true' then total_impressions end imp,
   case when available->>'pageViews'='true' then total_page_views end pv,
   case when available->>'likes'='true' then total_likes end likes
  from latest
 ), dash as (
  select period_type,count(*) creators,min(period_start) earliest_start,max(period_end) latest_end,min(at) observed_from,max(at) observed_to,
  case when count(imp)>=3 then round((percentile_cont(.5) within group(order by imp))::numeric) end impressions,
  case when count(pv)>=3 then round((percentile_cont(.5) within group(order by pv))::numeric) end pv,
  case when count(likes)>=3 then round((percentile_cont(.5) within group(order by likes))::numeric) end likes,
  case when count(*) filter(where imp>0 and pv>=0 and pv<=imp)>=3 then round((percentile_cont(.5) within group(order by (case when imp>0 and pv>=0 and pv<=imp then pv::numeric*100/imp end)))::numeric,2) end pv_over_imp
  from measured group by period_type having count(*)>=3
 ), notice_sample as materialized (
  select m.member_id,n.notification_type from members m cross join lateral (
   select notification_type from public.insight_notifications
   where member_id=m.member_id and captured_at>=stamp-interval '7 days' and notification_type in ('like','comment','reply','rating','purchase','tip','follow','my_article_magazine_added')
   and meta->>'source' like 'note-notification-%' order by captured_at desc limit 20
  ) n
 ), notices as (
  select notification_type,count(distinct member_id) creators,count(*) n from notice_sample group by notification_type having count(distinct member_id)>=3
 )
 select jsonb_build_object('status','ok','at',stamp,'activeParticipants',(select count(*) from members),
  'catalogParticipants',(select count(distinct member_id) from articles),'catalogArticleSample',(select count(*) from articles),
  'articleAges',coalesce((select jsonb_agg(to_jsonb(x) order by age) from cohort_groups x),'[]'::jsonb),
  'keyword',kw,'theme',case when (select count(*) from themes)>=3 then (select jsonb_build_object('creators',count(*),'articles',sum(n),'likesMedian',case when count(likes)>=3 then round((percentile_cont(.5) within group(order by likes))::numeric,1) end) from themes) else null end,
  'dashboardParticipants',(select count(distinct member_id) from latest),
  'dashboard',coalesce((select jsonb_agg(to_jsonb(d) order by period_type) from dash d),'[]'::jsonb),
  'notificationParticipants',(select count(distinct member_id) from notice_sample),
  'notificationKinds',coalesce((select jsonb_agg(to_jsonb(n) order by notification_type) from notices n),'[]'::jsonb),
  'limitPerMember',20,'minimumCohort',3,'note','本人とは分離。参加者ごと最大20件、公開区分不明。ダッシュボードは直近30日間の保存分から期間種別ごとの最新、各人の対象日が異なる。通知は最大7日・20件の標本。少数群抑制、因果や順位式の確定不可。') into result;
 insert into public.insight_studio_observations(member_id,kind,surface_key,observed_at,payload) values('owner','common','participant-research',stamp,result)
 on conflict(member_id,kind,surface_key) do update set observed_at=excluded.observed_at,payload=excluded.payload;
 return result;
end; $$;
revoke all on function public.insight_studio_participant_research(text,boolean) from public,anon,authenticated;
grant execute on function public.insight_studio_participant_research(text,boolean) to service_role;
