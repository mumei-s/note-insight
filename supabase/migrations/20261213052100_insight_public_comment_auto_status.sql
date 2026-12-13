-- Only job metadata. Comment history remains in the existing INSIGHT tables.
create table if not exists public.insight_comment_auto_status (
  scope text primary key check (scope = 'owner'),
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  last_manual_success_at timestamptz,
  last_state text check (last_state in ('ok', 'partial'))
);
alter table public.insight_comment_auto_status enable row level security;
revoke all on public.insight_comment_auto_status from public, anon, authenticated;
grant select, insert, update on public.insight_comment_auto_status to service_role;
