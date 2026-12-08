-- Install after the consumer booking guard and delegated school approval.
-- Subsequent requests have their own proof. Signature evidence and PDFs stay immutable.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.student_contract_early_start_requests (
    contract_id uuid NOT NULL REFERENCES public.student_contracts(id) ON DELETE CASCADE,
    student_id text NOT NULL,
    signed_document_sha256 text NOT NULL CHECK (signed_document_sha256 ~ '^[a-f0-9]{64}$'),
    original_document_sha256 text NOT NULL CHECK (original_document_sha256 ~ '^[a-f0-9]{64}$'),
    signer_role text NOT NULL CHECK (signer_role IN ('student', 'legal_representative')),
    wording_version text NOT NULL CHECK (wording_version <> ''),
    request_text text NOT NULL CHECK (length(btrim(request_text)) BETWEEN 1 AND 1000),
    acknowledgement_text text NOT NULL CHECK (length(btrim(acknowledgement_text)) BETWEEN 1 AND 2000),
    requested_at timestamptz NOT NULL,
    PRIMARY KEY (contract_id, signed_document_sha256)
);

ALTER TABLE public.student_contract_early_start_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.student_contract_early_start_requests FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.consumer_lesson_start_state(p_email text)
RETURNS TABLE (
    contract_id uuid, student_id text, original_hash text, signed_hash text, signer_role text,
    signed_at timestamptz, withdrawal_ends_on date, signature_requested_at timestamptz,
    subsequent_requested_at timestamptz, can_request boolean
)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $state$
DECLARE
    latest_signature record;
    c public.student_contracts%ROWTYPE;
    d public.student_contract_decisions%ROWTYPE;
    u public.users%ROWTYPE;
    consent jsonb;
