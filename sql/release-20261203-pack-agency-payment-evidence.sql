BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.collected_agency_pack_contract_payment(
    p_requirement public.pack_contract_requirements, p_user public.users)
RETURNS TABLE(amount_cents integer, payment_reference text)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $proof$
    WITH collected AS (
        SELECT operation.id, operation.payment_reference, operation.paid_cents, operation.quote,
               operation.contract_id, operation.invoice_id, operation.payment_id, operation.user_email,
               invoice.invoice_kind, invoice.pack_total_cents, invoice.prior_paid_cents,
               invoice.admin_operation_id, payment.payment_id AS payment_key
        FROM public.admin_pack_change_operations operation
        JOIN public.invoices invoice ON invoice.id = operation.invoice_id
        JOIN public.payments payment ON payment.id = operation.payment_id
        WHERE operation.id = p_requirement.operation_id AND operation.applied
          AND p_requirement.order_id IS NULL AND p_user.account_deleted_at IS NULL
          AND public.pack_contract_matches_current(p_requirement,p_user)
          AND operation.payment_method = p_requirement.payment_method
          AND operation.payment_method IN ('cash','cheque','virement')
          AND operation.user_email = lower(p_user.email)
          AND operation.contract_id IS NOT DISTINCT FROM p_requirement.lesson_contract_id
          AND operation.quote->>'new_pack' = p_requirement.pack_id
          AND operation.quote->>'transmission' = p_requirement.transmission
          AND operation.quote->>'courses' = p_requirement.courses::text
          AND operation.quote->>'total_cents' = p_requirement.total_cents::text
          AND operation.paid_cents > 0 AND length(btrim(operation.payment_reference)) >= 3
          AND invoice.user_email = operation.user_email AND invoice.lesson_contract_id IS NOT DISTINCT FROM operation.contract_id
          AND invoice.forfait = p_requirement.pack_id AND invoice.payment_method = operation.payment_method
          AND invoice.pack_total_courses = p_requirement.courses AND invoice.amount * 100 = operation.paid_cents
          AND payment.user_email = operation.user_email AND payment.pack_id = p_requirement.pack_id
          AND payment.amount_eur * 100 = operation.paid_cents AND payment.payment_method = operation.payment_method
          AND payment.payment_status IN ('paid','completed')
          AND payment.metadata->>'receipt' = operation.payment_reference
          AND (payment.metadata->>'operation_id' = operation.id::text
              OR payment.metadata->>'agency_cash_installment_id' = operation.id::text)
    )
    SELECT p_requirement.total_cents, received.payment_reference
    FROM collected received
    WHERE received.payment_key = 'cash:' || received.id::text
      AND received.admin_operation_id = received.id AND received.pack_total_cents = p_requirement.total_cents
      AND (received.paid_cents = p_requirement.total_cents
        OR (received.invoice_kind = 'pack_amendment' AND received.quote->>'mode' = 'amendment'
          AND received.paid_cents + received.prior_paid_cents = p_requirement.total_cents
          AND received.quote->>'prior_paid_cents' = received.prior_paid_cents::text
          AND received.quote->>'prior_payment_source' = 'verified'
          AND received.quote->'prior_payment_declared' = 'false'::jsonb
          AND jsonb_typeof(received.quote->'verified_payment_source_snapshot') = 'array'
          AND received.quote->'verified_payment_source_snapshot' <> '[]'::jsonb))
    UNION ALL
    SELECT CASE WHEN second_payment.id IS NOT NULL AND second_invoice.id IS NOT NULL
                THEN plan.total_cents ELSE plan.first_amount_cents END,
           received.payment_reference
    FROM collected received
    JOIN public.agency_cash_installments plan ON plan.pack_change_operation_id = received.id
      AND plan.id = received.id AND plan.student_id = p_user.id AND plan.student_email = received.user_email
      AND plan.pack_id = p_requirement.pack_id AND plan.total_cents = p_requirement.total_cents
      AND plan.first_payment_id = received.payment_id AND plan.first_invoice_id = received.invoice_id
      AND plan.first_amount_cents = received.paid_cents AND plan.payment_method = p_requirement.payment_method
      AND plan.second_due_on = p_requirement.second_due_on
    LEFT JOIN public.payments second_payment ON second_payment.id = plan.second_payment_id
      AND plan.status = 'paid' AND plan.second_paid_on IS NOT NULL AND plan.second_recorded_at IS NOT NULL
      AND second_payment.payment_id = plan.payment_method || ':installment:' || plan.id::text || ':2'
      AND second_payment.user_email = plan.student_email AND second_payment.pack_id = plan.pack_id
      AND second_payment.payment_method = plan.payment_method
      AND second_payment.amount_eur * 100 = plan.second_amount_cents
      AND second_payment.payment_status IN ('paid','completed')
      AND second_payment.metadata->>'invoice_id' = plan.second_invoice_id::text
    LEFT JOIN public.invoices second_invoice ON second_invoice.id = plan.second_invoice_id
      AND second_invoice.user_email = plan.student_email AND second_invoice.forfait = plan.pack_id
      AND second_invoice.invoice_kind = 'agency_cash_installment_2'
      AND second_invoice.payment_method = plan.payment_method AND second_invoice.amount * 100 = plan.second_amount_cents
    WHERE received.quote->>'mode' = 'renewal' AND received.invoice_kind = 'agency_cash_installment_1'
      AND received.payment_key = plan.payment_method || ':installment:' || plan.id::text || ':1';
