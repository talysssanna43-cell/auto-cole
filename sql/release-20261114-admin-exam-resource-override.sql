-- Let admin exam placements coexist with lessons, unavailability and occupied cars.
-- A pupil may have a lesson and one exam at the same time. Preserve duplicate exam
-- and lesson protections, vehicle compatibility, and the existing exam group rules.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SELECT pg_advisory_xact_lock(20260908,1);

CREATE OR REPLACE FUNCTION public.booking_exam_vehicle(
    p_transmission text,p_start timestamptz,p_end timestamptz,p_existing text[],p_slot_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
    SELECT eligible.id
    FROM unnest(public.booking_vehicle_candidates(p_transmission,p_start,p_end,NULL))
        WITH ORDINALITY AS eligible(id,rank)
    -- Keep the car already assigned to this group. For a new allocation,
    -- prefer a free car, with the same registry order when all cars are occupied.
    ORDER BY coalesce(eligible.id=ANY(p_existing),false) DESC,
        EXISTS(SELECT 1 FROM public.slots s WHERE s.id IS DISTINCT FROM p_slot_id
            AND s.status IN ('booked','permis') AND s.start_at<p_end AND s.end_at>p_start
            AND (eligible.id=ANY(public.booking_vehicles(s.notes)) OR cardinality(public.booking_vehicles(s.notes))=0)),
        eligible.rank
    LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.booking_exam_vehicle(text,timestamptz,timestamptz,text[],uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.booking_exam_vehicle(text,timestamptz,timestamptz,text[],uuid) TO service_role;

-- Patch the reviewed booking routines in place to retain the other installed rules.
DO $slot_guard$
DECLARE definition text; fragment text; first_pos integer; end_pos integer;
BEGIN
    definition:=pg_get_functiondef('public.guard_slot_resources()'::regprocedure);
    IF position('ADMIN_EXAM_CANDIDATE_OVERLAP_20261114' IN definition)>0 THEN RETURN; END IF;
    IF position('ADMIN_EXAM_LESSON_OVERLAP_20261107' IN definition)=0
        OR position('EXAM_CANDIDATE_DIRECT_WRITE_20261107' IN definition)=0 THEN
        RAISE EXCEPTION 'ADMIN_EXAM_RESOURCE_OVERRIDE_GUARD_REQUIRES_REVIEW';
    END IF;

    fragment:='DECLARE v_vehicles text[]; v_res public.reservations%ROWTYPE;';
    IF position(fragment IN definition)=0 THEN RAISE EXCEPTION 'ADMIN_EXAM_RESOURCE_OVERRIDE_GUARD_REQUIRES_REVIEW'; END IF;
    definition:=replace(definition,fragment,fragment||' v_same_slot_resources boolean:=false;');

    fragment:='IF NEW.status NOT IN (''booked'',''permis'',''indisponible'') THEN RETURN NEW; END IF;';
    IF position(fragment IN definition)=0 THEN RAISE EXCEPTION 'ADMIN_EXAM_RESOURCE_OVERRIDE_GUARD_REQUIRES_REVIEW'; END IF;
    definition:=replace(definition,fragment,fragment||$body$
    -- ADMIN_EXAM_RESOURCE_OVERRIDE_20261114
    IF TG_OP='UPDATE' THEN
        v_same_slot_resources:=(NEW.start_at,NEW.end_at,NEW.status,NEW.instructor,NEW.instructor_id,public.booking_vehicles(NEW.notes))
            IS NOT DISTINCT FROM (OLD.start_at,OLD.end_at,OLD.status,OLD.instructor,OLD.instructor_id,public.booking_vehicles(OLD.notes));
    END IF;$body$);

    fragment:='AND NOT ((NEW.status=''permis'' AND s.status=''booked'') OR (NEW.status=''booked'' AND s.status=''permis''))';
    IF position(fragment IN definition)=0 THEN RAISE EXCEPTION 'ADMIN_EXAM_RESOURCE_OVERRIDE_INSTRUCTOR_GUARD_REQUIRES_REVIEW'; END IF;
    definition:=replace(definition,fragment,$body$AND NOT ((NEW.status='permis' AND s.status IN ('booked','indisponible'))
            OR (s.status='permis' AND (NEW.status='booked' OR (NEW.status='indisponible' AND v_same_slot_resources))))$body$);
    definition:=replace(definition,
        'ADMIN_EXAM_LESSON_OVERLAP_20261107: only these two activity types may coexist.',
        'ADMIN_EXAM_LESSON_OVERLAP_20261107: exam placement may also overlap instructor unavailability.');

    fragment:='IF cardinality(v_vehicles)>0 AND EXISTS (SELECT 1 FROM public.slots s WHERE s.id IS DISTINCT FROM NEW.id';
    IF position(fragment IN definition)=0 THEN RAISE EXCEPTION 'ADMIN_EXAM_RESOURCE_OVERRIDE_VEHICLE_GUARD_REQUIRES_REVIEW'; END IF;
    definition:=replace(definition,fragment,$body$IF NEW.status<>'permis' AND cardinality(v_vehicles)>0
        AND EXISTS (SELECT 1 FROM public.slots s WHERE s.id IS DISTINCT FROM NEW.id
        AND NOT (s.status='permis' AND (v_same_slot_resources OR (NEW.status='booked' AND EXISTS (
            SELECT 1 FROM public.reservations r WHERE r.slot_id=NEW.id
            AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
            AND lower(trim(r.email))=ANY(public.booking_exam_candidate_emails(s.notes))))))$body$);

    first_pos:=position('-- EXAM_CANDIDATE_DIRECT_WRITE_20261107:' IN definition);
    end_pos:=position('v_vehicles := booking_vehicles(NEW.notes);' IN definition);
    IF first_pos=0 OR end_pos<=first_pos THEN RAISE EXCEPTION 'ADMIN_EXAM_CANDIDATE_GUARD_REQUIRES_REVIEW'; END IF;
    definition:=substring(definition FROM 1 FOR first_pos-1)||$body$-- ADMIN_EXAM_CANDIDATE_OVERLAP_20261114
    IF NEW.status='permis' AND EXISTS(SELECT 1 FROM public.slots s
        WHERE s.status='permis' AND s.id IS DISTINCT FROM NEW.id
        AND s.start_at<NEW.end_at AND s.end_at>NEW.start_at
        AND public.booking_exam_candidate_emails(s.notes) && public.booking_exam_candidate_emails(NEW.notes)) THEN
        RAISE EXCEPTION 'STUDENT_EXAM_CONFLICT';
    END IF;
    $body$||substring(definition FROM end_pos);
    EXECUTE definition;
END;
$slot_guard$;

DO $book_exam$
DECLARE definition text; first_pos integer; allocation_pos integer; markers_pos integer;
BEGIN
    definition:=pg_get_functiondef('public.book_exam_block_atomic(timestamptz,timestamptz,text,text,jsonb,text,text,text)'::regprocedure);
    IF position('ADMIN_EXAM_CANDIDATE_OVERLAP_20261114' IN definition)>0 THEN RETURN; END IF;
    first_pos:=position('    IF EXISTS(SELECT 1 FROM public.reservations r JOIN public.slots s ON s.id=r.slot_id' IN definition);
    allocation_pos:=position('    v_existing:=booking_vehicles(v_slot.notes);' IN definition);
    markers_pos:=position('    select string_agg(''[VEHICLE:''||v||'']'','' '') into v_markers from unnest(v_vehicles) v;' IN definition);
    IF first_pos=0 OR allocation_pos<=first_pos OR markers_pos<=allocation_pos
        OR position('ADMIN_EXAM_SEPARATE_ROW_20261107' IN definition)=0
        OR position('DYNAMIC_VEHICLE_REGISTRY_EXAM_20261026' IN substring(definition FROM allocation_pos FOR markers_pos-allocation_pos))=0
        OR position('public.available_booking_vehicle(''auto''' IN substring(definition FROM allocation_pos FOR markers_pos-allocation_pos))=0 THEN
        RAISE EXCEPTION 'ADMIN_EXAM_RESOURCE_OVERRIDE_RPC_REQUIRES_REVIEW';
    END IF;
    definition:=substring(definition FROM 1 FOR first_pos-1)||$body$    -- ADMIN_EXAM_CANDIDATE_OVERLAP_20261114
    IF EXISTS(SELECT 1 FROM public.slots s WHERE s.status='permis' AND s.id IS DISTINCT FROM v_slot.id
        AND s.start_at<v_end AND s.end_at>p_start_at
        AND public.booking_exam_candidate_emails(s.notes) && ARRAY(SELECT lower(trim(c->>'email')) FROM jsonb_array_elements(v_candidates) c)) THEN
        RAISE EXCEPTION 'STUDENT_EXAM_CONFLICT';
    END IF;
    v_existing:=booking_vehicles(v_slot.notes);
    IF EXISTS(SELECT 1 FROM jsonb_array_elements(v_candidates) c WHERE c->>'transmission'='BM') THEN
        v_vehicles:=array_append(v_vehicles,public.booking_exam_vehicle('manual',p_start_at,v_end,v_existing,v_slot.id));
    END IF;
    IF EXISTS(SELECT 1 FROM jsonb_array_elements(v_candidates) c WHERE c->>'transmission'='BA') THEN
        v_vehicles:=array_append(v_vehicles,public.booking_exam_vehicle('auto',p_start_at,v_end,v_existing,v_slot.id));
    END IF;
    IF array_position(v_vehicles,NULL) IS NOT NULL THEN RAISE EXCEPTION 'EXAM_VEHICLE_NOT_CONFIGURED'; END IF;
$body$||substring(definition FROM markers_pos);
    EXECUTE replace(definition,'v_manual text; v_existing text[];','v_existing text[];');
END;
$book_exam$;

-- Retain the self-booking check at the existing role-aware service RPC. The
-- balance trigger still protects against another simultaneous ordinary lesson.
DO $lesson_booking$
DECLARE definition text; fragment text; start_pos integer; end_pos integer;
BEGIN
    definition:=pg_get_functiondef('public.assert_booking_balance(public.reservations,public.slots)'::regprocedure);
    IF position('ADMIN_EXAM_CANDIDATE_OVERLAP_20261114' IN definition)=0 THEN
        start_pos:=position('-- EXAM_CANDIDATE_LESSON_CONFLICT_20261107:' IN definition);
        IF start_pos=0 THEN RAISE EXCEPTION 'ADMIN_EXAM_CANDIDATE_BALANCE_REQUIRES_REVIEW'; END IF;
        end_pos:=position('END IF;' IN substring(definition FROM start_pos));
        IF end_pos=0 OR position('booking_exam_candidate_emails' IN substring(definition FROM start_pos FOR end_pos))=0 THEN
            RAISE EXCEPTION 'ADMIN_EXAM_CANDIDATE_BALANCE_REQUIRES_REVIEW';
        END IF;
        EXECUTE substring(definition FROM 1 FOR start_pos-1)||'-- ADMIN_EXAM_CANDIDATE_OVERLAP_20261114'
            ||substring(definition FROM start_pos+end_pos+length('END IF;')-1);
    END IF;

    definition:=pg_get_functiondef('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)'::regprocedure);
    IF position('ADMIN_EXAM_CANDIDATE_OVERLAP_20261114' IN definition)>0 THEN RETURN; END IF;

    fragment:='IF NOT FOUND THEN RAISE EXCEPTION ''STUDENT_NOT_FOUND''; END IF;';
    IF position(fragment IN definition)=0 THEN RAISE EXCEPTION 'ADMIN_EXAM_CANDIDATE_LESSON_USER_REQUIRES_REVIEW'; END IF;
    definition:=replace(definition,fragment,fragment||$body$
    -- ADMIN_EXAM_CANDIDATE_OVERLAP_20261114
    IF p_actor_role='student' AND EXISTS(SELECT 1 FROM public.slots exam
        WHERE exam.status='permis' AND exam.start_at<p_end_at AND exam.end_at>p_start_at
        AND v_email=ANY(public.booking_exam_candidate_emails(exam.notes))) THEN
        RAISE EXCEPTION 'STUDENT_TIME_CONFLICT';
    END IF;$body$);

    fragment:=$anchor$SELECT * INTO v_slot FROM public.slots WHERE booking_instructor_key(instructor,instructor_id)=booking_instructor_key(p_instructor,v_profile.id) AND start_at=p_start_at$anchor$;
    IF position(fragment IN definition)=0 THEN RAISE EXCEPTION 'ADMIN_EXAM_CANDIDATE_LESSON_SLOT_REQUIRES_REVIEW'; END IF;
    definition:=replace(definition,fragment,fragment||$body$
        AND NOT (status='permis' AND p_actor_role='admin' AND v_email=ANY(public.booking_exam_candidate_emails(notes)))$body$);

    fragment:=$anchor$EXIT WHEN NOT EXISTS (SELECT 1 FROM public.slots s WHERE s.id IS DISTINCT FROM v_slot.id AND s.status IN ('booked','permis')$anchor$;
    IF position(fragment IN definition)=0 THEN RAISE EXCEPTION 'ADMIN_EXAM_CANDIDATE_LESSON_VEHICLE_REQUIRES_REVIEW'; END IF;
    definition:=replace(definition,fragment,fragment||$body$
            AND NOT (s.status='permis' AND p_actor_role='admin' AND v_email=ANY(public.booking_exam_candidate_emails(s.notes)))$body$);

    -- For a shared car, let the reservation trigger mark the slot as booked
    -- once the slot guard has the actual pupil to check.
    fragment:='v_slot_id uuid; v_reservation_id uuid;';
    IF position(fragment IN definition)=0 THEN RAISE EXCEPTION 'ADMIN_EXAM_CANDIDATE_LESSON_STATE_REQUIRES_REVIEW'; END IF;
    definition:=replace(definition,fragment,fragment||' v_status text := ''booked'';');
    fragment:='IF v_vehicle IS NULL THEN RAISE EXCEPTION ''VEHICLE_TIME_CONFLICT''; END IF;';
    IF position(fragment IN definition)=0 THEN RAISE EXCEPTION 'ADMIN_EXAM_CANDIDATE_LESSON_STATE_REQUIRES_REVIEW'; END IF;
    definition:=replace(definition,fragment,fragment||$body$
    IF p_actor_role='admin' AND EXISTS(SELECT 1 FROM public.slots exam
        WHERE exam.status='permis' AND exam.start_at<p_end_at AND exam.end_at>p_start_at
        AND v_email=ANY(public.booking_exam_candidate_emails(exam.notes))
        AND (v_vehicle=ANY(public.booking_vehicles(exam.notes)) OR cardinality(public.booking_vehicles(exam.notes))=0)) THEN
        v_status:='available';
    END IF;$body$);
    fragment:='v_profile.id,''booked'',trim(v_notes)';
    IF position(fragment IN definition)=0 THEN RAISE EXCEPTION 'ADMIN_EXAM_CANDIDATE_LESSON_INSERT_REQUIRES_REVIEW'; END IF;
    definition:=replace(definition,fragment,'v_profile.id,v_status,trim(v_notes)');
    fragment:='UPDATE public.slots SET status=''booked'',end_at=p_end_at';
    IF position(fragment IN definition)=0 THEN RAISE EXCEPTION 'ADMIN_EXAM_CANDIDATE_LESSON_UPDATE_REQUIRES_REVIEW'; END IF;
    EXECUTE replace(definition,fragment,'UPDATE public.slots SET status=v_status,end_at=p_end_at');
END;
$lesson_booking$;

NOTIFY pgrst,'reload schema';
COMMIT;
