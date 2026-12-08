BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.agency_installment_not_received_email_context(p_id uuid)
RETURNS TABLE(student_email text,student_name text,payment_method text,second_amount_cents integer)
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $context$
    SELECT lower(btrim(student.email)), btrim(concat_ws(' ',student.prenom,student.nom)),
        plan.payment_method,plan.second_amount_cents
    FROM public.agency_cash_installments AS plan
    JOIN public.users AS student ON student.id=plan.student_id
    WHERE plan.id=p_id AND plan.status='open' AND plan.second_paid_on IS NULL
      AND ((plan.payment_method='cash'
                AND (statement_timestamp() AT TIME ZONE 'Europe/Paris')::date>plan.second_due_on)
           OR (plan.payment_method IN ('cheque','virement') AND plan.second_not_received_at IS NOT NULL))
      AND coalesce(student.email,'') ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
      AND to_jsonb(student)->>'account_deleted_at' IS NULL
      AND to_jsonb(student)->>'is_active' IS DISTINCT FROM 'false';
$context$;
REVOKE ALL ON FUNCTION public.agency_installment_not_received_email_context(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.enqueue_overdue_cash_installment_emails()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $enqueue$
DECLARE
    v_enqueued integer;
BEGIN
    INSERT INTO public.agency_installment_not_received_emails(plan_id)
    SELECT plan.id
    FROM public.agency_cash_installments AS plan
    WHERE plan.payment_method='cash' AND plan.status='open' AND plan.second_paid_on IS NULL
      AND (statement_timestamp() AT TIME ZONE 'Europe/Paris')::date>plan.second_due_on
      AND NOT EXISTS (SELECT 1 FROM public.agency_installment_not_received_emails AS job WHERE job.plan_id=plan.id)
    ON CONFLICT (plan_id) DO NOTHING;
    GET DIAGNOSTICS v_enqueued=ROW_COUNT;
    RETURN v_enqueued;
END;
$enqueue$;
REVOKE ALL ON FUNCTION public.enqueue_overdue_cash_installment_emails() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.enqueue_overdue_cash_installment_emails() TO service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
