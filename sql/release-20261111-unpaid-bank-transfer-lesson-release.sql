BEGIN;
SET LOCAL lock_timeout = '5s';
SELECT pg_advisory_xact_lock(20260908,1);

ALTER TABLE public.lesson_cancellation_audit
    ADD COLUMN IF NOT EXISTS payment_cancellation_reason text,
    ADD COLUMN IF NOT EXISTS payment_cancellation_student_id bigint;

DO $audit_constraint$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conrelid='public.lesson_cancellation_audit'::regclass
            AND conname='lesson_cancellation_audit_payment_reason_check'
    ) THEN
        ALTER TABLE public.lesson_cancellation_audit ADD CONSTRAINT lesson_cancellation_audit_payment_reason_check
        CHECK ((payment_cancellation_reason IS NULL AND payment_cancellation_student_id IS NULL)
            OR (payment_cancellation_reason IS NOT NULL AND payment_cancellation_reason='bank_transfer_not_received'
                AND payment_cancellation_student_id IS NOT NULL));
    END IF;
END;
$audit_constraint$;

CREATE INDEX IF NOT EXISTS lesson_cancellation_audit_bank_transfer_history_idx
    ON public.lesson_cancellation_audit(payment_cancellation_student_id,created_at DESC,id)
    WHERE payment_cancellation_reason='bank_transfer_not_received';

