BEGIN;
SET LOCAL lock_timeout = '5s';

-- Renewals use their own payment and contract evidence, independently of
-- the original registration.
CREATE OR REPLACE FUNCTION public.paid_pack_contract_matches_current(
    p_requirement public.pack_contract_requirements, p_user public.users)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $paid$
BEGIN
    IF NOT coalesce(public.pack_contract_matches_current(p_requirement,p_user),false)
        OR p_user.account_deleted_at IS NOT NULL
        OR coalesce(p_user.is_admin,false) OR coalesce(p_user.is_moniteur,false)
        OR NOT coalesce(public.contract_is_b_training(p_requirement.pack_id),false)
        OR p_requirement.lesson_unit_minutes IS DISTINCT FROM 45
        OR p_requirement.lesson_unit_minutes IS DISTINCT FROM p_user.lesson_unit_minutes
        OR p_requirement.transmission IS DISTINCT FROM p_user.transmission_type
        OR coalesce(p_requirement.paid_cents,0)<=0
        OR nullif(btrim(p_requirement.payment_reference),'') IS NULL
    THEN RETURN false; END IF;

    IF p_requirement.order_id IS NOT NULL THEN
        RETURN EXISTS (
            SELECT 1 FROM public.pack_purchase_orders o
            JOIN public.stripe_payment_ledger l ON l.payment_reference=o.payment_reference
            WHERE o.id=p_requirement.order_id AND o.user_email=lower(p_user.email)
                AND o.status='active' AND o.activated_at IS NOT NULL AND o.paid_at IS NOT NULL
                AND o.lesson_contract_id IS NOT DISTINCT FROM p_requirement.lesson_contract_id
                AND o.pack_id=p_requirement.pack_id AND o.courses=p_requirement.courses
                AND o.transmission=p_requirement.transmission
                AND o.amount_cents=p_requirement.total_cents AND o.payment_reference=p_requirement.payment_reference
                AND o.payment_method=p_requirement.payment_method
                AND o.payment_method IN ('stripe_checkout','stripe_card_installment','paypal')
                AND l.user_email=lower(p_user.email) AND l.source='pack_purchase'
                AND l.amount*100=p_requirement.paid_cents
                AND p_requirement.paid_cents=CASE WHEN o.payment_method='stripe_card_installment'
                    THEN (o.amount_cents+1)/2 ELSE o.amount_cents END
        );
    END IF;

    RETURN EXISTS (
        SELECT 1 FROM public.admin_pack_change_operations a
        JOIN public.invoices i ON i.id=a.invoice_id
        JOIN public.payments p ON p.id=a.payment_id
        WHERE a.id=p_requirement.operation_id AND a.applied AND a.user_email=lower(p_user.email)
            AND a.contract_id IS NOT DISTINCT FROM p_requirement.lesson_contract_id
            AND a.quote->>'new_pack'=p_requirement.pack_id AND a.quote->>'transmission'=p_requirement.transmission
            AND a.quote->>'courses'=p_requirement.courses::text AND a.quote->>'total_cents'=p_requirement.total_cents::text
            AND a.payment_method=p_requirement.payment_method AND a.payment_reference=p_requirement.payment_reference
            AND a.paid_cents>0
            AND i.user_email=a.user_email AND i.admin_operation_id=a.id
            AND i.lesson_contract_id IS NOT DISTINCT FROM a.contract_id
            AND i.amount*100=a.paid_cents AND i.payment_method=a.payment_method
            AND i.forfait=p_requirement.pack_id AND i.pack_total_cents=p_requirement.total_cents
            AND i.pack_total_courses=p_requirement.courses
            AND p.user_email=a.user_email AND p.pack_id=p_requirement.pack_id
            AND p.amount_eur*100=a.paid_cents AND p.payment_method=a.payment_method
            AND p.payment_status IN ('paid','completed') AND p.metadata->>'receipt'=a.payment_reference
            AND p.metadata->>'operation_id'=a.id::text
            AND (
                (a.payment_method IN ('cash','cheque','virement') AND p.payment_id='cash:'||a.id::text)
                OR (a.payment_method='stripe_checkout' AND p.payment_id='stripe:'||a.id::text
                    AND EXISTS (
                        SELECT 1 FROM public.student_pack_change_orders o
                        WHERE o.id=a.id AND o.user_email=a.user_email AND o.payment_reference=a.payment_reference
                            AND o.amount_cents=a.paid_cents AND o.paid_at IS NOT NULL AND (
                                o.status='active'
                                OR (o.status='paid_pending_activation'
                                    AND current_setting('breteuil.pack_contract_operation',true)=a.id::text)
                            )
                    ))
            )
    );
