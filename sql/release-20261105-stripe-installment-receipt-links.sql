-- Record verified Stripe installment lineage in the same transaction as the receipt.
-- No historical backfill. Keep the original RPC untouched until the site uses this overload.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.record_successful_payment(p_event_id text, p_payment_reference text, p_user_email text, p_student_name text, p_amount numeric, p_source text, p_pack_id text, p_pack_label text, p_hours integer, p_transmission text, p_payment_method text, p_installments_count integer,
    p_installment_plan_reference text, p_installment_number integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_inserted UUID;
    v_hours_available INTEGER := 0;
    v_invoice_number TEXT;
    v_lesson_unit INTEGER;
    v_plan_reference text;
    v_installment_metadata jsonb := '{}'::jsonb;
BEGIN
    IF p_amount IS NULL OR p_amount <= 0 OR coalesce(trim(p_payment_reference),'')='' OR coalesce(trim(p_user_email),'')='' THEN
        RAISE EXCEPTION 'INVALID_PAYMENT_DATA';
    END IF;
    SELECT coalesce(lesson_unit_minutes,CASE WHEN lower(coalesce(forfait,'')) LIKE 'tarif-%' THEN 45 ELSE 120 END)
    INTO v_lesson_unit FROM users WHERE lower(email)=lower(p_user_email);
    IF p_installment_plan_reference ~ '^pi_[a-zA-Z0-9_]+$'
       AND p_payment_reference ~ '^pi_[a-zA-Z0-9_]+$'
       AND ((p_source = 'registration' AND p_installment_number = 1 AND p_payment_reference = p_installment_plan_reference)
           OR (p_source = 'installment_payment' AND p_installment_number > 1 AND p_payment_reference <> p_installment_plan_reference)) THEN
        SELECT plan.initial_payment_intent_id INTO v_plan_reference
        FROM installment_plans AS plan
        WHERE plan.initial_payment_intent_id = p_installment_plan_reference
          AND lower(plan.user_email) = lower(p_user_email)
          AND plan.pack_id = p_pack_id
          AND plan.installment_count = p_installments_count
          AND p_installment_number <= plan.installment_count
          AND plan.installment_amounts_cents -> (p_installment_number - 1) = to_jsonb(p_amount * 100);
        IF v_plan_reference IS NOT NULL THEN
            v_installment_metadata := jsonb_build_object(
                'installment_plan_reference', v_plan_reference, 'installment_number', p_installment_number);
        END IF;
    END IF;

    INSERT INTO stripe_payment_ledger(event_id, payment_reference, user_email, amount, source, hours_credited)
    VALUES (p_event_id, p_payment_reference, LOWER(p_user_email), p_amount, p_source,
        CASE WHEN p_source IN ('student_pack', 'additional_hours') THEN GREATEST(COALESCE(p_hours, 0), 0) ELSE 0 END)
    ON CONFLICT (payment_reference) DO NOTHING
    RETURNING id INTO v_inserted;

    IF v_inserted IS NULL THEN
        -- An event replay may recover a receipt from before exact linkage was stored.
        -- Do not increment the historical inscription again on a replay.
        IF v_plan_reference IS NOT NULL THEN
            UPDATE payments AS p
            SET metadata = coalesce(p.metadata, '{}'::jsonb) || v_installment_metadata
            FROM stripe_payment_ledger AS l
            WHERE l.payment_reference = p_payment_reference
              AND l.source = p_source AND l.amount = p_amount AND lower(l.user_email) = lower(p_user_email)
              AND p.stripe_payment_intent_id = l.payment_reference
              AND lower(coalesce(p.user_email, p.customer_email)) = lower(p_user_email)
              AND p.pack_id = p_pack_id AND p.currency = 'eur' AND coalesce(p.amount_eur, p.amount) = p_amount
              AND p.payment_status IN ('completed', 'paid', 'succeeded')
              AND (p.metadata ->> 'installment_plan_reference' IS NULL
                   OR p.metadata ->> 'installment_plan_reference' = v_plan_reference)
              AND (p.metadata ->> 'installment_number' IS NULL
                   OR p.metadata ->> 'installment_number' = p_installment_number::text);
        END IF;
        SELECT COALESCE(hours_goal, 0) INTO v_hours_available FROM users WHERE LOWER(email) = LOWER(p_user_email);
        RETURN jsonb_build_object('ok', TRUE, 'duplicate', TRUE, 'hours_available', COALESCE(v_hours_available, 0));
    END IF;

    IF p_source IN ('student_pack', 'additional_hours') AND COALESCE(p_hours, 0) > 0 THEN
        UPDATE users
        SET hours_goal = COALESCE(hours_goal, 0) + p_hours
        WHERE LOWER(email) = LOWER(p_user_email)
        RETURNING hours_goal INTO v_hours_available;
        IF NOT FOUND THEN RAISE EXCEPTION 'USER_NOT_FOUND'; END IF;
    ELSE
        SELECT COALESCE(hours_goal, p_hours, 0) INTO v_hours_available
        FROM users WHERE LOWER(email) = LOWER(p_user_email);
    END IF;

    INSERT INTO payments(
        user_email, customer_email, user_name, amount, amount_eur, currency,
        payment_method, payment_status, payment_id, stripe_payment_intent_id,
        pack_id, pack_label, installments_count, hours_purchased, transmission_type, lesson_unit_minutes, metadata
    ) VALUES (
        LOWER(p_user_email), LOWER(p_user_email), p_student_name, p_amount, p_amount, 'eur',
        p_payment_method, 'completed', p_payment_reference, p_payment_reference,
        p_pack_id, p_pack_label, p_installments_count, COALESCE(p_hours, 0), p_transmission, v_lesson_unit,
        jsonb_build_object('source', p_source, 'stripe_event_id', p_event_id) || v_installment_metadata
    ) ON CONFLICT DO NOTHING;

    -- Only a later charge on the original registration changes that registration.
    -- A pack renewal can have the same buyer and pack but a different Stripe plan.
    IF p_source = 'installment_payment' AND v_plan_reference IS NOT NULL AND EXISTS (
        SELECT 1 FROM stripe_payment_ledger AS l
        WHERE l.payment_reference = v_plan_reference AND l.source = 'registration'
          AND lower(l.user_email) = lower(p_user_email)
    ) THEN
        UPDATE inscription_notifications
        SET amount_paid = coalesce(amount_paid, 0) + p_amount
        WHERE stripe_payment_intent_id = v_plan_reference
          AND lower(user_email) = lower(p_user_email) AND pack = p_pack_id AND status <> 'rejected';
    END IF;

    v_invoice_number := 'FACT-' || TO_CHAR(NOW(), 'YYYYMMDD') || '-' || UPPER(RIGHT(REPLACE(p_payment_reference, '_', ''), 10));
    INSERT INTO invoices(
        invoice_number, user_email, student_name, amount, payment_method,
        description, forfait, hours_purchased, payment_date, stripe_payment_intent_id, lesson_unit_minutes
    ) VALUES (
        v_invoice_number, LOWER(p_user_email), COALESCE(NULLIF(p_student_name, ''), p_user_email),
        p_amount, p_payment_method, COALESCE(NULLIF(p_pack_label, ''), 'Paiement Auto-Ecole Breteuil'),
        p_pack_id, COALESCE(p_hours, 0), NOW(), p_payment_reference, v_lesson_unit
    ) ON CONFLICT (stripe_payment_intent_id) DO NOTHING;

    RETURN jsonb_build_object('ok', TRUE, 'duplicate', FALSE, 'hours_available', COALESCE(v_hours_available, 0));
END;
$function$;
REVOKE ALL ON FUNCTION public.record_successful_payment(text,text,text,text,numeric,text,text,text,integer,text,text,integer,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_successful_payment(text,text,text,text,numeric,text,text,text,integer,text,text,integer,text,integer) TO service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
