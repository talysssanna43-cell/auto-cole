-- Local preparation only. Install only on an explicit owner publication request.
-- Future timetable from 1 November 2026 in Europe/Paris, including Nail.
-- No existing slot, reservation, contract, invoice or balance is rewritten.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.uses_lesson_break_schedule(p_start timestamptz,p_teacher text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $schedule$
    SELECT coalesce((p_start AT TIME ZONE 'Europe/Paris')::date>=date '2026-11-01',false);
$schedule$;

-- Part-time bounds keep their original values for lessons before the transition.
CREATE OR REPLACE FUNCTION public.lesson_custom_schedule_for_date(p_schedule jsonb,p_start timestamptz)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $schedule$
    SELECT CASE WHEN jsonb_typeof(p_schedule->'__lesson_break_schedule'->'original_custom_schedule')='object'
        AND (p_schedule->'__lesson_break_schedule'->>'effective_date') ~ '^\d{4}-\d{2}-\d{2}$'
        AND (p_start AT TIME ZONE 'Europe/Paris')::date
            < (p_schedule->'__lesson_break_schedule'->>'effective_date')::date
        THEN p_schedule->'__lesson_break_schedule'->'original_custom_schedule'
        ELSE p_schedule END;
$schedule$;

CREATE OR REPLACE FUNCTION public.assert_lesson_break_schedule(p_start timestamptz,p_end timestamptz)
RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path=public,pg_temp AS $schedule$
DECLARE
    local_start timestamp:=p_start AT TIME ZONE 'Europe/Paris';
    local_end timestamp:=p_end AT TIME ZONE 'Europe/Paris';
    duration_minutes numeric:=extract(epoch FROM p_end-p_start)/60;
    start_minutes integer:=extract(hour FROM local_start)*60+extract(minute FROM local_start);
    course integer;
    -- End boundaries of the previous courses are not bookable starts during pauses.
    starts constant integer[]:=ARRAY[420,465,510,565,610,655,720,765,810,855,900,955,1000,1045,1110,1155];
BEGIN
    IF p_start IS NULL OR p_end IS NULL OR duration_minutes NOT IN (45,90,135)
        OR duration_minutes IS NULL THEN RAISE EXCEPTION 'INVALID_SLOT_DURATION'; END IF;
    IF local_start::date<>local_end::date OR local_start::time<time '07:00'
        OR local_end::time>time '20:00' THEN RAISE EXCEPTION 'OUTSIDE_WORKING_HOURS'; END IF;
    IF extract(second FROM local_start)<>0 OR extract(second FROM local_end)<>0 THEN
        RAISE EXCEPTION 'INVALID_SLOT_TIME';
    END IF;
    -- Every constituent 45-minute course must start on the grid. This also
    -- rejects a 90/135-minute reservation crossing any of the four pauses.
    FOR course IN 0..(duration_minutes::integer/45-1) LOOP
        IF NOT(start_minutes+course*45=ANY(starts)) THEN RAISE EXCEPTION 'INVALID_SLOT_TIME'; END IF;
    END LOOP;
END;
$schedule$;
REVOKE ALL ON FUNCTION public.uses_lesson_break_schedule(timestamptz,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.assert_lesson_break_schedule(timestamptz,timestamptz) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.lesson_custom_schedule_for_date(jsonb,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.uses_lesson_break_schedule(timestamptz,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.assert_lesson_break_schedule(timestamptz,timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.lesson_custom_schedule_for_date(jsonb,timestamptz) TO service_role;

-- Change the installed routine in place to preserve all later booking guards.
DO $booking$
DECLARE
    definition text;
    pair text[];
    old_text text;
    new_text text;
    crlf_text text;
    anchor_count integer;
    crlf_count integer;
    nail_variant text;
    nail_match text;
    nail_count integer:=0;
    marker constant text:='    -- LESSON_BREAK_SCHEDULE_20261011';
    schedule_guard text:=E'    -- LESSON_BREAK_SCHEDULE_20261011\n    v_break_schedule:=public.uses_lesson_break_schedule(p_start_at,v_name);\n    IF v_break_schedule THEN\n        IF v_unit<>45 THEN RAISE EXCEPTION ''INCOMPATIBLE_PLANNING_MODE''; END IF;\n        PERFORM public.assert_lesson_break_schedule(p_start_at,p_end_at);\n    END IF;\n';
BEGIN
    SELECT pg_get_functiondef('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)'::regprocedure) INTO definition;
    IF position('public.assert_first_booking_evaluation(v_email,p_actor_role)' IN definition)=0
        OR position('public.assert_three_course_chain(p_start_at,p_end_at,v_email)' IN definition)=0
        OR position('public.confirm_observed_course_format(v_email)' IN definition)=0
        OR position('v_admin_opening' IN definition)=0
        OR position('pg_advisory_xact_lock(20260908,1)' IN definition)=0 THEN
        RAISE EXCEPTION 'LESSON_BREAK_BOOKING_PREREQUISITES_MISSING';
    END IF;
    -- Preserve either installed historical Nail policy exactly before November.
    -- Production has the unconditional policy; the reviewed local opening
    -- revision also recognizes an explicit administrative-opening exception.
    FOREACH nail_variant IN ARRAY ARRAY[
        'IF NOT v_admin_opening AND v_name=''nail'' AND v_start<1020 AND v_start+v_minutes>900 AND NOT v_special THEN',
        'IF v_name=''nail'' AND v_start<1020 AND v_start+v_minutes>900 AND NOT v_special THEN'
    ] LOOP
        IF position(marker IN definition)>0 THEN
            nail_variant:=replace(nail_variant,'IF ','IF NOT v_break_schedule AND ');
        END IF;
        anchor_count:=(length(definition)-length(replace(definition,nail_variant,'')))/length(nail_variant);
        nail_count:=nail_count+anchor_count;
        IF anchor_count>0 THEN nail_match:=nail_variant; END IF;
    END LOOP;
    IF position(marker IN definition)>0 THEN
        IF (length(definition)-length(replace(definition,schedule_guard,'')))/length(schedule_guard)<>1
            OR position('v_break_schedule boolean := false;' IN definition)=0
            OR position('IF NOT v_break_schedule AND ((v_unit=45' IN definition)=0
            OR position('v_unit=45 AND NOT v_special AND NOT v_break_schedule' IN definition)=0
            OR nail_count<>1
            OR position('CASE WHEN v_break_schedule THEN ''20:00''::time ELSE ''19:00''::time END' IN definition)=0 THEN
            RAISE EXCEPTION 'LESSON_BREAK_BOOKING_PATCH_REQUIRES_REVIEW';
        END IF;
        RETURN;
    END IF;
    IF nail_count<>1 THEN RAISE EXCEPTION 'LESSON_BREAK_BOOKING_NAIL_GUARD_REQUIRES_REVIEW'; END IF;
    FOREACH pair SLICE 1 IN ARRAY ARRAY[
        ['v_start integer; v_unit integer;', 'v_break_schedule boolean := false; v_start integer; v_unit integer;'],
        ['    v_start := extract(hour FROM v_local)*60 + extract(minute FROM v_local);', E'    v_start := extract(hour FROM v_local)*60 + extract(minute FROM v_local);\n' || schedule_guard],
        [E'    IF (v_unit=45 AND v_name IN (''mylene'',''sammy'',''nail'',''daho'') AND NOT v_special)\n       OR (v_unit<>45 AND (v_name NOT IN (''mylene'',''sammy'',''nail'',''daho'') OR v_special)) THEN RAISE EXCEPTION ''INCOMPATIBLE_PLANNING_MODE''; END IF;',
         E'    IF NOT v_break_schedule AND ((v_unit=45 AND v_name IN (''mylene'',''sammy'',''nail'',''daho'') AND NOT v_special)\n       OR (v_unit<>45 AND (v_name NOT IN (''mylene'',''sammy'',''nail'',''daho'') OR v_special))) THEN RAISE EXCEPTION ''INCOMPATIBLE_PLANNING_MODE''; END IF;'],
        ['OR v_end::time>''19:00''::time', 'OR v_end::time>(CASE WHEN v_break_schedule THEN ''20:00''::time ELSE ''19:00''::time END)'],
        ['IF v_unit=45 AND NOT v_special AND (v_start-420)%45<>0', 'IF v_unit=45 AND NOT v_special AND NOT v_break_schedule AND (v_start-420)%45<>0']
    ] LOOP
        old_text:=pair[1]; new_text:=pair[2];
        anchor_count:=(length(definition)-length(replace(definition,old_text,'')))/length(old_text);
        -- The captured production body mixes LF and CRLF. Accept only these
        -- exact multiline spellings and preserve all text outside the patch.
        IF position(E'\n' IN old_text)>0 THEN
            crlf_text:=replace(old_text,E'\n',E'\r\n');
            crlf_count:=(length(definition)-length(replace(definition,crlf_text,'')))/length(crlf_text);
            IF anchor_count+crlf_count<>1 THEN
                RAISE EXCEPTION 'LESSON_BREAK_BOOKING_ANCHOR_REQUIRES_REVIEW: %',old_text;
            END IF;
            IF crlf_count=1 THEN old_text:=crlf_text;new_text:=replace(new_text,E'\n',E'\r\n'); END IF;
        ELSIF anchor_count<>1 THEN
            RAISE EXCEPTION 'LESSON_BREAK_BOOKING_ANCHOR_REQUIRES_REVIEW: %',old_text;
        END IF;
        definition:=replace(definition,old_text,new_text);
    END LOOP;
    definition:=replace(definition,nail_match,replace(nail_match,'IF ','IF NOT v_break_schedule AND '));
    EXECUTE definition;
END;
$booking$;

DO $working_bounds$
DECLARE
    definition text;
    old_text constant text:='v_profile.custom_schedule -> (ARRAY[''lundi'',''mardi'',''mercredi'',''jeudi'',''vendredi'',''samedi'',''dimanche''])[v_day]';
    new_text constant text:='public.lesson_custom_schedule_for_date(v_profile.custom_schedule,p_start_at) -> (ARRAY[''lundi'',''mardi'',''mercredi'',''jeudi'',''vendredi'',''samedi'',''dimanche''])[v_day]';
BEGIN
    SELECT pg_get_functiondef('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)'::regprocedure) INTO definition;
    IF (length(definition)-length(replace(definition,new_text,'')))/length(new_text)=1 THEN RETURN; END IF;
    IF (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 THEN
        RAISE EXCEPTION 'LESSON_BREAK_WORKING_BOUNDS_PATCH_REQUIRES_REVIEW';
    END IF;
    EXECUTE replace(definition,old_text,new_text);
END;
$working_bounds$;

-- Explicit administrative openings inherit the same pauses. No [ADMIN_OPEN]
-- marker can grant a lesson inside a pause after the fixed boundary.
DO $opening$
DECLARE
    definition text;
    pair text[];
    old_text text;
    new_text text;
    marker constant text:='    -- LESSON_BREAK_OPENING_20261011';
    guard text:=E'    -- LESSON_BREAK_OPENING_20261011\n    IF v_break_schedule THEN PERFORM public.assert_lesson_break_schedule(p_start,p_end); END IF;\n';
BEGIN
    SELECT pg_get_functiondef('public.admin_open_planning_slot(timestamptz,timestamptz,text)'::regprocedure) INTO definition;
    IF position('pg_advisory_xact_lock(20260908,1)' IN definition)=0
        OR position('SLOT_HAS_RESERVATIONS' IN definition)=0
        OR position('OVERLAPPING_BLOCK' IN definition)=0 THEN
        RAISE EXCEPTION 'LESSON_BREAK_OPENING_PREREQUISITES_MISSING';
    END IF;
    IF position(marker IN definition)>0 THEN
        IF (length(definition)-length(replace(definition,guard,'')))/length(guard)<>1
            OR position('v_break_schedule boolean := public.uses_lesson_break_schedule(p_start,p_teacher);' IN definition)=0
            OR position('CASE WHEN v_break_schedule THEN time ''20:00'' ELSE time ''19:00'' END' IN definition)=0 THEN
            RAISE EXCEPTION 'LESSON_BREAK_OPENING_PATCH_REQUIRES_REVIEW';
        END IF;
        RETURN;
    END IF;
    FOREACH pair SLICE 1 IN ARRAY ARRAY[
        -- Preserve the surrounding indentation: production uses one leading
        -- space here, while the reviewed source uses four. SQL tokens stay exact.
        ['v_slot public.slots%ROWTYPE;', 'v_break_schedule boolean := public.uses_lesson_break_schedule(p_start,p_teacher); v_slot public.slots%ROWTYPE;'],
        ['(p_end AT TIME ZONE ''Europe/Paris'')::time>''19:00''', '(p_end AT TIME ZONE ''Europe/Paris'')::time>(CASE WHEN v_break_schedule THEN time ''20:00'' ELSE time ''19:00'' END)'],
        ['IF p_end<=now() THEN RAISE EXCEPTION ''SLOT_IN_PAST''; END IF;', guard || 'IF p_end<=now() THEN RAISE EXCEPTION ''SLOT_IN_PAST''; END IF;']
    ] LOOP
        old_text:=pair[1]; new_text:=pair[2];
        IF (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 THEN
            RAISE EXCEPTION 'LESSON_BREAK_OPENING_ANCHOR_REQUIRES_REVIEW: %',old_text;
        END IF;
        definition:=replace(definition,old_text,new_text);
    END LOOP;
    EXECUTE definition;
END;
$opening$;
NOTIFY pgrst,'reload schema';
COMMIT;
