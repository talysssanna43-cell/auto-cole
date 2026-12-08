-- A practical lesson can have a separate mock exam without changing its lesson report or pack choice.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE OR REPLACE FUNCTION public.lesson_mock_exam_context(p_email text, p_slot uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
    WITH booked_lesson AS (
        SELECT r.id AS reservation_id, lower(r.email) AS reservation_email, r.lesson_contract_id, s.id AS slot_id,
               s.start_at, s.end_at, s.instructor, s.instructor_id,
               lower(trim(u.email)) AS email, trim(concat_ws(' ', u.prenom, u.nom)) AS student_name,
               coalesce(nullif(c.forfait,''), nullif(u.forfait,''), 'conduite') AS pack_id,
               CASE
                   WHEN coalesce(c.forfait, u.forfait, '') ~ '(^boite-auto$|^tarif-.*-auto(-|$))' THEN 'auto'
                   WHEN c.forfait = 'boite-manuelle' OR c.forfait LIKE 'tarif-%' THEN 'manual'
                   WHEN u.transmission_type = 'auto' THEN 'auto'
                   ELSE 'manual'
               END AS transmission
        FROM public.slots s
        JOIN public.reservations r ON r.slot_id = s.id
        JOIN public.users u ON lower(u.email) = lower(trim(p_email))
        LEFT JOIN public.lesson_contracts c ON c.id = r.lesson_contract_id
        WHERE s.id = p_slot AND s.status IN ('booked','done','completed')
          AND s.start_at < s.end_at
          AND r.status IN ('upcoming','booked','pending','done','completed')
        LIMIT 2
    )
    SELECT jsonb_build_object(
        'reservation_id', reservation_id,
        'lesson_contract_id', lesson_contract_id,
        'cycle_key', 'lesson:' || reservation_id,
        'pack_id', pack_id,
        'slot_ids', jsonb_build_array(slot_id),
        'recordable', true,
        'attendance_blocked', EXISTS (
            SELECT 1 FROM public.lesson_attendance a
            WHERE a.reservation_id = booked_lesson.reservation_id AND a.status = 'absent'
        ),
        'started', start_at <= now(),
        'all_sessions_completed', end_at <= now(),
        'start_at', start_at,
        'end_at', end_at,
        'snapshot', jsonb_build_object(
            'title', 'Examen blanc',
            'student_name', student_name,
            'student_email', email,
            'instructor_name', instructor,
            'start_at', start_at,
            'end_at', end_at,
            'lesson_date', (start_at AT TIME ZONE 'Europe/Paris')::date,
            'transmission', transmission,
            'category', CASE WHEN transmission = 'auto' THEN 'B78' ELSE 'B' END,
            'sessions', jsonb_build_array(jsonb_build_object(
                'slot_id', slot_id, 'start_at', start_at, 'end_at', end_at,
                'instructor_name', instructor, 'instructor_id', instructor_id)),
            'training_minutes', extract(epoch FROM end_at - start_at) / 60
        )
    )
    FROM booked_lesson
    WHERE (SELECT count(*) FROM booked_lesson) = 1 AND reservation_email = email
$$;

CREATE OR REPLACE FUNCTION public.save_lesson_mock_exam_report(
    p_email text, p_slot uuid, p_actor text, p_role text, p_report jsonb,
    p_expected_version integer, p_transfer boolean, p_score jsonb
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    email_key text := lower(trim(p_email));
    actor_key text := lower(trim(p_actor));
    lesson jsonb;
    old_report public.student_mock_exam_reports%ROWTYPE;
    saved_report public.student_mock_exam_reports%ROWTYPE;
    next_status text := CASE WHEN p_transfer THEN 'transferred' ELSE 'draft' END;
    transfer_time timestamptz := CASE WHEN p_transfer THEN now() END;
BEGIN
    -- Serialize with attendance and planning updates, as for the shared end-of-pack sheet.
    PERFORM pg_advisory_xact_lock(20260908, 1);
    lesson := public.lesson_mock_exam_context(email_key, p_slot);
    IF lesson IS NULL THEN RAISE EXCEPTION 'LESSON_NOT_FOUND'; END IF;

    IF p_role = 'admin' THEN
        IF NOT EXISTS (SELECT 1 FROM public.users WHERE lower(email) = actor_key AND is_admin) THEN
            RAISE EXCEPTION 'FORBIDDEN';
        END IF;
    ELSIF p_role = 'instructor' THEN
        IF (SELECT count(*) FROM public.instructors WHERE lower(email) = actor_key AND is_active) <> 1
           OR NOT EXISTS (
               SELECT 1 FROM public.instructors i
               CROSS JOIN public.slots s
               WHERE lower(i.email) = actor_key AND i.is_active AND s.id = p_slot
                 AND public.booking_instructor_key(s.instructor, s.instructor_id) = 'id:' || i.id::text
           ) THEN
            RAISE EXCEPTION 'FORBIDDEN';
        END IF;
    ELSE
        RAISE EXCEPTION 'FORBIDDEN';
    END IF;

    IF NOT (lesson->>'started')::boolean THEN RAISE EXCEPTION 'LESSON_NOT_STARTED'; END IF;
    IF (lesson->>'attendance_blocked')::boolean THEN RAISE EXCEPTION 'LESSON_MARKED_ABSENT'; END IF;

    -- The service caller validates the grid and computes the score with the same code used by the PDF.
    IF p_expected_version IS NULL OR p_expected_version < 0 OR p_transfer IS NULL
       OR jsonb_typeof(p_report) IS DISTINCT FROM 'object'
       OR jsonb_typeof(p_score) IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'INVALID_MOCK_REPORT';
    END IF;
    IF p_transfer AND NOT (lesson->>'all_sessions_completed')::boolean THEN
        RAISE EXCEPTION 'MOCK_EXAM_NOT_FINISHED';
    END IF;
    IF p_transfer AND p_score->'complete' IS DISTINCT FROM 'true'::jsonb
       AND p_report->'not_completed' IS DISTINCT FROM 'true'::jsonb THEN
        RAISE EXCEPTION 'MOCK_REPORT_INCOMPLETE';
    END IF;

    SELECT * INTO old_report
    FROM public.student_mock_exam_reports
    WHERE student_email = email_key AND cycle_key = lesson->>'cycle_key'
    FOR UPDATE;
    IF old_report.version = p_expected_version + 1 AND old_report.report_data = p_report
       AND old_report.status = next_status AND old_report.saved_by = actor_key THEN
        RETURN to_jsonb(old_report);
    END IF;
    IF old_report.status = 'transferred' THEN RAISE EXCEPTION 'REPORT_ALREADY_TRANSFERRED'; END IF;
    IF coalesce(old_report.version, 0) <> p_expected_version THEN RAISE EXCEPTION 'MOCK_REPORT_STALE'; END IF;

    INSERT INTO public.student_mock_exam_reports (
        student_email, cycle_key, lesson_contract_id, pack_id, slot_ids,
        report_data, score_summary, snapshot, status, saved_by, transferred_at, transferred_by
    ) VALUES (
        email_key, lesson->>'cycle_key', (lesson->>'lesson_contract_id')::uuid, lesson->>'pack_id', ARRAY[p_slot],
        p_report, p_score, p_report || (lesson->'snapshot') || jsonb_build_object('score', p_score),
        next_status, actor_key, transfer_time, CASE WHEN p_transfer THEN actor_key END
    )
    ON CONFLICT (student_email, cycle_key) DO UPDATE SET
        report_data = excluded.report_data, score_summary = excluded.score_summary, snapshot = excluded.snapshot,
        status = excluded.status, version = student_mock_exam_reports.version + 1, saved_by = excluded.saved_by,
        updated_at = now(), transferred_at = excluded.transferred_at, transferred_by = excluded.transferred_by
    RETURNING * INTO saved_report;
    RETURN to_jsonb(saved_report);
END
$$;

REVOKE ALL ON FUNCTION public.lesson_mock_exam_context(text,uuid),
    public.save_lesson_mock_exam_report(text,uuid,text,text,jsonb,integer,boolean,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lesson_mock_exam_context(text,uuid),
    public.save_lesson_mock_exam_report(text,uuid,text,text,jsonb,integer,boolean,jsonb) TO service_role;

-- A standalone sheet counts as attendance evidence, but only a pack sheet
-- replaces a regular lesson report in the pedagogical plan.
DO $migration$
DECLARE
    plan_sql text := pg_get_functiondef('public.supplemental_transferred_mock_slot_ids(text)'::regprocedure);
    attendance_sql text := pg_get_functiondef('public.record_lesson_attendance(uuid,uuid,text,text,text)'::regprocedure);
    plan_filter constant text := $sql$WHERE m.student_email=lower(trim($1)) AND m.status='transferred'$sql$;
    standalone_filter constant text := $sql$ AND m.cycle_key NOT LIKE 'lesson:%'$sql$;
    pack_attendance constant text := $sql$public.supplemental_transferred_mock_slot_ids(booking.email) @> jsonb_build_array(lesson.id::text)$sql$;
    standalone_attendance constant text := $sql$
       OR EXISTS (SELECT 1 FROM public.student_mock_exam_reports m
         WHERE m.student_email = lower(trim(booking.email))
           AND m.cycle_key = 'lesson:' || booking.id AND m.status = 'transferred')
$sql$;
BEGIN
    IF strpos(plan_sql, plan_filter || standalone_filter) = 0 THEN
        IF strpos(plan_sql, plan_filter) = 0 THEN
            RAISE EXCEPTION 'Unexpected definition of supplemental_transferred_mock_slot_ids';
        END IF;
        EXECUTE replace(plan_sql, plan_filter, plan_filter || standalone_filter);
    END IF;
    IF strpos(attendance_sql, pack_attendance || standalone_attendance) = 0 THEN
        IF (length(attendance_sql) - length(replace(attendance_sql, pack_attendance, ''))) / length(pack_attendance) <> 2 THEN
            RAISE EXCEPTION 'Unexpected definition of record_lesson_attendance';
        END IF;
        EXECUTE replace(attendance_sql, pack_attendance, pack_attendance || standalone_attendance);
    END IF;
END
$migration$;

-- A standalone sheet also coexists with the ordinary grouped lesson report.
DO $grouped$
DECLARE
    routine regprocedure := to_regprocedure('public.save_consecutive_lesson_reports(jsonb)');
    definition text;
    transferred_filter constant text := $sql$WHERE status = 'transferred' AND lower(student_email) = lower(booking.email) AND lesson.id = ANY(slot_ids)$sql$;
    pack_only constant text := $sql$ AND cycle_key NOT LIKE 'lesson:%'$sql$;
BEGIN
    IF routine IS NULL THEN RETURN; END IF;
    definition := pg_get_functiondef(routine);
    IF strpos(definition, transferred_filter || pack_only) = 0 THEN
        IF strpos(definition, transferred_filter) = 0 THEN
            RAISE EXCEPTION 'Unexpected definition of save_consecutive_lesson_reports';
        END IF;
        EXECUTE replace(definition, transferred_filter, transferred_filter || pack_only);
    END IF;
END
$grouped$;

COMMIT;
