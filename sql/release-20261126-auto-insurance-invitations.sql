-- Apply after the auto insurance quote migration. No historical backfill.
BEGIN;
SET LOCAL lock_timeout = '4s';
SET LOCAL statement_timeout = '25s';

CREATE TABLE IF NOT EXISTS public.auto_insurance_invitations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id bigint NOT NULL UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
    exam_result_id uuid REFERENCES public.exam_results(id) ON DELETE SET NULL,
    recipient_email text CHECK (recipient_email = lower(trim(recipient_email))),
    optout_token text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', ''),
    source text NOT NULL CHECK (source IN ('exam', 'review')),
    consent_at timestamptz NOT NULL,
    consent_version text NOT NULL DEFAULT '20261126-assurance-auto-mail-v1',
    due_at timestamptz NOT NULL,
    next_attempt_at timestamptz NOT NULL,
    status text NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'sending', 'sent', 'optout', 'cancelled', 'expired', 'review')),
    claim_token uuid,
    claimed_at timestamptz,
    first_attempted_at timestamptz,
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    payload text CHECK (payload IS NULL OR octet_length(payload) <= 12000),
    provider_id text,
    sent_at timestamptz,
    opted_out_at timestamptz,
    last_error text
);
CREATE INDEX IF NOT EXISTS auto_insurance_invitation_due_idx ON public.auto_insurance_invitations (next_attempt_at)
    WHERE status IN ('pending', 'sending');
CREATE INDEX IF NOT EXISTS auto_insurance_invitation_exam_idx ON public.auto_insurance_invitations (exam_result_id);
ALTER TABLE public.auto_insurance_invitations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.auto_insurance_invitations FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT (id, recipient_email, optout_token, status, next_attempt_at) ON public.auto_insurance_invitations TO service_role;

CREATE OR REPLACE FUNCTION public.auto_insurance_invitation_due(p_consent_at timestamptz)
RETURNS timestamptz LANGUAGE sql STABLE STRICT SET search_path = pg_catalog, public, pg_temp AS $$
    SELECT (((p_consent_at AT TIME ZONE 'Europe/Paris')::date + 1) + time '09:00') AT TIME ZONE 'Europe/Paris'
$$;

CREATE OR REPLACE FUNCTION public.auto_insurance_has_recipient()
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
    SELECT EXISTS (SELECT 1 FROM public.partner_organizations
        WHERE is_active AND auto_insurance_authorized_at IS NOT NULL)
$$;

CREATE OR REPLACE FUNCTION public.auto_insurance_invitation_identity(p_student_id bigint, p_exam_result_id uuid, p_email text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.users AS student CROSS JOIN public.exam_results AS exam
        WHERE student.id = p_student_id AND exam.id = p_exam_result_id
          AND student.account_deleted_at IS NULL AND NOT coalesce(student.is_admin, false)
          AND lower(trim(student.email)) = p_email AND lower(trim(exam.student_email)) = p_email
          AND exam.result = 'passed' AND exam.exam_date <= (now() AT TIME ZONE 'Europe/Paris')::date
    )
$$;

