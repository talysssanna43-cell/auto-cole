-- Payment options for eligible student renewals. Apply after pack-renewal-carryover.
BEGIN;
SET LOCAL lock_timeout='5s';

ALTER TABLE public.pack_purchase_orders
    ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT 'stripe_checkout'
        CHECK (payment_method IN ('stripe_checkout','stripe_card_installment','paypal')),
    ADD COLUMN IF NOT EXISTS provider_order_id text UNIQUE;

CREATE OR REPLACE FUNCTION public.prepare_pack_purchase(p_email text,p_pack_id text,p_pack_label text,
 p_amount_cents integer,p_courses integer,p_transmission text,p_payment_method text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE u users%ROWTYPE; o pack_purchase_orders%ROWTYPE; eligibility jsonb;
BEGIN
 IF p_payment_method IS NULL OR p_payment_method NOT IN ('stripe_checkout','stripe_card_installment','paypal')
   OR p_pack_id NOT LIKE 'tarif-%' OR p_amount_cents IS NULL OR p_amount_cents<=0 OR p_courses IS NULL OR p_courses<=0
   OR p_transmission IS NULL OR p_transmission NOT IN ('auto','manual') THEN RAISE EXCEPTION 'INVALID_PACK_ORDER'; END IF;
 PERFORM pg_advisory_xact_lock(20260908,1);
 SELECT * INTO STRICT u FROM users WHERE lower(email)=lower(trim(p_email)) FOR UPDATE;
 eligibility:=check_pack_purchase_eligibility(u.email);
 IF NOT (eligibility->>'ready')::boolean THEN RAISE EXCEPTION 'PACK_RENEWAL_NOT_READY'; END IF;
 IF (eligibility->>'carried_courses')::integer>0 AND u.transmission_type IS DISTINCT FROM p_transmission THEN
   RAISE EXCEPTION 'CARRYOVER_TRANSMISSION_REQUIRES_REVIEW'; END IF;
 IF EXISTS(SELECT 1 FROM pack_purchase_orders WHERE user_email=lower(u.email) AND status='paid_pending_review') THEN
   RAISE EXCEPTION 'PAID_PACK_AWAITING_REVIEW'; END IF;
 SELECT * INTO o FROM pack_purchase_orders WHERE user_email=lower(u.email) AND pack_id=p_pack_id
   AND payment_method=p_payment_method AND amount_cents=p_amount_cents AND courses=p_courses AND transmission=p_transmission
   AND status='awaiting_payment' AND expires_at>now()+interval '31 minutes' ORDER BY created_at DESC LIMIT 1;
 IF o.id IS NULL THEN
   IF EXISTS(SELECT 1 FROM pack_purchase_orders WHERE user_email=lower(u.email) AND status='awaiting_payment' AND expires_at>now()) THEN
     RAISE EXCEPTION 'PACK_CHECKOUT_ALREADY_OPEN'; END IF;
   INSERT INTO pack_purchase_orders(user_email,pack_id,pack_label,amount_cents,courses,transmission,previous_contract,carried_courses,payment_method)
   VALUES(lower(u.email),p_pack_id,p_pack_label,p_amount_cents,p_courses,p_transmission,
     jsonb_build_object('user_id',u.id,'forfait',u.forfait,'hours_goal',u.hours_goal,'hours_completed_initial',u.hours_completed_initial,
       'lesson_unit_minutes',u.lesson_unit_minutes,'transmission_type',u.transmission_type,'active_lesson_contract_id',u.active_lesson_contract_id),
     (eligibility->>'carried_courses')::integer,p_payment_method) RETURNING * INTO o;
 END IF;
 RETURN jsonb_build_object('id',o.id,'pack_label',o.pack_label,'amount_cents',o.amount_cents,'expires_at',o.expires_at,'provider_order_id',o.provider_order_id,
   'carried_courses',(eligibility->>'carried_courses')::integer);
END $$;
REVOKE ALL ON FUNCTION public.prepare_pack_purchase(text,text,text,integer,integer,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_pack_purchase(text,text,text,integer,integer,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.prepare_pack_purchase(p_email text,p_pack_id text,p_pack_label text,
 p_amount_cents integer,p_courses integer,p_transmission text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT public.prepare_pack_purchase(p_email,p_pack_id,p_pack_label,p_amount_cents,p_courses,p_transmission,'stripe_checkout');
$$;

CREATE OR REPLACE FUNCTION public.bind_pack_paypal_order(p_order_id uuid,p_email text,p_provider_order_id text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF coalesce(p_provider_order_id,'') !~ '^[A-Z0-9]{10,25}$' THEN RETURN false; END IF;
 UPDATE pack_purchase_orders SET provider_order_id=p_provider_order_id
 WHERE id=p_order_id AND user_email=lower(trim(p_email)) AND payment_method='paypal' AND status='awaiting_payment'
   AND expires_at>now() AND (provider_order_id IS NULL OR provider_order_id=p_provider_order_id);
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.bind_pack_paypal_order(uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.bind_pack_paypal_order(uuid,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.record_paid_pack_purchase(p_order_id uuid, p_email text,
    p_payment_reference text, p_event_id text, p_amount_cents integer, p_currency text, p_stripe_customer text, p_stripe_payment_method text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE o pack_purchase_orders%ROWTYPE; v_name text; v_ticket uuid; expected_cents integer;
BEGIN
    SELECT * INTO STRICT o FROM pack_purchase_orders WHERE id = p_order_id FOR UPDATE;
    expected_cents := CASE WHEN o.payment_method='stripe_card_installment' THEN (o.amount_cents+1)/2 ELSE o.amount_cents END;
    IF lower(trim(p_email)) IS DISTINCT FROM o.user_email OR p_amount_cents IS DISTINCT FROM expected_cents
        OR p_currency IS DISTINCT FROM 'eur' OR p_payment_reference IS NULL
        OR (o.payment_method='paypal' AND (o.provider_order_id IS NULL OR p_payment_reference !~ '^paypal_[A-Z0-9]{10,25}$'))
        OR (o.payment_method<>'paypal' AND p_payment_reference !~ '^pi_[a-zA-Z0-9]+$')
        OR (o.payment_method='stripe_card_installment' AND
            (coalesce(p_stripe_customer,'') !~ '^cus_[a-zA-Z0-9]+$' OR coalesce(p_stripe_payment_method,'') !~ '^pm_[a-zA-Z0-9]+$')) THEN
        RAISE EXCEPTION 'PACK_PAYMENT_MISMATCH';
    END IF;
    IF o.status IN ('paid_pending_review','active') THEN
        IF o.payment_reference IS DISTINCT FROM p_payment_reference THEN RAISE EXCEPTION 'PACK_ALREADY_PAID'; END IF;
        RETURN jsonb_build_object('ok', true, 'duplicate', true, 'activation_status', CASE WHEN o.status='active' THEN 'active' ELSE 'pending_review' END, 'order_id', o.id);
    END IF;
    SELECT concat_ws(' ', prenom, nom) INTO STRICT v_name FROM users WHERE lower(email) = o.user_email;
    INSERT INTO stripe_payment_ledger(event_id, payment_reference, user_email, amount, source, hours_credited)
    VALUES(p_event_id, p_payment_reference, o.user_email, p_amount_cents / 100.0, 'pack_purchase', 0);
    INSERT INTO payments(user_email, customer_email, user_name, amount, amount_eur, currency,
        payment_method, payment_status, payment_id, stripe_payment_intent_id, pack_id, pack_label,
        hours_purchased, transmission_type, lesson_unit_minutes, metadata)
    VALUES(o.user_email, o.user_email, v_name, p_amount_cents / 100.0, p_amount_cents / 100.0, 'eur',
        o.payment_method, 'completed', p_payment_reference, p_payment_reference, o.pack_id, o.pack_label,
        o.courses, o.transmission, 45, jsonb_build_object('source', 'pack_purchase', 'order_id', o.id, 'activation_status', 'pending_review') ||
        CASE WHEN o.payment_method='stripe_card_installment' THEN jsonb_build_object('installment_number',1,'installments_count',2,
          'installment_plan_reference',p_payment_reference) ELSE '{}'::jsonb END);
    INSERT INTO invoices(invoice_number, user_email, student_name, amount, payment_method, description,
        forfait, hours_purchased, payment_date, stripe_payment_intent_id, lesson_unit_minutes, contract_review_required)
    VALUES('FACT-PACK-' || replace(o.id::text, '-', ''), o.user_email, v_name, p_amount_cents / 100.0,
        o.payment_method, o.pack_label || ' - nouveau pack, activation en attente de validation du releve',
        o.pack_id, o.courses, now(), p_payment_reference, 45, true);
    INSERT INTO support_tickets(user_email, user_name, category, subject, message, metadata, source_reference, status, updated_at)
    VALUES(o.user_email, v_name, 'pack_change', 'Nouveau pack paye - releve a valider',
        'Paiement confirme. Nouveau pack distinct de l''ancien contrat. Rapprocher le releve avant activation : aucun solde, cours ou forfait existant n''a ete modifie.',
        jsonb_build_object('order_id', o.id, 'from_pack', o.previous_contract->>'forfait', 'to_pack', o.pack_id,
            'payment_status', 'paid', 'activation_status', 'pending_review', 'amount_paid', p_amount_cents / 100.0,
            'payment_reference', p_payment_reference), 'pack-purchase:' || o.id::text, 'pending', now()) RETURNING id INTO v_ticket;
    IF o.payment_method='stripe_card_installment' THEN
        INSERT INTO installment_plans(initial_payment_intent_id,user_email,stripe_customer_id,stripe_payment_method_id,
            pack_id,pack_label,transmission_type,hours_purchased,total_amount_cents,installment_count,
            installment_amounts_cents,paid_installments,next_charge_at,status,consent_at)
        VALUES(p_payment_reference,o.user_email,p_stripe_customer,p_stripe_payment_method,o.pack_id,o.pack_label,
            o.transmission,o.courses,o.amount_cents,2,jsonb_build_array(p_amount_cents,o.amount_cents-p_amount_cents),
            1,((now() AT TIME ZONE 'UTC')+interval '1 month') AT TIME ZONE 'UTC','active',o.created_at);
    END IF;
    UPDATE pack_purchase_orders SET status = 'paid_pending_review', payment_reference = p_payment_reference, paid_at = now() WHERE id = o.id;
    RETURN jsonb_build_object('ok', true, 'duplicate', false, 'activation_status', 'pending_review', 'order_id', o.id, 'request_id', v_ticket);
END;
$$;
REVOKE ALL ON FUNCTION public.record_paid_pack_purchase(uuid,text,text,text,integer,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_paid_pack_purchase(uuid,text,text,text,integer,text,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.record_paid_pack_purchase(p_order_id uuid,p_email text,
 p_payment_reference text,p_event_id text,p_amount_cents integer,p_currency text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT public.record_paid_pack_purchase(p_order_id,p_email,p_payment_reference,p_event_id,p_amount_cents,p_currency,NULL,NULL);
$$;

CREATE OR REPLACE FUNCTION public.activate_paid_pack_purchase(p_order_id uuid,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE u users%ROWTYPE; o pack_purchase_orders%ROWTYPE; eligibility jsonb; old_id uuid; new_id uuid; carry integer; ids uuid[];
BEGIN
 PERFORM pg_advisory_xact_lock(20260908,1);
 SELECT * INTO STRICT u FROM users WHERE lower(email)=lower(trim(p_email)) FOR UPDATE;
 SELECT * INTO STRICT o FROM pack_purchase_orders WHERE id=p_order_id AND user_email=lower(u.email) FOR UPDATE;
 IF o.status='active' THEN RETURN jsonb_build_object('ok',true,'duplicate',true,'activation_status','active','order_id',o.id,
   'contract_id',o.lesson_contract_id,'carried_courses',o.carried_courses); END IF;
 IF o.status<>'paid_pending_review' OR NOT EXISTS(SELECT 1 FROM stripe_payment_ledger l WHERE l.payment_reference=o.payment_reference
   AND lower(l.user_email)=lower(u.email) AND l.source='pack_purchase' AND l.amount*100=CASE WHEN o.payment_method='stripe_card_installment' THEN (o.amount_cents+1)/2 ELSE o.amount_cents END) THEN
   RAISE EXCEPTION 'VERIFIED_PAYMENT_REQUIRED'; END IF;
 IF (o.previous_contract->>'active_lesson_contract_id')::uuid IS DISTINCT FROM u.active_lesson_contract_id
   OR o.previous_contract->>'forfait' IS DISTINCT FROM u.forfait
   OR (o.previous_contract->>'lesson_unit_minutes')::integer IS DISTINCT FROM u.lesson_unit_minutes
   OR o.previous_contract->>'transmission_type' IS DISTINCT FROM u.transmission_type THEN
   RETURN jsonb_build_object('ok',true,'activation_status','pending_review','reason','STALE_CONTRACT'); END IF;
 eligibility:=check_pack_purchase_eligibility(u.email);
 IF NOT (eligibility->>'ready')::boolean THEN RETURN jsonb_build_object('ok',true,'activation_status','pending_review','reason',eligibility->>'reason'); END IF;
 carry:=(eligibility->>'carried_courses')::integer;
 IF carry>0 AND u.transmission_type IS DISTINCT FROM o.transmission THEN
   RETURN jsonb_build_object('ok',true,'activation_status','pending_review','reason','CARRYOVER_TRANSMISSION_REQUIRES_REVIEW'); END IF;
 old_id:=u.active_lesson_contract_id;
 IF old_id IS NULL THEN
   INSERT INTO lesson_contracts(user_email,forfait,lesson_unit_minutes,hours_goal,hours_completed_initial,status,closed_at)
   VALUES(lower(u.email),u.forfait,u.lesson_unit_minutes,u.hours_goal,coalesce(u.hours_completed_initial,0),'closed',now()) RETURNING id INTO old_id;
   UPDATE reservations SET lesson_contract_id=old_id,lesson_unit_minutes=u.lesson_unit_minutes
   WHERE lower(email)=lower(u.email) AND lesson_contract_id IS NULL;
 ELSE
   UPDATE lesson_contracts SET status='closed',closed_at=now(),hours_goal=u.hours_goal,hours_completed_initial=coalesce(u.hours_completed_initial,0)
   WHERE id=old_id AND lower(user_email)=lower(u.email) AND status='active';
   IF NOT FOUND THEN RAISE EXCEPTION 'STALE_CONTRACT'; END IF;
 END IF;
 INSERT INTO lesson_contracts(user_email,pack_order_id,previous_contract_id,forfait,lesson_unit_minutes,hours_goal,hours_completed_initial,status,started_at)
 VALUES(lower(u.email),o.id,old_id,o.pack_id,45,o.courses+carry,0,'active',now()) RETURNING id INTO new_id;
 IF carry>0 THEN
   SELECT coalesce(array_agg(r.id),'{}') INTO ids FROM reservations r JOIN slots s ON s.id=r.slot_id
   WHERE lower(r.email)=lower(u.email) AND r.lesson_contract_id=old_id AND s.end_at>now()
     AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed');
   INSERT INTO pack_course_carryovers(order_id,from_contract_id,to_contract_id,courses,previous_goal,completed_before,reservation_ids)
   VALUES(o.id,old_id,new_id,carry,u.hours_goal,u.hours_goal-carry,ids);
   -- Only future/ongoing carried reservations change contract; ended lessons keep their archive.
   UPDATE reservations SET lesson_contract_id=new_id WHERE id=ANY(ids);
 END IF;
 UPDATE pack_purchase_orders SET status='active',activated_at=now(),lesson_contract_id=new_id,carried_courses=carry WHERE id=o.id;
 UPDATE users SET active_lesson_contract_id=new_id,forfait=o.pack_id,lesson_unit_minutes=45,transmission_type=o.transmission,
   hours_goal=o.courses+carry,hours_completed_initial=0,pack_amendment_id=NULL WHERE id=u.id;
 UPDATE payments SET metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('activation_status','active','contract_id',new_id,'carried_courses',carry)
   WHERE stripe_payment_intent_id=o.payment_reference;
 UPDATE invoices SET description=o.pack_label||CASE WHEN o.payment_method='stripe_card_installment' THEN ' - échéance 1/2, nouveau contrat actif' ELSE ' - nouveau contrat actif' END,contract_review_required=false,lesson_contract_id=new_id,
   invoice_kind='pack_renewal',pack_total_cents=o.amount_cents,pack_total_courses=o.courses,prior_paid_cents=0
   WHERE stripe_payment_intent_id=o.payment_reference;
 UPDATE support_tickets SET status='resolved',responded_at=now(),updated_at=now(),
   metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('activation_status','active','contract_id',new_id,'carried_courses',carry)
   WHERE source_reference='pack-purchase:'||o.id::text AND responded_at IS NULL;
 RETURN jsonb_build_object('ok',true,'duplicate',false,'activation_status','active','order_id',o.id,'contract_id',new_id,
   'carried_courses',carry,'available_course_total',o.courses+carry);
END $$;
REVOKE ALL ON FUNCTION public.activate_paid_pack_purchase(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.activate_paid_pack_purchase(uuid,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
