-- Local preparation only: tier changes preserve the exact existing format, volume and balance.
-- No migration of hours to course counts or historical backfill; a negative price difference issues account credit.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS credit_issued_cents integer NOT NULL DEFAULT 0 CHECK(credit_issued_cents>=0);
DO $$ BEGIN IF to_regprocedure('public.issue_student_driving_credit(uuid,text,integer)') IS NULL THEN RAISE EXCEPTION 'DRIVING_CREDIT_MIGRATION_REQUIRED'; END IF; END $$;
CREATE OR REPLACE FUNCTION public.admin_change_student_pack_atomic(
 p_actor text,p_quote jsonb,p_paid_cents integer,p_payment_method text,p_payment_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE u users%ROWTYPE; usage jsonb; expected jsonb; op admin_pack_change_operations%ROWTYPE;
 request_id uuid; old_id uuid; new_id uuid; order_id uuid; inv_id uuid:=gen_random_uuid(); pay_id uuid:=gen_random_uuid();
 prior_ids uuid[]; archive_ids uuid[]; item jsonb; inv invoices%ROWTYPE; previous_cents integer:=0;
 total integer; prior integer; courses integer; goal numeric; mode text; number text;
 new_unit integer; unit_seconds numeric; remaining numeric; recorded_seconds numeric; remaining_seconds numeric; difference integer; credit integer;
 current_tier text; target_tier text;
 proof jsonb; source_op admin_pack_change_operations%ROWTYPE; source_credit student_driving_credit_entries%ROWTYPE;
 source_payment payments%ROWTYPE; source_ledger stripe_payment_ledger%ROWTYPE; source_total bigint:=0;
 proof_keys text[]:='{}'; proof_invoice_ids uuid[]:='{}'; ref text; link text; proof_amount integer;
BEGIN
 IF p_quote->>'version' IS DISTINCT FROM '20261007-auto-balance'
    OR p_quote->>'balance_policy' IS DISTINCT FROM 'tier-only-v1'
    OR p_quote ?| ARRAY['legacy_reconciliation','agreed_total_cents','agreed_price_confirmed','agreed_price_evidence','prior_payment_evidence']
    THEN RAISE EXCEPTION 'PACK_CHANGE_VERSION_REQUIRED'; END IF;
 IF coalesce(trim(p_actor),'')='' OR lower(p_actor) IS DISTINCT FROM p_quote->>'actor'
    OR p_payment_method NOT IN ('cash','cheque','virement') OR p_payment_method IS NULL
    OR length(trim(coalesce(p_payment_reference,'')))<3 THEN RAISE EXCEPTION 'PAYMENT_CONFIRMATION_REQUIRED'; END IF;
 request_id:=(p_quote->>'request_id')::uuid;
 IF request_id IS NULL THEN RAISE EXCEPTION 'INVALID_REQUEST_ID'; END IF;
 PERFORM pg_advisory_xact_lock(20260908,1);
 SELECT * INTO STRICT u FROM users WHERE lower(email)=lower(p_quote->>'email') FOR UPDATE;
 SELECT * INTO op FROM admin_pack_change_operations WHERE id=request_id;
 IF FOUND THEN
   IF op.user_email<>lower(u.email) OR op.actor_email<>lower(p_actor) OR op.quote IS DISTINCT FROM p_quote
      OR op.paid_cents IS DISTINCT FROM p_paid_cents OR op.payment_method IS DISTINCT FROM p_payment_method
      OR op.payment_reference IS DISTINCT FROM trim(p_payment_reference) THEN RAISE EXCEPTION 'REQUEST_ID_REUSED'; END IF;
   RETURN jsonb_build_object('ok',true,'duplicate',true,'invoice_id',op.invoice_id,'credit_issued_cents',coalesce((op.quote->>'credit_issued_cents')::integer,0),'contract_id',op.contract_id,'student',jsonb_build_object('id',u.id,'email',u.email,'prenom',u.prenom,'nom',u.nom,'forfait',u.forfait,'hours_goal',u.hours_goal,'hours_completed_initial',u.hours_completed_initial,'lesson_unit_minutes',u.lesson_unit_minutes,'transmission_type',u.transmission_type,'active_lesson_contract_id',u.active_lesson_contract_id));
 END IF;
 IF (p_quote->>'expires_at')::numeric<=extract(epoch FROM clock_timestamp())*1000 THEN RAISE EXCEPTION 'QUOTE_EXPIRED'; END IF;
 expected:=p_quote->'expected';
 usage:=contract_usage(u.email,u.active_lesson_contract_id,u.lesson_unit_minutes);
 IF expected IS NULL OR u.forfait IS DISTINCT FROM expected->>'forfait'
    OR u.hours_goal IS DISTINCT FROM (expected->>'hours_goal')::numeric
    OR coalesce(u.hours_completed_initial,0) IS DISTINCT FROM (expected->>'hours_completed_initial')::numeric
    OR u.lesson_unit_minutes IS DISTINCT FROM (expected->>'lesson_unit_minutes')::integer
    OR u.transmission_type IS DISTINCT FROM expected->>'transmission_type'
    OR u.active_lesson_contract_id IS DISTINCT FROM (expected->>'active_lesson_contract_id')::uuid
    OR (usage->>'used')::numeric IS DISTINCT FROM (expected->>'used')::numeric
    OR (usage->>'future')::integer IS DISTINCT FROM (expected->>'future')::integer
    OR (usage->>'invalid')::integer IS DISTINCT FROM (expected->>'invalid')::integer THEN RAISE EXCEPTION 'STALE_PACK_CHANGE'; END IF;
 IF u.lesson_unit_minutes IS NULL OR u.lesson_unit_minutes NOT IN (45,120) THEN RAISE EXCEPTION 'LESSON_FORMAT_REQUIRED'; END IF;
 IF u.active_lesson_contract_id IS NOT NULL THEN
   PERFORM 1 FROM lesson_contracts WHERE id=u.active_lesson_contract_id AND lower(user_email)=lower(u.email) AND status='active' FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'STALE_PACK_CHANGE'; END IF;
 END IF;
 SELECT coalesce(sum(extract(epoch FROM s.end_at-s.start_at)),0) INTO recorded_seconds FROM reservations r JOIN slots s ON s.id=r.slot_id
 WHERE lower(r.email)=lower(u.email) AND r.lesson_contract_id IS NOT DISTINCT FROM u.active_lesson_contract_id
   AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed');
 unit_seconds:=CASE WHEN u.lesson_unit_minutes=45 THEN 2700 ELSE 3600 END;
 IF (usage->>'invalid')::int>0 OR recorded_seconds+coalesce(u.hours_completed_initial,0)*unit_seconds>u.hours_goal*unit_seconds THEN RAISE EXCEPTION 'CONTRACT_BALANCE_MISMATCH'; END IF;
 IF EXISTS(SELECT 1 FROM sessions WHERE user_id=u.id AND lesson_contract_id IS NOT DISTINCT FROM u.active_lesson_contract_id)
    THEN RAISE EXCEPTION 'SESSION_HISTORY_REQUIRES_REVIEW'; END IF;
 IF EXISTS(SELECT 1 FROM pack_purchase_orders WHERE user_email=lower(u.email)
    AND (status='paid_pending_review' OR (status='awaiting_payment' AND expires_at>now()))) THEN RAISE EXCEPTION 'PACK_CHECKOUT_ALREADY_OPEN'; END IF;
 mode:=CASE WHEN (usage->>'future')::int=0 AND recorded_seconds+coalesce(u.hours_completed_initial,0)*unit_seconds=u.hours_goal*unit_seconds THEN 'renewal' ELSE 'amendment' END;
 IF mode IS DISTINCT FROM p_quote->>'mode' THEN RAISE EXCEPTION 'STALE_PACK_CHANGE'; END IF;
 new_unit:=CASE WHEN mode='renewal' THEN 45 ELSE u.lesson_unit_minutes END;
 IF (p_quote->>'new_lesson_unit_minutes')::integer IS DISTINCT FROM new_unit THEN RAISE EXCEPTION 'PACK_BALANCE_CHANGE_NOT_ALLOWED'; END IF;
 total:=(p_quote->>'total_cents')::integer; prior:=(p_quote->>'prior_paid_cents')::integer;
 courses:=(p_quote->>'courses')::integer; goal:=(p_quote->>'new_goal')::numeric;
 difference:=total-prior;credit:=greatest(-difference,0);
 IF p_quote->>'credit_policy' IS DISTINCT FROM 'account-driving-credit-v1'
    OR (p_quote->>'difference_cents')::integer IS DISTINCT FROM difference
    OR (p_quote->>'credit_issued_cents')::integer IS DISTINCT FROM credit THEN RAISE EXCEPTION 'INVALID_DRIVING_CREDIT'; END IF;
 IF total IS NULL OR total<=0 OR prior IS NULL OR prior<0 OR courses IS NULL OR courses<=0
    OR goal IS NULL OR goal<0 OR total IS DISTINCT FROM (p_quote->>'catalog_total_cents')::integer OR coalesce(p_quote->>'new_pack','')='' OR p_quote->>'transmission' NOT IN ('auto','manual')
    OR p_paid_cents IS DISTINCT FROM greatest(difference,0) OR p_paid_cents IS DISTINCT FROM (p_quote->>'amount_due_cents')::integer
    THEN RAISE EXCEPTION 'INVALID_PRIOR_PAYMENT'; END IF;
 IF mode='renewal' AND (prior<>0 OR goal<>courses) THEN RAISE EXCEPTION 'INVALID_PRIOR_PAYMENT'; END IF;
 IF mode='amendment' THEN
   current_tier:=coalesce(substring(u.forfait FROM '^tarif-(chill|premium|accelere)(?:-auto)?-[0-9]+$'),
     CASE u.forfait WHEN 'boite-auto' THEN 'chill' WHEN '20h' THEN 'chill' WHEN 'chill' THEN 'chill' WHEN 'zen' THEN 'chill' WHEN 'accelere' THEN 'accelere' END);
   target_tier:=coalesce(substring(p_quote->>'new_pack' FROM '^tarif-(chill|premium|accelere)(?:-auto)?-[0-9]+$'),
     CASE p_quote->>'new_pack' WHEN 'boite-auto' THEN 'chill' WHEN '20h' THEN 'chill' WHEN 'chill' THEN 'chill' WHEN 'zen' THEN 'chill' WHEN 'accelere' THEN 'accelere' END);
   IF target_tier IS NULL THEN RAISE EXCEPTION 'PACK_TIER_CHANGE_NOT_ALLOWED'; END IF;
   IF u.forfait=p_quote->>'new_pack' OR target_tier IS NOT DISTINCT FROM current_tier THEN RAISE EXCEPTION 'PACK_UNCHANGED'; END IF;
   IF goal IS DISTINCT FROM u.hours_goal OR courses IS DISTINCT FROM (p_quote->>'base_courses_before')::integer
      OR u.transmission_type IS DISTINCT FROM p_quote->>'transmission' THEN RAISE EXCEPTION 'PACK_VOLUME_CHANGE_REQUIRES_RENEWAL'; END IF;
   IF (usage->>'future')::int>0 AND u.transmission_type IS DISTINCT FROM p_quote->>'transmission' THEN RAISE EXCEPTION 'FUTURE_TRANSMISSION_REQUIRES_REVIEW'; END IF;
 END IF;
 unit_seconds:=CASE WHEN new_unit=45 THEN 2700 ELSE 3600 END;
 remaining_seconds:=CASE WHEN mode='renewal' THEN goal*unit_seconds ELSE (goal-coalesce(u.hours_completed_initial,0))*unit_seconds-recorded_seconds END;
 remaining:=remaining_seconds/unit_seconds;
 IF (p_quote->'balance'->>'included_seconds')::numeric IS DISTINCT FROM goal*unit_seconds
    OR (p_quote->'balance'->>'remaining_seconds')::numeric IS DISTINCT FROM remaining_seconds
    OR remaining<0 OR (new_unit=45 AND ((p_quote->'balance'->>'remaining_course_count')::numeric IS DISTINCT FROM remaining
      OR (p_quote->'balance'->>'included_course_count')::numeric IS DISTINCT FROM goal))
    OR (new_unit=120 AND (p_quote->'balance'->'remaining_course_count' IS DISTINCT FROM 'null'::jsonb
      OR p_quote->'balance'->'included_course_count' IS DISTINCT FROM 'null'::jsonb)) THEN RAISE EXCEPTION 'PACK_BALANCE_CHANGE_NOT_ALLOWED'; END IF;
 SELECT coalesce(array_agg(value::uuid),'{}') INTO prior_ids FROM jsonb_array_elements_text(p_quote->'prior_invoice_ids');
 SELECT coalesce(array_agg(value::uuid),'{}') INTO archive_ids FROM jsonb_array_elements_text(p_quote->'supersedes_invoice_ids');
 IF mode='renewal' AND cardinality(prior_ids)>0 THEN RAISE EXCEPTION 'INVALID_PRIOR_INVOICES'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_quote->'invoice_snapshot') LOOP
   SELECT * INTO inv FROM invoices WHERE id=(item->>'id')::uuid AND lower(user_email)=lower(u.email) FOR UPDATE;
   IF NOT FOUND OR inv.id<>ALL(archive_ids) OR inv.forfait IS DISTINCT FROM u.forfait OR inv.amount IS DISTINCT FROM (item->>'amount')::numeric
      OR inv.pack_total_cents IS DISTINCT FROM (item->>'pack_total_cents')::integer
      OR EXISTS(SELECT 1 FROM invoices WHERE inv.id=ANY(supersedes_invoice_ids)) THEN RAISE EXCEPTION 'STALE_PACK_CHANGE'; END IF;
   -- Monetary credit is established below from corroborated receipts, never an invoice label or catalog.
 END LOOP;
 IF jsonb_array_length(p_quote->'invoice_snapshot')<>cardinality(archive_ids) OR NOT prior_ids<@archive_ids
    OR (mode='renewal' AND cardinality(archive_ids)>0) THEN RAISE EXCEPTION 'INVALID_PRIOR_INVOICES'; END IF;
 IF jsonb_typeof(p_quote->'verified_payment_source_snapshot') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'INVALID_PRIOR_PAYMENT_SOURCE'; END IF;
 IF mode='renewal' THEN
   IF p_quote->>'prior_payment_source' IS DISTINCT FROM 'none' OR p_quote->'prior_payment_declared' IS DISTINCT FROM 'false'::jsonb
      OR jsonb_array_length(p_quote->'verified_payment_source_snapshot')<>0 THEN RAISE EXCEPTION 'INVALID_PRIOR_PAYMENT_SOURCE'; END IF;
 ELSIF p_quote->>'prior_payment_source' IN ('verified','admin_declared') THEN
   IF p_quote->>'prior_payment_source'='admin_declared' AND p_quote->'prior_payment_declared' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'PRIOR_PAYMENT_DECLARATION_REQUIRED'; END IF;
   IF p_quote->>'prior_payment_source'='verified' AND (p_quote->'prior_payment_declared' IS DISTINCT FROM 'false'::jsonb
      OR jsonb_array_length(p_quote->'verified_payment_source_snapshot')=0) THEN RAISE EXCEPTION 'INVALID_PRIOR_PAYMENT_SOURCE'; END IF;
   FOR proof IN SELECT value FROM jsonb_array_elements(p_quote->'verified_payment_source_snapshot') LOOP
     IF coalesce(proof->>'key','')='' OR (proof->>'key')=ANY(proof_keys)
        OR (proof->>'invoice_id')::uuid=ANY(proof_invoice_ids) THEN RAISE EXCEPTION 'DUPLICATE_PRIOR_PAYMENT_SOURCE'; END IF;
     proof_keys:=array_append(proof_keys,proof->>'key');proof_invoice_ids:=array_append(proof_invoice_ids,(proof->>'invoice_id')::uuid);
     proof_amount:=(proof->>'amount_cents')::integer;
     IF proof_amount IS NULL OR proof_amount<0 THEN RAISE EXCEPTION 'INVALID_PRIOR_PAYMENT_SOURCE'; END IF;
     SELECT * INTO inv FROM invoices WHERE id=(proof->>'invoice_id')::uuid AND lower(user_email)=lower(u.email) FOR UPDATE;
     IF NOT FOUND OR inv.forfait IS DISTINCT FROM u.forfait OR inv.id<>ALL(prior_ids)
        OR EXISTS(SELECT 1 FROM invoices WHERE inv.id=ANY(supersedes_invoice_ids)) THEN RAISE EXCEPTION 'STALE_PRIOR_PAYMENT_SOURCE'; END IF;
     source_payment:=NULL;source_ledger:=NULL;source_op:=NULL;
     IF proof->>'basis'='admin_operation' THEN
       SELECT * INTO source_op FROM admin_pack_change_operations WHERE id=(proof->>'operation_id')::uuid FOR UPDATE;
       IF NOT FOUND OR NOT source_op.applied OR source_op.user_email<>lower(u.email) OR source_op.invoice_id<>inv.id
          OR source_op.payment_id IS DISTINCT FROM (proof->>'payment_id')::uuid OR inv.admin_operation_id IS DISTINCT FROM source_op.id
          OR source_op.payment_method NOT IN ('cash','cheque','virement') OR source_op.payment_method IS NULL
          OR inv.payment_method IS DISTINCT FROM source_op.payment_method OR coalesce(trim(source_op.payment_reference),'')=''
          OR proof->>'key' IS DISTINCT FROM 'admin:'||source_op.id::text OR source_op.quote->>'new_pack' IS DISTINCT FROM u.forfait
          OR (source_op.quote->>'total_cents')::integer IS DISTINCT FROM proof_amount
          OR (source_op.quote->>'prior_paid_cents')::integer IS DISTINCT FROM (proof->>'prior_paid_cents')::integer
          OR source_op.paid_cents IS DISTINCT FROM (proof->>'receipt_cents')::integer
          OR proof_amount IS DISTINCT FROM (source_op.quote->>'prior_paid_cents')::integer+source_op.paid_cents-coalesce((source_op.quote->>'credit_issued_cents')::integer,0)
          OR inv.credit_issued_cents IS DISTINCT FROM coalesce((source_op.quote->>'credit_issued_cents')::integer,0)
          OR coalesce((proof->>'credit_issued_cents')::integer,0) IS DISTINCT FROM inv.credit_issued_cents
          OR inv.amount*100 IS DISTINCT FROM source_op.paid_cents OR inv.pack_total_cents IS DISTINCT FROM proof_amount
          THEN RAISE EXCEPTION 'STALE_PRIOR_PAYMENT_SOURCE'; END IF;
       IF inv.credit_issued_cents>0 THEN
         SELECT * INTO source_credit FROM student_driving_credit_entries WHERE id=(proof->>'credit_entry_id')::uuid FOR UPDATE;
         IF NOT FOUND OR source_credit.entry_kind<>'issued' OR source_credit.source_operation_id<>source_op.id
            OR source_credit.user_email<>lower(u.email) OR source_credit.amount_cents<>inv.credit_issued_cents THEN RAISE EXCEPTION 'STALE_PRIOR_PAYMENT_SOURCE'; END IF;
       ELSIF proof->>'credit_entry_id' IS NOT NULL THEN RAISE EXCEPTION 'INVALID_PRIOR_PAYMENT_SOURCE'; END IF;
     ELSIF proof->>'basis' IN ('payment_ledger','payment_record') THEN
       ref:=proof->>'payment_reference';link:=coalesce(proof->>'payment_link','reference');
       IF coalesce(ref,'')='' OR proof->>'key' IS DISTINCT FROM 'payment:'||ref
          OR inv.amount*100 IS DISTINCT FROM proof_amount OR (inv.pack_total_cents IS NOT NULL AND inv.pack_total_cents<>proof_amount)
          OR inv.credit_issued_cents<>0
          OR nullif(inv.stripe_payment_intent_id,'') IS DISTINCT FROM nullif(proof->>'invoice_payment_reference','')
          OR link NOT IN ('reference','invoice_metadata') THEN RAISE EXCEPTION 'STALE_PRIOR_PAYMENT_SOURCE'; END IF;
       IF link='reference' AND inv.stripe_payment_intent_id IS DISTINCT FROM ref THEN RAISE EXCEPTION 'STALE_PRIOR_PAYMENT_SOURCE'; END IF;
       IF link='invoice_metadata' AND nullif(inv.stripe_payment_intent_id,'') IS NOT NULL THEN RAISE EXCEPTION 'STALE_PRIOR_PAYMENT_SOURCE'; END IF;
       IF proof->>'ledger_id' IS NOT NULL THEN
         SELECT * INTO source_ledger FROM stripe_payment_ledger WHERE id=(proof->>'ledger_id')::uuid FOR UPDATE;
         IF NOT FOUND OR source_ledger.payment_reference IS DISTINCT FROM ref OR lower(source_ledger.user_email)<>lower(u.email)
            OR source_ledger.amount*100 IS DISTINCT FROM proof_amount OR source_ledger.source IS DISTINCT FROM proof->>'ledger_source'
            OR source_ledger.source IN ('additional_hours','student_pack','contract_topup_review') OR link<>'reference'
            THEN RAISE EXCEPTION 'STALE_PRIOR_PAYMENT_SOURCE'; END IF;
       ELSIF proof->>'basis'='payment_ledger' THEN RAISE EXCEPTION 'INVALID_PRIOR_PAYMENT_SOURCE'; END IF;
     ELSE RAISE EXCEPTION 'INVALID_PRIOR_PAYMENT_SOURCE'; END IF;
     IF proof->>'payment_id' IS NOT NULL THEN
       SELECT * INTO source_payment FROM payments WHERE id=(proof->>'payment_id')::uuid FOR UPDATE;
       IF NOT FOUND OR lower(source_payment.user_email)<>lower(u.email) OR source_payment.pack_id IS DISTINCT FROM u.forfait
          OR coalesce(source_payment.amount_eur,source_payment.amount)*100 IS DISTINCT FROM (CASE WHEN proof->>'basis'='admin_operation' THEN (proof->>'receipt_cents')::integer ELSE proof_amount END)
          OR source_payment.payment_status NOT IN ('paid','completed','succeeded') OR source_payment.payment_status IS NULL
          OR (nullif(source_payment.currency,'') IS NOT NULL AND source_payment.currency<>'eur')
          OR source_payment.metadata->>'source' IN ('additional_hours','student_pack','contract_topup_review') THEN RAISE EXCEPTION 'STALE_PRIOR_PAYMENT_SOURCE'; END IF;
       IF proof->>'basis'='admin_operation' THEN
         IF source_payment.metadata->>'operation_id' IS DISTINCT FROM source_op.id::text
            OR source_payment.metadata->>'invoice_id' IS DISTINCT FROM inv.id::text
            OR source_payment.metadata->>'receipt' IS DISTINCT FROM source_op.payment_reference
            OR source_payment.payment_method IS DISTINCT FROM source_op.payment_method
            OR source_payment.payment_id IS DISTINCT FROM 'cash:'||source_op.id::text THEN RAISE EXCEPTION 'STALE_PRIOR_PAYMENT_SOURCE'; END IF;
       ELSE
         IF source_payment.payment_status IS DISTINCT FROM proof->>'payment_status' OR
            (link='reference' AND source_payment.stripe_payment_intent_id IS DISTINCT FROM ref AND source_payment.payment_id IS DISTINCT FROM ref)
            OR (link='invoice_metadata' AND (source_payment.metadata->>'invoice_id' IS DISTINCT FROM inv.id::text
                OR coalesce(nullif(source_payment.payment_id,''),source_payment.id::text) IS DISTINCT FROM ref)) THEN RAISE EXCEPTION 'STALE_PRIOR_PAYMENT_SOURCE'; END IF;
       END IF;
     ELSIF proof->>'basis' IN ('payment_record','admin_operation') THEN RAISE EXCEPTION 'INVALID_PRIOR_PAYMENT_SOURCE'; END IF;
     source_total:=source_total+proof_amount;
   END LOOP;
   IF (p_quote->>'prior_payment_source'='verified' AND source_total<>prior)
      OR (p_quote->>'prior_payment_source'='admin_declared' AND source_total>prior)
      OR NOT prior_ids<@proof_invoice_ids OR NOT proof_invoice_ids<@prior_ids
      OR cardinality(prior_ids)<>cardinality(proof_invoice_ids) THEN RAISE EXCEPTION 'PRIOR_PAYMENT_MISMATCH'; END IF;
 ELSE RAISE EXCEPTION 'INVALID_PRIOR_PAYMENT_SOURCE'; END IF;
 INSERT INTO admin_pack_change_operations(id,user_email,actor_email,quote,paid_cents,payment_method,payment_reference,invoice_id,payment_id)
 VALUES(request_id,lower(u.email),lower(p_actor),p_quote,p_paid_cents,p_payment_method,trim(p_payment_reference),inv_id,pay_id);
 old_id:=u.active_lesson_contract_id; new_id:=old_id;
 IF mode='renewal' THEN
   IF old_id IS NULL THEN
     INSERT INTO lesson_contracts(user_email,forfait,lesson_unit_minutes,hours_goal,hours_completed_initial,status,closed_at)
     VALUES(lower(u.email),u.forfait,u.lesson_unit_minutes,u.hours_goal,coalesce(u.hours_completed_initial,0),'closed',now()) RETURNING id INTO old_id;
     UPDATE reservations SET lesson_contract_id=old_id,lesson_unit_minutes=u.lesson_unit_minutes WHERE lower(email)=lower(u.email) AND lesson_contract_id IS NULL;
   ELSE
     UPDATE lesson_contracts SET status='closed',closed_at=now(),hours_goal=u.hours_goal,hours_completed_initial=coalesce(u.hours_completed_initial,0) WHERE id=old_id;
   END IF;
   INSERT INTO pack_purchase_orders(user_email,pack_id,pack_label,amount_cents,courses,lesson_unit_minutes,transmission,previous_contract,status,payment_reference,paid_at,activated_at)
   VALUES(lower(u.email),p_quote->>'new_pack',p_quote->>'pack_label',total,courses,45,p_quote->>'transmission',expected,'active','cash:'||request_id,now(),now()) RETURNING id INTO order_id;
   INSERT INTO lesson_contracts(user_email,pack_order_id,previous_contract_id,forfait,lesson_unit_minutes,hours_goal,hours_completed_initial,status,started_at)
   VALUES(lower(u.email),order_id,old_id,p_quote->>'new_pack',45,courses,0,'active',now()) RETURNING id INTO new_id;
   UPDATE pack_purchase_orders SET lesson_contract_id=new_id WHERE id=order_id;
 ELSE
   IF old_id IS NOT NULL THEN
     UPDATE lesson_contracts SET forfait=p_quote->>'new_pack',hours_goal=goal WHERE id=old_id AND status='active' AND lower(user_email)=lower(u.email);
     IF NOT FOUND THEN RAISE EXCEPTION 'STALE_PACK_CHANGE'; END IF;
   END IF;
 END IF;
 number:='FACT-CASH-'||replace(request_id::text,'-','');
 INSERT INTO invoices(id,invoice_number,user_email,student_name,amount,payment_method,description,forfait,hours_purchased,payment_date,lesson_unit_minutes,credit_issued_cents,
   invoice_kind,lesson_contract_id,pack_total_cents,pack_total_courses,prior_paid_cents,supersedes_invoice_ids,prior_payment_evidence,admin_operation_id)
 VALUES(inv_id,number,lower(u.email),trim(coalesce(u.prenom,'')||' '||coalesce(u.nom,'')),p_paid_cents/100.0,p_payment_method,
   p_quote->>'pack_label',p_quote->>'new_pack',CASE WHEN mode='renewal' THEN courses ELSE 0 END,now(),new_unit,credit,
   'pack_'||mode,new_id,total,courses,prior,archive_ids,CASE WHEN p_quote->>'prior_payment_source'='admin_declared' THEN 'Montant antérieur déclaré par administrateur : '||lower(p_actor) ELSE NULL END,request_id);
 INSERT INTO payments(id,amount_eur,currency,pack_id,pack_label,customer_email,user_email,amount,payment_method,payment_status,payment_id,user_name,hours_purchased,transmission_type,lesson_unit_minutes,metadata)
 VALUES(pay_id,p_paid_cents/100.0,'eur',p_quote->>'new_pack',p_quote->>'pack_label',lower(u.email),lower(u.email),p_paid_cents/100.0,p_payment_method,'paid','cash:'||request_id,
   trim(coalesce(u.prenom,'')||' '||coalesce(u.nom,'')),CASE WHEN mode='renewal' THEN courses ELSE 0 END,p_quote->>'transmission',new_unit,
   jsonb_build_object('source','admin_pack_'||mode,'invoice_number',number,'invoice_id',inv_id,'operation_id',request_id,'contract_id',new_id,'activation_status','active','receipt',trim(p_payment_reference),'prior_payment_source',p_quote->>'prior_payment_source','prior_payment_declared',p_quote->'prior_payment_declared'));
 UPDATE admin_pack_change_operations SET contract_id=new_id,applied=true WHERE id=request_id;
 IF credit>0 THEN PERFORM public.issue_student_driving_credit(request_id,lower(u.email),credit); END IF;
 UPDATE users SET forfait=p_quote->>'new_pack',hours_goal=goal,transmission_type=p_quote->>'transmission',active_lesson_contract_id=new_id,
   pack_amendment_id=CASE WHEN mode='amendment' THEN request_id ELSE NULL END,
   lesson_unit_minutes=new_unit,hours_completed_initial=CASE WHEN mode='renewal' THEN 0 ELSE u.hours_completed_initial END WHERE id=u.id RETURNING * INTO u;
 RETURN jsonb_build_object('ok',true,'duplicate',false,'mode',mode,'invoice_id',inv_id,'credit_issued_cents',credit,'contract_id',new_id,'student',jsonb_build_object('id',u.id,'email',u.email,'prenom',u.prenom,'nom',u.nom,'forfait',u.forfait,'hours_goal',u.hours_goal,'hours_completed_initial',u.hours_completed_initial,'lesson_unit_minutes',u.lesson_unit_minutes,'transmission_type',u.transmission_type,'active_lesson_contract_id',u.active_lesson_contract_id));
