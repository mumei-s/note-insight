-- Do not infer historical dispatch or completion times from lease deadlines.
alter table public.insight_owner_action_jobs
  add column first_claimed_at timestamptz,
  add column finished_at timestamptz;
-- Only member/<article>/<magazine> rows written and verified by a leased job
-- carry a server confirmation. Historical archive seeds remain observations.
alter table public.insight_owner_action_snapshots
  add column confirmed_at timestamptz,
  add column recheck_requested_at timestamptz;
create index insight_owner_action_confirmed_member on public.insight_owner_action_snapshots(key text_pattern_ops)
  where confirmed_at is not null;

create or replace function public.insight_owner_action_resources(q jsonb) returns text[]
language sql immutable security invoker set search_path='' as $$
  select case
    when q->>'action' in ('like','unlike') then array['like/' || (q->>'article')]
    when q->>'action' in ('add','remove','magazine-batch','magazines') then array['magazines/' || (q->>'article')]
    when q->>'action' in ('follow','unfollow') then array['following/' || (q->>'creator')]
    when q->>'action'='status' then array_remove(array['following/' || (q->>'creator')],null) ||
      array(select family || article from jsonb_array_elements_text(q->'articles') a(article)
            cross join (values ('like/','liked'),('magazines/','added')) f(family,field)
            where not q ? 'fields' or (q->'fields') ? f.field)
    else array[]::text[]
  end
$$;
create or replace function public.insight_owner_action_claim(p_worker text,p_writes_only boolean) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare j public.insight_owner_action_jobs;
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
    select p.id from pending p
    where not p.leased and (not p_writes_only or p.writing) and not exists (
      select 1 from pending other
      where other.id<>p.id and other.resources && p.resources and (
        (other.leased and other.writing) or
        -- Preserve submission order of conflicting writes even across lease expiry.
        (other.writing and (not p.writing or (other.created_at,other.id)<(p.created_at,p.id)))
      )
    )
    order by p.writing desc,p.retry,p.last_claimed_at nulls first,p.created_at,p.id
    limit 1
  )
  update public.insight_owner_action_jobs q
     set status='running',lease=gen_random_uuid(),lease_owner=p_worker,
         lease_until=now()+interval '90 seconds',last_claimed_at=clock_timestamp(),
         first_claimed_at=coalesce(q.first_claimed_at,case when q.last_claimed_at is null and q.status='queued' then clock_timestamp() end)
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


alter function public.insight_owner_action_apply(jsonb,timestamptz) rename to insight_owner_action_store;

-- Older collectors also publish picker snapshots outside a job, including reads
-- that started before an interactive write. Their clocks cannot establish
-- whether a conflicting observation is newer than a confirmed note change.
create function public.insight_owner_action_project_read(
  p_items jsonb,p_at timestamptz,p_picker text,p_claimed_at timestamptz,p_complete boolean
) returns void language plpgsql security invoker set search_path='' as $$
declare
  items jsonb:=p_items; article text; prefix text; list_key text; lamp_key text;
  guards jsonb; latest timestamptz; last_recheck timestamptz; clock_at timestamptz;
  entries jsonb; merged jsonb; missing jsonb; disputed boolean; any_added boolean;
  prior_lamp jsonb; sid uuid; seen_at timestamptz;