END;
$paid$;

CREATE OR REPLACE FUNCTION public.pack_contract_evaluation_ready(
    p_requirement public.pack_contract_requirements, p_evaluation public.student_evaluations)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $ready$
    SELECT coalesce(p_evaluation.transmission=(CASE WHEN p_requirement.transmission='auto' THEN 'automatic' ELSE 'manual' END)
        AND (public.initial_evaluation_contract_ready_for_intake(to_jsonb(p_evaluation))
        OR (public.initial_digital_assessment_ready(to_jsonb(p_evaluation)) AND EXISTS (
            SELECT 1 FROM public.users u WHERE lower(u.email)=lower(p_evaluation.student_email)
                AND u.id::text=p_requirement.student_id
                AND public.paid_pack_contract_matches_current(p_requirement,u)
        ))),false);
$ready$;

-- Keep the routine privilege and current signature/booking checks. Abort
-- rather than replacing an unexpected installed baseline.
DO $compatibility$
DECLARE patch record; definition text;
BEGIN
    FOR patch IN SELECT * FROM (VALUES
        ('public.queue_pack_contract(public.pack_contract_requirements,text)',
            $old$NOT coalesce(public.initial_evaluation_contract_ready_for_intake(to_jsonb(v_eval)),false)
       OR v_eval.transmission IS DISTINCT FROM (CASE WHEN p_requirement.transmission='auto' THEN 'automatic' ELSE 'manual' END)$old$,
            $new$NOT public.pack_contract_evaluation_ready(p_requirement,v_eval)
       OR (v_eval.source='digital_assessment' AND current_setting('breteuil.digital_pack_contract',true)
               IS DISTINCT FROM p_requirement.id::text)$new$),
        ('public.current_pack_contract_booking_status(text)',
            $old$coalesce(public.initial_evaluation_contract_ready_for_intake(to_jsonb(v_eval))
          AND v_eval.transmission=(CASE WHEN v_requirement.transmission='auto' THEN 'automatic' ELSE 'manual' END),false)$old$,
            $new$public.pack_contract_evaluation_ready(v_requirement,v_eval)$new$),
        ('public.queue_pack_contract(public.pack_contract_requirements,text)',
            'ORDER BY evaluated_at DESC,created_at DESC LIMIT 1',
            'ORDER BY evaluated_at DESC,created_at DESC,id DESC LIMIT 1'),
        ('public.current_pack_contract_booking_status(text)',
            'ORDER BY evaluated_at DESC,created_at DESC LIMIT 1',
            'ORDER BY evaluated_at DESC,created_at DESC,id DESC LIMIT 1'),
        ('public.current_pack_contract_booking_status(text)',
            $old$'evaluation_completed',v_ready,'contract_id',v_contract.id,'contract_url'$old$,
            $new$'evaluation_completed',v_ready,'contract_id',v_contract.id,'pack_requirement_id',v_requirement.id,'contract_url'$new$)
    ) AS p(signature,anchor,replacement) LOOP
        patch.anchor:=replace(patch.anchor,chr(13)||chr(10),chr(10));
        patch.replacement:=replace(patch.replacement,chr(13)||chr(10),chr(10));
        definition:=replace(pg_get_functiondef(to_regprocedure(patch.signature)),chr(13)||chr(10),chr(10));
        IF strpos(definition,patch.replacement)>0 THEN CONTINUE; END IF;
        IF definition IS NULL OR length(definition)-length(replace(definition,patch.anchor,''))<>length(patch.anchor)
        THEN RAISE EXCEPTION 'PACK_DIGITAL_ASSESSMENT_BASELINE_CHANGED: %',patch.signature; END IF;
        EXECUTE replace(definition,patch.anchor,patch.replacement);
    END LOOP;
END;
$compatibility$;

CREATE OR REPLACE FUNCTION public.guard_digital_assessment_contract()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $guard$
DECLARE eligibility jsonb; requirement public.pack_contract_requirements%ROWTYPE;
    evaluation public.student_evaluations%ROWTYPE;
    pack_requirement_id text:=NEW.contract_data#>>'{traceability,pack_requirement_id}';
