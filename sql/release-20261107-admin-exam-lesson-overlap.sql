-- Admin exam placement may share an instructor with an existing lesson.
-- Keep separate rows, vehicle/student conflicts and all historical records.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SELECT pg_advisory_xact_lock(20260908,1);

CREATE OR REPLACE FUNCTION public.booking_exam_candidate_emails(p_notes text)
RETURNS text[] LANGUAGE plpgsql IMMUTABLE SET search_path=public,pg_temp AS $$
DECLARE data jsonb;
BEGIN
    IF left(coalesce(p_notes,''),13)<>'PERMIS_JSON::' THEN RETURN ARRAY[]::text[]; END IF;
    BEGIN
        data:=substring(p_notes FROM 14)::jsonb;
        IF jsonb_typeof(data->'candidates') IS DISTINCT FROM 'array' THEN
            RAISE EXCEPTION 'EXAM_NOTES_REQUIRE_REVIEW';
        END IF;
        RETURN ARRAY(SELECT DISTINCT lower(trim(c->>'email'))
            FROM jsonb_array_elements(data->'candidates') c WHERE coalesce(trim(c->>'email'),'')<>'');
    EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'EXAM_NOTES_REQUIRE_REVIEW'; END;
END;
$$;
REVOKE ALL ON FUNCTION public.booking_exam_candidate_emails(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.booking_exam_candidate_emails(text) TO service_role;

-- The former uniqueness key would reject two different activities starting at
-- exactly the same time. Preserve uniqueness within each activity category.
DO $indexes$
DECLARE definition text;
BEGIN
    SELECT pg_get_indexdef(indexrelid) INTO definition FROM pg_index
        WHERE indexrelid=to_regclass('public.slots_start_instructor_unique');
    IF definition IS NULL OR definition NOT LIKE '%(start_at, instructor)%' THEN
        RAISE EXCEPTION 'EXAM_LESSON_OVERLAP_INDEX_REQUIRES_REVIEW';
    END IF;
    IF definition NOT LIKE '%WHERE%' THEN
        DROP INDEX public.slots_start_instructor_unique;
        CREATE UNIQUE INDEX slots_start_instructor_unique ON public.slots(start_at,instructor) WHERE status<>'permis';
    ELSIF definition NOT LIKE '%WHERE (status <> ''permis''::text)%' THEN
        RAISE EXCEPTION 'EXAM_LESSON_OVERLAP_INDEX_REQUIRES_REVIEW';
    END IF;
    CREATE UNIQUE INDEX IF NOT EXISTS slots_exam_start_instructor_unique ON public.slots(start_at,instructor) WHERE status='permis';
    SELECT pg_get_indexdef(indexrelid) INTO definition FROM pg_index
        WHERE indexrelid=to_regclass('public.slots_exam_start_instructor_unique') AND indisunique;
    IF definition IS NULL OR definition NOT LIKE '%(start_at, instructor)%'
        OR definition NOT LIKE '%WHERE (status = ''permis''::text)%' THEN
        RAISE EXCEPTION 'EXAM_LESSON_OVERLAP_INDEX_REQUIRES_REVIEW';
    END IF;
END;
$indexes$;

-- Patch only reviewed fragments, retaining all later vehicle and booking rules.
DO $guards$
DECLARE definition text; old_fragment text; new_fragment text;
BEGIN
    definition:=pg_get_functiondef('public.guard_slot_resources()'::regprocedure);
    IF position('ADMIN_EXAM_LESSON_OVERLAP_20261107' IN definition)=0 THEN
        old_fragment:=$old$AND booking_instructor_key(s.instructor,s.instructor_id)=booking_instructor_key(NEW.instructor,NEW.instructor_id)$old$;
        new_fragment:=old_fragment||$new$
        -- ADMIN_EXAM_LESSON_OVERLAP_20261107: only these two activity types may coexist.
        AND NOT ((NEW.status='permis' AND s.status='booked') OR (NEW.status='booked' AND s.status='permis'))$new$;
        IF position(old_fragment IN definition)=0 OR position(old_fragment IN substring(definition FROM position(old_fragment IN definition)+length(old_fragment)))>0 THEN
            RAISE EXCEPTION 'EXAM_LESSON_OVERLAP_GUARD_REQUIRES_REVIEW';
        END IF;
        EXECUTE replace(definition,old_fragment,new_fragment);
    END IF;

    definition:=pg_get_functiondef('public.guard_slot_resources()'::regprocedure);
    IF position('EXAM_CANDIDATE_DIRECT_WRITE_20261107' IN definition)=0 THEN
        old_fragment:=$old$v_vehicles := booking_vehicles(NEW.notes);$old$;
        new_fragment:=$new$-- EXAM_CANDIDATE_DIRECT_WRITE_20261107: direct admin writes follow the same candidate rules.
    IF NEW.status='permis' AND (
        EXISTS(SELECT 1 FROM public.reservations r JOIN public.slots s ON s.id=r.slot_id
            WHERE coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
                AND s.id IS DISTINCT FROM NEW.id AND s.start_at<NEW.end_at AND s.end_at>NEW.start_at
                AND lower(trim(r.email))=ANY(public.booking_exam_candidate_emails(NEW.notes)))
        OR EXISTS(SELECT 1 FROM public.slots s WHERE s.status='permis' AND s.id IS DISTINCT FROM NEW.id
            AND s.start_at<NEW.end_at AND s.end_at>NEW.start_at
            AND public.booking_exam_candidate_emails(s.notes) && public.booking_exam_candidate_emails(NEW.notes))) THEN
        RAISE EXCEPTION 'STUDENT_TIME_CONFLICT';
    END IF;
    v_vehicles := booking_vehicles(NEW.notes);$new$;
        IF position(old_fragment IN definition)=0 THEN RAISE EXCEPTION 'EXAM_LESSON_OVERLAP_DIRECT_GUARD_REQUIRES_REVIEW'; END IF;
        EXECUTE replace(definition,old_fragment,new_fragment);
    END IF;

    definition:=pg_get_functiondef('public.assert_booking_balance(public.reservations,public.slots)'::regprocedure);
    IF position('EXAM_CANDIDATE_LESSON_CONFLICT_20261107' IN definition)=0 THEN
        -- Current contract-cycle validator and the earlier local-test validator
        -- use different variable names. Preserve each complete installed body.
        old_fragment:=$old$SELECT * INTO STRICT u FROM users WHERE lower(email)=lower(p_res.email) FOR UPDATE;$old$;
        IF position(old_fragment IN definition)=0 THEN
            old_fragment:=$old$SELECT * INTO STRICT v_user FROM public.users WHERE lower(email) = lower(p_res.email) FOR UPDATE;$old$;
        END IF;
        new_fragment:=old_fragment||$new$
    -- EXAM_CANDIDATE_LESSON_CONFLICT_20261107: a candidate cannot take a lesson during their exam.
    IF EXISTS(SELECT 1 FROM public.slots s WHERE s.status='permis' AND s.id IS DISTINCT FROM p_slot.id
        AND s.start_at<p_slot.end_at AND s.end_at>p_slot.start_at
        AND lower(trim(p_res.email))=ANY(public.booking_exam_candidate_emails(s.notes))) THEN
        RAISE EXCEPTION 'STUDENT_TIME_CONFLICT';
    END IF;$new$;
        IF position(old_fragment IN definition)=0 THEN RAISE EXCEPTION 'EXAM_LESSON_OVERLAP_BALANCE_REQUIRES_REVIEW'; END IF;
        EXECUTE replace(definition,old_fragment,new_fragment);
    END IF;
END;
$guards$;

DO $exam$
DECLARE definition text; old_fragment text; new_fragment text;
BEGIN
    definition:=pg_get_functiondef('public.book_exam_block_atomic(timestamptz,timestamptz,text,text,jsonb,text,text,text)'::regprocedure);
    IF position('ADMIN_EXAM_SEPARATE_ROW_20261107' IN definition)>0 THEN RETURN; END IF;
    -- Never select or convert an existing booked lesson, including an exact start.
    old_fragment:=$old$select * into v_slot from slots where start_at=p_start_at
        and booking_instructor_key(instructor,instructor_id)=booking_instructor_key(v_instructor_name,v_profile.id)
        order by id limit 1 for update;$old$;
    IF position(old_fragment IN definition)=0 THEN
        old_fragment:=replace(old_fragment,E'\n',E'\r\n');
    END IF;
    new_fragment:=$new$-- ADMIN_EXAM_SEPARATE_ROW_20261107
    select * into v_slot from slots where start_at=p_start_at AND status IN ('available','permis')
        and booking_instructor_key(instructor,instructor_id)=booking_instructor_key(v_instructor_name,v_profile.id)
        order by (status='permis') DESC,id limit 1 for update;$new$;
    IF position(old_fragment IN definition)=0 THEN RAISE EXCEPTION 'EXAM_LESSON_OVERLAP_RPC_REQUIRES_REVIEW'; END IF;
    definition:=replace(definition,old_fragment,new_fragment);
    old_fragment:='    v_existing:=booking_vehicles(v_slot.notes);';
    new_fragment:=$new$    IF EXISTS(SELECT 1 FROM public.reservations r JOIN public.slots s ON s.id=r.slot_id
        WHERE coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
            AND s.start_at<v_end AND s.end_at>p_start_at
            AND lower(trim(r.email)) IN (SELECT lower(trim(c->>'email')) FROM jsonb_array_elements(v_candidates) c))
        OR EXISTS(SELECT 1 FROM public.slots s WHERE s.status='permis' AND s.id IS DISTINCT FROM v_slot.id
            AND s.start_at<v_end AND s.end_at>p_start_at
            AND public.booking_exam_candidate_emails(s.notes) && ARRAY(SELECT lower(trim(c->>'email')) FROM jsonb_array_elements(v_candidates) c)) THEN
        RAISE EXCEPTION 'STUDENT_TIME_CONFLICT';
    END IF;
    v_existing:=booking_vehicles(v_slot.notes);$new$;
    IF position(old_fragment IN definition)=0 THEN RAISE EXCEPTION 'EXAM_LESSON_OVERLAP_CANDIDATES_REQUIRES_REVIEW'; END IF;
    EXECUTE replace(definition,old_fragment,new_fragment);
END;
$exam$;

-- Resource changes made above do not enable non-admin exam creation. Keep the
-- existing RPC service-only; HTTP endpoints separately require an active admin.
REVOKE ALL ON FUNCTION public.book_exam_block_atomic(timestamptz,timestamptz,text,text,jsonb,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.book_exam_block_atomic(timestamptz,timestamptz,text,text,jsonb,text,text,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
