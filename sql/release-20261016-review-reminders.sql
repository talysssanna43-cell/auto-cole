-- Local preparation only. Apply only with the owner's explicit publication request.
-- No historical backfill and no email is sent by this migration.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE IF NOT EXISTS public.review_reminder_campaigns (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    exam_result_id uuid NOT NULL UNIQUE REFERENCES public.exam_results(id) ON DELETE CASCADE,
    student_email text NOT NULL CHECK (student_email = lower(trim(student_email))),
    student_name text NOT NULL,
    token text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', ''),
    started_at timestamptz NOT NULL DEFAULT now(),
    next_due_at timestamptz NOT NULL,
    next_attempt_at timestamptz NOT NULL,
    status text NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'sending', 'completed', 'optout', 'replied', 'cancelled', 'review', 'exhausted')),
    send_count integer NOT NULL DEFAULT 0 CHECK (send_count BETWEEN 0 AND 3),
    payload text CHECK (payload IS NULL OR octet_length(payload) <= 20000),
    first_attempted_at timestamptz,
    claimed_at timestamptz,
    claim_token uuid,
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    provider_id text,
    last_error text,
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.review_reminder_campaigns ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.review_reminder_campaigns FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.review_reminder_campaigns TO service_role;
CREATE INDEX IF NOT EXISTS review_reminder_due_idx
    ON public.review_reminder_campaigns (next_attempt_at, next_due_at)
    WHERE status IN ('pending', 'sending');
CREATE UNIQUE INDEX IF NOT EXISTS review_reminder_one_student_idx
    ON public.review_reminder_campaigns (student_email) WHERE status <> 'cancelled';

CREATE TABLE IF NOT EXISTS public.review_reminder_deliveries (
    campaign_id uuid NOT NULL REFERENCES public.review_reminder_campaigns(id) ON DELETE CASCADE,
    occurrence integer NOT NULL CHECK (occurrence BETWEEN 1 AND 3),
    provider_id text NOT NULL,
    sent_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (campaign_id, occurrence)
);
ALTER TABLE public.review_reminder_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.review_reminder_deliveries FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.review_reminder_deliveries TO service_role;

CREATE OR REPLACE FUNCTION public.review_reminder_due(p_started_at timestamptz, p_weeks integer DEFAULT 1)
RETURNS timestamptz LANGUAGE sql STABLE STRICT SET search_path = public, pg_temp AS $$
    SELECT ((((p_started_at AT TIME ZONE 'Europe/Paris')::date + 7 * p_weeks)
        + time '09:00') AT TIME ZONE 'Europe/Paris')
$$;

CREATE OR REPLACE FUNCTION public.enqueue_review_reminder()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_email text := lower(trim(NEW.student_email)); v_started timestamptz := now(); v_due timestamptz;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.result IS DISTINCT FROM 'passed' OR lower(trim(NEW.student_email)) IS DISTINCT FROM lower(trim(OLD.student_email)) THEN
            UPDATE public.review_reminder_campaigns
            SET status = 'cancelled', claim_token = NULL, claimed_at = NULL,
                last_error = 'EXAM_RESULT_CHANGED', updated_at = now()
            WHERE exam_result_id = NEW.id AND status IN ('pending', 'sending', 'review');
        END IF;
        -- Repeated saves of a passing result must never start another campaign.
        IF OLD.result = 'passed' THEN RETURN NEW; END IF;
    END IF;
    IF NEW.result IS DISTINCT FROM 'passed'
        OR NEW.exam_date > (now() AT TIME ZONE 'Europe/Paris')::date
        OR v_email IS NULL OR length(v_email) > 254
        OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN RETURN NEW; END IF;
    v_due := public.review_reminder_due(v_started);
    INSERT INTO public.review_reminder_campaigns
        (exam_result_id, student_email, student_name, started_at, next_due_at, next_attempt_at)
    VALUES (NEW.id, v_email, left(coalesce(nullif(trim(NEW.student_name), ''), 'élève'), 180),
        v_started, v_due, v_due)
    ON CONFLICT DO NOTHING;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS enqueue_review_reminder ON public.exam_results;
CREATE TRIGGER enqueue_review_reminder AFTER INSERT OR UPDATE OF result, student_email ON public.exam_results
    FOR EACH ROW EXECUTE FUNCTION public.enqueue_review_reminder();

