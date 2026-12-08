BEGIN;
SET LOCAL lock_timeout = '5s';

-- Apply after release-20261111-admin-pack-agency-payments.sql.
CREATE OR REPLACE FUNCTION public.confirm_admin_pack_payment_receipt(
    p_receipt_id uuid, p_paid_on date, p_receipt_reference text, p_actor text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $confirm$
DECLARE
    v_receipt public.admin_pack_payment_receipts%ROWTYPE;
    v_student_id bigint;
    v_email text;
    v_name text;
    v_actor text := lower(btrim(p_actor));
    v_reference text := btrim(p_receipt_reference);
    v_paid_at timestamptz := p_paid_on::timestamp AT TIME ZONE 'Europe/Paris';
    v_invoice_number text := 'FACT-AGENCE-' || replace(p_receipt_id::text, '-', '');
BEGIN
    IF p_receipt_id IS NULL OR p_paid_on IS NULL
        OR p_paid_on > (statement_timestamp() AT TIME ZONE 'Europe/Paris')::date
        OR p_paid_on < date '0001-01-01'
        OR length(coalesce(v_reference, '')) NOT BETWEEN 3 AND 200
        OR length(coalesce(v_actor, '')) NOT BETWEEN 3 AND 254 THEN
        RAISE EXCEPTION 'INVALID_PACK_PAYMENT_RECEIPT';
    END IF;

    SELECT student_id INTO v_student_id FROM public.admin_pack_payment_receipts WHERE id = p_receipt_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'PACK_PAYMENT_RECEIPT_NOT_FOUND'; END IF;
    -- Lock the student first so an email correction cannot race the receipt.
    SELECT lower(btrim(email)), btrim(concat_ws(' ', prenom, nom)) INTO v_email, v_name
    FROM public.users WHERE id = v_student_id FOR SHARE;
    SELECT * INTO STRICT v_receipt FROM public.admin_pack_payment_receipts WHERE id = p_receipt_id FOR UPDATE;

    IF v_receipt.status = 'paid' THEN
        IF v_receipt.paid_on IS DISTINCT FROM p_paid_on OR v_receipt.receipt_reference IS DISTINCT FROM v_reference THEN
            RAISE EXCEPTION 'PACK_PAYMENT_RECEIPT_ALREADY_CONFIRMED';
        END IF;
        RETURN jsonb_build_object('ok', true, 'invoice_id', v_receipt.invoice_id, 'duplicate', true);
    END IF;

    v_email := coalesce(nullif(v_email, ''), v_receipt.user_email);
    v_name := coalesce(nullif(v_name, ''), nullif(v_receipt.student_name, ''), v_email);
    INSERT INTO public.invoices(id, invoice_number, user_email, student_name, amount, payment_method,
        description, forfait, hours_purchased, payment_date, lesson_unit_minutes, invoice_kind,
        lesson_contract_id, pack_total_cents, pack_total_courses)
    VALUES(v_receipt.invoice_id, v_invoice_number, v_email, v_name, v_receipt.amount_cents / 100.0,
        v_receipt.payment_method, v_receipt.pack_label, v_receipt.pack_id, v_receipt.courses, v_paid_at,
        45, 'pack_renewal', v_receipt.contract_id, v_receipt.amount_cents, v_receipt.courses);

    INSERT INTO public.payments(id, amount_eur, currency, pack_id, pack_label, customer_email, user_email,
        amount, payment_method, payment_status, payment_id, user_name, hours_purchased, transmission_type,
        lesson_unit_minutes, created_at, metadata)
    VALUES(v_receipt.payment_id, v_receipt.amount_cents / 100.0, 'eur', v_receipt.pack_id, v_receipt.pack_label,
        v_email, v_email, v_receipt.amount_cents / 100.0, v_receipt.payment_method, 'paid',
        'agency:' || v_receipt.id, v_name, v_receipt.courses, v_receipt.transmission, 45, v_paid_at,
        jsonb_build_object('source', 'admin_pack_renewal', 'invoice_id', v_receipt.invoice_id,
            'invoice_number', v_invoice_number, 'operation_id', v_receipt.id, 'contract_id', v_receipt.contract_id,
            'activation_status', 'active', 'receipt', v_reference));

    UPDATE public.admin_pack_payment_receipts SET status = 'paid', paid_on = p_paid_on, receipt_reference = v_reference,
        confirmed_by = v_actor, confirmed_at = statement_timestamp()
    WHERE id = p_receipt_id;
    RETURN jsonb_build_object('ok', true, 'invoice_id', v_receipt.invoice_id, 'duplicate', false);
END;
$confirm$;

REVOKE ALL ON FUNCTION public.confirm_admin_pack_payment_receipt(uuid,date,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_admin_pack_payment_receipt(uuid,date,text,text) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
