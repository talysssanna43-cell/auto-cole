-- Add a dated competency assessment without manufacturing a driving lesson.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE public.lesson_reports
    ADD COLUMN IF NOT EXISTS assessment_source text NOT NULL DEFAULT 'scheduled_lesson',
    ADD COLUMN IF NOT EXISTS assessment_subject_id text,
    ADD COLUMN IF NOT EXISTS assessment_revision integer,
    ALTER COLUMN reservation_id DROP NOT NULL;

ALTER TABLE public.lesson_reports DROP CONSTRAINT IF EXISTS lesson_reports_assessment_source_check;
ALTER TABLE public.lesson_reports ADD CONSTRAINT lesson_reports_assessment_source_check CHECK (
    (assessment_source = 'scheduled_lesson' AND reservation_id IS NOT NULL
        AND assessment_subject_id IS NULL AND assessment_revision IS NULL)
    OR
    (assessment_source = 'standalone_admin' AND reservation_id IS NULL AND slot_id IS NULL
        AND assessment_subject_id IS NOT NULL AND btrim(assessment_subject_id) <> ''
        AND assessment_revision IS NOT NULL AND assessment_revision > 0
        AND course_number IS NULL AND curriculum_lesson_number IS NULL
        AND is_correction IS FALSE AND correction_source_report_id IS NULL
        AND supplemental_unit_count IS NULL AND supplemental_unit_assessments = '[]'::jsonb
        AND supplemental_summary_only IS FALSE AND refinement_course_assignments = '[]'::jsonb
        AND published IS TRUE)
);

CREATE UNIQUE INDEX IF NOT EXISTS lesson_reports_standalone_revision
    ON public.lesson_reports (assessment_subject_id, assessment_revision)
    WHERE assessment_source = 'standalone_admin';

CREATE OR REPLACE FUNCTION public.record_standalone_admin_competencies(
    p_student_id text, p_actor_email text, p_expected_version integer, p_assessments jsonb
)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public,pg_temp AS $record$
DECLARE
    student public.users%ROWTYPE;
    student_id text := btrim(p_student_id);
    actor text := lower(btrim(p_actor_email));
    automatic boolean;
    latest_revision integer;
    objectives jsonb;
    assessed_at timestamptz;
BEGIN
    -- Netlify authenticates the administrator (including the configured admin).
    -- This function is reachable only by the service role.
    IF actor IS NULL OR actor !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
        RAISE EXCEPTION 'FORBIDDEN';
    END IF;
    IF jsonb_typeof(p_assessments) IS DISTINCT FROM 'object' OR p_assessments = '{}'::jsonb
        OR p_expected_version IS NULL OR p_expected_version < 0 OR p_expected_version = 2147483647 THEN
        RAISE EXCEPTION 'COMPETENCY_ASSESSMENT_INVALID';
    END IF;

    -- Use the existing order of locks for lesson report and booking writes.
    PERFORM pg_advisory_xact_lock(20260908, 1);
    SELECT u.* INTO student FROM public.users u
    WHERE u.id::text = student_id AND u.account_deleted_at IS NULL
        AND u.is_admin IS NOT TRUE AND u.is_moniteur IS NOT TRUE
    FOR UPDATE;
    IF NOT FOUND OR coalesce(btrim(student.email), '') = '' THEN
        RAISE EXCEPTION 'STUDENT_NOT_FOUND';
    END IF;
    automatic := coalesce(student.transmission_type = 'auto', false)
        OR coalesce(student.forfait, '') ~ '(^boite-auto$|^tarif-.*-auto-)';
    IF EXISTS (
        SELECT 1 FROM jsonb_each(p_assessments) AS grade
        WHERE grade.key !~ '^(c1_[1-9]|c2_[1-8]|c3_[1-9])$'
            OR (automatic AND grade.key = 'c1_6')
            OR jsonb_typeof(grade.value) <> 'number' OR grade.value::text NOT IN ('1', '3')
    ) THEN
        RAISE EXCEPTION 'COMPETENCY_ASSESSMENT_INVALID';
    END IF;

    SELECT coalesce(max(r.assessment_revision), 0) INTO latest_revision FROM public.lesson_reports r
    WHERE r.assessment_subject_id = student_id AND r.assessment_source = 'standalone_admin';
    IF latest_revision <> p_expected_version THEN
        RAISE EXCEPTION 'COMPETENCY_REVIEW_CHANGED';
    END IF;
    SELECT jsonb_agg(objective ORDER BY objective) INTO objectives
    FROM jsonb_object_keys(p_assessments) AS objective;
    assessed_at := clock_timestamp();
    INSERT INTO public.lesson_reports (
        student_email, instructor_email, instructor_name, lesson_date,
        target_objective_ids, competencies, created_at, updated_at,
        assessment_source, assessment_subject_id, assessment_revision
    ) VALUES (
        lower(btrim(student.email)), actor, 'Administration', assessed_at,
        objectives, p_assessments, assessed_at, assessed_at,
        'standalone_admin', student_id, latest_revision + 1
    );
    RETURN latest_revision + 1;
END;
$record$;

REVOKE ALL ON FUNCTION public.record_standalone_admin_competencies(text,text,integer,jsonb)
    FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_standalone_admin_competencies(text,text,integer,jsonb) TO service_role;

DO $readers$
DECLARE
    definition text;
    old_clause text;
    new_clause text;
BEGIN
    definition := pg_get_functiondef('public.supplemental_lesson_plan_source(text)'::regprocedure);
    IF strpos(definition, 'r.assessment_subject_id') = 0 THEN
        old_clause := 'FROM public.lesson_reports r WHERE lower(r.student_email)=lower(trim(p_email)) AND r.published IS TRUE';
        new_clause := old_clause || $clause$
    AND (r.assessment_source <> 'standalone_admin' OR r.assessment_subject_id = (SELECT value->>'id' FROM profile))
$clause$;
        IF strpos(definition, old_clause) = 0 THEN RAISE EXCEPTION 'SUPPLEMENTAL_REPORT_READER_CHANGED'; END IF;
        definition := replace(definition, old_clause, new_clause);
        old_clause := '''lesson_date'',r.lesson_date,''target_objective_ids'',r.target_objective_ids,''competencies'',r.competencies,';
        new_clause := old_clause || $clause$
    'assessment_source',r.assessment_source,'assessment_subject_id',r.assessment_subject_id,
$clause$;
        IF strpos(definition, old_clause) = 0 THEN RAISE EXCEPTION 'SUPPLEMENTAL_REPORT_READER_CHANGED'; END IF;
        EXECUTE replace(definition, old_clause, new_clause);
    END IF;

    definition := pg_get_functiondef('public.supplemental_report_prior_levels(text,timestamptz,timestamptz)'::regprocedure);
    IF strpos(definition, 'lr.assessment_subject_id') = 0 THEN
        old_clause := 'WHERE lower(lr.student_email)=p_email AND lr.published IS TRUE AND attendance.status IS DISTINCT FROM ''absent''';
        new_clause := old_clause || $clause$
   AND (lr.assessment_source <> 'standalone_admin' OR EXISTS (
       SELECT 1 FROM public.users u WHERE u.id::text = lr.assessment_subject_id
           AND lower(btrim(u.email)) = p_email AND u.account_deleted_at IS NULL))
$clause$;
        IF strpos(definition, old_clause) = 0 THEN RAISE EXCEPTION 'SUPPLEMENTAL_REPORT_READER_CHANGED'; END IF;
        EXECUTE replace(definition, old_clause, new_clause);
    END IF;
END;
$readers$;

NOTIFY pgrst, 'reload schema';
COMMIT;
