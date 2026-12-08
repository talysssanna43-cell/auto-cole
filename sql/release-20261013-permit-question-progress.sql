BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE public.driving_prep_progress
    ADD COLUMN IF NOT EXISTS question_progress jsonb NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS question_history_unknown boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS last_attempt_key text;
-- The authenticated function checks ownership and computes answer correctness.
REVOKE INSERT,UPDATE,DELETE ON public.driving_prep_progress FROM anon,authenticated;

CREATE TABLE IF NOT EXISTS public.permit_question_attempt_receipts (
    progress_id uuid NOT NULL REFERENCES public.driving_prep_progress(id) ON DELETE CASCADE,
    attempt_key text NOT NULL CHECK(length(attempt_key) BETWEEN 1 AND 120),
    recorded_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(progress_id,attempt_key)
);
ALTER TABLE public.permit_question_attempt_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.permit_question_attempt_receipts FROM PUBLIC,anon,authenticated,service_role;

-- Existing scores remain untouched. Missing old answer details cannot be reconstructed.
CREATE OR REPLACE FUNCTION public.record_permit_question_progress(
    p_student_email text, p_session_id integer, p_session_title text,
    p_questions jsonb DEFAULT '{}'::jsonb, p_completion jsonb DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_email text := lower(trim(p_student_email));
    v_row public.driving_prep_progress;
    v_key text;
    v_answer jsonb;
    v_time timestamptz;
    v_old_time timestamptz;
    v_score integer;
    v_total integer;
    v_percent numeric;
    v_attempt text;
    v_new_attempt boolean;
    v_changed boolean := false;
    v_now timestamptz := clock_timestamp();
BEGIN
    IF v_email IS NULL OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
        OR p_session_id NOT BETWEEN 1 AND 7 OR p_session_id IS NULL
        OR jsonb_typeof(p_questions) IS DISTINCT FROM 'object'
        OR (SELECT count(*) FROM jsonb_object_keys(p_questions)) > 14 THEN
        RAISE EXCEPTION 'INVALID_PERMIT_PROGRESS';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.users WHERE lower(email) = v_email) THEN
        RAISE EXCEPTION 'STUDENT_NOT_FOUND';
    END IF;
    -- Preserve older email casing and serialize the first simultaneous answers as well.
    PERFORM pg_advisory_xact_lock(hashtextextended('permit-question:'||v_email||':'||p_session_id,0));
    SELECT * INTO v_row FROM public.driving_prep_progress
        WHERE lower(student_email)=v_email AND session_id=p_session_id
        ORDER BY updated_at DESC NULLS LAST LIMIT 1 FOR UPDATE;
    IF NOT FOUND THEN
        INSERT INTO public.driving_prep_progress(student_email,session_id,session_title,question_history_unknown)
        VALUES(v_email,p_session_id,left(coalesce(p_session_title,''),160),
            p_completion IS NOT NULL AND coalesce((p_completion->>'details_available')::boolean,false)=false
                AND p_questions='{}'::jsonb) RETURNING * INTO v_row;
    END IF;
    FOR v_key,v_answer IN SELECT key,value FROM jsonb_each(p_questions) LOOP
        IF v_key !~ ('^s'||p_session_id||'-q(0[1-9]|1[0-4])$')
            OR jsonb_typeof(v_answer) IS DISTINCT FROM 'object'
            OR jsonb_typeof(v_answer->'answer_index') IS DISTINCT FROM 'number'
            OR (v_answer->>'answer_index') !~ '^[0-3]$'
            OR jsonb_typeof(v_answer->'correct') IS DISTINCT FROM 'boolean' THEN
            RAISE EXCEPTION 'INVALID_PERMIT_ANSWER';
        END IF;
        BEGIN v_time := (v_answer->>'answered_at')::timestamptz;
        EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'INVALID_PERMIT_ANSWER'; END;
        IF v_time IS NULL OR v_time > v_now + interval '5 minutes' OR v_time < v_now - interval '1 year' THEN
            RAISE EXCEPTION 'INVALID_PERMIT_ANSWER';
        END IF;
        v_old_time := (v_row.question_progress->v_key->>'answered_at')::timestamptz;
        IF v_old_time IS NULL OR v_time > v_old_time THEN
            v_changed := true;
            v_row.question_progress := jsonb_set(v_row.question_progress,ARRAY[v_key],
                jsonb_build_object('answer_index',(v_answer->>'answer_index')::integer,
                    'correct',(v_answer->>'correct')::boolean,'answered_at',v_time),true);
        END IF;
    END LOOP;
    IF p_completion IS NOT NULL THEN
        IF jsonb_typeof(p_completion) IS DISTINCT FROM 'object'
            OR jsonb_typeof(p_completion->'score') IS DISTINCT FROM 'number'
            OR (p_completion->>'score') !~ '^([0-9]|1[0-4])$'
            OR p_completion->>'total' IS DISTINCT FROM '14'
            OR length(coalesce(p_completion->>'attempt_key','')) NOT BETWEEN 1 AND 120 THEN
            RAISE EXCEPTION 'INVALID_PERMIT_COMPLETION';
        END IF;
        v_score := (p_completion->>'score')::integer; v_total := 14;
        v_percent := round(v_score*100.0/v_total); v_attempt := p_completion->>'attempt_key';
        -- A completed, resumed attempt proves its answers even if an old local save has no dates.
        IF jsonb_typeof(coalesce(p_completion->'answers','{}'::jsonb)) IS DISTINCT FROM 'object'
            OR (SELECT count(*) FROM jsonb_object_keys(coalesce(p_completion->'answers','{}'::jsonb)))>14 THEN
            RAISE EXCEPTION 'INVALID_PERMIT_COMPLETION';
        END IF;
        FOR v_key,v_answer IN SELECT key,value FROM jsonb_each(coalesce(p_completion->'answers','{}'::jsonb)) LOOP
            IF v_key !~ ('^s'||p_session_id||'-q(0[1-9]|1[0-4])$')
                OR jsonb_typeof(v_answer->'answer_index') IS DISTINCT FROM 'number'
                OR (v_answer->>'answer_index') !~ '^[0-3]$'
                OR jsonb_typeof(v_answer->'correct') IS DISTINCT FROM 'boolean' THEN
                RAISE EXCEPTION 'INVALID_PERMIT_COMPLETION';
            END IF;
            IF NOT v_row.question_progress ? v_key THEN
                v_changed := true;
                v_row.question_progress := jsonb_set(v_row.question_progress,ARRAY[v_key],
                    jsonb_build_object('answer_index',(v_answer->>'answer_index')::integer,
                        'correct',(v_answer->>'correct')::boolean,'answered_at',NULL),true);
            END IF;
        END LOOP;
        INSERT INTO public.permit_question_attempt_receipts(progress_id,attempt_key) VALUES(v_row.id,v_attempt)
            ON CONFLICT DO NOTHING;
        v_new_attempt := FOUND;
        IF v_new_attempt THEN
            v_changed := true;
            v_row.attempts := v_row.attempts+1;
            IF v_percent >= v_row.best_percent THEN
                v_row.best_score := v_score; v_row.best_percent := v_percent;
                v_row.total_questions := v_total;
            END IF;
            v_row.last_attempt_key := v_attempt;
            v_row.status := CASE WHEN v_row.best_percent>=70 THEN 'validated' ELSE 'to_review' END;
        END IF;
    END IF;
    IF v_changed THEN
    UPDATE public.driving_prep_progress SET question_progress=v_row.question_progress,
        attempts=v_row.attempts,best_score=v_row.best_score,best_percent=v_row.best_percent,
        total_questions=v_row.total_questions,status=v_row.status,last_attempt_key=v_row.last_attempt_key,
        last_reviewed_at=greatest(last_reviewed_at,v_now),updated_at=v_now
        WHERE id=v_row.id RETURNING * INTO v_row;
    END IF;
    RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.record_permit_question_progress(text,integer,text,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_permit_question_progress(text,integer,text,jsonb,jsonb) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
