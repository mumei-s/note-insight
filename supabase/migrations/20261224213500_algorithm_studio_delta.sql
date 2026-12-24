-- Advance each member observation atomically. Preserve at most three earlier
-- observation timestamps without new history rows or periodic writes.
create or replace function public.insight_studio_save_delta(p_member text,p_rows jsonb)
returns integer language sql volatile security invoker set search_path=public as $$
with incoming as (
 select distinct on (kind,surface_key) p_member member_id,kind,surface_key,observed_at,payload
 from jsonb_to_recordset(p_rows) as r(kind text,surface_key text,observed_at timestamptz,payload jsonb)
 where kind in ('home','popular','new','paste') and p_member<>'public'
 order by kind,surface_key,observed_at desc limit 12
), changed as (
 insert into public.insight_studio_observations as old(member_id,kind,surface_key,observed_at,payload)
 select member_id,kind,surface_key,observed_at,payload from incoming
 on conflict(member_id,kind,surface_key) do update set
 observed_at=excluded.observed_at,
 payload=excluded.payload||jsonb_build_object('history',
    (select coalesce(jsonb_agg(h.value order by h.ordinality),'[]'::jsonb)
     from jsonb_array_elements(jsonb_build_array(jsonb_build_object('at',old.observed_at,'data',old.payload-'history'))||coalesce(old.payload->'history','[]'::jsonb)) with ordinality h(value,ordinality)
     where h.ordinality<=3))
 where old.observed_at<excluded.observed_at
 returning 1
)
select count(*)::integer from changed;
$$;
revoke all on function public.insight_studio_save_delta(text,jsonb) from public,anon,authenticated;
grant execute on function public.insight_studio_save_delta(text,jsonb) to service_role;
