BEGIN;
SET LOCAL lock_timeout = '5s';

-- Apply after the agency_cash_installments storage migration.
CREATE OR REPLACE FUNCTION public.cash_installment_suspended_students(p_student_emails text[])
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $gate$
    SELECT coalesce(array_agg(DISTINCT lower(btrim(student.email))), ARRAY[]::text[])
    FROM public.agency_cash_installments AS plan
    JOIN public.users AS student ON student.id = plan.student_id
    WHERE lower(btrim(student.email)) = ANY(p_student_emails)
      AND plan.status = 'open'
      AND plan.second_paid_on IS NULL
      AND (statement_timestamp() AT TIME ZONE 'Europe/Paris')::date > plan.second_due_on;
$gate$;
REVOKE ALL ON FUNCTION public.cash_installment_suspended_students(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cash_installment_suspended_students(text[]) TO service_role;

-- Keep cash and Stripe guards compatible with independently patched booking rules.
DO $patch$
DECLARE
    definition text;
    anchor text := '    IF NOT FOUND THEN RAISE EXCEPTION ''STUDENT_NOT_FOUND''; END IF;';
    guard text := E'    IF p_actor_role = ''student'' AND cardinality(public.cash_installment_suspended_students(ARRAY[v_email])) > 0 THEN\n        RAISE EXCEPTION ''CASH_SECOND_INSTALLMENT_OVERDUE'';\n    END IF;';
BEGIN
    SELECT pg_get_functiondef('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)'::regprocedure)
    INTO definition;
    IF position('CASH_SECOND_INSTALLMENT_OVERDUE' IN definition) > 0 THEN
        IF (length(definition) - length(replace(definition, guard, ''))) / length(guard) <> 1 THEN
            RAISE EXCEPTION 'CASH_INSTALLMENT_BOOKING_PATCH_REQUIRES_REVIEW';
        END IF;
    ELSE
        IF (length(definition) - length(replace(definition, anchor, ''))) / length(anchor) <> 1
            OR position('pg_advisory_xact_lock' IN definition) = 0
            OR position('SELECT * INTO v_user FROM public.users' IN definition) = 0 THEN
            RAISE EXCEPTION 'CASH_INSTALLMENT_BOOKING_PATCH_REQUIRES_REVIEW';
        END IF;
        EXECUTE replace(definition, anchor, anchor || E'\n' || guard);
    END IF;
END;
$patch$;

NOTIFY pgrst, 'reload schema';
COMMIT;
