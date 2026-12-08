-- Additive migration. No historical application is rewritten or emailed.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
ALTER TABLE public.candidatures ADD COLUMN IF NOT EXISTS recruitment_details jsonb;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.candidatures'::regclass AND conname='candidatures_recruitment_details_shape') THEN
        ALTER TABLE public.candidatures ADD CONSTRAINT candidatures_recruitment_details_shape CHECK (
            recruitment_details IS NULL OR (
                jsonb_typeof(recruitment_details)='object' AND octet_length(recruitment_details::text)<=6000
                AND recruitment_details->>'version'='1'
                AND recruitment_details->>'workload' IN ('full_time','half_time')
                AND jsonb_typeof(recruitment_details->'saturday')='boolean'
                AND jsonb_typeof(recruitment_details->'weekdays')='array'
                AND jsonb_typeof(recruitment_details->'periods')='array'
            ) IS TRUE
        );
    END IF;
END $$;
COMMENT ON COLUMN public.candidatures.recruitment_details IS 'Versioned professional availability and teaching qualification; NULL for historical applications.';

CREATE TABLE IF NOT EXISTS public.recruitment_receipt_emails (
    application_id uuid PRIMARY KEY REFERENCES public.candidatures(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','review')),
    payload text,
    first_attempted_at timestamptz,
    claimed_at timestamptz,
    claim_token uuid,
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts>=0),
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    sent_at timestamptz,
    provider_id text,
    last_error text
);
ALTER TABLE public.recruitment_receipt_emails ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.recruitment_receipt_emails FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.recruitment_receipt_emails TO service_role;
CREATE INDEX IF NOT EXISTS recruitment_receipt_pending_idx ON public.recruitment_receipt_emails(next_attempt_at,created_at)
    WHERE status IN ('pending','sending');

CREATE OR REPLACE FUNCTION public.enqueue_recruitment_receipt() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
    INSERT INTO public.recruitment_receipt_emails(application_id) VALUES(NEW.id) ON CONFLICT DO NOTHING;
    RETURN NEW;
END $$;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.candidatures'::regclass AND tgname='enqueue_recruitment_receipt') THEN
        CREATE TRIGGER enqueue_recruitment_receipt AFTER INSERT ON public.candidatures
            FOR EACH ROW EXECUTE FUNCTION public.enqueue_recruitment_receipt();
    END IF;
END $$;

