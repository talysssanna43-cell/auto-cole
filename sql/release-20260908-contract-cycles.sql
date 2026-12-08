-- Apply after pack-purchases and booking migrations. No global data backfill.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE IF NOT EXISTS public.lesson_contracts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_email text NOT NULL,
 pack_order_id uuid UNIQUE REFERENCES pack_purchase_orders(id), previous_contract_id uuid REFERENCES lesson_contracts(id),
 forfait text NOT NULL, lesson_unit_minutes integer NOT NULL CHECK(lesson_unit_minutes IN (45,120)),
 hours_goal numeric NOT NULL, hours_completed_initial numeric NOT NULL,
 status text NOT NULL CHECK(status IN ('active','closed')), started_at timestamptz, closed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_lesson_contract ON lesson_contracts(lower(user_email)) WHERE status='active';
ALTER TABLE users ADD COLUMN IF NOT EXISTS active_lesson_contract_id uuid REFERENCES lesson_contracts(id);
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS lesson_contract_id uuid REFERENCES lesson_contracts(id);
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS lesson_unit_minutes integer;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS lesson_contract_id uuid REFERENCES lesson_contracts(id);
CREATE INDEX IF NOT EXISTS reservation_contract_balance ON reservations(lower(email), lesson_contract_id);
ALTER TABLE pack_purchase_orders ADD COLUMN IF NOT EXISTS activated_at timestamptz;
ALTER TABLE pack_purchase_orders ADD COLUMN IF NOT EXISTS lesson_contract_id uuid REFERENCES lesson_contracts(id);
-- Replace the original local migration's unnamed status constraints by their definitions.
DO $$ DECLARE c record; BEGIN
 FOR c IN SELECT conname FROM pg_constraint WHERE conrelid='pack_purchase_orders'::regclass AND contype='c'
   AND pg_get_constraintdef(oid) LIKE '%status%' LOOP
   EXECUTE format('ALTER TABLE pack_purchase_orders DROP CONSTRAINT %I', c.conname);
 END LOOP;
END $$;
ALTER TABLE pack_purchase_orders ADD CONSTRAINT pack_order_status_check CHECK(status IN ('awaiting_payment','paid_pending_review','active'));
ALTER TABLE pack_purchase_orders ADD CONSTRAINT pack_order_payment_check CHECK(
 (status='awaiting_payment' AND payment_reference IS NULL AND paid_at IS NULL) OR
 (status IN ('paid_pending_review','active') AND payment_reference IS NOT NULL AND paid_at IS NOT NULL));
CREATE TABLE IF NOT EXISTS public.lesson_contract_reconciliations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_email text NOT NULL,
 actor_email text NOT NULL, evidence text NOT NULL, before_state jsonb NOT NULL, after_state jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE lesson_contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE lesson_contract_reconciliations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON lesson_contracts,lesson_contract_reconciliations FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON lesson_contracts,lesson_contract_reconciliations TO service_role;

