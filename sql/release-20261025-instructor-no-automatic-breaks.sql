-- Local preparation only: no deployment and no existing appointments are moved.
-- Adds the explicit admin choice of sixteen consecutive 45-minute lessons,
-- 07:00–19:00, from the existing timetable boundary of 2 November 2026.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SELECT pg_advisory_xact_lock(20260908,1);

DO $preflight$
BEGIN
    IF to_regprocedure('public.assert_lesson_course_schedule(timestamptz,timestamptz,text)') IS NULL
        OR to_regprocedure('public.uses_lesson_course_schedule(timestamptz,text)') IS NULL
        OR to_regprocedure('public.booking_name(text)') IS NULL
        OR NOT EXISTS (SELECT 1 FROM information_schema.columns
            WHERE table_schema='public' AND table_name='instructors' AND column_name='extra_ten_minute_breaks') THEN
        RAISE EXCEPTION 'INSTRUCTOR_NO_BREAKS_PREREQUISITES_MISSING';
    END IF;
END;
$preflight$;

ALTER TABLE public.instructors
    ADD COLUMN IF NOT EXISTS no_automatic_breaks boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.instructors.no_automatic_breaks IS
    'Explicit admin choice: 16 consecutive 45-minute lessons, 07:00–19:00, effective from 2026-11-02.';

DO $constraint$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
        WHERE conrelid='public.instructors'::regclass AND conname='instructors_break_preferences_consistent') THEN
        ALTER TABLE public.instructors ADD CONSTRAINT instructors_break_preferences_consistent
            CHECK (NOT (no_automatic_breaks AND extra_ten_minute_breaks));
    END IF;
END;
$constraint$;

-- Preserve the protection of future appointments and available openings.
-- Changing a profile's timetable never silently rewrites those records.
CREATE OR REPLACE FUNCTION public.protect_instructor_break_preference()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $guard$
BEGIN
    IF (NEW.extra_ten_minute_breaks IS DISTINCT FROM OLD.extra_ten_minute_breaks
        OR NEW.no_automatic_breaks IS DISTINCT FROM OLD.no_automatic_breaks)
        AND EXISTS (
            SELECT 1 FROM public.slots s
            WHERE s.start_at>=greatest(now(),timestamptz '2026-11-02 00:00:00+01')
                AND s.status IN ('available','booked','permis')
                AND (s.instructor_id=OLD.id OR public.booking_name(s.instructor)=public.booking_name(OLD.prenom))
        ) THEN
        RAISE EXCEPTION 'INSTRUCTOR_BREAK_PREFERENCE_HAS_FUTURE_SLOTS';
    END IF;
    RETURN NEW;
END;
$guard$;
DROP TRIGGER IF EXISTS protect_instructor_break_preference ON public.instructors;
CREATE TRIGGER protect_instructor_break_preference
    BEFORE UPDATE OF extra_ten_minute_breaks,no_automatic_breaks ON public.instructors
    FOR EACH ROW EXECUTE FUNCTION public.protect_instructor_break_preference();
REVOKE ALL ON FUNCTION public.protect_instructor_break_preference() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.protect_instructor_break_preference() TO service_role;

CREATE OR REPLACE FUNCTION public.assert_lesson_course_schedule(p_start timestamptz,p_end timestamptz,p_teacher text)
RETURNS void LANGUAGE plpgsql STABLE SET search_path=public,pg_temp AS $schedule$
DECLARE
    local_start timestamp:=p_start AT TIME ZONE 'Europe/Paris';
    local_end timestamp:=p_end AT TIME ZONE 'Europe/Paris';
    duration_minutes numeric:=extract(epoch FROM p_end-p_start)/60;
    start_minutes integer:=extract(hour FROM local_start)*60+extract(minute FROM local_start);
    teacher_key text:=split_part(replace(public.booking_name(p_teacher),'-',' '),' ',1);
    extra_breaks boolean:=false;
    no_breaks boolean:=false;
    matching_profiles integer:=0;
    course integer;
    allowed_starts integer[];
BEGIN
    IF NOT public.uses_lesson_course_schedule(p_start,p_teacher) THEN RETURN; END IF;
    -- Preserve every historical timetable before Monday 2 November.
    IF local_start::date < date '2026-11-02' THEN
        IF teacher_key<>'nail' THEN
            PERFORM public.assert_lesson_break_schedule(p_start,p_end);
            RETURN;
        END IF;
        IF duration_minutes IS NULL OR duration_minutes NOT IN (45,90,135) THEN
            RAISE EXCEPTION 'INVALID_SLOT_DURATION';
        END IF;
        IF local_start::date<>local_end::date OR local_start::time<time '07:00'
            OR local_end::time>time '19:00' THEN RAISE EXCEPTION 'OUTSIDE_WORKING_HOURS'; END IF;
        IF extract(second FROM local_start)<>0 OR extract(second FROM local_end)<>0
            OR (start_minutes-420)%45<>0 THEN RAISE EXCEPTION 'INVALID_SLOT_TIME'; END IF;
        RETURN;
    END IF;
    IF duration_minutes IS NULL OR duration_minutes NOT IN (45,90,135) THEN
        RAISE EXCEPTION 'INVALID_SLOT_DURATION';
    END IF;
    SELECT count(*),coalesce(bool_or(extra_ten_minute_breaks),false),coalesce(bool_or(no_automatic_breaks),false)
        INTO matching_profiles,extra_breaks,no_breaks
        FROM public.instructors
        WHERE split_part(replace(public.booking_name(prenom),'-',' '),' ',1)=teacher_key AND is_active=true;
    IF matching_profiles>1 THEN RAISE EXCEPTION 'AMBIGUOUS_INSTRUCTOR'; END IF;
    IF local_start::date<>local_end::date OR local_start::time<time '07:00'
        OR local_end::time>(CASE WHEN no_breaks OR teacher_key IN ('nail','jean') THEN time '19:00'
            WHEN teacher_key='said' THEN time '19:10'
            WHEN extra_breaks THEN time '20:00' ELSE time '19:40' END)
        THEN RAISE EXCEPTION 'OUTSIDE_WORKING_HOURS'; END IF;
    IF extract(second FROM local_start)<>0 OR extract(second FROM local_end)<>0 THEN
        RAISE EXCEPTION 'INVALID_SLOT_TIME';
    END IF;
    IF no_breaks OR teacher_key IN ('nail','jean') THEN
        allowed_starts:=ARRAY[420,465,510,555,600,645,690,735,780,825,870,915,960,1005,1050,1095];
    ELSIF teacher_key='said' THEN
        allowed_starts:=ARRAY[420,465,510,555,600,645,690,735,780,825,870,915,970,1015,1060,1105];
    ELSIF extra_breaks THEN
        allowed_starts:=ARRAY[420,465,510,565,610,655,720,765,810,855,900,955,1000,1045,1110,1155];
    ELSE
        allowed_starts:=ARRAY[420,465,510,555,620,665,710,755,800,845,890,935,1000,1045,1090,1135];
    END IF;
    FOR course IN 0..(duration_minutes::integer/45-1) LOOP
        IF NOT(start_minutes+course*45=ANY(allowed_starts)) THEN
            RAISE EXCEPTION 'INVALID_SLOT_TIME';
        END IF;
    END LOOP;
END;
$schedule$;
REVOKE ALL ON FUNCTION public.assert_lesson_course_schedule(timestamptz,timestamptz,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.assert_lesson_course_schedule(timestamptz,timestamptz,text) TO service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
