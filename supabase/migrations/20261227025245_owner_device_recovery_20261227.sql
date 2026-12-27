-- Owner action recovery; apply only after isolated SQL tests.
-- The existing queue, rows, 90-second fallback and owner grants are preserved.
begin;
create or replace function public.insight_owner_action_claim(p_worker text,p_writes_only boolean) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  j record;
  owned_keys jsonb;
begin
  perform pg_advisory_xact_lock(231202, 6701);
  update public.insight_owner_action_jobs q set status='failed',error='操作の有効期限が切れました。',lease=null,lease_owner=null,lease_until=null,finished_at=clock_timestamp()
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
    select p.id,p.retry,not exists(select 1 from pending other where other.id<>p.id) as queue_empty from pending p
    where not p.leased and (not p_writes_only or p.writing) and not exists (
      select 1 from pending other
      where other.id<>p.id and other.resources && p.resources and (
        (other.leased and other.writing) or
        -- Preserve submission order of conflicting writes even across lease expiry.
        (other.writing and (not p.writing or (other.created_at,other.id)<(p.created_at,p.id)))
      )
    )
    -- While a magazine request occupies a slot, allow short interactive likes
    -- to pass other recent independent writes. A bounded head start keeps an
    -- older magazine from being starved by a continuous stream of likes.
    order by p.writing desc,p.retry,p.last_claimed_at nulls first,
      p.created_at - case when p.action in ('like','unlike') and exists (
        select 1 from pending m where m.leased and m.action in ('add','remove','magazine-batch')
      ) then interval '15 seconds' else interval '0 seconds' end,
      p.created_at,p.id
    limit 1
  )
  update public.insight_owner_action_jobs q
     set status='running',lease=gen_random_uuid(),lease_owner=p_worker,
         lease_until=now()+interval '90 seconds',last_claimed_at=clock_timestamp(),
         first_claimed_at=coalesce(q.first_claimed_at,case when q.last_claimed_at is null and q.status='queued' then clock_timestamp() end)
    from candidate
   where q.id=candidate.id and (q.status='queued' or (q.status='running' and q.lease_until<=now()))
  returning q.*, candidate.retry as reclaimed, candidate.queue_empty as queue_empty into j;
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
  if j.request->>'action'='magazine-batch' and not exists (
    select 1 from jsonb_array_elements(j.request->'changes') c where (c->'added') is distinct from 'true'::jsonb
  ) then
    -- A new article usually has no picker yet. Identify requested magazines
    -- owned by this account from the authenticated catalog. A known restricted
    -- or missing picker row cannot grant the shortcut. This hint is neither
    -- membership evidence nor authorization to skip note's write/verification.
    select jsonb_agg(c->>'magazine' order by target.ord) into owned_keys
    from public.insight_owner_action_snapshots catalog
    cross join lateral jsonb_array_elements(catalog.value) m
    join jsonb_array_elements(j.request->'changes') with ordinality target(c,ord)
      on c->>'magazine'=m->>'key'
    left join public.insight_owner_action_snapshots picker on picker.key='magazines/'||(j.request->>'article')
    where catalog.key='catalog' and catalog.observed_at>=now()-interval '24 hours'
      and m->'owned'='true'::jsonb and m->'editable' is distinct from 'false'::jsonb
      and m->>'relation' is distinct from 'participant'
      and (picker.key is null or exists (
        select 1 from jsonb_array_elements(picker.value) entry
        where entry->>'key'=c->>'magazine' and entry->'editable' is distinct from 'false'::jsonb
          and entry->'owned' is distinct from 'false'::jsonb and entry->>'relation' is distinct from 'participant'
      ));
  end if;
  return jsonb_build_object('id',j.id,'lease',j.lease,'request',j.request) ||
    case when j.reclaimed then jsonb_build_object('reclaimed',true) else '{}'::jsonb end ||
    case when j.queue_empty then jsonb_build_object('queueEmpty',true) else '{}'::jsonb end ||
    case when owned_keys is null then '{}'::jsonb else jsonb_build_object('ownedMagazines',owned_keys) end;
end $$;


-- Batch only jobs already inserted by authenticated owner requests. No scan,
-- notification registration, additional table, or general queue polling.
create or replace function public.insight_owner_push_due_batch(p_jobs uuid[])
returns table(endpoint_hash text, endpoint text)
language sql security invoker set search_path='' as $$
  update public.insight_owner_push_endpoints e set last_sent_at=clock_timestamp()
  from public.insight_member_sessions s join public.insight_access_applications a on a.id=s.application_id
  where cardinality(p_jobs) between 1 and 40
    and s.id=e.session_id and s.revoked_at is null and s.expires_at>now()
    and a.note_id='ss_yr' and a.status='active' and a.verified_at is not null and a.revoked_at is null
    and (e.last_sent_at is null or e.last_sent_at<now()-interval '2 minutes')
    and exists(select 1 from public.insight_owner_action_jobs j where j.id=any(p_jobs) and
      j.expires_at>now() and (j.status='queued' or (j.status='running' and j.lease_until<=now()))
      and j.request->>'action' in ('like','unlike','magazine-batch','add','remove','follow','unfollow'))
  returning e.endpoint_hash,e.endpoint;
$$;
revoke all on function public.insight_owner_push_due_batch(uuid[]) from public,anon,authenticated;
grant execute on function public.insight_owner_push_due_batch(uuid[]) to service_role;
commit;
