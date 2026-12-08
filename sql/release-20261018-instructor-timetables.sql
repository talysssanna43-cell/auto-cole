-- Future-dated instructor timetable. No site deployment is part of this migration.
-- From 2 November 2026, sixteen 45-minute lessons start at 07:00.
-- The default grid ends at 19:40; the optional four-break grid ends at 20:00.
-- Existing appointments and their IDs, times, reservations and course balances are untouched.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SELECT pg_advisory_xact_lock(20260908,1);

-- Guard student accounts, reservations, lesson contracts and existing slots.
CREATE TEMP TABLE instructor_timetable_business_before ON COMMIT DROP AS
SELECT
    (SELECT md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb)::text) FROM public.users t) users_hash,
    (SELECT md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb)::text) FROM public.reservations t) reservations_hash,
    (SELECT md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb)::text) FROM public.lesson_contracts t) contracts_hash,
    (SELECT md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb)::text) FROM public.slots t) slots_hash;

DO $preflight$
DECLARE booking_definition text; opening_definition text;
BEGIN
    SELECT pg_get_functiondef('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)'::regprocedure)
        INTO booking_definition;
    SELECT pg_get_functiondef('public.admin_open_planning_slot(timestamptz,timestamptz,text)'::regprocedure)
        INTO opening_definition;
    IF position('NAIL_NOVEMBER_20261016' IN booking_definition)=0
        OR position('NAIL_NOVEMBER_OPENING_20261016' IN opening_definition)=0
        OR to_regprocedure('public.assert_lesson_course_schedule(timestamptz,timestamptz,text)') IS NULL
        OR to_regclass('public.lesson_schedule_migration_runs') IS NULL THEN
        RAISE EXCEPTION 'INSTRUCTOR_TIMETABLE_PREREQUISITES_MISSING';
    END IF;
END;
$preflight$;

-- A newly created instructor follows the two 20-minute pauses by default.
-- The admin may select the additional 10-minute morning and afternoon pauses.
ALTER TABLE public.instructors
    ADD COLUMN IF NOT EXISTS extra_ten_minute_breaks boolean NOT NULL DEFAULT false;

-- A timetable choice can be changed until future lessons/openings exist.
-- Once slots exist, changing the choice requires an explicit rescheduling review.
CREATE OR REPLACE FUNCTION public.protect_instructor_break_preference()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $guard$
BEGIN
    IF NEW.extra_ten_minute_breaks IS DISTINCT FROM OLD.extra_ten_minute_breaks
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
    BEFORE UPDATE OF extra_ten_minute_breaks ON public.instructors
    FOR EACH ROW EXECUTE FUNCTION public.protect_instructor_break_preference();
REVOKE ALL ON FUNCTION public.protect_instructor_break_preference() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.protect_instructor_break_preference() TO service_role;

