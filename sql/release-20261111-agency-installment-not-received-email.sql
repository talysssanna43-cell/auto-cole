BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.agency_installment_not_received_emails (
    plan_id uuid PRIMARY KEY REFERENCES public.agency_cash_installments(id) ON DELETE CASCADE,
    status text NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending','sending','sent','skipped','needs_review')),
    available_at timestamptz NOT NULL DEFAULT now(),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts>=0),
    claim_token uuid,
    lease_until timestamptz,
    first_attempt_at timestamptz,
    recipient_email text,
    frozen_payload text CHECK (octet_length(frozen_payload)<=16000),
    sent_at timestamptz,
    provider_id text,
    last_error text,
    CHECK ((status='sending' AND claim_token IS NOT NULL AND lease_until IS NOT NULL)
        OR (status<>'sending' AND claim_token IS NULL AND lease_until IS NULL)),
    CHECK (status<>'sent' OR (sent_at IS NOT NULL AND provider_id IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS agency_installment_not_received_emails_due_idx
    ON public.agency_installment_not_received_emails(available_at,plan_id)
    WHERE status IN ('pending','sending');
ALTER TABLE public.agency_installment_not_received_emails ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.agency_installment_not_received_emails FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.enqueue_agency_installment_not_received_email()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $enqueue$
BEGIN
    INSERT INTO public.agency_installment_not_received_emails(plan_id) VALUES (NEW.id)
    ON CONFLICT (plan_id) DO NOTHING;
    RETURN NEW;
END;
$enqueue$;

REVOKE ALL ON FUNCTION public.enqueue_agency_installment_not_received_email() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS enqueue_agency_installment_not_received_email ON public.agency_cash_installments;
CREATE TRIGGER enqueue_agency_installment_not_received_email
AFTER UPDATE OF second_not_received_at ON public.agency_cash_installments
FOR EACH ROW
WHEN (OLD.second_not_received_at IS NULL AND NEW.second_not_received_at IS NOT NULL
    AND NEW.payment_method IN ('cheque','virement') AND NEW.status='open' AND NEW.second_paid_on IS NULL)
EXECUTE FUNCTION public.enqueue_agency_installment_not_received_email();

-- This projection is also used at send time. An email change before a first
-- attempt can be retried; a changed recipient after an attempt needs review.
CREATE OR REPLACE FUNCTION public.agency_installment_not_received_email_context(p_id uuid)
RETURNS TABLE(student_email text,student_name text,payment_method text,second_amount_cents integer)
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $context$
    SELECT lower(btrim(student.email)), btrim(concat_ws(' ',student.prenom,student.nom)),
        plan.payment_method,plan.second_amount_cents
    FROM public.agency_cash_installments AS plan
    JOIN public.users AS student ON student.id=plan.student_id
    WHERE plan.id=p_id AND plan.payment_method IN ('cheque','virement') AND plan.status='open'
      AND plan.second_paid_on IS NULL AND plan.second_not_received_at IS NOT NULL
      AND coalesce(student.email,'') ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
      AND to_jsonb(student)->>'account_deleted_at' IS NULL
      AND to_jsonb(student)->>'is_active' IS DISTINCT FROM 'false';
$context$;
REVOKE ALL ON FUNCTION public.agency_installment_not_received_email_context(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.claim_agency_installment_not_received_emails(p_limit integer DEFAULT 5)
RETURNS TABLE(id uuid,claim_token uuid,student_email text,student_name text,payment_method text,
    second_amount_cents integer,attempts integer,frozen_payload text,first_attempt_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $claim$
DECLARE
    v_job public.agency_installment_not_received_emails%ROWTYPE;
    v_context record;
    v_now timestamptz:=clock_timestamp();
BEGIN
    FOR v_job IN
        SELECT q.* FROM public.agency_installment_not_received_emails q
        WHERE (q.status='pending' AND q.available_at<=v_now)
            OR (q.status='sending' AND q.lease_until<=v_now)
        ORDER BY q.available_at,q.plan_id
        LIMIT greatest(1,least(coalesce(p_limit,5),20))
        FOR UPDATE OF q SKIP LOCKED
    LOOP
        SELECT * INTO v_context FROM public.agency_installment_not_received_email_context(v_job.plan_id);
        IF NOT FOUND THEN
            UPDATE public.agency_installment_not_received_emails
            SET status=CASE WHEN v_job.first_attempt_at IS NULL THEN 'skipped' ELSE 'needs_review' END,
                claim_token=NULL,lease_until=NULL,last_error='NO_LONGER_ELIGIBLE'
            WHERE plan_id=v_job.plan_id;
            CONTINUE;
        END IF;
        IF v_job.attempts>=8 OR v_job.first_attempt_at<=v_now-interval '23 hours'
            OR (v_job.first_attempt_at IS NOT NULL AND v_job.recipient_email IS DISTINCT FROM v_context.student_email) THEN
            UPDATE public.agency_installment_not_received_emails
            SET status='needs_review',claim_token=NULL,lease_until=NULL,last_error='DELIVERY_REVIEW_REQUIRED'
            WHERE plan_id=v_job.plan_id;
            CONTINUE;
        END IF;
        UPDATE public.agency_installment_not_received_emails AS q
        SET status='sending',claim_token=gen_random_uuid(),lease_until=v_now+interval '10 minutes',attempts=q.attempts+1
        WHERE q.plan_id=v_job.plan_id RETURNING q.* INTO v_job;
        id:=v_job.plan_id;
        claim_token:=v_job.claim_token;
        student_email:=v_context.student_email;
        student_name:=v_context.student_name;
        payment_method:=v_context.payment_method;
        second_amount_cents:=v_context.second_amount_cents;
        attempts:=v_job.attempts;
        frozen_payload:=v_job.frozen_payload;
        first_attempt_at:=v_job.first_attempt_at;
        RETURN NEXT;
    END LOOP;
END;
$claim$;

CREATE OR REPLACE FUNCTION public.prepare_agency_installment_not_received_email(p_id uuid,p_claim_token uuid,p_payload text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $prepare$
DECLARE
    v_job public.agency_installment_not_received_emails%ROWTYPE;
    v_context record;
    v_now timestamptz;
    v_payload jsonb;
    v_recipient text;
BEGIN
    -- Settlement and the final eligibility check observe the same planning lock.
    PERFORM pg_advisory_xact_lock(20260908,1);
    v_now:=clock_timestamp();
    SELECT * INTO v_job FROM public.agency_installment_not_received_emails
    WHERE plan_id=p_id AND status='sending' AND claim_token=p_claim_token AND lease_until>v_now FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('status','lease_lost'); END IF;

    SELECT * INTO v_context FROM public.agency_installment_not_received_email_context(p_id);
    IF NOT FOUND THEN
        UPDATE public.agency_installment_not_received_emails
        SET status=CASE WHEN v_job.first_attempt_at IS NULL THEN 'skipped' ELSE 'needs_review' END,
            claim_token=NULL,lease_until=NULL,last_error='NO_LONGER_ELIGIBLE'
        WHERE plan_id=p_id RETURNING * INTO v_job;
        RETURN jsonb_build_object('status',v_job.status);
    END IF;
    IF v_job.first_attempt_at<=v_now-interval '23 hours'
        OR (v_job.first_attempt_at IS NOT NULL AND v_job.recipient_email IS DISTINCT FROM v_context.student_email) THEN
        UPDATE public.agency_installment_not_received_emails
        SET status='needs_review',claim_token=NULL,lease_until=NULL,last_error='DELIVERY_REVIEW_REQUIRED' WHERE plan_id=p_id;
        RETURN jsonb_build_object('status','needs_review');
    END IF;
    IF v_job.frozen_payload IS NULL THEN
        IF p_payload IS NULL OR octet_length(p_payload) NOT BETWEEN 2 AND 16000 THEN
            RAISE EXCEPTION 'INVALID_AGENCY_INSTALLMENT_EMAIL_PAYLOAD';
        END IF;
        v_payload:=p_payload::jsonb;
        IF jsonb_typeof(v_payload->'to')='string' THEN
            v_recipient:=v_payload->>'to';
        ELSIF jsonb_typeof(v_payload->'to')='array' AND jsonb_array_length(v_payload->'to')=1 THEN
            v_recipient:=v_payload->'to'->>0;
        END IF;
        IF lower(btrim(v_recipient)) IS DISTINCT FROM v_context.student_email THEN
            UPDATE public.agency_installment_not_received_emails
            SET status='pending',claim_token=NULL,lease_until=NULL,available_at=v_now,last_error='RECIPIENT_CHANGED'
            WHERE plan_id=p_id;
            RETURN jsonb_build_object('status','retry');
        END IF;
        UPDATE public.agency_installment_not_received_emails
        SET frozen_payload=p_payload,first_attempt_at=v_now,recipient_email=v_context.student_email
        WHERE plan_id=p_id RETURNING * INTO v_job;
    END IF;
    RETURN jsonb_build_object('status','ready','payload',v_job.frozen_payload);
END;
$prepare$;

CREATE OR REPLACE FUNCTION public.finish_agency_installment_not_received_email(
    p_id uuid,p_claim_token uuid,p_status text,p_provider_id text,p_error text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $finish$
DECLARE
    v_count integer;
    v_now timestamptz:=clock_timestamp();
BEGIN
    IF p_status IS NULL OR p_status NOT IN ('sent','retry','needs_review','skipped')
        OR (p_status='sent' AND length(btrim(coalesce(p_provider_id,''))) NOT BETWEEN 1 AND 200) THEN
        RAISE EXCEPTION 'INVALID_AGENCY_INSTALLMENT_EMAIL_RESULT';
    END IF;
    UPDATE public.agency_installment_not_received_emails
    SET status=CASE WHEN p_status='retry' AND attempts<8
                AND (first_attempt_at IS NULL OR first_attempt_at>v_now-interval '23 hours') THEN 'pending'
            WHEN p_status='retry' THEN 'needs_review' ELSE p_status END,
        claim_token=NULL,lease_until=NULL,
        available_at=v_now + make_interval(mins=>least(60,(1<<least(attempts,6)))),
        sent_at=CASE WHEN p_status='sent' THEN v_now END,
        provider_id=CASE WHEN p_status='sent' THEN btrim(p_provider_id) END,
        frozen_payload=CASE WHEN p_status='sent' THEN NULL ELSE frozen_payload END,
        last_error=CASE WHEN p_status='sent' THEN NULL
            WHEN p_error ~ '^[A-Z0-9_:-]{1,100}$' THEN p_error ELSE 'DELIVERY_UNAVAILABLE' END
    WHERE plan_id=p_id AND status='sending' AND claim_token=p_claim_token
        AND (p_status<>'sent' OR first_attempt_at IS NOT NULL);
    GET DIAGNOSTICS v_count=ROW_COUNT;
    RETURN v_count=1;
END;
$finish$;

REVOKE ALL ON FUNCTION public.claim_agency_installment_not_received_emails(integer),
    public.prepare_agency_installment_not_received_email(uuid,uuid,text),
    public.finish_agency_installment_not_received_email(uuid,uuid,text,text,text)
FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_agency_installment_not_received_emails(integer),
    public.prepare_agency_installment_not_received_email(uuid,uuid,text),
    public.finish_agency_installment_not_received_email(uuid,uuid,text,text,text) TO service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
