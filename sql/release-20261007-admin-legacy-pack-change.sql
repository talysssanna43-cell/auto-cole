-- Explicit admin reconciliation for an ongoing, known legacy 120-minute contract.
-- No historical backfill; no automatic conversion or dated lessons are invented.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE OR REPLACE FUNCTION public.admin_change_student_pack_atomic(
 p_actor text,p_quote jsonb,p_paid_cents integer,p_payment_method text,p_payment_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE u users%ROWTYPE; usage jsonb; expected jsonb; op admin_pack_change_operations%ROWTYPE;
 request_id uuid; old_id uuid; new_id uuid; order_id uuid; inv_id uuid:=gen_random_uuid(); pay_id uuid:=gen_random_uuid();
 prior_ids uuid[]; archive_ids uuid[]; item jsonb; inv invoices%ROWTYPE; previous_cents integer:=0;
 total integer; prior integer; courses integer; goal integer; mode text; number text;
 legacy boolean:=false; reconciliation jsonb; completed_courses integer; extra_courses integer; purchased_courses integer;
BEGIN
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
   RETURN jsonb_build_object('ok',true,'duplicate',true,'invoice_id',op.invoice_id,'contract_id',op.contract_id,'student',jsonb_build_object('id',u.id,'email',u.email,'prenom',u.prenom,'nom',u.nom,'forfait',u.forfait,'hours_goal',u.hours_goal,'hours_completed_initial',u.hours_completed_initial,'lesson_unit_minutes',u.lesson_unit_minutes,'transmission_type',u.transmission_type,'active_lesson_contract_id',u.active_lesson_contract_id));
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
 IF (usage->>'invalid')::int>0 OR (usage->>'used')::numeric+coalesce(u.hours_completed_initial,0)>u.hours_goal THEN RAISE EXCEPTION 'CONTRACT_BALANCE_MISMATCH'; END IF;
 IF EXISTS(SELECT 1 FROM sessions WHERE user_id=u.id AND lesson_contract_id IS NOT DISTINCT FROM u.active_lesson_contract_id)
    THEN RAISE EXCEPTION 'SESSION_HISTORY_REQUIRES_REVIEW'; END IF;
 IF EXISTS(SELECT 1 FROM pack_purchase_orders WHERE user_email=lower(u.email)
    AND (status='paid_pending_review' OR (status='awaiting_payment' AND expires_at>now()))) THEN RAISE EXCEPTION 'PACK_CHECKOUT_ALREADY_OPEN'; END IF;
 mode:=CASE WHEN (usage->>'future')::int=0 AND (usage->>'used')::numeric+coalesce(u.hours_completed_initial,0)=u.hours_goal THEN 'renewal' ELSE 'amendment' END;
 IF mode IS DISTINCT FROM p_quote->>'mode' THEN RAISE EXCEPTION 'STALE_PACK_CHANGE'; END IF;
 legacy:=mode='amendment' AND u.lesson_unit_minutes=120;
 reconciliation:=p_quote->'legacy_reconciliation';
 IF legacy THEN
   IF reconciliation IS NULL OR reconciliation->'confirmed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'LEGACY_FORMAT_REQUIRES_REVIEW'; END IF;
   IF (usage->>'future')::int<>0 THEN RAISE EXCEPTION 'LEGACY_FUTURE_BOOKINGS_REQUIRE_REVIEW'; END IF;
   IF jsonb_typeof(reconciliation->'completed_courses') IS DISTINCT FROM 'number'
      OR jsonb_typeof(reconciliation->'extra_courses') IS DISTINCT FROM 'number'
      OR (reconciliation->>'completed_courses')::numeric<0
      OR (reconciliation->>'completed_courses')::numeric<>trunc((reconciliation->>'completed_courses')::numeric)
      OR (reconciliation->>'extra_courses')::numeric<0 OR (reconciliation->>'extra_courses')::numeric>1000
      OR (reconciliation->>'extra_courses')::numeric<>trunc((reconciliation->>'extra_courses')::numeric)
      OR length(trim(coalesce(reconciliation->>'evidence','')))<30
      OR length(reconciliation->>'evidence')>4000
      OR (reconciliation->>'previous_completed_units')::numeric IS DISTINCT FROM (usage->>'used')::numeric+coalesce(u.hours_completed_initial,0)
      THEN RAISE EXCEPTION 'INVALID_LEGACY_RECONCILIATION'; END IF;
   completed_courses:=(reconciliation->>'completed_courses')::integer;
   extra_courses:=(reconciliation->>'extra_courses')::integer;
   IF (p_quote->>'extra_courses')::integer IS DISTINCT FROM extra_courses THEN RAISE EXCEPTION 'INVALID_LEGACY_RECONCILIATION'; END IF;
   IF u.active_lesson_contract_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM lesson_contracts c
       WHERE c.id=u.active_lesson_contract_id AND c.forfait=u.forfait AND c.lesson_unit_minutes=120
       AND c.hours_goal=u.hours_goal AND c.hours_completed_initial=coalesce(u.hours_completed_initial,0)) THEN RAISE EXCEPTION 'STALE_PACK_CHANGE'; END IF;
 ELSIF reconciliation IS NOT NULL AND reconciliation<>'null'::jsonb THEN RAISE EXCEPTION 'INVALID_LEGACY_RECONCILIATION'; END IF;
 total:=(p_quote->>'total_cents')::integer; prior:=(p_quote->>'prior_paid_cents')::integer;
 courses:=(p_quote->>'courses')::integer; goal:=(p_quote->>'new_goal')::integer;
 IF total IS NULL OR total<=0 OR prior IS NULL OR prior<0 OR prior>total OR courses IS NULL OR courses<=0
    OR goal IS NULL OR goal<courses OR coalesce(p_quote->>'new_pack','')='' OR p_quote->>'transmission' NOT IN ('auto','manual')
    OR p_paid_cents IS DISTINCT FROM total-prior OR p_paid_cents IS DISTINCT FROM (p_quote->>'amount_due_cents')::integer
    THEN RAISE EXCEPTION 'INVALID_PRIOR_PAYMENT'; END IF;
 IF mode='renewal' AND (prior<>0 OR goal<>courses) THEN RAISE EXCEPTION 'INVALID_PRIOR_PAYMENT'; END IF;
 IF mode='amendment' THEN
   IF u.forfait=p_quote->>'new_pack' THEN RAISE EXCEPTION 'PACK_UNCHANGED'; END IF;
   IF legacy THEN
     IF goal<>courses+extra_courses OR goal<completed_courses THEN RAISE EXCEPTION 'PACK_TOO_SMALL'; END IF;
   ELSIF goal<>courses+u.hours_goal-(p_quote->>'base_courses_before')::int
      OR goal<(usage->>'used')::numeric+coalesce(u.hours_completed_initial,0) THEN RAISE EXCEPTION 'PACK_TOO_SMALL'; END IF;
   IF (usage->>'future')::int>0 AND u.transmission_type IS DISTINCT FROM p_quote->>'transmission' THEN RAISE EXCEPTION 'FUTURE_TRANSMISSION_REQUIRES_REVIEW'; END IF;
 END IF;
 SELECT coalesce(array_agg(value::uuid),'{}') INTO prior_ids FROM jsonb_array_elements_text(p_quote->'prior_invoice_ids');
 SELECT coalesce(array_agg(value::uuid),'{}') INTO archive_ids FROM jsonb_array_elements_text(p_quote->'supersedes_invoice_ids');
 IF mode='renewal' AND cardinality(prior_ids)>0 THEN RAISE EXCEPTION 'INVALID_PRIOR_INVOICES'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_quote->'invoice_snapshot') LOOP
   SELECT * INTO inv FROM invoices WHERE id=(item->>'id')::uuid AND lower(user_email)=lower(u.email) FOR UPDATE;
   IF NOT FOUND OR inv.id<>ALL(archive_ids) OR inv.forfait IS DISTINCT FROM u.forfait OR inv.amount IS DISTINCT FROM (item->>'amount')::numeric
      OR inv.pack_total_cents IS DISTINCT FROM (item->>'pack_total_cents')::integer
      OR EXISTS(SELECT 1 FROM invoices WHERE inv.id=ANY(supersedes_invoice_ids)) THEN RAISE EXCEPTION 'STALE_PACK_CHANGE'; END IF;
   IF inv.id=ANY(prior_ids) THEN previous_cents:=previous_cents+coalesce(inv.pack_total_cents,round(inv.amount*100)::integer); END IF;
 END LOOP;
 IF jsonb_array_length(p_quote->'invoice_snapshot')<>cardinality(archive_ids) OR NOT prior_ids<@archive_ids
    OR (mode='renewal' AND cardinality(archive_ids)>0) THEN RAISE EXCEPTION 'INVALID_PRIOR_INVOICES'; END IF;
 IF mode='amendment' THEN
   IF cardinality(prior_ids)>0 AND previous_cents<>prior THEN RAISE EXCEPTION 'PRIOR_PAYMENT_MISMATCH'; END IF;
   IF cardinality(prior_ids)=0 AND length(trim(coalesce(p_quote->>'prior_payment_evidence','')))<15 THEN RAISE EXCEPTION 'PRIOR_PAYMENT_EVIDENCE_REQUIRED'; END IF;
 END IF;
 INSERT INTO admin_pack_change_operations(id,user_email,actor_email,quote,paid_cents,payment_method,payment_reference,invoice_id,payment_id)
 VALUES(request_id,lower(u.email),lower(p_actor),p_quote,p_paid_cents,p_payment_method,trim(p_payment_reference),inv_id,pay_id);
 old_id:=u.active_lesson_contract_id; new_id:=old_id;
 IF mode='renewal' OR legacy THEN
   IF old_id IS NULL THEN
     INSERT INTO lesson_contracts(user_email,forfait,lesson_unit_minutes,hours_goal,hours_completed_initial,status,closed_at)
     VALUES(lower(u.email),u.forfait,u.lesson_unit_minutes,u.hours_goal,coalesce(u.hours_completed_initial,0),'closed',now()) RETURNING id INTO old_id;
     IF legacy THEN
       UPDATE reservations SET lesson_contract_id=old_id WHERE lower(email)=lower(u.email) AND lesson_contract_id IS NULL;
     ELSE
       UPDATE reservations SET lesson_contract_id=old_id,lesson_unit_minutes=u.lesson_unit_minutes WHERE lower(email)=lower(u.email) AND lesson_contract_id IS NULL;
     END IF;
   ELSE
     UPDATE lesson_contracts SET status='closed',closed_at=now(),hours_goal=u.hours_goal,hours_completed_initial=coalesce(u.hours_completed_initial,0) WHERE id=old_id;
   END IF;
   IF legacy THEN
     INSERT INTO lesson_contracts(user_email,previous_contract_id,forfait,lesson_unit_minutes,hours_goal,hours_completed_initial,status,started_at)
     VALUES(lower(u.email),old_id,p_quote->>'new_pack',45,goal,completed_courses,'active',now()) RETURNING id INTO new_id;
   ELSE
   INSERT INTO pack_purchase_orders(user_email,pack_id,pack_label,amount_cents,courses,lesson_unit_minutes,transmission,previous_contract,status,payment_reference,paid_at,activated_at)
   VALUES(lower(u.email),p_quote->>'new_pack',p_quote->>'pack_label',total,courses,45,p_quote->>'transmission',expected,'active','cash:'||request_id,now(),now()) RETURNING id INTO order_id;
   INSERT INTO lesson_contracts(user_email,pack_order_id,previous_contract_id,forfait,lesson_unit_minutes,hours_goal,hours_completed_initial,status,started_at)
   VALUES(lower(u.email),order_id,old_id,p_quote->>'new_pack',45,courses,0,'active',now()) RETURNING id INTO new_id;
   UPDATE pack_purchase_orders SET lesson_contract_id=new_id WHERE id=order_id;
   END IF;
 ELSE
   IF old_id IS NOT NULL THEN
     UPDATE lesson_contracts SET forfait=p_quote->>'new_pack',hours_goal=goal WHERE id=old_id AND status='active' AND lower(user_email)=lower(u.email);
     IF NOT FOUND THEN RAISE EXCEPTION 'STALE_PACK_CHANGE'; END IF;
   END IF;
 END IF;
 purchased_courses:=CASE WHEN legacy THEN greatest(goal-completed_courses,0) WHEN mode='renewal' THEN courses ELSE greatest(courses-(p_quote->>'base_courses_before')::int,0) END;
 number:='FACT-CASH-'||replace(request_id::text,'-','');
 INSERT INTO invoices(id,invoice_number,user_email,student_name,amount,payment_method,description,forfait,hours_purchased,payment_date,
   invoice_kind,lesson_contract_id,pack_total_cents,pack_total_courses,prior_paid_cents,supersedes_invoice_ids,prior_payment_evidence,admin_operation_id)
 VALUES(inv_id,number,lower(u.email),trim(coalesce(u.prenom,'')||' '||coalesce(u.nom,'')),p_paid_cents/100.0,p_payment_method,
   p_quote->>'pack_label',p_quote->>'new_pack',purchased_courses,now(),
   'pack_'||mode,new_id,total,courses,prior,archive_ids,p_quote->>'prior_payment_evidence',request_id);
 INSERT INTO payments(id,amount_eur,currency,pack_id,pack_label,customer_email,user_email,amount,payment_method,payment_status,payment_id,user_name,hours_purchased,transmission_type,lesson_unit_minutes,metadata)
 VALUES(pay_id,p_paid_cents/100.0,'eur',p_quote->>'new_pack',p_quote->>'pack_label',lower(u.email),lower(u.email),p_paid_cents/100.0,p_payment_method,'paid','cash:'||request_id,
   trim(coalesce(u.prenom,'')||' '||coalesce(u.nom,'')),purchased_courses,p_quote->>'transmission',45,
   jsonb_build_object('source','admin_pack_'||mode,'invoice_number',number,'invoice_id',inv_id,'operation_id',request_id,'contract_id',new_id,'activation_status','active','receipt',trim(p_payment_reference)));
 UPDATE admin_pack_change_operations SET contract_id=new_id,applied=true WHERE id=request_id;
 UPDATE users SET forfait=p_quote->>'new_pack',hours_goal=goal,transmission_type=p_quote->>'transmission',active_lesson_contract_id=new_id,
   pack_amendment_id=CASE WHEN mode='amendment' THEN request_id ELSE NULL END,
   lesson_unit_minutes=45,hours_completed_initial=CASE WHEN legacy THEN completed_courses WHEN mode='renewal' THEN 0 ELSE coalesce(u.hours_completed_initial,0) END WHERE id=u.id RETURNING * INTO u;
 RETURN jsonb_build_object('ok',true,'duplicate',false,'mode',mode,'invoice_id',inv_id,'contract_id',new_id,'student',jsonb_build_object('id',u.id,'email',u.email,'prenom',u.prenom,'nom',u.nom,'forfait',u.forfait,'hours_goal',u.hours_goal,'hours_completed_initial',u.hours_completed_initial,'lesson_unit_minutes',u.lesson_unit_minutes,'transmission_type',u.transmission_type,'active_lesson_contract_id',u.active_lesson_contract_id));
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
   IF NEW.active_lesson_contract_id IS NOT DISTINCT FROM OLD.active_lesson_contract_id AND NEW.lesson_unit_minutes=45 AND OLD.lesson_unit_minutes=45
      AND NEW.hours_completed_initial IS NOT DISTINCT FROM OLD.hours_completed_initial
      AND EXISTS(SELECT 1 FROM admin_pack_change_operations a JOIN invoices i ON i.id=a.invoice_id JOIN payments p ON p.id=a.payment_id
        WHERE a.user_email=lower(OLD.email) AND a.applied AND a.created_at=now() AND a.quote->>'mode'='amendment'
        AND a.quote->'expected'->>'forfait'=OLD.forfait AND a.quote->>'new_pack'=NEW.forfait
        AND (a.quote->'expected'->>'active_lesson_contract_id')::uuid IS NOT DISTINCT FROM OLD.active_lesson_contract_id
        AND (a.quote->'expected'->>'hours_goal')::integer=OLD.hours_goal AND (a.quote->>'new_goal')::integer=NEW.hours_goal
        AND i.admin_operation_id=a.id AND i.amount*100=a.paid_cents AND p.amount_eur*100=a.paid_cents
        AND p.metadata->>'operation_id'=a.id::text) THEN RETURN NEW; END IF;
   -- An ongoing legacy amendment is a replacement backed by a confirmed cash receipt,
   -- not a new full-price purchase. Its closed archive retains the original hours.
   IF OLD.lesson_unit_minutes=120 AND NEW.lesson_unit_minutes=45
      AND NEW.active_lesson_contract_id IS DISTINCT FROM OLD.active_lesson_contract_id
      AND EXISTS(SELECT 1 FROM admin_pack_change_operations a
        JOIN invoices i ON i.id=a.invoice_id JOIN payments p ON p.id=a.payment_id
        JOIN lesson_contracts c ON c.id=a.contract_id JOIN lesson_contracts old_c ON old_c.id=c.previous_contract_id
        WHERE a.id=NEW.pack_amendment_id AND a.user_email=lower(OLD.email) AND a.applied AND a.created_at=now()
        AND a.quote->>'mode'='amendment' AND a.quote->'legacy_reconciliation'->'confirmed'='true'::jsonb
        AND a.quote->'expected'->>'forfait'=OLD.forfait
        AND (a.quote->'expected'->>'lesson_unit_minutes')::integer=120
        AND (a.quote->'expected'->>'hours_goal')::numeric=OLD.hours_goal
        AND (a.quote->'expected'->>'hours_completed_initial')::numeric=coalesce(OLD.hours_completed_initial,0)
        AND a.quote->'expected'->>'transmission_type' IS NOT DISTINCT FROM OLD.transmission_type
        AND (a.quote->'expected'->>'active_lesson_contract_id')::uuid IS NOT DISTINCT FROM OLD.active_lesson_contract_id
        AND (a.quote->'expected'->>'future')::integer=0 AND (a.quote->'expected'->>'invalid')::integer=0
        AND (a.quote->'legacy_reconciliation'->>'previous_completed_units')::numeric=
            (a.quote->'expected'->>'used')::numeric+coalesce(OLD.hours_completed_initial,0)
        AND length(trim(a.quote->'legacy_reconciliation'->>'evidence'))>=30
        AND c.id=NEW.active_lesson_contract_id AND c.status='active' AND c.pack_order_id IS NULL
        AND lower(c.user_email)=lower(OLD.email) AND c.forfait=NEW.forfait AND a.quote->>'new_pack'=NEW.forfait
        AND c.lesson_unit_minutes=45 AND c.hours_goal=NEW.hours_goal AND (a.quote->>'new_goal')::integer=NEW.hours_goal
        AND c.hours_completed_initial=NEW.hours_completed_initial
        AND (a.quote->'legacy_reconciliation'->>'completed_courses')::integer=NEW.hours_completed_initial
        AND (a.quote->>'courses')::integer+(a.quote->'legacy_reconciliation'->>'extra_courses')::integer=NEW.hours_goal
        AND a.quote->>'transmission'=NEW.transmission_type
        AND old_c.status='closed' AND lower(old_c.user_email)=lower(OLD.email) AND old_c.forfait=OLD.forfait
        AND old_c.lesson_unit_minutes=120 AND old_c.hours_goal=OLD.hours_goal
        AND old_c.hours_completed_initial=coalesce(OLD.hours_completed_initial,0)
        AND (OLD.active_lesson_contract_id IS NULL OR old_c.id=OLD.active_lesson_contract_id)
        AND i.admin_operation_id=a.id AND i.invoice_kind='pack_amendment' AND i.lesson_contract_id=c.id
        AND lower(i.user_email)=lower(OLD.email) AND lower(p.user_email)=lower(OLD.email)
        AND i.forfait=NEW.forfait AND p.pack_id=NEW.forfait AND p.payment_status='paid'
        AND i.payment_method=a.payment_method AND p.payment_method=a.payment_method
        AND p.payment_id='cash:'||a.id::text AND p.metadata->>'receipt'=a.payment_reference
        AND i.amount*100=a.paid_cents AND p.amount_eur*100=a.paid_cents
        AND a.paid_cents=(a.quote->>'amount_due_cents')::integer
        AND a.paid_cents=(a.quote->>'total_cents')::integer-(a.quote->>'prior_paid_cents')::integer
        AND i.pack_total_cents=(a.quote->>'total_cents')::integer AND i.prior_paid_cents=(a.quote->>'prior_paid_cents')::integer
        AND p.metadata->>'operation_id'=a.id::text AND p.metadata->>'source'='admin_pack_amendment') THEN RETURN NEW; END IF;
   RAISE EXCEPTION 'CONTRACT_RECONCILIATION_REQUIRED';
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.admin_pack_change_capabilities()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('legacy_amendment',true,'version','20261007');
$$;
REVOKE ALL ON FUNCTION public.admin_pack_change_capabilities() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_pack_change_capabilities() TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