CREATE OR REPLACE FUNCTION public.uses_lesson_break_schedule(p_start timestamptz,p_teacher text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $schedule$
    SELECT public.uses_lesson_course_schedule(p_start,p_teacher)
        AND CASE WHEN (p_start AT TIME ZONE 'Europe/Paris')::date < date '2026-11-02'
            THEN split_part(public.booking_name(p_teacher),' ',1)<>'nail'
            ELSE split_part(replace(public.booking_name(p_teacher),'-',' '),' ',1) NOT IN ('nail','jean') END;
$schedule$;

CREATE OR REPLACE FUNCTION public.assert_lesson_course_schedule(p_start timestamptz,p_end timestamptz,p_teacher text)
RETURNS void LANGUAGE plpgsql STABLE SET search_path=public,pg_temp AS $schedule$
DECLARE
    local_start timestamp:=p_start AT TIME ZONE 'Europe/Paris';
    local_end timestamp:=p_end AT TIME ZONE 'Europe/Paris';
    duration_minutes numeric:=extract(epoch FROM p_end-p_start)/60;
    start_minutes integer:=extract(hour FROM local_start)*60+extract(minute FROM local_start);
    teacher_key text:=split_part(replace(public.booking_name(p_teacher),'-',' '),' ',1);
    extra_breaks boolean:=false;
    matching_profiles integer:=0;
    course integer;
    allowed_starts integer[];
BEGIN
    IF NOT public.uses_lesson_course_schedule(p_start,p_teacher) THEN RETURN; END IF;
    -- Preserve the published 1 November rules until Monday 2 November.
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
    IF teacher_key NOT IN ('nail','jean','said') THEN
        SELECT count(*),coalesce(bool_or(extra_ten_minute_breaks),false)
            INTO matching_profiles,extra_breaks
            FROM public.instructors
            WHERE public.booking_name(prenom)=teacher_key AND is_active=true;
        IF matching_profiles>1 THEN RAISE EXCEPTION 'AMBIGUOUS_INSTRUCTOR'; END IF;
    END IF;
    IF local_start::date<>local_end::date OR local_start::time<time '07:00'
        OR local_end::time>(CASE WHEN teacher_key IN ('nail','jean') THEN time '19:00'
            WHEN teacher_key='said' THEN time '19:10'
            WHEN extra_breaks THEN time '20:00' ELSE time '19:40' END)
        THEN RAISE EXCEPTION 'OUTSIDE_WORKING_HOURS'; END IF;
    IF extract(second FROM local_start)<>0 OR extract(second FROM local_end)<>0 THEN
        RAISE EXCEPTION 'INVALID_SLOT_TIME';
    END IF;
    IF teacher_key IN ('nail','jean') THEN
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

-- The installed booking and admin-opening routines contain subsequent safety
-- guards. Replace only the three known timetable anchors, never their bodies.
DO $patch$
DECLARE definition text; old_text text; new_text text;
BEGIN
    SELECT pg_get_functiondef('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)'::regprocedure)
        INTO definition;
    IF position('INSTRUCTOR_TIMETABLE_20261018' IN definition)=0 THEN
        old_text:='CASE WHEN v_break_schedule THEN ''20:00''::time ELSE ''19:00''::time END';
        IF (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 THEN
            RAISE EXCEPTION 'INSTRUCTOR_TIMETABLE_BOOKING_ANCHOR_REQUIRES_REVIEW';
        END IF;
        definition:=replace(definition,old_text,'time ''20:00''');
        old_text:='PERFORM public.assert_lesson_course_schedule(p_start_at,p_end_at,v_name);';
        IF (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 THEN
            RAISE EXCEPTION 'INSTRUCTOR_TIMETABLE_BOOKING_GUARD_REQUIRES_REVIEW';
        END IF;
        definition:=replace(definition,old_text,
            E'-- INSTRUCTOR_TIMETABLE_20261018\n        PERFORM public.assert_lesson_course_schedule(p_start_at,p_end_at,v_name);');
        EXECUTE definition;
    END IF;

    SELECT pg_get_functiondef('public.admin_open_planning_slot(timestamptz,timestamptz,text)'::regprocedure)
        INTO definition;
    IF position('INSTRUCTOR_TIMETABLE_OPENING_20261018' IN definition)=0 THEN
        old_text:='v_break_schedule boolean := public.uses_lesson_break_schedule(p_start,p_teacher);';
        IF (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 THEN
            RAISE EXCEPTION 'INSTRUCTOR_TIMETABLE_OPENING_MODE_REQUIRES_REVIEW';
        END IF;
        definition:=replace(definition,old_text,
            'v_break_schedule boolean := public.uses_lesson_course_schedule(p_start,p_teacher);');
        old_text:='PERFORM public.assert_lesson_break_schedule(p_start,p_end);';
        IF (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 THEN
            RAISE EXCEPTION 'INSTRUCTOR_TIMETABLE_OPENING_GUARD_REQUIRES_REVIEW';
        END IF;
        definition:=replace(definition,old_text,
            E'-- INSTRUCTOR_TIMETABLE_OPENING_20261018\n    PERFORM public.assert_lesson_course_schedule(p_start,p_end,p_teacher);');
        old_text:='CASE WHEN v_break_schedule THEN time ''20:00'' ELSE time ''19:00'' END';
        IF (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 THEN
            RAISE EXCEPTION 'INSTRUCTOR_TIMETABLE_OPENING_BOUNDS_REQUIRES_REVIEW';
        END IF;
        definition:=replace(definition,old_text,'time ''20:00''');
        EXECUTE definition;
    END IF;
END;
$patch$;

-- Saïd currently has four afternoon days and three closed days. Keep the
-- closed days and the historical transition snapshot; change only future
-- bounds for his four working days. Abort if that profile has since changed.
DO $profile$
DECLARE teacher public.instructors%ROWTYPE; new_schedule jsonb; day_name text;
    v_revision constant text:='instructor-timetables-20261102-v1';
BEGIN
    LOCK TABLE public.instructors,public.lesson_schedule_migration_runs,
        public.lesson_schedule_change_audit IN SHARE ROW EXCLUSIVE MODE;
    IF EXISTS(SELECT 1 FROM public.lesson_schedule_migration_runs r WHERE r.revision=v_revision) THEN RETURN; END IF;
    SELECT * INTO teacher FROM public.instructors
        WHERE public.booking_name(prenom)='said' AND is_active=true FOR UPDATE;
    IF NOT FOUND OR teacher.work_schedule<>'part_time'
        OR (SELECT count(*) FROM public.instructors WHERE public.booking_name(prenom)='said' AND is_active=true)<>1 THEN
        RAISE EXCEPTION 'SAID_PROFILE_REQUIRES_REVIEW';
    END IF;
    new_schedule:=teacher.custom_schedule;
    FOREACH day_name IN ARRAY ARRAY['mardi','mercredi','jeudi','vendredi'] LOOP
        IF new_schedule->day_name->>'start' IS DISTINCT FROM '13:30'
            OR new_schedule->day_name->>'end' IS DISTINCT FROM '20:00' THEN
            RAISE EXCEPTION 'SAID_WORKING_DAY_REQUIRES_REVIEW: %',day_name;
        END IF;
        new_schedule:=jsonb_set(new_schedule,ARRAY[day_name,'start'],'"07:00"'::jsonb);
        new_schedule:=jsonb_set(new_schedule,ARRAY[day_name,'end'],'"19:10"'::jsonb);
    END LOOP;
    IF EXISTS(SELECT 1 FROM jsonb_each(new_schedule) x(day,value)
        WHERE day IN ('lundi','samedi','dimanche')
            AND (value->>'start' IS NOT NULL OR value->>'end' IS NOT NULL)) THEN
        RAISE EXCEPTION 'SAID_CLOSED_DAY_REQUIRES_REVIEW';
    END IF;
    UPDATE public.instructors SET custom_schedule=new_schedule WHERE id=teacher.id;
    INSERT INTO public.lesson_schedule_change_audit(revision,record_kind,record_id,before_state,after_state)
        VALUES(v_revision,'instructor',teacher.id,to_jsonb(teacher),
            to_jsonb(teacher)||jsonb_build_object('custom_schedule',new_schedule));
    INSERT INTO public.lesson_schedule_migration_runs(revision,effective_date,slots_recorded,slots_moved,instructors_updated)
        VALUES(v_revision,date '2026-11-02',0,0,1);
END;
$profile$;

DO $verify_business$
DECLARE before_hashes record; after_hashes record;
BEGIN
    SELECT * INTO before_hashes FROM instructor_timetable_business_before;
    SELECT
        (SELECT md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb)::text) FROM public.users t) users_hash,
        (SELECT md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb)::text) FROM public.reservations t) reservations_hash,
        (SELECT md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb)::text) FROM public.lesson_contracts t) contracts_hash,
        (SELECT md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb)::text) FROM public.slots t) slots_hash
    INTO after_hashes;
    IF row(before_hashes.users_hash,before_hashes.reservations_hash,before_hashes.contracts_hash,before_hashes.slots_hash)
        IS DISTINCT FROM row(after_hashes.users_hash,after_hashes.reservations_hash,after_hashes.contracts_hash,after_hashes.slots_hash) THEN
        RAISE EXCEPTION 'INSTRUCTOR_TIMETABLE_STUDENT_COURSE_DATA_CHANGED';
    END IF;
END;
$verify_business$;

NOTIFY pgrst,'reload schema';
COMMIT;
