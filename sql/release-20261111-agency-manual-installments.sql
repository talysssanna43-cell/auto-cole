BEGIN;
SET LOCAL lock_timeout = '5s';
SELECT pg_advisory_xact_lock(20260908,1);

ALTER TABLE public.agency_cash_installments
    ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT 'cash'
        CHECK (payment_method IN ('cash','cheque','virement')),
    ADD COLUMN IF NOT EXISTS second_not_received_at timestamptz,
    ADD COLUMN IF NOT EXISTS second_not_received_by text;

DO $constraints$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conrelid='public.agency_cash_installments'::regclass
            AND conname='agency_installments_missing_second_receipt'
    ) THEN
        ALTER TABLE public.agency_cash_installments ADD CONSTRAINT agency_installments_missing_second_receipt
        CHECK ((second_not_received_at IS NULL AND second_not_received_by IS NULL)
            OR (second_not_received_at IS NOT NULL AND coalesce(second_not_received_by,'')<>''
                AND payment_method IN ('cheque','virement') AND status='open'));
    END IF;
END;
$constraints$;

CREATE OR REPLACE FUNCTION public.record_agency_cash_installment_receipt(
    p_plan_id uuid, p_number integer, p_email text, p_student_name text,
    p_pack_id text, p_pack_label text, p_transmission text, p_courses integer,
    p_total_cents integer, p_amount_cents integer, p_paid_on date,
    p_payment_method text, p_receipt_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $receipt$
DECLARE
    v_invoice public.invoices%ROWTYPE;
    v_payment_id uuid;
    v_paid_at timestamptz := p_paid_on::timestamp AT TIME ZONE 'Europe/Paris';
    v_invoice_number text := CASE WHEN p_payment_method='cash' THEN 'FACT-CASH-' ELSE 'FACT-AGENCE-' END
        || replace(p_plan_id::text, '-', '') || '-' || p_number;
    v_method_label text := CASE p_payment_method
        WHEN 'cash' THEN 'en espèces' WHEN 'cheque' THEN 'par chèque' WHEN 'virement' THEN 'par virement' END;
    v_description text := p_pack_label || ' — règlement ' || v_method_label || ' ' || p_number || '/2';
    v_reference text := nullif(btrim(p_receipt_reference),'');
BEGIN
    IF p_payment_method IS NULL OR p_payment_method NOT IN ('cash','cheque','virement')
        OR (p_payment_method <> 'cash' AND length(coalesce(v_reference,'')) NOT BETWEEN 3 AND 200) THEN
        RAISE EXCEPTION 'INVALID_AGENCY_PAYMENT_REFERENCE';
    END IF;
    INSERT INTO public.invoices(invoice_number, user_email, student_name, amount, payment_method,
        description, forfait, hours_purchased, payment_date, lesson_unit_minutes,
        invoice_kind, pack_total_courses)
    VALUES(v_invoice_number, p_email, p_student_name, p_amount_cents / 100.0, p_payment_method,
        v_description, p_pack_id, CASE WHEN p_number=1 THEN p_courses ELSE 0 END, v_paid_at, 45,
        'agency_cash_installment_' || p_number, CASE WHEN p_number=1 THEN p_courses ELSE NULL END)
    RETURNING * INTO v_invoice;

    INSERT INTO public.payments(amount_eur, currency, pack_id, pack_label, customer_email, user_email,
        amount, payment_method, payment_status, payment_id, user_name, installments_count,
        hours_purchased, transmission_type, lesson_unit_minutes, created_at, metadata)
    VALUES(p_amount_cents / 100.0, 'eur', p_pack_id, p_pack_label, p_email, p_email,
        p_amount_cents / 100.0, p_payment_method, 'paid',
        p_payment_method || ':installment:' || p_plan_id || ':' || p_number, p_student_name, 2,
        CASE WHEN p_number=1 THEN p_courses ELSE 0 END, p_transmission, 45, v_paid_at,
        jsonb_build_object('source', CASE WHEN p_number=1 THEN 'registration' ELSE 'agency_cash_installment' END,
            'invoice_id', v_invoice.id, 'invoice_number', v_invoice_number, 'agency_cash_installment_id', p_plan_id,
            'installment_number', p_number, 'installment_plan_total_cents', p_total_cents)
        || CASE WHEN v_reference IS NOT NULL THEN jsonb_build_object('receipt',v_reference) ELSE '{}'::jsonb END)
    RETURNING id INTO v_payment_id;
    RETURN jsonb_build_object('invoice', to_jsonb(v_invoice), 'payment_id', v_payment_id);
END;
$receipt$;
REVOKE ALL ON FUNCTION public.record_agency_cash_installment_receipt(
    uuid,integer,text,text,text,text,text,integer,integer,integer,date,text,text)
    FROM PUBLIC, anon, authenticated, service_role;

-- Keep the prior cash-only signup callable during a staggered rollout.
-- The manual-payment overload uses the exact same signup and pricing checks.
DO $extend_registration$
DECLARE
    routine regprocedure := 'public.create_agency_cash_installment_registration(jsonb,text,uuid,integer,date,text,boolean)'::regprocedure;
    source text;
    definition text;
    amended text;
    patch record;
BEGIN
    SELECT prosrc,pg_get_functiondef(oid) INTO source,definition FROM pg_proc WHERE oid=routine;
    IF strpos(source,'-- AGENCY_MANUAL_REGISTRATION_RETRY_GUARD')>0 THEN RETURN; END IF;
    amended:=source;
    FOR patch IN SELECT * FROM (VALUES
        ($old$v_pack_label text := coalesce(nullif(btrim(p_profile->>'pack_label'), ''), p_profile->>'pack');$old$,
         $new$v_pack_label text := coalesce(nullif(btrim(p_profile->>'pack_label'), ''), p_profile->>'pack');
    v_reference text := btrim(p_payment_reference);$new$),
        ($old$IF p_request_id IS NULL OR coalesce(v_actor,'')='' OR coalesce(v_email,'')=''$old$,
         $new$IF p_payment_method IS NULL OR p_payment_method NOT IN ('cheque','virement')
        OR length(coalesce(v_reference,'')) NOT BETWEEN 3 AND 200 THEN
        RAISE EXCEPTION 'INVALID_AGENCY_PAYMENT_REFERENCE';
    END IF;
    IF p_request_id IS NULL OR coalesce(v_actor,'')='' OR coalesce(v_email,'')=''$new$),
        ($old$OR v_plan.first_paid_on IS DISTINCT FROM p_first_paid_on OR v_plan.first_recorded_by IS DISTINCT FROM v_actor THEN$old$,
         $new$OR v_plan.first_paid_on IS DISTINCT FROM p_first_paid_on OR v_plan.first_recorded_by IS DISTINCT FROM v_actor
            OR v_plan.payment_method IS DISTINCT FROM p_payment_method
            OR (SELECT metadata->>'receipt' FROM public.payments WHERE id=v_plan.first_payment_id) IS DISTINCT FROM v_reference THEN$new$),
        ($old$v_total_cents,p_first_amount_cents,p_first_paid_on);$old$,
         $new$v_total_cents,p_first_amount_cents,p_first_paid_on,p_payment_method,v_reference);$new$),
        ($old$first_payment_id,first_recorded_by,second_due_on)$old$,
         $new$first_payment_id,first_recorded_by,second_due_on,payment_method)$new$),
        ($old$(v_receipt->>'payment_id')::uuid,v_actor,(p_first_paid_on + interval '1 month')::date)$old$,
         $new$(v_receipt->>'payment_id')::uuid,v_actor,(p_first_paid_on + interval '1 month')::date,p_payment_method)$new$)
    ) AS patches(anchor,replacement) LOOP
        IF length(amended)-length(replace(amended,patch.anchor,''))<>length(patch.anchor) THEN
            RAISE EXCEPTION 'AGENCY_MANUAL_INSTALLMENT_REGISTRATION_REQUIRES_REVIEW: %',patch.anchor;
        END IF;
        amended:=replace(amended,patch.anchor,patch.replacement);
    END LOOP;
    IF strpos(definition,source)=0 OR strpos(definition,'p_include_code_access boolean)')=0 THEN
        RAISE EXCEPTION 'AGENCY_MANUAL_INSTALLMENT_REGISTRATION_REQUIRES_REVIEW';
    END IF;
    EXECUTE replace(replace(definition,source,amended),'p_include_code_access boolean)',
        'p_include_code_access boolean, p_payment_method text, p_payment_reference text)');
    EXECUTE replace(definition,source,replace(source,$anchor$IF v_plan.student_email IS DISTINCT FROM v_email$anchor$,
        $replacement$-- AGENCY_MANUAL_REGISTRATION_RETRY_GUARD
        IF v_plan.payment_method IS DISTINCT FROM 'cash' OR v_plan.student_email IS DISTINCT FROM v_email$replacement$));