CREATE OR REPLACE FUNCTION public.claim_review_reminder(p_id uuid, p_claim_token uuid, p_payload text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET statement_timeout = '5s' AS $$
DECLARE v_result public.exam_results; v_row public.review_reminder_campaigns; v_exam_id uuid;
    v_body jsonb; v_local timestamp := now() AT TIME ZONE 'Europe/Paris';
BEGIN
    IF p_claim_token IS NULL THEN RAISE EXCEPTION 'CLAIM_TOKEN_REQUIRED'; END IF;
    SELECT exam_result_id INTO v_exam_id FROM public.review_reminder_campaigns WHERE id = p_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('claimed', false, 'reason', 'missing'); END IF;
    -- Lock the exam before the campaign, matching the trigger's lock order.
    SELECT * INTO v_result FROM public.exam_results WHERE id = v_exam_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('claimed', false, 'reason', 'result_missing'); END IF;
    SELECT * INTO v_row FROM public.review_reminder_campaigns WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('claimed', false, 'reason', 'missing'); END IF;
    IF v_row.status NOT IN ('pending', 'sending') THEN
        RETURN jsonb_build_object('claimed', false, 'reason', v_row.status);
    END IF;
    IF v_result.result IS DISTINCT FROM 'passed' OR lower(trim(v_result.student_email)) IS DISTINCT FROM v_row.student_email THEN
        UPDATE public.review_reminder_campaigns SET status = 'cancelled', claim_token = NULL,
            claimed_at = NULL, last_error = 'EXAM_RESULT_CHANGED', updated_at = now() WHERE id = p_id;
        RETURN jsonb_build_object('claimed', false, 'reason', 'result_changed');
    END IF;
    IF v_row.send_count >= 3 THEN
        UPDATE public.review_reminder_campaigns SET status = 'exhausted', claim_token = NULL,
            claimed_at = NULL, updated_at = now() WHERE id = p_id;
        RETURN jsonb_build_object('claimed', false, 'reason', 'exhausted');
    END IF;
    -- Provider idempotency is limited to 24h. Ambiguous outcomes older than 23h need human review.
    IF v_row.first_attempted_at IS NOT NULL AND v_row.first_attempted_at <= now() - interval '23 hours' THEN
        UPDATE public.review_reminder_campaigns SET status = 'review', claim_token = NULL,
            claimed_at = NULL, last_error = 'EMAIL_RETRY_WINDOW_EXPIRED', updated_at = now() WHERE id = p_id;
        RETURN jsonb_build_object('claimed', false, 'reason', 'retry_window_expired');
    END IF;
    IF v_row.next_due_at > now() OR v_row.next_attempt_at > now() THEN
        RETURN jsonb_build_object('claimed', false, 'reason', 'not_due');
    END IF;
    IF v_local::time < time '09:00' OR v_local::time >= time '20:00' THEN
        RETURN jsonb_build_object('claimed', false, 'reason', 'outside_daytime');
    END IF;
    IF v_row.status = 'sending' AND v_row.claimed_at > now() - interval '2 minutes' THEN
        RETURN jsonb_build_object('claimed', false, 'reason', 'in_progress');
    END IF;
    IF v_row.payload IS NULL THEN
        IF p_payload IS NULL OR octet_length(p_payload) > 20000 THEN RAISE EXCEPTION 'INVALID_REMINDER_PAYLOAD'; END IF;
        v_body := p_payload::jsonb;
        IF jsonb_typeof(v_body) <> 'object' OR v_body->>'to' IS DISTINCT FROM v_row.student_email
            OR coalesce(v_body->>'from', '') = '' OR coalesce(v_body->>'subject', '') = ''
            OR coalesce(v_body->>'html', '') = '' OR v_body->'attachments' IS DISTINCT FROM '[]'::jsonb THEN
            RAISE EXCEPTION 'INVALID_REMINDER_PAYLOAD';
        END IF;
    END IF;
    UPDATE public.review_reminder_campaigns SET status = 'sending', payload = coalesce(payload, p_payload),
        first_attempted_at = coalesce(first_attempted_at, now()), claimed_at = now(),
        claim_token = p_claim_token, attempts = attempts + 1, updated_at = now()
    WHERE id = p_id RETURNING * INTO v_row;
    RETURN jsonb_build_object('claimed', true, 'payload', v_row.payload, 'occurrence', v_row.send_count + 1);
END $$;

CREATE OR REPLACE FUNCTION public.check_review_reminder(p_id uuid, p_claim_token uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET statement_timeout = '5s' AS $$
DECLARE v_result public.exam_results; v_row public.review_reminder_campaigns; v_exam_id uuid;
    v_local timestamp := now() AT TIME ZONE 'Europe/Paris';
BEGIN
    SELECT exam_result_id INTO v_exam_id FROM public.review_reminder_campaigns WHERE id = p_id;
    IF NOT FOUND THEN RETURN false; END IF;
    SELECT * INTO v_result FROM public.exam_results WHERE id = v_exam_id FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    SELECT * INTO v_row FROM public.review_reminder_campaigns WHERE id = p_id FOR UPDATE;
    RETURN FOUND AND v_row.status = 'sending' AND v_row.claim_token = p_claim_token
        AND v_row.claimed_at > now() - interval '2 minutes'
        AND v_row.first_attempted_at > now() - interval '23 hours'
        AND v_row.send_count < 3 AND v_result.result = 'passed'
        AND lower(trim(v_result.student_email)) = v_row.student_email
        AND v_local::time >= time '09:00' AND v_local::time < time '20:00';
END $$;

CREATE OR REPLACE FUNCTION public.finish_review_reminder(p_id uuid, p_claim_token uuid, p_result text,
    p_provider_id text DEFAULT NULL, p_error_code text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET statement_timeout = '5s' AS $$
DECLARE v_row public.review_reminder_campaigns; v_next timestamptz;
BEGIN
    IF p_result IS NULL OR p_result NOT IN ('sent', 'retry', 'cancelled')
        OR (p_result = 'sent' AND coalesce(p_provider_id, '') = '') THEN RAISE EXCEPTION 'INVALID_REMINDER_RESULT'; END IF;
    SELECT * INTO v_row FROM public.review_reminder_campaigns WHERE id = p_id FOR UPDATE;
    IF NOT FOUND OR v_row.status <> 'sending' OR v_row.claim_token IS DISTINCT FROM p_claim_token THEN RETURN false; END IF;
    IF p_result = 'sent' THEN
        INSERT INTO public.review_reminder_deliveries (campaign_id, occurrence, provider_id)
            VALUES (p_id, v_row.send_count + 1, left(p_provider_id, 200))
            ON CONFLICT (campaign_id, occurrence) DO NOTHING;
        -- A full Paris calendar week from actual acknowledgement, including late sends.
        v_next := ((now() AT TIME ZONE 'Europe/Paris') + interval '7 days') AT TIME ZONE 'Europe/Paris';
        UPDATE public.review_reminder_campaigns SET
            send_count = send_count + 1,
            status = CASE WHEN send_count + 1 >= 3 THEN 'exhausted' ELSE 'pending' END,
            next_due_at = v_next, next_attempt_at = v_next,
            payload = NULL, first_attempted_at = NULL, attempts = 0,
            claim_token = NULL, claimed_at = NULL, provider_id = left(p_provider_id, 200),
            last_error = NULL, updated_at = now()
        WHERE id = p_id;
    ELSIF p_result = 'retry' THEN
        UPDATE public.review_reminder_campaigns SET status = 'pending',
            next_attempt_at = now() + least(attempts, 12) * interval '5 minutes',
            claim_token = NULL, claimed_at = NULL, last_error = left(coalesce(p_error_code, 'EMAIL_SEND_FAILED'), 100),
            updated_at = now() WHERE id = p_id;
    ELSE
        UPDATE public.review_reminder_campaigns SET status = 'cancelled',
            claim_token = NULL, claimed_at = NULL, last_error = NULL, updated_at = now() WHERE id = p_id;
    END IF;
    RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.review_reminder_preference(p_token text, p_action text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET statement_timeout = '5s' AS $$
BEGIN
    IF p_action IS NULL OR p_action NOT IN ('completed', 'optout') THEN RAISE EXCEPTION 'INVALID_ACTION'; END IF;
    IF p_token IS NULL OR p_token !~ '^[a-f0-9]{32}$' THEN RETURN true; END IF;
    UPDATE public.review_reminder_campaigns
    SET status = p_action, claim_token = NULL, claimed_at = NULL, updated_at = now()
    WHERE token = p_token AND status IN ('pending', 'sending', 'review', 'exhausted');
    -- The caller never learns whether the token identified a campaign.
    RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.review_reminder_admin_stop(p_campaign_id uuid, p_reason text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET statement_timeout = '5s' AS $$
DECLARE v_count integer;
BEGIN
    IF p_reason IS NULL OR p_reason NOT IN ('replied', 'completed', 'optout') THEN RAISE EXCEPTION 'INVALID_ACTION'; END IF;
    UPDATE public.review_reminder_campaigns
    SET status = p_reason, claim_token = NULL, claimed_at = NULL, updated_at = now()
    WHERE id = p_campaign_id AND status IN ('pending', 'sending', 'review', 'exhausted');
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count = 1 OR EXISTS (
        SELECT 1 FROM public.review_reminder_campaigns WHERE id = p_campaign_id AND status = p_reason);
END $$;

CREATE OR REPLACE FUNCTION public.purge_review_reminder_campaigns()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET statement_timeout = '5s' AS $$
DECLARE v_count integer;
BEGIN
    DELETE FROM public.review_reminder_campaigns WHERE started_at < now() - interval '12 months';
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END $$;

REVOKE ALL ON FUNCTION public.review_reminder_due(timestamptz, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enqueue_review_reminder() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.claim_review_reminder(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.check_review_reminder(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_review_reminder(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.review_reminder_preference(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.review_reminder_admin_stop(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.purge_review_reminder_campaigns() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_reminder_due(timestamptz, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_review_reminder(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.check_review_reminder(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_review_reminder(uuid, uuid, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.review_reminder_preference(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.review_reminder_admin_stop(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.purge_review_reminder_campaigns() TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
