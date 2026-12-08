-- One staff submission for consecutive lessons. Every reservation retains its
-- original report row and competency facts for the existing follow-up logic.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.lesson_reports ADD COLUMN IF NOT EXISTS consecutive_group_id uuid;

CREATE OR REPLACE FUNCTION public.save_consecutive_lesson_reports(p_reports jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    entry jsonb;
    fields jsonb;
    incoming public.lesson_reports%ROWTYPE;
    current_report public.lesson_reports%ROWTYPE;
    saved public.lesson_reports%ROWTYPE;
    booking public.reservations%ROWTYPE;
    lesson public.slots%ROWTYPE;
    learner public.users%ROWTYPE;
    matched_learners bigint[];
    matched_instructors uuid[];
    teacher_id uuid;
    group_id uuid := gen_random_uuid();
    previous_end timestamptz;
    group_learner bigint;
    group_teacher uuid;
    group_cycle uuid;
    group_text jsonb;
    seen_reservations uuid[] := '{}';
    expected_id uuid;
    expected_time timestamptz;
    write_time timestamptz;
    saved_rows jsonb := '[]'::jsonb;
BEGIN
    IF jsonb_typeof(p_reports) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'CONSECUTIVE_REPORTS_INVALID';
    END IF;
    IF jsonb_array_length(p_reports) NOT BETWEEN 2 AND 64 THEN
        RAISE EXCEPTION 'CONSECUTIVE_REPORTS_INVALID';
    END IF;

    -- The same lock serializes booking, absence marks and competency writes.
    PERFORM pg_advisory_xact_lock(20260908, 1);
    FOR entry IN SELECT value FROM jsonb_array_elements(p_reports) LOOP
        fields := entry->'payload';
        IF jsonb_typeof(fields) IS DISTINCT FROM 'object'
            OR NOT (entry ? 'expected_report_id' AND entry ? 'expected_updated_at') THEN
            RAISE EXCEPTION 'CONSECUTIVE_REPORTS_INVALID';
        END IF;
        incoming := jsonb_populate_record(NULL::public.lesson_reports, fields);
        expected_id := (entry->>'expected_report_id')::uuid;
        expected_time := (entry->>'expected_updated_at')::timestamptz;
        IF incoming.reservation_id IS NULL OR incoming.reservation_id = ANY(seen_reservations)
            OR incoming.slot_id IS NULL OR incoming.lesson_date IS NULL OR incoming.published IS NOT TRUE
            OR nullif(btrim(incoming.summary), '') IS NULL OR nullif(btrim(incoming.next_objective), '') IS NULL
            OR nullif(btrim(incoming.instructor_email), '') IS NULL
            OR (expected_id IS NULL) <> (expected_time IS NULL) THEN
            RAISE EXCEPTION 'CONSECUTIVE_REPORTS_INVALID';
        END IF;
        seen_reservations := array_append(seen_reservations, incoming.reservation_id);

        SELECT * INTO booking FROM public.reservations WHERE id = incoming.reservation_id FOR UPDATE;
        IF NOT FOUND OR booking.slot_id IS DISTINCT FROM incoming.slot_id
            OR lower(trim(booking.email)) IS DISTINCT FROM lower(trim(incoming.student_email))
            OR coalesce(booking.status, 'upcoming') NOT IN ('upcoming', 'booked', 'pending', 'done', 'completed') THEN
            RAISE EXCEPTION 'CONSECUTIVE_REPORTS_CHANGED';
        END IF;
        SELECT * INTO lesson FROM public.slots WHERE id = booking.slot_id FOR SHARE;
        IF NOT FOUND OR lesson.start_at IS DISTINCT FROM incoming.lesson_date OR lesson.end_at IS NULL
            OR lesson.end_at <= lesson.start_at OR lesson.end_at > clock_timestamp() OR lesson.status = 'permis'
            OR (entry ? 'expected_end_at' AND lesson.end_at IS DISTINCT FROM (entry->>'expected_end_at')::timestamptz)
            OR (entry ? 'expected_instructor_id' AND lesson.instructor_id IS DISTINCT FROM (entry->>'expected_instructor_id')::uuid)
            OR EXISTS (SELECT 1 FROM public.lesson_attendance WHERE reservation_id = booking.id AND status = 'absent')
            OR EXISTS (SELECT 1 FROM public.student_mock_exam_reports
                WHERE status = 'transferred' AND lower(student_email) = lower(booking.email) AND lesson.id = ANY(slot_ids)) THEN
            RAISE EXCEPTION 'CONSECUTIVE_REPORTS_CHANGED';
        END IF;

        IF booking.user_id IS NULL THEN
            SELECT array_agg(u.id) INTO matched_learners FROM public.users u
            WHERE lower(u.email) = lower(trim(booking.email)) AND u.account_deleted_at IS NULL
                AND u.created_at <= booking.created_at;
            IF coalesce(cardinality(matched_learners), 0) <> 1 THEN
                RAISE EXCEPTION 'CONSECUTIVE_REPORTS_CHANGED';
            END IF;
        ELSE
            matched_learners := ARRAY[booking.user_id];
        END IF;
        SELECT * INTO learner FROM public.users WHERE id = matched_learners[1] FOR SHARE;
        IF NOT FOUND OR learner.account_deleted_at IS NOT NULL OR lower(learner.email) IS DISTINCT FROM lower(trim(booking.email))
            OR (entry ? 'expected_student_id' AND learner.id IS DISTINCT FROM (entry->>'expected_student_id')::bigint) THEN
            RAISE EXCEPTION 'CONSECUTIVE_REPORTS_CHANGED';
        END IF;

        teacher_id := lesson.instructor_id;
        IF teacher_id IS NULL THEN
            SELECT array_agg(i.id) INTO matched_instructors FROM public.instructors i
            WHERE lower(trim(lesson.instructor)) IN (lower(trim(i.prenom)), lower(trim(concat_ws(' ', i.prenom, i.nom))));
            IF coalesce(cardinality(matched_instructors), 0) <> 1 THEN
                RAISE EXCEPTION 'CONSECUTIVE_REPORTS_CHANGED';
            END IF;
            teacher_id := matched_instructors[1];
        END IF;

        IF previous_end IS NULL THEN
            group_learner := learner.id;
            group_teacher := teacher_id;
            group_cycle := booking.lesson_contract_id;
            group_text := jsonb_build_array(incoming.summary, coalesce(incoming.strengths,''), incoming.next_objective, incoming.instructor_email);
        ELSIF previous_end <> lesson.start_at OR group_learner <> learner.id OR group_teacher <> teacher_id
            OR group_cycle IS DISTINCT FROM booking.lesson_contract_id
            OR group_text IS DISTINCT FROM jsonb_build_array(incoming.summary, coalesce(incoming.strengths,''), incoming.next_objective, incoming.instructor_email) THEN
            RAISE EXCEPTION 'CONSECUTIVE_REPORTS_CHANGED';
        END IF;
        previous_end := lesson.end_at;

        SELECT * INTO current_report FROM public.lesson_reports WHERE reservation_id = booking.id FOR UPDATE;
        IF current_report.id IS DISTINCT FROM expected_id OR current_report.updated_at IS DISTINCT FROM expected_time
            OR current_report.consecutive_group_id IS NOT NULL THEN
            RAISE EXCEPTION 'REPORT_CHANGED_RELOAD';
        END IF;
        write_time := greatest(clock_timestamp(), expected_time + interval '1 microsecond');
        IF current_report.id IS NULL THEN
            INSERT INTO public.lesson_reports (reservation_id, slot_id, student_email, instructor_email, instructor_name,
                lesson_date, summary, strengths, next_objective, course_number, curriculum_lesson_number, is_correction,
                target_objective_ids, correction_source_report_id, competencies, published, updated_at, consecutive_group_id,
                supplemental_unit_assessments, supplemental_unit_count, supplemental_summary_only, refinement_course_assignments)
            VALUES (booking.id, lesson.id, lower(trim(booking.email)), incoming.instructor_email, incoming.instructor_name,
                lesson.start_at, incoming.summary, coalesce(incoming.strengths, ''), incoming.next_objective, incoming.course_number,
                incoming.curriculum_lesson_number, incoming.is_correction, incoming.target_objective_ids, incoming.correction_source_report_id,
                incoming.competencies, true, write_time, group_id, coalesce(incoming.supplemental_unit_assessments, '[]'::jsonb),
                incoming.supplemental_unit_count, coalesce(incoming.supplemental_summary_only, false),
                coalesce(incoming.refinement_course_assignments, '[]'::jsonb))
            RETURNING * INTO saved;
        ELSE
            UPDATE public.lesson_reports SET slot_id = lesson.id, student_email = lower(trim(booking.email)),
                instructor_email = incoming.instructor_email, instructor_name = incoming.instructor_name, lesson_date = lesson.start_at,
                summary = incoming.summary, strengths = coalesce(incoming.strengths, ''), next_objective = incoming.next_objective,
                course_number = incoming.course_number, curriculum_lesson_number = incoming.curriculum_lesson_number,
                is_correction = incoming.is_correction, target_objective_ids = incoming.target_objective_ids,
                correction_source_report_id = incoming.correction_source_report_id, competencies = incoming.competencies,
                published = true, updated_at = write_time, consecutive_group_id = group_id,
                supplemental_unit_assessments = CASE WHEN fields ? 'supplemental_unit_assessments'
                    THEN incoming.supplemental_unit_assessments ELSE current_report.supplemental_unit_assessments END,
                supplemental_unit_count = CASE WHEN fields ? 'supplemental_unit_count'
                    THEN incoming.supplemental_unit_count ELSE current_report.supplemental_unit_count END,
                supplemental_summary_only = CASE WHEN fields ? 'supplemental_summary_only'
                    THEN incoming.supplemental_summary_only ELSE current_report.supplemental_summary_only END,
                refinement_course_assignments = CASE WHEN fields ? 'refinement_course_assignments'
                    THEN incoming.refinement_course_assignments ELSE current_report.refinement_course_assignments END
            WHERE id = current_report.id AND updated_at = expected_time RETURNING * INTO saved;
            IF NOT FOUND THEN RAISE EXCEPTION 'REPORT_CHANGED_RELOAD'; END IF;
        END IF;
        saved_rows := saved_rows || jsonb_build_array(to_jsonb(saved));
    END LOOP;
    RETURN jsonb_build_object('consecutive_group_id', group_id, 'reports', saved_rows);
EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'REPORT_CHANGED_RELOAD';
END;
$function$;

REVOKE ALL ON FUNCTION public.save_consecutive_lesson_reports(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_consecutive_lesson_reports(jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
