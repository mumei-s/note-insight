-- A busy device reserves its second execution slot for interactive writes.
-- Older collectors and older Edge Function versions keep the original signature.
create or replace function public.insight_owner_action_claim(p_worker text,p_writes_only boolean) returns jsonb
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
    select q.id,q.created_at,q.last_claimed_at,q.request->>'action' as action,
           (q.status='running' and q.lease_until>now()) as leased,
           (q.status='running' or q.last_claimed_at is not null) as retry,
           q.request->>'action' in ('like','unlike','add','remove','magazine-batch','follow','unfollow') as writing,
           public.insight_owner_action_resources(q.request) as resources
    from public.insight_owner_action_jobs q where q.status in ('queued','running')
  ), candidate as (
    select p.id from pending p
    where not p.leased and (not p_writes_only or p.writing) and not exists (
      select 1 from pending other
      where other.id<>p.id and other.resources && p.resources and (
        -- A legacy status reader publishes per-article magazine snapshots even
        -- outside its lease. Let it drain before an overlapping magazine change.
        (other.leased and (other.writing or (other.action='status' and
          p.action in ('magazine-batch','add','remove')))) or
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
  if j.request->>'action' in ('like','unlike','add','remove','magazine-batch','follow','unfollow') then
    -- Superseded reads have no note-side effects. Keep their receipt IDs and
    -- re-read after the write. Their previous worker can no longer finish them.
    update public.insight_owner_action_jobs other
       set status='queued',lease=null,lease_owner=null,lease_until=null
     where other.status='running' and other.request->>'action' in ('status','magazines')
       and public.insight_owner_action_resources(other.request) &&
           public.insight_owner_action_resources(j.request);
  end if;
  return jsonb_build_object('id',j.id,'lease',j.lease,'request',j.request);
end $$;

revoke all on function public.insight_owner_action_claim(text,boolean) from public,anon,authenticated;
grant execute on function public.insight_owner_action_claim(text,boolean) to service_role;

create or replace function public.insight_owner_action_claim(p_worker text) returns jsonb
language sql security invoker set search_path='' as $$
  select public.insight_owner_action_claim(p_worker,false)
$$;
