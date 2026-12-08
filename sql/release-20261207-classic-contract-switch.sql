BEGIN;
SET LOCAL lock_timeout = '5s';

-- The semantic change of contract and the lesson balance are separate. The
-- original contract, lessons and receipts keep their IDs and remain visible.
CREATE TABLE public.classic_contract_switches (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id text NOT NULL,
    student_email text NOT NULL,
    original_contract_id uuid NOT NULL REFERENCES public.student_contracts(id),
    lesson_contract_id uuid NOT NULL REFERENCES public.lesson_contracts(id),
    new_contract_id uuid UNIQUE REFERENCES public.student_contracts(id),
    state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved','declined','activated','payment_review')),
    reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
    requested_at timestamptz NOT NULL DEFAULT now(),
    personal_choice text CHECK (personal_choice IN ('selection_error','purpose_changed')),
    personal_choice_at timestamptz,
    approval_reason text,
    approved_by text,
    approved_at timestamptz,
    approval_source text CHECK (approval_source IN ('manual','automatic')),
    automatic_policy_id uuid REFERENCES public.school_contract_automatic_approval_policies(id),
    automatic_receipt_evidence jsonb,
    closed_by text,
    closed_at timestamptz,
    decline_reason text,
    total_cents integer,
    paid_cents integer,
    checkout_order_id uuid UNIQUE,
    checkout_session_id text UNIQUE,
    checkout_created_at timestamptz,
    checkout_expires_at timestamptz,
    payment_intent_id text UNIQUE,
    stripe_event_id text,
    paid_at timestamptz,
    invoice_id uuid UNIQUE REFERENCES public.invoices(id),
    activated_at timestamptz,
    CHECK (total_cents IS NULL OR total_cents > 0),
    CHECK (paid_cents IS NULL OR paid_cents BETWEEN 0 AND total_cents),
    CHECK (num_nonnulls(personal_choice,personal_choice_at) IN (0,2)),
    CHECK (state NOT IN ('approved','activated','payment_review') OR
        num_nonnulls(approved_by,approval_reason,approved_at,approval_source,total_cents,paid_cents)=6),
    CHECK ((approval_source IS DISTINCT FROM 'automatic' AND num_nonnulls(automatic_policy_id,automatic_receipt_evidence)=0)
        OR (approval_source='automatic' AND num_nonnulls(automatic_policy_id,automatic_receipt_evidence,personal_choice)=3)),
    CHECK (state <> 'activated' OR (new_contract_id IS NOT NULL AND activated_at IS NOT NULL
        AND ((paid_cents=total_cents AND payment_intent_id IS NULL) OR
            num_nonnulls(payment_intent_id,paid_at,invoice_id)=3))),
    CHECK (state <> 'payment_review' OR num_nonnulls(payment_intent_id,paid_at,invoice_id)=3),
    CHECK (checkout_order_id IS NULL OR num_nonnulls(checkout_created_at,checkout_expires_at)=2)
);
CREATE UNIQUE INDEX classic_contract_switch_one_open
    ON public.classic_contract_switches(lesson_contract_id)
    WHERE state IN ('pending','approved','activated','payment_review');
CREATE INDEX classic_contract_switch_student
    ON public.classic_contract_switches(student_id,requested_at DESC);
CREATE INDEX classic_contract_switch_original
    ON public.classic_contract_switches(original_contract_id) WHERE state IN ('approved','activated','payment_review');