-- Cancellation uses the normal audited booking transaction. The advisory
-- lock is shared by collection, booking and this job so a verified payment
-- that wins the lock preserves the student's lessons.
CREATE OR REPLACE FUNCTION public.release_unpaid_bank_transfer_lessons_for_plan(p_plan_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $release$
DECLARE
    v_now timestamptz;
    v_row record;
    v_result jsonb;
    v_annotated integer;
    v_released integer := 0;
    v_actor text := 'system@payments.invalid';
BEGIN
    PERFORM pg_advisory_xact_lock(20260908,1);
    v_now:=clock_timestamp();
    FOR v_row IN
        SELECT student.id AS student_id, reservation.id AS reservation_id, slot.id AS slot_id, slot.start_at
        FROM public.agency_cash_installments AS plan
        JOIN public.users AS student ON student.id=plan.student_id
        JOIN public.reservations AS reservation ON lower(reservation.email)=lower(student.email)
            AND reservation.lesson_contract_id IS NOT DISTINCT FROM student.active_lesson_contract_id
        JOIN public.slots AS slot ON slot.id=reservation.slot_id
        WHERE (p_plan_id IS NULL OR plan.id=p_plan_id)
          AND plan.payment_method='virement' AND plan.status='open'
          AND plan.second_paid_on IS NULL AND plan.second_not_received_at IS NOT NULL
          AND coalesce(reservation.status,'upcoming') IN ('upcoming','booked','pending')
          AND slot.status='booked'
          AND slot.start_at>v_now AND slot.start_at<=v_now+interval '24 hours'
        ORDER BY slot.start_at,reservation.id
        FOR UPDATE OF plan,reservation,slot
    LOOP
        -- A lesson starting while an earlier cancellation ran is already in progress.
        CONTINUE WHEN v_row.start_at<=clock_timestamp();
        v_result:=public.cancel_lesson_atomic('admin',v_actor,v_row.reservation_id,v_row.slot_id);
        IF v_result->'ok' IS DISTINCT FROM 'true'::jsonb OR v_result->'reservations_deleted' IS DISTINCT FROM '1'::jsonb THEN
            RAISE EXCEPTION 'BANK_TRANSFER_LESSON_CANCELLATION_FAILED';
        END IF;
        UPDATE public.lesson_cancellation_audit
        SET payment_cancellation_reason='bank_transfer_not_received',payment_cancellation_student_id=v_row.student_id
        WHERE reservation_id=v_row.reservation_id AND slot_id=v_row.slot_id
          AND actor_role='admin' AND actor_email=v_actor AND created_at=transaction_timestamp()
          AND payment_cancellation_reason IS NULL;
        GET DIAGNOSTICS v_annotated=ROW_COUNT;
        IF v_annotated<>1 THEN RAISE EXCEPTION 'BANK_TRANSFER_LESSON_CANCELLATION_NOT_AUDITED'; END IF;
        v_released:=v_released+1;
    END LOOP;
    RETURN v_released;
END;
$release$;

CREATE OR REPLACE FUNCTION public.release_unpaid_bank_transfer_lessons()
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $run$
    SELECT jsonb_build_object('ok',true,'released_count',public.release_unpaid_bank_transfer_lessons_for_plan(NULL));
$run$;

CREATE OR REPLACE FUNCTION public.mark_agency_second_installment_not_received(p_plan_id uuid,p_actor text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $mark$
DECLARE
    v_plan public.agency_cash_installments%ROWTYPE;
    v_actor text := lower(btrim(p_actor));
    v_released integer := 0;
BEGIN
    IF p_plan_id IS NULL OR coalesce(v_actor,'')='' THEN RAISE EXCEPTION 'INVALID_CASH_INSTALLMENT'; END IF;
    PERFORM pg_advisory_xact_lock(20260908,1);
    SELECT * INTO v_plan FROM public.agency_cash_installments WHERE id=p_plan_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'CASH_INSTALLMENT_NOT_FOUND'; END IF;
    IF v_plan.payment_method NOT IN ('cheque','virement') THEN RAISE EXCEPTION 'AGENCY_MANUAL_INSTALLMENT_REQUIRED'; END IF;
    IF v_plan.status<>'open' THEN RAISE EXCEPTION 'CASH_INSTALLMENT_ALREADY_PAID'; END IF;
    IF v_plan.second_not_received_at IS NULL THEN
        UPDATE public.agency_cash_installments SET second_not_received_at=statement_timestamp(),second_not_received_by=v_actor
        WHERE id=p_plan_id RETURNING * INTO v_plan;
    END IF;
    IF v_plan.payment_method='virement' THEN
        v_released:=public.release_unpaid_bank_transfer_lessons_for_plan(p_plan_id);
    END IF;
    RETURN jsonb_build_object('ok',true,'plan',to_jsonb(v_plan),'released_count',v_released);
END;
$mark$;

CREATE OR REPLACE FUNCTION public.student_bank_transfer_cancellation_history(p_student_id bigint)
RETURNS TABLE(id uuid,status text,slot_id uuid,lesson_contract_id uuid,lesson_unit_minutes integer,
    payment_cancellation_reason text,slots jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $history$
    SELECT audit.reservation_id,'cancelled'::text,audit.slot_id,
        (audit.reservation_snapshot->>'lesson_contract_id')::uuid,
        (audit.reservation_snapshot->>'lesson_unit_minutes')::integer,
        audit.payment_cancellation_reason,
        jsonb_build_object('start_at',audit.slot_snapshot->'start_at','end_at',audit.slot_snapshot->'end_at',
            'instructor',audit.slot_snapshot->'instructor')
    FROM public.lesson_cancellation_audit AS audit
    WHERE audit.payment_cancellation_student_id=p_student_id AND audit.payment_cancellation_reason='bank_transfer_not_received'
      AND audit.created_at>=statement_timestamp()-interval '90 days'
    ORDER BY audit.created_at DESC,audit.id
    LIMIT 30;
$history$;

CREATE OR REPLACE FUNCTION public.student_agency_installment_payment_method(p_student_email text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $method$
    SELECT plan.payment_method
    FROM public.agency_cash_installments AS plan
    JOIN public.users AS student ON student.id=plan.student_id
    WHERE lower(btrim(student.email))=lower(btrim(p_student_email))
      AND plan.payment_method IN ('cheque','virement') AND plan.status='open'
      AND plan.second_paid_on IS NULL AND plan.second_not_received_at IS NOT NULL;
$method$;

REVOKE ALL ON FUNCTION public.release_unpaid_bank_transfer_lessons_for_plan(uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.release_unpaid_bank_transfer_lessons(),
    public.student_bank_transfer_cancellation_history(bigint),
    public.student_agency_installment_payment_method(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.release_unpaid_bank_transfer_lessons(),
    public.student_bank_transfer_cancellation_history(bigint),
    public.student_agency_installment_payment_method(text) TO service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
