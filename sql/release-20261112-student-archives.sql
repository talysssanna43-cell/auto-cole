begin;

create table if not exists public.student_account_archives (
    user_id bigint primary key references public.users(id) on delete cascade,
    archived_at timestamptz not null default now()
);

alter table public.student_account_archives enable row level security;
revoke all on table public.student_account_archives from public, anon, authenticated;
grant select, insert, delete on table public.student_account_archives to service_role;

create or replace function public.student_general_message_recipients(p_excluded_admin text)
returns text[]
language sql
stable
set search_path = pg_catalog, public
as $$
    select coalesce(array_agg(distinct lower(btrim(u.email)) order by lower(btrim(u.email))), array[]::text[])
    from public.users u
    where u.is_admin is not true
      and u.account_deleted_at is null
      and lower(btrim(u.email)) <> coalesce(lower(btrim(p_excluded_admin)), '')
      and btrim(u.email) ~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+\.[^[:space:]@,;<>]+$'
      and not exists (
          select 1
          from public.student_account_archives a
          join public.users archived on archived.id = a.user_id
          where archived.account_deleted_at is null
            and lower(btrim(archived.email)) = lower(btrim(u.email))
      )
      and not exists (
          select 1 from public.instructors i where lower(btrim(i.email)) = lower(btrim(u.email))
      )
      and not exists (
          select 1 from public.staff_accounts s where lower(btrim(s.email)) = lower(btrim(u.email))
      );
$$;

revoke all on function public.student_general_message_recipients(text) from public, anon, authenticated;
grant execute on function public.student_general_message_recipients(text) to service_role;

notify pgrst, 'reload schema';
commit;
