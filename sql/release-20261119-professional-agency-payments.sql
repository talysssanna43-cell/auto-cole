BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.professional_agency_payments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    contract_id uuid NOT NULL REFERENCES public.contract_review_accounts(contract_id),
    stage integer NOT NULL CHECK (stage BETWEEN 1 AND 3),
    method text NOT NULL CHECK (method IN ('cheque','cash')),
    amount_cents integer NOT NULL CHECK (amount_cents>0),
    planned_on date NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    updated_by text NOT NULL,
    paid_on date,
    reference text,
    confirmed_at timestamptz,
    confirmed_by text,
    invoice_id uuid UNIQUE REFERENCES public.invoices(id),
    CHECK ((paid_on IS NULL AND reference IS NULL AND confirmed_at IS NULL AND confirmed_by IS NULL AND invoice_id IS NULL)
        OR (paid_on IS NOT NULL AND reference IS NOT NULL AND confirmed_at IS NOT NULL AND confirmed_by IS NOT NULL AND invoice_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS professional_agency_payments_contract_stage ON public.professional_agency_payments(contract_id,stage);
CREATE UNIQUE INDEX IF NOT EXISTS professional_agency_payments_receipt_reference
    ON public.professional_agency_payments(contract_id,method,lower(reference)) WHERE paid_on IS NOT NULL;
ALTER TABLE public.professional_agency_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.professional_agency_payments FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.professional_agency_confirmed_cents(p_contract_id uuid,p_stage integer)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $agency_credit$
    SELECT coalesce(sum(e.amount_cents),0)::integer
    FROM public.professional_agency_payments e
    JOIN public.student_contracts c ON c.id=e.contract_id
    JOIN public.payments p ON p.payment_id='contract-agency:'||e.id AND p.payment_status='paid'
        AND p.payment_method=e.method AND p.currency='eur' AND p.amount*100=e.amount_cents
        AND p.metadata->>'invoice_id'=e.invoice_id::text AND lower(p.user_email)=lower(c.student_email)
    JOIN public.invoices i ON i.id=e.invoice_id AND i.payment_method=e.method
        AND i.amount*100=e.amount_cents AND lower(i.user_email)=lower(c.student_email)
    WHERE e.contract_id=p_contract_id AND e.stage=p_stage AND e.paid_on IS NOT NULL
$agency_credit$;

CREATE OR REPLACE FUNCTION public.professional_confirmed_stage_cents(p_contract_id uuid,p_stage integer)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $receipt$
    SELECT nullif(public.professional_agency_confirmed_cents(p_contract_id,p_stage)+coalesce((
        SELECT o.amount_cents FROM public.contract_installment_checkouts o
        JOIN public.payments p ON p.payment_id='contract-review:'||o.contract_id||':'||o.stage
            AND p.stripe_payment_intent_id=o.payment_intent_id AND p.payment_status='paid'
            AND p.currency='eur' AND p.amount*100=o.amount_cents AND lower(p.user_email)=lower(o.student_email)
        JOIN public.stripe_payment_ledger l ON l.payment_reference=o.payment_intent_id
            AND l.source='professional_contract_installment' AND l.amount*100=o.amount_cents
            AND lower(l.user_email)=lower(o.student_email)
        WHERE o.contract_id=p_contract_id AND o.stage=p_stage AND o.status='paid' AND o.paid_at IS NOT NULL
    ),0),0)
$receipt$;

-- Called under the same contract and student locks as Stripe and receipt confirmation.
CREATE OR REPLACE FUNCTION public.manage_professional_agency_plan(
    p_contract_id uuid,p_actor text,p_action text,p_entry jsonb,p_stages jsonb,p_payment_from date
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $plan$
DECLARE
    entry public.professional_agency_payments%ROWTYPE;
    entry_id uuid := (p_entry->>'entry_id')::uuid;
    stage_number integer;
    entry_amount integer;
    entry_method text;
    planned_date date;
    planned_cents bigint;
BEGIN
    SELECT e.* INTO entry FROM public.professional_agency_payments e WHERE e.id=entry_id;
    IF FOUND AND entry.contract_id<>p_contract_id THEN RAISE EXCEPTION 'CONTRACT_RECEIPT_ENTRY_NOT_FOUND'; END IF;
    IF entry.paid_on IS NOT NULL THEN RAISE EXCEPTION 'CONTRACT_RECEIPT_ALREADY_CONFIRMED'; END IF;
    IF p_action='remove_manual' THEN
        IF entry_id IS NULL THEN RAISE EXCEPTION 'CONTRACT_RECEIPT_ENTRY_NOT_FOUND'; END IF;
        DELETE FROM public.professional_agency_payments WHERE id=entry_id AND contract_id=p_contract_id;
        RETURN jsonb_build_object('ok',true);
    END IF;
    stage_number := (p_entry->>'stage')::integer;
    entry_amount := (p_entry->>'amount_cents')::integer;
    entry_method := p_entry->>'method';
    planned_date := (p_entry->>'planned_on')::date;
    IF stage_number IS NULL OR stage_number NOT BETWEEN 1 AND jsonb_array_length(p_stages)
        OR entry_amount IS NULL OR entry_amount<=0 OR coalesce(entry_method,'') NOT IN ('cash','cheque')
        OR planned_date IS NULL OR NOT isfinite(planned_date) THEN RAISE EXCEPTION 'CONTRACT_RECEIPT_INVALID'; END IF;
    IF planned_date<p_payment_from THEN RAISE EXCEPTION 'CONTRACT_RECEIPT_WITHDRAWAL_ACTIVE'; END IF;

    SELECT coalesce(sum(e.amount_cents),0) INTO planned_cents FROM public.professional_agency_payments e
    WHERE e.contract_id=p_contract_id AND e.stage=stage_number AND e.paid_on IS NULL AND e.id IS DISTINCT FROM entry.id;
    IF planned_cents+entry_amount+coalesce(public.professional_confirmed_stage_cents(p_contract_id,stage_number),0)
        >(p_stages->(stage_number-1)->>'amount_cents')::integer THEN RAISE EXCEPTION 'CONTRACT_RECEIPT_AMOUNT_EXCEEDED'; END IF;
    IF entry.id IS NULL THEN
        INSERT INTO public.professional_agency_payments(id,contract_id,stage,method,amount_cents,planned_on,updated_by)
        VALUES(coalesce(entry_id,gen_random_uuid()),p_contract_id,stage_number,entry_method,entry_amount,planned_date,lower(p_actor))
        RETURNING id INTO entry_id;
    ELSE
        UPDATE public.professional_agency_payments SET stage=stage_number,method=entry_method,amount_cents=entry_amount,
            planned_on=planned_date,updated_at=now(),updated_by=lower(p_actor) WHERE id=entry_id;
    END IF;
    RETURN jsonb_build_object('ok',true,'entry_id',entry_id);
END;
$plan$;

REVOKE ALL ON FUNCTION public.professional_agency_confirmed_cents(uuid,integer),
    public.professional_confirmed_stage_cents(uuid,integer),
    public.manage_professional_agency_plan(uuid,text,text,jsonb,jsonb,date) FROM PUBLIC, anon, authenticated, service_role;

-- Patch the shared review so renewals, signed-document checks, receipts and Stripe settlement
-- retain their existing implementation. Each anchor must match exactly once.
DO $agency_review$
DECLARE
    definition text := pg_get_functiondef(to_regprocedure('public.process_contract_review(uuid,text,text,jsonb,boolean)'));
    patch record;
BEGIN
    IF strpos(definition,'-- PROFESSIONAL_AGENCY_PAYMENTS')>0 THEN RETURN; END IF;
    IF definition IS NULL THEN RAISE EXCEPTION 'PROFESSIONAL_AGENCY_REVIEW_BASELINE_REQUIRED'; END IF;
    definition := replace(definition,E'\r\n',E'\n');
    FOR patch IN SELECT * FROM (VALUES
        ('    stripe_ledger_id uuid;', $new$    stripe_ledger_id uuid;
    -- PROFESSIONAL_AGENCY_PAYMENTS
    agency_entry public.professional_agency_payments%ROWTYPE;
    agency_entries jsonb := '[]';
    stage_cents integer;$new$),
        ($old$p_action NOT IN ('status','activate','receipt')$old$, $new$p_action NOT IN ('status','activate','receipt','save_manual','remove_manual')$new$),
        ($old$    IF NOT p_stripe AND p_action='receipt' AND is_self_funded THEN RAISE EXCEPTION 'CONTRACT_STRIPE_REQUIRED'; END IF;$old$, $new$    IF NOT p_stripe AND p_action='receipt' AND is_self_funded AND nullif(p_receipt->>'entry_id','') IS NULL THEN
        RAISE EXCEPTION 'CONTRACT_STRIPE_REQUIRED';
    END IF;$new$),
        ($old$    IF p_stripe THEN
        IF p_action IN ('attach','expire','expire_unattached','settle') THEN$old$, $new$    IF prepaid THEN
        SELECT jsonb_agg(s.value || jsonb_build_object(
            'received_cents',coalesce(public.professional_confirmed_stage_cents(c.id,s.idx::integer),0),
            'checkout_pending',EXISTS (SELECT 1 FROM public.contract_installment_checkouts o
                WHERE o.contract_id=c.id AND o.stage=s.idx AND o.status='pending')) ORDER BY s.idx)
        INTO prior FROM jsonb_array_elements(prior) WITH ORDINALITY s(value,idx);
    END IF;

    IF NOT p_stripe AND (p_action IN ('save_manual','remove_manual') OR p_receipt ? 'entry_id') THEN
        IF NOT prepaid THEN RAISE EXCEPTION 'CONTRACT_REVIEW_NOT_AVAILABLE'; END IF;
        IF a.contract_id IS NULL OR u.active_lesson_contract_id IS DISTINCT FROM a.lesson_contract_id THEN
            RAISE EXCEPTION 'CONTRACT_REVIEW_ACTIVATION_REQUIRED';
        END IF;
        IF p_action IN ('save_manual','remove_manual') THEN
            RETURN public.manage_professional_agency_plan(c.id,p_actor,p_action,p_receipt,stages,due_from);
        END IF;
        SELECT e.* INTO agency_entry FROM public.professional_agency_payments e
        WHERE e.id=(p_receipt->>'entry_id')::uuid AND e.contract_id=c.id;
        IF NOT FOUND THEN RAISE EXCEPTION 'CONTRACT_RECEIPT_ENTRY_NOT_FOUND'; END IF;
        IF agency_entry.paid_on IS NOT NULL THEN
            IF agency_entry.paid_on::text=p_receipt->>'paid_on' AND agency_entry.reference=btrim(p_receipt->>'reference') THEN
                RETURN jsonb_build_object('ok',true,'duplicate',true,'stage',agency_entry.stage,'invoice_id',agency_entry.invoice_id);
            END IF;
            RAISE EXCEPTION 'CONTRACT_RECEIPT_ALREADY_CONFIRMED';
        END IF;
        IF (prior->(agency_entry.stage-1)->>'checkout_pending')::boolean THEN
            RAISE EXCEPTION 'CONTRACT_RECEIPT_STRIPE_PENDING';
        END IF;
    END IF;

    IF p_stripe THEN
        IF p_action IN ('attach','expire','expire_unattached','settle') THEN$new$),
        ($old$(next_stage->>'amount_cents')::integer,now()+interval '1 hour')$old$,
         $new$(next_stage->>'amount_cents')::integer-coalesce((next_stage->>'received_cents')::integer,0),now()+interval '1 hour')$new$),
        ($old$            stage := (p_receipt->>'stage')::integer;$old$, $new$            stage := coalesce(agency_entry.stage,(p_receipt->>'stage')::integer);$new$),
        ($old$            method := p_receipt->>'method';$old$, $new$            method := coalesce(agency_entry.method,p_receipt->>'method');$new$),
        ($old$        amount_cents := (stages->(stage-1)->>'amount_cents')::integer;$old$, $new$        stage_cents := (stages->(stage-1)->>'amount_cents')::integer;
        amount_cents := stage_cents;
        IF agency_entry.id IS NOT NULL THEN
            amount_cents := agency_entry.amount_cents;
            IF amount_cents+coalesce(public.professional_confirmed_stage_cents(c.id,stage),0)>stage_cents THEN
                RAISE EXCEPTION 'CONTRACT_RECEIPT_AMOUNT_EXCEEDED';
            END IF;
            IF EXISTS (SELECT 1 FROM public.professional_agency_payments e WHERE e.contract_id=c.id
                AND e.method=agency_entry.method AND lower(e.reference)=lower(receipt_reference)) THEN
                RAISE EXCEPTION 'CONTRACT_RECEIPT_REFERENCE_DUPLICATE';
            END IF;
        ELSIF p_stripe AND prepaid THEN
            amount_cents := stage_cents-public.professional_agency_confirmed_cents(c.id,stage);
        END IF;$new$),
        ($old$        receipt_id := 'contract-review:'||c.id||':'||stage;$old$,
         $new$        receipt_id := CASE WHEN agency_entry.id IS NOT NULL THEN 'contract-agency:'||agency_entry.id
            ELSE 'contract-review:'||c.id||':'||stage END;$new$),
        ($old$            VALUES ('FACT-CON-'||replace(c.id::text,'-','')||'-'||stage,u.email$old$,
         $new$            VALUES (CASE WHEN agency_entry.id IS NOT NULL THEN 'FACT-AG-'||replace(agency_entry.id::text,'-','')
                ELSE 'FACT-CON-'||replace(c.id::text,'-','')||'-'||stage END,u.email$new$),
        ($old$                || CASE WHEN p_stripe THEN jsonb_build_object('stripe_payment_intent_id',receipt_reference,$old$,
         $new$                || CASE WHEN agency_entry.id IS NOT NULL THEN jsonb_build_object('agency_entry_id',agency_entry.id,'stage',stage) ELSE '{}'::jsonb END
                || CASE WHEN p_stripe THEN jsonb_build_object('stripe_payment_intent_id',receipt_reference,$new$),
        ($old$        RETURN jsonb_build_object('ok',true,'duplicate',recorded.id IS NOT NULL);$old$, $new$        IF agency_entry.id IS NOT NULL THEN
            UPDATE public.professional_agency_payments SET paid_on=paid_on_from_receipt.paid_on,reference=receipt_reference,
                confirmed_at=now(),confirmed_by=lower(p_actor),invoice_id=v_invoice
            FROM (SELECT (p_receipt->>'paid_on')::date AS paid_on) paid_on_from_receipt
            WHERE id=agency_entry.id;
            RETURN jsonb_build_object('ok',true,'duplicate',false,'stage',stage,'invoice_id',v_invoice);
        END IF;
        RETURN jsonb_build_object('ok',true,'duplicate',recorded.id IS NOT NULL);$new$),
        ($old$    RETURN jsonb_build_object('active',a.contract_id IS NOT NULL,'payment',CASE WHEN is_self_funded THEN 'stripe' ELSE 'agency' END,'payment_from',due_from,
        'completed_courses',completed,'stages',prior) || credit_status;$old$, $new$    -- Existing admin browsers use the Stripe view until they request the new format.
    IF prepaid AND p_action='status' AND p_receipt->'agency_protocol'='true'::jsonb THEN
        SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'stage',e.stage,'method',e.method,'amount_cents',e.amount_cents,
            'planned_on',e.planned_on,'paid_on',e.paid_on,'reference',e.reference) ORDER BY e.stage,e.planned_on,e.id),'[]')
        INTO agency_entries FROM public.professional_agency_payments e WHERE e.contract_id=c.id;
        RETURN jsonb_build_object('active',a.contract_id IS NOT NULL,'payment','professional','payment_from',due_from,
            'completed_courses',completed,'stages',prior,'manual_entries',agency_entries,
            'agency_editable',a.contract_id IS NOT NULL AND u.active_lesson_contract_id=a.lesson_contract_id) || credit_status;
    END IF;
    RETURN jsonb_build_object('active',a.contract_id IS NOT NULL,'payment',CASE WHEN is_self_funded THEN 'stripe' ELSE 'agency' END,'payment_from',due_from,
        'completed_courses',completed,'stages',prior) || credit_status;$new$)
    ) AS patches(old_text,new_text) LOOP
        IF length(definition)-length(replace(definition,patch.old_text,''))<>length(patch.old_text) THEN
            RAISE EXCEPTION 'PROFESSIONAL_AGENCY_REVIEW_BASELINE_REQUIRED: %',left(patch.old_text,80);
        END IF;
        definition := replace(definition,patch.old_text,patch.new_text);
    END LOOP;
    EXECUTE definition;
END;
$agency_review$;

DO $credit_status$
DECLARE
    definition text := pg_get_functiondef(to_regprocedure('public.professional_booking_credit(uuid)'));
    anchor constant text := '        v_paid_courses := public.professional_paid_courses(v_contract_id,v_stages);';
    confirmed constant text := '        v_first_paid := v_paid_courses>0;';
BEGIN
    IF strpos(definition,confirmed)>0 THEN RETURN; END IF;
    IF definition IS NULL OR length(definition)-length(replace(definition,anchor,''))<>length(anchor) THEN
        RAISE EXCEPTION 'PROFESSIONAL_AGENCY_BOOKING_BASELINE_REQUIRED';
    END IF;
    EXECUTE replace(definition,anchor,anchor||E'\n'||confirmed);
END;
$credit_status$;

NOTIFY pgrst,'reload schema';
COMMIT;
