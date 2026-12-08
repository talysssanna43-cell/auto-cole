-- Les remarques internes sont séparées des bilans retournés à l'élève.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.lesson_report_internal_notes (
    reservation_id uuid NOT NULL REFERENCES public.reservations(id) ON DELETE CASCADE,
    student_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    author_key text NOT NULL CHECK (author_key ~ '[^[:space:]]'),
    author_name text NOT NULL CHECK (author_name ~ '[^[:space:]]'),
    lesson_date timestamptz NOT NULL,
    note text NOT NULL CHECK (note ~ '[^[:space:]]' AND char_length(note) <= 1500),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (reservation_id, student_id, author_key)
);

CREATE INDEX IF NOT EXISTS lesson_report_internal_notes_student_history
    ON public.lesson_report_internal_notes (student_id, lesson_date DESC, reservation_id, author_key);

ALTER TABLE public.lesson_report_internal_notes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.lesson_report_internal_notes FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.lesson_report_internal_notes TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
