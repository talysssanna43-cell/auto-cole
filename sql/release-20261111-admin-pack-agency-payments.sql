-- Apply after the flexible pack changes and the agency cash installment migration.
-- This release only installs the two new renewal payment paths.
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(20260908,1);

ALTER TABLE public.agency_cash_installments
    ALTER COLUMN notification_id DROP NOT NULL,
    ADD COLUMN IF NOT EXISTS pack_change_operation_id uuid UNIQUE
        REFERENCES public.admin_pack_change_operations(id);
DO $ownership$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conrelid='public.agency_cash_installments'::regclass
        AND conname='agency_cash_installments_origin_check'
    ) THEN
        ALTER TABLE public.agency_cash_installments ADD CONSTRAINT agency_cash_installments_origin_check
        CHECK ((notification_id IS NULL) <> (pack_change_operation_id IS NULL)
            AND (pack_change_operation_id IS NULL OR pack_change_operation_id=id));
    END IF;
END;
$ownership$;

CREATE TABLE IF NOT EXISTS public.admin_pack_payment_receipts (
    id uuid PRIMARY KEY REFERENCES public.admin_pack_change_operations(id),
    student_id bigint NOT NULL REFERENCES public.users(id),
    user_email text NOT NULL CHECK (user_email=lower(btrim(user_email)) AND user_email<>''),
    student_name text NOT NULL,
    contract_id uuid NOT NULL UNIQUE REFERENCES public.lesson_contracts(id),
    pack_id text NOT NULL,
    pack_label text NOT NULL,
    courses integer NOT NULL CHECK (courses>0),
    transmission text NOT NULL CHECK (transmission IN ('manual','auto')),
    amount_cents integer NOT NULL CHECK (amount_cents>0),
    payment_method text NOT NULL CHECK (payment_method IN ('cheque','virement')),
    invoice_id uuid NOT NULL UNIQUE,
    payment_id uuid NOT NULL UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    status text NOT NULL DEFAULT 'pending',
    payment_reference text CHECK (length(payment_reference)<=200),
    receipt_reference text CHECK (length(btrim(receipt_reference)) BETWEEN 3 AND 200),
    paid_on date,
    confirmed_by text,
    confirmed_at timestamptz,
    CHECK ((status='pending' AND receipt_reference IS NULL AND paid_on IS NULL
             AND confirmed_by IS NULL AND confirmed_at IS NULL)
        OR (status='paid' AND receipt_reference IS NOT NULL AND paid_on IS NOT NULL
             AND confirmed_by IS NOT NULL AND confirmed_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS admin_pack_payment_receipts_pending_idx
    ON public.admin_pack_payment_receipts(created_at) WHERE status='pending';
ALTER TABLE public.admin_pack_payment_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.admin_pack_payment_receipts FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON TABLE public.admin_pack_payment_receipts TO service_role;

-- Preserve the installed balance, payment proof and legacy guards. Patch exact
-- unique anchors and roll back if the underlying routines have drifted.
DO $patch$
DECLARE
    routine regprocedure;
    source text;
    definition text;
    amended text;
    patch record;
BEGIN
    routine := 'public.admin_change_student_pack_flexible_atomic(text,jsonb,integer,text,text)'::regprocedure;
    SELECT prosrc,pg_get_functiondef(oid) INTO source,definition FROM pg_proc WHERE oid=routine;
    IF strpos(source,'-- ADMIN_PACK_AGENCY_RENEWAL_V1')=0 THEN
        amended := source;
        FOR patch IN SELECT * FROM (VALUES
            ($old$proof_invoice_ids uuid[]:='{}'; ref text; link text; proof_amount integer;$old$,
             $new$proof_invoice_ids uuid[]:='{}'; ref text; link text; proof_amount integer;
 v_agency_kind text := p_quote->'agency_payment'->>'kind';
 v_first_paid_on date;
 v_receipt jsonb;
 -- ADMIN_PACK_AGENCY_RENEWAL_V1$new$),
            ($old$OR length(trim(coalesce(p_payment_reference,'')))<3 THEN$old$,
             $new$OR (v_agency_kind IS DISTINCT FROM 'pending' AND length(trim(coalesce(p_payment_reference,'')))<3) THEN$new$),
            ($old$OR p_paid_cents IS DISTINCT FROM greatest(difference,0) OR p_paid_cents IS DISTINCT FROM (p_quote->>'amount_due_cents')::integer$old$,
             $new$OR greatest(difference,0) IS DISTINCT FROM (p_quote->>'amount_due_cents')::integer
    OR (v_agency_kind IS NULL AND p_paid_cents IS DISTINCT FROM greatest(difference,0))$new$),
            ($old$IF mode='renewal' AND (prior<>0 OR goal<>courses) THEN RAISE EXCEPTION 'INVALID_PRIOR_PAYMENT'; END IF;$old$,
             $new$IF mode='renewal' AND (prior<>0 OR goal<>courses) THEN RAISE EXCEPTION 'INVALID_PRIOR_PAYMENT'; END IF;
 IF p_quote ? 'agency_payment' THEN
   IF mode<>'renewal' OR coalesce(v_agency_kind,'') NOT IN ('cash_installment','pending') THEN
     RAISE EXCEPTION 'AGENCY_PAYMENT_REQUIRES_RENEWAL';
   END IF;
   IF v_agency_kind='cash_installment' THEN
     IF p_payment_method<>'cash' OR p_paid_cents IS NULL OR p_paid_cents<=0 OR p_paid_cents>=total THEN
       RAISE EXCEPTION 'INVALID_CASH_INSTALLMENT';
     END IF;
     v_first_paid_on:=(p_quote->'agency_payment'->>'first_paid_on')::date;
     IF v_first_paid_on IS NULL OR NOT isfinite(v_first_paid_on)
         OR v_first_paid_on>(statement_timestamp() AT TIME ZONE 'Europe/Paris')::date THEN
       RAISE EXCEPTION 'INVALID_CASH_PAYMENT_DATE';
     END IF;
     IF EXISTS(SELECT 1 FROM agency_cash_installments WHERE student_id=u.id AND status='open') THEN
       RAISE EXCEPTION 'CASH_INSTALLMENT_ALREADY_OPEN';
     END IF;
   ELSIF p_payment_method NOT IN ('cheque','virement') OR p_paid_cents IS DISTINCT FROM 0
       OR p_payment_reference IS NULL OR length(trim(p_payment_reference))>200 THEN
     RAISE EXCEPTION 'PAYMENT_CONFIRMATION_REQUIRED';
   END IF;
 END IF;$new$),
            ($old$INSERT INTO pack_purchase_orders(user_email,pack_id,pack_label,amount_cents,courses,lesson_unit_minutes,transmission,previous_contract,status,payment_reference,paid_at,activated_at)$old$,
             $new$IF v_agency_kind IS NULL THEN
     INSERT INTO pack_purchase_orders(user_email,pack_id,pack_label,amount_cents,courses,lesson_unit_minutes,transmission,previous_contract,status,payment_reference,paid_at,activated_at)$new$),
            ($old$RETURNING id INTO order_id;$old$,
             $new$RETURNING id INTO order_id;
   END IF;$new$),
            ($old$UPDATE pack_purchase_orders SET lesson_contract_id=new_id WHERE id=order_id;$old$,
             $new$IF order_id IS NOT NULL THEN
     UPDATE pack_purchase_orders SET lesson_contract_id=new_id WHERE id=order_id;
   END IF;$new$),
            ($old$number:='FACT-CASH-'||replace(request_id::text,'-','');$old$,
             $new$IF v_agency_kind IS NULL THEN
 number:='FACT-CASH-'||replace(request_id::text,'-','');$new$),
            ($old$UPDATE admin_pack_change_operations SET contract_id=new_id,applied=true WHERE id=request_id;$old$,
             $new$ELSIF v_agency_kind='cash_installment' THEN
   v_receipt:=public.record_agency_cash_installment_receipt(request_id,1,lower(u.email),
     trim(coalesce(u.prenom,'')||' '||coalesce(u.nom,'')),p_quote->>'new_pack',p_quote->>'pack_label',
     p_quote->>'transmission',courses,total,p_paid_cents,v_first_paid_on);
   inv_id:=(v_receipt->'invoice'->>'id')::uuid;
   pay_id:=(v_receipt->>'payment_id')::uuid;
   UPDATE invoices SET lesson_contract_id=new_id WHERE id=inv_id;
   UPDATE payments SET metadata=metadata||jsonb_build_object('source','admin_pack_renewal',
     'contract_id',new_id,'receipt',trim(p_payment_reference)) WHERE id=pay_id;
   INSERT INTO agency_cash_installments(id,student_id,student_email,pack_change_operation_id,
     pack_id,pack_label,total_cents,first_amount_cents,first_paid_on,first_invoice_id,first_payment_id,
     first_recorded_by,second_due_on)
   VALUES(request_id,u.id,lower(u.email),request_id,p_quote->>'new_pack',p_quote->>'pack_label',
     total,p_paid_cents,v_first_paid_on,inv_id,pay_id,lower(p_actor),(v_first_paid_on+interval '1 month')::date);
 ELSE
   INSERT INTO admin_pack_payment_receipts(id,student_id,user_email,student_name,contract_id,pack_id,
     pack_label,courses,transmission,amount_cents,payment_method,invoice_id,payment_id,payment_reference)
   VALUES(request_id,u.id,lower(u.email),trim(coalesce(u.prenom,'')||' '||coalesce(u.nom,'')),new_id,
     p_quote->>'new_pack',p_quote->>'pack_label',courses,p_quote->>'transmission',total,
     p_payment_method,inv_id,pay_id,nullif(trim(p_payment_reference),''));
 END IF;
 UPDATE admin_pack_change_operations SET contract_id=new_id,applied=true,invoice_id=inv_id,payment_id=pay_id WHERE id=request_id;$new$)
        ) AS patches(anchor,replacement) LOOP
            IF length(amended)-length(replace(amended,patch.anchor,''))<>length(patch.anchor) THEN
                RAISE EXCEPTION 'ADMIN_PACK_AGENCY_RENEWAL_REQUIRES_REVIEW: %',patch.anchor;
            END IF;
            amended:=replace(amended,patch.anchor,patch.replacement);
        END LOOP;
        IF strpos(definition,source)=0 THEN RAISE EXCEPTION 'ADMIN_PACK_AGENCY_DEFINITION_REQUIRES_REVIEW'; END IF;
        EXECUTE replace(definition,source,amended);
    END IF;

    routine := 'public.record_agency_cash_second_installment(uuid,uuid,integer,date,text)'::regprocedure;
    SELECT prosrc,pg_get_functiondef(oid) INTO source,definition FROM pg_proc WHERE oid=routine;
    IF strpos(source,'-- ADMIN_PACK_AGENCY_COLLECTION_V1')=0 THEN
        amended:=source;
        FOR patch IN SELECT * FROM (VALUES
            ($old$v_receipt jsonb;$old$,
             $new$v_receipt jsonb;
    v_contract_id uuid;
    v_invoice public.invoices%ROWTYPE;
    -- ADMIN_PACK_AGENCY_COLLECTION_V1$new$),
            ($old$UPDATE public.inscription_notifications SET amount_paid=v_plan.total_cents / 100.0$old$,
             $new$IF v_plan.notification_id IS NOT NULL THEN
    UPDATE public.inscription_notifications SET amount_paid=v_plan.total_cents / 100.0$new$),
            ($old$IF NOT FOUND THEN RAISE EXCEPTION 'CASH_INSTALLMENT_REGISTRATION_FAILED'; END IF;$old$,
             $new$IF NOT FOUND THEN RAISE EXCEPTION 'CASH_INSTALLMENT_REGISTRATION_FAILED'; END IF;
    ELSE
        SELECT contract_id INTO STRICT v_contract_id FROM public.admin_pack_change_operations
        WHERE id=v_plan.pack_change_operation_id AND applied AND quote->'agency_payment'->>'kind'='cash_installment';
        UPDATE public.invoices SET lesson_contract_id=v_contract_id
        WHERE id=(v_receipt->'invoice'->>'id')::uuid RETURNING * INTO STRICT v_invoice;
        UPDATE public.payments SET metadata=metadata||jsonb_build_object('contract_id',v_contract_id)
        WHERE id=(v_receipt->>'payment_id')::uuid;
        v_receipt:=jsonb_set(v_receipt,'{invoice}',to_jsonb(v_invoice));
    END IF;$new$)
        ) AS patches(anchor,replacement) LOOP
            IF length(amended)-length(replace(amended,patch.anchor,''))<>length(patch.anchor) THEN
                RAISE EXCEPTION 'ADMIN_PACK_AGENCY_COLLECTION_REQUIRES_REVIEW: %',patch.anchor;
            END IF;
            amended:=replace(amended,patch.anchor,patch.replacement);
        END LOOP;
        IF strpos(definition,source)=0 THEN RAISE EXCEPTION 'ADMIN_PACK_AGENCY_DEFINITION_REQUIRES_REVIEW'; END IF;
        EXECUTE replace(definition,source,amended);
    END IF;
END;
$patch$;

-- The two new branches intentionally have no online purchase order. Verify the
-- exact same-transaction change against the archived and new contracts and the
-- appropriate agency payment record before approving the user projection.
DO $protection$
DECLARE
    source text;
    definition text;
    approval text := $approval$
 -- ADMIN_PACK_AGENCY_CONTRACT_APPROVAL_V1
 IF NEW.active_lesson_contract_id IS DISTINCT FROM OLD.active_lesson_contract_id
    AND NEW.lesson_unit_minutes=45 AND NEW.hours_completed_initial=0 AND NEW.pack_amendment_id IS NULL
    AND EXISTS (
        SELECT 1 FROM public.admin_pack_change_operations a
        JOIN public.lesson_contracts c ON c.id=a.contract_id
        JOIN public.lesson_contracts archived ON archived.id=c.previous_contract_id
        WHERE a.contract_id=NEW.active_lesson_contract_id AND a.applied AND a.created_at=now()
          AND a.user_email=lower(OLD.email) AND a.quote->>'mode'='renewal'
          AND a.quote->>'version'='20261007-auto-balance' AND a.quote->>'balance_policy'='admin-flexible-v2'
          AND a.quote->'expected'->>'forfait' IS NOT DISTINCT FROM OLD.forfait AND a.quote->>'new_pack'=NEW.forfait
          AND (a.quote->'expected'->>'hours_goal')::numeric=OLD.hours_goal
          AND (a.quote->'expected'->>'hours_completed_initial')::numeric=coalesce(OLD.hours_completed_initial,0)
          AND (a.quote->'expected'->>'lesson_unit_minutes')::integer=OLD.lesson_unit_minutes
          AND a.quote->'expected'->>'transmission_type' IS NOT DISTINCT FROM OLD.transmission_type
          AND a.quote->>'transmission' IS NOT DISTINCT FROM NEW.transmission_type
          AND (a.quote->'expected'->>'active_lesson_contract_id')::uuid IS NOT DISTINCT FROM OLD.active_lesson_contract_id
          AND c.status='active' AND c.pack_order_id IS NULL AND c.user_email=a.user_email
          AND c.forfait=NEW.forfait AND c.hours_goal=NEW.hours_goal
          AND c.hours_goal=(a.quote->>'courses')::integer AND c.hours_completed_initial=0 AND c.lesson_unit_minutes=45
          AND archived.status='closed' AND archived.user_email=a.user_email
          AND archived.forfait=coalesce(OLD.forfait,'Ancien forfait non renseigné') AND archived.hours_goal=OLD.hours_goal
          AND archived.hours_completed_initial=coalesce(OLD.hours_completed_initial,0)
          AND archived.lesson_unit_minutes=OLD.lesson_unit_minutes
          AND (OLD.active_lesson_contract_id IS NULL OR archived.id=OLD.active_lesson_contract_id)
          AND (
              (a.quote->'agency_payment'->>'kind'='cash_installment' AND a.payment_method='cash'
                AND EXISTS (
                  SELECT 1 FROM public.agency_cash_installments plan
                  JOIN public.invoices i ON i.id=plan.first_invoice_id
                  JOIN public.payments p ON p.id=plan.first_payment_id
                  WHERE plan.pack_change_operation_id=a.id AND plan.student_id=OLD.id AND plan.status='open'
                    AND plan.student_email=a.user_email AND plan.pack_id=NEW.forfait
                    AND plan.total_cents=(a.quote->>'total_cents')::integer AND plan.first_amount_cents=a.paid_cents
                    AND plan.first_paid_on=(a.quote->'agency_payment'->>'first_paid_on')::date
                    AND i.id=a.invoice_id AND p.id=a.payment_id AND i.lesson_contract_id=c.id
                    AND i.amount*100=a.paid_cents AND p.amount_eur*100=a.paid_cents AND p.payment_status='paid'))
              OR (a.quote->'agency_payment'->>'kind'='pending' AND a.payment_method IN ('cheque','virement') AND a.paid_cents=0
                AND EXISTS (
                  SELECT 1 FROM public.admin_pack_payment_receipts r
                  WHERE r.id=a.id AND r.student_id=OLD.id AND r.user_email=a.user_email
                    AND r.status='pending' AND r.contract_id=c.id AND r.pack_id=NEW.forfait
                    AND r.payment_method=a.payment_method AND r.amount_cents=(a.quote->>'total_cents')::integer
                    AND r.invoice_id=a.invoice_id AND r.payment_id=a.payment_id
                    AND NOT EXISTS (SELECT 1 FROM public.invoices WHERE id=r.invoice_id)
                    AND NOT EXISTS (SELECT 1 FROM public.payments WHERE id=r.payment_id)))
          )
    ) THEN RETURN NEW; END IF;
$approval$;
BEGIN
    SELECT prosrc,pg_get_functiondef(oid) INTO source,definition FROM pg_proc
    WHERE oid='public.protect_existing_lesson_contract()'::regprocedure;
    IF strpos(source,'-- ADMIN_PACK_AGENCY_CONTRACT_APPROVAL_V1')=0 THEN
        IF source !~* '^[[:space:]]*BEGIN[[:space:]]'
            OR strpos(source,'-- ADMIN_FLEXIBLE_PACKS_APPROVAL_V2_BEGIN')=0 OR strpos(definition,source)=0 THEN
            RAISE EXCEPTION 'ADMIN_PACK_AGENCY_CONTRACT_PROTECTION_REQUIRES_REVIEW';
        END IF;
        EXECUTE replace(definition,source,regexp_replace(source,'^([[:space:]]*BEGIN)',E'\\1'||approval,'i'));
    END IF;
END;
$protection$;

CREATE OR REPLACE FUNCTION public.admin_change_student_pack_agency_atomic(
    p_actor text, p_quote jsonb, p_paid_cents integer, p_payment_method text,
    p_payment_reference text, p_kind text, p_first_paid_on date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $renewal$
DECLARE
    v_id uuid := (p_quote->>'request_id')::uuid;
    v_quote jsonb;
    v_result jsonb;
    v_plan public.agency_cash_installments%ROWTYPE;
    v_pending public.admin_pack_payment_receipts%ROWTYPE;
BEGIN
    IF p_quote->>'mode' IS DISTINCT FROM 'renewal' OR p_quote ? 'agency_payment'
        OR coalesce(p_kind,'') NOT IN ('cash_installment','pending')
        OR (p_kind='pending' AND p_first_paid_on IS NOT NULL) THEN
        RAISE EXCEPTION 'AGENCY_PAYMENT_REQUIRES_RENEWAL';
    END IF;
    v_quote:=p_quote||jsonb_build_object('agency_payment',jsonb_build_object('kind',p_kind,'first_paid_on',p_first_paid_on));
    IF p_quote->'profile_metadata_before' IS NOT NULL AND p_quote->'profile_metadata_before'<>'null'::jsonb THEN
        v_result:=public.admin_change_legacy_student_pack_atomic(p_actor,v_quote,p_paid_cents,p_payment_method,btrim(coalesce(p_payment_reference,'')));
    ELSE
        v_result:=public.admin_change_student_pack_flexible_atomic(p_actor,v_quote,p_paid_cents,p_payment_method,btrim(coalesce(p_payment_reference,'')));
    END IF;
    IF p_kind='cash_installment' THEN
        SELECT * INTO STRICT v_plan FROM public.agency_cash_installments WHERE pack_change_operation_id=v_id;
        RETURN v_result||jsonb_build_object('mode','renewal','cash_installment',to_jsonb(v_plan));
    END IF;
    SELECT * INTO STRICT v_pending FROM public.admin_pack_payment_receipts WHERE id=v_id;
    RETURN v_result||jsonb_build_object('mode','renewal','payment_pending',v_pending.status='pending',
        'invoice_id',CASE WHEN v_pending.status='paid' THEN v_pending.invoice_id END,
        'pending_payment',jsonb_build_object('id',v_id,'amount_cents',v_pending.amount_cents,
            'status',v_pending.status,'payment_method',v_pending.payment_method));
END;
$renewal$;
REVOKE ALL ON FUNCTION public.admin_change_student_pack_agency_atomic(text,jsonb,integer,text,text,text,date)
    FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_change_student_pack_agency_atomic(text,jsonb,integer,text,text,text,date) TO service_role;

DO $capabilities$
DECLARE
    source text;
    definition text;
    anchor text := $anchor$'driving_credit',ready,'version','20261007-auto-balance'$anchor$;
BEGIN
    SELECT prosrc,pg_get_functiondef(oid) INTO source,definition FROM pg_proc
    WHERE oid='public.admin_flexible_pack_change_capabilities()'::regprocedure;
    IF strpos(source,$marker$'agency_payment_followup'$marker$)=0 THEN
        IF length(source)-length(replace(source,anchor,''))<>length(anchor) OR strpos(definition,source)=0 THEN
            RAISE EXCEPTION 'ADMIN_PACK_AGENCY_CAPABILITIES_REQUIRES_REVIEW';
        END IF;
        EXECUTE replace(definition,source,replace(source,anchor,anchor||$extra$,
            'cash_installments',ready AND to_regclass('public.agency_cash_installments') IS NOT NULL
                AND to_regprocedure('public.cash_installment_suspended_students(text[])') IS NOT NULL,
            'agency_payment_followup',ready AND to_regclass('public.admin_pack_payment_receipts') IS NOT NULL
                AND to_regprocedure('public.confirm_admin_pack_payment_receipt(uuid,date,text,text)') IS NOT NULL$extra$));
    END IF;
END;
$capabilities$;

NOTIFY pgrst,'reload schema';
COMMIT;
