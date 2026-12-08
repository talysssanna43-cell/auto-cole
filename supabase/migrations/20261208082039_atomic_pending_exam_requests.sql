-- Fail without changing customer records if pre-existing duplicates need review.
BEGIN;
DO $$ BEGIN
    IF to_regclass('public.exam_requests') IS NOT NULL THEN
        CREATE UNIQUE INDEX exam_requests_one_pending_student
            ON public.exam_requests (lower(trim(student_email))) WHERE status = 'pending';
    END IF;
    IF to_regclass('public.contact_requests') IS NOT NULL THEN
        CREATE UNIQUE INDEX exam_requests_fallback_one_pending_student
            ON public.contact_requests (lower(trim(email)))
            WHERE sujet = 'Demande permis à planifier' AND status = 'exam_pending';
    END IF;
    IF to_regclass('public.exam_results') IS NOT NULL THEN
        CREATE UNIQUE INDEX exam_results_one_student_date
            ON public.exam_results (lower(trim(student_email)),exam_date);
    END IF;
END $$;
COMMIT;
