-- Keep the lesson balance and the signed document separate. A verified
-- activation or agency change records its own immutable signature requirement.
-- Only the versioned RPCs below opt the matching order or operation in.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.pack_contract_requirements (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id text NOT NULL,
    order_id uuid UNIQUE REFERENCES public.pack_purchase_orders(id),
    operation_id uuid UNIQUE REFERENCES public.admin_pack_change_operations(id),
    pack_id text NOT NULL,
    pack_label text NOT NULL,
    courses integer NOT NULL CHECK (courses > 0),
    transmission text NOT NULL CHECK (transmission IN ('manual','auto')),
    lesson_unit_minutes integer NOT NULL CHECK (lesson_unit_minutes IN (45,120)),
    lesson_contract_id uuid REFERENCES public.lesson_contracts(id),
    total_cents integer NOT NULL CHECK (total_cents > 0),
    base_amount_cents integer NOT NULL CHECK (base_amount_cents > 0 AND base_amount_cents <= total_cents),
    paid_cents integer NOT NULL CHECK (paid_cents >= 0 AND paid_cents <= total_cents),
    payment_method text NOT NULL,
    payment_reference text,
    second_due_on date,
    learner_details jsonb NOT NULL,
    quoted_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    superseded_at timestamptz,
    CHECK (num_nonnulls(order_id,operation_id) = 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS pack_contract_current ON public.pack_contract_requirements(student_id) WHERE superseded_at IS NULL;
ALTER TABLE public.pack_contract_requirements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pack_contract_requirements FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.pack_contract_requirements TO service_role;

ALTER TABLE public.contract_signature_jobs ADD COLUMN IF NOT EXISTS pack_requirement_id uuid REFERENCES public.pack_contract_requirements(id);
ALTER TABLE public.contract_signature_jobs DROP CONSTRAINT IF EXISTS contract_signature_jobs_evaluation_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS contract_signature_jobs_pack_evaluation ON public.contract_signature_jobs(pack_requirement_id,evaluation_id);
CREATE UNIQUE INDEX IF NOT EXISTS contract_signature_jobs_initial_evaluation
    ON public.contract_signature_jobs(evaluation_id) WHERE pack_requirement_id IS NULL;

DO $migration$
DECLARE v_routine text; v_definition text; v_anchor text := 'ON CONFLICT(evaluation_id) DO NOTHING';
BEGIN
    FOREACH v_routine IN ARRAY ARRAY[
        'public.queue_initial_contract_signature()',
        'public.queue_student_registration_contract_signature(public.student_evaluations)'
    ] LOOP
        SELECT pg_get_functiondef(to_regprocedure(v_routine)) INTO v_definition;
        IF v_definition IS NULL THEN RAISE EXCEPTION 'PACK_CONTRACT_QUEUE_BASELINE_REQUIRED: %',v_routine; END IF;
        IF strpos(v_definition,'ON CONFLICT(evaluation_id) WHERE pack_requirement_id IS NULL DO NOTHING')>0 THEN CONTINUE; END IF;
        IF length(v_definition)-length(replace(v_definition,v_anchor,''))<>length(v_anchor) THEN
            RAISE EXCEPTION 'PACK_CONTRACT_QUEUE_BASELINE_CHANGED: %',v_routine;
        END IF;
        EXECUTE replace(v_definition,v_anchor,'ON CONFLICT(evaluation_id) WHERE pack_requirement_id IS NULL DO NOTHING');
    END LOOP;
END;
$migration$;

CREATE OR REPLACE FUNCTION public.queue_pack_contract(p_requirement public.pack_contract_requirements,p_email text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $queue$
DECLARE v_eval public.student_evaluations%ROWTYPE;
BEGIN
    IF p_requirement.superseded_at IS NOT NULL THEN RETURN; END IF;
    SELECT * INTO v_eval FROM public.student_evaluations WHERE lower(student_email)=lower(p_email)
      ORDER BY evaluated_at DESC,created_at DESC LIMIT 1;
    IF NOT coalesce(public.initial_evaluation_contract_ready_for_intake(to_jsonb(v_eval)),false)
       OR v_eval.transmission IS DISTINCT FROM (CASE WHEN p_requirement.transmission='auto' THEN 'automatic' ELSE 'manual' END) THEN RETURN; END IF;
    INSERT INTO public.contract_signature_jobs(student_email,evaluation_id,pack_requirement_id)
      VALUES(lower(p_email),v_eval.id,p_requirement.id)
      ON CONFLICT(pack_requirement_id,evaluation_id) DO NOTHING;
END;
$queue$;

CREATE OR REPLACE FUNCTION public.record_verified_pack_contract_requirement()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $record$
DECLARE v_order public.pack_purchase_orders%ROWTYPE;
    v_operation public.admin_pack_change_operations%ROWTYPE;
    v_requirement public.pack_contract_requirements%ROWTYPE;
    v_total integer;
    v_second_due date;
    v_details jsonb:=NEW.contract_student_details;
    v_order_id uuid:=nullif(current_setting('breteuil.pack_contract_order',true),'')::uuid;
    v_operation_id uuid:=nullif(current_setting('breteuil.pack_contract_operation',true),'')::uuid;
BEGIN
    IF num_nonnulls(v_order_id,v_operation_id)<>1
       OR NEW.forfait IS NULL OR NOT public.contract_is_b_training(NEW.forfait)
       OR coalesce(NEW.is_admin,false) OR coalesce(NEW.is_moniteur,false)
       OR (NEW.forfait IS NOT DISTINCT FROM OLD.forfait
           AND NEW.active_lesson_contract_id IS NOT DISTINCT FROM OLD.active_lesson_contract_id
           AND NEW.pack_amendment_id IS NOT DISTINCT FROM OLD.pack_amendment_id) THEN RETURN NEW; END IF;

    IF v_operation_id IS NOT NULL THEN
        SELECT * INTO v_operation FROM public.admin_pack_change_operations a
          WHERE a.id=v_operation_id AND a.applied AND a.user_email=lower(NEW.email) AND a.created_at=now()
            AND a.contract_id IS NOT DISTINCT FROM NEW.active_lesson_contract_id
            AND a.quote->>'new_pack'=NEW.forfait
            AND ((a.quote->>'mode'='amendment' AND a.id=NEW.pack_amendment_id)
              OR (a.quote->>'mode'='renewal' AND NEW.active_lesson_contract_id IS DISTINCT FROM OLD.active_lesson_contract_id));
    ELSE
        SELECT * INTO v_order FROM public.pack_purchase_orders o
          WHERE o.id=v_order_id AND o.lesson_contract_id=NEW.active_lesson_contract_id
          AND o.user_email=lower(NEW.email) AND o.pack_id=NEW.forfait AND o.status='active' AND o.activated_at=now()
          AND NEW.active_lesson_contract_id IS DISTINCT FROM OLD.active_lesson_contract_id;
    END IF;
    IF NOT FOUND THEN RETURN NEW; END IF;

    v_total:=coalesce(v_order.amount_cents,(v_operation.quote->>'total_cents')::integer);
    IF v_operation.id IS NOT NULL AND EXISTS(SELECT 1 FROM pg_attribute
        WHERE attrelid=to_regclass('public.agency_cash_installments')
          AND attname='pack_change_operation_id' AND NOT attisdropped) THEN
        SELECT second_due_on INTO v_second_due FROM public.agency_cash_installments WHERE pack_change_operation_id=v_operation.id;
    END IF;
    IF coalesce(v_details->'contract_framework','{}'::jsonb)='{}'::jsonb THEN
        SELECT jsonb_build_object('contract_framework',c.contract_data->'framework',
          'birth_place',c.contract_data#>>'{student,birth_place}',
          'professional_purpose',c.contract_data#>'{student,professional_purpose}')
        INTO v_details FROM public.student_contracts c
        JOIN public.student_contract_decisions d ON d.contract_id=c.id AND d.decision='accepted'
        WHERE lower(c.student_email)=lower(NEW.email) AND c.student_id=NEW.id::text
          AND c.contract_data#>>'{training,pack_id}'=OLD.forfait
          AND c.contract_data#>>'{student,is_minor}'='false'
          AND c.school_signed_at IS NOT NULL AND public.school_contract_has_documented_approval(c)
        ORDER BY c.created_at DESC LIMIT 1;
    END IF;
    IF v_details#>>'{contract_framework,purpose}'='professional'
       OR v_details#>>'{professional_purpose,professional_need}'='true' THEN
        RAISE EXCEPTION 'PROFESSIONAL_PACK_REVIEW_REQUIRED';
    END IF;
    -- An online order proves the conclusion channel of this new pack. Its
    -- purpose and payer still require their own evidence from the dossier.
    IF v_order.id IS NOT NULL AND v_details#>>'{contract_framework,purpose}'='personal'
        AND v_details#>>'{contract_framework,payer}'='student' THEN
        v_details:=jsonb_set(v_details,'{contract_framework,conclusion_mode}','"distance"');
    END IF;
    UPDATE public.pack_contract_requirements SET superseded_at=now()
        WHERE student_id=NEW.id::text AND superseded_at IS NULL;
    INSERT INTO public.pack_contract_requirements(student_id,order_id,operation_id,pack_id,pack_label,courses,transmission,
        lesson_unit_minutes,lesson_contract_id,total_cents,base_amount_cents,paid_cents,payment_method,payment_reference,
        second_due_on,learner_details,quoted_at)
    VALUES(NEW.id::text,v_order.id,v_operation.id,NEW.forfait,
        coalesce(v_order.pack_label,v_operation.quote->>'pack_label'),
        coalesce(v_order.courses,(v_operation.quote->>'courses')::integer),NEW.transmission_type,
        NEW.lesson_unit_minutes,NEW.active_lesson_contract_id,
        v_total,CASE WHEN v_order.payment_method='stripe_card_installment' THEN round(v_total / 1.03)::integer ELSE v_total END,
        CASE WHEN v_order.id IS NOT NULL THEN CASE WHEN v_order.payment_method='stripe_card_installment'
          THEN (v_order.amount_cents+1)/2 ELSE v_order.amount_cents END
          ELSE least((v_operation.quote->>'total_cents')::integer,
            v_operation.paid_cents+coalesce((v_operation.quote->>'prior_paid_cents')::integer,0)) END,
        coalesce(v_order.payment_method,v_operation.payment_method),v_order.payment_reference,v_second_due,
        coalesce(v_details,'{}'),coalesce(v_order.created_at,v_operation.created_at))
    RETURNING * INTO v_requirement;
    PERFORM public.queue_pack_contract(v_requirement,NEW.email);
    RETURN NEW;
END;
$record$;
DROP TRIGGER IF EXISTS record_verified_pack_contract_requirement ON public.users;
CREATE TRIGGER record_verified_pack_contract_requirement AFTER UPDATE OF forfait,active_lesson_contract_id,pack_amendment_id ON public.users
FOR EACH ROW EXECUTE FUNCTION public.record_verified_pack_contract_requirement();

CREATE OR REPLACE FUNCTION public.activate_paid_pack_purchase_with_contract(p_order_id uuid,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $activate$
DECLARE v_previous_order text:=coalesce(current_setting('breteuil.pack_contract_order',true),'');
    v_previous_operation text:=coalesce(current_setting('breteuil.pack_contract_operation',true),'');
    v_result jsonb;
BEGIN
    PERFORM set_config('breteuil.pack_contract_order',p_order_id::text,true);
    PERFORM set_config('breteuil.pack_contract_operation','',true);
    v_result:=public.activate_paid_pack_purchase(p_order_id,p_email);
    PERFORM set_config('breteuil.pack_contract_order',v_previous_order,true);
    PERFORM set_config('breteuil.pack_contract_operation',v_previous_operation,true);
    RETURN v_result||jsonb_build_object('pack_contract_required',EXISTS(
        SELECT 1 FROM public.pack_contract_requirements WHERE order_id=p_order_id AND superseded_at IS NULL));
END;
$activate$;

CREATE OR REPLACE FUNCTION public.admin_change_student_pack_flexible_atomic_with_contract(
    p_actor text,p_quote jsonb,p_paid_cents integer,p_payment_method text,p_payment_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $agency$
DECLARE v_operation_id uuid:=(p_quote->>'request_id')::uuid;
    v_previous_order text:=coalesce(current_setting('breteuil.pack_contract_order',true),'');
    v_previous_operation text:=coalesce(current_setting('breteuil.pack_contract_operation',true),'');
    v_result jsonb;
BEGIN
    PERFORM set_config('breteuil.pack_contract_order','',true);
    PERFORM set_config('breteuil.pack_contract_operation',v_operation_id::text,true);
    v_result:=public.admin_change_student_pack_flexible_atomic(p_actor,p_quote,p_paid_cents,p_payment_method,p_payment_reference);
    PERFORM set_config('breteuil.pack_contract_order',v_previous_order,true);
    PERFORM set_config('breteuil.pack_contract_operation',v_previous_operation,true);
    RETURN v_result||jsonb_build_object('pack_contract_required',EXISTS(
        SELECT 1 FROM public.pack_contract_requirements WHERE operation_id=v_operation_id AND superseded_at IS NULL));
END;
$agency$;

CREATE OR REPLACE FUNCTION public.admin_change_legacy_student_pack_atomic_with_contract(
    p_actor text,p_quote jsonb,p_paid_cents integer,p_payment_method text,p_payment_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $agency$
DECLARE v_operation_id uuid:=(p_quote->>'request_id')::uuid;
    v_previous_order text:=coalesce(current_setting('breteuil.pack_contract_order',true),'');
    v_previous_operation text:=coalesce(current_setting('breteuil.pack_contract_operation',true),'');
    v_result jsonb;
BEGIN
    PERFORM set_config('breteuil.pack_contract_order','',true);
    PERFORM set_config('breteuil.pack_contract_operation',v_operation_id::text,true);
    v_result:=public.admin_change_legacy_student_pack_atomic(p_actor,p_quote,p_paid_cents,p_payment_method,p_payment_reference);
    PERFORM set_config('breteuil.pack_contract_order',v_previous_order,true);
    PERFORM set_config('breteuil.pack_contract_operation',v_previous_operation,true);
    RETURN v_result||jsonb_build_object('pack_contract_required',EXISTS(
        SELECT 1 FROM public.pack_contract_requirements WHERE operation_id=v_operation_id AND superseded_at IS NULL));
END;
$agency$;

CREATE OR REPLACE FUNCTION public.admin_change_student_pack_agency_atomic_with_contract(
    p_actor text,p_quote jsonb,p_paid_cents integer,p_payment_method text,p_payment_reference text,
    p_kind text,p_first_paid_on date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $agency$
DECLARE v_operation_id uuid:=(p_quote->>'request_id')::uuid;
    v_previous_order text:=coalesce(current_setting('breteuil.pack_contract_order',true),'');
    v_previous_operation text:=coalesce(current_setting('breteuil.pack_contract_operation',true),'');
    v_result jsonb;
BEGIN
    PERFORM set_config('breteuil.pack_contract_order','',true);
    PERFORM set_config('breteuil.pack_contract_operation',v_operation_id::text,true);
    v_result:=public.admin_change_student_pack_agency_atomic(p_actor,p_quote,p_paid_cents,p_payment_method,p_payment_reference,p_kind,p_first_paid_on);
    PERFORM set_config('breteuil.pack_contract_order',v_previous_order,true);
    PERFORM set_config('breteuil.pack_contract_operation',v_previous_operation,true);
    RETURN v_result||jsonb_build_object('pack_contract_required',EXISTS(
        SELECT 1 FROM public.pack_contract_requirements WHERE operation_id=v_operation_id AND superseded_at IS NULL));
END;
$agency$;

CREATE OR REPLACE FUNCTION public.pack_contract_matches_current(p_requirement public.pack_contract_requirements,p_user public.users)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $current$
    SELECT p_requirement.superseded_at IS NULL AND p_requirement.student_id=p_user.id::text
       AND p_requirement.pack_id=p_user.forfait
       AND p_requirement.lesson_contract_id IS NOT DISTINCT FROM p_user.active_lesson_contract_id
       AND (p_user.pack_amendment_id IS NULL OR p_requirement.operation_id=p_user.pack_amendment_id);
$current$;

CREATE OR REPLACE FUNCTION public.queue_pack_contract_after_evaluation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $evaluation$
DECLARE v_requirement public.pack_contract_requirements%ROWTYPE;
BEGIN
    SELECT r.* INTO v_requirement FROM public.pack_contract_requirements r JOIN public.users u ON u.id::text=r.student_id
      WHERE lower(u.email)=lower(NEW.student_email) AND public.pack_contract_matches_current(r,u);
    IF FOUND THEN PERFORM public.queue_pack_contract(v_requirement,NEW.student_email); END IF;
    RETURN NEW;
END;
$evaluation$;
DROP TRIGGER IF EXISTS queue_pack_contract_after_evaluation ON public.student_evaluations;
CREATE TRIGGER queue_pack_contract_after_evaluation AFTER INSERT OR UPDATE ON public.student_evaluations
FOR EACH ROW EXECUTE FUNCTION public.queue_pack_contract_after_evaluation();

CREATE OR REPLACE FUNCTION public.confirm_personal_pack_contract_details(p_email text,p_birth_place text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $confirm$
DECLARE v_requirement public.pack_contract_requirements%ROWTYPE;
BEGIN
    IF length(btrim(coalesce(p_birth_place,''))) NOT BETWEEN 2 AND 180 THEN RETURN false; END IF;
    SELECT r.* INTO v_requirement FROM public.pack_contract_requirements r JOIN public.users u ON u.id::text=r.student_id
      WHERE lower(u.email)=lower(btrim(p_email)) AND public.pack_contract_matches_current(r,u) FOR UPDATE OF r;
    IF NOT FOUND OR v_requirement.lesson_unit_minutes<>45
       OR coalesce(v_requirement.learner_details#>>'{contract_framework,purpose}','personal')<>'personal'
       OR coalesce(v_requirement.learner_details#>>'{contract_framework,payer}','student')<>'student'
       OR coalesce(v_requirement.learner_details#>>'{professional_purpose,professional_need}','false')='true' THEN RETURN false; END IF;
    -- A previous refusal remains on file. This confirmation cannot replace an issued PDF.
    IF EXISTS(SELECT 1 FROM public.student_contracts c WHERE c.contract_data#>>'{traceability,pack_requirement_id}'=v_requirement.id::text) THEN
        RETURN false;
    END IF;
    UPDATE public.pack_contract_requirements SET learner_details=learner_details||jsonb_build_object(
      'contract_framework',jsonb_build_object('purpose','personal','payer','student','conclusion_mode','distance'),
      'birth_place',btrim(p_birth_place)) WHERE id=v_requirement.id RETURNING * INTO v_requirement;
    UPDATE public.contract_signature_jobs SET status='pending',next_attempt_at=now(),last_error=NULL
      WHERE pack_requirement_id=v_requirement.id AND status='needs_review' AND contract_id IS NULL;
    PERFORM public.queue_pack_contract(v_requirement,p_email);
    RETURN true;
END;
$confirm$;

CREATE OR REPLACE FUNCTION public.current_pack_contract_booking_status(p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $gate$
DECLARE v_requirement public.pack_contract_requirements%ROWTYPE;
    v_eval public.student_evaluations%ROWTYPE; v_contract public.student_contracts%ROWTYPE;
    v_decision text; v_reason text; v_ready boolean; v_complete boolean:=false; v_confirmable boolean:=false;
BEGIN
    SELECT r.* INTO v_requirement FROM public.pack_contract_requirements r JOIN public.users u ON u.id::text=r.student_id
      WHERE lower(u.email)=lower(btrim(p_email)) AND public.pack_contract_matches_current(r,u);
    IF NOT FOUND THEN RETURN NULL; END IF;
    SELECT c.* INTO v_contract FROM public.student_contracts c JOIN public.student_contract_decisions d ON d.contract_id=c.id
      WHERE c.student_id=v_requirement.student_id AND lower(c.student_email)=lower(btrim(p_email))
        AND c.contract_data#>>'{traceability,pack_requirement_id}'=v_requirement.id::text
        AND c.school_signed_at IS NOT NULL AND c.school_signed_at<=now()
        AND public.school_contract_has_documented_approval(c) AND d.decision='accepted' AND d.signed_pdf_path IS NOT NULL
        AND d.decided_at>=v_requirement.created_at AND d.decided_at<=c.school_signed_at
        AND c.school_signed_pdf_path IS NOT NULL AND c.school_signed_pdf_sha256 ~ '^[a-f0-9]{64}$'
        AND c.contract_data#>>'{training,pack_id}'=v_requirement.pack_id
      ORDER BY c.created_at DESC LIMIT 1;
    IF FOUND THEN v_reason:='complete'; v_ready:=true; v_complete:=true;
    ELSE
        SELECT * INTO v_eval FROM public.student_evaluations WHERE lower(student_email)=lower(btrim(p_email))
          ORDER BY evaluated_at DESC,created_at DESC LIMIT 1;
        v_ready:=coalesce(public.initial_evaluation_contract_ready_for_intake(to_jsonb(v_eval))
          AND v_eval.transmission=(CASE WHEN v_requirement.transmission='auto' THEN 'automatic' ELSE 'manual' END),false);
        v_confirmable:=v_requirement.lesson_unit_minutes=45
          AND coalesce(v_requirement.learner_details#>>'{contract_framework,purpose}','personal')='personal'
          AND coalesce(v_requirement.learner_details#>>'{contract_framework,payer}','student')='student'
          AND coalesce(v_requirement.learner_details#>>'{professional_purpose,professional_need}','false')<>'true';
        IF NOT v_ready THEN v_reason:='evaluation_required';
        ELSIF v_requirement.lesson_unit_minutes<>45
          OR v_requirement.learner_details#>>'{contract_framework,purpose}' IS DISTINCT FROM 'personal'
          OR v_requirement.learner_details#>>'{contract_framework,payer}' IS DISTINCT FROM 'student'
          OR v_requirement.learner_details#>>'{contract_framework,conclusion_mode}' IS DISTINCT FROM 'distance'
          OR nullif(btrim(v_requirement.learner_details->>'birth_place'),'') IS NULL
        THEN v_reason:='pack_contract_details_required';
        ELSE
            SELECT c.* INTO v_contract FROM public.student_contracts c
              WHERE c.student_id=v_requirement.student_id AND lower(c.student_email)=lower(btrim(p_email)) AND c.evaluation_id=v_eval.id
                AND c.contract_data#>>'{traceability,pack_requirement_id}'=v_requirement.id::text
              ORDER BY c.created_at DESC LIMIT 1;
            SELECT decision INTO v_decision FROM public.student_contract_decisions WHERE contract_id=v_contract.id;
            v_reason:=CASE WHEN v_contract.id IS NULL AND EXISTS(SELECT 1 FROM public.contract_signature_jobs j
                    WHERE j.pack_requirement_id=v_requirement.id AND j.evaluation_id=v_eval.id AND j.status='needs_review') THEN 'pack_contract_review_required'
                WHEN v_contract.id IS NULL THEN 'contract_preparing'
                WHEN v_decision='declined' THEN 'contract_declined'
                WHEN v_decision='accepted' THEN 'school_signature_required' ELSE 'contract_signature_required' END;
        END IF;
    END IF;
    RETURN jsonb_build_object('required',true,'completed',v_complete,'blocked',NOT v_complete,'reason',v_reason,'pack_change',true,
        'can_confirm_personal_pack',v_reason='pack_contract_details_required' AND v_confirmable,
        'evaluation_completed',v_ready,'contract_id',v_contract.id,'contract_url','espace-eleve.html#mon-parcours-contract');
END;
$gate$;

CREATE OR REPLACE FUNCTION public.guard_superseded_pack_signature()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $signature$
DECLARE v_requirement_id text;
BEGIN
    IF TG_TABLE_NAME='student_contract_decisions' THEN
        SELECT contract_data#>>'{traceability,pack_requirement_id}' INTO v_requirement_id
          FROM public.student_contracts WHERE id=NEW.contract_id;
    ELSE
        IF NEW.school_signed_at IS NOT DISTINCT FROM OLD.school_signed_at THEN RETURN NEW; END IF;
        v_requirement_id:=NEW.contract_data#>>'{traceability,pack_requirement_id}';
    END IF;
    IF v_requirement_id IS NULL THEN RETURN NEW; END IF;
    PERFORM 1 FROM public.pack_contract_requirements r JOIN public.users u ON u.id::text=r.student_id
      WHERE r.id=v_requirement_id::uuid AND public.pack_contract_matches_current(r,u) FOR SHARE OF r;
    IF NOT FOUND THEN RAISE EXCEPTION 'CONTRACT_CHANGED'; END IF;
    RETURN NEW;
END;
$signature$;
DROP TRIGGER IF EXISTS guard_superseded_pack_signature ON public.student_contract_decisions;
CREATE TRIGGER guard_superseded_pack_signature BEFORE INSERT ON public.student_contract_decisions
FOR EACH ROW EXECUTE FUNCTION public.guard_superseded_pack_signature();
DROP TRIGGER IF EXISTS guard_superseded_pack_signature ON public.student_contracts;
CREATE TRIGGER guard_superseded_pack_signature BEFORE UPDATE OF school_signed_at ON public.student_contracts
FOR EACH ROW EXECUTE FUNCTION public.guard_superseded_pack_signature();

DO $migration$
DECLARE v_definition text; v_header text:='CREATE OR REPLACE FUNCTION public.student_contract_booking_status(';
BEGIN
    IF to_regprocedure('public.student_contract_booking_status_before_pack_change(text,boolean)') IS NOT NULL THEN RETURN; END IF;
    v_definition:=pg_get_functiondef(to_regprocedure('public.student_contract_booking_status(text,boolean)'));
    IF v_definition IS NULL OR strpos(v_definition,v_header)<>1
       OR strpos(v_definition,'student_registration_contract_booking_status(p_email)')=0 THEN
        RAISE EXCEPTION 'PACK_CONTRACT_GATE_BASELINE_REQUIRED';
    END IF;
    EXECUTE replace(v_definition,v_header,'CREATE FUNCTION public.student_contract_booking_status_before_pack_change(');
END;
$migration$;

CREATE OR REPLACE FUNCTION public.student_contract_booking_status(p_email text,p_preview boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $gate$
DECLARE v_status jsonb;
BEGIN
    v_status:=public.current_pack_contract_booking_status(p_email);
    IF v_status IS NOT NULL THEN RETURN v_status; END IF;
    RETURN public.student_contract_booking_status_before_pack_change(p_email,p_preview);
END;
$gate$;

DO $migration$
DECLARE v_definition text;
    v_intake_anchor text:='AND ((cohort.marked AND p_prepare_only IS NOT NULL)';
    v_legacy_anchor text:='AND NOT EXISTS(SELECT 1 FROM public.users u WHERE lower(u.email)=lower(j.student_email)';
BEGIN
    v_definition:=pg_get_functiondef(to_regprocedure('public.claim_initial_contract_jobs(integer,boolean)'));
    IF coalesce(strpos(v_definition,'-- LEGACY_INITIAL_JOBS_ONLY'),0)=0 THEN
        IF v_definition IS NULL OR length(v_definition)-length(replace(v_definition,v_intake_anchor,''))<>length(v_intake_anchor) THEN
            RAISE EXCEPTION 'PACK_CONTRACT_CLAIM_BASELINE_REQUIRED';
        END IF;
        EXECUTE replace(v_definition,v_intake_anchor,'AND j.pack_requirement_id IS NULL -- LEGACY_INITIAL_JOBS_ONLY'||chr(10)||'   '||v_intake_anchor);
    END IF;
    v_definition:=pg_get_functiondef(to_regprocedure('public.claim_contract_signature_jobs(integer)'));
    IF coalesce(strpos(v_definition,'-- LEGACY_SIGNATURE_JOBS_ONLY'),0)=0 THEN
        IF v_definition IS NULL OR length(v_definition)-length(replace(v_definition,v_legacy_anchor,''))<>length(v_legacy_anchor) THEN
            RAISE EXCEPTION 'PACK_CONTRACT_LEGACY_CLAIM_BASELINE_REQUIRED';
        END IF;
        EXECUTE replace(v_definition,v_legacy_anchor,'AND j.pack_requirement_id IS NULL -- LEGACY_SIGNATURE_JOBS_ONLY'||chr(10)||'  '||v_legacy_anchor);
    END IF;
END;
$migration$;

CREATE OR REPLACE FUNCTION public.claim_initial_contract_jobs_with_pack_contract(p_limit integer,p_prepare_only boolean)
RETURNS SETOF public.contract_signature_jobs LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $claim$
DECLARE v_limit integer:=greatest(1,least(coalesce(p_limit,20),50));
    v_claimed integer;
BEGIN
    RETURN QUERY WITH due AS (
      SELECT j.id FROM public.contract_signature_jobs j
      JOIN public.pack_contract_requirements r ON r.id=j.pack_requirement_id
      JOIN public.users u ON u.id::text=r.student_id
      WHERE public.pack_contract_matches_current(r,u) AND p_prepare_only IS NOT NULL
        AND ((j.status IN ('pending','failed') AND j.next_attempt_at<=now())
          OR (j.status IN ('processing','ready','sending') AND j.locked_at<now()-interval '10 minutes')
          OR (NOT p_prepare_only AND j.status='ready' AND j.locked_at IS NULL))
      ORDER BY j.next_attempt_at,j.created_at
      FOR UPDATE OF j SKIP LOCKED LIMIT v_limit
    ) UPDATE public.contract_signature_jobs j
    SET status='processing',locked_at=clock_timestamp(),attempts=j.attempts+1,updated_at=now()
    FROM due WHERE j.id=due.id RETURNING j.*;
    GET DIAGNOSTICS v_claimed=ROW_COUNT;
    IF v_claimed<v_limit THEN
        RETURN QUERY SELECT * FROM public.claim_initial_contract_jobs(v_limit-v_claimed,p_prepare_only);
    END IF;
END;
$claim$;

REVOKE ALL ON FUNCTION public.queue_pack_contract(public.pack_contract_requirements,text),
    public.record_verified_pack_contract_requirement(), public.queue_pack_contract_after_evaluation(),
    public.current_pack_contract_booking_status(text),public.student_contract_booking_status_before_pack_change(text,boolean),
    public.guard_superseded_pack_signature(),public.confirm_personal_pack_contract_details(text,text),
    public.pack_contract_matches_current(public.pack_contract_requirements,public.users),
    public.activate_paid_pack_purchase_with_contract(uuid,text),
    public.admin_change_student_pack_flexible_atomic_with_contract(text,jsonb,integer,text,text),
    public.admin_change_legacy_student_pack_atomic_with_contract(text,jsonb,integer,text,text),
    public.admin_change_student_pack_agency_atomic_with_contract(text,jsonb,integer,text,text,text,date),
    public.claim_initial_contract_jobs_with_pack_contract(integer,boolean)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.confirm_personal_pack_contract_details(text,text),
    public.activate_paid_pack_purchase_with_contract(uuid,text),
    public.admin_change_student_pack_flexible_atomic_with_contract(text,jsonb,integer,text,text),
    public.admin_change_legacy_student_pack_atomic_with_contract(text,jsonb,integer,text,text),
    public.admin_change_student_pack_agency_atomic_with_contract(text,jsonb,integer,text,text,text,date),
    public.claim_initial_contract_jobs_with_pack_contract(integer,boolean) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
