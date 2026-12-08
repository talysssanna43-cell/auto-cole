-- Older unpublished/production callers must not infer a legacy pack's original
-- base from its total balance, which may include purchased extras.
-- Installation changes only the private procedure, never existing business rows.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
SELECT pg_advisory_xact_lock(20260908,1);
DO $base_proof$
DECLARE definition text; anchor text; addition text;
BEGIN
    IF to_regprocedure('public.admin_change_student_pack_flexible_atomic(text,jsonb,integer,text,text)') IS NULL THEN
        RAISE EXCEPTION 'ADMIN_PACK_BASE_PROOF_PREREQUISITE_MISSING';
    END IF;
    definition:=pg_get_functiondef('public.admin_change_student_pack_flexible_atomic(text,jsonb,integer,text,text)'::regprocedure);
    IF position('ADMIN_PACK_LEGACY_BASE_PROOF_20261107' IN definition)>0 THEN RETURN; END IF;
    anchor:=$old$IF u.forfait=p_quote->>'new_pack' THEN RAISE EXCEPTION 'PACK_UNCHANGED'; END IF;$old$;
    IF position('ADMIN_PACK_OVERDRAWN_AMENDMENT_20261107' IN definition)=0
        OR (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1
        OR position('OR remaining<0 OR (new_unit=45' IN definition)=0 THEN
        RAISE EXCEPTION 'ADMIN_PACK_BASE_PROOF_REQUIRES_REVIEW';
    END IF;
    addition:=$new$
   -- ADMIN_PACK_LEGACY_BASE_PROOF_20261107
   IF u.lesson_unit_minutes=120 AND (u.forfait IS NULL OR lower(trim(u.forfait)) IN ('heures-conduite','second-chance','paiement cash')) THEN
     IF p_quote->>'previous_base_courses_source'='admin_confirmed' THEN
       IF p_quote->'previous_base_courses_confirmed' IS DISTINCT FROM 'true'::jsonb
          OR jsonb_typeof(p_quote->'previous_base_courses_evidence') IS DISTINCT FROM 'string'
          OR length(trim(coalesce(p_quote->>'previous_base_courses_evidence',''))) NOT BETWEEN 30 AND 1000 THEN
         RAISE EXCEPTION 'PACK_VOLUME_REQUIRES_REVIEW';
       END IF;
     ELSIF p_quote->>'previous_base_courses_source'='invoice' THEN
       SELECT * INTO inv FROM public.invoices i
       WHERE i.id::text=p_quote->>'previous_base_courses_invoice_id' AND lower(i.user_email)=lower(u.email)
         AND i.forfait IS NOT DISTINCT FROM u.forfait
         AND (i.lesson_contract_id IS NOT DISTINCT FROM u.active_lesson_contract_id
           OR (i.lesson_contract_id IS NULL AND u.active_lesson_contract_id IS NOT NULL
             AND nullif(trim(i.stripe_payment_intent_id),'') IS NOT NULL
             AND EXISTS(SELECT 1 FROM public.lesson_contracts current_contract
               JOIN public.pack_purchase_orders current_order ON current_order.id=current_contract.pack_order_id
               WHERE current_contract.id=u.active_lesson_contract_id
                 AND lower(current_contract.user_email)=lower(u.email) AND lower(current_order.user_email)=lower(u.email)
                 AND current_order.payment_reference=i.stripe_payment_intent_id)))
       FOR UPDATE;
       IF NOT FOUND OR coalesce(inv.contract_review_required,false) OR inv.pack_total_courses IS NULL OR inv.pack_total_courses<=0
          OR to_jsonb(inv.pack_total_courses) IS DISTINCT FROM p_quote->'base_courses_before'
          OR EXISTS(SELECT 1 FROM public.invoices newer WHERE inv.id=ANY(newer.supersedes_invoice_ids))
          OR EXISTS(SELECT 1 FROM public.payments receipt WHERE lower(receipt.user_email)=lower(u.email)
             AND ((nullif(trim(inv.stripe_payment_intent_id),'') IS NOT NULL AND
                    (receipt.stripe_payment_intent_id=inv.stripe_payment_intent_id OR receipt.payment_id=inv.stripe_payment_intent_id))
                 OR receipt.metadata->>'invoice_id'=inv.id::text)
             AND receipt.metadata->>'source' IN ('additional_hours','student_pack','contract_topup_review','driving_credit_topup'))
          OR EXISTS(SELECT 1 FROM public.stripe_payment_ledger ledger WHERE lower(ledger.user_email)=lower(u.email)
             AND nullif(trim(inv.stripe_payment_intent_id),'') IS NOT NULL AND ledger.payment_reference=inv.stripe_payment_intent_id
             AND ledger.source IN ('additional_hours','student_pack','contract_topup_review','driving_credit_topup')) THEN
         RAISE EXCEPTION 'PACK_VOLUME_REQUIRES_REVIEW';
       END IF;
     ELSE RAISE EXCEPTION 'PACK_VOLUME_REQUIRES_REVIEW'; END IF;
   END IF;
$new$;
    -- CREATE OR REPLACE retains the routine's ACL, definer and all its other
    -- installed guards. This addition is inside the amendment branch only.
    EXECUTE replace(definition,anchor,anchor||addition);
END;
$base_proof$;
NOTIFY pgrst,'reload schema';
COMMIT;
