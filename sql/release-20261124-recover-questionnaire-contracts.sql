BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.saved_questionnaire_contract_recovery (
    questionnaire_id uuid PRIMARY KEY REFERENCES public.student_evaluations(id) ON DELETE CASCADE,
    status text NOT NULL CHECK (status IN ('processing','prepared','retry','needs_review','skipped')),
    lease_token uuid,
    attempts integer NOT NULL CHECK (attempts > 0),
    next_attempt_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    last_error text CHECK (length(last_error) <= 80),
    CHECK ((status = 'processing') = (lease_token IS NOT NULL))
);
ALTER TABLE public.saved_questionnaire_contract_recovery ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.saved_questionnaire_contract_recovery FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.claim_saved_questionnaire_contract_recoveries(p_limit integer)
RETURNS TABLE(questionnaire_id uuid, student_email text, evaluation_id uuid, lease_token uuid, attempts integer)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $claim$
    WITH due AS MATERIALIZED (
        SELECT original.id, lower(learner.email) AS email, digital.id AS digital_id
        FROM public.student_evaluations original
        JOIN public.users learner ON lower(learner.email) = lower(original.student_email)
        LEFT JOIN public.saved_questionnaire_contract_recovery previous ON previous.questionnaire_id = original.id
        LEFT JOIN LATERAL (
            SELECT e.id
            FROM public.student_evaluations e
            WHERE lower(e.student_email) = lower(learner.email) AND e.source = 'digital_assessment'
                AND e.questionnaire_data->>'questionnaire_id' = original.id::text
            ORDER BY e.evaluated_at DESC, e.created_at DESC
            LIMIT 1
        ) digital ON previous.questionnaire_id IS NOT NULL
        WHERE original.source = 'student_questionnaire'
            AND learner.account_deleted_at IS NULL AND learner.is_admin IS NOT TRUE AND learner.is_moniteur IS NOT TRUE
            AND (previous.questionnaire_id IS NULL OR
                (previous.status IN ('processing','retry','needs_review') AND previous.next_attempt_at <= now()))
            AND NOT EXISTS (
                SELECT 1 FROM public.student_contracts c
                WHERE lower(c.student_email) = lower(learner.email) AND c.status IN ('available','signed_copy')
            )
            AND CASE WHEN digital.id IS NULL
                THEN public.student_questionnaire_contract_candidate(learner.email, original.id) IS NOT NULL
                ELSE coalesce((public.student_digital_assessment_contract_eligibility(learner.email, digital.id)->>'eligible')::boolean, false)
            END
        ORDER BY previous.updated_at NULLS FIRST, original.created_at, original.id
        LIMIT greatest(1, least(coalesce(p_limit,3), 5))
        FOR UPDATE OF original SKIP LOCKED
    ), taken AS (
        INSERT INTO public.saved_questionnaire_contract_recovery AS recovery
            (questionnaire_id,status,lease_token,attempts,next_attempt_at,updated_at)
        SELECT due.id,'processing',gen_random_uuid(),1,now()+interval '5 minutes',now()
        FROM due
        ON CONFLICT (questionnaire_id) DO UPDATE SET
            status = 'processing', lease_token = excluded.lease_token,
            attempts = recovery.attempts + 1, next_attempt_at = excluded.next_attempt_at, updated_at = excluded.updated_at
        WHERE recovery.status IN ('processing','retry','needs_review') AND recovery.next_attempt_at <= now()
        RETURNING recovery.questionnaire_id,recovery.lease_token,recovery.attempts
    )
    SELECT due.id,due.email,due.digital_id,taken.lease_token,taken.attempts
    FROM taken JOIN due ON due.id=taken.questionnaire_id;
$claim$;

CREATE OR REPLACE FUNCTION public.finish_saved_questionnaire_contract_recovery(
    p_questionnaire_id uuid, p_lease_token uuid, p_status text, p_error text
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $finish$
BEGIN
    IF p_status NOT IN ('prepared','retry','needs_review','skipped') OR p_status IS NULL THEN
        RAISE EXCEPTION 'QUESTIONNAIRE_RECOVERY_OUTCOME_INVALID';
    END IF;
    UPDATE public.saved_questionnaire_contract_recovery r
    SET status=p_status, lease_token=NULL, updated_at=clock_timestamp(),
        last_error=CASE WHEN p_error ~ '^[A-Za-z0-9_]{1,80}$' THEN p_error ELSE NULL END,
        next_attempt_at=CASE p_status
            WHEN 'retry' THEN now()+interval '5 minutes'*least(r.attempts,12)
            WHEN 'needs_review' THEN now()+interval '1 day'
            ELSE 'infinity'::timestamptz
        END
    WHERE r.questionnaire_id=p_questionnaire_id AND r.lease_token=p_lease_token AND r.status='processing';
    RETURN FOUND;
END;
$finish$;

-- The recovery prepares the document without creating a generic signature mail job.
-- Manual student preparation and the representative invitation remain separate.
DO $compatibility$
DECLARE
    definition text := pg_get_functiondef('public.complete_saved_student_questionnaire_assessment(text,jsonb)'::regprocedure);
    anchor text := $before$IF (public.student_digital_assessment_contract_eligibility(assessment.student_email,assessment.id)->>'eligible')::boolean THEN$before$;
    guard text := $after$IF (public.student_digital_assessment_contract_eligibility(assessment.student_email,assessment.id)->>'eligible')::boolean
  AND NOT EXISTS(SELECT 1 FROM public.saved_questionnaire_contract_recovery r WHERE r.questionnaire_id=initial.id) THEN$after$;
BEGIN
    IF strpos(definition, guard) > 0 THEN RETURN; END IF;
    IF length(definition)-length(replace(definition,anchor,'')) <> length(anchor) THEN
        RAISE EXCEPTION 'SAVED_QUESTIONNAIRE_RECOVERY_BASELINE_REQUIRED';
    END IF;
    EXECUTE replace(definition, anchor, guard);
END;
$compatibility$;

REVOKE ALL ON FUNCTION public.claim_saved_questionnaire_contract_recoveries(integer),
    public.finish_saved_questionnaire_contract_recovery(uuid,uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_saved_questionnaire_contract_recoveries(integer),
    public.finish_saved_questionnaire_contract_recovery(uuid,uuid,text,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
