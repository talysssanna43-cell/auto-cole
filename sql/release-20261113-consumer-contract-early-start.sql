-- Install after release-20261113-contract-framework. Legacy agreements retain their booking behavior.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.assert_consumer_lesson_start(p_email text, p_starts_at timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $guard$
DECLARE
    contract_doc jsonb;
    original_hash text;
    student_decision_at timestamptz;
    signed_by_both_at timestamptz;
    consent jsonb;
    last_day date;
BEGIN
    SELECT c.contract_data, c.pdf_sha256, d.decided_at, greatest(d.decided_at, c.school_signed_at),
           d.evidence->'consumer_early_start'
      INTO contract_doc, original_hash, student_decision_at, signed_by_both_at, consent
      FROM public.student_contracts c
      JOIN public.student_contract_decisions d ON d.contract_id = c.id
      JOIN public.users u ON lower(u.email) = lower(c.student_email)
     WHERE lower(c.student_email) = lower(btrim(p_email))
       AND (c.student_id = u.id::text OR c.student_id IS NULL)
       AND d.decision = 'accepted' AND d.signed_pdf_path IS NOT NULL
       AND c.school_signed_at IS NOT NULL AND c.school_signed_pdf_path IS NOT NULL
       AND c.school_signature_evidence->>'signature_method' = 'personal_school_approval'
       AND d.decided_at <= now() AND c.school_signed_at <= now()
     ORDER BY greatest(d.decided_at, c.school_signed_at) DESC, c.id DESC
     LIMIT 1;

    IF NOT FOUND
        OR contract_doc#>>'{document,consumer_early_start_version}' IS DISTINCT FROM '2026-11-13-consumer-early-start-v1'
        OR contract_doc#>>'{framework,purpose}' IS DISTINCT FROM 'personal'
        OR contract_doc#>>'{framework,conclusion_mode}' IS DISTINCT FROM 'distance' THEN
        RETURN;
    END IF;
    last_day := (signed_by_both_at AT TIME ZONE 'Europe/Paris')::date + 14;
    WHILE extract(isodow FROM last_day) >= 6
        OR last_day = ANY(public.contract_review_holidays(extract(year FROM last_day)::integer))
    LOOP
        last_day := last_day + 1;
    END LOOP;
    IF (p_starts_at AT TIME ZONE 'Europe/Paris')::date > last_day THEN
        RETURN;
    END IF;
    IF consent->'requested' = 'true'::jsonb
        AND consent->'full_performance_acknowledged' = 'true'::jsonb
        AND consent->>'wording_version' = contract_doc#>>'{document,consumer_early_start_version}'
        AND consent->>'document_sha256' = original_hash
        AND (consent->>'requested_at')::timestamptz = student_decision_at
        AND consent->>'signer_role' = (CASE WHEN contract_doc#>>'{student,is_minor}' = 'true' THEN 'legal_representative' ELSE 'student' END)
        AND p_starts_at >= signed_by_both_at THEN
        RETURN;
    END IF;
    RAISE EXCEPTION 'CONTRACT_EARLY_START_CONSENT_REQUIRED';
END;
$guard$;

CREATE OR REPLACE FUNCTION public.guard_consumer_lesson_reservation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $reservation$
DECLARE starts_at timestamptz;
BEGIN
    IF coalesce(NEW.status, 'upcoming') NOT IN ('upcoming', 'booked', 'pending', 'done', 'completed') THEN
        RETURN NEW;
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.slot_id IS NOT DISTINCT FROM OLD.slot_id
        AND lower(btrim(NEW.email)) IS NOT DISTINCT FROM lower(btrim(OLD.email))
        AND coalesce(OLD.status, 'upcoming') IN ('upcoming', 'booked', 'pending', 'done', 'completed') THEN
        RETURN NEW;
    END IF;
    SELECT start_at INTO starts_at FROM public.slots WHERE id = NEW.slot_id AND status IN ('available', 'booked');
    IF FOUND AND starts_at >= now() THEN
        PERFORM public.assert_consumer_lesson_start(NEW.email, starts_at);
    END IF;
    RETURN NEW;
END;
$reservation$;

CREATE OR REPLACE FUNCTION public.guard_consumer_lesson_reschedule()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $slot$
DECLARE pupil_email text;
BEGIN
    IF NEW.start_at IS NOT DISTINCT FROM OLD.start_at OR NEW.start_at < now()
        OR NEW.status NOT IN ('available', 'booked') THEN
        RETURN NEW;
    END IF;
    FOR pupil_email IN SELECT email FROM public.reservations
        WHERE slot_id = OLD.id AND coalesce(status, 'upcoming') IN ('upcoming', 'booked', 'pending', 'done', 'completed')
    LOOP
        PERFORM public.assert_consumer_lesson_start(pupil_email, NEW.start_at);
    END LOOP;
    RETURN NEW;
END;
$slot$;

DROP TRIGGER IF EXISTS guard_consumer_lesson_reservation ON public.reservations;
CREATE TRIGGER guard_consumer_lesson_reservation BEFORE INSERT OR UPDATE OF slot_id, email, status ON public.reservations
FOR EACH ROW EXECUTE FUNCTION public.guard_consumer_lesson_reservation();

DROP TRIGGER IF EXISTS guard_consumer_lesson_reschedule ON public.slots;
CREATE TRIGGER guard_consumer_lesson_reschedule BEFORE UPDATE OF start_at ON public.slots
FOR EACH ROW EXECUTE FUNCTION public.guard_consumer_lesson_reschedule();

REVOKE ALL ON FUNCTION public.assert_consumer_lesson_start(text,timestamptz),
    public.guard_consumer_lesson_reservation(), public.guard_consumer_lesson_reschedule()
FROM PUBLIC, anon, authenticated;

COMMIT;
