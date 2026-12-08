BEGIN;
SET LOCAL lock_timeout = '5s';

-- A Stripe receipt may be recorded before the plan's counter is advanced.
-- An exact receipt for this plan and installment is sufficient to allow booking.
CREATE OR REPLACE FUNCTION public.stripe_installment_suspended_students(p_student_emails text[])
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $gate$
    SELECT coalesce(array_agg(DISTINCT lower(btrim(plan.user_email))), ARRAY[]::text[])
        FROM public.installment_plans AS plan
        WHERE lower(btrim(plan.user_email)) = ANY(p_student_emails)
          AND plan.installment_count = 2
          AND plan.paid_installments = 1
          AND plan.status IN ('active', 'past_due')
          AND plan.next_charge_at <= statement_timestamp() - interval '24 hours'
          AND NOT EXISTS (
              SELECT 1
              FROM public.stripe_payment_ledger AS ledger
              JOIN public.payments AS receipt
                ON receipt.stripe_payment_intent_id = ledger.payment_reference
              WHERE ledger.source = 'installment_payment'
                AND ledger.payment_reference ~ '^pi_[a-zA-Z0-9_]+$'
                AND ledger.payment_reference <> plan.initial_payment_intent_id
                AND lower(ledger.user_email) = lower(plan.user_email)
                AND lower(coalesce(receipt.user_email, receipt.customer_email)) = lower(plan.user_email)
                AND receipt.pack_id = plan.pack_id
                AND receipt.currency = 'eur'
                AND receipt.payment_status IN ('completed', 'paid', 'succeeded')
                AND coalesce(receipt.amount_eur, receipt.amount) = ledger.amount
                AND plan.installment_amounts_cents -> 1 = to_jsonb(ledger.amount * 100)
                AND receipt.metadata ->> 'installment_plan_reference' = plan.initial_payment_intent_id
                AND receipt.metadata ->> 'installment_number' = '2'
          );
$gate$;

CREATE OR REPLACE FUNCTION public.student_stripe_booking_blocked(p_student_email text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $gate$
    SELECT cardinality(public.stripe_installment_suspended_students(ARRAY[lower(btrim(p_student_email))])) > 0;
$gate$;
REVOKE ALL ON FUNCTION public.stripe_installment_suspended_students(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stripe_installment_suspended_students(text[]) TO service_role;
REVOKE ALL ON FUNCTION public.student_stripe_booking_blocked(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.student_stripe_booking_blocked(text) TO service_role;

-- Preserve every installed booking rule. This guard must apply inside the
-- transaction for both the current student endpoint and older booking RPCs.
DO $patch$
DECLARE
    definition text;
    anchor text := '    IF NOT FOUND THEN RAISE EXCEPTION ''STUDENT_NOT_FOUND''; END IF;';
    guard text := E'    IF p_actor_role = ''student'' AND public.student_stripe_booking_blocked(v_email) THEN\n        RAISE EXCEPTION ''STRIPE_SECOND_INSTALLMENT_OVERDUE'';\n    END IF;';
BEGIN
    SELECT pg_get_functiondef('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)'::regprocedure)
    INTO definition;
    IF position('STRIPE_SECOND_INSTALLMENT_OVERDUE' IN definition) > 0 THEN
        IF (length(definition) - length(replace(definition, guard, ''))) / length(guard) <> 1 THEN
            RAISE EXCEPTION 'STRIPE_INSTALLMENT_BOOKING_PATCH_REQUIRES_REVIEW';
        END IF;
    ELSE
        IF (length(definition) - length(replace(definition, anchor, ''))) / length(anchor) <> 1
            OR position('pg_advisory_xact_lock' IN definition) = 0
            OR position('SELECT * INTO v_user FROM public.users' IN definition) = 0 THEN
            RAISE EXCEPTION 'STRIPE_INSTALLMENT_BOOKING_PATCH_REQUIRES_REVIEW';
        END IF;
        EXECUTE replace(definition, anchor, anchor || E'\n' || guard);
    END IF;
END;
$patch$;

NOTIFY pgrst, 'reload schema';
COMMIT;
