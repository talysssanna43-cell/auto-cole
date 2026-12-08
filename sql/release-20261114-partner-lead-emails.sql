-- Install after partner-lead preferences and the existing prospect follow-up/offer migrations.
-- Historic imports create no messages. A separate Netlify switch controls delivery.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE IF NOT EXISTS public.partner_lead_emails (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    contact_id uuid REFERENCES public.contact_requests(id) ON DELETE SET NULL,
    email text NOT NULL CHECK (email = lower(trim(email))),
    prenom text NOT NULL,
    source text NOT NULL CHECK (source IN ('pagesjaunes', 'permifast')),
    transmission text CHECK (transmission IN ('manual', 'auto')),
    requested_quote boolean NOT NULL,
    step smallint NOT NULL CHECK (step IN (0, 3, 7)),
    UNIQUE (contact_id, step),
    created_at timestamptz NOT NULL DEFAULT now(),
    due_at timestamptz NOT NULL,
    next_attempt_at timestamptz NOT NULL,
    unsubscribe_token text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', ''),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'cancelled', 'review')),
    claim_token uuid,
    claimed_at timestamptz,
    first_attempted_at timestamptz,
    payload text CHECK (payload IS NULL OR octet_length(payload) <= 20000),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    sent_at timestamptz,
    provider_id text
);
CREATE INDEX IF NOT EXISTS partner_lead_emails_due_idx ON public.partner_lead_emails(next_attempt_at)
    WHERE status IN ('pending', 'sending');
CREATE INDEX IF NOT EXISTS partner_lead_emails_contact_idx ON public.partner_lead_emails(contact_id);
CREATE INDEX IF NOT EXISTS partner_lead_emails_recent_email_idx ON public.partner_lead_emails(email,created_at)
    WHERE step=0;

