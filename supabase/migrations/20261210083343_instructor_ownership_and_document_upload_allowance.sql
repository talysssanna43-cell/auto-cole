BEGIN;

-- Historical/admin expenses remain unassigned until explicitly reconciled.
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS instructor_id uuid
    REFERENCES public.instructors(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS expenses_instructor_id_date_idx
    ON public.expenses(instructor_id, date DESC, created_at DESC)
    WHERE instructor_id IS NOT NULL;

-- A durable issuance allowance bounds new storage independently of claimed file
-- size, abandoned uploads, replacements, URL expiry and uncertain provider errors.
-- 50 capabilities * the existing 20,000,000-byte bucket maximum = 1 GB/account.
-- No automatic reset/refund; exhausting this budget requires staff review.
CREATE TABLE IF NOT EXISTS public.student_document_upload_allowances (
    user_id bigint PRIMARY KEY REFERENCES public.users(id) ON DELETE RESTRICT,
    issued_count integer NOT NULL CHECK (issued_count BETWEEN 1 AND 50),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.student_document_upload_allowances ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.student_document_upload_allowances FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.student_document_upload_allowances TO service_role;

CREATE OR REPLACE FUNCTION public.reserve_student_document_upload(p_user_id bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE reserved_id bigint;
BEGIN
    IF p_user_id IS NULL OR p_user_id <= 0 THEN
        RAISE EXCEPTION 'INVALID_DOCUMENT';
    END IF;
    INSERT INTO public.student_document_upload_allowances(user_id, issued_count)
    VALUES (p_user_id, 1)
    ON CONFLICT (user_id) DO UPDATE
        SET issued_count = student_document_upload_allowances.issued_count + 1,
            updated_at = now()
        WHERE student_document_upload_allowances.issued_count < 50
    RETURNING user_id INTO reserved_id;
    RETURN reserved_id IS NOT NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.reserve_student_document_upload(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_student_document_upload(bigint) TO service_role;

COMMIT;
