create schema if not exists insight_archive_private;
revoke all on schema insight_archive_private from public, anon, authenticated;
create table if not exists insight_archive_private.magazine_month_pages (
 month_start date not null check (extract(day from month_start)=1),
 page integer not null check(page>=1),
 row_count integer not null check(row_count between 1 and 100),
 payload bytea not null,
 passphrase text not null,
 primary key(month_start,page)
);
alter table insight_archive_private.magazine_month_pages enable row level security;
revoke all on table insight_archive_private.magazine_month_pages from public, anon, authenticated;

create or replace function public.insight_magazine_archive_months()
returns table(month text, total bigint) language sql stable security definer set search_path='' as $$
 select to_char(p.month_start,'YYYY-MM'),sum(p.row_count) from insight_archive_private.magazine_month_pages p group by p.month_start order by p.month_start desc
$$;
create or replace function public.insight_magazine_archive_page(p_month date,p_page integer)
returns jsonb language sql stable security definer set search_path='' as $$
 select extensions.pgp_sym_decrypt(p.payload,p.passphrase)::jsonb
 from insight_archive_private.magazine_month_pages p where p.month_start=p_month and p.page=p_page
$$;
revoke all on function public.insight_magazine_archive_months() from public, anon, authenticated;
revoke all on function public.insight_magazine_archive_page(date,integer) from public, anon, authenticated;
grant execute on function public.insight_magazine_archive_months() to service_role;
grant execute on function public.insight_magazine_archive_page(date,integer) to service_role;

-- Copy only. The ordinary notification feed and source table are unchanged.
with numbered as materialized (
 select t.*, ((row_number() over(order by coalesce(t.occurred_at,t.captured_at) desc, t.id desc)-1)/100+1)::integer as archive_page
 from public.insight_notifications t
 where t.member_id='owner' and t.notification_type='magazine_article_added'
 and coalesce(t.occurred_at,t.captured_at)>='2026-10-01 00:00:00+09'::timestamptz
 and coalesce(t.occurred_at,t.captured_at)<'2026-11-01 00:00:00+09'::timestamptz
), buckets as materialized (
 select archive_page,count(*)::integer size,
 jsonb_agg(to_jsonb(n)-'archive_page' order by coalesce(occurred_at,captured_at) desc,id desc)::text as body,
 encode(extensions.gen_random_bytes(32),'hex') as password
 from numbered n group by archive_page
)
insert into insight_archive_private.magazine_month_pages(month_start,page,row_count,payload,passphrase)
select '2026-10-01'::date,archive_page,size,extensions.pgp_sym_encrypt(body,password,'compress-algo=2,compress-level=6,cipher-algo=aes256'),password from buckets
on conflict do nothing;