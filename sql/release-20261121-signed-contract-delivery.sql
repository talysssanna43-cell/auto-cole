BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.signed_contract_deliveries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    contract_id uuid NOT NULL REFERENCES public.student_contracts(id) ON DELETE CASCADE,
    recipient_role text NOT NULL CHECK (recipient_role IN ('student', 'representative')),
    recipient_email text,
    contract_reference text NOT NULL,
    pdf_path text NOT NULL,
    pdf_sha256 text NOT NULL CHECK (pdf_sha256 ~ '^[0-9a-f]{64}$'),
    terms_acceptance jsonb,
    finalized_at timestamptz NOT NULL,
    status text NOT NULL CHECK (status IN ('pending', 'sent', 'needs_review')),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 6),
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    lease_token uuid,
    locked_at timestamptz,
    first_attempt_at timestamptz,
    sender text,
    payload_sha256 text,
    last_error text,
    sent_at timestamptz,
    provider_message_id text,
    provider_checked_at timestamptz,
    provider_event text,
    UNIQUE (contract_id, recipient_role),
    CHECK ((status = 'sent') = (sent_at IS NOT NULL AND provider_message_id IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS signed_contract_deliveries_pending
    ON public.signed_contract_deliveries(next_attempt_at, id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS signed_contract_deliveries_provider_pending
    ON public.signed_contract_deliveries(sent_at) WHERE status = 'sent' AND provider_event IS NULL;

ALTER TABLE public.signed_contract_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.signed_contract_deliveries FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.signed_contract_deliveries TO service_role;
GRANT UPDATE (status, next_attempt_at, lease_token, locked_at, payload_sha256, last_error, sent_at,
              provider_message_id, provider_checked_at, provider_event)
    ON TABLE public.signed_contract_deliveries TO service_role;

CREATE OR REPLACE FUNCTION public.queue_signed_contract_delivery()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $queue$
DECLARE
    decision public.student_contract_decisions%ROWTYPE;
    acceptance jsonb;
    pupil_address text;
    representative_address text;
    problem text;
    minor boolean := coalesce(NEW.contract_data #>> '{student,is_minor}' = 'true', false);
BEGIN
    IF NEW.school_signed_at IS NULL
       OR NEW.school_signature_evidence->>'signature_method' IS NULL
       OR NEW.school_signature_evidence->>'signature_method' NOT IN ('personal_school_approval', 'delegated_school_approval')
       OR NEW.contract_data #>> '{document,signature_channel}' IS DISTINCT FROM 'online'
       OR NEW.contract_data #>> '{document,internal_funding_draft}' = 'true'
       OR coalesce(NEW.school_signed_pdf_sha256, '') !~ '^[0-9a-f]{64}$'
       OR nullif(NEW.school_signed_pdf_path, '') IS NULL THEN
        RETURN NEW;
    END IF;
    IF TG_OP = 'UPDATE' THEN
        IF to_jsonb(OLD)->>'school_signed_pdf_sha256' IS NOT DISTINCT FROM NEW.school_signed_pdf_sha256
           AND OLD.school_signature_evidence->>'signature_method' IS NOT DISTINCT FROM NEW.school_signature_evidence->>'signature_method' THEN
            RETURN NEW;
        END IF;
    END IF;

    SELECT * INTO decision FROM public.student_contract_decisions d
        WHERE d.contract_id = NEW.id AND d.decision = 'accepted';
    IF NOT FOUND OR (minor AND decision.representative_confirmed IS DISTINCT FROM true) THEN
        RETURN NEW;
    END IF;
    acceptance := coalesce(nullif(decision.evidence->'terms_acceptance', 'null'::jsonb),
        NEW.contract_data #> '{traceability,terms_acceptance}');
    pupil_address := lower(btrim(NEW.student_email));
    IF pupil_address IS DISTINCT FROM lower(btrim(decision.student_email))
       OR coalesce(pupil_address, '') !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' THEN
        problem := 'STUDENT_EMAIL_UNVERIFIED';
    ELSIF jsonb_typeof(acceptance) IS DISTINCT FROM 'object'
       OR coalesce(acceptance->>'version', '') = ''
       OR coalesce(acceptance->>'sha256', '') !~ '^[0-9a-f]{64}$'
       OR coalesce(acceptance->>'accepted_at', '') = '' THEN
        problem := 'CGV_ACCEPTANCE_UNVERIFIED';
    END IF;

    INSERT INTO public.signed_contract_deliveries
        (contract_id, recipient_role, recipient_email, contract_reference, pdf_path, pdf_sha256,
         terms_acceptance, finalized_at, status, last_error)
    VALUES (NEW.id, 'student', pupil_address, coalesce(nullif(NEW.contract_reference,''), NEW.id::text),
        NEW.school_signed_pdf_path, NEW.school_signed_pdf_sha256, acceptance, NEW.school_signed_at,
        CASE WHEN problem IS NULL THEN 'pending' ELSE 'needs_review' END, problem)
    ON CONFLICT (contract_id, recipient_role) DO NOTHING;

    IF minor THEN
        SELECT m.representative_email INTO representative_address
        FROM public.minor_contract_signature_requests m
        WHERE m.contract_id = NEW.id AND m.completed_at IS NOT NULL
          AND m.document_sha256 = decision.pdf_sha256
          AND m.student_email = pupil_address
          AND m.representative_email = lower(btrim(decision.evidence->>'representative_email'))
          AND m.representative_email ~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$';
        IF representative_address IS NULL THEN problem := 'REPRESENTATIVE_EMAIL_UNVERIFIED'; END IF;
        INSERT INTO public.signed_contract_deliveries
            (contract_id, recipient_role, recipient_email, contract_reference, pdf_path, pdf_sha256,
             terms_acceptance, finalized_at, status, last_error)
        VALUES (NEW.id, 'representative', representative_address, coalesce(nullif(NEW.contract_reference,''), NEW.id::text),
            NEW.school_signed_pdf_path, NEW.school_signed_pdf_sha256, acceptance, NEW.school_signed_at,
            CASE WHEN problem IS NULL THEN 'pending' ELSE 'needs_review' END, problem)
        ON CONFLICT (contract_id, recipient_role) DO NOTHING;
    END IF;
    RETURN NEW;
END;
$queue$;

DROP TRIGGER IF EXISTS queue_signed_contract_delivery ON public.student_contracts;
CREATE TRIGGER queue_signed_contract_delivery
AFTER INSERT OR UPDATE OF school_signed_at, school_signed_pdf_sha256 ON public.student_contracts
FOR EACH ROW EXECUTE FUNCTION public.queue_signed_contract_delivery();

CREATE OR REPLACE FUNCTION public.claim_signed_contract_deliveries(p_sender text, p_limit integer DEFAULT 4)
RETURNS SETOF public.signed_contract_deliveries
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $claim$
BEGIN
    IF nullif(btrim(p_sender), '') IS NULL OR length(p_sender) > 254 OR p_sender ~ '[\r\n]' THEN
        RAISE EXCEPTION 'INVALID_DELIVERY_SENDER';
    END IF;
    UPDATE public.signed_contract_deliveries
       SET status = 'needs_review', last_error = 'DELIVERY_RETRY_LIMIT', lease_token = NULL, locked_at = NULL
     WHERE status = 'pending' AND (attempts >= 6 OR first_attempt_at <= now() - interval '23 hours')
       AND (locked_at IS NULL OR locked_at <= now() - interval '2 minutes');

    RETURN QUERY
    WITH candidates AS (
        SELECT d.id FROM public.signed_contract_deliveries d
        WHERE d.status = 'pending' AND d.next_attempt_at <= now() AND d.attempts < 6
          AND (d.first_attempt_at IS NULL OR d.first_attempt_at > now() - interval '23 hours')
          AND (d.locked_at IS NULL OR d.locked_at <= now() - interval '2 minutes')
        ORDER BY d.next_attempt_at, d.id
        LIMIT least(4, greatest(1, coalesce(p_limit, 1))) FOR UPDATE SKIP LOCKED
    )
    UPDATE public.signed_contract_deliveries d SET
        attempts = d.attempts + 1, locked_at = now(), lease_token = gen_random_uuid(),
        first_attempt_at = coalesce(d.first_attempt_at, now()), sender = coalesce(d.sender, btrim(p_sender))
    FROM candidates c WHERE d.id = c.id RETURNING d.*;
END;
$claim$;

REVOKE ALL ON FUNCTION public.queue_signed_contract_delivery(), public.claim_signed_contract_deliveries(text, integer)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_signed_contract_deliveries(text, integer) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