BEGIN
    IF NEW.contract_data#>'{document,digital_assessment_contract}' IS DISTINCT FROM 'true'::jsonb THEN RETURN NEW; END IF;
    IF pack_requirement_id IS NOT NULL THEN
        SELECT r.* INTO requirement FROM public.pack_contract_requirements r
            JOIN public.users u ON u.id::text=r.student_id
            WHERE r.id::text=pack_requirement_id AND r.student_id=NEW.student_id
                AND lower(u.email)=lower(NEW.student_email)
                AND public.paid_pack_contract_matches_current(r,u);
        IF NOT FOUND THEN RAISE EXCEPTION 'DIGITAL_ASSESSMENT_CONTRACT_NOT_ELIGIBLE'; END IF;
        SELECT * INTO evaluation FROM public.student_evaluations WHERE lower(student_email)=lower(NEW.student_email)
            ORDER BY evaluated_at DESC,created_at DESC,id DESC LIMIT 1;
        IF NOT FOUND OR evaluation.id IS DISTINCT FROM NEW.evaluation_id
            OR NOT public.pack_contract_evaluation_ready(requirement,evaluation)
            OR NOT public.contract_document_from_digital_assessment(NEW.contract_data)
            OR NOT coalesce(public.contract_initial_evaluation_ready(NEW.contract_data,to_jsonb(evaluation)),false)
            OR NEW.contract_data#>>'{traceability,registration_origin}' IS DISTINCT FROM 'pack_change'
            OR NEW.contract_data#>>'{framework,purpose}' IS DISTINCT FROM 'personal'
            OR requirement.learner_details#>>'{contract_framework,purpose}' IS DISTINCT FROM 'personal'
            OR requirement.learner_details#>>'{contract_framework,payer}' IS DISTINCT FROM 'student'
            OR requirement.learner_details#>>'{contract_framework,conclusion_mode}' IS DISTINCT FROM 'distance'
            OR NEW.contract_data#>>'{training,pack_id}' IS DISTINCT FROM requirement.pack_id
            OR NEW.contract_data#>>'{training,practical_lessons}' IS DISTINCT FROM requirement.courses::text
            OR NEW.contract_data#>>'{training,lesson_unit_minutes}' IS DISTINCT FROM requirement.lesson_unit_minutes::text
            OR NEW.contract_data#>>'{training,transmission}' IS DISTINCT FROM evaluation.transmission
            OR NEW.contract_data#>>'{pricing,total_cents}' IS DISTINCT FROM requirement.base_amount_cents::text
            OR NEW.contract_data#>>'{traceability,purchase_snapshot,total_due_cents}' IS DISTINCT FROM requirement.total_cents::text
        THEN RAISE EXCEPTION 'DIGITAL_ASSESSMENT_CONTRACT_NOT_ELIGIBLE'; END IF;
        RETURN NEW;
    END IF;

    eligibility:=public.student_digital_assessment_contract_eligibility(NEW.student_email,NEW.evaluation_id);
    IF NOT public.contract_document_from_digital_assessment(NEW.contract_data)
        OR eligibility->>'eligible' IS DISTINCT FROM 'true'
        OR NEW.student_id IS DISTINCT FROM eligibility->>'student_id'
        OR NEW.contract_data#>>'{traceability,registration_id}' IS DISTINCT FROM eligibility->>'registration_id'
        OR NEW.contract_data#>>'{evaluation,initial_pdf_sha256}' IS DISTINCT FROM eligibility->>'evaluation_pdf_sha256'
        OR NEW.contract_data#>>'{framework,purpose}' IS DISTINCT FROM eligibility->>'purpose'
        OR NEW.contract_data#>>'{training,pack_id}' IS DISTINCT FROM eligibility#>>'{purchase,pack_id}'
        OR NEW.contract_data#>>'{training,practical_lessons}' IS DISTINCT FROM eligibility#>>'{purchase,hours_purchased}'
        OR NEW.contract_data#>>'{pricing,total_cents}' IS DISTINCT FROM eligibility#>>'{purchase,base_amount_cents}'
    THEN RAISE EXCEPTION 'DIGITAL_ASSESSMENT_CONTRACT_NOT_ELIGIBLE'; END IF;
    RETURN NEW;
END;
$guard$;

REVOKE ALL ON FUNCTION public.paid_pack_contract_matches_current(public.pack_contract_requirements,public.users),
    public.pack_contract_evaluation_ready(public.pack_contract_requirements,public.student_evaluations),
    public.guard_digital_assessment_contract() FROM PUBLIC,anon,authenticated,service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
