-- Funded-training proofs are independent of pedagogical assessments and credits.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE public.funded_training_evidence (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id uuid NOT NULL REFERENCES public.funded_training_cases(id),
    student_id bigint NOT NULL,
    -- Retain the booking identity even if the planning later removes the booking.
    reservation_id uuid,
    slot_id uuid,
    starts_at timestamptz,
    ends_at timestamptz,
    occurred_on date NOT NULL,
    delivery_mode text NOT NULL CHECK (delivery_mode IN ('driving', 'distance')),
    duration_minutes smallint NOT NULL,
    attendance text NOT NULL CHECK (attendance IN ('present', 'absent')),
    activity_reference text CHECK (char_length(activity_reference) BETWEEN 3 AND 300),
    activity_label text CHECK (char_length(activity_label) BETWEEN 3 AND 180),
    validated_by text NOT NULL,
    validated_at timestamptz NOT NULL DEFAULT now(),
    validator_role text NOT NULL CHECK (validator_role IN ('admin', 'instructor')),
    CHECK ((attendance = 'present' AND duration_minutes BETWEEN 1 AND 1440)
        OR (attendance = 'absent' AND duration_minutes = 0)),
    CHECK ((delivery_mode = 'driving' AND reservation_id IS NOT NULL AND slot_id IS NOT NULL
            AND starts_at IS NOT NULL AND ends_at > starts_at
            AND activity_reference IS NULL AND activity_label IS NULL)
        OR (delivery_mode = 'distance' AND reservation_id IS NULL AND slot_id IS NULL
            AND starts_at IS NULL AND ends_at IS NULL AND attendance = 'present'
            AND activity_reference IS NOT NULL AND activity_label IS NOT NULL AND validator_role = 'admin'))
);
CREATE UNIQUE INDEX funded_training_evidence_reservation
    ON public.funded_training_evidence(reservation_id) WHERE reservation_id IS NOT NULL;
CREATE UNIQUE INDEX funded_training_evidence_distance
    ON public.funded_training_evidence(case_id, occurred_on, lower(activity_reference))
    WHERE delivery_mode = 'distance';
CREATE INDEX funded_training_evidence_case_period ON public.funded_training_evidence(case_id, occurred_on);
ALTER TABLE public.funded_training_bill_evidence ADD CONSTRAINT funded_training_bill_evidence_proof
    FOREIGN KEY (evidence_id) REFERENCES public.funded_training_evidence(id);

