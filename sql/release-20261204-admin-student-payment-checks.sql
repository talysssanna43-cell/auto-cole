BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.admin_payment_collection_checks (
    source text NOT NULL CHECK (source IN ('pack', 'installment', 'professional')),
    receipt_id uuid NOT NULL,
    checked_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    checked_by text NOT NULL CHECK (length(btrim(checked_by)) BETWEEN 3 AND 254),
    PRIMARY KEY (source, receipt_id)
);
CREATE INDEX IF NOT EXISTS admin_payment_collection_checks_receipt_idx
    ON public.admin_payment_collection_checks(receipt_id);
ALTER TABLE public.admin_payment_collection_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_payment_collection_checks FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.admin_payment_collection_checks TO service_role;

CREATE OR REPLACE FUNCTION public.admin_student_professional_receipts(p_student_id bigint)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $receipts$
    SELECT coalesce(jsonb_agg(to_jsonb(row_data) ORDER BY row_data.planned_on DESC, row_data.id), '[]'::jsonb)
    FROM (
        SELECT e.id, e.contract_id, c.label, e.stage, e.method, e.amount_cents, e.planned_on, e.paid_on,
            coalesce(a.lesson_contract_id = u.active_lesson_contract_id, false) AS can_collect
        FROM public.users u
        JOIN public.student_contracts c ON c.student_id = u.id::text
            OR (c.student_id IS NULL AND lower(c.student_email) = lower(u.email))
        JOIN public.contract_review_accounts a ON a.contract_id = c.id
        JOIN public.professional_agency_payments e ON e.contract_id = c.id
        WHERE u.id = p_student_id AND u.account_deleted_at IS NULL
        ORDER BY e.planned_on DESC, e.id
        LIMIT 80
    ) row_data;
$receipts$;

CREATE OR REPLACE FUNCTION public.admin_mark_payment_not_collected(
    p_student_id bigint, p_source text, p_receipt_id uuid, p_actor text)
RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $check$
DECLARE
    v_actor text := lower(btrim(p_actor));
    v_open uuid;
    v_checked_at timestamptz;
BEGIN
    IF p_student_id IS NULL OR p_receipt_id IS NULL OR p_source IS NULL
        OR coalesce(length(v_actor), 0) NOT BETWEEN 3 AND 254 THEN
        RAISE EXCEPTION 'PAYMENT_CHECK_NOT_OPEN';
    END IF;
    PERFORM 1 FROM public.users WHERE id = p_student_id AND account_deleted_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'PAYMENT_CHECK_NOT_OPEN'; END IF;

    CASE p_source
        WHEN 'pack' THEN
            SELECT r.id INTO v_open FROM public.admin_pack_payment_receipts r
            WHERE r.id = p_receipt_id AND r.student_id = p_student_id
                AND r.status = 'pending' AND r.paid_on IS NULL
            FOR UPDATE;
        WHEN 'installment' THEN
            SELECT r.id INTO v_open FROM public.agency_cash_installments r
            WHERE r.id = p_receipt_id AND r.student_id = p_student_id
                AND r.payment_method IN ('cash', 'cheque', 'virement')
                AND r.status = 'open' AND r.second_paid_on IS NULL
            FOR UPDATE;
        WHEN 'professional' THEN
            SELECT r.id INTO v_open FROM public.professional_agency_payments r
            JOIN public.student_contracts c ON c.id = r.contract_id
            JOIN public.contract_review_accounts a ON a.contract_id = c.id
            JOIN public.users u ON u.id = p_student_id AND a.lesson_contract_id = u.active_lesson_contract_id
                AND (c.student_id = u.id::text OR (c.student_id IS NULL AND lower(c.student_email) = lower(u.email)))
            WHERE r.id = p_receipt_id AND r.paid_on IS NULL
            FOR UPDATE OF r;
        ELSE
            RAISE EXCEPTION 'PAYMENT_CHECK_NOT_OPEN';
    END CASE;
    IF v_open IS NULL THEN RAISE EXCEPTION 'PAYMENT_CHECK_NOT_OPEN'; END IF;

    INSERT INTO public.admin_payment_collection_checks (source, receipt_id, checked_by)
    VALUES (p_source, p_receipt_id, v_actor)
    ON CONFLICT (source, receipt_id) DO NOTHING;
    SELECT checked_at INTO STRICT v_checked_at FROM public.admin_payment_collection_checks
    WHERE source = p_source AND receipt_id = p_receipt_id;
    RETURN v_checked_at;
END;
$check$;

REVOKE ALL ON FUNCTION public.admin_student_professional_receipts(bigint),
    public.admin_mark_payment_not_collected(bigint,text,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_student_professional_receipts(bigint),
    public.admin_mark_payment_not_collected(bigint,text,uuid,text) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
