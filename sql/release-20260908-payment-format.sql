-- Preserve historical data; store the effective lesson format only for new payments.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE OR REPLACE FUNCTION public.record_successful_payment(p_event_id text, p_payment_reference text, p_user_email text, p_student_name text, p_amount numeric, p_source text, p_pack_id text, p_pack_label text, p_hours integer, p_transmission text, p_payment_method text, p_installments_count integer DEFAULT NULL::integer)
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
BEGIN
    IF p_amount IS NULL OR p_amount <= 0 OR coalesce(trim(p_payment_reference),'')='' OR coalesce(trim(p_user_email),'')='' THEN
        RAISE EXCEPTION 'INVALID_PAYMENT_DATA';
    END IF;
    SELECT coalesce(lesson_unit_minutes,CASE WHEN lower(coalesce(forfait,'')) LIKE 'tarif-%' THEN 45 ELSE 120 END)
    INTO v_lesson_unit FROM users WHERE lower(email)=lower(p_user_email);
    INSERT INTO stripe_payment_ledger(event_id, payment_reference, user_email, amount, source, hours_credited)
    VALUES (p_event_id, p_payment_reference, LOWER(p_user_email), p_amount, p_source,
        CASE WHEN p_source IN ('student_pack', 'additional_hours') THEN GREATEST(COALESCE(p_hours, 0), 0) ELSE 0 END)
    ON CONFLICT (payment_reference) DO NOTHING
    RETURNING id INTO v_inserted;

    IF v_inserted IS NULL THEN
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
        jsonb_build_object('source', p_source, 'stripe_event_id', p_event_id)
    ) ON CONFLICT DO NOTHING;

    IF p_source = 'installment_payment' THEN
        UPDATE inscription_notifications
        SET amount_paid = COALESCE(amount_paid, 0) + p_amount
        WHERE id = (
            SELECT id
            FROM inscription_notifications
            WHERE LOWER(user_email) = LOWER(p_user_email)
              AND status <> 'rejected'
              AND pack = p_pack_id
            ORDER BY created_at DESC
            LIMIT 1
        );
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
REVOKE ALL ON FUNCTION public.record_successful_payment(text,text,text,text,numeric,text,text,text,integer,text,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_successful_payment(text,text,text,text,numeric,text,text,text,integer,text,text,integer) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
