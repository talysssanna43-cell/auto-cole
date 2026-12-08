-- Local correction prepared after isolated PostgreSQL regression tests.
-- Changes only the admin addition retry guard. No student, balance, booking,
-- invoice, notification or historical adjustment row is modified.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $admin_balance_idempotency$
DECLARE
    function_oid oid := 'public.admin_add_student_hours_atomic(text,integer,text,uuid)'::regprocedure;
    definition text;
    previous_acl aclitem[];
    old_multiline constant text := E'    SELECT * INTO v_existing\n    FROM public.admin_balance_adjustments\n    WHERE request_id = p_request_id;\n    IF FOUND THEN\n        RETURN jsonb_build_object(\n            ''ok'', true,\n            ''duplicate'', true,\n            ''before_goal'', v_existing.before_goal,\n            ''after_goal'', v_existing.after_goal,\n            ''lesson_unit_minutes'', v_existing.lesson_unit_minutes\n        );\n    END IF;\n\n    PERFORM pg_advisory_xact_lock(20260923, 1);';
    new_multiline constant text := E'    -- ADMIN_BALANCE_IDEMPOTENCY_20261013\n    PERFORM pg_advisory_xact_lock(20260923, 1);\n    SELECT * INTO v_existing\n    FROM public.admin_balance_adjustments\n    WHERE request_id = p_request_id;\n    IF FOUND THEN\n        IF lower(trim(v_existing.user_email)) IS DISTINCT FROM lower(trim(p_email))\n            OR lower(trim(v_existing.actor_email)) IS DISTINCT FROM lower(trim(p_actor))\n            OR v_existing.units IS DISTINCT FROM p_units THEN\n            RAISE EXCEPTION ''REQUEST_ID_CONFLICT'';\n        END IF;\n        RETURN jsonb_build_object(\n            ''ok'', true,\n            ''duplicate'', true,\n            ''before_goal'', v_existing.before_goal,\n            ''after_goal'', v_existing.after_goal,\n            ''lesson_unit_minutes'', v_existing.lesson_unit_minutes\n        );\n    END IF;';
    old_compact constant text := E' SELECT * INTO v_existing FROM public.admin_balance_adjustments WHERE request_id=p_request_id;\n IF FOUND THEN RETURN jsonb_build_object(''ok'',true,''duplicate'',true,''before_goal'',v_existing.before_goal,''after_goal'',v_existing.after_goal,''lesson_unit_minutes'',v_existing.lesson_unit_minutes); END IF;\n PERFORM pg_advisory_xact_lock(20260923,1);';
    new_compact constant text := E' -- ADMIN_BALANCE_IDEMPOTENCY_20261013\n PERFORM pg_advisory_xact_lock(20260923,1);\n SELECT * INTO v_existing FROM public.admin_balance_adjustments WHERE request_id=p_request_id;\n IF FOUND THEN\n  IF lower(trim(v_existing.user_email)) IS DISTINCT FROM lower(trim(p_email)) OR lower(trim(v_existing.actor_email)) IS DISTINCT FROM lower(trim(p_actor)) OR v_existing.units IS DISTINCT FROM p_units THEN RAISE EXCEPTION ''REQUEST_ID_CONFLICT''; END IF;\n  RETURN jsonb_build_object(''ok'',true,''duplicate'',true,''before_goal'',v_existing.before_goal,''after_goal'',v_existing.after_goal,''lesson_unit_minutes'',v_existing.lesson_unit_minutes);\n END IF;';
    old_variants text[] := ARRAY[old_multiline,replace(old_multiline,E'\n',E'\r\n'),old_compact,replace(old_compact,E'\n',E'\r\n')];
    new_variants text[] := ARRAY[new_multiline,replace(new_multiline,E'\n',E'\r\n'),new_compact,replace(new_compact,E'\n',E'\r\n')];
    old_count integer := 0;
    new_count integer := 0;
    marker_count integer;
    matches integer;
    matched_index integer;
    i integer;
BEGIN
    SELECT pg_get_functiondef(p.oid),p.proacl INTO definition,previous_acl
    FROM pg_proc p WHERE p.oid=function_oid AND p.prosecdef IS TRUE
        AND p.proconfig @> ARRAY['search_path=public, pg_temp'];
    IF definition IS NULL
        OR position('INVALID_BALANCE_ADJUSTMENT' IN definition)=0
        OR position('STUDENT_NOT_FOUND' IN definition)=0
        OR position('CONTRACT_BALANCE_MISMATCH' IN definition)=0
        OR position('INSERT INTO public.admin_balance_adjustments' IN definition)=0
        OR position('INSERT INTO public.inscription_notifications' IN definition)=0
        OR has_function_privilege('anon',function_oid,'EXECUTE')
        OR has_function_privilege('authenticated',function_oid,'EXECUTE')
        OR NOT has_function_privilege('service_role',function_oid,'EXECUTE') THEN
        RAISE EXCEPTION 'ADMIN_BALANCE_IDEMPOTENCY_PREREQUISITES_MISSING';
    END IF;
    -- Accept only the four exact reviewed LF/CRLF and compact/multiline forms.
    -- Unknown bodies fail without changing the function or any stored record.
    FOR i IN 1..array_length(old_variants,1) LOOP
        matches := (length(definition)-length(replace(definition,old_variants[i],'')))/length(old_variants[i]);
        old_count := old_count + matches;
        IF matches=1 THEN matched_index := i; END IF;
        new_count := new_count
            + (length(definition)-length(replace(definition,new_variants[i],'')))/length(new_variants[i]);
    END LOOP;
    marker_count := (length(definition)-length(replace(definition,'ADMIN_BALANCE_IDEMPOTENCY_20261013','')))
        /length('ADMIN_BALANCE_IDEMPOTENCY_20261013');
    IF old_count=0 AND new_count=1 AND marker_count=1 THEN RETURN; END IF;
    IF old_count<>1 OR new_count<>0 OR marker_count<>0 THEN
        RAISE EXCEPTION 'ADMIN_BALANCE_IDEMPOTENCY_PATCH_REQUIRES_REVIEW';
    END IF;
    EXECUTE replace(definition,old_variants[matched_index],new_variants[matched_index]);
    IF (SELECT p.proacl FROM pg_proc p WHERE p.oid=function_oid) IS DISTINCT FROM previous_acl THEN
        RAISE EXCEPTION 'ADMIN_BALANCE_IDEMPOTENCY_ACL_CHANGED';
    END IF;
END;
$admin_balance_idempotency$;

NOTIFY pgrst,'reload schema';
COMMIT;
