-- Install only when the owner authorizes the database correction.
-- This changes no instructor, slot, reservation, balance or contract row.
-- Admin booking may use a proven historical instructor without an instructors
-- profile. Student availability and explicit inactive profiles remain unchanged.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $historical_instructor$
DECLARE
    definition text;
    function_oid oid := 'public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)'::regprocedure;
    previous_acl aclitem[];
    old_guard constant text := E'    IF (v_profile.id IS NOT NULL AND NOT coalesce(v_profile.is_active,false)) OR\n       (v_profile.id IS NULL AND NOT EXISTS (SELECT 1 FROM public.slots WHERE booking_name(instructor)=v_name AND status=''available'' AND start_at<=p_start_at AND end_at>=p_end_at)) THEN\n        RAISE EXCEPTION ''INSTRUCTOR_NOT_AVAILABLE'';\n    END IF;';
    new_guard constant text := E'    -- ADMIN_HISTORICAL_INSTRUCTOR_20261012\n    IF (v_profile.id IS NOT NULL AND NOT coalesce(v_profile.is_active,false)) OR\n       (v_profile.id IS NULL\n        AND NOT EXISTS (SELECT 1 FROM public.slots WHERE booking_name(instructor)=v_name AND status=''available'' AND start_at<=p_start_at AND end_at>=p_end_at)\n        AND NOT (p_actor_role=''admin''\n            AND v_name IN (''nail'',''sammy'',''mylene'',''jean'')\n            AND EXISTS (SELECT 1 FROM public.slots WHERE booking_name(instructor)=v_name))) THEN\n        RAISE EXCEPTION ''INSTRUCTOR_NOT_AVAILABLE'';\n    END IF;';
    old_count integer;
    new_count integer;
    old_crlf text := replace(old_guard,E'\n',E'\r\n');
    new_crlf text := replace(new_guard,E'\n',E'\r\n');
    matched_guard text;
    replacement_guard text;
BEGIN
    SELECT pg_get_functiondef(p.oid),p.proacl INTO definition,previous_acl
    FROM pg_proc p WHERE p.oid=function_oid AND p.prosecdef IS TRUE
        AND p.proconfig @> ARRAY['search_path=public, pg_temp'];
    IF definition IS NULL OR position('pg_advisory_xact_lock(20260908,1)' IN definition)=0
        OR position('p_actor_role NOT IN (''student'',''admin'')' IN definition)=0
        OR position('public.confirm_observed_course_format(v_email)' IN definition)=0
        OR position('public.assert_first_booking_evaluation(v_email,p_actor_role)' IN definition)=0
        OR position('public.assert_three_course_chain(p_start_at,p_end_at,v_email)' IN definition)=0 THEN
        RAISE EXCEPTION 'HISTORICAL_INSTRUCTOR_BOOKING_PREREQUISITES_MISSING';
    END IF;
    -- Recognize only these two exact bodies. Retain the original line endings
    -- outside the replacement; mixed or otherwise changed guards fail closed.
    old_count := (length(definition)-length(replace(definition,old_guard,'')))/length(old_guard)
        + (length(definition)-length(replace(definition,old_crlf,'')))/length(old_crlf);
    new_count := (length(definition)-length(replace(definition,new_guard,'')))/length(new_guard)
        + (length(definition)-length(replace(definition,new_crlf,'')))/length(new_crlf);
    IF old_count=0 AND new_count=1
        AND (length(definition)-length(replace(definition,'ADMIN_HISTORICAL_INSTRUCTOR_20261012','')))
            /length('ADMIN_HISTORICAL_INSTRUCTOR_20261012')=1 THEN
        RETURN;
    END IF;
    IF old_count<>1 OR new_count<>0
        OR position('ADMIN_HISTORICAL_INSTRUCTOR_20261012' IN definition)>0 THEN
        RAISE EXCEPTION 'HISTORICAL_INSTRUCTOR_BOOKING_PATCH_REQUIRES_REVIEW';
    END IF;
    IF position(old_guard IN definition)>0 THEN
        matched_guard := old_guard; replacement_guard := new_guard;
    ELSE
        matched_guard := old_crlf; replacement_guard := new_crlf;
    END IF;
    EXECUTE replace(definition,matched_guard,replacement_guard);
    IF (SELECT p.proacl FROM pg_proc p WHERE p.oid=function_oid) IS DISTINCT FROM previous_acl THEN
        RAISE EXCEPTION 'HISTORICAL_INSTRUCTOR_BOOKING_ACL_CHANGED';
    END IF;
END;
$historical_instructor$;

NOTIFY pgrst,'reload schema';
COMMIT;
