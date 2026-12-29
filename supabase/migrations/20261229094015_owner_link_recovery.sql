-- A 25s heartbeat retains an active job. No periodic queue scans, extra
-- RPCs or new writers. Preserve up to eight previous attempts on the job
-- itself (30-day retention), without worker identifiers or request bodies.
set local lock_timeout='2s';
alter table public.insight_owner_action_jobs
  add column if not exists previous_claims jsonb not null default '[]'::jsonb,
  add column if not exists last_renewed_at timestamptz;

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
         -- With no authorization yet a dead receiver must not block the full queue.
         -- All writes still require the original fenced renew immediately before mutation.
         lease_until=clock_timestamp()+interval '35 seconds',last_claimed_at=clock_timestamp(),
         previous_claims=case when q.last_claimed_at is null then q.previous_claims else
           (case when jsonb_array_length(q.previous_claims)>=8 then q.previous_claims-0 else q.previous_claims end)
           ||jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
             'at',q.last_claimed_at,'renewed',q.last_renewed_at,'until',q.lease_until,
             'exit',case when q.status='running' then 'expired' else 'requeued' end))) end,
         last_renewed_at=null,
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
  if not j.reclaimed and j.request->>'action'='magazine-batch' and not exists (
    select 1 from jsonb_array_elements(j.request->'changes') c where (c->'added') is distinct from 'true'::jsonb
  ) then
    -- A new article usually has no picker yet. Identify requested magazines
    -- owned by this account from the authenticated catalog. A known restricted
    -- or missing picker row cannot grant the shortcut. This hint is neither
    -- membership evidence nor authorization to skip note's write/verification.
    select jsonb_agg(c->>'magazine' order by target.ord) into owned_keys
    from public.insight_owner_action_snapshots catalog
    left join public.insight_owner_action_snapshots picker on picker.key='magazines/'||(j.request->>'article')
    -- An explicit owner flag from a fresh picker of THIS article is usable
    -- when the global catalog has expired. Never promote the picker to a
    -- global grant or use its cached membership to confirm a mutation.
    cross join lateral jsonb_array_elements(case
      when catalog.observed_at>=now()-interval '24 hours' then catalog.value
      when picker.observed_at between now()-interval '60 seconds' and now() then picker.value
      else '[]'::jsonb end) m
    join jsonb_array_elements(j.request->'changes') with ordinality target(c,ord)
      on c->>'magazine'=m->>'key'
    where catalog.key='catalog'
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

create or replace function public.insight_owner_action_ack(p_op text,p_worker text,p_id uuid,p_lease uuid,
  p_result jsonb,p_error text,p_items jsonb,p_at timestamptz) returns boolean
language plpgsql security invoker set search_path='' as $$
declare j public.insight_owner_action_jobs; completed timestamptz;
begin
  select * into j from public.insight_owner_action_jobs where id=p_id and lease=p_lease and lease_owner=p_worker for update;
  if j.id is null then return false; end if;
  -- An acknowledged completion can safely be retried if its HTTP response was lost.
  if p_op='finish' and j.status in ('done','failed') then return true; end if;
  if j.status!='running' or j.lease_until<=clock_timestamp() or j.expires_at<=clock_timestamp() then return false; end if;
  if p_op='renew' then
    update public.insight_owner_action_jobs set lease_until=clock_timestamp()+interval '45 seconds',last_renewed_at=clock_timestamp() where id=p_id;
  elsif p_op='release' then
    update public.insight_owner_action_jobs set status='queued',lease=null,lease_until=null,lease_owner=null where id=p_id;
  elsif p_op='finish' then
    if p_error is null then
      if j.request->>'action' in ('like','unlike','add','remove','magazine-batch','follow','unfollow') then
        perform pg_advisory_xact_lock(231202,6702);
        completed:=clock_timestamp();
        perform public.insight_owner_action_store(p_items,completed);
        -- The Edge Function emits member keys only for individually verified edits.
        update public.insight_owner_action_snapshots s set confirmed_at=completed,recheck_requested_at=null
         where s.key in (select k from jsonb_object_keys(p_items) k where k like 'member/%');
      else
        perform public.insight_owner_action_project_read(p_items,p_at,
          case when j.request->>'action'='magazines' then j.request->>'article' end,j.last_claimed_at,p_result->'complete'='true'::jsonb);
        if j.request->>'action'='magazines' and p_items ? ('magazines/'||(j.request->>'article')) then
          -- Return the same guarded list the next INSIGHT reload will see.
          select jsonb_set(p_result,'{magazines}',s.value) into p_result from public.insight_owner_action_snapshots s
            where s.key='magazines/'||(j.request->>'article');
          select case when jsonb_typeof(s.value)='boolean' then jsonb_set(p_result,'{added}',s.value)
                      else p_result-'added' end into p_result
            from (select (select value from public.insight_owner_action_snapshots
                          where key='added/'||(j.request->>'article')) as value) s;
        end if;
      end if;
    end if;
    update public.insight_owner_action_jobs set status=case when p_error is null then 'done' else 'failed' end,result=p_result,error=p_error,lease_until=null,finished_at=clock_timestamp() where id=p_id;
  else return false;
  end if;
  return true;
end $$;
revoke all on function public.insight_owner_action_claim(text,boolean),
  public.insight_owner_action_ack(text,text,uuid,uuid,jsonb,text,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.insight_owner_action_claim(text,boolean),
  public.insight_owner_action_ack(text,text,uuid,uuid,jsonb,text,jsonb,timestamptz) to service_role;
