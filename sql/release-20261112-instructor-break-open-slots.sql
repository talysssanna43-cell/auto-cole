-- Install after release-20261106-instructor-break-reschedule.sql.
-- The migration itself does not change any instructor or slot rows.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $migration$
DECLARE
    -- Supabase may preserve CRLF when a function is installed from the SQL editor.
    definition text:=replace(pg_get_functiondef('public.protect_instructor_break_preference()'::regprocedure),
        chr(13)||chr(10),chr(10));
    declaration text:='    changes jsonb;';
    conflict_check text:=replace($anchor$    IF EXISTS(SELECT 1 FROM pg_temp.instructor_break_projected_slots a JOIN pg_temp.instructor_break_projected_slots b
        ON a.id<b.id AND a.teacher_key=b.teacher_key AND a.start_at<b.end_at AND a.end_at>b.start_at$anchor$,chr(13)||chr(10),chr(10));
    audit text:=$anchor$VALUES(audit_id,OLD.id,effective_date,to_jsonb(OLD),to_jsonb(NEW),changes);$anchor$;
    cleanup text:=$cleanup$    -- An empty grid opening yields to a course, exam or closed interval.
    -- Explicit openings and slots with linked history still require review.
    FOR item IN
        SELECT s.id,s.start_at FROM public.slots s
        JOIN pg_temp.instructor_break_projected_slots opening ON opening.id=s.id
        WHERE opening.status='available'
            AND coalesce(s.notes,'') ~* '^[[:space:]]*(\[vehicle:[a-z0-9-]+\][[:space:]]*)*$'
            AND EXISTS (
                SELECT 1 FROM pg_temp.instructor_break_projected_slots occupied
                WHERE occupied.teacher_key=opening.teacher_key
                    AND occupied.status IN ('booked','permis','indisponible')
                    AND (opening.changed OR occupied.changed)
                    AND opening.start_at<occupied.end_at AND opening.end_at>occupied.start_at
            )
        ORDER BY s.start_at,s.id FOR UPDATE OF s
    LOOP
        IF EXISTS(SELECT 1 FROM public.reservations WHERE slot_id=item.id) THEN CONTINUE; END IF;
        opening_in_use:=false;
        FOREACH related_table IN ARRAY ARRAY['lesson_reports','lesson_attendance_events','student_supplemental_lesson_assignments','student_mock_exam_reports'] LOOP
            IF to_regclass('public.'||related_table) IS NULL THEN CONTINUE; END IF;
            EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.%I WHERE %s)',related_table,
                CASE WHEN related_table='student_mock_exam_reports' THEN '$1=ANY(slot_ids)' ELSE 'slot_id=$1' END)
                INTO opening_in_use USING item.id;
            EXIT WHEN opening_in_use;
        END LOOP;
        IF opening_in_use THEN CONTINUE; END IF;

        -- Keep the full row for planning audit. Earlier cancellations already
        -- keep their own independent snapshots in lesson_cancellation_audit.
        DELETE FROM public.slots s WHERE s.id=item.id RETURNING to_jsonb(s) INTO retired_slot;
        retired_openings:=retired_openings || jsonb_build_array(jsonb_build_object(
            'id',item.id,'before',retired_slot,'after',NULL));
        DELETE FROM pg_temp.instructor_break_retime_plan WHERE id=item.id;
        DELETE FROM pg_temp.instructor_break_projected_slots WHERE id=item.id;
    END LOOP;
$cleanup$;
BEGIN
    IF position('retired_openings jsonb' IN definition)>0 THEN RETURN; END IF;
    IF position(declaration IN definition)=0 OR position(conflict_check IN definition)=0
        OR position(audit IN definition)=0 THEN
        RAISE EXCEPTION 'INSTRUCTOR_BREAK_OPEN_SLOTS_REQUIRES_REVIEW';
    END IF;
    EXECUTE replace(replace(replace(definition,declaration,declaration||$variables$
    retired_openings jsonb:='[]'::jsonb;
    retired_slot jsonb;
    related_table text;
    opening_in_use boolean;
$variables$),conflict_check,cleanup||conflict_check),audit,
        'VALUES(audit_id,OLD.id,effective_date,to_jsonb(OLD),to_jsonb(NEW),changes || retired_openings);');
END;
$migration$;

COMMIT;
