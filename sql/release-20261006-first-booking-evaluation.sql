-- Local preparation only. Requires an explicit owner publication request before installation.
-- Keep existing pupils, contract renewals and the administrator's booking authority unchanged.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $prerequisites$
BEGIN
    IF to_regclass('public.users') IS NULL OR to_regclass('public.reservations') IS NULL
        OR to_regclass('public.support_tickets') IS NULL OR to_regclass('public.student_evaluations') IS NULL
        OR to_regclass('public.student_contracts') IS NULL
        OR NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='users' AND column_name='created_at') THEN
        RAISE EXCEPTION 'INITIAL_EVALUATION_PREREQUISITES_MISSING';
    END IF;
END;
$prerequisites$;

CREATE OR REPLACE FUNCTION public.general_evaluation_answers_complete(p_answers jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=public,pg_temp AS $answers$
DECLARE choices jsonb := '{"experience":["never","private","school","other"],"previousLessons":["none","one-to-five","six-to-nineteen","twenty-plus"],"previousExam":["never","yes"],"otherPermit":["none","am","motorcycle","other"],"code":["obtained","preparing","not-started"],"transmission":["manual","auto","undecided"],"vehicleControls":["yes","a-little","no"],"roadExperience":["regular","occasional","none"],"confidence":["comfortable","some-concern","very-concerned","unsure"],"goal":["work","studies","daily-life","other"],"availability":["weekday","evening","weekend","variable"],"passengerExperience":["frequent","occasional","rare"],"learningInterest":["high","moderate","unsure"],"learningFeeling":["pleased","mixed","concerned","unsure"],"setbackReaction":["ask-and-retry","need-a-break","unsure"],"learningConfidence":["confident","need-support","unsure"],"safetyKnowledge":["some","none","unsure"],"selfAssessment":["beginner","some-experience","experienced","unsure"]}'::jsonb; field text; allowed jsonb;
BEGIN
    IF p_answers IS NULL OR jsonb_typeof(p_answers)<>'object' THEN RETURN false; END IF;
    FOR field,allowed IN SELECT key,value FROM jsonb_each(choices) LOOP
        IF NOT(p_answers ? field) OR jsonb_typeof(p_answers->field)<>'string'
            OR NOT(allowed ? (p_answers->>field)) THEN RETURN false; END IF;
    END LOOP;
    RETURN char_length(btrim(coalesce(p_answers->>'note','')))<=500;
END;
$answers$;

CREATE OR REPLACE FUNCTION public.initial_evaluation_date_valid(p_date text)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=public,pg_temp AS $date$
BEGIN
    IF p_date IS NULL OR btrim(p_date)='' THEN RETURN false; END IF;
    PERFORM p_date::timestamptz;
    RETURN true;
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RETURN false;
END;
$date$;

CREATE OR REPLACE FUNCTION public.assert_first_booking_evaluation(p_email text,p_actor_role text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $gate$
DECLARE v_email text:=lower(trim(p_email)); v_created timestamptz; v_answers jsonb;
    -- Fixed boundary: owner's agreement, never the time at which a later migration is re-run.
    required_from constant timestamptz:='2026-10-06T20:04:43.000Z'::timestamptz;
BEGIN
    IF p_actor_role IS DISTINCT FROM 'student' THEN RETURN; END IF;
    SELECT created_at INTO v_created FROM public.users WHERE lower(email)=v_email;
    IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND'; END IF;
    IF v_created IS NULL OR v_created<required_from THEN RETURN; END IF;
    IF EXISTS(SELECT 1 FROM public.reservations WHERE lower(email)=v_email
        AND status IN ('upcoming','booked','pending','done','completed')) THEN RETURN; END IF;
    SELECT metadata->'evaluation_answers' INTO v_answers FROM public.support_tickets
        WHERE source_reference='evaluation-depart:' || v_email AND user_email=v_email;
    IF public.general_evaluation_answers_complete(v_answers) THEN RETURN; END IF;
    -- The general intake is already locked when a valid official evaluation exists.
    IF EXISTS(SELECT 1 FROM public.student_evaluations WHERE student_email=v_email
        AND evaluated_at IS NOT NULL AND btrim(evaluator_name)<>'' AND recommended_hours>0) THEN RETURN; END IF;
    IF EXISTS(SELECT 1 FROM public.student_contracts c WHERE c.student_email=v_email
        AND c.contract_data->'evaluation'->'sheet_attached'='true'::jsonb
        AND public.initial_evaluation_date_valid(c.contract_data->'evaluation'->>'date')
        AND btrim(coalesce(c.contract_data->'evaluation'->>'evaluator_name',''))<>''
        AND CASE WHEN coalesce(c.contract_data->'evaluation'->>'estimated_hours','') ~ '^[+]?[0-9]+([.][0-9]+)?([eE][+-]?[0-9]+)?$'
            THEN (c.contract_data->'evaluation'->>'estimated_hours')::numeric>0 ELSE false END) THEN RETURN; END IF;
    RAISE EXCEPTION 'INITIAL_EVALUATION_REQUIRED';
END;
$gate$;
REVOKE ALL ON FUNCTION public.general_evaluation_answers_complete(jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.initial_evaluation_date_valid(text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.assert_first_booking_evaluation(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.general_evaluation_answers_complete(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.initial_evaluation_date_valid(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.assert_first_booking_evaluation(text,text) TO service_role;

-- Modify the installed routine in place. Never replace later resource, balance or contract patches.
DO $patch$
DECLARE definition text; anchor text := '    IF NOT FOUND THEN RAISE EXCEPTION ''STUDENT_NOT_FOUND''; END IF;';
    guard text := E'    PERFORM public.assert_first_booking_evaluation(v_email,p_actor_role);\n';
BEGIN
    SELECT pg_get_functiondef('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)'::regprocedure) INTO definition;
    IF position('public.assert_first_booking_evaluation(v_email,p_actor_role)' IN definition)>0 THEN
        IF (length(definition)-length(replace(definition,guard,'')))/length(guard)<>1 THEN
            RAISE EXCEPTION 'INITIAL_EVALUATION_BOOKING_PATCH_REQUIRES_REVIEW';
        END IF;
    ELSE
        IF (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1
            OR position('pg_advisory_xact_lock' IN definition)=0
            OR position('SELECT * INTO v_user FROM public.users' IN definition)=0
            OR position('p_actor_role NOT IN' IN definition)=0 THEN
            RAISE EXCEPTION 'INITIAL_EVALUATION_BOOKING_PATCH_REQUIRES_REVIEW';
        END IF;
        definition:=replace(definition,anchor,anchor || E'\n' || guard);
        EXECUTE definition;
    END IF;
END;
$patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
