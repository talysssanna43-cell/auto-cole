-- Local release candidate. Apply after release-20261016-prospect-followups.sql.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE public.contact_requests ADD COLUMN IF NOT EXISTS prospect_offer_consent boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.prospect_offer_emails (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    contact_id uuid REFERENCES public.contact_requests(id) ON DELETE SET NULL,
    email text NOT NULL UNIQUE CHECK (email = lower(trim(email))),
    prenom text NOT NULL,
    nom text NOT NULL,
    source text NOT NULL CHECK (source IN ('web','admin')),
    first_contact_at timestamptz NOT NULL DEFAULT now(),
    consent_at timestamptz NOT NULL DEFAULT now(),
    consent_version text NOT NULL DEFAULT 'prospect-offer-v1-20261110',
    approval_hash text,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','cancelled','review')),
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    first_attempted_at timestamptz,
    claim_token uuid,
    claimed_at timestamptz,
    attempts integer NOT NULL DEFAULT 0,
    payload text CHECK (payload IS NULL OR octet_length(payload) <= 60000),
    unsubscribe_token text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text,'-',''),
    unsubscribed_at timestamptz,
    sent_at timestamptz,
    provider_id text,
    last_error text
);
-- Preserve the original prospect month if consent has to be renewed before sending.
ALTER TABLE public.prospect_offer_emails ADD COLUMN IF NOT EXISTS first_contact_at timestamptz;
UPDATE public.prospect_offer_emails SET first_contact_at = consent_at WHERE first_contact_at IS NULL;
ALTER TABLE public.prospect_offer_emails ALTER COLUMN first_contact_at SET DEFAULT now(),
    ALTER COLUMN first_contact_at SET NOT NULL;
ALTER TABLE public.prospect_offer_emails ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.prospect_offer_emails FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.prospect_offer_emails TO service_role;
CREATE INDEX IF NOT EXISTS prospect_offer_due_idx ON public.prospect_offer_emails(next_attempt_at)
    WHERE status IN ('pending','sending');