BEGIN
    -- Select the same latest fully signed document regardless of its framework.
    -- A newer professional or historical document must never select an older consumer agreement.
    SELECT contract AS contract_row, pupil_choice AS decision_row, learner AS learner_row
      INTO latest_signature
      FROM public.student_contracts contract
      JOIN public.student_contract_decisions pupil_choice ON pupil_choice.contract_id = contract.id
      JOIN public.users learner ON lower(learner.email) = lower(contract.student_email)
     WHERE lower(contract.student_email) = lower(btrim(p_email))
       AND (contract.student_id = learner.id::text OR contract.student_id IS NULL)
       AND pupil_choice.decision = 'accepted' AND pupil_choice.signed_pdf_path IS NOT NULL
       AND contract.school_signed_at IS NOT NULL AND contract.school_signed_pdf_path IS NOT NULL
       AND public.school_contract_has_documented_approval(contract)
       AND pupil_choice.decided_at <= now() AND contract.school_signed_at <= now()
     ORDER BY greatest(pupil_choice.decided_at, contract.school_signed_at) DESC, contract.id DESC
     LIMIT 1;

    IF NOT FOUND THEN RETURN; END IF;
    c := latest_signature.contract_row;
    d := latest_signature.decision_row;
    u := latest_signature.learner_row;
    IF c.contract_data#>>'{document,consumer_early_start_version}' IS DISTINCT FROM '2026-11-13-consumer-early-start-v1'
       OR c.contract_data#>>'{framework,purpose}' IS DISTINCT FROM 'personal'
       OR c.contract_data#>>'{framework,conclusion_mode}' IS DISTINCT FROM 'distance' THEN
        RETURN;
    END IF;

    contract_id := c.id;
    student_id := u.id::text;
    original_hash := c.pdf_sha256;
    signed_hash := c.school_signed_pdf_sha256;
    signer_role := CASE WHEN c.contract_data#>>'{student,is_minor}' = 'true' THEN 'legal_representative' ELSE 'student' END;
    signed_at := greatest(d.decided_at, c.school_signed_at);
    withdrawal_ends_on := (signed_at AT TIME ZONE 'Europe/Paris')::date + 14;
    WHILE extract(isodow FROM withdrawal_ends_on) >= 6
        OR withdrawal_ends_on = ANY(public.contract_review_holidays(extract(year FROM withdrawal_ends_on)::integer))
    LOOP
        withdrawal_ends_on := withdrawal_ends_on + 1;
    END LOOP;

    consent := d.evidence->'consumer_early_start';
    IF consent->'requested' = 'true'::jsonb
       AND consent->'full_performance_acknowledged' = 'true'::jsonb
       AND consent->>'wording_version' = '2026-11-13-consumer-early-start-v1'
       AND consent->>'document_sha256' = original_hash
       AND consent->>'signer_role' = signer_role THEN
        BEGIN
            IF (consent->>'requested_at')::timestamptz = d.decided_at THEN
                signature_requested_at := d.decided_at;
            END IF;
        EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
            -- A malformed legacy proof cannot authorize an early booking.
            signature_requested_at := NULL;
        END;
    END IF;

    can_request := u.account_deleted_at IS NULL
        AND signed_at >= u.created_at
        AND c.status IN ('available', 'accepted_online')
        AND lower(d.student_email) = lower(u.email)
        AND coalesce(c.pdf_sha256, '') ~ '^[a-f0-9]{64}$'
        AND d.pdf_sha256 = c.pdf_sha256
        AND coalesce(c.school_signed_pdf_sha256, '') ~ '^[a-f0-9]{64}$'
        AND nullif(c.school_signed_pdf_path, '') IS NOT NULL
        AND coalesce(c.contract_data#>>'{document,signature_channel}', '') <> 'verified_copy'
        AND coalesce(c.contract_data#>>'{document,internal_funding_draft}', 'false') <> 'true'
        AND (signer_role = 'student' OR d.representative_confirmed IS TRUE)
        AND NOT EXISTS (
            SELECT 1 FROM public.student_contract_decisions recent_decision
            JOIN public.student_contracts recent_contract ON recent_contract.id = recent_decision.contract_id
            WHERE lower(recent_decision.student_email) = lower(u.email)
              AND (recent_contract.student_id = u.id::text OR recent_contract.student_id IS NULL)
              AND recent_decision.decision = 'declined' AND recent_decision.decided_at >= consumer_lesson_start_state.signed_at
        );

    IF can_request THEN
        SELECT request.requested_at INTO subsequent_requested_at
          FROM public.student_contract_early_start_requests request
         WHERE request.contract_id = c.id AND request.student_id = u.id::text
           AND request.signed_document_sha256 = c.school_signed_pdf_sha256
           AND request.original_document_sha256 = c.pdf_sha256
           AND request.signer_role = CASE WHEN c.contract_data#>>'{student,is_minor}' = 'true' THEN 'legal_representative' ELSE 'student' END
           AND request.requested_at >= signed_at AND request.requested_at <= clock_timestamp()
           AND (request.requested_at AT TIME ZONE 'Europe/Paris')::date <= withdrawal_ends_on;
    END IF;

    RETURN NEXT;
END;
$state$;

CREATE OR REPLACE FUNCTION public.student_post_signature_early_start_status(p_email text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $status$
DECLARE
    eligibility record;
    booking_gate jsonb;
BEGIN
    SELECT * INTO eligibility FROM public.consumer_lesson_start_state(p_email);
    IF NOT FOUND OR eligibility.can_request IS NOT TRUE
        OR (now() AT TIME ZONE 'Europe/Paris')::date > eligibility.withdrawal_ends_on THEN
        RETURN NULL;
    END IF;
    booking_gate := public.student_contract_booking_status(p_email, false);
    IF booking_gate->>'blocked' = 'true'
        OR (booking_gate->>'pack_change' = 'true' AND booking_gate->>'contract_id' IS DISTINCT FROM eligibility.contract_id::text) THEN
        RETURN NULL;
    END IF;
    RETURN jsonb_build_object('contract_id', eligibility.contract_id, 'signer_role', eligibility.signer_role,
        'requested_at', coalesce(eligibility.subsequent_requested_at, eligibility.signature_requested_at),
        'withdrawal_ends_on', eligibility.withdrawal_ends_on);
END;
$status$;

CREATE OR REPLACE FUNCTION public.record_student_post_signature_early_start(
    p_email text, p_contract_id uuid, p_signer_role text, p_wording_version text,
    p_request_text text, p_acknowledgement_text text
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $record$
DECLARE
    eligibility record;
    current_status jsonb;
    requested_at timestamptz;
BEGIN
    IF p_wording_version IS DISTINCT FROM '2026-12-05-post-signature-early-start-v1'
        OR NOT coalesce(length(btrim(p_request_text)) BETWEEN 1 AND 1000, false)
        OR NOT coalesce(length(btrim(p_acknowledgement_text)) BETWEEN 1 AND 2000, false) THEN
        RAISE EXCEPTION 'INVALID_EARLY_START_CONSENT';
    END IF;
    PERFORM 1 FROM public.student_contracts
      WHERE id = p_contract_id AND lower(student_email) = lower(btrim(p_email)) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'EARLY_START_CONTRACT_NOT_ELIGIBLE'; END IF;

    current_status := public.student_post_signature_early_start_status(p_email);
    IF current_status IS NULL OR current_status->>'contract_id' IS DISTINCT FROM p_contract_id::text THEN
        RAISE EXCEPTION 'EARLY_START_CONTRACT_NOT_ELIGIBLE';
    END IF;
    IF current_status->>'signer_role' IS DISTINCT FROM p_signer_role THEN
        RAISE EXCEPTION 'EARLY_START_WRONG_SIGNER';
    END IF;
    IF current_status->>'requested_at' IS NOT NULL THEN RETURN current_status; END IF;

    SELECT * INTO eligibility FROM public.consumer_lesson_start_state(p_email);
    IF NOT FOUND OR eligibility.contract_id IS DISTINCT FROM p_contract_id
       OR eligibility.can_request IS NOT TRUE OR eligibility.signer_role IS DISTINCT FROM p_signer_role THEN
        RAISE EXCEPTION 'EARLY_START_CONTRACT_NOT_ELIGIBLE';
    END IF;
    requested_at := clock_timestamp();
    IF (requested_at AT TIME ZONE 'Europe/Paris')::date > eligibility.withdrawal_ends_on THEN
        RAISE EXCEPTION 'EARLY_START_CONTRACT_NOT_ELIGIBLE';
    END IF;
    INSERT INTO public.student_contract_early_start_requests (contract_id, student_id, signed_document_sha256,
        original_document_sha256, signer_role, wording_version, request_text, acknowledgement_text, requested_at)
    VALUES (p_contract_id, eligibility.student_id, eligibility.signed_hash, eligibility.original_hash, p_signer_role,
        p_wording_version, p_request_text, p_acknowledgement_text, requested_at);
    RETURN current_status || jsonb_build_object('requested_at', requested_at);
END;
$record$;

CREATE OR REPLACE FUNCTION public.assert_consumer_lesson_start(p_email text, p_starts_at timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $guard$
DECLARE eligibility record;
BEGIN
    SELECT * INTO eligibility FROM public.consumer_lesson_start_state(p_email);
    IF NOT FOUND OR (p_starts_at AT TIME ZONE 'Europe/Paris')::date > eligibility.withdrawal_ends_on THEN
        RETURN;
    END IF;
    IF p_starts_at >= eligibility.signed_at
       AND (eligibility.signature_requested_at IS NOT NULL OR p_starts_at >= eligibility.subsequent_requested_at) THEN
        RETURN;
    END IF;
    RAISE EXCEPTION 'CONTRACT_EARLY_START_CONSENT_REQUIRED';
END;
$guard$;

REVOKE ALL ON FUNCTION public.assert_consumer_lesson_start(text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.consumer_lesson_start_state(text),
    public.student_post_signature_early_start_status(text),
    public.record_student_post_signature_early_start(text, uuid, text, text, text, text)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.student_post_signature_early_start_status(text),
    public.record_student_post_signature_early_start(text, uuid, text, text, text, text)
TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