ALTER TABLE public.classic_contract_switches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.classic_contract_switches FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.classic_contract_switch_signature(p_contract_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $signature$
    SELECT EXISTS (
        SELECT 1 FROM public.student_contracts c
        JOIN public.student_contract_decisions d ON d.contract_id=c.id AND d.decision='accepted'
        WHERE c.id=p_contract_id AND lower(d.student_email)=lower(c.student_email)
          AND d.pdf_sha256=c.pdf_sha256 AND d.signed_pdf_path IS NOT NULL
          AND c.school_signed_at>=d.decided_at AND c.school_signed_at<=now()
          AND c.school_signed_pdf_path IS NOT NULL
          AND c.school_signed_pdf_sha256 ~ '^[a-f0-9]{64}$'
          AND public.school_contract_has_documented_approval(c)
          AND (c.contract_data#>>'{student,is_minor}'='false'
               OR (c.contract_data#>>'{student,is_minor}'='true' AND d.representative_confirmed IS TRUE))
    );
$signature$;

CREATE FUNCTION public.classic_contract_switch_balance(p_contract_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $balance$
    WITH contract AS (
        SELECT CASE WHEN c.contract_data#>>'{pricing,total_cents}' ~ '^[1-9][0-9]{0,8}$'
                    THEN (c.contract_data#>>'{pricing,total_cents}')::integer END AS total
        FROM public.student_contracts c WHERE c.id=p_contract_id
    ), receipts AS (
        SELECT coalesce(sum(public.professional_confirmed_stage_cents(p_contract_id,s)),0)::integer AS verified
        FROM generate_series(1,3) s
    ), claimed AS (
        SELECT coalesce((SELECT sum(amount_cents) FROM public.contract_installment_checkouts
                    WHERE contract_id=p_contract_id AND status='paid'),0)
             + coalesce((SELECT sum(amount_cents) FROM public.professional_agency_payments
                    WHERE contract_id=p_contract_id AND paid_on IS NOT NULL),0) AS total
    )
    SELECT jsonb_build_object('total_cents',contract.total,'paid_cents',receipts.verified,
        'valid',contract.total>0 AND receipts.verified BETWEEN 0 AND contract.total
            AND receipts.verified=claimed.total
            AND NOT EXISTS (
                SELECT 1 FROM public.payments p
                WHERE p.payment_id LIKE 'contract-review:'||p_contract_id::text||':%'
                  AND NOT EXISTS (
                    SELECT 1 FROM public.contract_installment_checkouts o
                    WHERE o.contract_id=p_contract_id AND o.status='paid'
                      AND p.payment_id='contract-review:'||o.contract_id::text||':'||o.stage
                      AND p.stripe_payment_intent_id=o.payment_intent_id
                  )
            ))
    FROM contract CROSS JOIN receipts CROSS JOIN claimed;
$balance$;

-- Payment-intent identities stay in the trusted worker/RPC exchange. The
-- worker verifies capture and reversals with Stripe before returning this set.
CREATE FUNCTION public.classic_contract_switch_stripe_receipts(p_contract_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $stripe_receipts$
    SELECT coalesce(jsonb_agg(jsonb_build_object('payment_intent_id',o.payment_intent_id,
        'amount_cents',o.amount_cents,'order_id',o.id,'stage',o.stage,
        'student_email',o.student_email,'contract_id',o.contract_id) ORDER BY o.id),'[]'::jsonb)
    FROM public.contract_installment_checkouts o WHERE o.contract_id=p_contract_id AND o.status='paid';
$stripe_receipts$;

CREATE FUNCTION public.classic_contract_switch_view(s public.classic_contract_switches, p_checkout boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $view$
    WITH balance AS (
        SELECT coalesce(s.total_cents,(b->>'total_cents')::integer) AS total,
            coalesce(s.paid_cents,(b->>'paid_cents')::integer) AS paid,
            public.classic_contract_switch_signature(s.new_contract_id) AS signed
        FROM public.classic_contract_switch_balance(s.original_contract_id) b
    ), usage AS (
        SELECT coalesce(sum(extract(epoch FROM slot.end_at-slot.start_at)/2700)
                    FILTER (WHERE slot.end_at<=now()),0) AS completed,
            coalesce(sum(extract(epoch FROM slot.end_at-slot.start_at)/2700)
                    FILTER (WHERE slot.end_at>now()),0) AS reserved
        FROM public.reservations r
        JOIN public.slots slot ON slot.id=r.slot_id AND slot.end_at>slot.start_at
        LEFT JOIN public.lesson_attendance a ON a.reservation_id=r.id
        WHERE r.lesson_contract_id=s.lesson_contract_id AND lower(r.email)=s.student_email
          AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
          AND (slot.end_at>now() OR (a.status='present' OR (a.status IS NULL AND r.status IN ('done','completed'))))
    )
    SELECT jsonb_build_object('id',s.id,'email',s.student_email,'state',s.state,'reason',s.reason,
        'personal_choice',s.personal_choice,'approval_source',s.approval_source,
        'requested_at',s.requested_at,'approved_at',s.approved_at,'approved_by',s.approved_by,
        'approval_reason',s.approval_reason,'decline_reason',s.decline_reason,'original_contract_id',s.original_contract_id,
        'lesson_contract_id',s.lesson_contract_id,'new_contract_id',s.new_contract_id,
        'total_cents',balance.total,'paid_cents',balance.paid,'remaining_cents',balance.total-balance.paid,
        'signed',balance.signed,'can_pay',s.state='approved' AND balance.signed AND balance.total>balance.paid,
        'completed_courses',usage.completed,'reserved_courses',usage.reserved,'activated_at',s.activated_at)
    || CASE WHEN p_checkout THEN jsonb_build_object('order_id',s.checkout_order_id,
        'checkout_session_id',s.checkout_session_id,'created_at',s.checkout_created_at,
        'expires_at',s.checkout_expires_at,'invoice_id',s.invoice_id) ELSE '{}'::jsonb END
    FROM balance CROSS JOIN usage;
$view$;

-- Allow the existing delegated signature service to countersign this exact
-- authorized document. The switchover itself still requires final payment.
DO $approval_document$
DECLARE d text := pg_get_functiondef('public.school_contract_eligible_for_automatic_approval(public.student_contracts)'::regprocedure);
    anchor text := 'public.contract_document_from_student_registration(c.contract_data)';
BEGIN
    IF length(d)-length(replace(d,anchor,''))<>length(anchor) THEN
        RAISE EXCEPTION 'CLASSIC_SWITCH_APPROVAL_BASELINE_REQUIRED';
    END IF;
    EXECUTE replace(d,anchor,$clause$(public.contract_document_from_student_registration(c.contract_data)
      OR (c.contract_data#>>'{traceability,registration_origin}'='classic_contract_switch'
          AND c.contract_data#>>'{framework,purpose}'='personal'
          AND c.contract_data#>>'{traceability,classic_contract_switch_id}' ~ '^[a-f0-9-]{36}$'))$clause$);
END;
$approval_document$;

-- A newer evaluation for another gearbox cannot invalidate an approved
-- replacement of the same pack. Keep the existing selection everywhere else.
DO $matching_evaluation$
DECLARE
    routine record;
    definition text;
    anchor text;
    classic_only text := 'c.contract_data#>>''{traceability,registration_origin}''';
BEGIN
    FOR routine IN SELECT * FROM (VALUES
        ('public.record_verified_pupil_contract_signature(uuid,text,jsonb)','lower(p_email)'),
        ('public.record_school_contract_signature(uuid,text,jsonb)','lower(c.student_email)'),
        ('public.record_minor_pupil_signature(uuid,text,jsonb)','pupil_email')
    ) AS targets(signature, actor) LOOP
        definition:=replace(pg_get_functiondef(to_regprocedure(routine.signature)),E'\r\n',E'\n');
        anchor:='FROM public.student_evaluations WHERE lower(student_email)='||routine.actor||
            E'\n  ORDER BY evaluated_at DESC,created_at DESC LIMIT 1';
        IF definition IS NULL OR length(definition)-length(replace(definition,anchor,''))<>length(anchor) THEN
            RAISE EXCEPTION 'CLASSIC_SWITCH_SIGNATURE_BASELINE_REQUIRED: %',routine.signature;
        END IF;
        EXECUTE replace(definition,anchor,'FROM public.student_evaluations WHERE lower(student_email)='||routine.actor||
            E'\n  AND ('||classic_only||' IS DISTINCT FROM ''classic_contract_switch'' OR transmission=c.contract_data#>>''{training,transmission}'')'||
            E'\n  ORDER BY evaluated_at DESC,created_at DESC, CASE WHEN '||classic_only||
            ' = ''classic_contract_switch'' THEN id END DESC LIMIT 1');
    END LOOP;
END;
$matching_evaluation$;

-- Freeze charges to the original agreement once its replacement is approved.
-- An old, already-recorded webhook can still be acknowledged idempotently.
DO $old_charges$
DECLARE d text := pg_get_functiondef('public.process_contract_review(uuid,text,text,jsonb,boolean)'::regprocedure);
    anchor text := '    fw := c.contract_data->''framework'';';
BEGIN
    IF length(d)-length(replace(d,anchor,''))<>length(anchor) THEN
        RAISE EXCEPTION 'CLASSIC_SWITCH_CONTRACT_REVIEW_BASELINE_REQUIRED';
    END IF;
    EXECUTE replace(d,anchor,$gate$    IF p_action<>'status' AND EXISTS (
        SELECT 1 FROM public.classic_contract_switches s
        WHERE s.original_contract_id=c.id AND s.state IN ('approved','activated','payment_review')
    ) AND NOT (p_stripe AND p_action='settle' AND EXISTS (
        SELECT 1 FROM public.contract_installment_checkouts o
        WHERE o.contract_id=c.id AND o.status='paid' AND o.id::text=p_receipt->>'order_id'
    )) THEN RAISE EXCEPTION 'CONTRACT_PAYMENT_CLASSIC_SWITCH'; END IF;
$gate$ || anchor);
END;
$old_charges$;

-- Booking keeps its original balance until activation, including the old
-- professional cap. A signed pending replacement does not change policy.
DO $consumer_start$
DECLARE d text := pg_get_functiondef('public.consumer_lesson_start_state(text)'::regprocedure);
    anchor text := '       AND pupil_choice.decision = ''accepted'' AND pupil_choice.signed_pdf_path IS NOT NULL';
BEGIN
    IF length(d)-length(replace(d,anchor,''))<>length(anchor) THEN
        RAISE EXCEPTION 'CLASSIC_SWITCH_CONSUMER_START_BASELINE_REQUIRED';
    END IF;
    EXECUTE replace(d,anchor,anchor||$gate$
       AND (contract.contract_data#>>'{traceability,registration_origin}' IS DISTINCT FROM 'classic_contract_switch'
            OR EXISTS (SELECT 1 FROM public.classic_contract_switches s
                WHERE s.new_contract_id=contract.id AND s.state='activated'))$gate$);
END;
$consumer_start$;

DO $booking_credit$
DECLARE d text := pg_get_functiondef('public.professional_booking_credit(uuid)'::regprocedure);
    anchor text := '    WHERE a.lesson_contract_id=p_lesson_contract_id';
BEGIN
    IF length(d)-length(replace(d,anchor,''))<>length(anchor) THEN
        RAISE EXCEPTION 'CLASSIC_SWITCH_BOOKING_BASELINE_REQUIRED';
    END IF;
    EXECUTE replace(d,anchor,anchor||$gate$
      AND NOT EXISTS (SELECT 1 FROM public.classic_contract_switches s
         WHERE s.original_contract_id=a.contract_id AND s.state='activated')$gate$);
END;
$booking_credit$;

DO $professional_service$
DECLARE d text := pg_get_functiondef('public.active_professional_contract_for_service(text)'::regprocedure);
    anchor text := '    WHERE lower(u.email)=lower(btrim(p_email))';
BEGIN
    IF length(d)-length(replace(d,anchor,''))<>length(anchor) THEN
        RAISE EXCEPTION 'CLASSIC_SWITCH_PROFESSIONAL_BASELINE_REQUIRED';
    END IF;
    EXECUTE replace(d,anchor,anchor||$gate$
      AND NOT EXISTS (SELECT 1 FROM public.classic_contract_switches s
         WHERE s.original_contract_id=a.contract_id AND s.state='activated')$gate$);
END;
$professional_service$;

CREATE FUNCTION public.manage_classic_contract_switch(
    p_action text, p_actor_email text, p_switch_id uuid DEFAULT NULL, p_data jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $switch$
DECLARE
    address text := lower(btrim(p_actor_email));
    reason_text text := btrim(p_data->>'reason');
    personal_choice text := p_data->>'personal_choice';
    u public.users%ROWTYPE;
    c public.student_contracts%ROWTYPE;
    replacement public.student_contracts%ROWTYPE;
    s public.classic_contract_switches%ROWTYPE;
    lesson public.lesson_contracts%ROWTYPE;
    automatic_policy public.school_contract_automatic_approval_policies%ROWTYPE;
    operator_name text;
    original_id uuid;
    replacement_id uuid;
    current_balance jsonb;
    snapshot_ok boolean := false;
    order_id uuid;
    session_id text;
    intent_id text;
    event_id text;
    received_at timestamptz;
    amount_due integer;
    invoice uuid;
    invoice_pack text;
    invoice_lesson_minutes integer;
    student_name text;
    payment_ref text;
    duplicate boolean := false;
    balance_requires_review boolean;
    previous_invoice_review text;
    view_result jsonb;
    prior_invoices jsonb;
    stripe_receipts jsonb;
    document_approval jsonb;
BEGIN
    IF coalesce(address,'')='' OR coalesce(jsonb_typeof(p_data),'')<>'object' THEN
        RAISE EXCEPTION 'FORBIDDEN';
    END IF;
    IF p_action IN ('list','approve','decline') AND NOT EXISTS (
        SELECT 1 FROM public.users a WHERE lower(a.email)=address AND a.is_admin IS TRUE AND a.account_deleted_at IS NULL
    ) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;

    IF p_action='list' THEN
        SELECT coalesce(jsonb_agg(public.classic_contract_switch_view(r.item) ORDER BY (r.item).requested_at DESC),'[]'::jsonb)
        INTO view_result
        FROM (SELECT x AS item FROM public.classic_contract_switches x
              ORDER BY (x.state IN ('pending','approved','payment_review')) DESC,x.requested_at DESC LIMIT 200) r;
        RETURN jsonb_build_object('ok',true,'requests',view_result);
    END IF;

    IF p_action IN ('status','request') THEN
        SELECT * INTO u FROM public.users
        WHERE lower(email)=address AND account_deleted_at IS NULL AND NOT coalesce(is_admin,false)
          AND NOT coalesce(is_moniteur,false);
        IF NOT FOUND THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
        IF p_switch_id IS NOT NULL THEN
            SELECT * INTO s FROM public.classic_contract_switches x WHERE x.id=p_switch_id AND x.student_id=u.id::text;
            IF NOT FOUND THEN RAISE EXCEPTION 'CLASSIC_SWITCH_NOT_FOUND'; END IF;
        ELSE
            SELECT * INTO s FROM public.classic_contract_switches x WHERE x.student_id=u.id::text
               AND x.lesson_contract_id=u.active_lesson_contract_id
            ORDER BY x.requested_at DESC LIMIT 1;
        END IF;
        SELECT o.id INTO original_id
        FROM public.contract_review_accounts a
        JOIN public.lesson_contracts l ON l.id=a.lesson_contract_id AND l.status='active' AND lower(l.user_email)=address
        JOIN public.student_contracts o ON o.id=a.contract_id AND o.student_id=u.id::text AND lower(o.student_email)=address
        WHERE a.lesson_contract_id=u.active_lesson_contract_id AND o.contract_data#>>'{framework,purpose}'='professional'
          AND o.contract_data#>>'{framework,payer}'='student' AND (u.contract_student_details#>>'{contract_framework,purpose}') IS DISTINCT FROM 'personal';

        IF p_action='status' THEN
            RETURN jsonb_build_object('ok',true,'eligible',original_id IS NOT NULL AND
                (s.id IS NULL OR s.state IN ('pending','approved','declined')),
                'switch',CASE WHEN s.id IS NOT NULL THEN public.classic_contract_switch_view(s,true) END);
        END IF;
        IF s.id IS NOT NULL AND s.state IN ('pending','approved','activated','payment_review')
            AND NOT (s.state='pending' AND s.personal_choice IS NULL AND personal_choice IS NOT NULL) THEN
            RETURN jsonb_build_object('ok',true,'eligible',s.state IN ('pending','approved'),
                'switch',public.classic_contract_switch_view(s,true));
        END IF;
        IF original_id IS NULL THEN RAISE EXCEPTION 'CLASSIC_SWITCH_NOT_ELIGIBLE'; END IF;
        IF p_data->'confirmed' IS DISTINCT FROM 'true'::jsonb OR coalesce(length(reason_text),0) NOT BETWEEN 5 AND 1000
            OR (personal_choice IS NOT NULL AND personal_choice NOT IN ('selection_error','purpose_changed')) THEN
            RAISE EXCEPTION 'CLASSIC_SWITCH_INVALID_REQUEST';
        END IF;
        -- Professional receipts take the contract row lock before the learner.
        SELECT * INTO STRICT c FROM public.student_contracts WHERE id=original_id FOR UPDATE;
        SELECT * INTO STRICT u FROM public.users WHERE id::text=c.student_id FOR UPDATE;
        IF lower(u.email)<>address OR u.account_deleted_at IS NOT NULL OR NOT EXISTS (
            SELECT 1 FROM public.contract_review_accounts a
            JOIN public.lesson_contracts l ON l.id=a.lesson_contract_id AND l.status='active' AND lower(l.user_email)=address
            WHERE a.contract_id=c.id AND a.lesson_contract_id=u.active_lesson_contract_id
        ) THEN RAISE EXCEPTION 'CLASSIC_SWITCH_CHANGED'; END IF;
        INSERT INTO public.classic_contract_switches AS existing
            (student_id,student_email,original_contract_id,lesson_contract_id,reason,personal_choice,personal_choice_at)
        VALUES(u.id::text,address,c.id,u.active_lesson_contract_id,reason_text,personal_choice,
            CASE WHEN personal_choice IS NOT NULL THEN clock_timestamp() END)
        ON CONFLICT (lesson_contract_id) WHERE state IN ('pending','approved','activated','payment_review')
        DO UPDATE SET personal_choice=EXCLUDED.personal_choice,personal_choice_at=EXCLUDED.personal_choice_at,reason=EXCLUDED.reason
            WHERE existing.state='pending' AND existing.personal_choice IS NULL AND EXCLUDED.personal_choice IS NOT NULL
                AND existing.student_id=EXCLUDED.student_id AND existing.student_email=EXCLUDED.student_email
                AND existing.original_contract_id=EXCLUDED.original_contract_id
        RETURNING * INTO s;
        IF NOT FOUND THEN
            SELECT * INTO STRICT s FROM public.classic_contract_switches x WHERE x.student_id=u.id::text
                AND x.lesson_contract_id=u.active_lesson_contract_id AND x.state IN ('pending','approved','activated','payment_review');
        END IF;
        RETURN jsonb_build_object('ok',true,'eligible',s.state IN ('pending','approved'),
            'switch',public.classic_contract_switch_view(s,true));
    END IF;

    IF coalesce(p_action,'') NOT IN ('approve','auto_check','auto_approve','decline','attach_document','activate','reserve',
        'attach','expire','expire_unattached','settle','cancel') THEN
        RAISE EXCEPTION 'CLASSIC_SWITCH_INVALID_ACTION';
    END IF;
    SELECT * INTO s FROM public.classic_contract_switches x WHERE x.id=p_switch_id;
    IF NOT FOUND OR (p_action NOT IN ('approve','decline','attach_document') AND s.student_email<>address)
        OR (p_action='attach_document' AND address IS DISTINCT FROM s.approved_by AND address IS DISTINCT FROM s.student_email)
    THEN RAISE EXCEPTION 'CLASSIC_SWITCH_NOT_FOUND'; END IF;

    SELECT * INTO STRICT c FROM public.student_contracts WHERE id=s.original_contract_id FOR UPDATE;
    replacement_id:=s.new_contract_id;
    IF p_action='attach_document' THEN
        replacement_id:=coalesce(p_data->>'new_contract_id',p_data->>'contract_id')::uuid;
    END IF;
    IF replacement_id IS NOT NULL THEN
        SELECT * INTO replacement FROM public.student_contracts WHERE id=replacement_id FOR UPDATE;
    END IF;
    SELECT * INTO STRICT u FROM public.users WHERE id::text=s.student_id FOR UPDATE;
    SELECT * INTO STRICT s FROM public.classic_contract_switches x WHERE x.id=p_switch_id FOR UPDATE;
    SELECT * INTO lesson FROM public.lesson_contracts l WHERE l.id=s.lesson_contract_id FOR SHARE;
    IF s.new_contract_id IS NOT NULL AND replacement.id IS DISTINCT FROM s.new_contract_id THEN
        RAISE EXCEPTION 'CLASSIC_SWITCH_CHANGED';
    END IF;
    current_balance:=public.classic_contract_switch_balance(c.id);
    snapshot_ok:=coalesce(u.account_deleted_at IS NULL AND u.active_lesson_contract_id=s.lesson_contract_id
        AND lower(u.email)=s.student_email AND lower(c.student_email)=s.student_email
        AND lesson.status='active' AND lower(lesson.user_email)=s.student_email
        AND u.forfait=lesson.forfait AND lesson.forfait=c.contract_data#>>'{training,pack_id}'
        AND c.contract_data#>>'{framework,purpose}'='professional' AND c.contract_data#>>'{framework,payer}'='student'
        AND EXISTS(SELECT 1 FROM public.contract_review_accounts a WHERE a.contract_id=c.id AND a.lesson_contract_id=lesson.id)
        AND (current_balance->>'valid')::boolean IS TRUE
        AND (s.total_cents IS NULL OR s.total_cents=(current_balance->>'total_cents')::integer)
        AND (s.paid_cents IS NULL OR s.paid_cents=(current_balance->>'paid_cents')::integer),false);
    amount_due:=s.total_cents-s.paid_cents;

    IF p_action IN ('approve','auto_check','auto_approve') THEN
        IF s.state IN ('activated','payment_review') THEN RETURN public.classic_contract_switch_view(s); END IF;
        IF NOT snapshot_ok THEN RAISE EXCEPTION 'CLASSIC_SWITCH_CHANGED'; END IF;
        IF p_action='approve' AND s.personal_choice IS NOT NULL AND s.new_contract_id IS NULL THEN
            RAISE EXCEPTION 'CLASSIC_SWITCH_AUTOMATIC_CHECK_REQUIRED';
        END IF;
        IF p_action='approve' AND s.state='approved' THEN
            IF s.approved_by<>address THEN RAISE EXCEPTION 'CLASSIC_SWITCH_APPROVER_REQUIRED'; END IF;
            RETURN public.classic_contract_switch_view(s);
        END IF;
        IF p_action='auto_approve' AND s.state='approved' AND s.approval_source='automatic' THEN
            RETURN public.classic_contract_switch_view(s);
        END IF;
        IF s.state<>'pending' AND (p_action<>'auto_check' OR s.state<>'approved' OR s.approval_source<>'automatic')
        THEN RAISE EXCEPTION 'CLASSIC_SWITCH_NOT_READY'; END IF;

        -- The office reconciles and, where needed, returns any unsent cheque
        -- and expires any open Stripe session before freezing the old schedule.
        IF EXISTS(SELECT 1 FROM public.contract_installment_checkouts o WHERE o.contract_id=c.id AND o.status='pending')
            OR EXISTS(SELECT 1 FROM public.professional_agency_payments e WHERE e.contract_id=c.id AND e.paid_on IS NULL)
            OR EXISTS(SELECT 1 FROM public.professional_pack_renewals r
                WHERE r.student_id=s.student_id AND r.activated_at IS NULL AND r.closed_at IS NULL)
            OR EXISTS(SELECT 1 FROM public.pack_purchase_orders o
                WHERE lower(o.user_email)=s.student_email AND (o.status='paid_pending_review'
                  OR (o.status='awaiting_payment' AND o.expires_at>now()))) THEN
            RAISE EXCEPTION 'CLASSIC_SWITCH_PAYMENT_PENDING';
        END IF;

        IF p_action IN ('auto_check','auto_approve') THEN
            IF s.personal_choice IS NULL THEN RAISE EXCEPTION 'CLASSIC_SWITCH_PERSONAL_CHOICE_REQUIRED'; END IF;
            IF NOT public.classic_contract_switch_signature(c.id)
                OR coalesce(c.contract_data#>'{document,internal_funding_draft}','false')='true'::jsonb
                OR nullif(btrim(c.contract_data#>>'{framework,agreement_reference}'),'') IS NOT NULL
                OR to_regprocedure('public.classic_switch_prior_invoices(uuid)') IS NULL THEN
                RAISE EXCEPTION 'CLASSIC_SWITCH_AUTO_RECONCILIATION_REQUIRED';
            END IF;
            IF EXISTS(SELECT 1 FROM public.student_pack_change_orders o WHERE lower(o.user_email)=s.student_email
                AND (o.status IN ('paid_pending_activation','paid_pending_review')
                     OR (o.status='awaiting_payment' AND o.expires_at>now()))) THEN
                RAISE EXCEPTION 'CLASSIC_SWITCH_PAYMENT_PENDING';
            END IF;
            prior_invoices:=public.classic_switch_prior_invoices(c.id);
            IF (SELECT coalesce(sum((item->>'amount_cents')::bigint),0) FROM jsonb_array_elements(prior_invoices) item)
                IS DISTINCT FROM (current_balance->>'paid_cents')::bigint
                OR EXISTS(SELECT 1 FROM jsonb_array_elements(prior_invoices) item
                    JOIN public.invoices old ON old.invoice_number=item->>'invoice_number'
                        AND lower(old.user_email)=s.student_email
                    JOIN public.invoices superseding ON old.id=ANY(superseding.supersedes_invoice_ids))
                OR EXISTS(SELECT 1 FROM public.professional_agency_payments e WHERE e.contract_id=c.id AND e.paid_on IS NOT NULL
                    AND (e.paid_on>(now() AT TIME ZONE 'Europe/Paris')::date OR e.confirmed_at>now()))
                OR EXISTS(SELECT 1 FROM public.contract_installment_checkouts o WHERE o.contract_id=c.id AND o.status='paid'
                    AND (o.payment_intent_id IS NULL OR o.paid_at>now())) THEN
                RAISE EXCEPTION 'CLASSIC_SWITCH_AUTO_RECONCILIATION_REQUIRED';
            END IF;

            -- A completed countersignature remains valid when a standing
            -- policy is later withdrawn, but an unsigned replacement needs it.
            IF s.state='pending' OR NOT public.classic_contract_switch_signature(s.new_contract_id) THEN
                SELECT settings->>'operator_name' INTO operator_name FROM public.school_contract_settings
                WHERE id='main' AND verified_at IS NOT NULL FOR SHARE;
                SELECT p.* INTO automatic_policy FROM public.school_contract_automatic_approval_policies p
                    JOIN public.users signer ON signer.id::text=p.approver_user_id AND lower(signer.email)=p.approver_email
                        AND signer.is_admin IS TRUE AND signer.account_deleted_at IS NULL
                WHERE p.revoked_at IS NULL AND p.approved_at<=now() AND operator_name IS NOT NULL
                    AND p.template_version='2026-11-14-online-standard-v1'
                    AND p.stamp_id='breteuil-owner-stamp-20261114-v2'
                    AND p.stamp_sha256='cc332aa3be9b6fe6c36c44b9fd4e96bd0bb017038203a50d65bf1777339dd7ee'
                    AND public.school_contract_approval_name(p.approver_name)=public.school_contract_approval_name(operator_name)
                    AND (s.automatic_policy_id IS NULL OR p.id=s.automatic_policy_id)
                FOR SHARE OF p;
                IF NOT FOUND THEN RAISE EXCEPTION 'CLASSIC_SWITCH_AUTO_POLICY_UNAVAILABLE'; END IF;
            END IF;

            stripe_receipts:=public.classic_contract_switch_stripe_receipts(c.id);
            IF p_action='auto_check' THEN
                RETURN public.classic_contract_switch_view(s,true)||jsonb_build_object('receipts',stripe_receipts);
            END IF;
            IF p_data->'receipts' IS DISTINCT FROM stripe_receipts THEN
                RAISE EXCEPTION 'CLASSIC_SWITCH_AUTO_RECONCILIATION_REQUIRED';
            END IF;
            UPDATE public.classic_contract_switches SET state='approved',approved_at=clock_timestamp(),
                approved_by=automatic_policy.approver_email,approval_source='automatic',automatic_policy_id=automatic_policy.id,
                approval_reason='Déclaration de parcours personnel et décompte vérifiés automatiquement',
                automatic_receipt_evidence=jsonb_build_object('version',1,'verified_at',clock_timestamp(),
                    'stripe_receipts',stripe_receipts,'prior_invoices',prior_invoices),
                total_cents=(current_balance->>'total_cents')::integer,paid_cents=(current_balance->>'paid_cents')::integer
            WHERE id=s.id RETURNING * INTO s;
            RETURN public.classic_contract_switch_view(s);
        END IF;

        IF p_data->'confirmed' IS DISTINCT FROM 'true'::jsonb OR coalesce(length(reason_text),0) NOT BETWEEN 5 AND 1000
        THEN RAISE EXCEPTION 'CLASSIC_SWITCH_INVALID_APPROVAL'; END IF;
        SELECT settings->>'operator_name' INTO operator_name FROM public.school_contract_settings
        WHERE id='main' AND verified_at IS NOT NULL;
        BEGIN
            PERFORM public.school_contract_approval_actor(address,operator_name);
        EXCEPTION WHEN raise_exception THEN
            IF SQLERRM <> 'SCHOOL_APPROVER_NOT_AUTHORIZED' THEN RAISE; END IF;
            RAISE EXCEPTION 'CLASSIC_SWITCH_APPROVER_REQUIRED';
        END;
        UPDATE public.classic_contract_switches SET state='approved',approved_at=clock_timestamp(),
            approved_by=address,approval_source='manual',approval_reason=reason_text,total_cents=(current_balance->>'total_cents')::integer,
            paid_cents=(current_balance->>'paid_cents')::integer
        WHERE id=s.id RETURNING * INTO s;
        RETURN public.classic_contract_switch_view(s);
    END IF;

    IF p_action IN ('decline','cancel') THEN
        IF s.state='declined' THEN RETURN public.classic_contract_switch_view(s); END IF;
        IF s.state NOT IN ('pending','approved') OR s.checkout_order_id IS NOT NULL
            OR EXISTS(SELECT 1 FROM public.student_contract_decisions d WHERE d.contract_id=s.new_contract_id AND d.decision='accepted')
            OR (p_action='cancel' AND EXISTS(SELECT 1 FROM public.minor_contract_signature_requests m
                WHERE m.contract_id=s.new_contract_id AND m.pupil_signed_at IS NOT NULL)) THEN
            RAISE EXCEPTION 'CLASSIC_SWITCH_NOT_READY';
        END IF;
        IF p_action='cancel' THEN
            IF NOT EXISTS(SELECT 1 FROM public.student_contract_decisions d WHERE d.contract_id=s.new_contract_id
                AND d.decision='declined' AND lower(d.student_email)=address)
                AND NOT ((s.state='pending' AND s.personal_choice IS NOT NULL)
                    OR (s.state='approved' AND s.approval_source='automatic')) THEN
                RAISE EXCEPTION 'CLASSIC_SWITCH_NOT_READY';
            END IF;
            reason_text:='Changement de contrat annulé par l’élève';
        END IF;
        IF coalesce(length(reason_text),0) NOT BETWEEN 5 AND 1000 THEN
            RAISE EXCEPTION 'CLASSIC_SWITCH_INVALID_REQUEST';
        END IF;
        UPDATE public.classic_contract_switches SET state='declined',closed_at=clock_timestamp(),
            closed_by=address,decline_reason=reason_text WHERE id=s.id RETURNING * INTO s;
        RETURN public.classic_contract_switch_view(s);
    END IF;

    IF p_action='attach_document' THEN
        IF s.new_contract_id=replacement_id AND replacement_id IS NOT NULL THEN
            RETURN public.classic_contract_switch_view(s);
        END IF;
        IF s.state<>'approved' OR NOT snapshot_ok OR replacement.status IS DISTINCT FROM 'available'
            OR replacement.issued_at<s.approved_at OR replacement.student_id IS DISTINCT FROM s.student_id
            OR lower(replacement.student_email) IS DISTINCT FROM s.student_email
            OR replacement.pdf_sha256 IS NULL OR replacement.storage_path IS NULL
            OR replacement.workflow_key IS DISTINCT FROM 'classic-switch:'||s.id::text
            OR replacement.contract_data#>>'{traceability,registration_origin}' IS DISTINCT FROM 'classic_contract_switch'
            OR replacement.contract_data#>>'{traceability,classic_contract_switch_id}' IS DISTINCT FROM s.id::text
            OR replacement.contract_data#>>'{traceability,previous_student_contract_id}' IS DISTINCT FROM s.original_contract_id::text
            OR replacement.contract_data#>>'{traceability,previous_lesson_contract_id}' IS DISTINCT FROM s.lesson_contract_id::text
            OR replacement.contract_data#>>'{framework,purpose}' IS DISTINCT FROM 'personal'
            OR replacement.contract_data#>>'{framework,payer}' IS DISTINCT FROM 'student'
            OR replacement.contract_data#>>'{framework,conclusion_mode}' IS DISTINCT FROM 'distance'
            OR replacement.contract_data#>>'{training,pack_id}' IS DISTINCT FROM lesson.forfait
            OR replacement.contract_data#>>'{training,practical_lessons}' IS DISTINCT FROM c.contract_data#>>'{training,practical_lessons}'
            OR replacement.contract_data#>>'{training,lesson_unit_minutes}' IS DISTINCT FROM lesson.lesson_unit_minutes::text
            OR replacement.contract_data#>>'{payment,plan}' IS DISTINCT FROM 'single'
            OR replacement.contract_data#>>'{payment,paid_cents}' IS DISTINCT FROM s.paid_cents::text
            OR replacement.contract_data#>>'{payment,total_due_cents}' IS DISTINCT FROM s.total_cents::text
            OR replacement.contract_data#>>'{pricing,total_cents}' IS DISTINCT FROM s.total_cents::text THEN
            RAISE EXCEPTION 'CLASSIC_SWITCH_CHANGED';
        END IF;
        IF s.approval_source='automatic' THEN
            document_approval:=public.resolve_school_contract_advance_approval(replacement,true);
            IF document_approval->>'approval_scope' IS DISTINCT FROM 'template'
                OR document_approval->>'id' IS DISTINCT FROM s.automatic_policy_id::text THEN
                RAISE EXCEPTION 'CLASSIC_SWITCH_AUTO_POLICY_UNAVAILABLE';
            END IF;
        ELSE
            PERFORM public.approve_school_contract_in_advance(replacement.id,s.approved_by,replacement.pdf_sha256);
        END IF;
        UPDATE public.classic_contract_switches SET new_contract_id=replacement.id WHERE id=s.id RETURNING * INTO s;
        RETURN public.classic_contract_switch_view(s);
    END IF;

    IF p_action='settle' THEN
        intent_id:=p_data->>'payment_intent_id';
        session_id:=p_data->>'checkout_session_id';
        order_id:=(p_data->>'order_id')::uuid;
        IF s.checkout_order_id IS NULL OR order_id IS DISTINCT FROM s.checkout_order_id
            OR (s.checkout_session_id IS NOT NULL AND session_id IS DISTINCT FROM s.checkout_session_id)
            OR coalesce(session_id,'') !~ '^cs_[A-Za-z0-9_]{3,240}$'
            OR coalesce(intent_id,'') !~ '^pi_[A-Za-z0-9_]{3,240}$'
            OR p_data->>'currency' IS DISTINCT FROM 'eur'
            OR p_data->>'amount_cents' IS DISTINCT FROM amount_due::text OR amount_due<=0 THEN
            RAISE EXCEPTION 'CLASSIC_SWITCH_CHECKOUT_MISMATCH';
        END IF;
        IF s.payment_intent_id IS NOT NULL THEN
            IF s.payment_intent_id<>intent_id THEN RAISE EXCEPTION 'CLASSIC_SWITCH_CHECKOUT_MISMATCH'; END IF;
            RETURN public.classic_contract_switch_view(s,true)||jsonb_build_object('ok',true,'duplicate',true);
        END IF;

        received_at:=(p_data->>'paid_at')::timestamptz;
        event_id:=nullif(p_data->>'event_id','');
        IF s.state<>'approved' OR received_at IS NULL OR NOT isfinite(received_at)
            OR received_at<date_trunc('second',s.checkout_created_at) OR received_at>clock_timestamp()+interval '1 minute'
            OR (event_id IS NOT NULL AND event_id !~ '^evt_[A-Za-z0-9_]{3,240}$') THEN
            RAISE EXCEPTION 'CLASSIC_SWITCH_CHECKOUT_MISMATCH';
        END IF;
        payment_ref:='classic-switch:'||s.id::text;
        -- The captured payment belongs to the pack on the signed contract,
        -- including when the learner's current pack changed during Checkout.
        invoice_pack:=replacement.contract_data#>>'{training,pack_id}';
        invoice_lesson_minutes:=(replacement.contract_data#>>'{training,lesson_unit_minutes}')::integer;
        student_name:=coalesce(nullif(btrim(concat_ws(' ',replacement.contract_data#>>'{student,first_name}',
            replacement.contract_data#>>'{student,last_name}')),''),btrim(concat_ws(' ',u.prenom,u.nom)));
        balance_requires_review:=NOT snapshot_ok OR NOT public.classic_contract_switch_signature(s.new_contract_id)
            OR (p_data->'prior_receipts_require_review') IS NOT DISTINCT FROM 'true'::jsonb
            OR (s.approval_source='automatic' AND p_data->'receipts' IS DISTINCT FROM public.classic_contract_switch_stripe_receipts(c.id));
        INSERT INTO public.stripe_payment_ledger(event_id,payment_reference,user_email,amount,source,hours_credited,created_at)
        VALUES(coalesce(event_id,intent_id),intent_id,u.email,amount_due/100.0,'classic_contract_switch_balance',0,received_at)
        ON CONFLICT DO NOTHING;
        IF NOT FOUND THEN RAISE EXCEPTION 'CLASSIC_SWITCH_CHECKOUT_MISMATCH'; END IF;
        IF EXISTS(SELECT 1 FROM public.payments p WHERE p.payment_id IN (payment_ref,intent_id) OR p.stripe_payment_intent_id=intent_id)
            OR EXISTS(SELECT 1 FROM public.invoices i WHERE i.stripe_payment_intent_id=intent_id) THEN
            RAISE EXCEPTION 'CLASSIC_SWITCH_CHECKOUT_MISMATCH';
        END IF;
        previous_invoice_review:=coalesce(current_setting('breteuil.classic_switch_review_id',true),'');
        PERFORM set_config('breteuil.classic_switch_review_id',CASE WHEN balance_requires_review THEN s.id::text ELSE '' END,true);
        INSERT INTO public.invoices(invoice_number,user_email,student_name,amount,payment_method,description,forfait,
            hours_purchased,payment_date,lesson_unit_minutes,stripe_payment_intent_id,prior_paid_cents,pack_total_cents,
            issuance_source_reference)
        VALUES('PENDING-'||s.id::text,u.email,student_name,amount_due/100.0,'stripe_card',
            'Solde de formation classique · contrat '||replacement.contract_reference,invoice_pack,
            0,received_at,invoice_lesson_minutes,intent_id,s.paid_cents,s.total_cents,payment_ref)
        RETURNING id INTO invoice;
        PERFORM set_config('breteuil.classic_switch_review_id',previous_invoice_review,true);
        IF invoice IS NULL THEN RAISE EXCEPTION 'CLASSIC_SWITCH_CHECKOUT_MISMATCH'; END IF;
        INSERT INTO public.payments(amount_eur,currency,pack_id,pack_label,customer_email,user_email,amount,
            payment_method,payment_status,payment_id,user_name,hours_purchased,transmission_type,lesson_unit_minutes,created_at,
            stripe_payment_intent_id,metadata)
        VALUES(amount_due/100.0,'eur',invoice_pack,replacement.contract_data#>>'{training,pack_label}',u.email,u.email,
            amount_due/100.0,'stripe_card','paid',payment_ref,student_name,0,u.transmission_type,invoice_lesson_minutes,
            received_at,intent_id,jsonb_build_object('source','classic_contract_switch_balance','switch_id',s.id,
            'contract_id',s.new_contract_id,'original_contract_id',s.original_contract_id,'invoice_id',invoice,
            'prior_paid_cents',s.paid_cents,'lesson_contract_id',s.lesson_contract_id,
            'stripe_checkout_session_id',session_id,'stripe_payment_intent_id',intent_id,'stripe_event_id',event_id,
            'stripe_checkout_email',s.student_email));
        UPDATE public.classic_contract_switches SET checkout_session_id=session_id,payment_intent_id=intent_id,
            stripe_event_id=event_id,paid_at=received_at,invoice_id=invoice WHERE id=s.id RETURNING * INTO s;

        IF balance_requires_review THEN
            UPDATE public.classic_contract_switches SET state='payment_review' WHERE id=s.id RETURNING * INTO s;
            RETURN public.classic_contract_switch_view(s,true)||jsonb_build_object('ok',true,'duplicate',false);
        END IF;
    ELSIF s.state='activated' THEN
        RETURN public.classic_contract_switch_view(s,true);
    ELSIF s.state<>'approved' THEN
        RAISE EXCEPTION 'CLASSIC_SWITCH_NOT_READY';
    ELSIF p_action IN ('attach','expire','expire_unattached') THEN
        order_id:=(p_data->>'order_id')::uuid;
        session_id:=p_data->>'checkout_session_id';
        -- Stripe can deliver expiry twice after a replacement session has
        -- been reserved. An old expiry can never touch that newer order.
        IF p_action='expire' AND order_id IS NOT NULL AND order_id IS DISTINCT FROM s.checkout_order_id THEN
            RETURN public.classic_contract_switch_view(s,true);
        END IF;
        IF s.checkout_order_id IS NULL OR order_id IS DISTINCT FROM s.checkout_order_id
            OR s.payment_intent_id IS NOT NULL THEN RAISE EXCEPTION 'CLASSIC_SWITCH_CHECKOUT_MISMATCH'; END IF;
        IF p_action='expire_unattached' THEN
            IF s.checkout_session_id IS NOT NULL OR s.checkout_expires_at>clock_timestamp() THEN
                RAISE EXCEPTION 'CLASSIC_SWITCH_PAYMENT_PENDING';
            END IF;
        ELSIF coalesce(session_id,'') !~ '^cs_[A-Za-z0-9_]{3,240}$'
            OR (s.checkout_session_id IS NOT NULL AND session_id<>s.checkout_session_id) THEN
            RAISE EXCEPTION 'CLASSIC_SWITCH_CHECKOUT_MISMATCH';
        END IF;
        IF p_action='attach' THEN
            UPDATE public.classic_contract_switches SET checkout_session_id=session_id WHERE id=s.id RETURNING * INTO s;
        ELSE
            UPDATE public.classic_contract_switches SET checkout_session_id=NULL,checkout_order_id=NULL,
                checkout_created_at=NULL,checkout_expires_at=NULL WHERE id=s.id RETURNING * INTO s;
        END IF;
        RETURN public.classic_contract_switch_view(s,true);
    ELSE
        IF NOT snapshot_ok THEN RAISE EXCEPTION 'CLASSIC_SWITCH_CHANGED'; END IF;
        IF NOT public.classic_contract_switch_signature(s.new_contract_id) THEN
            IF p_action='activate' THEN RETURN public.classic_contract_switch_view(s,true); END IF;
            RAISE EXCEPTION 'CLASSIC_SWITCH_NOT_SIGNED';
        END IF;
        IF s.approval_source='automatic' AND (p_action='reserve' OR amount_due=0)
            AND p_data->'receipts' IS DISTINCT FROM public.classic_contract_switch_stripe_receipts(c.id) THEN
            IF p_action='activate' THEN RETURN public.classic_contract_switch_view(s,true); END IF;
            RAISE EXCEPTION 'CLASSIC_SWITCH_AUTO_RECONCILIATION_REQUIRED';
        END IF;
        IF amount_due>0 THEN
            IF p_action='reserve' AND s.checkout_order_id IS NULL THEN
                -- Match the canonical invoice's VAT classification before collecting a balance.
                IF lesson.forfait IS DISTINCT FROM 'heures-conduite' AND coalesce(lesson.forfait,'')
                    !~ '^tarif-(chill|premium|accelere|express|aac|supervisee|second-chance)(-auto|-accelere)*-[0-9]+$' THEN
                    RAISE EXCEPTION 'CLASSIC_SWITCH_INVOICE_TAX_UNAVAILABLE';
                END IF;
                UPDATE public.classic_contract_switches SET checkout_order_id=gen_random_uuid(),
                    checkout_created_at=clock_timestamp(),checkout_expires_at=clock_timestamp()+interval '1 hour'
                WHERE id=s.id RETURNING * INTO s;
            END IF;
            RETURN public.classic_contract_switch_view(s,true);
        END IF;
    END IF;

    -- Settlement and opening the already-funded lesson balance are a single
    -- transaction. Neither the old contract nor its signed PDF is rewritten.
    UPDATE public.users SET contract_student_details=
        (coalesce(contract_student_details,'{}'::jsonb) - 'professional_purpose' - 'contract_framework')
        || jsonb_build_object('contract_framework',replacement.contract_data->'framework',
            'professional_purpose',jsonb_build_object('professional_need',false),
            'classic_contract_id',replacement.id,'classic_contract_switch_id',s.id)
    WHERE id=u.id;
    UPDATE public.classic_contract_switches SET state='activated',activated_at=clock_timestamp()
    WHERE id=s.id RETURNING * INTO s;
    RETURN public.classic_contract_switch_view(s,true)||jsonb_build_object('ok',true,'duplicate',duplicate);
END;
$switch$;

-- Both the student and a minor's representative use the existing signing
-- flow. Refuse an orphan or cancelled draft even across concurrent requests.
CREATE FUNCTION public.guard_classic_contract_switch_signature()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $guard$
DECLARE c public.student_contracts%ROWTYPE;
    s public.classic_contract_switches%ROWTYPE;
    document_approval jsonb;
BEGIN
    SELECT * INTO c FROM public.student_contracts WHERE id=NEW.contract_id;
    IF c.contract_data#>>'{traceability,registration_origin}' IS DISTINCT FROM 'classic_contract_switch' THEN RETURN NEW; END IF;
    SELECT * INTO s FROM public.classic_contract_switches x WHERE x.new_contract_id=c.id AND x.state='approved'
       AND x.id::text=c.contract_data#>>'{traceability,classic_contract_switch_id}' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'CLASSIC_SWITCH_NOT_READY'; END IF;
    IF s.approval_source='automatic' AND to_jsonb(NEW)->>'decision' IS DISTINCT FROM 'declined' THEN
        document_approval:=public.resolve_school_contract_advance_approval(c,true);
        IF document_approval->>'approval_scope' IS DISTINCT FROM 'template'
            OR document_approval->>'id' IS DISTINCT FROM s.automatic_policy_id::text THEN
            RAISE EXCEPTION 'CLASSIC_SWITCH_AUTO_POLICY_UNAVAILABLE';
        END IF;
    END IF;
    RETURN NEW;
END;
$guard$;
CREATE TRIGGER guard_classic_contract_switch_signature BEFORE INSERT ON public.student_contract_decisions
FOR EACH ROW EXECUTE FUNCTION public.guard_classic_contract_switch_signature();
CREATE TRIGGER guard_classic_contract_switch_minor BEFORE INSERT ON public.minor_contract_signature_requests
FOR EACH ROW EXECUTE FUNCTION public.guard_classic_contract_switch_signature();

REVOKE ALL ON FUNCTION public.classic_contract_switch_signature(uuid),public.classic_contract_switch_balance(uuid),
    public.classic_contract_switch_stripe_receipts(uuid),
    public.classic_contract_switch_view(public.classic_contract_switches,boolean),
    public.guard_classic_contract_switch_signature(),public.manage_classic_contract_switch(text,text,uuid,jsonb)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.manage_classic_contract_switch(text,text,uuid,jsonb) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