END;
$extend_registration$;

-- The two payment records must agree with the selected method before the
-- existing contract protections can approve an agency renewal.
DO $extend_renewal$
DECLARE
    routine regprocedure;
    source text;
    definition text;
    amended text;
    patch record;
BEGIN
    routine:='public.admin_change_student_pack_flexible_atomic(text,jsonb,integer,text,text)'::regprocedure;
    SELECT prosrc,pg_get_functiondef(oid) INTO source,definition FROM pg_proc WHERE oid=routine;
    IF strpos(source,'-- AGENCY_MANUAL_INSTALLMENT_RENEWAL')=0 THEN
        amended:=source;
        FOR patch IN SELECT * FROM (VALUES
            ($old$IF p_payment_method<>'cash' OR p_paid_cents IS NULL OR p_paid_cents<=0 OR p_paid_cents>=total THEN$old$,
             $new$-- AGENCY_MANUAL_INSTALLMENT_RENEWAL
     IF p_payment_method NOT IN ('cash','cheque','virement') OR p_paid_cents IS NULL OR p_paid_cents<=0 OR p_paid_cents>=total THEN$new$),
            ($old$p_quote->>'transmission',courses,total,p_paid_cents,v_first_paid_on);$old$,
             $new$p_quote->>'transmission',courses,total,p_paid_cents,v_first_paid_on,p_payment_method,trim(p_payment_reference));$new$),
            ($old$first_recorded_by,second_due_on)$old$,
             $new$first_recorded_by,second_due_on,payment_method)$new$),
            ($old$total,p_paid_cents,v_first_paid_on,inv_id,pay_id,lower(p_actor),(v_first_paid_on+interval '1 month')::date);$old$,
             $new$total,p_paid_cents,v_first_paid_on,inv_id,pay_id,lower(p_actor),(v_first_paid_on+interval '1 month')::date,p_payment_method);$new$)
        ) AS patches(anchor,replacement) LOOP
            IF length(amended)-length(replace(amended,patch.anchor,''))<>length(patch.anchor) THEN
                RAISE EXCEPTION 'AGENCY_MANUAL_INSTALLMENT_RENEWAL_REQUIRES_REVIEW: %',patch.anchor;
            END IF;
            amended:=replace(amended,patch.anchor,patch.replacement);
        END LOOP;
        IF strpos(definition,source)=0 THEN RAISE EXCEPTION 'AGENCY_MANUAL_INSTALLMENT_RENEWAL_REQUIRES_REVIEW'; END IF;
        EXECUTE replace(definition,source,amended);
    END IF;

    routine:='public.protect_existing_lesson_contract()'::regprocedure;
    SELECT prosrc,pg_get_functiondef(oid) INTO source,definition FROM pg_proc WHERE oid=routine;
    IF strpos(source,'-- AGENCY_MANUAL_INSTALLMENT_PAYMENT_PROOF')=0 THEN
        amended:=source;
        FOR patch IN SELECT * FROM (VALUES
            ($old$(a.quote->'agency_payment'->>'kind'='cash_installment' AND a.payment_method='cash'$old$,
             $new$(a.quote->'agency_payment'->>'kind'='cash_installment' AND a.payment_method IN ('cash','cheque','virement')$new$),
            ($old$AND i.id=a.invoice_id AND p.id=a.payment_id AND i.lesson_contract_id=c.id$old$,
             $new$-- AGENCY_MANUAL_INSTALLMENT_PAYMENT_PROOF
                    AND i.id=a.invoice_id AND p.id=a.payment_id AND i.lesson_contract_id=c.id
                    AND plan.payment_method=a.payment_method AND i.payment_method=a.payment_method
                    AND p.payment_method=a.payment_method$new$)
        ) AS patches(anchor,replacement) LOOP
            IF length(amended)-length(replace(amended,patch.anchor,''))<>length(patch.anchor) THEN
                RAISE EXCEPTION 'AGENCY_MANUAL_INSTALLMENT_PAYMENT_PROOF_REQUIRES_REVIEW: %',patch.anchor;
            END IF;
            amended:=replace(amended,patch.anchor,patch.replacement);
        END LOOP;
        IF strpos(definition,source)=0 THEN RAISE EXCEPTION 'AGENCY_MANUAL_INSTALLMENT_PAYMENT_PROOF_REQUIRES_REVIEW'; END IF;
        EXECUTE replace(definition,source,amended);
    END IF;
END;
$extend_renewal$;

-- The sixth argument is mandatory for a cheque or transfer. The original
-- endpoint's five-argument call remains valid for cash.
DO $extend_collection$
DECLARE
    routine regprocedure := 'public.record_agency_cash_second_installment(uuid,uuid,integer,date,text)'::regprocedure;
    source text;
    definition text;
    amended text;
    patch record;
BEGIN
    IF to_regprocedure('public.record_agency_cash_second_installment(uuid,uuid,integer,date,text,text)') IS NOT NULL THEN
        RETURN;
    END IF;
    SELECT prosrc,pg_get_functiondef(oid) INTO source,definition FROM pg_proc WHERE oid=routine;
    amended:=source;
    FOR patch IN SELECT * FROM (VALUES
        ($old$v_actor text := lower(btrim(p_actor));$old$,
         $new$v_actor text := lower(btrim(p_actor));
    v_reference text := nullif(btrim(p_receipt_reference),'');$new$),
        ($old$IF NOT FOUND THEN RAISE EXCEPTION 'CASH_INSTALLMENT_NOT_FOUND'; END IF;$old$,
         $new$IF NOT FOUND THEN RAISE EXCEPTION 'CASH_INSTALLMENT_NOT_FOUND'; END IF;
    IF v_plan.payment_method='cash' AND v_reference IS NOT NULL THEN
        RAISE EXCEPTION 'AGENCY_MANUAL_INSTALLMENT_REQUIRED';
    END IF;
    IF v_plan.payment_method<>'cash' AND length(coalesce(v_reference,'')) NOT BETWEEN 3 AND 200 THEN
        RAISE EXCEPTION 'INVALID_AGENCY_PAYMENT_REFERENCE';
    END IF;$new$),
        ($old$OR v_plan.second_recorded_by IS DISTINCT FROM v_actor THEN RAISE EXCEPTION 'CASH_INSTALLMENT_REQUEST_REUSED'; END IF;$old$,
         $new$OR (v_plan.payment_method='cash' AND v_plan.second_recorded_by IS DISTINCT FROM v_actor)
            OR (SELECT metadata->>'receipt' FROM public.payments WHERE id=v_plan.second_payment_id) IS DISTINCT FROM v_reference
        THEN RAISE EXCEPTION 'CASH_INSTALLMENT_REQUEST_REUSED'; END IF;$new$),
        ($old$v_first.hours_purchased,v_plan.total_cents,p_amount_cents,p_paid_on);$old$,
         $new$v_first.hours_purchased,v_plan.total_cents,p_amount_cents,p_paid_on,v_plan.payment_method,v_reference);$new$),
        ($old$SET status='paid', second_paid_on=p_paid_on, second_invoice_id=(v_receipt->'invoice'->>'id')::uuid,$old$,
         $new$SET status='paid', second_paid_on=p_paid_on, second_invoice_id=(v_receipt->'invoice'->>'id')::uuid,
        second_not_received_at=NULL, second_not_received_by=NULL,$new$)
    ) AS patches(anchor,replacement) LOOP
        IF length(amended)-length(replace(amended,patch.anchor,''))<>length(patch.anchor) THEN
            RAISE EXCEPTION 'AGENCY_MANUAL_INSTALLMENT_COLLECTION_REQUIRES_REVIEW: %',patch.anchor;
        END IF;
        amended:=replace(amended,patch.anchor,patch.replacement);
    END LOOP;
    IF strpos(definition,source)=0 OR strpos(definition,'p_actor text)')=0 THEN
        RAISE EXCEPTION 'AGENCY_MANUAL_INSTALLMENT_COLLECTION_REQUIRES_REVIEW';
    END IF;
    EXECUTE replace(replace(definition,source,amended),'p_actor text)','p_actor text, p_receipt_reference text)');