CREATE OR REPLACE FUNCTION public.claim_recruitment_receipt(p_application_id uuid,p_claim_token uuid,p_payload text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='5s' AS $$
DECLARE v_row public.recruitment_receipt_emails; v_email text; v_body jsonb;
BEGIN
    IF p_claim_token IS NULL THEN RAISE EXCEPTION 'CLAIM_TOKEN_REQUIRED'; END IF;
    -- Lock the parent first, using the same ordering as a candidature deletion.
    SELECT lower(trim(email)) INTO v_email FROM public.candidatures WHERE id=p_application_id FOR KEY SHARE;
    IF NOT FOUND THEN RETURN jsonb_build_object('claimed',false,'reason','application_missing'); END IF;
    SELECT * INTO v_row FROM public.recruitment_receipt_emails WHERE application_id=p_application_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('claimed',false,'reason','receipt_missing'); END IF;
    IF v_row.status IN ('sent','review') THEN RETURN jsonb_build_object('claimed',false,'reason',v_row.status); END IF;
    IF v_row.first_attempted_at IS NOT NULL AND v_row.first_attempted_at<=now()-interval '23 hours' THEN
        UPDATE public.recruitment_receipt_emails SET status='review',claim_token=NULL,claimed_at=NULL,
            last_error='EMAIL_RETRY_WINDOW_EXPIRED' WHERE application_id=p_application_id;
        RETURN jsonb_build_object('claimed',false,'reason','retry_window_expired');
    END IF;
    IF v_row.status='sending' AND v_row.claimed_at>now()-interval '2 minutes' THEN
        RETURN jsonb_build_object('claimed',false,'reason','in_progress');
    END IF;
    IF v_row.status='pending' AND v_row.next_attempt_at>now() THEN
        RETURN jsonb_build_object('claimed',false,'reason','retry_later');
    END IF;
    IF v_row.payload IS NULL THEN
        IF p_payload IS NULL OR octet_length(p_payload)>16000 THEN RAISE EXCEPTION 'INVALID_RECEIPT_PAYLOAD'; END IF;
        v_body=p_payload::jsonb;
        IF jsonb_typeof(v_body)<>'object' OR v_body->>'to' IS DISTINCT FROM v_email
            OR coalesce(v_body->>'from','')='' OR coalesce(v_body->>'subject','')='' OR coalesce(v_body->>'html','')=''
            OR v_body->'attachments' IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'INVALID_RECEIPT_PAYLOAD'; END IF;
    END IF;
    UPDATE public.recruitment_receipt_emails SET status='sending',payload=coalesce(payload,p_payload),
        first_attempted_at=coalesce(first_attempted_at,now()),claimed_at=now(),claim_token=p_claim_token,attempts=attempts+1
        WHERE application_id=p_application_id RETURNING * INTO v_row;
    RETURN jsonb_build_object('claimed',true,'payload',v_row.payload);
END $$;

CREATE OR REPLACE FUNCTION public.finish_recruitment_receipt(p_application_id uuid,p_claim_token uuid,p_result text,
    p_provider_id text DEFAULT NULL,p_error_code text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='5s' AS $$
DECLARE v_count integer;
BEGIN
    IF p_result IS NULL OR p_result NOT IN ('sent','retry') OR (p_result='sent' AND coalesce(p_provider_id,'')='') THEN
        RAISE EXCEPTION 'INVALID_RECEIPT_RESULT';
    END IF;
    UPDATE public.recruitment_receipt_emails SET status=CASE WHEN p_result='sent' THEN 'sent' ELSE 'pending' END,
        provider_id=CASE WHEN p_result='sent' THEN left(p_provider_id,200) ELSE provider_id END,
        sent_at=CASE WHEN p_result='sent' THEN now() ELSE sent_at END,
        last_error=CASE WHEN p_result='retry' THEN left(p_error_code,100) ELSE NULL END,
        next_attempt_at=CASE WHEN p_result='retry' THEN now()+least(attempts,12)*interval '5 minutes' ELSE next_attempt_at END,
        claim_token=NULL,claimed_at=NULL
        WHERE application_id=p_application_id AND status='sending' AND claim_token=p_claim_token;
    GET DIAGNOSTICS v_count=ROW_COUNT;
    RETURN v_count=1;
END $$;

CREATE OR REPLACE FUNCTION public.protect_recruitment_receipt_payload() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
    IF NEW.application_id IS DISTINCT FROM OLD.application_id OR NEW.created_at IS DISTINCT FROM OLD.created_at
        OR (OLD.payload IS NOT NULL AND NEW.payload IS DISTINCT FROM OLD.payload)
        OR (OLD.first_attempted_at IS NOT NULL AND NEW.first_attempted_at IS DISTINCT FROM OLD.first_attempted_at) THEN
        RAISE EXCEPTION 'RECEIPT_PAYLOAD_IMMUTABLE';
    END IF;
    RETURN NEW;
END $$;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.recruitment_receipt_emails'::regclass AND tgname='protect_recruitment_receipt_payload') THEN
        CREATE TRIGGER protect_recruitment_receipt_payload BEFORE UPDATE ON public.recruitment_receipt_emails
            FOR EACH ROW EXECUTE FUNCTION public.protect_recruitment_receipt_payload();
    END IF;
END $$;
REVOKE ALL ON FUNCTION public.enqueue_recruitment_receipt() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.protect_recruitment_receipt_payload() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.claim_recruitment_receipt(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.finish_recruitment_receipt(uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_recruitment_receipt(uuid,uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_recruitment_receipt(uuid,uuid,text,text,text) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
