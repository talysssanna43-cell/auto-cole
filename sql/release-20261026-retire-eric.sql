-- Prepared locally. Apply only during an expressly authorized Supabase change.
-- Retire Eric from new bookings; keep every lesson, reservation and balance.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SELECT pg_advisory_xact_lock(20260908,1);

ALTER TABLE public.instructors ADD COLUMN IF NOT EXISTS visible_to_students boolean NOT NULL DEFAULT true;
UPDATE public.instructors
SET is_active=false, visible_to_students=false
WHERE split_part(trim(regexp_replace(public.booking_name(translate(prenom,
    U&'\00c0\00c2\00c4\00c9\00c8\00ca\00cb\00ce\00cf\00d4\00d6\00d9\00db\00dc\00c7',
    'AAAEEEEIIOOUUUC')),'[^a-z0-9]+',' ','g')),' ',1)='eric'
  AND (is_active IS DISTINCT FROM false OR visible_to_students IS DISTINCT FROM false);

-- Patch the installed definitions, preserving all intervening booking guards.
-- The explicit name guard also closes the legacy no-profile/available-slot
-- fallback and the exam fallback, without rewriting any existing bookings.
DO $retire$
DECLARE
    signature text;
    definition text;
    lock_fragment text := 'pg_advisory_xact_lock(20260908,1);';
    lock_position integer;
    guard text := $guard$
    -- RETIRE_ERIC_20261026
    IF split_part(trim(regexp_replace(public.booking_name(translate(p_instructor,
        U&'\00c0\00c2\00c4\00c9\00c8\00ca\00cb\00ce\00cf\00d4\00d6\00d9\00db\00dc\00c7',
        'AAAEEEEIIOOUUUC')),'[^a-z0-9]+',' ','g')),' ',1)='eric' THEN
        RAISE EXCEPTION 'INSTRUCTOR_NOT_AVAILABLE';
    END IF;
$guard$;
BEGIN
    FOREACH signature IN ARRAY ARRAY[
        'public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)',
        'public.book_exam_block_atomic(timestamptz,timestamptz,text,text,jsonb,text,text,text)'
    ] LOOP
        IF to_regprocedure(signature) IS NULL THEN
            RAISE EXCEPTION 'RETIRE_ERIC_BOOKING_PREREQUISITE_MISSING: %',signature;
        END IF;
        definition := pg_get_functiondef(signature::regprocedure);
        IF position('RETIRE_ERIC_20261026' IN definition)>0 THEN CONTINUE; END IF;
        lock_position := position(lock_fragment IN lower(definition));
        IF lock_position=0 THEN
            RAISE EXCEPTION 'RETIRE_ERIC_BOOKING_REQUIRES_REVIEW: %',signature;
        END IF;
        EXECUTE substring(definition FROM 1 FOR lock_position+length(lock_fragment)-1)
            || guard || substring(definition FROM lock_position+length(lock_fragment));
    END LOOP;
END;
$retire$;

NOTIFY pgrst,'reload schema';
COMMIT;