CREATE OR REPLACE FUNCTION public.contract_usage(p_email text,p_contract uuid,p_minutes integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('used',coalesce(sum(extract(epoch FROM s.end_at-s.start_at) /
     CASE WHEN p_minutes=45 THEN 2700.0 ELSE 3600.0 END),0),
   'future',count(*) FILTER(WHERE s.end_at>now()),
   'invalid',count(*) FILTER(WHERE s.start_at IS NULL OR s.end_at IS NULL OR s.end_at<=s.start_at
      OR extract(epoch FROM s.end_at-s.start_at) % CASE WHEN p_minutes=45 THEN 2700 ELSE 3600 END <> 0))
 FROM reservations r LEFT JOIN slots s ON s.id=r.slot_id
 WHERE lower(r.email)=lower(p_email) AND r.lesson_contract_id IS NOT DISTINCT FROM p_contract
 AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed');
$$;

CREATE OR REPLACE FUNCTION public.stamp_reservation_contract()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE u users%ROWTYPE; BEGIN
 SELECT * INTO STRICT u FROM users WHERE lower(email)=lower(NEW.email) FOR UPDATE;
 NEW.lesson_contract_id:=u.active_lesson_contract_id;
 NEW.lesson_unit_minutes:=coalesce(u.lesson_unit_minutes,CASE WHEN lower(u.forfait) LIKE 'tarif-%' THEN NULL ELSE 120 END);
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a_stamp_reservation_contract ON reservations;
CREATE TRIGGER a_stamp_reservation_contract BEFORE INSERT ON reservations FOR EACH ROW EXECUTE FUNCTION stamp_reservation_contract();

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
   -- A reconciliation is a traceable aggregate, never a fabricated dated lesson.
   IF NEW.forfait IS NOT DISTINCT FROM OLD.forfait AND NEW.active_lesson_contract_id IS NOT DISTINCT FROM OLD.active_lesson_contract_id
      AND EXISTS(SELECT 1 FROM lesson_contract_reconciliations a WHERE a.user_email=lower(OLD.email) AND a.created_at=now()
        AND a.before_state->>'lesson_unit_minutes' IS NOT DISTINCT FROM OLD.lesson_unit_minutes::text
        AND a.after_state->>'lesson_unit_minutes'=NEW.lesson_unit_minutes::text) THEN RETURN NEW; END IF;
   RAISE EXCEPTION 'CONTRACT_RECONCILIATION_REQUIRED';
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.reconcile_completed_contract(p_email text,p_expected_goal numeric,p_expected_initial numeric,
 p_expected_contract uuid,p_minutes integer,p_completed numeric,p_transmission text,p_evidence text,p_actor text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE u users%ROWTYPE; usage jsonb; additional numeric; before_doc jsonb; after_doc jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(20260908,1);
 SELECT * INTO STRICT u FROM users WHERE lower(email)=lower(p_email) FOR UPDATE;
 IF u.hours_goal IS DISTINCT FROM p_expected_goal OR coalesce(u.hours_completed_initial,0) IS DISTINCT FROM p_expected_initial
    OR u.active_lesson_contract_id IS DISTINCT FROM p_expected_contract THEN RAISE EXCEPTION 'STALE_CONTRACT'; END IF;
 IF p_minutes NOT IN (45,120) OR p_minutes IS NULL OR p_completed IS NULL OR p_completed<0 OR p_completed>u.hours_goal
    OR p_transmission IS NULL OR p_transmission NOT IN ('auto','manual') OR length(trim(coalesce(p_evidence,'')))<30 OR coalesce(trim(p_actor),'')='' THEN RAISE EXCEPTION 'INVALID_RECONCILIATION'; END IF;
 IF u.active_lesson_contract_id IS NOT NULL AND p_minutes IS DISTINCT FROM u.lesson_unit_minutes THEN RAISE EXCEPTION 'CONTRACT_FORMAT_IMMUTABLE'; END IF;
 IF EXISTS(SELECT 1 FROM sessions WHERE user_id=u.id AND lesson_contract_id IS NOT DISTINCT FROM u.active_lesson_contract_id) THEN RAISE EXCEPTION 'SESSION_HISTORY_REQUIRES_REVIEW'; END IF;
 usage:=contract_usage(u.email,u.active_lesson_contract_id,p_minutes);
 IF (usage->>'future')::int>0 OR (usage->>'invalid')::int>0 THEN RAISE EXCEPTION 'BOOKINGS_REQUIRE_REVIEW'; END IF;
 additional:=p_completed-(usage->>'used')::numeric;
 IF additional<0 OR additional<>trunc(additional) THEN RAISE EXCEPTION 'COMPLETED_BALANCE_MISMATCH'; END IF;
 before_doc:=jsonb_build_object('forfait',u.forfait,'lesson_unit_minutes',u.lesson_unit_minutes,'hours_goal',u.hours_goal,
   'hours_completed_initial',u.hours_completed_initial,'transmission_type',u.transmission_type,'active_lesson_contract_id',u.active_lesson_contract_id);
 after_doc:=before_doc||jsonb_build_object('lesson_unit_minutes',p_minutes,'hours_completed_initial',additional,'transmission_type',p_transmission,
   'confirmed_total_completed',p_completed,'recorded_units',(usage->>'used')::numeric);
 INSERT INTO lesson_contract_reconciliations(user_email,actor_email,evidence,before_state,after_state) VALUES(lower(u.email),p_actor,p_evidence,before_doc,after_doc);
 UPDATE users SET hours_completed_initial=additional,lesson_unit_minutes=p_minutes,transmission_type=p_transmission WHERE id=u.id;
 RETURN jsonb_build_object('ok',true,'recorded_units',(usage->>'used')::numeric,'confirmed_aggregate',additional,'total_completed',p_completed);
END $$;

CREATE OR REPLACE FUNCTION public.check_pack_purchase_eligibility(p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE u users%ROWTYPE; usage jsonb; BEGIN
 SELECT * INTO STRICT u FROM users WHERE lower(email)=lower(p_email);
 IF coalesce(trim(u.forfait),'')='' OR u.hours_goal IS NULL OR u.hours_goal<0 OR coalesce(u.hours_completed_initial,0)<0 THEN
    RETURN jsonb_build_object('ready',false,'reason','CONTRACT_DETAILS_REQUIRED'); END IF;
 IF u.lesson_unit_minutes IS NULL OR u.lesson_unit_minutes NOT IN (45,120) THEN RETURN jsonb_build_object('ready',false,'reason','LESSON_FORMAT_REQUIRED'); END IF;
 IF EXISTS(SELECT 1 FROM sessions WHERE user_id=u.id AND lesson_contract_id IS NOT DISTINCT FROM u.active_lesson_contract_id) THEN RETURN jsonb_build_object('ready',false,'reason','SESSION_HISTORY_REQUIRES_REVIEW'); END IF;
 usage:=contract_usage(u.email,u.active_lesson_contract_id,u.lesson_unit_minutes);
 IF (usage->>'future')::int>0 OR (usage->>'invalid')::int>0 THEN RETURN jsonb_build_object('ready',false,'reason','BOOKINGS_REQUIRE_REVIEW'); END IF;
 IF (usage->>'used')::numeric+coalesce(u.hours_completed_initial,0)<>coalesce(u.hours_goal,0) THEN RETURN jsonb_build_object('ready',false,'reason','PREVIOUS_BALANCE_NOT_SETTLED'); END IF;
 RETURN jsonb_build_object('ready',true);
END $$;

CREATE OR REPLACE FUNCTION public.activate_paid_pack_purchase(p_order_id uuid,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE u users%ROWTYPE; o pack_purchase_orders%ROWTYPE; usage jsonb; old_id uuid; new_id uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(20260908,1);
 SELECT * INTO STRICT u FROM users WHERE lower(email)=lower(p_email) FOR UPDATE;
 SELECT * INTO STRICT o FROM pack_purchase_orders WHERE id=p_order_id AND user_email=lower(u.email) FOR UPDATE;
 IF o.status='active' THEN RETURN jsonb_build_object('ok',true,'duplicate',true,'activation_status','active','order_id',o.id,'contract_id',o.lesson_contract_id); END IF;
 IF o.status<>'paid_pending_review' OR NOT EXISTS(SELECT 1 FROM stripe_payment_ledger l WHERE l.payment_reference=o.payment_reference
     AND lower(l.user_email)=lower(u.email) AND l.source='pack_purchase' AND l.amount*100=o.amount_cents) THEN RAISE EXCEPTION 'VERIFIED_PAYMENT_REQUIRED'; END IF;
 IF coalesce(trim(u.forfait),'')='' OR u.hours_goal IS NULL OR u.hours_goal<0 OR coalesce(u.hours_completed_initial,0)<0 THEN
    RETURN jsonb_build_object('ok',true,'activation_status','pending_review','reason','CONTRACT_DETAILS_REQUIRED'); END IF;
 IF (o.previous_contract->>'active_lesson_contract_id')::uuid IS DISTINCT FROM u.active_lesson_contract_id
    OR o.previous_contract->>'forfait' IS DISTINCT FROM u.forfait THEN RETURN jsonb_build_object('ok',true,'activation_status','pending_review','reason','STALE_CONTRACT'); END IF;
 IF u.lesson_unit_minutes IS NULL OR u.lesson_unit_minutes NOT IN (45,120) THEN RETURN jsonb_build_object('ok',true,'activation_status','pending_review','reason','LESSON_FORMAT_REQUIRED'); END IF;
 IF EXISTS(SELECT 1 FROM sessions WHERE user_id=u.id AND lesson_contract_id IS NOT DISTINCT FROM u.active_lesson_contract_id) THEN
    RETURN jsonb_build_object('ok',true,'activation_status','pending_review','reason','SESSION_HISTORY_REQUIRES_REVIEW'); END IF;
 usage:=contract_usage(u.email,u.active_lesson_contract_id,u.lesson_unit_minutes);
 IF (usage->>'future')::int>0 OR (usage->>'invalid')::int>0 THEN RETURN jsonb_build_object('ok',true,'activation_status','pending_review','reason','BOOKINGS_REQUIRE_REVIEW'); END IF;
 IF (usage->>'used')::numeric+coalesce(u.hours_completed_initial,0)<>coalesce(u.hours_goal,0) THEN
    RETURN jsonb_build_object('ok',true,'activation_status','pending_review','reason','PREVIOUS_BALANCE_NOT_SETTLED'); END IF;
 old_id:=u.active_lesson_contract_id;
 IF old_id IS NULL THEN
   INSERT INTO lesson_contracts(user_email,forfait,lesson_unit_minutes,hours_goal,hours_completed_initial,status,closed_at)
   VALUES(lower(u.email),u.forfait,u.lesson_unit_minutes,u.hours_goal,coalesce(u.hours_completed_initial,0),'closed',now()) RETURNING id INTO old_id;
   UPDATE reservations SET lesson_contract_id=old_id,lesson_unit_minutes=u.lesson_unit_minutes WHERE lower(email)=lower(u.email) AND lesson_contract_id IS NULL;
 ELSE
   UPDATE lesson_contracts SET status='closed',closed_at=now(),hours_goal=u.hours_goal,hours_completed_initial=coalesce(u.hours_completed_initial,0) WHERE id=old_id;
 END IF;
 INSERT INTO lesson_contracts(user_email,pack_order_id,previous_contract_id,forfait,lesson_unit_minutes,hours_goal,hours_completed_initial,status,started_at)
 VALUES(lower(u.email),o.id,old_id,o.pack_id,45,o.courses,0,'active',now()) RETURNING id INTO new_id;
 UPDATE pack_purchase_orders SET status='active',activated_at=now(),lesson_contract_id=new_id WHERE id=o.id;
 UPDATE users SET active_lesson_contract_id=new_id,forfait=o.pack_id,lesson_unit_minutes=45,transmission_type=o.transmission,
   hours_goal=o.courses,hours_completed_initial=0 WHERE id=u.id;
 UPDATE payments SET metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('activation_status','active','contract_id',new_id)
   WHERE stripe_payment_intent_id=o.payment_reference;
 UPDATE invoices SET description=o.pack_label||' - nouveau contrat actif',contract_review_required=false
   WHERE stripe_payment_intent_id=o.payment_reference;
 UPDATE support_tickets SET status='resolved',responded_at=now(),updated_at=now(),
   metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('activation_status','active','contract_id',new_id)
   WHERE source_reference='pack-purchase:'||o.id::text AND responded_at IS NULL;
 RETURN jsonb_build_object('ok',true,'duplicate',false,'activation_status','active','order_id',o.id,'contract_id',new_id);
END $$;
DROP TRIGGER IF EXISTS protect_existing_lesson_contract ON users;
CREATE TRIGGER protect_existing_lesson_contract BEFORE UPDATE OF forfait,lesson_unit_minutes,active_lesson_contract_id ON users
FOR EACH ROW EXECUTE FUNCTION protect_existing_lesson_contract();

CREATE OR REPLACE FUNCTION public.assert_booking_balance(p_res reservations,p_slot slots)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE u users%ROWTYPE; c lesson_contracts%ROWTYPE; unit_seconds numeric; used numeric; requested numeric; goal numeric; initial numeric;
BEGIN
 IF coalesce(p_res.status,'upcoming') NOT IN ('upcoming','booked','pending','done','completed') THEN RETURN; END IF;
 SELECT * INTO STRICT u FROM users WHERE lower(email)=lower(p_res.email) FOR UPDATE;
 goal:=u.hours_goal; initial:=coalesce(u.hours_completed_initial,0);
 unit_seconds:=CASE WHEN coalesce(p_res.lesson_unit_minutes,u.lesson_unit_minutes)=45 THEN 2700 ELSE 3600 END;
 IF p_res.lesson_contract_id IS DISTINCT FROM u.active_lesson_contract_id THEN
   SELECT * INTO STRICT c FROM lesson_contracts WHERE id=p_res.lesson_contract_id AND lower(user_email)=lower(u.email);
   IF p_slot.end_at>now() THEN RAISE EXCEPTION 'ARCHIVED_CONTRACT'; END IF;
   goal:=c.hours_goal; initial:=c.hours_completed_initial;
   unit_seconds:=CASE WHEN c.lesson_unit_minutes=45 THEN 2700 ELSE 3600 END;
 END IF;
 requested:=extract(epoch FROM p_slot.end_at-p_slot.start_at)/unit_seconds;
 IF requested<=0 OR requested<>trunc(requested) THEN RAISE EXCEPTION 'INVALID_SLOT_DURATION'; END IF;
 IF EXISTS(SELECT 1 FROM reservations r JOIN slots s ON s.id=r.slot_id WHERE lower(r.email)=lower(p_res.email)
   AND r.id IS DISTINCT FROM p_res.id AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
   AND s.start_at<p_slot.end_at AND s.end_at>p_slot.start_at) THEN RAISE EXCEPTION 'STUDENT_TIME_CONFLICT'; END IF;
 SELECT coalesce(sum(extract(epoch FROM s.end_at-s.start_at)/unit_seconds),0) INTO used
 FROM reservations r JOIN slots s ON s.id=r.slot_id WHERE lower(r.email)=lower(p_res.email) AND r.id IS DISTINCT FROM p_res.id
   AND r.lesson_contract_id IS NOT DISTINCT FROM p_res.lesson_contract_id
   AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed');
 IF used+initial+requested>greatest(coalesce(goal,0),0) THEN RAISE EXCEPTION 'INSUFFICIENT_BALANCE'; END IF;
EXCEPTION WHEN no_data_found THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND';
END $$;

REVOKE ALL ON FUNCTION contract_usage(text,uuid,integer),stamp_reservation_contract(),activate_paid_pack_purchase(uuid,text),check_pack_purchase_eligibility(text),
 reconcile_completed_contract(text,numeric,numeric,uuid,integer,numeric,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION contract_usage(text,uuid,integer),activate_paid_pack_purchase(uuid,text),check_pack_purchase_eligibility(text),
 reconcile_completed_contract(text,numeric,numeric,uuid,integer,numeric,text,text,text) TO service_role;
CREATE OR REPLACE FUNCTION public.cancel_lesson_atomic(
    p_actor_role text,p_actor_email text,p_reservation_id uuid DEFAULT NULL,p_slot_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_res public.reservations%ROWTYPE; v_slot public.slots%ROWTYPE; v_count integer:=0;
    v_user public.users%ROWTYPE; v_unit numeric; v_used numeric;
BEGIN
    PERFORM pg_advisory_xact_lock(20260908,1);
    IF p_actor_role IS NULL OR p_actor_role NOT IN ('student','admin') OR coalesce(trim(p_actor_email),'')='' THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
    SELECT * INTO v_res FROM public.reservations
    WHERE (p_reservation_id IS NOT NULL AND id=p_reservation_id) OR
        (p_reservation_id IS NULL AND p_slot_id IS NOT NULL AND slot_id=p_slot_id)
    ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'RESERVATION_NOT_FOUND'; END IF;
    IF p_slot_id IS NOT NULL AND p_slot_id<>v_res.slot_id THEN RAISE EXCEPTION 'RESERVATION_NOT_FOUND'; END IF;
    IF p_actor_role<>'admin' AND lower(v_res.email)<>lower(trim(p_actor_email)) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
    SELECT * INTO v_slot FROM public.slots WHERE id=v_res.slot_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'SLOT_NOT_FOUND'; END IF;
    IF p_actor_role='student' THEN
        IF v_slot.start_at<=now() OR coalesce(v_res.status,'upcoming') NOT IN ('upcoming','booked','pending') THEN RAISE EXCEPTION 'RESERVATION_NOT_CANCELLABLE'; END IF;
        IF v_res.created_at<now()-interval '15 minutes' AND v_slot.start_at<now()+interval '48 hours' THEN RAISE EXCEPTION 'JUSTIFICATION_REQUIRED'; END IF;
    END IF;
    SELECT * INTO v_user FROM users WHERE lower(email)=lower(v_res.email) FOR UPDATE;
    IF v_res.lesson_contract_id IS DISTINCT FROM v_user.active_lesson_contract_id THEN RAISE EXCEPTION 'ARCHIVED_CONTRACT'; END IF;
    INSERT INTO public.lesson_cancellation_audit(reservation_id,slot_id,actor_role,actor_email,reservation_snapshot,slot_snapshot)
    SELECT r.id,r.slot_id,p_actor_role,lower(trim(p_actor_email)),to_jsonb(r),to_jsonb(v_slot)
    FROM public.reservations r WHERE r.id=v_res.id OR (p_actor_role='admin' AND p_reservation_id IS NULL AND r.slot_id=v_res.slot_id);
    UPDATE public.cancellation_requests SET status='accepted',updated_at=now()
    WHERE status='pending' AND reservation_id IN (SELECT id::text FROM public.reservations
        WHERE id=v_res.id OR (p_actor_role='admin' AND p_reservation_id IS NULL AND slot_id=v_res.slot_id));
    DELETE FROM public.reservations WHERE id=v_res.id OR (p_actor_role='admin' AND p_reservation_id IS NULL AND slot_id=v_res.slot_id);
    GET DIAGNOSTICS v_count=ROW_COUNT;
    SELECT * INTO v_slot FROM public.slots WHERE id=v_res.slot_id;
    SELECT * INTO v_user FROM public.users WHERE lower(email)=lower(v_res.email);
    v_unit:=CASE WHEN v_user.lesson_unit_minutes=45 OR (v_user.lesson_unit_minutes IS NULL AND lower(coalesce(v_user.forfait,'')) LIKE 'tarif-%') THEN 2700 ELSE 3600 END;
    SELECT coalesce(sum(greatest(0,round(extract(epoch FROM s.end_at-s.start_at)/v_unit))),0)+greatest(coalesce(v_user.hours_completed_initial,0),0)
    INTO v_used FROM public.reservations r JOIN public.slots s ON s.id=r.slot_id
    WHERE lower(r.email)=lower(v_res.email) AND r.lesson_contract_id IS NOT DISTINCT FROM v_user.active_lesson_contract_id AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed');
    RETURN jsonb_build_object('ok',true,'slot_id',v_slot.id,'slot',to_jsonb(v_slot),'reservations_deleted',v_count,
        'balance',jsonb_build_object('purchased',coalesce(v_user.hours_goal,0),'used',v_used,'remaining',greatest(coalesce(v_user.hours_goal,0)-v_used,0),'unit',CASE WHEN v_unit=2700 THEN 'cours' ELSE 'heures' END));
END;
$$;
-- Late top-ups belong to the contract quoted at checkout, not whichever one is active later.
CREATE OR REPLACE FUNCTION public.record_contract_topup(p_payment jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE u users%ROWTYPE; ledger stripe_payment_ledger%ROWTYPE; result jsonb;
 ref text:=p_payment->>'p_payment_reference'; amount numeric:=(p_payment->>'p_amount')::numeric;
 units integer:=(p_payment->>'p_hours')::integer; minutes integer; review boolean; source text:=p_payment->>'p_source';
BEGIN
 PERFORM pg_advisory_xact_lock(20260908,1);
 SELECT * INTO STRICT u FROM users WHERE lower(email)=lower(p_payment->>'p_user_email') FOR UPDATE;
 IF ref IS NULL OR ref!~'^pi_[a-zA-Z0-9]+$' OR amount IS NULL OR amount<=0 OR units IS NULL OR units<=0
   OR source IS NULL OR source NOT IN ('student_pack','additional_hours') THEN RAISE EXCEPTION 'INVALID_PAYMENT_DATA'; END IF;
 SELECT * INTO ledger FROM stripe_payment_ledger WHERE payment_reference=ref;
 IF FOUND THEN
   IF lower(ledger.user_email)<>lower(u.email) OR ledger.amount<>amount OR ledger.source NOT IN ('student_pack','additional_hours','contract_topup_review') THEN RAISE EXCEPTION 'PAYMENT_OWNER_MISMATCH'; END IF;
   RETURN jsonb_build_object('ok',true,'duplicate',true,'hours_available',u.hours_goal,'hours_credited',0,'lesson_unit_minutes',u.lesson_unit_minutes,'activation_status',CASE WHEN ledger.source='contract_topup_review' THEN 'pending_review' ELSE 'active' END);
 END IF;
 minutes:=coalesce((p_payment->>'lesson_unit_minutes')::integer,
   CASE WHEN u.active_lesson_contract_id IS NULL THEN coalesce(u.lesson_unit_minutes,CASE WHEN lower(u.forfait) NOT LIKE 'tarif-%' THEN 120 END) END);
 review:=coalesce(p_payment->>'contract_id','legacy')<>coalesce(u.active_lesson_contract_id::text,'legacy')
   OR minutes IS NULL OR minutes NOT IN (45,120)
   OR minutes<>coalesce(u.lesson_unit_minutes,120)
   OR coalesce(p_payment->>'p_transmission','')<>coalesce(u.transmission_type,'')
   OR NOT (coalesce(p_payment->>'p_pack_id','')='heures-conduite' OR coalesce(p_payment->>'p_pack_id','') LIKE 'heure-conduite%');
 result:=record_successful_payment(p_payment->>'p_event_id',ref,u.email,p_payment->>'p_student_name',amount,
   CASE WHEN review THEN 'contract_topup_review' ELSE source END,p_payment->>'p_pack_id',p_payment->>'p_pack_label',units,
   p_payment->>'p_transmission',p_payment->>'p_payment_method',(p_payment->>'p_installments_count')::integer);
 UPDATE payments SET lesson_unit_minutes=minutes,metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object(
   'quoted_contract_id',p_payment->>'contract_id','activation_status',CASE WHEN review THEN 'pending_review' ELSE 'active' END)
   WHERE stripe_payment_intent_id=ref;
 UPDATE invoices SET lesson_unit_minutes=minutes,contract_review_required=review WHERE stripe_payment_intent_id=ref;
 IF review THEN
   INSERT INTO support_tickets(user_email,user_name,category,subject,message,metadata,source_reference,status,updated_at)
   VALUES(lower(u.email),concat_ws(' ',u.prenom,u.nom),'pack_change','Paiement recu - contrat a rapprocher',
     'Le contrat a change ou le paiement provient d''un ancien lien. Paiement conserve, aucun solde credite. Verifier le contrat de destination.',
     jsonb_build_object('payment_status','paid','payment_reference',ref,'amount_paid',amount,'activation_status','pending_review','quoted_contract_id',p_payment->>'contract_id'),
     'contract-topup:'||ref,'pending',now());
 END IF;
 RETURN result||jsonb_build_object('hours_credited',CASE WHEN review THEN 0 ELSE units END,'lesson_unit_minutes',minutes,'activation_status',CASE WHEN review THEN 'pending_review' ELSE 'active' END);
END $$;
REVOKE ALL ON FUNCTION record_contract_topup(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION record_contract_topup(jsonb) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
