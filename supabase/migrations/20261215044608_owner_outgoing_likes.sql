-- Rollback: drop trigger insight_owner_outgoing_like_completion on public.insight_owner_action_snapshots.
-- Do not remove saved history or manually managed completions on rollback.
create index if not exists insight_owner_like_incoming_actor_idx
  on public.insight_public_likes (actor_url,liked_at desc,article_key,liker_key)
  where member_id='owner' and actor_url is not null and liked_at is not null;

create or replace function public.insight_owner_outgoing_like_completion() returns trigger
language plpgsql security invoker set search_path='' as $$
declare creator text; article text; action_at timestamptz; inbound record;
begin
  creator:=new.value->>'creator'; article:=new.value->>'article';
  if coalesce(article,'') !~ '^n[0-9a-f]{12}$' or
     coalesce(creator,'') !~ '^[a-z0-9_-]{1,80}$' or creator='ss_yr' then return new; end if;
  action_at:=(new.value->>'at')::timestamptz;
  if action_at is null then return new; end if;
  if new.value->>'source'='native' then
    perform public.insight_owner_action_store(jsonb_build_object('liked/'||article,new.value->'liked'),action_at);
  end if;
  if new.value->'liked' is distinct from 'true'::jsonb then return new; end if;
  -- One outbound like handles the newest already-known incoming like only.
  -- Never infer identity from the display name or mass-close earlier rows.
  select l.article_key,l.liker_key into inbound
    from public.insight_public_likes l
   where l.member_id='owner' and l.actor_url in ('https://note.com/'||creator,'https://note.com/'||creator||'/')
     and l.liked_at<=action_at
   order by l.liked_at desc,l.article_key,l.liker_key
   limit 1;
  if not found then return new; end if;
  insert into public.insight_manual_completions(member_id,creator_urlname,item_type,item_key,completed_at)
    values('owner','ss_yr','like',inbound.article_key||':'||inbound.liker_key,action_at)
    on conflict(member_id,creator_urlname,item_type,item_key) do nothing;
  return new;
end $$;
revoke all on function public.insight_owner_outgoing_like_completion() from public,anon,authenticated;
grant execute on function public.insight_owner_outgoing_like_completion() to service_role;

drop trigger if exists insight_owner_outgoing_like_completion on public.insight_owner_action_snapshots;
create trigger insight_owner_outgoing_like_completion after insert on public.insight_owner_action_snapshots
for each row when (new.key like 'outgoing-like/%') execute function public.insight_owner_outgoing_like_completion();