END;
$extend_collection$;

CREATE OR REPLACE FUNCTION public.record_agency_cash_second_installment(
    p_plan_id uuid, p_request_id uuid, p_amount_cents integer, p_paid_on date, p_actor text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $cash$
    SELECT public.record_agency_cash_second_installment(p_plan_id,p_request_id,p_amount_cents,p_paid_on,p_actor,NULL);
$cash$;

CREATE OR REPLACE FUNCTION public.mark_agency_second_installment_not_received(p_plan_id uuid,p_actor text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $mark$
DECLARE
    v_plan public.agency_cash_installments%ROWTYPE;
    v_actor text := lower(btrim(p_actor));
BEGIN
    IF p_plan_id IS NULL OR coalesce(v_actor,'')='' THEN RAISE EXCEPTION 'INVALID_CASH_INSTALLMENT'; END IF;
    PERFORM pg_advisory_xact_lock(20260908,1);
    SELECT * INTO v_plan FROM public.agency_cash_installments WHERE id=p_plan_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'CASH_INSTALLMENT_NOT_FOUND'; END IF;
    IF v_plan.payment_method NOT IN ('cheque','virement') THEN RAISE EXCEPTION 'AGENCY_MANUAL_INSTALLMENT_REQUIRED'; END IF;
    IF v_plan.status<>'open' THEN RAISE EXCEPTION 'CASH_INSTALLMENT_ALREADY_PAID'; END IF;
    IF v_plan.second_not_received_at IS NULL THEN
        UPDATE public.agency_cash_installments SET second_not_received_at=statement_timestamp(),second_not_received_by=v_actor
        WHERE id=p_plan_id RETURNING * INTO v_plan;
    END IF;
    RETURN jsonb_build_object('ok',true,'plan',to_jsonb(v_plan));
END;
$mark$;

REVOKE ALL ON FUNCTION public.create_agency_cash_installment_registration(jsonb,text,uuid,integer,date,text,boolean,text,text),
    public.record_agency_cash_second_installment(uuid,uuid,integer,date,text,text),
    public.mark_agency_second_installment_not_received(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_agency_cash_installment_registration(jsonb,text,uuid,integer,date,text,boolean,text,text),
    public.record_agency_cash_second_installment(uuid,uuid,integer,date,text,text),
    public.mark_agency_second_installment_not_received(uuid,text) TO service_role;

CREATE OR REPLACE FUNCTION public.cash_installment_suspended_students(p_student_emails text[])
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $cash_gate$
    SELECT coalesce(array_agg(DISTINCT lower(btrim(student.email))), ARRAY[]::text[])
    FROM public.agency_cash_installments AS plan
    JOIN public.users AS student ON student.id=plan.student_id
    WHERE lower(btrim(student.email))=ANY(p_student_emails)
      AND plan.payment_method='cash' AND plan.status='open' AND plan.second_paid_on IS NULL
      AND (statement_timestamp() AT TIME ZONE 'Europe/Paris')::date>plan.second_due_on;
$cash_gate$;

CREATE OR REPLACE FUNCTION public.agency_second_installment_not_received_students(p_student_emails text[])
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $agency_gate$
    SELECT coalesce(array_agg(DISTINCT lower(btrim(student.email))), ARRAY[]::text[])
    FROM public.agency_cash_installments AS plan
    JOIN public.users AS student ON student.id=plan.student_id
    WHERE lower(btrim(student.email))=ANY(p_student_emails)
      AND plan.payment_method IN ('cheque','virement') AND plan.status='open'
      AND plan.second_paid_on IS NULL AND plan.second_not_received_at IS NOT NULL;
$agency_gate$;

REVOKE ALL ON FUNCTION public.cash_installment_suspended_students(text[]),
    public.agency_second_installment_not_received_students(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cash_installment_suspended_students(text[]),
    public.agency_second_installment_not_received_students(text[]) TO service_role;

DO $gate$
DECLARE
    definition text;
    anchor text := '    IF NOT FOUND THEN RAISE EXCEPTION ''STUDENT_NOT_FOUND''; END IF;';
    guard text := E'    IF p_actor_role = ''student'' AND cardinality(public.agency_second_installment_not_received_students(ARRAY[v_email])) > 0 THEN\n        RAISE EXCEPTION ''AGENCY_SECOND_INSTALLMENT_NOT_RECEIVED'';\n    END IF;';
BEGIN
    SELECT pg_get_functiondef('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)'::regprocedure) INTO definition;
    IF strpos(definition,guard)=0 THEN
        IF length(definition)-length(replace(definition,anchor,''))<>length(anchor)
            OR strpos(definition,'CASH_SECOND_INSTALLMENT_OVERDUE')=0 THEN
            RAISE EXCEPTION 'AGENCY_MANUAL_INSTALLMENT_BOOKING_REQUIRES_REVIEW';
        END IF;
        EXECUTE replace(definition,anchor,anchor||E'\n'||guard);
    END IF;
END;
$gate$;

DO $capabilities$
DECLARE
    source text;
    definition text;
    anchor text := $anchor$'agency_payment_followup',ready$anchor$;
BEGIN
    SELECT prosrc,pg_get_functiondef(oid) INTO source,definition FROM pg_proc
    WHERE oid='public.admin_flexible_pack_change_capabilities()'::regprocedure;
    IF strpos(source,$marker$'agency_manual_installments'$marker$)=0 THEN
        IF length(source)-length(replace(source,anchor,''))<>length(anchor) OR strpos(definition,source)=0 THEN
            RAISE EXCEPTION 'AGENCY_MANUAL_INSTALLMENT_CAPABILITIES_REQUIRES_REVIEW';
        END IF;
        EXECUTE replace(definition,source,replace(source,anchor,$replacement$'agency_manual_installments',ready,
            'agency_payment_followup',ready$replacement$));
    END IF;
END;
$capabilities$;

NOTIFY pgrst,'reload schema';
COMMIT;