$proof$;

CREATE OR REPLACE FUNCTION public.sync_collected_agency_pack_contract_payment(p_operation_id uuid)
RETURNS void LANGUAGE sql SET search_path = pg_catalog, pg_temp AS $sync$
    WITH accounted AS (
        SELECT requirement.id, proof.amount_cents, proof.payment_reference
        FROM public.pack_contract_requirements requirement
        JOIN public.admin_pack_change_operations operation ON operation.id = requirement.operation_id
        JOIN public.users learner ON learner.email = operation.user_email
        CROSS JOIN LATERAL public.collected_agency_pack_contract_payment(requirement,learner) proof
        WHERE (p_operation_id IS NULL OR requirement.operation_id = p_operation_id)
          AND requirement.superseded_at IS NULL
          AND (nullif(btrim(requirement.payment_reference),'') IS NULL
              OR requirement.payment_reference = proof.payment_reference)
          AND requirement.paid_cents <= proof.amount_cents
    )
    UPDATE public.pack_contract_requirements requirement
    SET paid_cents = accounted.amount_cents, payment_reference = accounted.payment_reference
    FROM accounted
    WHERE requirement.id = accounted.id
      AND requirement.superseded_at IS NULL
      AND requirement.paid_cents <= accounted.amount_cents
      AND (nullif(btrim(requirement.payment_reference),'') IS NULL
          OR requirement.payment_reference = accounted.payment_reference)
      AND (requirement.paid_cents, requirement.payment_reference)
          IS DISTINCT FROM (accounted.amount_cents, accounted.payment_reference);
$sync$;

CREATE OR REPLACE FUNCTION public.sync_pack_contract_after_second_agency_payment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $sync$
BEGIN
    PERFORM public.sync_collected_agency_pack_contract_payment(NEW.pack_change_operation_id);
    RETURN NEW;
END;
$sync$;
DROP TRIGGER IF EXISTS sync_pack_contract_after_second_agency_payment ON public.agency_cash_installments;
CREATE TRIGGER sync_pack_contract_after_second_agency_payment
AFTER UPDATE OF status ON public.agency_cash_installments FOR EACH ROW
WHEN (OLD.status = 'open' AND NEW.status = 'paid' AND NEW.pack_change_operation_id IS NOT NULL)
EXECUTE FUNCTION public.sync_pack_contract_after_second_agency_payment();

REVOKE ALL ON FUNCTION
    public.collected_agency_pack_contract_payment(public.pack_contract_requirements,public.users),
    public.sync_collected_agency_pack_contract_payment(uuid),
    public.sync_pack_contract_after_second_agency_payment()
FROM PUBLIC, anon, authenticated, service_role;

DO $migration$
DECLARE v_definition text;
BEGIN
    v_definition := pg_get_functiondef('public.record_verified_pack_contract_requirement()'::regprocedure);
    IF strpos(v_definition,'coalesce(v_order.payment_reference,v_operation.payment_reference)') = 0 THEN
        IF strpos(v_definition,'v_order.payment_reference,v_second_due,') = 0
        THEN RAISE EXCEPTION 'PACK_CONTRACT_RECORD_BASELINE_REQUIRED'; END IF;
        EXECUTE replace(v_definition,'v_order.payment_reference,v_second_due,',
            'coalesce(v_order.payment_reference,v_operation.payment_reference),v_second_due,');
    END IF;

    v_definition := pg_get_functiondef('public.paid_pack_contract_matches_current(public.pack_contract_requirements,public.users)'::regprocedure);
    IF strpos(v_definition,'public.collected_agency_pack_contract_payment(') = 0 THEN
        IF strpos(v_definition,'IF p_requirement.order_id IS NOT NULL THEN') = 0
        THEN RAISE EXCEPTION 'PACK_CONTRACT_PROOF_BASELINE_REQUIRED'; END IF;
        EXECUTE replace(v_definition,'IF p_requirement.order_id IS NOT NULL THEN',$check$IF EXISTS (
        SELECT 1 FROM public.collected_agency_pack_contract_payment(p_requirement,p_user) proof
        WHERE proof.amount_cents = p_requirement.paid_cents
          AND proof.payment_reference = p_requirement.payment_reference
    ) THEN RETURN true; END IF;

    IF p_requirement.order_id IS NOT NULL THEN$check$);
    END IF;
END;
$migration$;

SELECT public.sync_collected_agency_pack_contract_payment(NULL);

COMMIT;