-- Only the two trusted endpoints may record a student's explicit, specific opt-in.
CREATE OR REPLACE FUNCTION public.enqueue_auto_insurance_invitation(
    p_student_email text DEFAULT NULL, p_review_token text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp SET statement_timeout = '5s' AS $$
DECLARE
    v_email text := lower(trim(p_student_email));
    v_exam_id uuid;
    v_student_id bigint;
    v_consent timestamptz := now();
    v_due timestamptz := public.auto_insurance_invitation_due(v_consent);
BEGIN
    IF (p_student_email IS NULL) = (p_review_token IS NULL)
        OR NOT public.auto_insurance_has_recipient() THEN RETURN false; END IF;

    IF p_review_token IS NOT NULL THEN
        IF p_review_token !~ '^[a-f0-9]{32}$' THEN RETURN false; END IF;
        SELECT exam_result_id, student_email INTO v_exam_id, v_email
        FROM public.review_reminder_campaigns WHERE token = p_review_token AND status = 'completed';
    ELSE
        SELECT id INTO v_exam_id FROM public.exam_results
        WHERE lower(trim(student_email)) = v_email AND result = 'passed'
          AND exam_date <= (v_consent AT TIME ZONE 'Europe/Paris')::date
        ORDER BY exam_date DESC, id LIMIT 1;
    END IF;
    IF v_exam_id IS NULL OR v_email IS NULL OR length(v_email) > 254
        OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' THEN RETURN false; END IF;

    BEGIN
        SELECT id INTO STRICT v_student_id FROM public.users WHERE lower(trim(email)) = v_email;
    EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN false;
    END;
    IF NOT public.auto_insurance_invitation_identity(v_student_id, v_exam_id, v_email) THEN RETURN false; END IF;

    INSERT INTO public.auto_insurance_invitations
        (student_id, exam_result_id, recipient_email, source, consent_at, due_at, next_attempt_at)
    VALUES (v_student_id, v_exam_id, v_email, CASE WHEN p_review_token IS NULL THEN 'exam' ELSE 'review' END,
        v_consent, v_due, v_due)
    ON CONFLICT (student_id) DO NOTHING;
    RETURN EXISTS (SELECT 1 FROM public.auto_insurance_invitations
        WHERE student_id = v_student_id AND status IN ('pending', 'sending'));
END $$;

CREATE OR REPLACE FUNCTION public.claim_auto_insurance_invitation(p_id uuid, p_claim_token uuid, p_payload text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp SET statement_timeout = '5s' AS $$
DECLARE
    v_invitation public.auto_insurance_invitations;
    v_local timestamp := now() AT TIME ZONE 'Europe/Paris';
    v_body jsonb;
    v_terminal_status text;
BEGIN
    IF p_claim_token IS NULL THEN RAISE EXCEPTION 'CLAIM_TOKEN_REQUIRED'; END IF;
    SELECT * INTO v_invitation FROM public.auto_insurance_invitations WHERE id = p_id FOR UPDATE;
    IF NOT FOUND OR v_invitation.status NOT IN ('pending', 'sending')
        OR v_invitation.next_attempt_at > now()
        OR (v_invitation.status = 'sending' AND v_invitation.claimed_at > now() - interval '2 minutes') THEN RETURN NULL; END IF;

    IF NOT public.auto_insurance_invitation_identity(v_invitation.student_id, v_invitation.exam_result_id, v_invitation.recipient_email) THEN
        v_terminal_status := 'cancelled';
    ELSIF v_local::date > (v_invitation.due_at AT TIME ZONE 'Europe/Paris')::date
        OR v_invitation.first_attempted_at <= now() - interval '23 hours' THEN
        v_terminal_status := CASE WHEN v_invitation.first_attempted_at IS NULL THEN 'expired' ELSE 'review' END;
    END IF;
    IF v_terminal_status IS NOT NULL THEN
        UPDATE public.auto_insurance_invitations SET status = v_terminal_status, claim_token = NULL, claimed_at = NULL,
            payload = NULL, recipient_email = NULL WHERE id = p_id;
        RETURN NULL;
    END IF;
    IF v_invitation.due_at > now() OR v_local::time < time '09:00' OR v_local::time >= time '20:00'
        OR NOT public.auto_insurance_has_recipient() THEN RETURN NULL; END IF;

    IF v_invitation.payload IS NULL THEN
        IF p_payload IS NULL OR octet_length(p_payload) > 12000 THEN RAISE EXCEPTION 'INVALID_INVITATION_PAYLOAD'; END IF;
        v_body := p_payload::jsonb;
        IF jsonb_typeof(v_body) <> 'object' OR v_body->>'to' IS DISTINCT FROM v_invitation.recipient_email
            OR coalesce(v_body->>'from', '') = '' OR coalesce(v_body->>'subject', '') = ''
            OR coalesce(v_body->>'html', '') = '' OR v_body->'attachments' IS DISTINCT FROM '[]'::jsonb THEN
            RAISE EXCEPTION 'INVALID_INVITATION_PAYLOAD';
        END IF;
    END IF;
    UPDATE public.auto_insurance_invitations SET status = 'sending', claim_token = p_claim_token, claimed_at = now(),
        first_attempted_at = coalesce(first_attempted_at, now()), attempts = attempts + 1, payload = coalesce(payload, p_payload)
    WHERE id = p_id RETURNING payload INTO v_invitation.payload;
    RETURN v_invitation.payload;
END $$;

CREATE OR REPLACE FUNCTION public.check_auto_insurance_invitation(p_id uuid, p_claim_token uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp SET statement_timeout = '5s' AS $$
    SELECT EXISTS (SELECT 1 FROM public.auto_insurance_invitations
        WHERE id = p_id AND status = 'sending' AND claim_token = p_claim_token
          AND claimed_at > now() - interval '2 minutes' AND first_attempted_at > now() - interval '23 hours'
          AND (now() AT TIME ZONE 'Europe/Paris')::date = (due_at AT TIME ZONE 'Europe/Paris')::date
          AND (now() AT TIME ZONE 'Europe/Paris')::time >= time '09:00'
          AND (now() AT TIME ZONE 'Europe/Paris')::time < time '20:00'
          AND public.auto_insurance_invitation_identity(student_id, exam_result_id, recipient_email)
          AND public.auto_insurance_has_recipient())
$$;

CREATE OR REPLACE FUNCTION public.finish_auto_insurance_invitation(p_id uuid, p_claim_token uuid,
    p_provider_id text DEFAULT NULL, p_error_code text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp SET statement_timeout = '5s' AS $$
BEGIN
    IF p_provider_id IS NOT NULL AND p_provider_id = '' THEN RAISE EXCEPTION 'MISSING_PROVIDER_ACK'; END IF;
    UPDATE public.auto_insurance_invitations
    SET status = CASE WHEN p_provider_id IS NULL THEN 'pending' ELSE 'sent' END,
        claim_token = NULL, claimed_at = NULL,
        next_attempt_at = CASE WHEN p_provider_id IS NULL THEN now() + least(attempts, 6) * interval '5 minutes' ELSE next_attempt_at END,
        provider_id = left(p_provider_id, 200), sent_at = CASE WHEN p_provider_id IS NOT NULL THEN now() END,
        payload = CASE WHEN p_provider_id IS NULL THEN payload END,
        recipient_email = CASE WHEN p_provider_id IS NULL THEN recipient_email END,
        last_error = CASE WHEN p_provider_id IS NULL THEN left(coalesce(p_error_code, 'EMAIL_SEND_FAILED'), 100) END
    WHERE id = p_id AND status = 'sending' AND claim_token = p_claim_token;
    RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION public.optout_auto_insurance_invitation(p_token text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp SET statement_timeout = '5s' AS $$
BEGIN
    UPDATE public.auto_insurance_invitations SET status = 'optout', opted_out_at = coalesce(opted_out_at, now()),
        claim_token = NULL, claimed_at = NULL, payload = NULL, recipient_email = NULL
    WHERE optout_token = p_token AND status <> 'optout';
    RETURN true;
END $$;

REVOKE EXECUTE ON FUNCTION public.auto_insurance_invitation_due(timestamptz), public.auto_insurance_has_recipient(),
    public.auto_insurance_invitation_identity(bigint, uuid, text), public.enqueue_auto_insurance_invitation(text, text),
    public.claim_auto_insurance_invitation(uuid, uuid, text), public.check_auto_insurance_invitation(uuid, uuid),
    public.finish_auto_insurance_invitation(uuid, uuid, text, text), public.optout_auto_insurance_invitation(text)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.enqueue_auto_insurance_invitation(text, text),
    public.claim_auto_insurance_invitation(uuid, uuid, text), public.check_auto_insurance_invitation(uuid, uuid),
    public.finish_auto_insurance_invitation(uuid, uuid, text, text), public.optout_auto_insurance_invitation(text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
