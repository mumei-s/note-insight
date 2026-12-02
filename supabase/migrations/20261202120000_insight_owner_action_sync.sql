-- Only the owner-authenticated Edge Function can see this data.
create table public.insight_owner_action_devices (
  token_hash text primary key,
  session_id uuid not null references public.insight_member_sessions(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index insight_owner_action_device_session on public.insight_owner_action_devices(session_id);
create table public.insight_owner_action_snapshots (
  key text primary key,
  value jsonb not null,
  observed_at timestamptz not null
);
create table public.insight_owner_action_jobs (
  id uuid primary key,
  session_id uuid not null references public.insight_member_sessions(id) on delete cascade,
  request jsonb not null,
  status text not null default 'queued' check (status in ('queued','running','done','failed')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now()+interval '12 hours',
  lease uuid, lease_owner text, lease_until timestamptz,
  result jsonb, error text
);
create index insight_owner_action_jobs_ready on public.insight_owner_action_jobs(created_at,id) where status in ('queued','running');
create index insight_owner_action_job_retention on public.insight_owner_action_jobs(created_at) where status in ('done','failed');
alter table public.insight_owner_action_devices enable row level security;
alter table public.insight_owner_action_snapshots enable row level security;
alter table public.insight_owner_action_jobs enable row level security;
revoke all on public.insight_owner_action_devices, public.insight_owner_action_snapshots, public.insight_owner_action_jobs from public,anon,authenticated;
grant select,insert,update,delete on public.insight_owner_action_devices, public.insight_owner_action_snapshots, public.insight_owner_action_jobs to service_role;

-- Preserve last-known values independently: late reads cannot undo a newer confirmed write.
create function public.insight_owner_action_merge_catalog(p_old jsonb,p_fresh jsonb) returns jsonb
language sql immutable security invoker set search_path='' as $$
  with prior as (
    select item,ord from jsonb_array_elements(p_old) with ordinality as old_rows(item,ord)
  ), rows as (
    select coalesce(prior.item,'{}'::jsonb)||fresh.item as item,
      case when fresh.item ? 'owned' then fresh.ord else coalesce(prior.ord,fresh.ord) end as owner_order,
      fresh.ord
    from jsonb_array_elements(p_fresh) with ordinality fresh(item,ord)
    left join prior on prior.item->>'key'=fresh.item->>'key'
  )
  select coalesce(jsonb_agg(item order by (item->>'owned'='true') desc nulls last,
    case when item->>'owned'='true' then owner_order else ord end,ord),'[]'::jsonb) from rows
$$;
create function public.insight_owner_action_apply(p_items jsonb,p_at timestamptz) returns void
language sql security invoker set search_path='' as $$
  insert into public.insight_owner_action_snapshots as saved(key,value,observed_at)
  select e.key,e.value,least(p_at,clock_timestamp()) from jsonb_each(p_items) as e
  on conflict(key) do update set value=case when saved.key='catalog' then public.insight_owner_action_merge_catalog(saved.value,excluded.value) else excluded.value end,observed_at=excluded.observed_at
  where saved.observed_at <= excluded.observed_at
$$;

-- Claim in user submission order across all paired owner devices. A retry gets the same
-- absolute desired state. The lease fences late completions of an abandoned claim.
create function public.insight_owner_action_claim(p_worker text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare j public.insight_owner_action_jobs;
begin
  perform pg_advisory_xact_lock(231202, 6701);
  update public.insight_owner_action_jobs q set status='failed',error='操作の有効期限が切れました。',lease=null,lease_owner=null,lease_until=null
  where q.status in ('queued','running') and (
    q.expires_at<=now() or not exists (
      select 1 from public.insight_member_sessions s join public.insight_access_applications a on a.id=s.application_id
      where s.id=q.session_id and s.expires_at>now() and s.revoked_at is null and a.status='active'
        and a.note_id='ss_yr' and a.verified_at is not null and a.revoked_at is null
    )
  );
  -- The completed request/receipt is short-lived; verified observations live separately.
  delete from public.insight_owner_action_jobs where id in (
    select id from public.insight_owner_action_jobs where status in ('done','failed') and created_at<now()-interval '30 days'
    order by created_at limit 30
  );
  select * into j from public.insight_owner_action_jobs where status in ('queued','running') order by created_at,id limit 1 for update;
  if j.id is null or (j.status='running' and j.lease_until>now()) then return null; end if;
  update public.insight_owner_action_jobs set status='running',lease=gen_random_uuid(),lease_owner=p_worker,lease_until=now()+interval '90 seconds'
  where id=j.id returning * into j;
  return jsonb_build_object('id',j.id,'lease',j.lease,'request',j.request);
end $$;

create function public.insight_owner_action_ack(p_op text,p_worker text,p_id uuid,p_lease uuid,
  p_result jsonb,p_error text,p_items jsonb,p_at timestamptz) returns boolean
language plpgsql security invoker set search_path='' as $$
declare j public.insight_owner_action_jobs;
begin
  select * into j from public.insight_owner_action_jobs where id=p_id and lease=p_lease and lease_owner=p_worker for update;
  if j.id is null then return false; end if;
  -- An acknowledged completion can safely be retried if its HTTP response was lost.
  if p_op='finish' and j.status in ('done','failed') then return true; end if;
  if j.status!='running' or j.lease_until<=now() or j.expires_at<=now() then return false; end if;
  if p_op='renew' then
    update public.insight_owner_action_jobs set lease_until=now()+interval '90 seconds' where id=p_id;
  elsif p_op='release' then
    update public.insight_owner_action_jobs set status='queued',lease=null,lease_until=null,lease_owner=null where id=p_id;
  elsif p_op='finish' then
    if p_error is null then perform public.insight_owner_action_apply(p_items,p_at); end if;
    update public.insight_owner_action_jobs set status=case when p_error is null then 'done' else 'failed' end,result=p_result,error=p_error,lease_until=null where id=p_id;
  else return false;
  end if;
  return true;
end $$;

revoke all on function public.insight_owner_action_merge_catalog(jsonb,jsonb), public.insight_owner_action_claim(text), public.insight_owner_action_apply(jsonb,timestamptz), public.insight_owner_action_ack(text,text,uuid,uuid,jsonb,text,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.insight_owner_action_merge_catalog(jsonb,jsonb), public.insight_owner_action_claim(text), public.insight_owner_action_apply(jsonb,timestamptz), public.insight_owner_action_ack(text,text,uuid,uuid,jsonb,text,jsonb,timestamptz) to service_role;

-- INSIGHT's existing owner's catalog is immediately available, including on a new browser.
-- Age is retained. Missing recent article keys do not prove non-membership.
with existing as (
  select item,ord,refreshed_at,(item->>'relation'='owner' or coalesce(item#>>'{owner,urlname}','')='ss_yr') is_owner
  from public.insight_magazine_cache cross join lateral jsonb_array_elements(payload) with ordinality m(item,ord)
  where member_id='owner' and item->>'key' ~ '^m[0-9a-f]{12}$' and item->>'relation' in ('owner','participant')
)
insert into public.insight_owner_action_snapshots(key,value,observed_at)
select 'catalog',jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
  'key',item->>'key','title',item->>'title','thumbnail',case when item->>'coverImageUrl' like 'https://%' then item->>'coverImageUrl' end,
  'owned',is_owner,'relation',item->>'relation'
)) order by is_owner desc,ord),max(refreshed_at) from existing having count(*)>0;
with existing as (
  select distinct m->>'key' as magazine,a->>'key' as article,refreshed_at
  from public.insight_magazine_cache cross join lateral jsonb_array_elements(payload) m
  cross join lateral jsonb_array_elements(case when jsonb_typeof(m->'recentArticles')='array' then m->'recentArticles' else '[]'::jsonb end) a
  where member_id='owner' and m->>'key' ~ '^m[0-9a-f]{12}$' and a->>'key' ~ '^n[0-9a-f]{12}$' and m->>'relation' in ('owner','participant')
), observed as (
  select 'member/'||article||'/'||magazine k,refreshed_at from existing
  union all select 'added/'||article,refreshed_at from existing
)
insert into public.insight_owner_action_snapshots(key,value,observed_at)
select k,'true'::jsonb,max(refreshed_at) from observed group by k;

-- Existing active follows are verified observations. Absence from a bounded historical
-- follower scan is insufficient evidence to insert a negative relationship.
insert into public.insight_owner_action_snapshots(key,value,observed_at)
select 'following/'||lower(substring(actor_url from '^https://note[.]com/([a-zA-Z0-9_-]{1,80})/?$')),'true'::jsonb,max(last_seen_at)
from public.insight_relations where member_id='owner' and direction='followings' and active and last_seen_at is not null
  and actor_url ~ '^https://note[.]com/[a-zA-Z0-9_-]{1,80}/?$'
group by lower(substring(actor_url from '^https://note[.]com/([a-zA-Z0-9_-]{1,80})/?$'));

-- Historical cards from the owner's observed magazines are a distinct, finite archive.
-- Real note feed page numbers, ordering, and completeness never derive from this archive.
with cards as (
  select m->>'key' as magazine,a,refreshed_at,
    lower(substring(a->>'url' from '^https://note[.]com/([a-zA-Z0-9_-]{1,80})/n/n[0-9a-f]{12}/?$')) as creator
  from public.insight_magazine_cache cross join lateral jsonb_array_elements(payload) m
  cross join lateral jsonb_array_elements(case when jsonb_typeof(m->'recentArticles')='array' then m->'recentArticles' else '[]'::jsonb end) a
  where member_id='owner' and a->>'key' ~ '^n[0-9a-f]{12}$' and a->>'title' is not null
), distinct_cards as (
  select distinct on(creator,a->>'key') creator,a,refreshed_at from cards
  where creator is not null and creator!='ss_yr' and rtrim(a->>'url','/')='https://note.com/'||creator||'/n/'||(a->>'key')
  order by creator,a->>'key',refreshed_at desc,magazine
), ordered as (
  select *,row_number() over(partition by creator order by a->>'publishAt' desc nulls last,a->>'key') as position,
    count(*) over(partition by creator) as total from distinct_cards
)
insert into public.insight_owner_action_snapshots(key,value,observed_at)
select 'archive/'||creator||'/'||((position-1)/24+1), jsonb_build_object('source','archive','archived',true,'total',max(total),
 'hasMore',max(position)<max(total),'articles',jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
     'key',a->>'key','title',left(a->>'title',2000),'url',a->>'url','author',creator,'publishAt',a->>'publishAt'
   )) order by position)),max(refreshed_at) from ordered group by creator,((position-1)/24+1);
