BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.agency_cash_installments (
    id uuid PRIMARY KEY,
    student_id bigint NOT NULL REFERENCES public.users(id),
    student_email text NOT NULL CHECK (student_email = lower(btrim(student_email)) AND student_email <> ''),
    notification_id uuid NOT NULL UNIQUE REFERENCES public.inscription_notifications(id),
    pack_id text NOT NULL,
    pack_label text NOT NULL,
    total_cents integer NOT NULL CHECK (total_cents > 0),
    first_amount_cents integer NOT NULL CHECK (first_amount_cents > 0 AND first_amount_cents < total_cents),
    first_paid_on date NOT NULL,
    first_invoice_id uuid NOT NULL UNIQUE REFERENCES public.invoices(id),
    first_payment_id uuid NOT NULL UNIQUE REFERENCES public.payments(id),
    first_recorded_by text NOT NULL,
    second_amount_cents integer GENERATED ALWAYS AS (total_cents - first_amount_cents) STORED,
    second_due_on date NOT NULL CHECK (second_due_on = (first_paid_on + interval '1 month')::date),
    second_paid_on date CHECK (second_paid_on >= first_paid_on),
    second_invoice_id uuid UNIQUE REFERENCES public.invoices(id),
    second_payment_id uuid UNIQUE REFERENCES public.payments(id),
    second_request_id uuid UNIQUE,
    second_recorded_by text,
    second_recorded_at timestamptz,
    status text NOT NULL DEFAULT 'open',
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((status = 'open' AND second_paid_on IS NULL AND second_invoice_id IS NULL
             AND second_payment_id IS NULL AND second_request_id IS NULL AND second_recorded_by IS NULL AND second_recorded_at IS NULL)
        OR (status = 'paid' AND second_paid_on IS NOT NULL AND second_invoice_id IS NOT NULL
             AND second_payment_id IS NOT NULL AND second_request_id IS NOT NULL AND second_recorded_by IS NOT NULL AND second_recorded_at IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS agency_cash_installments_open_student_idx
ON public.agency_cash_installments(student_id) WHERE status = 'open';
ALTER TABLE public.agency_cash_installments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.agency_cash_installments FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.agency_cash_installments TO service_role;

-- A separate invoice and linked payment represent each cash receipt. The
-- second receipt has no newly purchased lessons and never generates revenue
-- or proof of payment until an administrator confirms its collection.
CREATE OR REPLACE FUNCTION public.record_agency_cash_installment_receipt(
    p_plan_id uuid, p_number integer, p_email text, p_student_name text,
    p_pack_id text, p_pack_label text, p_transmission text, p_courses integer,
    p_total_cents integer, p_amount_cents integer, p_paid_on date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $receipt$
DECLARE
    v_invoice public.invoices%ROWTYPE;
    v_payment_id uuid;
    v_paid_at timestamptz := p_paid_on::timestamp AT TIME ZONE 'Europe/Paris';
    v_invoice_number text := 'FACT-CASH-' || replace(p_plan_id::text, '-', '') || '-' || p_number;
    v_description text := p_pack_label || ' — règlement en espèces ' || p_number || '/2';
BEGIN
    INSERT INTO public.invoices(invoice_number, user_email, student_name, amount, payment_method,
        description, forfait, hours_purchased, payment_date, lesson_unit_minutes,
        invoice_kind, pack_total_courses)
    VALUES(v_invoice_number, p_email, p_student_name, p_amount_cents / 100.0, 'cash',
        v_description, p_pack_id, CASE WHEN p_number=1 THEN p_courses ELSE 0 END, v_paid_at, 45,
        'agency_cash_installment_' || p_number, CASE WHEN p_number=1 THEN p_courses ELSE NULL END)
    RETURNING * INTO v_invoice;

    INSERT INTO public.payments(amount_eur, currency, pack_id, pack_label, customer_email, user_email,
        amount, payment_method, payment_status, payment_id, user_name, installments_count,
        hours_purchased, transmission_type, lesson_unit_minutes, created_at, metadata)
    VALUES(p_amount_cents / 100.0, 'eur', p_pack_id, p_pack_label, p_email, p_email,
        p_amount_cents / 100.0, 'cash', 'paid', 'cash:installment:' || p_plan_id || ':' || p_number, p_student_name, 2,
        CASE WHEN p_number=1 THEN p_courses ELSE 0 END, p_transmission, 45, v_paid_at,
        jsonb_build_object('source', CASE WHEN p_number=1 THEN 'registration' ELSE 'agency_cash_installment' END,
            'invoice_id', v_invoice.id, 'invoice_number', v_invoice_number, 'agency_cash_installment_id', p_plan_id,
            'installment_number', p_number, 'installment_plan_total_cents', p_total_cents))
    RETURNING id INTO v_payment_id;
    RETURN jsonb_build_object('invoice', to_jsonb(v_invoice), 'payment_id', v_payment_id);
END;
$receipt$;

CREATE OR REPLACE FUNCTION public.create_agency_cash_installment_registration(
    p_profile jsonb, p_password_hash text, p_request_id uuid, p_first_amount_cents integer,
    p_first_paid_on date, p_actor text, p_include_code_access boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $create_plan$
DECLARE
    v_email text := lower(btrim(p_profile->>'email'));
    v_actor text := lower(btrim(p_actor));
    v_today date := (statement_timestamp() AT TIME ZONE 'Europe/Paris')::date;
    v_total_cents integer;
    v_courses integer;
    v_result jsonb;
    v_receipt jsonb;
    v_plan public.agency_cash_installments%ROWTYPE;
    v_student_id bigint;
    v_notification_id uuid;
    v_name text := btrim(concat_ws(' ', p_profile->>'prenom', p_profile->>'nom'));
    v_pack_label text := coalesce(nullif(btrim(p_profile->>'pack_label'), ''), p_profile->>'pack');
BEGIN
    IF p_request_id IS NULL OR coalesce(v_actor,'')='' OR coalesce(v_email,'')=''
        OR coalesce(p_profile->>'pack','')='' OR coalesce(v_name,'')=''
        OR p_profile->>'lesson_unit_minutes' IS DISTINCT FROM '45'
        OR jsonb_typeof(p_profile->'contract_purchase_snapshot') IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'INVALID_CASH_INSTALLMENT';
    END IF;
    v_total_cents := (p_profile->'contract_purchase_snapshot'->>'total_due_cents')::integer;
    v_courses := (p_profile->>'hours_purchased')::integer;
    IF v_total_cents IS NULL OR v_total_cents <= 0 OR p_first_amount_cents IS NULL
        OR p_first_amount_cents <= 0 OR p_first_amount_cents >= v_total_cents OR v_courses IS NULL OR v_courses < 0
        OR p_profile->'contract_purchase_snapshot'->>'pack_id' IS DISTINCT FROM p_profile->>'pack'
        OR p_profile->'contract_purchase_snapshot'->>'hours_purchased' IS DISTINCT FROM p_profile->>'hours_purchased'
        OR p_profile->'contract_purchase_snapshot'->>'transmission_type' IS DISTINCT FROM p_profile->>'transmission_type'
        OR p_profile->'contract_purchase_snapshot'->>'lesson_unit_minutes' IS DISTINCT FROM '45'
        OR (p_profile->'contract_purchase_snapshot'->>'base_amount_cents')::integer IS DISTINCT FROM v_total_cents
        OR p_profile->'contract_purchase_snapshot'->>'installment_fee_cents' IS DISTINCT FROM '0' THEN
        RAISE EXCEPTION 'INVALID_CASH_INSTALLMENT';
    END IF;
    IF p_first_paid_on IS NULL OR NOT isfinite(p_first_paid_on) OR p_first_paid_on > v_today THEN RAISE EXCEPTION 'INVALID_CASH_PAYMENT_DATE'; END IF;

    PERFORM pg_advisory_xact_lock(20260908,1);
    SELECT * INTO v_plan FROM public.agency_cash_installments WHERE id=p_request_id FOR UPDATE;
    IF FOUND THEN
        IF v_plan.student_email IS DISTINCT FROM v_email OR v_plan.pack_id IS DISTINCT FROM p_profile->>'pack'
            OR v_plan.total_cents IS DISTINCT FROM v_total_cents OR v_plan.first_amount_cents IS DISTINCT FROM p_first_amount_cents
            OR v_plan.first_paid_on IS DISTINCT FROM p_first_paid_on OR v_plan.first_recorded_by IS DISTINCT FROM v_actor THEN
            RAISE EXCEPTION 'CASH_INSTALLMENT_REQUEST_REUSED';
        END IF;
        RETURN jsonb_build_object('ok', true, 'duplicate', true, 'cash_installment', to_jsonb(v_plan),
            'result', jsonb_build_object('ok',true,'user_id',v_plan.student_id,'notification_id',v_plan.notification_id),
            'invoice', (SELECT to_jsonb(i) FROM public.invoices i WHERE i.id=v_plan.first_invoice_id));
    END IF;

    v_result := public.create_registration_account(p_profile || jsonb_build_object('email',v_email,'payment_method','cash_installment'), p_password_hash, false);
    v_student_id := (v_result->>'user_id')::bigint;
    v_notification_id := (v_result->>'notification_id')::uuid;
    IF v_result->'ok' IS DISTINCT FROM 'true'::jsonb OR v_student_id IS NULL OR v_notification_id IS NULL THEN
        RAISE EXCEPTION 'CASH_INSTALLMENT_REGISTRATION_FAILED';
    END IF;

    UPDATE public.inscription_notifications
    SET status='approved', code_obtained=coalesce((p_profile->>'code_obtained')::boolean,false),
        amount_paid=p_first_amount_cents / 100.0,
        admin_reviewed_at=now(), admin_reviewed_by=v_actor, decision_at=now(), decision_by=v_actor,
        rejection_message=NULL, contract_student_details=coalesce(p_profile->'contract_student_details','{}'::jsonb),
        contract_purchase_snapshot=p_profile->'contract_purchase_snapshot',
        discovery_source=p_profile->>'discovery_source', discovery_source_detail=p_profile->>'discovery_source_detail'
    WHERE id=v_notification_id AND lower(user_email)=v_email;
    IF NOT FOUND THEN RAISE EXCEPTION 'CASH_INSTALLMENT_REGISTRATION_FAILED'; END IF;

    v_receipt := public.record_agency_cash_installment_receipt(p_request_id,1,v_email,v_name,
        p_profile->>'pack',v_pack_label,p_profile->>'transmission_type',v_courses,
        v_total_cents,p_first_amount_cents,p_first_paid_on);
    INSERT INTO public.agency_cash_installments(id,student_id,student_email,notification_id,
        pack_id,pack_label,total_cents,first_amount_cents,first_paid_on,first_invoice_id,first_payment_id,first_recorded_by,second_due_on)
    VALUES(p_request_id,v_student_id,v_email,v_notification_id,p_profile->>'pack',v_pack_label,
        v_total_cents,p_first_amount_cents,p_first_paid_on,(v_receipt->'invoice'->>'id')::uuid,
        (v_receipt->>'payment_id')::uuid,v_actor,(p_first_paid_on + interval '1 month')::date)
    RETURNING * INTO v_plan;

    IF p_include_code_access IS TRUE AND coalesce((p_profile->>'code_obtained')::boolean,false) IS FALSE THEN
        INSERT INTO public.student_code_access(student_email,student_name,status,source,
            source_notification_id,source_pack,amount_paid,payment_verified_at,expires_at)
        VALUES(v_email,v_name,'pending','manual_cash',v_notification_id::text,v_plan.pack_id,
            p_first_amount_cents / 100.0,now(),now() + interval '1 year')
        ON CONFLICT (student_email) DO NOTHING;
    END IF;

    RETURN jsonb_build_object('ok',true,'duplicate',false,'result',v_result,
        'cash_installment',to_jsonb(v_plan),'invoice',v_receipt->'invoice');
END;
$create_plan$;

CREATE OR REPLACE FUNCTION public.record_agency_cash_second_installment(
    p_plan_id uuid, p_request_id uuid, p_amount_cents integer, p_paid_on date, p_actor text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $collect$
DECLARE
    v_actor text := lower(btrim(p_actor));
    v_today date := (statement_timestamp() AT TIME ZONE 'Europe/Paris')::date;
    v_plan public.agency_cash_installments%ROWTYPE;
    v_student public.users%ROWTYPE;
    v_first public.payments%ROWTYPE;
    v_receipt jsonb;
BEGIN
    IF p_plan_id IS NULL OR p_request_id IS NULL OR coalesce(v_actor,'')='' OR p_amount_cents IS NULL THEN
        RAISE EXCEPTION 'INVALID_CASH_INSTALLMENT';
    END IF;
    IF p_paid_on IS NULL OR NOT isfinite(p_paid_on) OR p_paid_on > v_today THEN RAISE EXCEPTION 'INVALID_CASH_PAYMENT_DATE'; END IF;
    PERFORM pg_advisory_xact_lock(20260908,1);
    SELECT * INTO v_plan FROM public.agency_cash_installments WHERE id=p_plan_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'CASH_INSTALLMENT_NOT_FOUND'; END IF;
    IF v_plan.second_request_id = p_request_id THEN
        IF v_plan.second_paid_on IS DISTINCT FROM p_paid_on OR v_plan.second_amount_cents IS DISTINCT FROM p_amount_cents
            OR v_plan.second_recorded_by IS DISTINCT FROM v_actor THEN RAISE EXCEPTION 'CASH_INSTALLMENT_REQUEST_REUSED'; END IF;
        RETURN jsonb_build_object('ok',true,'duplicate',true,'plan',to_jsonb(v_plan),
            'invoice',(SELECT to_jsonb(i) FROM public.invoices i WHERE i.id=v_plan.second_invoice_id));
    END IF;
    IF EXISTS(SELECT 1 FROM public.agency_cash_installments WHERE second_request_id=p_request_id) THEN
        RAISE EXCEPTION 'CASH_INSTALLMENT_REQUEST_REUSED';
    END IF;
    IF v_plan.status='paid' THEN RAISE EXCEPTION 'CASH_INSTALLMENT_ALREADY_PAID'; END IF;
    IF p_amount_cents <> v_plan.second_amount_cents THEN RAISE EXCEPTION 'CASH_INSTALLMENT_AMOUNT_MISMATCH'; END IF;
    IF p_paid_on < v_plan.first_paid_on THEN RAISE EXCEPTION 'INVALID_CASH_PAYMENT_DATE'; END IF;

    SELECT * INTO STRICT v_student FROM public.users WHERE id=v_plan.student_id FOR UPDATE;
    SELECT * INTO STRICT v_first FROM public.payments WHERE id=v_plan.first_payment_id;
    v_receipt := public.record_agency_cash_installment_receipt(v_plan.id,2,lower(btrim(v_student.email)),
        btrim(concat_ws(' ',v_student.prenom,v_student.nom)),v_plan.pack_id,v_plan.pack_label,v_first.transmission_type,
        v_first.hours_purchased,v_plan.total_cents,p_amount_cents,p_paid_on);
    UPDATE public.inscription_notifications SET amount_paid=v_plan.total_cents / 100.0
    WHERE id=v_plan.notification_id AND payment_method='cash_installment';
    IF NOT FOUND THEN RAISE EXCEPTION 'CASH_INSTALLMENT_REGISTRATION_FAILED'; END IF;
    UPDATE public.agency_cash_installments
    SET status='paid', second_paid_on=p_paid_on, second_invoice_id=(v_receipt->'invoice'->>'id')::uuid,
        second_payment_id=(v_receipt->>'payment_id')::uuid, second_request_id=p_request_id,
        second_recorded_by=v_actor, second_recorded_at=now()
    WHERE id=p_plan_id RETURNING * INTO v_plan;
    RETURN jsonb_build_object('ok',true,'duplicate',false,'plan',to_jsonb(v_plan),'invoice',v_receipt->'invoice');
END;
$collect$;

REVOKE ALL ON FUNCTION public.record_agency_cash_installment_receipt(uuid,integer,text,text,text,text,text,integer,integer,integer,date)
FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.create_agency_cash_installment_registration(jsonb,text,uuid,integer,date,text,boolean),
    public.record_agency_cash_second_installment(uuid,uuid,integer,date,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_agency_cash_installment_registration(jsonb,text,uuid,integer,date,text,boolean),
    public.record_agency_cash_second_installment(uuid,uuid,integer,date,text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
