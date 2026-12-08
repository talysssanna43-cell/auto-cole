-- Apply after the quote migration. Only new shares start a notification.
BEGIN;
SET LOCAL lock_timeout = '4s';
SET LOCAL statement_timeout = '25s';

CREATE TABLE IF NOT EXISTS public.auto_insurance_partner_notifications (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id uuid NOT NULL,
    organization_id uuid NOT NULL,
    recipient_email text CHECK (recipient_email = lower(trim(recipient_email))),
    created_at timestamptz NOT NULL DEFAULT now(),
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    status text NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'sending', 'sent', 'cancelled', 'expired', 'review')),
    claim_token uuid,
    claimed_at timestamptz,
    first_attempted_at timestamptz,
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    payload text CHECK (payload IS NULL OR octet_length(payload) <= 8000),
    provider_id text,
    sent_at timestamptz,
    last_error text,
    UNIQUE (request_id, organization_id),
    FOREIGN KEY (request_id, organization_id)
        REFERENCES public.auto_insurance_request_partners(request_id, organization_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS auto_insurance_partner_notification_due_idx
    ON public.auto_insurance_partner_notifications (next_attempt_at, id) WHERE status IN ('pending', 'sending');
ALTER TABLE public.auto_insurance_partner_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.auto_insurance_partner_notifications FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT (id, recipient_email, status, next_attempt_at)
    ON public.auto_insurance_partner_notifications TO service_role;

CREATE OR REPLACE FUNCTION public.enqueue_auto_insurance_partner_notification()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
    INSERT INTO public.auto_insurance_partner_notifications (request_id, organization_id, recipient_email)
    SELECT NEW.request_id, NEW.organization_id, lower(trim(org.email))
    FROM public.partner_organizations org
    WHERE org.id = NEW.organization_id AND org.is_active AND org.name = NEW.organization_name
      AND org.auto_insurance_authorized_at = NEW.authorization_at
      AND length(trim(org.email)) <= 254 AND trim(org.email) ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    ON CONFLICT (request_id, organization_id) DO NOTHING;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS enqueue_auto_insurance_partner_notification ON public.auto_insurance_request_partners;
CREATE TRIGGER enqueue_auto_insurance_partner_notification
    AFTER INSERT ON public.auto_insurance_request_partners FOR EACH ROW
    EXECUTE FUNCTION public.enqueue_auto_insurance_partner_notification();

CREATE OR REPLACE FUNCTION public.auto_insurance_partner_notification_eligible(
    p_request_id uuid, p_organization_id uuid, p_recipient_email text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.auto_insurance_request_partners AS share
        JOIN public.partner_organizations AS org ON org.id = share.organization_id
        JOIN public.auto_insurance_requests AS request ON request.id = share.request_id
        WHERE share.request_id = p_request_id AND share.organization_id = p_organization_id
          AND org.is_active AND org.name = share.organization_name
          AND org.auto_insurance_authorized_at = share.authorization_at
          AND lower(trim(org.email)) = p_recipient_email
          AND request.created_at > now() - interval '90 days'
    )
$$;

CREATE OR REPLACE FUNCTION public.claim_auto_insurance_partner_notification(p_id uuid, p_claim_token uuid, p_payload text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
SET statement_timeout = '5s' AS $$
DECLARE
    v_notification public.auto_insurance_partner_notifications;
    v_payload jsonb;
    v_terminal_status text;
BEGIN
    IF p_claim_token IS NULL THEN RAISE EXCEPTION 'CLAIM_TOKEN_REQUIRED'; END IF;
    SELECT * INTO v_notification FROM public.auto_insurance_partner_notifications WHERE id = p_id FOR UPDATE;
    IF NOT FOUND OR v_notification.status NOT IN ('pending', 'sending') OR v_notification.next_attempt_at > now()
        OR (v_notification.status = 'sending' AND v_notification.claimed_at > now() - interval '2 minutes') THEN RETURN NULL; END IF;

    IF NOT public.auto_insurance_partner_notification_eligible(v_notification.request_id, v_notification.organization_id, v_notification.recipient_email) THEN
        v_terminal_status := 'cancelled';
    ELSIF v_notification.first_attempted_at <= now() - interval '23 hours' THEN
        v_terminal_status := 'review';
    ELSIF v_notification.created_at <= now() - interval '7 days' THEN
        v_terminal_status := CASE WHEN v_notification.first_attempted_at IS NULL THEN 'expired' ELSE 'review' END;
    END IF;
    IF v_terminal_status IS NOT NULL THEN
        UPDATE public.auto_insurance_partner_notifications SET status = v_terminal_status, claim_token = NULL,
            claimed_at = NULL, payload = NULL, recipient_email = NULL WHERE id = p_id;
        RETURN NULL;
    END IF;

    IF v_notification.payload IS NULL THEN
        IF p_payload IS NULL OR octet_length(p_payload) > 8000 THEN RAISE EXCEPTION 'INVALID_NOTIFICATION_PAYLOAD'; END IF;
        v_payload := p_payload::jsonb;
        IF jsonb_typeof(v_payload) <> 'object' OR v_payload->>'to' IS DISTINCT FROM v_notification.recipient_email
          OR coalesce(v_payload->>'from', '') = '' OR coalesce(v_payload->>'subject', '') = ''
          OR coalesce(v_payload->>'html', '') = '' OR v_payload->'attachments' IS DISTINCT FROM '[]'::jsonb THEN
            RAISE EXCEPTION 'INVALID_NOTIFICATION_PAYLOAD';
        END IF;
    END IF;
    UPDATE public.auto_insurance_partner_notifications SET status = 'sending', claim_token = p_claim_token, claimed_at = now(),
        first_attempted_at = coalesce(first_attempted_at, now()), attempts = attempts + 1, payload = coalesce(payload, p_payload)
    WHERE id = p_id RETURNING payload INTO v_notification.payload;
    RETURN v_notification.payload;
END $$;

CREATE OR REPLACE FUNCTION public.check_auto_insurance_partner_notification(p_id uuid, p_claim_token uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
SET statement_timeout = '5s' AS $$
    SELECT EXISTS (SELECT 1 FROM public.auto_insurance_partner_notifications
        WHERE id = p_id AND status = 'sending' AND claim_token = p_claim_token
          AND claimed_at > now() - interval '2 minutes' AND first_attempted_at > now() - interval '23 hours'
          AND public.auto_insurance_partner_notification_eligible(request_id, organization_id, recipient_email))
$$;

CREATE OR REPLACE FUNCTION public.finish_auto_insurance_partner_notification(p_id uuid, p_claim_token uuid,
    p_provider_id text DEFAULT NULL, p_error_code text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
SET statement_timeout = '5s' AS $$
BEGIN
    IF p_provider_id IS NOT NULL AND trim(p_provider_id) = '' THEN RAISE EXCEPTION 'MISSING_PROVIDER_ACK'; END IF;
    UPDATE public.auto_insurance_partner_notifications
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

REVOKE EXECUTE ON FUNCTION public.enqueue_auto_insurance_partner_notification(),
    public.auto_insurance_partner_notification_eligible(uuid, uuid, text), public.claim_auto_insurance_partner_notification(uuid, uuid, text),
    public.check_auto_insurance_partner_notification(uuid, uuid), public.finish_auto_insurance_partner_notification(uuid, uuid, text, text)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_auto_insurance_partner_notification(uuid, uuid, text),
    public.check_auto_insurance_partner_notification(uuid, uuid), public.finish_auto_insurance_partner_notification(uuid, uuid, text, text)
    TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
