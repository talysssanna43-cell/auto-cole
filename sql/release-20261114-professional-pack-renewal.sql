-- Add a separate quote and signed document for professional renewals.
-- Existing checkouts, accounts, and reservations are not backfilled.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.professional_pack_renewals (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id text NOT NULL,
    student_email text NOT NULL,
    previous_lesson_contract_id uuid REFERENCES public.lesson_contracts(id),
    previous_profile jsonb NOT NULL,
    pack_id text NOT NULL,
    pack_label text NOT NULL,
    amount_cents integer NOT NULL CHECK (amount_cents > 0),
    courses integer NOT NULL CHECK (courses >= 4),
    transmission text NOT NULL CHECK (transmission IN ('manual','auto')),
    evaluation_id uuid NOT NULL REFERENCES public.student_evaluations(id),
    purchase_snapshot jsonb NOT NULL,
    learner_details jsonb NOT NULL,
    quoted_at timestamptz NOT NULL DEFAULT now(),
    contract_id uuid UNIQUE REFERENCES public.student_contracts(id),
    activated_at timestamptz,
    closed_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS professional_pack_renewals_open_student
    ON public.professional_pack_renewals(student_id) WHERE closed_at IS NULL AND activated_at IS NULL;
ALTER TABLE public.professional_pack_renewals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.professional_pack_renewals FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.professional_renewal_profile(u public.users)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $profile$
    SELECT jsonb_build_object('pack_id',u.forfait,'goal',u.hours_goal,'initial',u.hours_completed_initial,
        'transmission',u.transmission_type,'minutes',u.lesson_unit_minutes)
$profile$;

CREATE OR REPLACE FUNCTION public.professional_renewal_learner(u public.users)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $learner$
    SELECT CASE WHEN u.contract_student_details#>>'{contract_framework,purpose}'='professional'
        THEN u.contract_student_details ELSE coalesce(c.details,u.contract_student_details,'{}'::jsonb) END
    FROM (SELECT 1) AS lookup
    LEFT JOIN LATERAL (
        SELECT coalesce(u.contract_student_details,'{}'::jsonb)||jsonb_build_object(
            'contract_framework',s.contract_data->'framework','professional_purpose',s.contract_data#>'{student,professional_purpose}',
            'birth_place',coalesce(s.contract_data#>>'{student,birth_place}',u.contract_student_details->>'birth_place')) AS details
        FROM public.student_contracts s
        JOIN public.contract_review_accounts a ON a.contract_id=s.id
        WHERE a.lesson_contract_id=u.active_lesson_contract_id AND s.student_id=u.id::text
          AND lower(s.student_email)=lower(u.email)
        LIMIT 1
    ) c ON true
$learner$;

CREATE OR REPLACE FUNCTION public.professional_pack_renewal_ineligible(u public.users)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $eligibility$
DECLARE details jsonb; eligibility jsonb; old_credit jsonb;
BEGIN
    details:=public.professional_renewal_learner(u);
    IF coalesce(u.is_admin,false) OR coalesce(u.is_moniteur,false)
        OR details#>>'{contract_framework,purpose}' IS DISTINCT FROM 'professional'
        OR details#>>'{contract_framework,payer}' IS DISTINCT FROM 'student'
        OR details#>>'{contract_framework,conclusion_mode}' IS DISTINCT FROM 'distance'
        OR details#>>'{professional_purpose,professional_need}' IS DISTINCT FROM 'true'
        OR coalesce(length(btrim(details#>>'{professional_purpose,project}')),0)<5
        OR coalesce(length(btrim(details#>>'{professional_purpose,permit_role}')),0)<5 THEN
        RETURN 'PROFESSIONAL_RENEWAL_REVIEW_REQUIRED';
    END IF;
    IF EXISTS(SELECT 1 FROM public.pack_purchase_orders o WHERE o.user_email=lower(u.email)
        AND (o.status='paid_pending_review' OR (o.status='awaiting_payment' AND o.expires_at>now()))) THEN
        RETURN 'PACK_CHECKOUT_ALREADY_OPEN';
    END IF;
    IF to_regclass('public.agency_cash_installments') IS NOT NULL THEN
        IF EXISTS(SELECT 1 FROM public.agency_cash_installments a WHERE a.student_id=u.id AND a.status='open') THEN
            RETURN 'PROFESSIONAL_RENEWAL_REMAINDER';
        END IF;
    END IF;
    IF to_regclass('public.admin_pack_payment_receipts') IS NOT NULL THEN
        IF EXISTS(SELECT 1 FROM public.admin_pack_payment_receipts r WHERE r.student_id=u.id AND r.status='pending') THEN
            RETURN 'PROFESSIONAL_RENEWAL_REMAINDER';
        END IF;
    END IF;
    IF EXISTS(SELECT 1 FROM public.installment_plans p WHERE lower(p.user_email)=lower(u.email)
        AND p.paid_installments<p.installment_count AND p.status IN ('active','past_due')) THEN
        RETURN 'PROFESSIONAL_RENEWAL_REMAINDER';
    END IF;
    old_credit:=public.professional_booking_credit(u.active_lesson_contract_id);
    IF old_credit IS NOT NULL AND (old_credit->>'paid_courses' IS NULL OR (old_credit->>'paid_courses')::integer<u.hours_goal) THEN
        RETURN 'PROFESSIONAL_RENEWAL_REMAINDER';
    END IF;
    eligibility:=public.check_pack_purchase_eligibility(u.email);
    IF eligibility->>'ready' IS DISTINCT FROM 'true' OR eligibility->>'carried_courses' IS DISTINCT FROM '0' THEN
        RETURN 'PROFESSIONAL_RENEWAL_NOT_READY';
    END IF;
    RETURN NULL;
END;
$eligibility$;

CREATE OR REPLACE FUNCTION public.professional_pack_renewal_status(p_email text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $status$
DECLARE u public.users%ROWTYPE; r public.professional_pack_renewals%ROWTYPE; v_reason text;
BEGIN
    SELECT * INTO u FROM public.users WHERE lower(email)=lower(btrim(p_email));
    IF NOT FOUND THEN RETURN jsonb_build_object('available',false); END IF;
    SELECT p.* INTO r FROM public.professional_pack_renewals p
    WHERE p.student_id=u.id::text AND p.closed_at IS NULL AND p.activated_at IS NULL
      AND NOT EXISTS(SELECT 1 FROM public.student_contract_decisions d WHERE d.contract_id=p.contract_id AND d.decision='declined');
    v_reason:=public.professional_pack_renewal_ineligible(u);
    RETURN jsonb_build_object('available',v_reason IS NULL AND r.contract_id IS NULL,'reason',v_reason,
        'contract_id',r.contract_id,'pending_contract_id',r.contract_id,
        'state',CASE WHEN r.id IS NULL THEN NULL WHEN r.contract_id IS NULL THEN 'preparing' ELSE 'prepared' END);
END;
$status$;

CREATE OR REPLACE FUNCTION public.prepare_professional_pack_renewal(p_email text,p_pack_id text,p_pack_label text,
    p_amount_cents integer,p_courses integer,p_transmission text,p_evaluation_id uuid,p_purchase_snapshot jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $prepare$
DECLARE u public.users%ROWTYPE; r public.professional_pack_renewals%ROWTYPE; e public.student_evaluations%ROWTYPE;
        v_reason text; v_date timestamptz;
BEGIN
    IF p_pack_id IS NULL OR p_pack_id !~ '^tarif-[a-z0-9-]{2,90}$' OR NOT public.contract_is_b_training(p_pack_id)
       OR coalesce(length(btrim(p_pack_label)),0) NOT BETWEEN 3 AND 160 OR p_transmission IS NULL OR p_transmission NOT IN ('manual','auto')
       OR public.professional_prepaid_stages(p_courses,p_amount_cents) IS NULL
       OR p_purchase_snapshot->>'pack_id' IS DISTINCT FROM p_pack_id
       OR p_purchase_snapshot->>'transmission_type' IS DISTINCT FROM p_transmission
       OR p_purchase_snapshot->>'base_amount_cents' IS DISTINCT FROM p_amount_cents::text
       OR p_purchase_snapshot->>'total_due_cents' IS DISTINCT FROM p_amount_cents::text
       OR p_purchase_snapshot->>'hours_purchased' IS DISTINCT FROM p_courses::text
       OR p_purchase_snapshot->>'lesson_unit_minutes' IS DISTINCT FROM '45'
       OR p_purchase_snapshot->>'installment_fee_cents' IS DISTINCT FROM '0' THEN
        RAISE EXCEPTION 'CONTRACT_RENEWAL_CHANGED';
    END IF;
    v_date:=(p_purchase_snapshot->>'quoted_at')::timestamptz;
    IF v_date IS NULL OR abs(extract(epoch FROM statement_timestamp()-v_date))>300 THEN
        RAISE EXCEPTION 'CONTRACT_RENEWAL_CHANGED';
    END IF;
    PERFORM pg_advisory_xact_lock(20260908,1);
    SELECT * INTO STRICT u FROM public.users WHERE lower(email)=lower(btrim(p_email)) FOR UPDATE;
    v_reason:=public.professional_pack_renewal_ineligible(u);
    IF v_reason IS NOT NULL THEN RAISE EXCEPTION '%',v_reason; END IF;
    SELECT * INTO e FROM public.student_evaluations WHERE lower(student_email)=lower(u.email)
        ORDER BY evaluated_at DESC,created_at DESC LIMIT 1;
    IF e.id IS DISTINCT FROM p_evaluation_id OR NOT coalesce(public.initial_evaluation_contract_ready_for_intake(to_jsonb(e)),false)
       OR e.transmission IS DISTINCT FROM (CASE WHEN p_transmission='auto' THEN 'automatic' ELSE 'manual' END) THEN
        RAISE EXCEPTION 'VALIDATED_EVALUATION_REQUIRED';
    END IF;
    UPDATE public.professional_pack_renewals p SET closed_at=now() WHERE p.student_id=u.id::text
        AND p.closed_at IS NULL AND p.activated_at IS NULL
        AND EXISTS(SELECT 1 FROM public.student_contract_decisions d WHERE d.contract_id=p.contract_id AND d.decision='declined');
    SELECT * INTO r FROM public.professional_pack_renewals WHERE student_id=u.id::text AND closed_at IS NULL AND activated_at IS NULL FOR UPDATE;
    IF FOUND THEN
        IF r.pack_id IS DISTINCT FROM p_pack_id THEN RAISE EXCEPTION 'PROFESSIONAL_RENEWAL_ALREADY_OPEN'; END IF;
        IF r.previous_lesson_contract_id IS DISTINCT FROM u.active_lesson_contract_id OR r.evaluation_id IS DISTINCT FROM e.id
           OR r.previous_profile IS DISTINCT FROM public.professional_renewal_profile(u) THEN RAISE EXCEPTION 'CONTRACT_RENEWAL_CHANGED'; END IF;
        RETURN to_jsonb(r);
    END IF;
    INSERT INTO public.professional_pack_renewals(student_id,student_email,previous_lesson_contract_id,previous_profile,
        pack_id,pack_label,amount_cents,courses,transmission,evaluation_id,purchase_snapshot,learner_details,quoted_at)
    VALUES(u.id::text,lower(u.email),u.active_lesson_contract_id,public.professional_renewal_profile(u),
        p_pack_id,btrim(p_pack_label),p_amount_cents,p_courses,p_transmission,e.id,p_purchase_snapshot,public.professional_renewal_learner(u),v_date)
    RETURNING * INTO r;
    RETURN to_jsonb(r);
END;
$prepare$;

CREATE OR REPLACE FUNCTION public.attach_professional_pack_renewal_contract(p_renewal_id uuid,p_contract_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $attach$
DECLARE r public.professional_pack_renewals%ROWTYPE; c public.student_contracts%ROWTYPE;
BEGIN
    SELECT * INTO r FROM public.professional_pack_renewals WHERE id=p_renewal_id AND closed_at IS NULL FOR UPDATE;
    IF NOT FOUND OR (r.contract_id IS NOT NULL AND r.contract_id<>p_contract_id) THEN RAISE EXCEPTION 'CONTRACT_RENEWAL_CHANGED'; END IF;
    SELECT * INTO c FROM public.student_contracts WHERE id=p_contract_id;
    IF NOT FOUND OR c.student_id IS DISTINCT FROM r.student_id OR lower(c.student_email) IS DISTINCT FROM r.student_email
       OR c.workflow_key IS DISTINCT FROM 'professional-renewal:'||r.id::text OR c.evaluation_id IS DISTINCT FROM r.evaluation_id
       OR c.contract_data#>>'{traceability,registration_origin}' IS DISTINCT FROM 'professional_pack_renewal'
       OR c.contract_data#>>'{traceability,professional_pack_renewal_id}' IS DISTINCT FROM r.id::text
       OR c.contract_data#>>'{framework,purpose}' IS DISTINCT FROM 'professional'
       OR c.contract_data#>>'{framework,payer}' IS DISTINCT FROM 'student'
       OR c.contract_data#>>'{framework,conclusion_mode}' IS DISTINCT FROM 'distance'
       OR c.contract_data#>>'{training,pack_id}' IS DISTINCT FROM r.pack_id
       OR c.contract_data#>>'{training,practical_lessons}' IS DISTINCT FROM r.courses::text
       OR c.contract_data#>>'{pricing,total_cents}' IS DISTINCT FROM r.amount_cents::text
       OR c.contract_data#>>'{pricing,professional_payment_schedule_version}' IS DISTINCT FROM 'prepaid-blocks-v1'
       OR c.pdf_sha256 IS NULL OR c.pdf_sha256 !~ '^[a-f0-9]{64}$' OR nullif(c.storage_path,'') IS NULL THEN
        RAISE EXCEPTION 'CONTRACT_RENEWAL_CHANGED';
    END IF;
    UPDATE public.professional_pack_renewals SET contract_id=c.id WHERE id=r.id AND contract_id IS NULL;
    RETURN true;
END;
$attach$;

CREATE OR REPLACE FUNCTION public.guard_professional_renewal_signature()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $signature$
DECLARE c public.student_contracts%ROWTYPE;
BEGIN
    IF TG_TABLE_NAME='student_contract_decisions' THEN
        SELECT * INTO c FROM public.student_contracts WHERE id=NEW.contract_id;
    ELSE
        IF NEW.school_signed_at IS NOT DISTINCT FROM OLD.school_signed_at THEN RETURN NEW; END IF;
        c:=NEW;
    END IF;
    IF c.contract_data#>>'{traceability,registration_origin}' IS DISTINCT FROM 'professional_pack_renewal' THEN RETURN NEW; END IF;
    PERFORM 1 FROM public.professional_pack_renewals r JOIN public.users u ON u.id::text=r.student_id
     WHERE r.contract_id=c.id AND r.closed_at IS NULL AND r.activated_at IS NULL
       AND r.previous_lesson_contract_id IS NOT DISTINCT FROM u.active_lesson_contract_id
       AND r.previous_profile=public.professional_renewal_profile(u) FOR SHARE OF r;
    IF NOT FOUND THEN RAISE EXCEPTION 'CONTRACT_CHANGED'; END IF;
    RETURN NEW;
END;
$signature$;
DROP TRIGGER IF EXISTS guard_professional_renewal_signature ON public.student_contract_decisions;
CREATE TRIGGER guard_professional_renewal_signature BEFORE INSERT ON public.student_contract_decisions
FOR EACH ROW EXECUTE FUNCTION public.guard_professional_renewal_signature();
DROP TRIGGER IF EXISTS guard_professional_renewal_signature ON public.student_contracts;
CREATE TRIGGER guard_professional_renewal_signature BEFORE UPDATE OF school_signed_at ON public.student_contracts
FOR EACH ROW EXECUTE FUNCTION public.guard_professional_renewal_signature();

CREATE OR REPLACE FUNCTION public.activate_professional_pack_renewal(r public.professional_pack_renewals,u public.users,p_actor text)
RETURNS public.contract_review_accounts LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $activate$
DECLARE v_new uuid; v_previous uuid:=u.active_lesson_contract_id; a public.contract_review_accounts%ROWTYPE;
BEGIN
    IF r.closed_at IS NOT NULL OR r.activated_at IS NOT NULL OR r.contract_id IS NULL
       OR r.previous_lesson_contract_id IS DISTINCT FROM u.active_lesson_contract_id
       OR r.previous_profile IS DISTINCT FROM public.professional_renewal_profile(u)
       OR public.professional_pack_renewal_ineligible(u) IS NOT NULL THEN RAISE EXCEPTION 'CONTRACT_RENEWAL_CHANGED'; END IF;
    IF v_previous IS NULL THEN
        INSERT INTO public.lesson_contracts(user_email,forfait,lesson_unit_minutes,hours_goal,hours_completed_initial,status,closed_at)
        VALUES(u.email,u.forfait,u.lesson_unit_minutes,u.hours_goal,coalesce(u.hours_completed_initial,0),'closed',now()) RETURNING id INTO v_previous;
        UPDATE public.reservations SET lesson_contract_id=v_previous WHERE lower(email)=lower(u.email) AND lesson_contract_id IS NULL;
    ELSE
        UPDATE public.lesson_contracts SET status='closed',closed_at=now() WHERE id=v_previous AND status='active' AND lower(user_email)=lower(u.email);
        IF NOT FOUND THEN RAISE EXCEPTION 'CONTRACT_RENEWAL_CHANGED'; END IF;
    END IF;
    INSERT INTO public.lesson_contracts(user_email,previous_contract_id,forfait,lesson_unit_minutes,hours_goal,hours_completed_initial,status,started_at)
    VALUES(u.email,v_previous,r.pack_id,45,r.courses,0,'active',now()) RETURNING id INTO v_new;
    INSERT INTO public.contract_review_accounts(contract_id,registration_id,lesson_contract_id,activated_by)
    VALUES(r.contract_id,'professional-renewal:'||r.id::text,v_new,lower(p_actor)) RETURNING * INTO a;
    UPDATE public.professional_pack_renewals SET activated_at=now() WHERE id=r.id;
    UPDATE public.users SET forfait=r.pack_id,active_lesson_contract_id=v_new,lesson_unit_minutes=45,
        hours_goal=r.courses,hours_completed_initial=0,transmission_type=r.transmission,pack_amendment_id=NULL,
        contract_student_details=r.learner_details,contract_purchase_snapshot=r.purchase_snapshot
    WHERE id=u.id;
    RETURN a;
END;
$activate$;

-- Reuse the original verification of sessions, Stripe receipts, invoices and course ceilings.
-- Only replace the source of the confirmed quote and the balance activation for renewal documents.
DO $review_migration$
DECLARE v_definition text:=pg_get_functiondef(to_regprocedure('public.process_contract_review(uuid,text,text,jsonb,boolean)'));
    v_origin text:=$before$    SELECT * INTO n FROM public.inscription_notifications
     WHERE id::text=c.contract_data#>>'{traceability,registration_id}'
       AND lower(user_email)=lower(c.student_email) AND payment_method='contract_review' FOR UPDATE;
    IF NOT FOUND OR n.status NOT IN ('pending','approved') THEN RAISE EXCEPTION 'CONTRACT_REVIEW_NOT_AVAILABLE'; END IF;
    SELECT * INTO u FROM public.users WHERE id::text=c.student_id AND lower(email)=lower(c.student_email) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'CONTRACT_REVIEW_NOT_AVAILABLE'; END IF;
    SELECT * INTO a FROM public.contract_review_accounts WHERE registration_id=n.id::text;$before$;
    v_activate text:=$before$    IF p_action='activate' AND a.contract_id IS NULL THEN
        IF n.pack IS DISTINCT FROM u.forfait$before$;
BEGIN
    IF strpos(v_definition,'-- PROFESSIONAL_PACK_RENEWAL')>0 THEN RETURN; END IF;
    IF v_definition IS NULL OR strpos(v_definition,v_origin)=0 OR strpos(v_definition,v_activate)=0
       OR strpos(v_definition,'public.school_contract_has_documented_approval(c)')=0 THEN
        RAISE EXCEPTION 'PROFESSIONAL_RENEWAL_REVIEW_BASELINE_REQUIRED';
    END IF;
    v_definition:=replace(v_definition,'    c public.student_contracts%ROWTYPE;',
        E'    c public.student_contracts%ROWTYPE;\n    renewal public.professional_pack_renewals%ROWTYPE;');
    EXECUTE replace(replace(v_definition,v_origin,$after$    -- PROFESSIONAL_PACK_RENEWAL
    IF c.contract_data#>>'{traceability,registration_origin}'='professional_pack_renewal' THEN
        PERFORM pg_advisory_xact_lock(20260908,1);
        SELECT * INTO u FROM public.users WHERE id::text=c.student_id AND lower(email)=lower(c.student_email) FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'CONTRACT_REVIEW_NOT_AVAILABLE'; END IF;
        SELECT * INTO renewal FROM public.professional_pack_renewals WHERE contract_id=c.id AND closed_at IS NULL FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'CONTRACT_REVIEW_NOT_AVAILABLE'; END IF;
        SELECT * INTO a FROM public.contract_review_accounts WHERE contract_id=c.id;
        n.pack:=renewal.pack_id;
        n.pack_label:=renewal.pack_label;
        n.transmission_type:=renewal.transmission;
        n.contract_purchase_snapshot:=renewal.purchase_snapshot;
    ELSE
$after$||v_origin||E'\n    END IF;'),v_activate,$after$    IF p_action='activate' AND a.contract_id IS NULL AND renewal.id IS NOT NULL THEN
        a:=public.activate_professional_pack_renewal(renewal,u,p_actor);
    ELSIF p_action='activate' AND a.contract_id IS NULL THEN
        IF n.pack IS DISTINCT FROM u.forfait$after$);
END;
$review_migration$;

-- The existing pack-change trigger accepts only a freshly activated, verified transition.
DO $balance_guard$
DECLARE v_definition text:=pg_get_functiondef(to_regprocedure('public.protect_existing_lesson_contract()'));
    v_anchor text:=$before$   RAISE EXCEPTION 'CONTRACT_RECONCILIATION_REQUIRED';$before$;
BEGIN
    IF strpos(v_definition,'-- PROFESSIONAL_PACK_RENEWAL')>0 THEN RETURN; END IF;
    IF v_definition IS NULL OR length(v_definition)-length(replace(v_definition,v_anchor,''))<>length(v_anchor) THEN
        RAISE EXCEPTION 'PROFESSIONAL_RENEWAL_BALANCE_BASELINE_REQUIRED';
    END IF;
    EXECUTE replace(v_definition,v_anchor,$after$   -- PROFESSIONAL_PACK_RENEWAL
   IF EXISTS(SELECT 1 FROM public.professional_pack_renewals r
       JOIN public.contract_review_accounts a ON a.contract_id=r.contract_id
       JOIN public.lesson_contracts l ON l.id=a.lesson_contract_id
       WHERE r.student_id=OLD.id::text AND r.activated_at=now() AND r.closed_at IS NULL
         AND r.previous_lesson_contract_id IS NOT DISTINCT FROM OLD.active_lesson_contract_id
         AND r.previous_profile=public.professional_renewal_profile(OLD)
         AND l.id=NEW.active_lesson_contract_id AND l.status='active' AND lower(l.user_email)=lower(OLD.email)
         AND r.pack_id=NEW.forfait AND r.transmission=NEW.transmission_type AND NEW.lesson_unit_minutes=45
         AND r.courses=NEW.hours_goal AND NEW.hours_completed_initial=0) THEN RETURN NEW; END IF;
$after$||v_anchor);
END;
$balance_guard$;

REVOKE ALL ON FUNCTION public.professional_renewal_profile(public.users), public.professional_renewal_learner(public.users),
    public.professional_pack_renewal_ineligible(public.users), public.professional_pack_renewal_status(text),
    public.prepare_professional_pack_renewal(text,text,text,integer,integer,text,uuid,jsonb),
    public.attach_professional_pack_renewal_contract(uuid,uuid), public.guard_professional_renewal_signature(),
    public.activate_professional_pack_renewal(public.professional_pack_renewals,public.users,text)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.professional_pack_renewal_status(text),
    public.prepare_professional_pack_renewal(text,text,text,integer,integer,text,uuid,jsonb),
    public.attach_professional_pack_renewal_contract(uuid,uuid) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