CREATE TABLE public.funded_training_evidence_revisions (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    evidence_id uuid NOT NULL REFERENCES public.funded_training_evidence(id),
    previous_value jsonb NOT NULL,
    changed_by text NOT NULL,
    changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX funded_training_evidence_revisions_proof ON public.funded_training_evidence_revisions(evidence_id);

ALTER TABLE public.funded_training_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.funded_training_evidence_revisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.funded_training_evidence, public.funded_training_evidence_revisions
    FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.funded_training_evidence, public.funded_training_evidence_revisions TO service_role;

CREATE FUNCTION public.manage_funded_training_evidence(
    p_actor_email text, p_actor_role text, p_operation text, p_data jsonb
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_actor text := lower(btrim(p_actor_email));
    v_case_id uuid := nullif(p_data->>'case_id', '')::uuid;
    v_booking_id uuid := nullif(p_data->>'reservation_id', '')::uuid;
    v_slot_id uuid := nullif(p_data->>'slot_id', '')::uuid;
    v_mode text := coalesce(p_data->>'delivery_mode', 'driving');
    v_day date;
    v_today date := (now() AT TIME ZONE 'Europe/Paris')::date;
    v_student bigint;
    v_count integer;
    v_options jsonb := '[]'::jsonb;
    v_attendance text;
    v_marked_absent boolean := false;
    v_ready boolean := false;
    v_locked boolean := false;
    v_minutes integer;
    v_reference text;
    v_label text;
    v_teacher public.instructors%ROWTYPE;
    v_booking public.reservations%ROWTYPE;
    v_slot public.slots%ROWTYPE;
    v_case public.funded_training_cases%ROWTYPE;
    v_previous public.funded_training_evidence%ROWTYPE;
    v_saved public.funded_training_evidence%ROWTYPE;
BEGIN
    IF p_actor_role IS NULL OR p_actor_role NOT IN ('admin', 'instructor') OR coalesce(v_actor, '') = '' THEN
        RAISE EXCEPTION 'FORBIDDEN';
    END IF;
    IF coalesce(p_operation, '') NOT IN ('read', 'save') OR jsonb_typeof(p_data) IS DISTINCT FROM 'object'
        OR v_mode NOT IN ('driving', 'distance') THEN
        RAISE EXCEPTION 'INVALID_FUNDED_EVIDENCE';
    END IF;

    IF v_mode = 'distance' THEN
        IF p_actor_role <> 'admin' THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
        IF p_operation <> 'save' OR v_case_id IS NULL OR v_booking_id IS NOT NULL OR v_slot_id IS NOT NULL THEN
            RAISE EXCEPTION 'INVALID_FUNDED_EVIDENCE';
        END IF;
        v_day := (p_data->>'occurred_on')::date;
        v_attendance := 'present';
        v_reference := btrim(p_data->>'activity_reference');
        v_label := btrim(p_data->>'activity_label');
        IF v_day IS NULL OR v_day > v_today
            OR coalesce(char_length(v_reference), 0) NOT BETWEEN 3 AND 300
            OR coalesce(char_length(v_label), 0) NOT BETWEEN 3 AND 180 THEN
            RAISE EXCEPTION 'INVALID_FUNDED_EVIDENCE';
        END IF;
    ELSE
        IF v_booking_id IS NULL AND v_slot_id IS NULL THEN RAISE EXCEPTION 'INVALID_FUNDED_EVIDENCE'; END IF;
        IF p_operation = 'save' THEN
            -- Share the lesson attendance/assessment lock with the existing planning workflow.
            PERFORM pg_advisory_xact_lock(20260908, 1);
        END IF;
        IF v_booking_id IS NULL THEN
            SELECT count(*) INTO v_count FROM public.reservations booking
              WHERE booking.slot_id = v_slot_id
                AND coalesce(booking.status, 'upcoming') IN ('upcoming', 'booked', 'pending', 'done', 'completed');
            IF v_count <> 1 THEN RAISE EXCEPTION 'FUNDED_LESSON_NOT_FOUND'; END IF;
            SELECT * INTO v_booking FROM public.reservations booking
              WHERE booking.slot_id = v_slot_id
                AND coalesce(booking.status, 'upcoming') IN ('upcoming', 'booked', 'pending', 'done', 'completed');
        ELSE
            SELECT * INTO v_booking FROM public.reservations WHERE id = v_booking_id;
        END IF;
        IF p_operation = 'save' AND v_booking.id IS NOT NULL THEN
            SELECT * INTO v_booking FROM public.reservations WHERE id = v_booking.id FOR UPDATE;
        END IF;
        IF v_booking.id IS NULL OR (v_slot_id IS NOT NULL AND v_booking.slot_id IS DISTINCT FROM v_slot_id) THEN
            RAISE EXCEPTION 'FUNDED_LESSON_NOT_FOUND';
        END IF;
        SELECT * INTO v_slot FROM public.slots WHERE id = v_booking.slot_id;
        IF v_slot.id IS NULL OR coalesce(v_slot.status, '') IN ('permis', 'exam', 'indisponible', 'available')
            OR v_slot.start_at IS NULL OR v_slot.end_at IS NULL OR v_slot.end_at <= v_slot.start_at
            OR coalesce(v_booking.status, 'upcoming') NOT IN ('upcoming', 'booked', 'pending', 'done', 'completed') THEN
            RAISE EXCEPTION 'FUNDED_LESSON_NOT_FOUND';
        END IF;
        IF p_actor_role = 'instructor' THEN
            SELECT count(*) INTO v_count FROM public.instructors
              WHERE lower(btrim(email)) = v_actor AND is_active IS DISTINCT FROM false;
            IF v_count <> 1 THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
            SELECT * INTO v_teacher FROM public.instructors
              WHERE lower(btrim(email)) = v_actor AND is_active IS DISTINCT FROM false;
            IF v_slot.instructor_id IS NOT NULL THEN
                IF v_slot.instructor_id <> v_teacher.id THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
            ELSE
                IF nullif(btrim(v_slot.instructor), '') IS NULL OR lower(btrim(v_slot.instructor)) NOT IN
                    (lower(btrim(coalesce(v_teacher.prenom, ''))),
                     lower(btrim(concat_ws(' ', v_teacher.prenom, v_teacher.nom)))) THEN
                    RAISE EXCEPTION 'FORBIDDEN';
                END IF;
                SELECT count(*) INTO v_count FROM public.instructors possible
                  WHERE possible.is_active IS DISTINCT FROM false AND lower(btrim(v_slot.instructor)) IN
                      (lower(btrim(coalesce(possible.prenom, ''))),
                       lower(btrim(concat_ws(' ', possible.prenom, possible.nom))));
                IF v_count <> 1 THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
            END IF;
        END IF;
        v_student := nullif(to_jsonb(v_booking)->>'user_id', '')::bigint;
        IF v_student IS NULL THEN
            SELECT min(id) INTO v_student FROM public.users
              WHERE lower(btrim(email)) = lower(btrim(v_booking.email)) HAVING count(*) = 1;
        END IF;
        IF v_student IS NULL THEN
            IF p_operation = 'read' THEN RETURN jsonb_build_object('funded', false); END IF;
            RAISE EXCEPTION 'FUNDED_CASE_NOT_FOUND';
        END IF;
        v_day := (v_slot.start_at AT TIME ZONE 'Europe/Paris')::date;
        SELECT coalesce(jsonb_agg(jsonb_build_object('id', candidate.id, 'reference', candidate.quote_reference)
            ORDER BY candidate.starts_on, candidate.id), '[]'::jsonb)
          INTO v_options FROM public.funded_training_cases candidate
          WHERE candidate.student_id = v_student AND v_day BETWEEN candidate.starts_on AND candidate.ends_on;
        IF v_options = '[]'::jsonb THEN
            IF p_operation = 'read' THEN RETURN jsonb_build_object('funded', false); END IF;
            RAISE EXCEPTION 'FUNDED_CASE_NOT_FOUND';
        END IF;
        SELECT * INTO v_previous FROM public.funded_training_evidence WHERE reservation_id = v_booking.id;
        IF v_previous.id IS NOT NULL AND v_previous.student_id <> v_student THEN RAISE EXCEPTION 'FUNDED_EVIDENCE_CONFLICT'; END IF;
        IF v_previous.id IS NOT NULL AND v_case_id IS NOT NULL AND v_case_id <> v_previous.case_id THEN
            RAISE EXCEPTION 'FUNDED_EVIDENCE_CONFLICT';
        END IF;
        v_case_id := coalesce(v_case_id, v_previous.case_id,
            CASE WHEN jsonb_array_length(v_options) = 1 THEN (v_options->0->>'id')::uuid END);
        v_ready := v_slot.end_at <= now();
        v_marked_absent := EXISTS(SELECT 1 FROM public.lesson_attendance
             WHERE reservation_id = v_booking.id AND status = 'absent');
        IF p_operation = 'read' THEN
            v_locked := v_previous.id IS NOT NULL AND (p_actor_role <> 'admin' OR EXISTS(
                SELECT 1 FROM public.funded_training_bill_evidence WHERE evidence_id = v_previous.id));
            RETURN jsonb_build_object('funded', true, 'case_id', v_case_id, 'case_options', v_options,
                'reservation_id', v_booking.id, 'slot_id', v_slot.id, 'occurred_on', v_day,
                'ready', v_ready, 'locked', v_locked, 'marked_absent', v_marked_absent,
                'evidence', CASE WHEN v_previous.id IS NOT NULL THEN to_jsonb(v_previous) ELSE NULL END);
        END IF;
        IF NOT v_ready THEN RAISE EXCEPTION 'FUNDED_LESSON_NOT_ENDED'; END IF;
        v_attendance := p_data->>'attendance';
        IF v_attendance IS NULL OR v_attendance NOT IN ('present', 'absent') THEN
            RAISE EXCEPTION 'INVALID_FUNDED_EVIDENCE';
        END IF;
        IF v_marked_absent AND v_attendance = 'present' THEN RAISE EXCEPTION 'FUNDED_LESSON_MARKED_ABSENT'; END IF;
        IF v_attendance = 'absent' AND EXISTS(
            SELECT 1 FROM public.lesson_reports report
              WHERE report.reservation_id = v_booking.id AND public.lesson_report_is_assessment(to_jsonb(report))) THEN
            RAISE EXCEPTION 'FUNDED_LESSON_ALREADY_ASSESSED';
        END IF;
    END IF;

    IF v_case_id IS NULL THEN RAISE EXCEPTION 'FUNDED_CASE_REQUIRED'; END IF;
    -- This is the same lock used when taking a frozen billing snapshot.
    SELECT * INTO v_case FROM public.funded_training_cases WHERE id = v_case_id FOR UPDATE;
    IF v_case.id IS NULL OR (v_mode = 'driving' AND v_case.student_id IS DISTINCT FROM v_student)
        OR v_day NOT BETWEEN v_case.starts_on AND v_case.ends_on THEN
        RAISE EXCEPTION 'FUNDED_CASE_NOT_FOUND';
    END IF;
    v_student := v_case.student_id;
    v_minutes := (p_data->>'duration_minutes')::integer;
    IF v_minutes IS NULL OR (v_attendance = 'present' AND v_minutes NOT BETWEEN 1 AND 1440)
        OR (v_attendance = 'absent' AND v_minutes <> 0) THEN
        RAISE EXCEPTION 'INVALID_FUNDED_EVIDENCE';
    END IF;
    IF v_mode = 'driving' AND v_minutes > floor(extract(epoch FROM (now() - v_slot.start_at)) / 60) THEN
        RAISE EXCEPTION 'INVALID_FUNDED_EVIDENCE';
    END IF;

    IF v_mode = 'distance' THEN
        SELECT * INTO v_previous FROM public.funded_training_evidence
          WHERE case_id = v_case_id AND occurred_on = v_day AND delivery_mode = 'distance'
            AND lower(activity_reference) = lower(v_reference);
    END IF;
    IF v_previous.id IS NOT NULL THEN
        IF v_previous.attendance = v_attendance AND v_previous.duration_minutes = v_minutes
            AND v_previous.activity_label IS NOT DISTINCT FROM v_label
            AND v_previous.occurred_on = v_day
            AND v_previous.starts_at IS NOT DISTINCT FROM v_slot.start_at
            AND v_previous.ends_at IS NOT DISTINCT FROM v_slot.end_at
            AND v_previous.slot_id IS NOT DISTINCT FROM v_slot.id THEN
            RETURN jsonb_build_object('case_id', v_case_id, 'evidence', to_jsonb(v_previous), 'duplicate', true);
        END IF;
        IF p_actor_role <> 'admin' OR EXISTS(
            SELECT 1 FROM public.funded_training_bill_evidence WHERE evidence_id = v_previous.id) THEN
            RAISE EXCEPTION 'FUNDED_EVIDENCE_LOCKED';
        END IF;
        INSERT INTO public.funded_training_evidence_revisions(evidence_id, previous_value, changed_by)
            VALUES (v_previous.id, to_jsonb(v_previous), v_actor);
        UPDATE public.funded_training_evidence SET attendance = v_attendance, duration_minutes = v_minutes,
            occurred_on = v_day, activity_label = v_label, starts_at = v_slot.start_at, ends_at = v_slot.end_at,
            slot_id = v_slot.id, validated_by = v_actor, validated_at = now(), validator_role = p_actor_role
          WHERE id = v_previous.id RETURNING * INTO v_saved;
    ELSE
        INSERT INTO public.funded_training_evidence(case_id, student_id, reservation_id, slot_id, starts_at, ends_at,
            occurred_on, delivery_mode, duration_minutes, attendance, activity_reference, activity_label, validated_by, validator_role)
          VALUES(v_case_id, v_student, v_booking.id, v_slot.id, v_slot.start_at, v_slot.end_at,
            v_day, v_mode, v_minutes, v_attendance, v_reference, v_label, v_actor, p_actor_role)
          RETURNING * INTO v_saved;
    END IF;
    RETURN jsonb_build_object('case_id', v_case_id, 'evidence', to_jsonb(v_saved), 'duplicate', false);
END;
$$;
REVOKE ALL ON FUNCTION public.manage_funded_training_evidence(text, text, text, jsonb)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.manage_funded_training_evidence(text, text, text, jsonb) TO service_role;

CREATE FUNCTION public.guard_funded_training_absence()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
    IF NEW.status = 'absent' THEN
        PERFORM pg_advisory_xact_lock(20260908, 1);
        IF EXISTS(SELECT 1 FROM public.funded_training_evidence
                  WHERE reservation_id = NEW.reservation_id AND attendance = 'present') THEN
            RAISE EXCEPTION 'LESSON_ALREADY_ATTESTED';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_funded_training_absence() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_funded_training_absence BEFORE INSERT OR UPDATE OF status ON public.lesson_attendance
    FOR EACH ROW EXECUTE FUNCTION public.guard_funded_training_absence();
COMMIT;
