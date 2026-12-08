-- Install only when the owner authorizes this Supabase migration. Site publication is separate.
-- Existing contact requests are not backfilled or mailed.
-- Applied 2026-10-18 to Supabase project pcdkaqndfjysalyrbwuo; site not deployed.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE public.contact_requests
    ADD COLUMN IF NOT EXISTS checkin_eligible boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS checkin_response text CHECK (checkin_response IN ('yes', 'more')),
    ADD COLUMN IF NOT EXISTS checkin_responded_at timestamptz,
    ADD COLUMN IF NOT EXISTS checkin_callback_date date,
    ADD COLUMN IF NOT EXISTS checkin_callback_slot text;

CREATE TABLE IF NOT EXISTS public.contact_checkin_emails (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    contact_id uuid NOT NULL UNIQUE REFERENCES public.contact_requests(id) ON DELETE CASCADE,
    email text NOT NULL CHECK (email = lower(trim(email))),
    prenom text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    due_at timestamptz NOT NULL,
    next_attempt_at timestamptz NOT NULL,
    response_token text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', ''),
    status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'pending', 'sending', 'sent', 'review', 'cancelled')),
    payload text CHECK (payload IS NULL OR octet_length(payload) <= 20000),
    first_attempted_at timestamptz,
    claimed_at timestamptz,
    claim_token uuid,
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    sent_at timestamptz,
    provider_id text,
    last_error text
);
ALTER TABLE public.contact_checkin_emails ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.contact_checkin_emails FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.contact_checkin_emails TO service_role;
CREATE INDEX IF NOT EXISTS contact_checkin_pending_idx ON public.contact_checkin_emails(next_attempt_at, created_at)
    WHERE status IN ('pending', 'sending');

CREATE OR REPLACE FUNCTION public.queue_contact_checkin()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_email text := lower(trim(NEW.email));
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.checkin_eligible IS NOT TRUE OR v_email IS NULL OR length(v_email) > 254
            OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
            OR nullif(trim(NEW.prenom), '') IS NULL THEN RETURN NEW; END IF;
        INSERT INTO public.contact_checkin_emails(contact_id, email, prenom, due_at, next_attempt_at, status)
        VALUES (NEW.id, v_email, left(trim(NEW.prenom), 100), coalesce(NEW.created_at, now()) + interval '1 day',
            coalesce(NEW.created_at, now()) + interval '1 day', CASE WHEN NEW.status IN ('en_cours', 'resolu') THEN 'pending' ELSE 'waiting' END)
        ON CONFLICT (contact_id) DO NOTHING;
    ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
        UPDATE public.contact_checkin_emails
        SET status = CASE WHEN NEW.status IN ('en_cours', 'resolu') THEN 'pending' ELSE 'waiting' END
        WHERE contact_id = NEW.id AND status IN ('waiting', 'pending');
    END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS queue_contact_checkin_insert ON public.contact_requests;
CREATE TRIGGER queue_contact_checkin_insert AFTER INSERT ON public.contact_requests
    FOR EACH ROW EXECUTE FUNCTION public.queue_contact_checkin();
DROP TRIGGER IF EXISTS queue_contact_checkin_status ON public.contact_requests;
CREATE TRIGGER queue_contact_checkin_status AFTER UPDATE OF status ON public.contact_requests
    FOR EACH ROW EXECUTE FUNCTION public.queue_contact_checkin();