CREATE OR REPLACE FUNCTION public.can_receive_prospect_offer(p_email text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
    SELECT length(p_email) <= 254
        AND p_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
        AND p_email NOT LIKE '%.local'
        AND NOT public.is_registered_prospect_address(p_email)
        AND NOT EXISTS (SELECT 1 FROM public.prospect_followup_emails WHERE email=p_email AND unsubscribed_at IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM public.prospect_offer_emails WHERE email=p_email AND unsubscribed_at IS NOT NULL)
$$;

CREATE OR REPLACE FUNCTION public.enqueue_contact_prospect_offer()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_email text := lower(trim(NEW.email));
BEGIN
    IF NEW.prospect_offer_consent IS TRUE AND NEW.status='nouveau'
        AND public.can_receive_prospect_offer(v_email) THEN
        INSERT INTO public.prospect_offer_emails(contact_id,email,prenom,nom,source)
        VALUES (NEW.id,v_email,left(trim(NEW.prenom),100),left(trim(NEW.nom),100),'web')
        ON CONFLICT(email) DO NOTHING;
    END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS enqueue_contact_prospect_offer ON public.contact_requests;
CREATE TRIGGER enqueue_contact_prospect_offer AFTER INSERT ON public.contact_requests
    FOR EACH ROW EXECUTE FUNCTION public.enqueue_contact_prospect_offer();

CREATE OR REPLACE FUNCTION public.enqueue_admin_prospect_offer(p_email text,p_first text,p_last text,p_approval text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='5s' AS $$
DECLARE v_status text;
BEGIN
    IF nullif(trim(p_first),'') IS NULL OR nullif(trim(p_last),'') IS NULL
        OR p_approval IS NULL OR p_approval !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'INVALID_PROSPECT_OFFER'; END IF;
    IF NOT coalesce(public.can_receive_prospect_offer(p_email),false) THEN RETURN 'ineligible'; END IF;
    INSERT INTO public.prospect_offer_emails(email,prenom,nom,source,approval_hash)
    VALUES (p_email,left(trim(p_first),100),left(trim(p_last),100),'admin',p_approval)
    ON CONFLICT(email) DO UPDATE SET prenom=excluded.prenom,nom=excluded.nom,source='admin',contact_id=NULL,
        approval_hash=excluded.approval_hash,status='pending',consent_at=now(),next_attempt_at=now(),last_error=NULL
        WHERE prospect_offer_emails.status='review' AND prospect_offer_emails.payload IS NULL
            AND prospect_offer_emails.unsubscribed_at IS NULL
    RETURNING status INTO v_status;
    IF FOUND THEN RETURN 'queued'; END IF;
    SELECT status INTO v_status FROM public.prospect_offer_emails WHERE email=p_email;
    RETURN CASE WHEN v_status='sent' THEN 'sent' ELSE 'duplicate' END;
END $$;

CREATE OR REPLACE FUNCTION public.is_prospect_offer_eligible(p_row public.prospect_offer_emails)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
    SELECT p_row.unsubscribed_at IS NULL AND public.can_receive_prospect_offer(p_row.email)
        AND (p_row.source='admin' OR EXISTS (
            SELECT 1 FROM public.contact_requests c WHERE c.id=p_row.contact_id
                AND lower(trim(c.email))=p_row.email AND c.prospect_offer_consent IS TRUE
                AND c.status IS DISTINCT FROM 'resolu'
        ))
$$;

CREATE OR REPLACE FUNCTION public.claim_prospect_offer(p_id uuid,p_token uuid,p_payload text,p_approval text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='5s' AS $$
DECLARE v_row public.prospect_offer_emails; v_body jsonb; v_reason text;
BEGIN
    IF p_token IS NULL THEN RAISE EXCEPTION 'CLAIM_TOKEN_REQUIRED'; END IF;
    SELECT * INTO v_row FROM public.prospect_offer_emails WHERE id=p_id FOR UPDATE;
    IF NOT FOUND OR v_row.status NOT IN ('pending','sending') OR v_row.next_attempt_at>now()
        OR (v_row.status='sending' AND v_row.claimed_at>now()-interval '2 minutes') THEN RETURN NULL; END IF;
    IF NOT public.is_prospect_offer_eligible(v_row) THEN
        UPDATE public.prospect_offer_emails SET status='cancelled',claim_token=NULL,claimed_at=NULL,last_error='INELIGIBLE' WHERE id=p_id;
        RETURN NULL;
    END IF;
    IF v_row.first_attempted_at <= now()-interval '23 hours' OR v_row.consent_at <= now()-interval '48 hours' THEN
        v_reason := 'OFFER_WINDOW_EXPIRED';
    ELSIF v_row.approval_hash IS NOT NULL AND v_row.approval_hash IS DISTINCT FROM p_approval THEN
        v_reason := 'OFFER_APPROVAL_CHANGED';
    END IF;
    IF v_reason IS NOT NULL THEN
        UPDATE public.prospect_offer_emails SET status='review',claim_token=NULL,claimed_at=NULL,last_error=v_reason WHERE id=p_id;
        RETURN NULL;
    END IF;
    IF v_row.payload IS NULL THEN
        IF p_payload IS NULL OR octet_length(p_payload)>60000 THEN RAISE EXCEPTION 'INVALID_OFFER_PAYLOAD'; END IF;
        v_body := p_payload::jsonb;
        IF v_body->>'to' IS DISTINCT FROM v_row.email OR coalesce(v_body->>'subject','')=''
            OR coalesce(v_body->>'html','')='' OR coalesce(v_body->>'from','')='' THEN RAISE EXCEPTION 'INVALID_OFFER_PAYLOAD'; END IF;
    END IF;
    UPDATE public.prospect_offer_emails SET status='sending',payload=coalesce(payload,p_payload),approval_hash=coalesce(approval_hash,p_approval),
        first_attempted_at=coalesce(first_attempted_at,now()),claim_token=p_token,claimed_at=now(),attempts=attempts+1
    WHERE id=p_id RETURNING * INTO v_row;
    RETURN jsonb_build_object('payload',v_row.payload);
END $$;

CREATE OR REPLACE FUNCTION public.check_prospect_offer(p_id uuid,p_token uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='5s' AS $$
    SELECT EXISTS (SELECT 1 FROM public.prospect_offer_emails o WHERE o.id=p_id AND o.claim_token=p_token
        AND o.status='sending' AND o.claimed_at>now()-interval '2 minutes' AND public.is_prospect_offer_eligible(o))
$$;

CREATE OR REPLACE FUNCTION public.finish_prospect_offer(p_id uuid,p_token uuid,p_result text,p_provider text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='5s' AS $$
DECLARE v_count integer;
BEGIN
    IF p_result IS NULL OR p_result NOT IN ('sent','pending','cancelled')
        OR (p_result='sent' AND coalesce(p_provider,'')='') THEN RAISE EXCEPTION 'INVALID_OFFER_RESULT'; END IF;
    UPDATE public.prospect_offer_emails SET status=p_result,claim_token=NULL,claimed_at=NULL,
        provider_id=CASE WHEN p_result='sent' THEN left(p_provider,200) ELSE provider_id END,
        sent_at=CASE WHEN p_result='sent' THEN now() ELSE sent_at END,
        next_attempt_at=CASE WHEN p_result='pending' THEN now()+least(attempts,12)*interval '5 minutes' ELSE next_attempt_at END,
        last_error=CASE WHEN p_result='pending' THEN 'OFFER_DELIVERY_FAILED' ELSE NULL END
    WHERE id=p_id AND status='sending' AND claim_token=p_token;
    GET DIAGNOSTICS v_count=ROW_COUNT;
    RETURN v_count=1;
END $$;

CREATE OR REPLACE FUNCTION public.unsubscribe_prospect_offer(p_token text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='5s' AS $$
BEGIN
    IF p_token IS NULL OR p_token !~ '^[a-f0-9]{32}$' THEN RETURN true; END IF;
    UPDATE public.prospect_offer_emails SET unsubscribed_at=coalesce(unsubscribed_at,now()),
        status=CASE WHEN status IN ('pending','sending','review') THEN 'cancelled' ELSE status END,
        claim_token=NULL,claimed_at=NULL
    WHERE unsubscribe_token=p_token;
    RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.can_receive_prospect_offer(text),public.is_prospect_offer_eligible(public.prospect_offer_emails),
    public.enqueue_contact_prospect_offer(),public.enqueue_admin_prospect_offer(text,text,text,text),
    public.claim_prospect_offer(uuid,uuid,text,text),public.check_prospect_offer(uuid,uuid),
    public.finish_prospect_offer(uuid,uuid,text,text),public.unsubscribe_prospect_offer(text)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.enqueue_admin_prospect_offer(text,text,text,text),
    public.claim_prospect_offer(uuid,uuid,text,text),public.check_prospect_offer(uuid,uuid),
    public.finish_prospect_offer(uuid,uuid,text,text),public.unsubscribe_prospect_offer(text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
