-- The same lease/ack protocol supports independent interactive actions on older devices.
-- A status read observes both lamps for each article. All magazine edits for an
-- article also affect its aggregate "added" lamp and must be ordered together.
alter table public.insight_owner_action_jobs add column last_claimed_at timestamptz;

create function public.insight_owner_action_resources(q jsonb) returns text[]
language sql immutable security invoker set search_path='' as $$
  select case
    when q->>'action' in ('like','unlike') then array['like/' || (q->>'article')]
    when q->>'action' in ('add','remove','magazine-batch','magazines') then array['magazines/' || (q->>'article')]
    when q->>'action' in ('follow','unfollow') then array['following/' || (q->>'creator')]
    when q->>'action'='status' then array_remove(array['following/' || (q->>'creator')],null) ||
      array(select family || article from jsonb_array_elements_text(q->'articles') a(article)
            cross join (values ('like/'),('magazines/')) f(family))
    else array[]::text[]
  end
$$;
revoke all on function public.insight_owner_action_resources(jsonb) from public,anon,authenticated;
grant execute on function public.insight_owner_action_resources(jsonb) to service_role;

create or replace function public.insight_owner_action_claim(p_worker text) returns jsonb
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

  with pending as materialized (
    select q.id,q.created_at,q.last_claimed_at,
           (q.status='running' and q.lease_until>now()) as leased,
           (q.status='running' or q.last_claimed_at is not null) as retry,
           q.request->>'action' in ('like','unlike','add','remove','magazine-batch','follow','unfollow') as writing,
           public.insight_owner_action_resources(q.request) as resources
    from public.insight_owner_action_jobs q where q.status in ('queued','running')
  ), candidate as (
    select p.id from pending p
    where not p.leased and not exists (
      select 1 from pending other
      where other.id<>p.id and other.resources && p.resources and (
        -- An active overlapping reader or writer must finish before the next write.
        (other.leased and (other.writing or p.writing)) or
        -- Preserve submission order of conflicting writes even across lease expiry.
        (other.writing and (not p.writing or (other.created_at,other.id)<(p.created_at,p.id)))
      )
    )
    order by p.writing desc,p.retry,p.last_claimed_at nulls first,p.created_at,p.id
    limit 1
  )
  update public.insight_owner_action_jobs q
     set status='running',lease=gen_random_uuid(),lease_owner=p_worker,
         lease_until=now()+interval '90 seconds',last_claimed_at=now()
    from candidate
   where q.id=candidate.id and (q.status='queued' or (q.status='running' and q.lease_until<=now()))
  returning q.* into j;
  if not found then return null; end if;
  return jsonb_build_object('id',j.id,'lease',j.lease,'request',j.request);
end $$;
