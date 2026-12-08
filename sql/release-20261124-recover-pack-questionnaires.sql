BEGIN;
SET LOCAL lock_timeout = '5s';

-- A renewal can reuse an assessment independently of its initial contract.
-- Keep the retry state with that specific, paid pack requirement.
CREATE TABLE IF NOT EXISTS public.pack_questionnaire_contract_recovery (
    pack_requirement_id uuid PRIMARY KEY REFERENCES public.pack_contract_requirements(id) ON DELETE CASCADE,
    status text NOT NULL CHECK (status IN ('processing','prepared','retry','needs_review','skipped')),
    lease_token uuid,
    attempts integer NOT NULL CHECK (attempts > 0),
    next_attempt_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    last_error text CHECK (length(last_error) <= 80),
    CHECK ((status = 'processing') = (lease_token IS NOT NULL))
);
ALTER TABLE public.pack_questionnaire_contract_recovery ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pack_questionnaire_contract_recovery FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.saved_pack_questionnaire_eligible(
    p_requirement public.pack_contract_requirements, p_learner public.users, p_questionnaire public.student_evaluations
) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $eligible$
    SELECT coalesce(public.paid_pack_contract_matches_current(p_requirement,p_learner)
        AND p_requirement.lesson_unit_minutes = 45
        AND p_questionnaire.source = 'student_questionnaire'
        AND lower(p_questionnaire.student_email) = lower(p_learner.email)
        AND p_questionnaire.transmission = CASE WHEN p_requirement.transmission = 'auto' THEN 'automatic' ELSE 'manual' END
        AND p_questionnaire.questionnaire_data->>'version' = 'breteuil-initial-questionnaire-v1'
        AND p_questionnaire.questionnaire_data->>'rubric_version' = 'breteuil-declaratif-v1'
        AND p_questionnaire.pdf_ready_at IS NOT NULL
        AND btrim(p_questionnaire.pdf_storage_path) <> ''
        AND p_questionnaire.pdf_sha256 ~ '^[a-f0-9]{64}$', false);
$eligible$;
REVOKE ALL ON FUNCTION public.saved_pack_questionnaire_eligible(
    public.pack_contract_requirements,public.users,public.student_evaluations) FROM PUBLIC, anon, authenticated, service_role;

