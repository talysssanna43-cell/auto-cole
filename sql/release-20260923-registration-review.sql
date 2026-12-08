begin;

alter table public.inscription_notifications
    add column if not exists code_obtained boolean,
    add column if not exists admin_reviewed_at timestamptz,
    add column if not exists admin_reviewed_by text;

create index if not exists idx_inscription_notifications_admin_review
on public.inscription_notifications(admin_reviewed_at, created_at desc);

notify pgrst, 'reload schema';

commit;