CREATE TABLE IF NOT EXISTS public.partner_lead_email_pauses (
    contact_id uuid PRIMARY KEY REFERENCES public.contact_requests(id) ON DELETE CASCADE,
    paused_until timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS public.partner_lead_email_opt_outs (
    email text PRIMARY KEY CHECK (email = lower(trim(email))),
    opted_out_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.partner_lead_emails ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_lead_email_pauses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_lead_email_opt_outs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.partner_lead_emails, public.partner_lead_email_pauses, public.partner_lead_email_opt_outs
    FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.partner_lead_emails, public.partner_lead_email_pauses TO service_role;

CREATE OR REPLACE FUNCTION public.partner_lead_has_email_consent(p_contact public.contact_requests)
RETURNS boolean LANGUAGE sql STABLE SET search_path=public,pg_temp AS $$
    SELECT p_contact.lead_email_consent_at BETWEEN p_contact.created_at AND now()
        AND p_contact.lead_email_consent_ref IS NOT NULL
$$;

CREATE OR REPLACE FUNCTION public.partner_lead_phone_key(p_phone text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path=public,pg_temp AS $$
    SELECT CASE WHEN digits~'^(00)?33[1-9][0-9]{8}$' THEN '0'||right(digits,9)
        WHEN digits~'^0[1-9][0-9]{8}$' THEN digits END
    FROM (SELECT regexp_replace(p_phone,'[^0-9]','','g') AS digits) AS phone
$$;

CREATE OR REPLACE FUNCTION public.partner_lead_has_confirmed_phone_registration(p_contact public.contact_requests)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
    -- Phone is a secondary signal only with matching first/last names. A shared
    -- family number alone must not close another person's request.
    SELECT nullif(trim(p_contact.prenom),'') IS NOT NULL
        AND nullif(trim(p_contact.nom),'') IS NOT NULL
        AND public.partner_lead_phone_key(p_contact.telephone) IS NOT NULL
        AND EXISTS (SELECT 1 FROM public.inscription_notifications n
            WHERE n.status IN ('approved','accepted','confirmed')
                AND lower(trim(n.user_prenom))=lower(trim(p_contact.prenom))
                AND lower(trim(n.user_nom))=lower(trim(p_contact.nom))
                AND public.partner_lead_phone_key(n.user_telephone)=public.partner_lead_phone_key(p_contact.telephone))
$$;

CREATE OR REPLACE FUNCTION public.is_partner_lead_email_eligible(p_contact public.contact_requests, p_mail public.partner_lead_emails)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
    SELECT p_contact.id IS NOT NULL AND p_contact.lead_source=p_mail.source
        AND lower(trim(p_contact.email))=p_mail.email
        AND p_contact.lead_transmission IS NOT DISTINCT FROM p_mail.transmission
        AND p_contact.status IN ('nouveau', 'en_cours')
        AND (NOT p_mail.requested_quote OR (p_contact.lead_reply_requested IS TRUE AND p_contact.lead_request_kind='quote'))
        AND ((p_mail.step=0 AND p_mail.requested_quote) OR public.partner_lead_has_email_consent(p_contact))
        AND public.can_receive_prospect_offer(p_mail.email)
        AND NOT public.partner_lead_has_confirmed_phone_registration(p_contact)
        AND NOT EXISTS (SELECT 1 FROM public.partner_lead_email_opt_outs WHERE email=p_mail.email)
$$;

CREATE OR REPLACE FUNCTION public.enqueue_partner_lead_email()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_email text := lower(trim(NEW.email)); v_previous public.contact_requests; v_step public.partner_lead_emails;
BEGIN
    IF NEW.lead_source IN ('pagesjaunes','permifast') AND NEW.status='nouveau'
        AND ((NEW.lead_reply_requested IS TRUE AND NEW.lead_request_kind='quote')
            OR public.partner_lead_has_email_consent(NEW))
        AND NEW.created_at BETWEEN now()-interval '72 hours' AND now()
        AND public.can_receive_prospect_offer(v_email)
        AND NOT public.partner_lead_has_confirmed_phone_registration(NEW)
        AND NOT EXISTS (SELECT 1 FROM public.partner_lead_email_opt_outs WHERE email=v_email) THEN
        -- Concurrent notifications and referrals from two partners must not
        -- launch separate sequences for the same address.
        PERFORM pg_advisory_xact_lock(hashtextextended('partner-lead-email:'||v_email,0));
        SELECT * INTO v_step FROM public.partner_lead_emails
            WHERE email=v_email AND step=0 AND created_at>=now()-interval '12 days';
        IF NOT FOUND THEN
            INSERT INTO public.partner_lead_emails(contact_id,email,prenom,source,transmission,requested_quote,step,due_at,next_attempt_at)
                VALUES(NEW.id,v_email,left(trim(coalesce(NEW.prenom,'')),100),NEW.lead_source,NEW.lead_transmission,
                    NEW.lead_reply_requested,0,now(),now())
                ON CONFLICT(contact_id,step) DO NOTHING;
        ELSIF v_step.source=NEW.lead_source AND v_step.transmission IS NOT DISTINCT FROM NEW.lead_transmission THEN
            SELECT * INTO v_previous FROM public.contact_requests WHERE id=v_step.contact_id FOR UPDATE;
            IF FOUND AND NEW.created_at>v_previous.created_at AND NEW.lead_source_ref<>v_previous.lead_source_ref THEN
                SELECT * INTO v_step FROM public.partner_lead_emails WHERE contact_id=v_previous.id AND status='pending'
                    AND first_attempted_at IS NULL ORDER BY step LIMIT 1 FOR UPDATE;
                IF FOUND AND public.is_partner_lead_email_eligible(v_previous,v_step) IS TRUE THEN
                    DELETE FROM public.partner_lead_email_pauses WHERE contact_id=v_previous.id AND paused_until>now();
                    IF FOUND THEN
                        UPDATE public.partner_lead_emails SET next_attempt_at=greatest(v_step.due_at,now()) WHERE id=v_step.id;
                    END IF;
                END IF;
            END IF;
        END IF;
    END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS enqueue_partner_lead_email ON public.contact_requests;
CREATE TRIGGER enqueue_partner_lead_email AFTER INSERT ON public.contact_requests
    FOR EACH ROW EXECUTE FUNCTION public.enqueue_partner_lead_email();

CREATE OR REPLACE FUNCTION public.set_partner_lead_email_pause(p_contact_id uuid,p_paused boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='5s' AS $$
BEGIN
    PERFORM 1 FROM public.contact_requests WHERE id=p_contact_id AND lead_source IS NOT NULL
        AND status IN ('nouveau','en_cours') FOR UPDATE;
    IF NOT FOUND OR p_paused IS NULL THEN RETURN false; END IF;
    IF p_paused THEN
        INSERT INTO public.partner_lead_email_pauses(contact_id,paused_until) VALUES(p_contact_id,now()+interval '3 days')
            ON CONFLICT(contact_id) DO UPDATE SET paused_until=excluded.paused_until;
    ELSE
        DELETE FROM public.partner_lead_email_pauses WHERE contact_id=p_contact_id;
        UPDATE public.partner_lead_emails SET next_attempt_at=greatest(due_at,now())
            WHERE contact_id=p_contact_id AND status='pending' AND first_attempted_at IS NULL;
    END IF;
    RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.claim_partner_lead_email(p_id uuid,p_token uuid,p_payload text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='5s' AS $$
DECLARE v_contact_id uuid; v_contact public.contact_requests; v_mail public.partner_lead_emails;
    v_pause timestamptz; v_data jsonb; v_local timestamp := now() AT TIME ZONE 'Europe/Paris';
BEGIN
    IF p_token IS NULL THEN RAISE EXCEPTION 'CLAIM_TOKEN_REQUIRED'; END IF;
    SELECT contact_id INTO v_contact_id FROM public.partner_lead_emails WHERE id=p_id;
    -- Contact first, matching the manual pause and foreign-key update lock order.
    SELECT * INTO v_contact FROM public.contact_requests WHERE id=v_contact_id FOR UPDATE;
    SELECT * INTO v_mail FROM public.partner_lead_emails WHERE id=p_id FOR UPDATE;
    IF NOT FOUND OR v_mail.status NOT IN ('pending','sending') OR v_mail.next_attempt_at>now()
        OR (v_mail.status='sending' AND v_mail.claimed_at>now()-interval '2 minutes') THEN RETURN NULL; END IF;
    IF public.is_partner_lead_email_eligible(v_contact,v_mail) IS NOT TRUE THEN
        UPDATE public.partner_lead_emails SET status='cancelled',claim_token=NULL,claimed_at=NULL,payload=NULL WHERE id=p_id;
        RETURN NULL;
    END IF;
    IF v_mail.first_attempted_at <= now()-interval '23 hours'
        OR (v_mail.step=0 AND v_contact.created_at<now()-interval '6 days')
        OR v_contact.created_at < now()-interval '12 days' THEN
        UPDATE public.partner_lead_emails SET status='review',claim_token=NULL,claimed_at=NULL,payload=NULL WHERE id=p_id;
        RETURN NULL;
    END IF;
    SELECT paused_until INTO v_pause FROM public.partner_lead_email_pauses WHERE contact_id=v_contact_id;
    IF v_pause>now() THEN
        UPDATE public.partner_lead_emails SET status='pending',claim_token=NULL,claimed_at=NULL,next_attempt_at=v_pause WHERE id=p_id;
        RETURN NULL;
    END IF;
    IF v_local::time<time '09:00' OR v_local::time>=time '20:00' THEN RETURN NULL; END IF;
    IF v_mail.payload IS NULL THEN
        IF p_payload IS NULL OR octet_length(p_payload)>20000 THEN RAISE EXCEPTION 'INVALID_PARTNER_EMAIL'; END IF;
        v_data := p_payload::jsonb;
        IF jsonb_typeof(v_data)<>'object' OR v_data->>'to' IS DISTINCT FROM v_mail.email
            OR coalesce(v_data->>'from','')='' OR coalesce(v_data->>'subject','')=''
            OR coalesce(v_data->>'text','')='' OR coalesce(v_data->>'html','')=''
            OR v_data->'attachments' IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'INVALID_PARTNER_EMAIL'; END IF;
    END IF;
    UPDATE public.partner_lead_emails SET status='sending',claim_token=p_token,claimed_at=now(),
        first_attempted_at=coalesce(first_attempted_at,now()),payload=coalesce(payload,p_payload),attempts=attempts+1
        WHERE id=p_id RETURNING * INTO v_mail;
    RETURN jsonb_build_object('payload',v_mail.payload);
END $$;

CREATE OR REPLACE FUNCTION public.check_partner_lead_email(p_id uuid,p_token uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='5s' AS $$
    SELECT EXISTS (SELECT 1 FROM public.partner_lead_emails q JOIN public.contact_requests c ON c.id=q.contact_id
        WHERE q.id=p_id AND q.status='sending' AND q.claim_token=p_token
            AND q.claimed_at>now()-interval '2 minutes' AND q.first_attempted_at>now()-interval '23 hours'
            AND c.created_at >= now()-interval '12 days'
            AND (q.step<>0 OR c.created_at>=now()-interval '6 days')
            AND (now() AT TIME ZONE 'Europe/Paris')::time>=time '09:00'
            AND (now() AT TIME ZONE 'Europe/Paris')::time<time '20:00'
            AND NOT EXISTS (SELECT 1 FROM public.partner_lead_email_pauses p WHERE p.contact_id=c.id AND p.paused_until>now())
            AND public.is_partner_lead_email_eligible(c,q))
$$;

CREATE OR REPLACE FUNCTION public.finish_partner_lead_email(p_id uuid,p_token uuid,p_result text,p_provider_id text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='5s' AS $$
DECLARE v_mail public.partner_lead_emails; v_contact public.contact_requests;
    v_contact_id uuid; v_next integer; v_due timestamptz;
BEGIN
    IF p_result IS NULL OR p_result NOT IN ('sent','retry','release','review')
        OR (p_result='sent' AND coalesce(p_provider_id,'')='') THEN RAISE EXCEPTION 'INVALID_PARTNER_EMAIL_RESULT'; END IF;
    SELECT contact_id INTO v_contact_id FROM public.partner_lead_emails WHERE id=p_id;
    SELECT * INTO v_contact FROM public.contact_requests WHERE id=v_contact_id FOR UPDATE;
    UPDATE public.partner_lead_emails SET
        status=CASE WHEN p_result IN ('retry','release') THEN 'pending' ELSE p_result END,
        claim_token=NULL,claimed_at=NULL,
        first_attempted_at=CASE WHEN p_result='release' AND attempts=1 THEN NULL ELSE first_attempted_at END,
        payload=CASE WHEN p_result IN ('sent','review') OR (p_result='release' AND attempts=1) THEN NULL ELSE payload END,
        attempts=CASE WHEN p_result='release' THEN greatest(attempts-1,0) ELSE attempts END,
        next_attempt_at=CASE WHEN p_result IN ('retry','release') THEN now()+least(greatest(attempts,1),12)*interval '5 minutes' ELSE next_attempt_at END,
        sent_at=CASE WHEN p_result='sent' THEN now() ELSE sent_at END,
        provider_id=CASE WHEN p_result='sent' THEN left(p_provider_id,200) ELSE provider_id END
        WHERE id=p_id AND status='sending' AND claim_token=p_token RETURNING * INTO v_mail;
    IF NOT FOUND THEN RETURN false; END IF;

    -- The next email is created only after an acknowledged send and while consent still holds.
    IF p_result='sent' AND v_mail.step<7 AND public.is_partner_lead_email_eligible(v_contact,v_mail) IS TRUE
        AND public.partner_lead_has_email_consent(v_contact) IS TRUE THEN
        v_next := CASE WHEN v_mail.step=0 THEN 3 ELSE 7 END;
        v_due := (((v_contact.created_at AT TIME ZONE 'Europe/Paris')::date+v_next)+time '09:00') AT TIME ZONE 'Europe/Paris';
        v_due := greatest(v_due,now()+interval '1 day');
        INSERT INTO public.partner_lead_emails(contact_id,email,prenom,source,transmission,requested_quote,step,due_at,next_attempt_at)
            VALUES(v_mail.contact_id,v_mail.email,v_mail.prenom,v_mail.source,v_contact.lead_transmission,v_mail.requested_quote,v_next,v_due,v_due)
            ON CONFLICT(contact_id,step) DO NOTHING;
    END IF;
    RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.unsubscribe_partner_lead_email(p_token text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='5s' AS $$
DECLARE v_email text;
BEGIN
    IF p_token IS NULL OR p_token !~ '^[a-f0-9]{32}$' THEN RETURN true; END IF;
    SELECT email INTO v_email FROM public.partner_lead_emails WHERE unsubscribe_token=p_token;
    IF NOT FOUND THEN RETURN true; END IF;
    INSERT INTO public.partner_lead_email_opt_outs(email) VALUES(v_email) ON CONFLICT(email) DO NOTHING;
    UPDATE public.partner_lead_emails SET status='cancelled',claim_token=NULL,claimed_at=NULL,payload=NULL
        WHERE email=v_email AND status IN ('pending','sending');
    RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.partner_lead_has_email_consent(public.contact_requests),
    public.partner_lead_phone_key(text),public.partner_lead_has_confirmed_phone_registration(public.contact_requests),
    public.is_partner_lead_email_eligible(public.contact_requests,public.partner_lead_emails),
    public.enqueue_partner_lead_email(),public.set_partner_lead_email_pause(uuid,boolean),
    public.claim_partner_lead_email(uuid,uuid,text),public.check_partner_lead_email(uuid,uuid),
    public.finish_partner_lead_email(uuid,uuid,text,text),public.unsubscribe_partner_lead_email(text)
    FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.set_partner_lead_email_pause(uuid,boolean),
    public.claim_partner_lead_email(uuid,uuid,text),public.check_partner_lead_email(uuid,uuid),
    public.finish_partner_lead_email(uuid,uuid,text,text),public.unsubscribe_partner_lead_email(text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