-- Preserve the initial-registration rules and distinguish the current pack
-- from older contracts even when their catalogue pack IDs are identical.
DO $patch$
DECLARE
    definition text := pg_get_functiondef('public.student_questionnaire_contract_candidate(text,uuid)'::regprocedure);
    signature text := 'public.student_questionnaire_contract_candidate(p_email text, p_evaluation_id uuid)';
    anchor text := $old$ SELECT * INTO questionnaire FROM public.student_evaluations WHERE lower(student_email)=lower(learner.email)$old$;
    branch text := $new$ -- PAID_PACK_QUESTIONNAIRE_CANDIDATE
 IF EXISTS(SELECT 1 FROM public.pack_contract_requirements r WHERE r.student_id=learner.id::text
     AND public.pack_contract_matches_current(r,learner)) THEN
   IF p_include_paid_pack IS NOT TRUE THEN RETURN NULL; END IF;
   SELECT e.* INTO questionnaire FROM public.student_evaluations e
     WHERE lower(e.student_email)=lower(learner.email)
     ORDER BY e.evaluated_at DESC,e.created_at DESC,e.id DESC LIMIT 1;
   IF questionnaire.id IS DISTINCT FROM p_evaluation_id THEN RETURN NULL; END IF;
   RETURN (SELECT jsonb_build_object('transmission',r.transmission,'pack_requirement_id',r.id)
     FROM public.pack_contract_requirements r
     WHERE r.student_id=learner.id::text AND public.saved_pack_questionnaire_eligible(r,learner,questionnaire)
       AND NOT EXISTS(SELECT 1 FROM public.student_contracts c WHERE c.student_id=learner.id::text
           AND lower(c.student_email)=lower(learner.email) AND c.status IN ('available','signed_copy')
           AND c.contract_data#>>'{traceability,pack_requirement_id}'=r.id::text));
 END IF;
$new$;
BEGIN
    IF to_regprocedure('public.student_questionnaire_contract_candidate(text,uuid,boolean)') IS NOT NULL THEN
        IF strpos(definition,'PAID_PACK_QUESTIONNAIRE_LEGACY') = 0 THEN
            RAISE EXCEPTION 'SAVED_QUESTIONNAIRE_CANDIDATE_OVERLOAD_EXISTS';
        END IF;
        RETURN;
    END IF;
    IF length(definition)-length(replace(definition,anchor,'')) <> length(anchor)
       OR length(definition)-length(replace(definition,signature,'')) <> length(signature) THEN
        RAISE EXCEPTION 'SAVED_QUESTIONNAIRE_CANDIDATE_BASELINE_REQUIRED';
    END IF;
    EXECUTE replace(replace(definition,anchor,branch||anchor),signature,
        'public.student_questionnaire_contract_candidate(p_email text, p_evaluation_id uuid, p_include_paid_pack boolean)');
END;
$patch$;

-- The already-published worker still uses this two-argument RPC.
CREATE OR REPLACE FUNCTION public.student_questionnaire_contract_candidate(p_email text,p_evaluation_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $candidate$
    -- PAID_PACK_QUESTIONNAIRE_LEGACY
    SELECT public.student_questionnaire_contract_candidate(p_email,p_evaluation_id,false);
$candidate$;

DO $patch$
DECLARE
    definition text := pg_get_functiondef('public.complete_saved_student_questionnaire_assessment(text,jsonb)'::regprocedure);
    candidate_anchor text := 'candidate:=public.student_questionnaire_contract_candidate(learner.email,initial.id);';
    snapshot_anchor text := $old$  OR snapshot->'answers' IS DISTINCT FROM initial.questionnaire_data->'answers'$old$;
    job_anchor text := $old$ IF (public.student_digital_assessment_contract_eligibility(assessment.student_email,assessment.id)->>'eligible')::boolean$old$;
BEGIN
    IF strpos(definition,'PAID_PACK_QUESTIONNAIRE_COMPLETION') > 0 THEN RETURN; END IF;
    IF length(definition)-length(replace(definition,candidate_anchor,'')) <> length(candidate_anchor)
       OR length(definition)-length(replace(definition,snapshot_anchor,'')) <> length(snapshot_anchor)
       OR length(definition)-length(replace(definition,job_anchor,'')) <> length(job_anchor) THEN
        RAISE EXCEPTION 'SAVED_QUESTIONNAIRE_COMPLETION_BASELINE_REQUIRED';
    END IF;
    definition:=replace(definition,candidate_anchor,
        $new$candidate:=public.student_questionnaire_contract_candidate(learner.email,initial.id,snapshot ? 'pack_requirement_id');$new$);
    definition:=replace(definition,snapshot_anchor,$new$  -- PAID_PACK_QUESTIONNAIRE_COMPLETION
  OR snapshot->>'pack_requirement_id' IS DISTINCT FROM candidate->>'pack_requirement_id'
$new$||snapshot_anchor);
    definition:=replace(definition,job_anchor,$new$ IF NOT (candidate ? 'pack_requirement_id') AND
  (public.student_digital_assessment_contract_eligibility(assessment.student_email,assessment.id)->>'eligible')::boolean$new$);
    EXECUTE definition;
END;
$patch$;

-- The registration worker also calls the candidate routine. Leave current
-- renewals to the pack worker so each questionnaire has only one claimant.
DO $patch$
DECLARE
    definition text := pg_get_functiondef('public.claim_saved_questionnaire_contract_recoveries(integer)'::regprocedure);
    anchor text := $old$        WHERE original.source = 'student_questionnaire'$old$;
    pack_exclusion text := $new$
            -- PAID_PACK_QUESTIONNAIRE_SEPARATE_QUEUE
            AND NOT EXISTS (SELECT 1 FROM public.pack_contract_requirements requirement
                WHERE requirement.student_id=learner.id::text
                    AND public.pack_contract_matches_current(requirement,learner))$new$;
BEGIN
    IF strpos(definition,'PAID_PACK_QUESTIONNAIRE_SEPARATE_QUEUE') > 0 THEN RETURN; END IF;
    IF length(definition)-length(replace(definition,anchor,'')) <> length(anchor) THEN
        RAISE EXCEPTION 'SAVED_QUESTIONNAIRE_REGISTRATION_QUEUE_BASELINE_REQUIRED';
    END IF;
    EXECUTE replace(definition,anchor,anchor||pack_exclusion);
END;
$patch$;

CREATE OR REPLACE FUNCTION public.claim_pack_questionnaire_contract_recoveries(p_limit integer)
RETURNS TABLE(pack_requirement_id uuid, questionnaire_id uuid, student_email text, evaluation_id uuid, lease_token uuid, attempts integer)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $claim$
    WITH due AS MATERIALIZED (
        SELECT r.id,lower(u.email) AS email,
            CASE WHEN e.source='student_questionnaire' THEN e.id END AS original_id,
            CASE WHEN e.source<>'student_questionnaire' THEN e.id END AS ready_id
        FROM public.pack_contract_requirements r
        JOIN public.users u ON u.id::text=r.student_id
        LEFT JOIN public.pack_questionnaire_contract_recovery previous ON previous.pack_requirement_id=r.id
        JOIN LATERAL (
            SELECT latest.* FROM public.student_evaluations latest
            WHERE lower(latest.student_email)=lower(u.email)
            ORDER BY latest.evaluated_at DESC,latest.created_at DESC,latest.id DESC LIMIT 1
        ) e ON true
        WHERE r.superseded_at IS NULL
            AND (previous.pack_requirement_id IS NULL OR
                (previous.status IN ('processing','retry','needs_review') AND previous.next_attempt_at <= now()))
            AND public.paid_pack_contract_matches_current(r,u)
            AND CASE WHEN e.source='student_questionnaire' THEN public.saved_pack_questionnaire_eligible(r,u,e)
                ELSE public.pack_contract_evaluation_ready(r,e) END
            AND NOT EXISTS (SELECT 1 FROM public.contract_signature_jobs j
                WHERE j.pack_requirement_id=r.id AND j.evaluation_id=e.id)
            AND NOT EXISTS (SELECT 1 FROM public.student_contracts c WHERE c.student_id=u.id::text
                AND lower(c.student_email)=lower(u.email) AND c.status IN ('available','signed_copy')
                AND c.contract_data#>>'{traceability,pack_requirement_id}'=r.id::text)
        ORDER BY previous.updated_at NULLS FIRST,r.created_at,r.id
        LIMIT greatest(1,least(coalesce(p_limit,3),5))
        FOR UPDATE OF r SKIP LOCKED
    ), taken AS (
        INSERT INTO public.pack_questionnaire_contract_recovery AS recovery
            (pack_requirement_id,status,lease_token,attempts,next_attempt_at,updated_at)
        SELECT due.id,'processing',gen_random_uuid(),1,now()+interval '5 minutes',now() FROM due
        ON CONFLICT (pack_requirement_id) DO UPDATE SET
            status='processing',lease_token=excluded.lease_token,attempts=recovery.attempts+1,
            next_attempt_at=excluded.next_attempt_at,updated_at=excluded.updated_at
        WHERE recovery.status IN ('processing','retry','needs_review') AND recovery.next_attempt_at <= now()
        RETURNING recovery.pack_requirement_id,recovery.lease_token,recovery.attempts
    )
    SELECT due.id,due.original_id,due.email,due.ready_id,taken.lease_token,taken.attempts
    FROM taken JOIN due ON due.id=taken.pack_requirement_id;
$claim$;

CREATE OR REPLACE FUNCTION public.finish_pack_questionnaire_contract_recovery(
    p_pack_requirement_id uuid, p_lease_token uuid, p_status text, p_error text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $finish$
BEGIN
    IF p_status IS NULL OR p_status NOT IN ('prepared','retry','needs_review','skipped') THEN
        RAISE EXCEPTION 'QUESTIONNAIRE_RECOVERY_OUTCOME_INVALID';
    END IF;
    UPDATE public.pack_questionnaire_contract_recovery r
    SET status=p_status,lease_token=NULL,updated_at=clock_timestamp(),
        last_error=CASE WHEN p_error ~ '^[A-Za-z0-9_]{1,80}$' THEN p_error ELSE NULL END,
        next_attempt_at=CASE p_status
            WHEN 'retry' THEN now()+interval '5 minutes'*least(r.attempts,12)
            WHEN 'needs_review' THEN now()+interval '1 day'
            ELSE 'infinity'::timestamptz END
    WHERE r.pack_requirement_id=p_pack_requirement_id AND r.lease_token=p_lease_token AND r.status='processing';
    RETURN FOUND;
END;
$finish$;

CREATE OR REPLACE FUNCTION public.queue_recovered_paid_pack_contract(p_pack_requirement_id uuid,p_email text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $queue$
DECLARE
    requirement public.pack_contract_requirements%ROWTYPE;
    evaluation public.student_evaluations%ROWTYPE;
    previous_opt_in text := coalesce(current_setting('breteuil.digital_pack_contract',true),'');
BEGIN
    SELECT r.* INTO requirement FROM public.pack_contract_requirements r
    JOIN public.users u ON u.id::text=r.student_id
    WHERE r.id=p_pack_requirement_id AND lower(u.email)=lower(btrim(p_email))
        AND public.paid_pack_contract_matches_current(r,u);
    IF NOT FOUND THEN RETURN false; END IF;
    SELECT e.* INTO evaluation FROM public.student_evaluations e
    WHERE lower(e.student_email)=lower(btrim(p_email))
    ORDER BY e.evaluated_at DESC,e.created_at DESC,e.id DESC LIMIT 1;
    IF NOT FOUND OR NOT public.pack_contract_evaluation_ready(requirement,evaluation) THEN RETURN false; END IF;
    PERFORM set_config('breteuil.digital_pack_contract',requirement.id::text,true);
    PERFORM public.queue_pack_contract(requirement,p_email);
    PERFORM set_config('breteuil.digital_pack_contract',previous_opt_in,true);
    RETURN EXISTS(SELECT 1 FROM public.contract_signature_jobs j
        WHERE j.pack_requirement_id=requirement.id AND j.evaluation_id=evaluation.id);
END;
$queue$;

REVOKE ALL ON FUNCTION public.student_questionnaire_contract_candidate(text,uuid,boolean),
    public.claim_pack_questionnaire_contract_recoveries(integer),
    public.finish_pack_questionnaire_contract_recovery(uuid,uuid,text,text),
    public.queue_recovered_paid_pack_contract(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.student_questionnaire_contract_candidate(text,uuid,boolean),
    public.claim_pack_questionnaire_contract_recoveries(integer),
    public.finish_pack_questionnaire_contract_recovery(uuid,uuid,text,text),
    public.queue_recovered_paid_pack_contract(uuid,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
