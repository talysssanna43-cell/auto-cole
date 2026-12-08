BEGIN;
SET LOCAL lock_timeout = '5s';

-- Signed contract review cases use their own recorded dates and receipts.
CREATE TABLE IF NOT EXISTS public.contract_review_accounts (
    contract_id uuid PRIMARY KEY REFERENCES public.student_contracts(id),
    registration_id text NOT NULL UNIQUE,
    lesson_contract_id uuid NOT NULL UNIQUE REFERENCES public.lesson_contracts(id),
    activated_at timestamptz NOT NULL DEFAULT now(),
    activated_by text NOT NULL
);
ALTER TABLE public.contract_review_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.contract_review_accounts FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS public.contract_installment_checkouts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    contract_id uuid NOT NULL REFERENCES public.contract_review_accounts(contract_id),
    student_email text NOT NULL,
    stage integer NOT NULL CHECK (stage BETWEEN 1 AND 3),
    amount_cents integer NOT NULL CHECK (amount_cents>0),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','expired','paid')),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    checkout_session_id text UNIQUE,
    payment_intent_id text UNIQUE,
    paid_at timestamptz,
    stripe_event_id text
);
CREATE UNIQUE INDEX IF NOT EXISTS contract_installment_checkouts_pending_stage
    ON public.contract_installment_checkouts(contract_id,stage) WHERE status='pending';
ALTER TABLE public.contract_installment_checkouts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.contract_installment_checkouts FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.professional_prepaid_stages(p_courses integer, p_total integer)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $stages$
DECLARE
    first_cents integer;
    second_cents integer;
    first_courses integer;
    second_courses integer;
BEGIN
    IF p_courses<4 OR p_total<=0 OR p_courses IS NULL OR p_total IS NULL THEN RETURN NULL; END IF;
    first_cents := p_total::bigint*30/100;
    second_cents := (p_total-first_cents)/2;
    -- A fractional course credit carries forward to the next block.
    first_courses := first_cents::bigint*p_courses/p_total;
    second_courses := (first_cents+second_cents)::bigint*p_courses/p_total;
    IF first_cents<1 OR second_cents<1 OR p_total-first_cents-second_cents<1
        OR first_courses<1 OR second_courses<=first_courses OR second_courses>=p_courses THEN RETURN NULL; END IF;
    RETURN jsonb_build_array(
        jsonb_build_object('amount_cents',first_cents,'completed_courses',0,'unlocked_courses',first_courses),
        jsonb_build_object('amount_cents',second_cents,'completed_courses',first_courses,'unlocked_courses',second_courses),
        jsonb_build_object('amount_cents',p_total-first_cents-second_cents,'completed_courses',second_courses,'unlocked_courses',p_courses)
    );
END;
$stages$;

CREATE OR REPLACE FUNCTION public.professional_confirmed_stage_cents(p_contract_id uuid, p_stage integer)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $receipt$
    SELECT o.amount_cents FROM public.contract_installment_checkouts o
    JOIN public.payments p ON p.payment_id='contract-review:'||o.contract_id||':'||o.stage
        AND p.stripe_payment_intent_id=o.payment_intent_id AND p.payment_status='paid'
        AND p.currency='eur' AND p.amount*100=o.amount_cents AND lower(p.user_email)=lower(o.student_email)
    JOIN public.stripe_payment_ledger l ON l.payment_reference=o.payment_intent_id
        AND l.source='professional_contract_installment' AND l.amount*100=o.amount_cents
        AND lower(l.user_email)=lower(o.student_email)
    WHERE o.contract_id=p_contract_id AND o.stage=p_stage AND o.status='paid' AND o.paid_at IS NOT NULL
$receipt$;

CREATE OR REPLACE FUNCTION public.professional_paid_courses(p_contract_id uuid, p_stages jsonb)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $credit$
    WITH confirmed AS (
        SELECT coalesce(min(st.idx) FILTER (WHERE public.professional_confirmed_stage_cents(p_contract_id,st.idx::integer)
            IS DISTINCT FROM (st.value->>'amount_cents')::integer)-1,jsonb_array_length(p_stages))::integer AS stages
        FROM jsonb_array_elements(p_stages) WITH ORDINALITY st(value,idx)
    )
    SELECT CASE WHEN stages>0 THEN (p_stages->(stages-1)->>'unlocked_courses')::integer ELSE 0 END FROM confirmed
$credit$;

