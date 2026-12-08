-- The two final courses share one report even when taught by different instructors.
-- Replace only the affected checks in the installed functions. No existing records are rewritten.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $migration$
DECLARE
    context_sql text := replace(pg_get_functiondef('public.pack_finish_lesson_context(text,uuid)'::regprocedure), E'\r\n', E'\n');
    save_sql text := replace(pg_get_functiondef('public.save_mock_exam_report(text,uuid,text,text,jsonb,integer,boolean)'::regprocedure), E'\r\n', E'\n');
    fragment text[];
    pair_check constant text := 'recordable:=total_minutes=90 AND non_overlapping AND final_numbers=ARRAY[volume-1,volume];';
    choice_check constant text := $sql$ctx->>'choice' IS DISTINCT FROM 'mock_exam'$sql$;
    instructor_check constant text := $sql$public.booking_instructor_key(slot.instructor,slot.instructor_id) IS DISTINCT FROM 'id:'||teacher.id::text$sql$;
BEGIN
    IF strpos(context_sql, pair_check) = 0 THEN
        FOREACH fragment SLICE 1 IN ARRAY ARRAY[
            ARRAY['teacher_key text; teacher_name text; same_teacher boolean:=true; ', ''],
            ARRAY[
                '       IF teacher_key IS NULL THEN teacher_key:=public.booking_instructor_key(candidate.instructor,candidate.instructor_id); teacher_name:=candidate.instructor;' || E'\n' ||
                '       ELSE same_teacher:=same_teacher AND teacher_key=public.booking_instructor_key(candidate.instructor,candidate.instructor_id); END IF;' || E'\n',
                ''
            ],
            ARRAY['recordable:=total_minutes=90 AND same_teacher AND non_overlapping AND final_numbers=ARRAY[volume-1,volume];', pair_check],
            ARRAY[$sql$WHEN NOT same_teacher THEN 'MOCK_EXAM_INSTRUCTORS_DIFFER' $sql$, ''],
            ARRAY[$sql$'instructor_name',teacher_name,'start_at'$sql$, $sql$'instructor_name',sessions->0->>'instructor_name','start_at'$sql$]
        ] LOOP
            IF strpos(context_sql, fragment[1]) = 0 THEN
                RAISE EXCEPTION 'Unexpected definition of pack_finish_lesson_context';
            END IF;
            context_sql := replace(context_sql, fragment[1], fragment[2]);
        END LOOP;
        EXECUTE context_sql;
    END IF;

    -- Require an explicit mock-exam choice and a positively matched instructor.
    IF strpos(save_sql, choice_check) = 0 OR strpos(save_sql, instructor_check) = 0 THEN
        FOREACH fragment SLICE 1 IN ARRAY ARRAY[
            ARRAY[$sql$ctx->>'choice'<>'mock_exam'$sql$, choice_check],
            ARRAY[$sql$public.booking_instructor_key(slot.instructor,slot.instructor_id)<>'id:'||teacher.id::text$sql$, instructor_check]
        ] LOOP
            IF strpos(save_sql, fragment[2]) = 0 THEN
                IF strpos(save_sql, fragment[1]) = 0 THEN
                    RAISE EXCEPTION 'Unexpected definition of save_mock_exam_report';
                END IF;
                save_sql := replace(save_sql, fragment[1], fragment[2]);
            END IF;
        END LOOP;
        EXECUTE save_sql;
    END IF;
END
$migration$;

COMMIT;
