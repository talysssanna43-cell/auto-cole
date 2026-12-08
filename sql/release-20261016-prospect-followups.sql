-- Local preparation only. Install with the coordinated, explicitly authorized release.
-- No historical backfill, no send, no change to existing contact/student/payment rows.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

ALTER TABLE public.contact_requests ADD COLUMN IF NOT EXISTS prospect_followup_consent boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.prospect_followup_emails (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    contact_id uuid NOT NULL REFERENCES public.contact_requests(id) ON DELETE CASCADE,
    email text NOT NULL UNIQUE CHECK(email=lower(trim(email))),
    prenom text NOT NULL,
    consent_at timestamptz NOT NULL,
    consent_version text NOT NULL DEFAULT 'prospect-advice-v1-20261016',
    due_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    unsubscribe_token text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text,'-',''),
    unsubscribed_at timestamptz,
    status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','cancelled','review')),
    payload text CHECK(payload IS NULL OR octet_length(payload)<=20000),
    first_attempted_at timestamptz,
    claimed_at timestamptz,
    claim_token uuid,
    attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
    next_attempt_at timestamptz NOT NULL,
    sent_at timestamptz,
    provider_id text,
    last_error text
);
ALTER TABLE public.prospect_followup_emails ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.prospect_followup_emails FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.prospect_followup_emails TO service_role;
CREATE INDEX IF NOT EXISTS prospect_followup_pending_idx ON public.prospect_followup_emails(next_attempt_at,created_at)
    WHERE status IN ('pending','sending');

CREATE OR REPLACE FUNCTION public.prospect_followup_due(p_contact_at timestamptz)
RETURNS timestamptz LANGUAGE sql IMMUTABLE STRICT SET search_path=public,pg_temp AS $$
    SELECT (((p_contact_at AT TIME ZONE 'Europe/Paris')::date+1)+time '09:00') AT TIME ZONE 'Europe/Paris'
$$;