CREATE OR REPLACE FUNCTION public.claim_contact_checkin(p_id uuid, p_claim_token uuid, p_payload text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET statement_timeout = '5s' AS $$
DECLARE v_contact public.contact_requests; v_row public.contact_checkin_emails; v_contact_id uuid;
    v_body jsonb; v_local timestamp := now() AT TIME ZONE 'Europe/Paris';
BEGIN
    IF p_claim_token IS NULL THEN RAISE EXCEPTION 'CLAIM_TOKEN_REQUIRED'; END IF;
    SELECT contact_id INTO v_contact_id FROM public.contact_checkin_emails WHERE id = p_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('claimed', false, 'reason', 'missing'); END IF;
    SELECT * INTO v_contact FROM public.contact_requests WHERE id = v_contact_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('claimed', false, 'reason', 'missing'); END IF;
    SELECT * INTO v_row FROM public.contact_checkin_emails WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('claimed', false, 'reason', 'missing'); END IF;
    IF v_row.status IN ('sent', 'cancelled', 'review', 'waiting') THEN
        RETURN jsonb_build_object('claimed', false, 'reason', v_row.status);
    END IF;
    IF v_contact.status NOT IN ('en_cours', 'resolu') OR v_contact.checkin_response IS NOT NULL
        OR lower(trim(v_contact.email)) IS DISTINCT FROM v_row.email THEN
        UPDATE public.contact_checkin_emails SET status = 'cancelled', claim_token = NULL, claimed_at = NULL,
            last_error = 'NO_LONGER_ELIGIBLE' WHERE id = p_id;
        RETURN jsonb_build_object('claimed', false, 'reason', 'no_longer_eligible');
    END IF;
    IF v_row.first_attempted_at IS NOT NULL AND v_row.first_attempted_at <= now() - interval '23 hours' THEN
        UPDATE public.contact_checkin_emails SET status = 'review', claim_token = NULL, claimed_at = NULL,
            last_error = 'EMAIL_RETRY_WINDOW_EXPIRED' WHERE id = p_id;
        RETURN jsonb_build_object('claimed', false, 'reason', 'retry_window_expired');
    END IF;
    IF v_row.due_at > now() OR v_row.next_attempt_at > now() THEN
        RETURN jsonb_build_object('claimed', false, 'reason', 'not_due');
    END IF;
    IF v_local::time < time '09:00' OR v_local::time >= time '20:00' THEN
        RETURN jsonb_build_object('claimed', false, 'reason', 'outside_daytime');
    END IF;
    IF v_row.status = 'sending' AND v_row.claimed_at > now() - interval '2 minutes' THEN
        RETURN jsonb_build_object('claimed', false, 'reason', 'in_progress');
    END IF;
    IF v_row.payload IS NULL THEN
        IF p_payload IS NULL OR octet_length(p_payload) > 20000 THEN RAISE EXCEPTION 'INVALID_CHECKIN_PAYLOAD'; END IF;
        v_body := p_payload::jsonb;
        IF jsonb_typeof(v_body) <> 'object' OR v_body->>'to' IS DISTINCT FROM v_row.email
            OR coalesce(v_body->>'from', '') = '' OR coalesce(v_body->>'subject', '') = ''
            OR coalesce(v_body->>'html', '') = '' OR v_body->'attachments' IS DISTINCT FROM '[]'::jsonb THEN
            RAISE EXCEPTION 'INVALID_CHECKIN_PAYLOAD'; END IF;
    END IF;
    UPDATE public.contact_checkin_emails SET status = 'sending', payload = coalesce(payload, p_payload),
        first_attempted_at = coalesce(first_attempted_at, now()), claimed_at = now(), claim_token = p_claim_token,
        attempts = attempts + 1 WHERE id = p_id RETURNING * INTO v_row;
    RETURN jsonb_build_object('claimed', true, 'payload', v_row.payload);
END $$;

CREATE OR REPLACE FUNCTION public.check_contact_checkin(p_id uuid, p_claim_token uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET statement_timeout = '5s' AS $$
DECLARE v_contact public.contact_requests; v_row public.contact_checkin_emails; v_contact_id uuid;
    v_local timestamp := now() AT TIME ZONE 'Europe/Paris';
BEGIN
    SELECT contact_id INTO v_contact_id FROM public.contact_checkin_emails WHERE id = p_id;
    IF NOT FOUND THEN RETURN false; END IF;
    SELECT * INTO v_contact FROM public.contact_requests WHERE id = v_contact_id FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    SELECT * INTO v_row FROM public.contact_checkin_emails WHERE id = p_id FOR UPDATE;
    RETURN FOUND AND v_row.status = 'sending' AND v_row.claim_token = p_claim_token
        AND v_contact.status IN ('en_cours', 'resolu') AND v_contact.checkin_response IS NULL
        AND lower(trim(v_contact.email)) = v_row.email AND v_row.claimed_at > now() - interval '2 minutes'
        AND v_row.first_attempted_at > now() - interval '23 hours'
        AND v_local::time >= time '09:00' AND v_local::time < time '20:00';
END $$;

CREATE OR REPLACE FUNCTION public.finish_contact_checkin(p_id uuid, p_claim_token uuid, p_result text,
    p_provider_id text DEFAULT NULL, p_error_code text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET statement_timeout = '5s' AS $$
DECLARE v_count integer;
BEGIN
    IF p_result IS NULL OR p_result NOT IN ('sent', 'retry', 'cancelled')
        OR (p_result = 'sent' AND coalesce(p_provider_id, '') = '') THEN RAISE EXCEPTION 'INVALID_CHECKIN_RESULT'; END IF;
    UPDATE public.contact_checkin_emails SET status = CASE WHEN p_result = 'retry' THEN 'pending' ELSE p_result END,
        provider_id = CASE WHEN p_result = 'sent' THEN left(p_provider_id, 200) ELSE provider_id END,
        sent_at = CASE WHEN p_result = 'sent' THEN now() ELSE sent_at END,
        last_error = CASE WHEN p_result = 'retry' THEN left(p_error_code, 100) ELSE NULL END,
        next_attempt_at = CASE WHEN p_result = 'retry' THEN now() + least(attempts, 12) * interval '5 minutes' ELSE next_attempt_at END,
        claim_token = NULL, claimed_at = NULL
        WHERE id = p_id AND status = 'sending' AND claim_token = p_claim_token;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count = 1;
END $$;

CREATE OR REPLACE FUNCTION public.answer_contact_checkin(p_token text, p_action text,
    p_callback_date date DEFAULT NULL, p_callback_slot text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET statement_timeout = '5s' AS $$
DECLARE v_row public.contact_checkin_emails; v_contact public.contact_requests; v_contact_id uuid;
    v_today date := (now() AT TIME ZONE 'Europe/Paris')::date;
BEGIN
    IF p_token IS NULL OR p_token !~ '^[a-f0-9]{32}$' OR p_action IS NULL
        OR p_action NOT IN ('yes', 'more') THEN RETURN 'invalid'; END IF;
    SELECT contact_id INTO v_contact_id FROM public.contact_checkin_emails WHERE response_token = p_token;
    IF NOT FOUND THEN RETURN 'invalid'; END IF;
    SELECT * INTO v_contact FROM public.contact_requests WHERE id = v_contact_id FOR UPDATE;
    IF NOT FOUND THEN RETURN 'invalid'; END IF;
    SELECT * INTO v_row FROM public.contact_checkin_emails WHERE response_token = p_token FOR UPDATE;
    IF NOT FOUND OR v_row.sent_at IS NULL THEN RETURN 'invalid'; END IF;
    IF v_contact.checkin_response IS NOT NULL THEN RETURN 'already_answered'; END IF;
    IF p_action = 'more' AND (p_callback_date IS NULL OR p_callback_date < v_today
        OR p_callback_date > v_today + 90 OR p_callback_slot IS NULL
        OR p_callback_slot NOT IN ('entre 09h00 et 10h00', 'entre 10h00 et 11h00', 'entre 11h00 et 12h00',
            'entre 14h00 et 15h00', 'entre 15h00 et 16h00', 'entre 16h00 et 17h00', 'entre 17h00 et 18h00')) THEN
        RETURN 'invalid_slot';
    END IF;
    UPDATE public.contact_requests SET checkin_response = p_action, checkin_responded_at = now(),
        checkin_callback_date = CASE WHEN p_action = 'more' THEN p_callback_date ELSE NULL END,
        checkin_callback_slot = CASE WHEN p_action = 'more' THEN p_callback_slot ELSE NULL END,
        status = CASE WHEN p_action = 'more' THEN 'nouveau' ELSE 'resolu' END,
        updated_at = now() WHERE id = v_contact_id;
    RETURN 'recorded';
END $$;

REVOKE ALL ON FUNCTION public.queue_contact_checkin() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.claim_contact_checkin(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.check_contact_checkin(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_contact_checkin(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.answer_contact_checkin(text, text, date, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_contact_checkin(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.check_contact_checkin(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_contact_checkin(uuid, uuid, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.answer_contact_checkin(text, text, date, text) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