begin
  -- This owner-only snapshot lock serializes a late read with the atomic write
  -- receipt. Claim scheduling uses a separate lock and never waits on this one.
  perform pg_advisory_xact_lock(231202,6702);
  clock_at:=clock_timestamp();
  seen_at:=least(p_at,clock_at);
  for article in select distinct split_part(k,'/',2) from jsonb_object_keys(items) k
                where k like 'magazines/%' or k like 'added/%'
  loop
    prefix:='member/'||article||'/'; list_key:='magazines/'||article; lamp_key:='added/'||article;
    select jsonb_object_agg(substr(s.key,length(prefix)+1),s.value),max(s.confirmed_at),max(s.recheck_requested_at)
      into guards,latest,last_recheck from public.insight_owner_action_snapshots s
      where s.confirmed_at is not null and s.key like prefix||'%';
    if guards is null then continue; end if;
    entries:=items->list_key;
    missing:='[]'::jsonb;
    if jsonb_typeof(entries)='array' then
      -- A truncated picker can omit a confirmed positive entirely. Restore its
      -- last known label/thumbnail; other magazines keep their incoming order.
      select coalesce(jsonb_agg(coalesce(old.row,catalog.row,jsonb_build_object('key',g.key,'title',g.key))
               ||jsonb_build_object('added',true) order by old.ord nulls last,catalog.ord nulls last,g.key),'[]'::jsonb)
        into missing from jsonb_each(guards) g
        left join lateral (select e.row,e.ord from public.insight_owner_action_snapshots s
          cross join lateral jsonb_array_elements(s.value) with ordinality e(row,ord)
          where s.key=list_key and e.row->>'key'=g.key limit 1) old on true
        left join lateral (select e.row,e.ord from public.insight_owner_action_snapshots s
          cross join lateral jsonb_array_elements(s.value) with ordinality e(row,ord)
          where s.key='catalog' and e.row->>'key'=g.key limit 1) catalog on true
        where g.value='true'::jsonb and not exists(select 1 from jsonb_array_elements(entries) x where x->>'key'=g.key);
    end if;
    if p_picker=article and p_claimed_at>=latest and jsonb_typeof(entries)='array' then
      -- This read started on the server after the write completed. It can
      -- confirm an external change made directly on note, even with clock skew.
      update public.insight_owner_action_snapshots s
         set value=e.row->'added',observed_at=clock_at,confirmed_at=clock_at
        from jsonb_array_elements(entries) e(row)
       where s.key=prefix||(e.row->>'key') and s.confirmed_at is not null
         and jsonb_typeof(e.row->'added')='boolean';
      select coalesce(jsonb_agg(case when guards ? (e.row->>'key') and jsonb_typeof(e.row->'added') is distinct from 'boolean'
              then e.row||jsonb_build_object('added',guards->(e.row->>'key')) else e.row end order by e.ord),'[]'::jsonb)
        into entries from jsonb_array_elements(entries) with ordinality e(row,ord);
      if p_complete is true then
        -- Only the native, complete article picker establishes that a missing
        -- magazine was deleted or is no longer in this owner's available list.
        update public.insight_owner_action_snapshots s
           set value='false'::jsonb,observed_at=clock_at,confirmed_at=null,recheck_requested_at=null
         where s.confirmed_at is not null and s.key like prefix||'%'
           and not exists(select 1 from jsonb_array_elements(entries) x
                          where s.key=prefix||(x->>'key'));
      elsif jsonb_array_length(missing)>0 then
        entries:=entries||missing; items:=jsonb_set(items,array[lamp_key],'true'::jsonb);
      end if;
      perform public.insight_owner_action_store(jsonb_build_object(list_key,entries),clock_at);
      if items ? lamp_key then
        perform public.insight_owner_action_store(jsonb_build_object(lamp_key,items->lamp_key),clock_at);
      end if;
      items:=items-list_key-lamp_key;
      continue;
    end if;

    -- Preserve metadata, original order and all unguarded magazines. A cached
    -- membership value is used only for a specifically confirmed target.
    disputed:=false;
    if jsonb_typeof(entries)='array' then
      select coalesce(jsonb_agg(case when guards ? (e.row->>'key')
               then e.row||jsonb_build_object('added',guards->(e.row->>'key')) else e.row end order by e.ord),'[]'::jsonb),
             coalesce(bool_or(guards ? (e.row->>'key') and jsonb_typeof(e.row->'added')='boolean'
               and (e.row->'added')<>(guards->(e.row->>'key'))),false)
        into merged,disputed from jsonb_array_elements(entries) with ordinality e(row,ord);
      if jsonb_array_length(missing)>0 then merged:=merged||missing; disputed:=true; end if;
      items:=jsonb_set(items,array[list_key],merged);
    else
      merged:='[]'::jsonb;
    end if;
    if items ? lamp_key or disputed then
      select exists(select 1 from jsonb_each(guards) g where g.value='true'::jsonb) or
             exists(select 1 from jsonb_array_elements(merged) e where e->'added'='true'::jsonb) into any_added;
      select s.value into prior_lamp from public.insight_owner_action_snapshots s where s.key=lamp_key;
      if any_added then
        disputed:=disputed or (items->lamp_key='false'::jsonb) is true;
        items:=jsonb_set(items,array[lamp_key],'true'::jsonb);
      elsif disputed or (entries is null and jsonb_typeof(items->lamp_key)='boolean'
                          and (items->lamp_key) is distinct from prior_lamp) then
        -- A status-only aggregate cannot identify which membership changed.
        disputed:=true; items:=items-lamp_key;
      end if;
    end if;
    if disputed and seen_at>latest and (last_recheck is null or last_recheck<clock_at-interval '5 minutes') then
      -- Only an incoming observation can request a recheck. Its own completion
      -- never requests another one. Multiple stale publishers share one request.
      select s.id into sid from public.insight_owner_action_devices d
        join public.insight_member_sessions s on s.id=d.session_id
        join public.insight_access_applications a on a.id=s.application_id
        where s.expires_at>clock_at and s.revoked_at is null and a.note_id='ss_yr'
          and a.status='active' and a.verified_at is not null and a.revoked_at is null
        order by d.created_at desc limit 1;
      if sid is not null then
        if not exists(select 1 from public.insight_owner_action_jobs j where j.status in ('queued','running')
                      and j.expires_at>clock_at and j.request=jsonb_build_object('action','magazines','article',article)) then
          insert into public.insight_owner_action_jobs(id,session_id,request)
            values(gen_random_uuid(),sid,jsonb_build_object('action','magazines','article',article));
        end if;
        update public.insight_owner_action_snapshots s set recheck_requested_at=clock_at
         where s.confirmed_at is not null and s.key like prefix||'%';
      end if;
    end if;
  end loop;
  perform public.insight_owner_action_store(items,seen_at);
end $$;

create function public.insight_owner_action_apply(p_items jsonb,p_at timestamptz) returns void
language sql security invoker set search_path='' as $$
  select public.insight_owner_action_project_read(p_items,p_at,null,null,false)
$$;
revoke all on function public.insight_owner_action_apply(jsonb,timestamptz),public.insight_owner_action_project_read(jsonb,timestamptz,text,timestamptz,boolean) from public,anon,authenticated;
grant execute on function public.insight_owner_action_apply(jsonb,timestamptz),public.insight_owner_action_project_read(jsonb,timestamptz,text,timestamptz,boolean) to service_role;

create or replace function public.insight_owner_action_ack(p_op text,p_worker text,p_id uuid,p_lease uuid,
  p_result jsonb,p_error text,p_items jsonb,p_at timestamptz) returns boolean
language plpgsql security invoker set search_path='' as $$
declare j public.insight_owner_action_jobs; completed timestamptz;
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
