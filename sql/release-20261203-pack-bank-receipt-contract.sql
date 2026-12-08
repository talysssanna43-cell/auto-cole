BEGIN;
SET LOCAL lock_timeout = '5s';

-- A deferred agency payment is booked on its own confirmed receipt.
-- The original pack operation keeps the amounts recorded at activation.
CREATE OR REPLACE FUNCTION public.confirmed_agency_pack_contract_receipt(
    p_requirement public.pack_contract_requirements, p_user public.users)
RETURNS TABLE(amount_cents integer, receipt_reference text)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $receipt$
    SELECT receipt.amount_cents, receipt.receipt_reference
    FROM public.admin_pack_payment_receipts receipt
    JOIN public.admin_pack_change_operations operation ON operation.id = receipt.id
    JOIN public.invoices invoice ON invoice.id = receipt.invoice_id
    JOIN public.payments payment ON payment.id = receipt.payment_id
    WHERE receipt.id = p_requirement.operation_id
      AND p_requirement.order_id IS NULL
      AND p_requirement.payment_method IN ('cheque', 'virement')
      AND p_user.account_deleted_at IS NULL
      AND public.pack_contract_matches_current(p_requirement, p_user)
      AND receipt.status = 'paid'
      AND receipt.confirmed_at IS NOT NULL AND nullif(btrim(receipt.confirmed_by), '') IS NOT NULL
      AND receipt.paid_on IS NOT NULL AND length(btrim(receipt.receipt_reference)) >= 3
      AND receipt.student_id = p_user.id AND receipt.user_email = lower(p_user.email)
      AND receipt.contract_id = p_requirement.lesson_contract_id
      AND receipt.pack_id = p_requirement.pack_id AND receipt.courses = p_requirement.courses
      AND receipt.transmission = p_requirement.transmission
      AND receipt.amount_cents = p_requirement.total_cents AND receipt.amount_cents > 0
      AND receipt.payment_method = p_requirement.payment_method
      AND operation.applied AND operation.user_email = receipt.user_email
      AND operation.quote#>>'{agency_payment,kind}' = 'pending'
      AND operation.payment_method = receipt.payment_method
      AND operation.contract_id = receipt.contract_id
      AND operation.invoice_id = receipt.invoice_id AND operation.payment_id = receipt.payment_id
      AND operation.quote->>'new_pack' = receipt.pack_id
      AND operation.quote->>'total_cents' = receipt.amount_cents::text
      AND invoice.user_email = receipt.user_email AND invoice.lesson_contract_id = receipt.contract_id
      AND invoice.forfait = receipt.pack_id AND invoice.payment_method = receipt.payment_method
      AND invoice.amount * 100 = receipt.amount_cents
      AND invoice.pack_total_cents = receipt.amount_cents AND invoice.pack_total_courses = receipt.courses
      AND payment.user_email = receipt.user_email AND payment.pack_id = receipt.pack_id
      AND payment.payment_method = receipt.payment_method AND payment.amount_eur * 100 = receipt.amount_cents
      AND payment.payment_status IN ('paid', 'completed') AND payment.payment_id = 'agency:' || receipt.id::text
      AND payment.metadata->>'operation_id' = receipt.id::text
      AND payment.metadata->>'receipt' = receipt.receipt_reference;
$receipt$;

CREATE OR REPLACE FUNCTION public.sync_confirmed_agency_pack_contract_receipt(p_receipt_id uuid)
RETURNS void LANGUAGE sql SET search_path = pg_catalog, pg_temp AS $sync$
    WITH confirmed AS (
        SELECT requirement.id, receipt.amount_cents, receipt.receipt_reference
        FROM public.admin_pack_payment_receipts known
        JOIN public.pack_contract_requirements requirement ON requirement.operation_id = known.id
        JOIN public.users learner ON learner.id = known.student_id
        CROSS JOIN LATERAL public.confirmed_agency_pack_contract_receipt(requirement, learner) receipt
        WHERE (p_receipt_id IS NULL OR known.id = p_receipt_id)
          AND known.status = 'paid'
          AND requirement.paid_cents = 0 AND nullif(btrim(requirement.payment_reference), '') IS NULL
          AND NOT EXISTS (
              SELECT 1 FROM public.student_contracts contract
              WHERE contract.student_id = requirement.student_id
                AND contract.contract_data#>>'{traceability,pack_requirement_id}' = requirement.id::text
          )
    )
    UPDATE public.pack_contract_requirements requirement
    SET paid_cents = confirmed.amount_cents, payment_reference = confirmed.receipt_reference
    FROM confirmed
    WHERE requirement.id = confirmed.id
      AND requirement.paid_cents = 0 AND nullif(btrim(requirement.payment_reference), '') IS NULL;
$sync$;

REVOKE ALL ON FUNCTION
    public.confirmed_agency_pack_contract_receipt(public.pack_contract_requirements, public.users),
    public.sync_confirmed_agency_pack_contract_receipt(uuid)
FROM PUBLIC, anon, authenticated, service_role;

DO $migration$
DECLARE
    v_definition text;
    v_anchor text;
BEGIN
    v_definition := pg_get_functiondef('public.paid_pack_contract_matches_current(public.pack_contract_requirements,public.users)'::regprocedure);
    v_anchor := 'IF p_requirement.order_id IS NOT NULL THEN';
    IF strpos(v_definition, 'public.confirmed_agency_pack_contract_receipt(') = 0 THEN
        IF strpos(v_definition, v_anchor) = 0 THEN RAISE EXCEPTION 'PACK_PAYMENT_PROOF_BASELINE_REQUIRED'; END IF;
        EXECUTE replace(v_definition, v_anchor, $proof$IF p_requirement.order_id IS NULL AND EXISTS (
        SELECT 1 FROM public.confirmed_agency_pack_contract_receipt(p_requirement, p_user) receipt
        WHERE receipt.amount_cents = p_requirement.paid_cents
          AND receipt.receipt_reference = p_requirement.payment_reference
    ) THEN RETURN true; END IF;

    IF p_requirement.order_id IS NOT NULL THEN$proof$);
    END IF;

    v_definition := pg_get_functiondef('public.confirm_admin_pack_payment_receipt(uuid,date,text,text)'::regprocedure);
    v_anchor := $anchor$RETURN jsonb_build_object('ok', true, 'invoice_id', v_receipt.invoice_id, 'duplicate', false);$anchor$;
    IF strpos(v_definition, 'public.sync_confirmed_agency_pack_contract_receipt(p_receipt_id)') = 0 THEN
        IF strpos(v_definition, v_anchor) = 0 THEN RAISE EXCEPTION 'AGENCY_RECEIPT_BASELINE_REQUIRED'; END IF;
        EXECUTE replace(v_definition, v_anchor, format('PERFORM public.sync_confirmed_agency_pack_contract_receipt(p_receipt_id);%s    %s', chr(10), v_anchor));
    END IF;
END;
$migration$;

SELECT public.sync_confirmed_agency_pack_contract_receipt(NULL);

COMMIT;