END $$;
REVOKE ALL ON FUNCTION public.admin_change_student_pack_atomic(text,jsonb,integer,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_change_student_pack_atomic(text,jsonb,integer,text,text) TO service_role;


CREATE OR REPLACE FUNCTION public.protect_existing_lesson_contract()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF (NEW.forfait,NEW.lesson_unit_minutes,NEW.active_lesson_contract_id) IS DISTINCT FROM
    (OLD.forfait,OLD.lesson_unit_minutes,OLD.active_lesson_contract_id) AND
    (coalesce(OLD.hours_completed_initial,0)>0 OR OLD.active_lesson_contract_id IS NOT NULL OR
     EXISTS(SELECT 1 FROM reservations WHERE lower(email)=lower(OLD.email)) OR EXISTS(SELECT 1 FROM sessions WHERE user_id=OLD.id)) THEN
   IF EXISTS(SELECT 1 FROM lesson_contracts c JOIN pack_purchase_orders o ON o.id=c.pack_order_id
      WHERE c.id=NEW.active_lesson_contract_id AND c.status='active' AND lower(c.user_email)=lower(OLD.email)
      AND c.forfait=NEW.forfait AND c.lesson_unit_minutes=NEW.lesson_unit_minutes AND o.status='active'
      AND c.previous_contract_id IN (SELECT id FROM lesson_contracts WHERE status='closed' AND lower(user_email)=lower(OLD.email))
      AND (o.previous_contract->>'active_lesson_contract_id')::uuid IS NOT DISTINCT FROM OLD.active_lesson_contract_id
      AND NEW.active_lesson_contract_id IS DISTINCT FROM OLD.active_lesson_contract_id) THEN RETURN NEW; END IF;
   IF NEW.forfait IS NOT DISTINCT FROM OLD.forfait AND NEW.active_lesson_contract_id IS NOT DISTINCT FROM OLD.active_lesson_contract_id
      AND EXISTS(SELECT 1 FROM lesson_contract_reconciliations a WHERE a.user_email=lower(OLD.email) AND a.created_at=now()
        AND a.before_state->>'lesson_unit_minutes' IS NOT DISTINCT FROM OLD.lesson_unit_minutes::text
        AND a.after_state->>'lesson_unit_minutes'=NEW.lesson_unit_minutes::text) THEN RETURN NEW; END IF;
   IF NEW.active_lesson_contract_id IS NOT DISTINCT FROM OLD.active_lesson_contract_id
      AND NEW.lesson_unit_minutes IS NOT DISTINCT FROM OLD.lesson_unit_minutes AND OLD.lesson_unit_minutes IN (45,120)
      AND NEW.hours_goal IS NOT DISTINCT FROM OLD.hours_goal AND NEW.hours_completed_initial IS NOT DISTINCT FROM OLD.hours_completed_initial
      AND NEW.transmission_type IS NOT DISTINCT FROM OLD.transmission_type
      AND EXISTS(SELECT 1 FROM admin_pack_change_operations a JOIN invoices i ON i.id=a.invoice_id JOIN payments p ON p.id=a.payment_id
        WHERE a.id=NEW.pack_amendment_id AND a.user_email=lower(OLD.email) AND a.applied AND a.created_at=now()
        AND a.contract_id IS NOT DISTINCT FROM OLD.active_lesson_contract_id AND a.quote->>'mode'='amendment'
        AND a.quote->>'version'='20261007-auto-balance' AND a.quote->>'balance_policy'='tier-only-v1'
        AND a.quote->'expected'->>'forfait'=OLD.forfait AND a.quote->>'new_pack'=NEW.forfait
        AND (a.quote->'expected'->>'active_lesson_contract_id')::uuid IS NOT DISTINCT FROM OLD.active_lesson_contract_id
        AND (a.quote->'expected'->>'hours_goal')::numeric=OLD.hours_goal AND (a.quote->>'new_goal')::numeric=OLD.hours_goal
        AND (a.quote->'expected'->>'hours_completed_initial')::numeric=coalesce(OLD.hours_completed_initial,0)
        AND (a.quote->'expected'->>'lesson_unit_minutes')::integer=OLD.lesson_unit_minutes
        AND (a.quote->>'new_lesson_unit_minutes')::integer=OLD.lesson_unit_minutes
        AND a.quote->'expected'->>'transmission_type' IS NOT DISTINCT FROM OLD.transmission_type
        AND a.quote->>'transmission' IS NOT DISTINCT FROM OLD.transmission_type
        AND (a.quote->>'courses')::integer=(a.quote->>'base_courses_before')::integer
        AND i.admin_operation_id=a.id AND i.invoice_kind='pack_amendment' AND i.lesson_contract_id IS NOT DISTINCT FROM a.contract_id
        AND lower(i.user_email)=lower(OLD.email) AND lower(p.user_email)=lower(OLD.email) AND i.forfait=NEW.forfait AND p.pack_id=NEW.forfait
        AND i.amount*100=a.paid_cents AND p.amount_eur*100=a.paid_cents AND p.payment_status='paid'
        AND a.paid_cents=(a.quote->>'amount_due_cents')::integer AND a.paid_cents>=0
        AND a.paid_cents=greatest((a.quote->>'total_cents')::integer-(a.quote->>'prior_paid_cents')::integer,0)
        AND i.credit_issued_cents=greatest((a.quote->>'prior_paid_cents')::integer-(a.quote->>'total_cents')::integer,0)
        AND i.credit_issued_cents=coalesce((a.quote->>'credit_issued_cents')::integer,0)
        AND a.quote->>'credit_policy'='account-driving-credit-v1'
        AND i.pack_total_cents=(a.quote->>'total_cents')::integer AND i.prior_paid_cents=(a.quote->>'prior_paid_cents')::integer
        AND i.payment_method=a.payment_method AND p.payment_method=a.payment_method
        AND p.payment_id='cash:'||a.id::text AND p.metadata->>'receipt'=a.payment_reference
        AND p.metadata->>'operation_id'=a.id::text AND p.metadata->>'source'='admin_pack_amendment') THEN RETURN NEW; END IF;
   RAISE EXCEPTION 'CONTRACT_RECONCILIATION_REQUIRED';
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.admin_pack_change_capabilities()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('automatic_balance',ready,'driving_credit',ready,'version','20261007-auto-balance')
 FROM (SELECT to_regprocedure('public.issue_student_driving_credit(uuid,text,integer)') IS NOT NULL
   AND to_regprocedure('public.student_driving_credit_balance(text)') IS NOT NULL
   AND to_regclass('public.student_driving_credit_entries') IS NOT NULL
   AND to_regclass('public.student_driving_credit_topup_orders') IS NOT NULL AS ready) readiness;
$$;
REVOKE ALL ON FUNCTION public.admin_pack_change_capabilities() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_pack_change_capabilities() TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
