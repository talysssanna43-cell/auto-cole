-- Weekly driving offers for code-only accounts. Existing prospect queues are unchanged.
-- Historical accounts receive no inferred consent or inferred purchase evidence.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE public.inscription_notifications
    ADD COLUMN IF NOT EXISTS code_customer_offer_consent boolean,
    ADD COLUMN IF NOT EXISTS code_customer_offer_notice_version text;

CREATE TABLE IF NOT EXISTS public.code_customer_offer_settings (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    enabled boolean NOT NULL DEFAULT true,
    interval_days integer NOT NULL DEFAULT 7 CHECK (interval_days = 7)
);
INSERT INTO public.code_customer_offer_settings(singleton) VALUES(true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.code_customer_offer_preferences (
    email text PRIMARY KEY CHECK (email = lower(trim(email))),
    basis text NOT NULL CHECK (basis IN ('consent','similar_services')),
    notice_version text NOT NULL CHECK (notice_version = 'code-customer-offers-v1-20261116'),
    recorded_at timestamptz NOT NULL DEFAULT now(),
    actor text NOT NULL,
    opposed_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.code_customer_offer_emails (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email text NOT NULL UNIQUE REFERENCES public.code_customer_offer_preferences(email),
    prenom text NOT NULL,
    nom text NOT NULL,
    offer_category text CHECK (offer_category IN ('manuelle','automatique')),
    offer_course_count integer CHECK (offer_course_count IN (5,10,13,20)),
    created_at timestamptz NOT NULL DEFAULT now(),
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','cancelled','review')),
    send_number integer NOT NULL DEFAULT 1 CHECK (send_number > 0),
    payload text CHECK (payload IS NULL OR octet_length(payload) <= 60000),
    claim_token uuid,
    claimed_at timestamptz,
    first_attempted_at timestamptz,
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    last_sent_at timestamptz,
    provider_id text,
    last_error text,
    unsubscribe_token text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text,'-',''),
    unsubscribed_at timestamptz
);
CREATE INDEX IF NOT EXISTS code_customer_offer_due_idx ON public.code_customer_offer_emails(next_attempt_at)
    WHERE status IN ('pending','sending');

ALTER TABLE public.code_customer_offer_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.code_customer_offer_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.code_customer_offer_emails ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.code_customer_offer_settings, public.code_customer_offer_preferences,
    public.code_customer_offer_emails FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.code_customer_offer_emails,public.code_customer_offer_settings TO service_role;

CREATE OR REPLACE FUNCTION public.code_customer_is_driving_pack(p_pack text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
    SELECT lower(trim(coalesce(p_pack,''))) ~
        '^(tarif-)?(chill|zen|premium|accelere|express|aac|supervisee|second-chance|boite-auto|20h|am|young|heures?-conduite)(-|$)'
$$;

CREATE OR REPLACE FUNCTION public.code_customer_has_paid_code(p_email text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.payments p
        WHERE lower(trim(coalesce(p.user_email,p.customer_email))) = p_email
            AND lower(trim(coalesce(p.pack_id,''))) IN ('code','code-etudiant','code-classique')
            AND lower(coalesce(p.payment_status,'')) IN ('paid','completed','succeeded')
            AND coalesce(p.amount_eur,p.amount,0) > 0
    ) OR EXISTS (
        SELECT 1 FROM public.inscription_notifications n
        WHERE lower(trim(n.user_email)) = p_email
            AND lower(trim(coalesce(n.pack,''))) IN ('code','code-etudiant','code-classique')
            AND n.status IN ('approved','accepted','confirmed') AND n.amount_paid > 0
    ) OR EXISTS (
        SELECT 1 FROM public.invoices i
        WHERE lower(trim(i.user_email)) = p_email
            AND lower(trim(coalesce(i.forfait,''))) IN ('code','code-etudiant','code-classique')
            AND i.amount > 0 AND i.payment_date IS NOT NULL
            AND NOT (i.payment_method = 'admin' AND i.invoice_number ~* '^FACT-ADMIN-[0-9]{14}-'
                AND i.admin_operation_id IS NULL)
    )
$$;

CREATE OR REPLACE FUNCTION public.code_customer_has_driving_purchase(p_email text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.pack_purchase_orders o
        WHERE lower(trim(o.user_email)) = p_email AND o.status IN ('paid_pending_review','active')
            AND o.paid_at IS NOT NULL AND o.payment_reference IS NOT NULL
            AND o.amount_cents > 0 AND public.code_customer_is_driving_pack(o.pack_id)
    ) OR EXISTS (
        SELECT 1 FROM public.payments p
        WHERE lower(trim(coalesce(p.user_email,p.customer_email))) = p_email
            AND lower(coalesce(p.payment_status,'')) IN ('paid','completed','succeeded')
            AND coalesce(p.amount_eur,p.amount,0) > 0
            AND public.code_customer_is_driving_pack(p.pack_id)
    ) OR EXISTS (
        SELECT 1 FROM public.inscription_notifications n
        WHERE lower(trim(n.user_email)) = p_email
            AND n.status IN ('approved','accepted','confirmed') AND n.amount_paid > 0
            AND public.code_customer_is_driving_pack(n.pack)
    ) OR EXISTS (
        SELECT 1 FROM public.invoices i
        WHERE lower(trim(i.user_email)) = p_email AND i.amount > 0 AND i.payment_date IS NOT NULL
            AND public.code_customer_is_driving_pack(i.forfait)
            AND NOT (i.payment_method = 'admin' AND i.invoice_number ~* '^FACT-ADMIN-[0-9]{14}-'
                AND i.admin_operation_id IS NULL)
    )
$$;

CREATE OR REPLACE FUNCTION public.can_receive_code_customer_offer(p_email text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
    SELECT p_email = lower(trim(p_email))
        AND p_email ~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+\.[^[:space:]@,;<>]+$'
        AND p_email NOT LIKE '%.local'
        AND EXISTS (SELECT 1 FROM public.code_customer_offer_settings WHERE singleton AND enabled)
        AND EXISTS (
            SELECT 1 FROM public.code_customer_offer_preferences pref
            WHERE pref.email=p_email AND pref.opposed_at IS NULL
                AND pref.notice_version='code-customer-offers-v1-20261116'
                AND (pref.basis='consent' OR public.code_customer_has_paid_code(p_email))
        )
        AND EXISTS (
            SELECT 1 FROM public.users u
            WHERE lower(trim(u.email))=p_email AND u.is_admin IS NOT TRUE
                AND u.account_deleted_at IS NULL
                AND u.is_moniteur IS NOT TRUE AND u.is_instructor IS NOT TRUE
                AND lower(trim(coalesce(u.forfait,''))) IN ('code','code-etudiant','code-classique')
                AND NOT EXISTS (SELECT 1 FROM public.student_account_archives a WHERE a.user_id=u.id)
        )
        AND NOT EXISTS (SELECT 1 FROM public.users u WHERE lower(trim(u.email))=p_email
            AND (u.is_admin IS TRUE OR u.account_deleted_at IS NOT NULL))
        AND NOT EXISTS (SELECT 1 FROM public.instructors i WHERE lower(trim(i.email))=p_email)
        AND NOT EXISTS (SELECT 1 FROM public.staff_accounts s WHERE lower(trim(s.email))=p_email)
        AND NOT public.code_customer_has_driving_purchase(p_email)
        AND NOT EXISTS (SELECT 1 FROM public.prospect_offer_emails o WHERE o.email=p_email AND o.unsubscribed_at IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM public.prospect_followup_emails f WHERE f.email=p_email AND f.unsubscribed_at IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM public.partner_lead_email_opt_outs p WHERE p.email=p_email)
        AND NOT EXISTS (SELECT 1 FROM public.code_customer_offer_emails c WHERE c.email=p_email AND c.unsubscribed_at IS NOT NULL)
$$;

CREATE OR REPLACE FUNCTION public.record_code_customer_offer_preference(
    p_email text,p_basis text,p_notice_version text,p_actor text,p_opposed boolean DEFAULT false)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE address text := lower(trim(p_email));
BEGIN
    IF coalesce(address,'')='' OR p_basis NOT IN ('consent','similar_services')
        OR p_notice_version IS DISTINCT FROM 'code-customer-offers-v1-20261116'
        OR nullif(trim(p_actor),'') IS NULL OR p_opposed IS NULL THEN
        RAISE EXCEPTION 'INVALID_CUSTOMER_OFFER_PREFERENCE';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.users WHERE lower(trim(email))=address AND account_deleted_at IS NULL) THEN
        RETURN false;
    END IF;
    INSERT INTO public.code_customer_offer_preferences(email,basis,notice_version,actor,opposed_at)
    VALUES(address,p_basis,p_notice_version,lower(trim(p_actor)),CASE WHEN p_opposed THEN now() END)
    ON CONFLICT(email) DO UPDATE SET
        basis=excluded.basis,notice_version=excluded.notice_version,actor=excluded.actor,
        recorded_at=now(),opposed_at=coalesce(code_customer_offer_preferences.opposed_at,excluded.opposed_at);
    IF p_opposed THEN
        UPDATE public.code_customer_offer_emails SET status='cancelled',claim_token=NULL,claimed_at=NULL,payload=NULL,
            unsubscribed_at=coalesce(unsubscribed_at,now()) WHERE email=address;
    END IF;
    RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_registration_code_customer_offer_preference()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
    IF NEW.code_customer_offer_notice_version = 'code-customer-offers-v1-20261116'
        AND lower(trim(coalesce(NEW.pack,''))) IN ('code','code-etudiant','code-classique') THEN
        IF NEW.code_customer_offer_consent IS TRUE THEN
            PERFORM public.record_code_customer_offer_preference(
                NEW.user_email,'consent',NEW.code_customer_offer_notice_version,NEW.user_email,false
            );
        ELSIF TG_OP='UPDATE' AND NEW.code_customer_offer_consent IS FALSE
            AND OLD.code_customer_offer_consent IS TRUE
            AND OLD.code_customer_offer_notice_version='code-customer-offers-v1-20261116' THEN
            PERFORM public.record_code_customer_offer_preference(
                NEW.user_email,'consent',NEW.code_customer_offer_notice_version,NEW.user_email,true
            );
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS record_code_customer_offer_preference ON public.inscription_notifications;
CREATE TRIGGER record_code_customer_offer_preference
    AFTER INSERT OR UPDATE OF code_customer_offer_consent,code_customer_offer_notice_version
    ON public.inscription_notifications
    FOR EACH ROW EXECUTE FUNCTION public.record_registration_code_customer_offer_preference();

CREATE OR REPLACE FUNCTION public.sync_code_customer_offers()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='5s' AS $$
DECLARE affected integer;
BEGIN
    UPDATE public.code_customer_offer_emails c SET status='cancelled',claim_token=NULL,claimed_at=NULL,payload=NULL,
        last_error='NO_LONGER_ELIGIBLE'
    WHERE c.status IN ('pending','sending') AND NOT public.can_receive_code_customer_offer(c.email);
    INSERT INTO public.code_customer_offer_emails(email,prenom,nom,offer_category,offer_course_count)
    SELECT pref.email,left(coalesce(u.prenom,''),100),left(coalesce(u.nom,''),100),
        CASE WHEN u.transmission_type='auto' THEN 'automatique'
            WHEN u.transmission_type='manual' THEN 'manuelle' END,
        CASE WHEN u.transmission_type='auto' THEN 13
            WHEN u.transmission_type='manual' THEN 20 END
    FROM public.code_customer_offer_preferences pref
    JOIN public.users u ON lower(trim(u.email))=pref.email
    WHERE public.can_receive_code_customer_offer(pref.email)
    ON CONFLICT(email) DO NOTHING;
    GET DIAGNOSTICS affected=ROW_COUNT;
    RETURN affected;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_code_customer_offer(p_id uuid,p_token uuid,p_payload text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='5s' AS $$
DECLARE item public.code_customer_offer_emails; body jsonb;
BEGIN
    IF p_token IS NULL THEN RAISE EXCEPTION 'CLAIM_TOKEN_REQUIRED'; END IF;
    SELECT * INTO item FROM public.code_customer_offer_emails WHERE id=p_id FOR UPDATE;
    IF NOT FOUND OR item.status NOT IN ('pending','sending') OR item.next_attempt_at>now()
        OR (item.status='sending' AND item.claimed_at>now()-interval '2 minutes') THEN RETURN NULL; END IF;
    IF NOT public.can_receive_code_customer_offer(item.email) THEN
        UPDATE public.code_customer_offer_emails SET status='cancelled',claim_token=NULL,claimed_at=NULL,payload=NULL,
            last_error='NO_LONGER_ELIGIBLE' WHERE id=p_id;
        RETURN NULL;
    END IF;
    IF item.first_attempted_at <= now()-interval '23 hours' THEN
        UPDATE public.code_customer_offer_emails SET status='review',claim_token=NULL,claimed_at=NULL,
            last_error='DELIVERY_RESULT_REQUIRES_REVIEW' WHERE id=p_id;
        RETURN NULL;
    END IF;
    IF item.payload IS NULL THEN
        IF p_payload IS NULL OR octet_length(p_payload)>60000 THEN RAISE EXCEPTION 'INVALID_OFFER_PAYLOAD'; END IF;
        body := p_payload::jsonb;
        IF body->>'to' IS DISTINCT FROM item.email OR coalesce(body->>'subject','')=''
            OR coalesce(body->>'html','')='' OR coalesce(body->>'from','')='' THEN
            RAISE EXCEPTION 'INVALID_OFFER_PAYLOAD';
        END IF;
    END IF;
    UPDATE public.code_customer_offer_emails SET status='sending',payload=coalesce(payload,p_payload),
        claim_token=p_token,claimed_at=now(),first_attempted_at=coalesce(first_attempted_at,now()),attempts=attempts+1
    WHERE id=p_id RETURNING * INTO item;
    RETURN jsonb_build_object('payload',item.payload,'send_number',item.send_number);
END;
$$;

CREATE OR REPLACE FUNCTION public.check_code_customer_offer(p_id uuid,p_token uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
    SELECT EXISTS (SELECT 1 FROM public.code_customer_offer_emails c WHERE c.id=p_id AND c.claim_token=p_token
        AND c.status='sending' AND c.claimed_at>now()-interval '2 minutes' AND public.can_receive_code_customer_offer(c.email))
$$;

CREATE OR REPLACE FUNCTION public.finish_code_customer_offer(p_id uuid,p_token uuid,p_result text,p_provider text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='5s' AS $$
DECLARE affected integer; cadence integer;
BEGIN
    IF p_result NOT IN ('sent','pending','cancelled') OR p_result IS NULL
        OR (p_result='sent' AND nullif(trim(p_provider),'') IS NULL) THEN
        RAISE EXCEPTION 'INVALID_OFFER_RESULT';
    END IF;
    SELECT interval_days INTO cadence FROM public.code_customer_offer_settings WHERE singleton;
    UPDATE public.code_customer_offer_emails SET
        status=CASE WHEN p_result='cancelled' OR NOT public.can_receive_code_customer_offer(email)
            THEN 'cancelled' ELSE 'pending' END,
        claim_token=NULL,claimed_at=NULL,
        payload=CASE WHEN p_result IN ('sent','cancelled') THEN NULL ELSE payload END,
        last_sent_at=CASE WHEN p_result='sent' THEN now() ELSE last_sent_at END,
        provider_id=CASE WHEN p_result='sent' THEN left(p_provider,200) ELSE provider_id END,
        send_number=CASE WHEN p_result='sent' THEN send_number+1 ELSE send_number END,
        first_attempted_at=CASE WHEN p_result='sent' THEN NULL ELSE first_attempted_at END,
        attempts=CASE WHEN p_result='sent' THEN 0 ELSE attempts END,
        next_attempt_at=CASE WHEN p_result='sent' THEN now()+make_interval(days=>cadence)
            WHEN p_result='pending' THEN now()+least(attempts,12)*interval '5 minutes' ELSE next_attempt_at END,
        last_error=CASE WHEN p_result='pending' THEN 'OFFER_DELIVERY_FAILED' ELSE NULL END
    WHERE id=p_id AND status='sending' AND claim_token=p_token;
    GET DIAGNOSTICS affected=ROW_COUNT;
    RETURN affected=1;
END;
$$;

CREATE OR REPLACE FUNCTION public.unsubscribe_code_customer_offer(p_token text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='5s' AS $$
DECLARE address text;
BEGIN
    IF p_token IS NULL OR p_token !~ '^[a-f0-9]{32}$' THEN RETURN true; END IF;
    SELECT email INTO address FROM public.code_customer_offer_emails WHERE unsubscribe_token=p_token;
    IF address IS NULL THEN RETURN true; END IF;
    UPDATE public.code_customer_offer_preferences SET opposed_at=coalesce(opposed_at,now()) WHERE email=address;
    UPDATE public.code_customer_offer_emails SET unsubscribed_at=coalesce(unsubscribed_at,now()),status='cancelled',
        claim_token=NULL,claimed_at=NULL,payload=NULL WHERE email=address;
    RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.code_customer_is_driving_pack(text),public.code_customer_has_paid_code(text),
    public.code_customer_has_driving_purchase(text),public.can_receive_code_customer_offer(text),
    public.record_code_customer_offer_preference(text,text,text,text,boolean),public.sync_code_customer_offers(),
    public.claim_code_customer_offer(uuid,uuid,text),public.check_code_customer_offer(uuid,uuid),
    public.finish_code_customer_offer(uuid,uuid,text,text),public.unsubscribe_code_customer_offer(text)
    FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.record_registration_code_customer_offer_preference()
    FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.record_code_customer_offer_preference(text,text,text,text,boolean),
    public.sync_code_customer_offers(),public.claim_code_customer_offer(uuid,uuid,text),
    public.check_code_customer_offer(uuid,uuid),public.finish_code_customer_offer(uuid,uuid,text,text),
    public.unsubscribe_code_customer_offer(text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