CREATE OR REPLACE FUNCTION public.is_registered_prospect_address(p_email text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='5s' AS $$
    SELECT EXISTS(SELECT 1 FROM public.users WHERE lower(trim(email))=p_email)
        OR EXISTS(SELECT 1 FROM public.instructors WHERE lower(trim(email))=p_email)
        OR EXISTS(SELECT 1 FROM public.inscription_notifications WHERE lower(trim(user_email))=p_email)
$$;

CREATE OR REPLACE FUNCTION public.enqueue_prospect_followup()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_email text:=lower(trim(NEW.email)); v_due timestamptz;
BEGIN
    -- Only fresh public contact/callback requests with a separate, affirmative choice qualify.
    -- A newsletter subscription alone does not constitute this choice; support/exam rows are ignored.
    IF NEW.prospect_followup_consent IS NOT TRUE OR NEW.status IS DISTINCT FROM 'nouveau'
        OR coalesce(NEW.sujet,'') NOT IN ('inscription','tarifs','planning','cpf','autre')
        OR v_email IS NULL OR length(v_email)>254 OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
        OR nullif(trim(NEW.prenom),'') IS NULL
        OR public.is_registered_prospect_address(v_email) THEN RETURN NEW; END IF;
    v_due:=public.prospect_followup_due(now());
    INSERT INTO public.prospect_followup_emails(contact_id,email,prenom,consent_at,due_at,next_attempt_at)
        VALUES(NEW.id,v_email,left(trim(NEW.prenom),100),now(),v_due,v_due)
        ON CONFLICT(email) DO NOTHING;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS enqueue_prospect_followup ON public.contact_requests;
CREATE TRIGGER enqueue_prospect_followup AFTER INSERT ON public.contact_requests
    FOR EACH ROW EXECUTE FUNCTION public.enqueue_prospect_followup();

CREATE OR REPLACE FUNCTION public.claim_prospect_followup(p_id uuid,p_claim_token uuid,p_payload text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='5s' AS $$
DECLARE v_contact public.contact_requests; v_row public.prospect_followup_emails; v_contact_id uuid;
    v_body jsonb; v_local timestamp:=now() AT TIME ZONE 'Europe/Paris';
BEGIN
    IF p_claim_token IS NULL THEN RAISE EXCEPTION 'CLAIM_TOKEN_REQUIRED'; END IF;
    SELECT contact_id INTO v_contact_id FROM public.prospect_followup_emails WHERE id=p_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('claimed',false,'reason','missing'); END IF;
    -- Contact before outbox: same lock order as parent deletion/cascading cleanup.
    SELECT * INTO v_contact FROM public.contact_requests WHERE id=v_contact_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('claimed',false,'reason','missing'); END IF;
    SELECT * INTO v_row FROM public.prospect_followup_emails WHERE id=p_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('claimed',false,'reason','missing'); END IF;
    IF v_row.status IN ('sent','cancelled','review') THEN RETURN jsonb_build_object('claimed',false,'reason',v_row.status); END IF;
    IF v_row.unsubscribed_at IS NOT NULL OR v_contact.prospect_followup_consent IS NOT TRUE
        OR lower(trim(v_contact.email)) IS DISTINCT FROM v_row.email OR public.is_registered_prospect_address(v_row.email) THEN
        UPDATE public.prospect_followup_emails SET status='cancelled',claim_token=NULL,claimed_at=NULL,last_error='NO_LONGER_ELIGIBLE' WHERE id=p_id;
        RETURN jsonb_build_object('claimed',false,'reason','not_a_consenting_prospect');
    END IF;
    IF v_local::date>(v_row.due_at AT TIME ZONE 'Europe/Paris')::date THEN
        UPDATE public.prospect_followup_emails SET status='review',claim_token=NULL,claimed_at=NULL,last_error='NEXT_DAY_WINDOW_EXPIRED' WHERE id=p_id;
        RETURN jsonb_build_object('claimed',false,'reason','next_day_window_expired');
    END IF;
    -- Resend idempotency lasts 24 h. Never replay an ambiguous message after this safety margin.
    IF v_row.first_attempted_at IS NOT NULL AND v_row.first_attempted_at<=now()-interval '23 hours' THEN
        UPDATE public.prospect_followup_emails SET status='review',claim_token=NULL,claimed_at=NULL,last_error='EMAIL_RETRY_WINDOW_EXPIRED' WHERE id=p_id;
        RETURN jsonb_build_object('claimed',false,'reason','retry_window_expired');
    END IF;
    IF v_row.due_at>now() OR v_row.next_attempt_at>now() THEN RETURN jsonb_build_object('claimed',false,'reason','not_due'); END IF;
    IF v_local::time<time '09:00' OR v_local::time>=time '20:00' THEN RETURN jsonb_build_object('claimed',false,'reason','outside_daytime'); END IF;
    IF v_row.status='sending' AND v_row.claimed_at>now()-interval '2 minutes' THEN RETURN jsonb_build_object('claimed',false,'reason','in_progress'); END IF;
    IF v_row.payload IS NULL THEN
        IF p_payload IS NULL OR octet_length(p_payload)>20000 THEN RAISE EXCEPTION 'INVALID_FOLLOWUP_PAYLOAD'; END IF;
        v_body:=p_payload::jsonb;
        IF jsonb_typeof(v_body)<>'object' OR v_body->>'to' IS DISTINCT FROM v_row.email
            OR coalesce(v_body->>'from','')='' OR coalesce(v_body->>'subject','')='' OR coalesce(v_body->>'html','')=''
            OR v_body->'attachments' IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'INVALID_FOLLOWUP_PAYLOAD'; END IF;
    END IF;
    UPDATE public.prospect_followup_emails SET status='sending',payload=coalesce(payload,p_payload),
        first_attempted_at=coalesce(first_attempted_at,now()),claimed_at=now(),claim_token=p_claim_token,attempts=attempts+1
        WHERE id=p_id RETURNING * INTO v_row;
    RETURN jsonb_build_object('claimed',true,'payload',v_row.payload);
END $$;

CREATE OR REPLACE FUNCTION public.check_prospect_followup(p_id uuid,p_claim_token uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='5s' AS $$
DECLARE v_row public.prospect_followup_emails; v_contact public.contact_requests; v_contact_id uuid;
    v_local timestamp:=now() AT TIME ZONE 'Europe/Paris';
BEGIN
    SELECT contact_id INTO v_contact_id FROM public.prospect_followup_emails WHERE id=p_id;
    IF NOT FOUND THEN RETURN false; END IF;
    SELECT * INTO v_contact FROM public.contact_requests WHERE id=v_contact_id FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    SELECT * INTO v_row FROM public.prospect_followup_emails WHERE id=p_id FOR UPDATE;
    RETURN FOUND AND v_row.status='sending' AND v_row.claim_token=p_claim_token AND v_row.unsubscribed_at IS NULL
        AND v_contact.prospect_followup_consent IS TRUE AND lower(trim(v_contact.email))=v_row.email
        AND v_row.claimed_at>now()-interval '2 minutes' AND v_row.first_attempted_at>now()-interval '23 hours'
        AND (v_row.due_at AT TIME ZONE 'Europe/Paris')::date=v_local::date
        AND v_local::time>=time '09:00' AND v_local::time<time '20:00'
        AND NOT public.is_registered_prospect_address(v_row.email);
END $$;

CREATE OR REPLACE FUNCTION public.finish_prospect_followup(p_id uuid,p_claim_token uuid,p_result text,
    p_provider_id text DEFAULT NULL,p_error_code text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='5s' AS $$
DECLARE v_count integer;
BEGIN
    IF p_result IS NULL OR p_result NOT IN ('sent','retry','cancelled') OR (p_result='sent' AND coalesce(p_provider_id,'')='') THEN
        RAISE EXCEPTION 'INVALID_FOLLOWUP_RESULT';
    END IF;
    UPDATE public.prospect_followup_emails SET status=CASE WHEN p_result='retry' THEN 'pending' ELSE p_result END,
        provider_id=CASE WHEN p_result='sent' THEN left(p_provider_id,200) ELSE provider_id END,
        sent_at=CASE WHEN p_result='sent' THEN now() ELSE sent_at END,
        last_error=CASE WHEN p_result='retry' THEN left(p_error_code,100) ELSE NULL END,
        next_attempt_at=CASE WHEN p_result='retry' THEN now()+least(attempts,12)*interval '5 minutes' ELSE next_attempt_at END,
        claim_token=NULL,claimed_at=NULL
        WHERE id=p_id AND status='sending' AND claim_token=p_claim_token;
    GET DIAGNOSTICS v_count=ROW_COUNT;
    RETURN v_count=1;
END $$;

CREATE OR REPLACE FUNCTION public.unsubscribe_prospect_followup(p_token text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='5s' AS $$
BEGIN
    IF p_token IS NULL OR p_token !~ '^[a-f0-9]{32}$' THEN RETURN true; END IF;
    UPDATE public.prospect_followup_emails SET unsubscribed_at=coalesce(unsubscribed_at,now()),
        status=CASE WHEN status IN ('pending','sending') THEN 'cancelled' ELSE status END,
        claim_token=NULL,claimed_at=NULL,last_error=CASE WHEN status IN ('pending','sending') THEN 'UNSUBSCRIBED' ELSE last_error END
        WHERE unsubscribe_token=p_token;
    RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.protect_prospect_followup_payload()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.contact_id IS DISTINCT FROM OLD.contact_id OR NEW.email IS DISTINCT FROM OLD.email
        OR NEW.prenom IS DISTINCT FROM OLD.prenom OR NEW.consent_at IS DISTINCT FROM OLD.consent_at OR NEW.consent_version IS DISTINCT FROM OLD.consent_version
        OR NEW.due_at IS DISTINCT FROM OLD.due_at OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.unsubscribe_token IS DISTINCT FROM OLD.unsubscribe_token
        OR (OLD.payload IS NOT NULL AND NEW.payload IS DISTINCT FROM OLD.payload)
        OR (OLD.first_attempted_at IS NOT NULL AND NEW.first_attempted_at IS DISTINCT FROM OLD.first_attempted_at)
        OR (OLD.unsubscribed_at IS NOT NULL AND NEW.unsubscribed_at IS DISTINCT FROM OLD.unsubscribed_at) THEN RAISE EXCEPTION 'FOLLOWUP_PAYLOAD_IMMUTABLE'; END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS protect_prospect_followup_payload ON public.prospect_followup_emails;
CREATE TRIGGER protect_prospect_followup_payload BEFORE UPDATE ON public.prospect_followup_emails
    FOR EACH ROW EXECUTE FUNCTION public.protect_prospect_followup_payload();

REVOKE ALL ON FUNCTION public.prospect_followup_due(timestamptz) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.is_registered_prospect_address(text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.enqueue_prospect_followup() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.protect_prospect_followup_payload() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.claim_prospect_followup(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.check_prospect_followup(uuid,uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.finish_prospect_followup(uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.unsubscribe_prospect_followup(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.prospect_followup_due(timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_prospect_followup(uuid,uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.check_prospect_followup(uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_prospect_followup(uuid,uuid,text,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.unsubscribe_prospect_followup(text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