CREATE OR REPLACE FUNCTION public.professional_booking_credit(p_lesson_contract_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $booking_credit$
DECLARE v_contract_id uuid; v_contract_data jsonb; v_stages jsonb;
    v_first_paid boolean; v_paid_courses integer;
BEGIN
    SELECT a.contract_id,c.contract_data INTO v_contract_id,v_contract_data
    FROM public.contract_review_accounts a
    JOIN public.student_contracts c ON c.id=a.contract_id
    WHERE a.lesson_contract_id=p_lesson_contract_id
      AND c.contract_data#>>'{framework,purpose}'='professional'
      AND c.contract_data#>>'{framework,payer}'='student';
    IF NOT FOUND THEN RETURN NULL; END IF;

    v_first_paid := public.professional_confirmed_stage_cents(v_contract_id,1) IS NOT NULL;
    IF v_contract_data#>>'{pricing,professional_payment_schedule_version}' IS NOT NULL THEN
        IF v_contract_data#>>'{pricing,professional_payment_schedule_version}'<>'prepaid-blocks-v1' THEN
            RAISE EXCEPTION 'CONTRACT_PAYMENT_SCHEDULE_UNAVAILABLE';
        END IF;
        v_stages := public.professional_prepaid_stages((v_contract_data#>>'{training,practical_lessons}')::integer,
            (v_contract_data#>>'{pricing,total_cents}')::integer);
        IF v_stages IS NULL THEN RAISE EXCEPTION 'CONTRACT_PAYMENT_SCHEDULE_UNAVAILABLE'; END IF;
        v_paid_courses := public.professional_paid_courses(v_contract_id,v_stages);
    END IF;
    RETURN jsonb_build_object('first_paid',v_first_paid,'paid_courses',v_paid_courses);
END;
$booking_credit$;

CREATE OR REPLACE FUNCTION public.professional_booking_paid_courses(p_lesson_contract_id uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $paid_courses$
    SELECT (public.professional_booking_credit(p_lesson_contract_id)->>'paid_courses')::integer
$paid_courses$;

-- Apply a paid credit ceiling to both pupil and agency bookings under the normal balance lock.
CREATE OR REPLACE FUNCTION public.assert_professional_paid_booking(p_lesson_contract_id uuid, p_total_requested numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $paid_booking$
DECLARE credit jsonb := public.professional_booking_credit(p_lesson_contract_id);
BEGIN
    IF (credit->>'first_paid')::boolean IS FALSE THEN
        RAISE EXCEPTION 'PROFESSIONAL_FIRST_PAYMENT_REQUIRED';
    END IF;
    IF p_total_requested>(credit->>'paid_courses')::integer THEN
        RAISE EXCEPTION 'PROFESSIONAL_NEXT_PAYMENT_REQUIRED';
    END IF;
END;
$paid_booking$;
REVOKE ALL ON FUNCTION public.professional_prepaid_stages(integer,integer),
    public.professional_confirmed_stage_cents(uuid,integer),public.professional_paid_courses(uuid,jsonb),
    public.professional_booking_credit(uuid),public.professional_booking_paid_courses(uuid),
    public.assert_professional_paid_booking(uuid,numeric) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.professional_booking_paid_courses(uuid) TO service_role;

-- Insert the check under the existing booking lock, preserving all other booking rules.
DO $booking_guard$
DECLARE
    definition text := pg_get_functiondef('public.assert_booking_balance(public.reservations,public.slots)'::regprocedure);
    anchor text := 'IF used+initial+requested>greatest(coalesce(goal,0),0) THEN';
BEGIN
    IF strpos(definition,'public.assert_professional_paid_booking(')>0 THEN RETURN; END IF;
    IF strpos(definition,anchor)=0 THEN RAISE EXCEPTION 'PROFESSIONAL_PAYMENT_BOOKING_GUARD_REQUIRES_REVIEW'; END IF;
    definition := replace(definition,'PERFORM public.assert_professional_first_payment(p_res.lesson_contract_id);','');
    EXECUTE replace(definition,anchor,
        E'PERFORM public.assert_professional_paid_booking(p_res.lesson_contract_id,used+initial+requested);\n '||anchor);
END;
$booking_guard$;
DROP FUNCTION IF EXISTS public.assert_professional_first_payment(uuid);

CREATE OR REPLACE FUNCTION public.process_contract_review(
    p_contract_id uuid, p_actor text, p_action text, p_receipt jsonb, p_stripe boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $review$
DECLARE
    c public.student_contracts%ROWTYPE;
    u public.users%ROWTYPE;
    n public.inscription_notifications%ROWTYPE;
    a public.contract_review_accounts%ROWTYPE;
    d public.student_contract_decisions%ROWTYPE;
    fw jsonb;
    snapshot jsonb;
    is_funded boolean;
    is_self_funded boolean;
    schedule_version text;
    prepaid boolean := false;
    signed_at timestamptz;
    today date := (now() AT TIME ZONE 'Europe/Paris')::date;
    due_from date;
    courses integer;
    total integer;
    completed numeric := 0;
    used_courses numeric := 0;
    absent_courses numeric := 0;
    paid_courses integer;
    credit_status jsonb := '{}'::jsonb;
    stages jsonb := '[]';
    receipt_id text;
    receipt_reference text;
    paid_on date;
    received_at timestamptz;
    checkout public.contract_installment_checkouts%ROWTYPE;
    checkout_session text;
    stripe_event text;
    next_stage jsonb;
    checkout_fields jsonb := '{}'::jsonb;
    payment_state text;
    method text;
    stage integer;
    amount_cents integer;
    threshold integer;
    prior jsonb;
    recorded public.payments%ROWTYPE;
    student_name text;
    v_invoice uuid;
    stripe_ledger_id uuid;
BEGIN
    IF p_stripe THEN
        IF p_action IS NULL OR p_action NOT IN ('status','reserve','attach','expire','expire_unattached','settle') THEN
            RAISE EXCEPTION 'INVALID_ACTION';
        END IF;
    ELSE
        IF NOT EXISTS (SELECT 1 FROM public.users WHERE lower(email)=lower(p_actor) AND is_admin=true)
           THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
        IF p_action IS NULL OR p_action NOT IN ('status','activate','receipt') THEN RAISE EXCEPTION 'INVALID_ACTION'; END IF;
    END IF;
    SELECT * INTO c FROM public.student_contracts WHERE id=p_contract_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'CONTRACT_NOT_FOUND'; END IF;
    IF p_stripe AND p_action IN ('status','reserve')
       AND lower(c.student_email) IS DISTINCT FROM lower(p_actor) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;

    SELECT * INTO n FROM public.inscription_notifications
     WHERE id::text=c.contract_data#>>'{traceability,registration_id}'
       AND lower(user_email)=lower(c.student_email) AND payment_method='contract_review' FOR UPDATE;
    IF NOT FOUND OR n.status NOT IN ('pending','approved') THEN RAISE EXCEPTION 'CONTRACT_REVIEW_NOT_AVAILABLE'; END IF;
    SELECT * INTO u FROM public.users WHERE id::text=c.student_id AND lower(email)=lower(c.student_email) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'CONTRACT_REVIEW_NOT_AVAILABLE'; END IF;
    SELECT * INTO a FROM public.contract_review_accounts WHERE registration_id=n.id::text;
    IF a.contract_id IS NOT NULL AND a.contract_id<>c.id THEN RAISE EXCEPTION 'CONTRACT_REVIEW_ALREADY_ACTIVE'; END IF;

    fw := c.contract_data->'framework';
    is_funded := coalesce(fw->>'payer' IN ('employer','organization','mixed') AND fw->>'purpose'='professional', false);
    is_self_funded := coalesce(fw->>'payer'='student' AND fw->>'purpose'='professional', false);
    IF p_stripe AND NOT is_self_funded THEN RAISE EXCEPTION 'CONTRACT_STRIPE_NOT_AVAILABLE'; END IF;
    IF NOT p_stripe AND p_action='receipt' AND is_self_funded THEN RAISE EXCEPTION 'CONTRACT_STRIPE_REQUIRED'; END IF;
    IF NOT is_funded AND NOT is_self_funded
       AND NOT coalesce(fw->>'purpose'='personal' AND fw->>'conclusion_mode' IN ('agency','off_premises')
            AND fw->>'payer' IN ('student','relative'),false) THEN RAISE EXCEPTION 'CONTRACT_REVIEW_NOT_AVAILABLE'; END IF;

    SELECT * INTO d FROM public.student_contract_decisions WHERE contract_id=c.id;
    IF is_self_funded AND d.decision='declined' THEN
        IF p_stripe AND p_action='status' THEN
            RETURN jsonb_build_object('active',false,'payment','stripe','state','declined','stages','[]'::jsonb,
                'contract_reference',c.contract_reference,'student_email',u.email);
        END IF;
        RAISE EXCEPTION 'CONTRACT_REVIEW_DECLINED';
    END IF;
    IF is_funded AND c.status='signed_copy'
       AND c.contract_data#>>'{document,funding_evidence,pdf_sha256}'=c.pdf_sha256
       AND nullif(fw->>'agreement_reference','') IS NOT NULL THEN
        signed_at := c.signed_at;
    ELSIF NOT is_funded AND c.status='signed_copy'
       AND c.contract_data#>>'{document,signature_evidence,pdf_sha256}'=c.pdf_sha256
       AND c.contract_data#>>'{document,signature_evidence,conclusion_mode}'=fw->>'conclusion_mode' THEN
        signed_at := c.signed_at;
    ELSIF NOT is_funded AND c.status='available'
       AND c.school_signature_evidence->>'signature_method'='personal_school_approval'
       AND nullif(c.school_signed_pdf_path,'') IS NOT NULL THEN
        IF d.decision='accepted' AND d.signed_pdf_path IS NOT NULL
           AND c.school_signed_at>=d.decided_at THEN signed_at := c.school_signed_at; END IF;
    END IF;
    IF signed_at IS NULL OR signed_at>now()
       OR (signed_at AT TIME ZONE 'Europe/Paris')::date<(u.created_at AT TIME ZONE 'Europe/Paris')::date THEN
        IF p_stripe AND p_action='status' THEN
            RETURN jsonb_build_object('active',false,'payment','stripe','state','awaiting_signatures','stages','[]'::jsonb,
                'contract_reference',c.contract_reference,'student_email',u.email);
        END IF;
        RAISE EXCEPTION 'CONTRACT_REVIEW_SIGNATURES_REQUIRED';
    END IF;

    snapshot := n.contract_purchase_snapshot;
    courses := coalesce((snapshot->>'hours_purchased')::integer,0);
    total := coalesce((snapshot->>'total_due_cents')::integer,0);
    IF courses<=0 OR total<=0 OR snapshot->>'lesson_unit_minutes' IS DISTINCT FROM '45'
       OR n.pack IS DISTINCT FROM snapshot->>'pack_id' OR n.pack IS DISTINCT FROM c.contract_data#>>'{training,pack_id}'
       OR courses::text IS DISTINCT FROM c.contract_data#>>'{training,practical_lessons}'
       OR total::text IS DISTINCT FROM c.contract_data#>>'{pricing,total_cents}'
       OR snapshot->>'installment_fee_cents' IS DISTINCT FROM '0'
       THEN RAISE EXCEPTION 'CONTRACT_REVIEW_PRICE_CHANGED'; END IF;

    IF is_self_funded THEN
        schedule_version := c.contract_data#>>'{pricing,professional_payment_schedule_version}';
        prepaid := coalesce(schedule_version='prepaid-blocks-v1',false);
        IF prepaid THEN stages := public.professional_prepaid_stages(courses,total); END IF;
        IF schedule_version IS NOT NULL AND (NOT prepaid OR stages IS NULL) THEN
            IF p_stripe AND p_action='status' THEN
                RETURN jsonb_build_object('active',false,'payment','stripe','state','schedule_unavailable','stages','[]'::jsonb,
                    'contract_reference',c.contract_reference,'student_email',u.email);
            END IF;
            RAISE EXCEPTION 'CONTRACT_PAYMENT_SCHEDULE_UNAVAILABLE';
        END IF;
    END IF;

    IF p_action='activate' AND a.contract_id IS NULL THEN
        IF n.pack IS DISTINCT FROM u.forfait OR coalesce(u.hours_goal,0)<>0 OR coalesce(u.hours_completed_initial,0)<>0
           OR u.active_lesson_contract_id IS NOT NULL OR coalesce(n.hours_purchased,0)<>0
           OR EXISTS (SELECT 1 FROM public.lesson_contracts WHERE lower(user_email)=lower(u.email))
           THEN RAISE EXCEPTION 'CONTRACT_REVIEW_BALANCE_CHANGED'; END IF;
        IF NOT EXISTS (SELECT 1 FROM public.student_evaluations e WHERE e.id=c.evaluation_id
             AND lower(e.student_email)=lower(c.student_email) AND public.initial_evaluation_contract_ready(to_jsonb(e)))
           THEN RAISE EXCEPTION 'VALIDATED_EVALUATION_REQUIRED'; END IF;
        INSERT INTO public.lesson_contracts(user_email,forfait,lesson_unit_minutes,hours_goal,hours_completed_initial,status,started_at)
        VALUES (u.email,n.pack,45,courses,0,'active',now()) RETURNING id INTO a.lesson_contract_id;
        INSERT INTO public.contract_review_accounts(contract_id,registration_id,lesson_contract_id,activated_by)
        VALUES (c.id,n.id::text,a.lesson_contract_id,lower(p_actor)) RETURNING * INTO a;
        UPDATE public.users SET active_lesson_contract_id=a.lesson_contract_id, lesson_unit_minutes=45,
            hours_goal=courses, hours_completed_initial=0,
            contract_student_details=coalesce(contract_student_details,'{}'::jsonb) || jsonb_build_object('contract_framework',fw)
        WHERE id=u.id;
        UPDATE public.inscription_notifications SET status='approved',reviewed_at=now(),reviewed_by=lower(p_actor),
            hours_purchased=courses WHERE id=n.id;
    END IF;

    IF is_funded THEN
        IF p_action='receipt' THEN RAISE EXCEPTION 'CONTRACT_FUNDER_WORKFLOW_REQUIRED'; END IF;
        RETURN jsonb_build_object('active',a.contract_id IS NOT NULL,'payment','funding_agreement');
    END IF;

    due_from := (signed_at AT TIME ZONE 'Europe/Paris')::date;
    IF is_self_funded THEN
        due_from := due_from + CASE WHEN fw->>'conclusion_mode'='agency' THEN 10 ELSE 14 END;
        -- This deadline is contractual. Move it beyond the next working day when
        -- its last day falls on a weekend or French national public holiday.
        WHILE extract(isodow FROM due_from)>=6 OR due_from=ANY(public.contract_review_holidays(extract(year FROM due_from)::integer))
        LOOP due_from := due_from+1; END LOOP;
        due_from := due_from + 1;
        IF a.contract_id IS NOT NULL THEN
            SELECT coalesce(sum(units),0),
                coalesce(sum(units) FILTER (WHERE ended AND attendance='absent'),0),
                coalesce(sum(units) FILTER (WHERE ended AND assessed
                    AND (attendance='present' OR (prepaid AND attendance IS NULL))),0)
            INTO used_courses,absent_courses,completed
            FROM (
                SELECT extract(epoch FROM s.end_at-s.start_at)/2700 AS units,s.end_at<=now() AS ended,
                    la.status AS attendance, EXISTS (SELECT 1 FROM public.lesson_reports lr
                        WHERE lr.reservation_id=r.id AND lr.published=true AND btrim(lr.summary)<>'') AS assessed
                FROM public.reservations r JOIN public.slots s ON s.id=r.slot_id
                LEFT JOIN public.lesson_attendance la ON la.reservation_id=r.id
                WHERE lower(r.email)=lower(c.student_email) AND r.lesson_contract_id=a.lesson_contract_id
                  AND s.end_at>s.start_at AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
            ) progress;
        END IF;
        IF prepaid THEN
            paid_courses := public.professional_paid_courses(c.id,stages);
            credit_status := jsonb_build_object('paid_courses',paid_courses,'available_courses',
                greatest(paid_courses-used_courses-coalesce(u.hours_completed_initial,0),0));
        ELSE
            stages := jsonb_build_array(jsonb_build_object('amount_cents',total::bigint*30/100,'completed_courses',0));
            IF courses>1 THEN
                stages := stages || jsonb_build_array(jsonb_build_object('amount_cents',(total-total::bigint*30/100)/2,'completed_courses',(courses+1)/2));
            END IF;
            stages := stages || jsonb_build_array(jsonb_build_object('amount_cents',
                total-(SELECT sum((value->>'amount_cents')::integer) FROM jsonb_array_elements(stages)), 'completed_courses',courses));
        END IF;
    ELSE
        due_from := due_from + CASE WHEN fw->>'conclusion_mode'='off_premises' THEN 8 ELSE 0 END;
        stages := jsonb_build_array(jsonb_build_object('amount_cents',total,'completed_courses',0));
    END IF;

    SELECT jsonb_agg(st.value || jsonb_build_object('stage',st.idx,'received',CASE WHEN prepaid THEN
        public.professional_confirmed_stage_cents(c.id,st.idx::integer)=(st.value->>'amount_cents')::integer
        ELSE p.id IS NOT NULL END IS TRUE) ORDER BY st.idx)
    INTO prior FROM jsonb_array_elements(stages) WITH ORDINALITY st(value,idx)
    LEFT JOIN public.payments p ON p.payment_id='contract-review:'||c.id||':'||st.idx;

    IF p_stripe THEN
        IF p_action IN ('attach','expire','expire_unattached','settle') THEN
            SELECT * INTO checkout FROM public.contract_installment_checkouts
             WHERE id=(p_receipt->>'order_id')::uuid AND contract_id=c.id FOR UPDATE;
            IF NOT FOUND THEN RAISE EXCEPTION 'CONTRACT_STRIPE_ORDER_NOT_FOUND'; END IF;
            IF lower(checkout.student_email) IS DISTINCT FROM lower(p_actor)
               AND lower(u.email) IS DISTINCT FROM lower(p_actor) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
            checkout_session := p_receipt->>'checkout_session_id';
            IF p_action='expire_unattached' THEN
                IF checkout.checkout_session_id IS NOT NULL OR checkout.status='paid' OR checkout.expires_at>now() THEN
                    RAISE EXCEPTION 'CONTRACT_STRIPE_ORDER_NOT_EXPIRED';
                END IF;
            ELSIF checkout_session IS NULL OR checkout_session !~ '^cs_[A-Za-z0-9_]{3,240}$'
                OR (checkout.checkout_session_id IS NOT NULL AND checkout.checkout_session_id<>checkout_session) THEN
                RAISE EXCEPTION 'CONTRACT_STRIPE_PAYMENT_MISMATCH';
            END IF;
            IF p_action IN ('expire','expire_unattached') THEN
                IF checkout.status='paid' THEN RAISE EXCEPTION 'CONTRACT_STRIPE_ORDER_PAID'; END IF;
                UPDATE public.contract_installment_checkouts SET status='expired',
                    checkout_session_id=coalesce(checkout_session_id,checkout_session) WHERE id=checkout.id;
                RETURN jsonb_build_object('ok',true,'order_id',checkout.id,'state','expired');
            END IF;
            IF checkout.status='expired' THEN RAISE EXCEPTION 'CONTRACT_STRIPE_ORDER_EXPIRED'; END IF;
            IF p_action='attach' THEN
                UPDATE public.contract_installment_checkouts SET checkout_session_id=checkout_session
                    WHERE id=checkout.id RETURNING * INTO checkout;
            ELSE
                receipt_reference := p_receipt->>'payment_intent_id';
                stripe_event := nullif(p_receipt->>'event_id','');
                IF receipt_reference IS NULL OR receipt_reference !~ '^pi_[A-Za-z0-9_]{3,240}$'
                   OR (stripe_event IS NOT NULL AND stripe_event !~ '^evt_[A-Za-z0-9_]{3,240}$')
                   OR p_receipt->>'currency' IS DISTINCT FROM 'eur'
                   OR p_receipt->>'amount_cents' IS DISTINCT FROM checkout.amount_cents::text THEN
                    RAISE EXCEPTION 'CONTRACT_STRIPE_PAYMENT_MISMATCH';
                END IF;
                IF checkout.status='paid' THEN
                    IF checkout.payment_intent_id IS DISTINCT FROM receipt_reference THEN
                        RAISE EXCEPTION 'CONTRACT_STRIPE_PAYMENT_MISMATCH';
                    END IF;
                    SELECT p.metadata->>'invoice_id' INTO receipt_id FROM public.payments p
                     WHERE p.payment_id='contract-review:'||c.id||':'||checkout.stage;
                    RETURN jsonb_build_object('ok',true,'duplicate',true,'order_id',checkout.id,'stage',checkout.stage,
                        'invoice_id',receipt_id);
                END IF;
                received_at := (p_receipt->>'paid_at')::timestamptz;
                IF received_at IS NULL OR received_at<date_trunc('second',checkout.created_at) OR received_at>now() THEN
                    RAISE EXCEPTION 'CONTRACT_STRIPE_PAYMENT_MISMATCH';
                END IF;
                IF EXISTS (SELECT 1 FROM public.payments p
                           WHERE p.payment_id=receipt_reference OR p.stripe_payment_intent_id=receipt_reference)
                   OR EXISTS (SELECT 1 FROM public.invoices i WHERE i.stripe_payment_intent_id=receipt_reference) THEN
                    RAISE EXCEPTION 'CONTRACT_STRIPE_PAYMENT_MISMATCH';
                END IF;
            END IF;
        ELSE
            SELECT value INTO next_stage FROM jsonb_array_elements(prior)
                WHERE NOT (value->>'received')::boolean AND (value->>'amount_cents')::integer>0
                ORDER BY (value->>'stage')::integer LIMIT 1;
            IF next_stage IS NOT NULL THEN
                SELECT o.* INTO checkout FROM public.contract_installment_checkouts o
                 WHERE o.contract_id=c.id AND o.stage=(next_stage->>'stage')::integer AND o.status='pending';
            END IF;
            payment_state := CASE
                WHEN a.contract_id IS NULL THEN 'awaiting_activation'
                WHEN next_stage IS NULL THEN 'paid'
                WHEN today<due_from THEN 'withdrawal'
                WHEN prepaid AND absent_courses>0 AND paid_courses<=used_courses+coalesce(u.hours_completed_initial,0)
                    AND completed<(next_stage->>'completed_courses')::integer THEN 'attendance_review_required'
                WHEN completed<(next_stage->>'completed_courses')::integer THEN 'progress_required'
                WHEN checkout.id IS NOT NULL THEN 'checkout_pending'
                ELSE 'payable'
            END;
            IF p_action='reserve' THEN
                CASE payment_state
                    WHEN 'awaiting_activation' THEN RAISE EXCEPTION 'CONTRACT_REVIEW_ACTIVATION_REQUIRED';
                    WHEN 'paid' THEN RAISE EXCEPTION 'CONTRACT_STRIPE_ALREADY_PAID';
                    WHEN 'withdrawal' THEN RAISE EXCEPTION 'CONTRACT_RECEIPT_WITHDRAWAL_ACTIVE';
                    WHEN 'attendance_review_required' THEN RAISE EXCEPTION 'CONTRACT_RECEIPT_ATTENDANCE_REVIEW_REQUIRED';
                    WHEN 'progress_required' THEN RAISE EXCEPTION 'CONTRACT_RECEIPT_PROGRESS_REQUIRED';
                    ELSE NULL;
                END CASE;
                IF checkout.id IS NULL THEN
                    INSERT INTO public.contract_installment_checkouts(contract_id,student_email,stage,amount_cents,expires_at)
                    VALUES(c.id,u.email,(next_stage->>'stage')::integer,(next_stage->>'amount_cents')::integer,now()+interval '1 hour')
                    RETURNING * INTO checkout;
                END IF;
                payment_state := 'checkout_pending';
            END IF;
        END IF;
        IF checkout.id IS NOT NULL THEN
            checkout_fields := jsonb_build_object('order_id',checkout.id,'stage',checkout.stage,'amount_cents',checkout.amount_cents,
                'currency','eur','checkout_session_id',checkout.checkout_session_id,
                'created_at',checkout.created_at,'expires_at',checkout.expires_at,'order_student_email',checkout.student_email);
        END IF;
        IF p_action<>'settle' THEN
            RETURN jsonb_build_object('active',a.contract_id IS NOT NULL,'payment','stripe','payment_from',due_from,
                'completed_courses',completed,'stages',prior,'state',coalesce(payment_state,'checkout_pending'),
                'contract_reference',c.contract_reference,'student_email',u.email) || checkout_fields || credit_status;
        END IF;
    END IF;

    IF p_action IN ('receipt','settle') THEN
        IF a.contract_id IS NULL THEN RAISE EXCEPTION 'CONTRACT_REVIEW_ACTIVATION_REQUIRED'; END IF;
        IF p_stripe THEN
            stage := checkout.stage;
            paid_on := (received_at AT TIME ZONE 'Europe/Paris')::date;
            method := 'stripe_card';
        ELSE
            stage := (p_receipt->>'stage')::integer;
            paid_on := (p_receipt->>'paid_on')::date;
            received_at := paid_on::timestamp AT TIME ZONE 'Europe/Paris';
            receipt_reference := btrim(p_receipt->>'reference');
            method := p_receipt->>'method';
        END IF;
        IF stage IS NULL OR stage<1 OR stage>jsonb_array_length(stages)
           OR paid_on IS NULL OR paid_on>today OR coalesce(length(receipt_reference),0) NOT BETWEEN 3 AND 180
           OR (NOT p_stripe AND coalesce(method,'') NOT IN ('cash','cheque','virement'))
           THEN RAISE EXCEPTION 'CONTRACT_RECEIPT_INVALID'; END IF;
        IF paid_on<due_from THEN RAISE EXCEPTION 'CONTRACT_RECEIPT_WITHDRAWAL_ACTIVE'; END IF;
        amount_cents := (stages->(stage-1)->>'amount_cents')::integer;
        threshold := (stages->(stage-1)->>'completed_courses')::integer;
        IF amount_cents<=0 THEN RAISE EXCEPTION 'CONTRACT_RECEIPT_INVALID'; END IF;
        IF p_stripe AND amount_cents<>checkout.amount_cents THEN RAISE EXCEPTION 'CONTRACT_STRIPE_PAYMENT_MISMATCH'; END IF;
        -- A prepaid Stripe checkout is authorized only after the milestone at reserve time.
        -- Replaying that authorization when reconciling a captured payment preserves the receipt
        -- even if attendance is corrected while the checkout is open.
        IF threshold>0 AND NOT (prepaid AND p_stripe) THEN
            SELECT coalesce(sum(extract(epoch FROM s.end_at-s.start_at)/2700),0) INTO completed
            FROM public.reservations r JOIN public.slots s ON s.id=r.slot_id
            LEFT JOIN public.lesson_attendance la ON la.reservation_id=r.id
            WHERE lower(r.email)=lower(c.student_email) AND r.lesson_contract_id=a.lesson_contract_id
              AND s.end_at>s.start_at AND (s.end_at AT TIME ZONE 'Europe/Paris')::date<=paid_on
              AND s.end_at<=CASE WHEN p_stripe THEN received_at ELSE now() END
              AND (la.status='present' OR (prepaid AND la.status IS NULL))
              AND EXISTS (SELECT 1 FROM public.lesson_reports lr
                  WHERE lr.reservation_id=r.id AND lr.published=true AND btrim(lr.summary)<>'')
              AND r.status IN ('upcoming','booked','pending','done','completed');
            IF completed<threshold THEN RAISE EXCEPTION 'CONTRACT_RECEIPT_PROGRESS_REQUIRED'; END IF;
        END IF;
        IF EXISTS (SELECT 1 FROM jsonb_array_elements(stages) WITH ORDINALITY st(value,idx)
          WHERE idx<stage AND (value->>'amount_cents')::int>0 AND CASE WHEN prepaid THEN
              public.professional_confirmed_stage_cents(c.id,idx::integer) IS DISTINCT FROM (value->>'amount_cents')::integer
          ELSE NOT EXISTS (SELECT 1 FROM public.payments p WHERE p.payment_id='contract-review:'||c.id||':'||idx) END)
          THEN RAISE EXCEPTION 'CONTRACT_RECEIPT_PREVIOUS_REQUIRED'; END IF;

        receipt_id := 'contract-review:'||c.id||':'||stage;
        SELECT * INTO recorded FROM public.payments WHERE payment_id=receipt_id;
        IF FOUND THEN
            IF p_stripe OR recorded.metadata->>'reference' IS DISTINCT FROM receipt_reference
               OR recorded.metadata->>'paid_on' IS DISTINCT FROM paid_on::text
               OR recorded.payment_method IS DISTINCT FROM method THEN RAISE EXCEPTION 'CONTRACT_RECEIPT_ALREADY_CONFIRMED'; END IF;
        ELSE
            IF p_stripe THEN
                INSERT INTO public.stripe_payment_ledger(event_id,payment_reference,user_email,amount,source,hours_credited,created_at)
                VALUES(coalesce(stripe_event,receipt_reference),receipt_reference,u.email,amount_cents/100.0,
                    'professional_contract_installment',0,received_at)
                ON CONFLICT (payment_reference) DO NOTHING RETURNING id INTO stripe_ledger_id;
                IF stripe_ledger_id IS NULL THEN RAISE EXCEPTION 'CONTRACT_STRIPE_PAYMENT_MISMATCH'; END IF;
            END IF;
            student_name := btrim(concat_ws(' ',u.prenom,u.nom));
            INSERT INTO public.invoices(invoice_number,user_email,student_name,amount,payment_method,
                description,forfait,hours_purchased,payment_date,lesson_unit_minutes,stripe_payment_intent_id)
            VALUES ('FACT-CON-'||replace(c.id::text,'-','')||'-'||stage,u.email,student_name,amount_cents/100.0,method,
                'Versement '||stage||' · contrat '||c.contract_reference,n.pack,0,received_at,
                45,CASE WHEN p_stripe THEN receipt_reference END) RETURNING id INTO v_invoice;
            INSERT INTO public.payments(amount_eur,currency,pack_id,pack_label,customer_email,user_email,amount,
                payment_method,payment_status,payment_id,user_name,hours_purchased,transmission_type,lesson_unit_minutes,created_at,
                stripe_payment_intent_id,metadata)
            VALUES (amount_cents/100.0,'eur',n.pack,n.pack_label,u.email,u.email,amount_cents/100.0,method,
                'paid',receipt_id,student_name,0,n.transmission_type,45,received_at,CASE WHEN p_stripe THEN receipt_reference END,
                jsonb_build_object('source','contract_review','contract_id',c.id,'invoice_id',v_invoice,'reference',receipt_reference,
                'paid_on',paid_on,'lesson_contract_id',a.lesson_contract_id,
                'confirmed_by',CASE WHEN p_stripe THEN 'stripe' ELSE lower(p_actor) END,'confirmed_at',now())
                || CASE WHEN p_stripe THEN jsonb_build_object('stripe_payment_intent_id',receipt_reference,
                    'stripe_checkout_session_id',checkout_session,'stripe_event_id',stripe_event,'checkout_order_id',checkout.id)
                    ELSE '{}'::jsonb END);
        END IF;
        IF p_stripe THEN
            UPDATE public.contract_installment_checkouts SET status='paid',checkout_session_id=checkout_session,
                payment_intent_id=receipt_reference,paid_at=received_at,stripe_event_id=stripe_event
                WHERE id=checkout.id;
            RETURN jsonb_build_object('ok',true,'duplicate',false,'order_id',checkout.id,'stage',stage,'invoice_id',v_invoice);
        END IF;
        RETURN jsonb_build_object('ok',true,'duplicate',recorded.id IS NOT NULL);
    END IF;

    RETURN jsonb_build_object('active',a.contract_id IS NOT NULL,'payment',CASE WHEN is_self_funded THEN 'stripe' ELSE 'agency' END,'payment_from',due_from,
        'completed_courses',completed,'stages',prior) || credit_status;
END;
$review$;

CREATE OR REPLACE FUNCTION public.manage_contract_review(
    p_contract_id uuid, p_actor text, p_action text, p_receipt jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $admin$
    SELECT public.process_contract_review(p_contract_id,p_actor,p_action,p_receipt,false)
$admin$;

CREATE OR REPLACE FUNCTION public.manage_contract_installment_checkout(
    p_contract_id uuid, p_student_email text, p_action text, p_checkout jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $stripe$
    SELECT public.process_contract_review(p_contract_id,p_student_email,p_action,p_checkout,true)
$stripe$;

CREATE OR REPLACE FUNCTION public.contract_review_holidays(y integer)
RETURNS date[] LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $holidays$
DECLARE
    a integer := y%19; b integer := y/100; c integer := y%100;
    h integer := (19*a+b-b/4-(b-(b+8)/25+1)/3+15)%30;
    l integer := (32+2*(b%4)+2*(c/4)-h-c%4)%7;
    e integer := h+l-7*((a+11*h+22*l)/451)+114;
    easter date := make_date(y,e/31,e%31+1);
BEGIN
    RETURN ARRAY[make_date(y,1,1),easter+1,make_date(y,5,1),make_date(y,5,8),easter+39,easter+50,
        make_date(y,7,14),make_date(y,8,15),make_date(y,11,1),make_date(y,11,11),make_date(y,12,25)];
END;
$holidays$;

REVOKE ALL ON FUNCTION public.manage_contract_review(uuid,text,text,jsonb),
    public.manage_contract_installment_checkout(uuid,text,text,jsonb), public.contract_review_holidays(integer)
FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.process_contract_review(uuid,text,text,jsonb,boolean)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.manage_contract_review(uuid,text,text,jsonb),
    public.manage_contract_installment_checkout(uuid,text,text,jsonb) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
