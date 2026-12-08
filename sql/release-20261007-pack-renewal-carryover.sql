-- New purchases after completion of the base pack retain unused extra courses.
-- Apply after contract-cycles and admin-pack-changes. No historical backfill.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE public.pack_purchase_orders ADD COLUMN IF NOT EXISTS carried_courses integer NOT NULL DEFAULT 0 CHECK(carried_courses>=0);
CREATE TABLE IF NOT EXISTS public.pack_course_carryovers (
 order_id uuid PRIMARY KEY REFERENCES public.pack_purchase_orders(id),
 from_contract_id uuid NOT NULL REFERENCES public.lesson_contracts(id),
 to_contract_id uuid NOT NULL REFERENCES public.lesson_contracts(id),
 courses integer NOT NULL CHECK(courses>0),
 previous_goal numeric NOT NULL, completed_before numeric NOT NULL,
 reservation_ids uuid[] NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.pack_course_carryovers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pack_course_carryovers FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.pack_course_carryovers TO service_role;

CREATE OR REPLACE FUNCTION public.check_pack_purchase_eligibility(p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE u users%ROWTYPE; usage jsonb; reserved numeric; completed numeric; base_courses integer; carry numeric;
BEGIN
 SELECT * INTO STRICT u FROM users WHERE lower(email)=lower(trim(p_email));
 IF coalesce(trim(u.forfait),'')='' OR u.hours_goal IS NULL OR u.hours_goal<0 OR coalesce(u.hours_completed_initial,0)<0 THEN
   RETURN jsonb_build_object('ready',false,'reason','CONTRACT_DETAILS_REQUIRED'); END IF;
 IF u.lesson_unit_minutes IS NULL OR u.lesson_unit_minutes NOT IN (45,120) THEN
   RETURN jsonb_build_object('ready',false,'reason','LESSON_FORMAT_REQUIRED'); END IF;
 IF EXISTS(SELECT 1 FROM sessions WHERE user_id=u.id AND lesson_contract_id IS NOT DISTINCT FROM u.active_lesson_contract_id) THEN
   RETURN jsonb_build_object('ready',false,'reason','SESSION_HISTORY_REQUIRES_REVIEW'); END IF;
 usage:=contract_usage(u.email,u.active_lesson_contract_id,u.lesson_unit_minutes);
 IF (usage->>'invalid')::int>0 THEN RETURN jsonb_build_object('ready',false,'reason','BOOKINGS_REQUIRE_REVIEW'); END IF;
 IF (usage->>'used')::numeric+coalesce(u.hours_completed_initial,0)>u.hours_goal THEN
   RETURN jsonb_build_object('ready',false,'reason','CONTRACT_BALANCE_MISMATCH'); END IF;
 -- Existing fully consumed contracts, including confirmed legacy hours, keep their renewal path.
 IF (usage->>'future')::int=0 AND (usage->>'used')::numeric+coalesce(u.hours_completed_initial,0)=u.hours_goal THEN
   RETURN jsonb_build_object('ready',true,'carried_courses',0); END IF;
 IF u.lesson_unit_minutes<>45 THEN RETURN jsonb_build_object('ready',false,'reason','PREVIOUS_BALANCE_NOT_SETTLED'); END IF;
 -- Volume encoded by the purchased pack identifier is not used as a price or a payment credit.
 IF u.forfait !~ '^tarif-[a-z-]+-[0-9]{1,3}$' THEN
   RETURN jsonb_build_object('ready',false,'reason','CONTRACT_DETAILS_REQUIRED'); END IF;
 base_courses:=substring(u.forfait from '([0-9]+)$')::integer;
 IF base_courses<=0 OR base_courses>u.hours_goal THEN RETURN jsonb_build_object('ready',false,'reason','CONTRACT_BALANCE_MISMATCH'); END IF;
 SELECT coalesce(sum(extract(epoch FROM s.end_at-s.start_at)/2700.0),0) INTO reserved
 FROM reservations r JOIN slots s ON s.id=r.slot_id
 WHERE lower(r.email)=lower(u.email) AND r.lesson_contract_id IS NOT DISTINCT FROM u.active_lesson_contract_id
   AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed') AND s.end_at>now();
 completed:=(usage->>'used')::numeric-reserved+coalesce(u.hours_completed_initial,0);
 carry:=u.hours_goal-completed;
 IF completed<base_courses THEN RETURN jsonb_build_object('ready',false,'reason','BASE_PACK_NOT_COMPLETED',
   'remaining_base_courses',greatest(base_courses-completed,0)); END IF;
 IF carry<0 OR carry<>trunc(carry) OR reserved<>trunc(reserved) THEN
   RETURN jsonb_build_object('ready',false,'reason','CONTRACT_BALANCE_MISMATCH'); END IF;
 RETURN jsonb_build_object('ready',true,'carried_courses',carry::int,'reserved_carried_courses',reserved::int);
END $$;
REVOKE ALL ON FUNCTION public.check_pack_purchase_eligibility(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.check_pack_purchase_eligibility(text) TO service_role;

CREATE OR REPLACE FUNCTION public.prepare_pack_purchase(p_email text,p_pack_id text,p_pack_label text,
 p_amount_cents integer,p_courses integer,p_transmission text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE u users%ROWTYPE; o pack_purchase_orders%ROWTYPE; eligibility jsonb;
BEGIN
 IF p_pack_id NOT LIKE 'tarif-%' OR p_amount_cents IS NULL OR p_amount_cents<=0 OR p_courses IS NULL OR p_courses<=0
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
   AND amount_cents=p_amount_cents AND courses=p_courses AND transmission=p_transmission
   AND status='awaiting_payment' AND expires_at>now()+interval '31 minutes' ORDER BY created_at DESC LIMIT 1;
 IF o.id IS NULL THEN
   IF EXISTS(SELECT 1 FROM pack_purchase_orders WHERE user_email=lower(u.email) AND status='awaiting_payment' AND expires_at>now()) THEN
     RAISE EXCEPTION 'PACK_CHECKOUT_ALREADY_OPEN'; END IF;
   INSERT INTO pack_purchase_orders(user_email,pack_id,pack_label,amount_cents,courses,transmission,previous_contract,carried_courses)
   VALUES(lower(u.email),p_pack_id,p_pack_label,p_amount_cents,p_courses,p_transmission,
     jsonb_build_object('user_id',u.id,'forfait',u.forfait,'hours_goal',u.hours_goal,'hours_completed_initial',u.hours_completed_initial,
       'lesson_unit_minutes',u.lesson_unit_minutes,'transmission_type',u.transmission_type,'active_lesson_contract_id',u.active_lesson_contract_id),
     (eligibility->>'carried_courses')::integer) RETURNING * INTO o;
 END IF;
 RETURN jsonb_build_object('id',o.id,'pack_label',o.pack_label,'amount_cents',o.amount_cents,'expires_at',o.expires_at,
   'carried_courses',(eligibility->>'carried_courses')::integer);
END $$;
REVOKE ALL ON FUNCTION public.prepare_pack_purchase(text,text,text,integer,integer,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_pack_purchase(text,text,text,integer,integer,text) TO service_role;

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
   AND lower(l.user_email)=lower(u.email) AND l.source='pack_purchase' AND l.amount*100=o.amount_cents) THEN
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
 UPDATE invoices SET description=o.pack_label||' - nouveau contrat actif',contract_review_required=false,lesson_contract_id=new_id,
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
