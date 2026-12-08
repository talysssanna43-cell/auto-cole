-- Drafts are private to the staff author and never enter the student report history.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.consecutive_lesson_report_drafts (
    student_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    anchor_reservation_id uuid NOT NULL REFERENCES public.reservations(id) ON DELETE CASCADE,
    author_email text NOT NULL,
    group_key text NOT NULL CHECK (group_key ~ '^[0-9a-f]{64}$'),
    revision integer NOT NULL CHECK (revision > 0),
    draft jsonb NOT NULL CHECK (jsonb_typeof(draft) = 'object'),
    PRIMARY KEY (student_id, author_email, group_key)
);

CREATE INDEX IF NOT EXISTS consecutive_lesson_report_drafts_anchor
    ON public.consecutive_lesson_report_drafts (anchor_reservation_id);

ALTER TABLE public.consecutive_lesson_report_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.consecutive_lesson_report_drafts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.consecutive_lesson_report_drafts TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
