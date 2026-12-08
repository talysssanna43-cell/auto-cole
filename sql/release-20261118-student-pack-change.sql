-- Local preparation only. Stripe confirmation is required before any amendment.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE public.student_pack_change_orders (
 id uuid PRIMARY KEY, user_email text NOT NULL, quote jsonb NOT NULL,
 amount_cents integer NOT NULL CHECK(amount_cents>0), currency text NOT NULL DEFAULT 'eur' CHECK(currency='eur'),
 status text NOT NULL DEFAULT 'awaiting_payment' CHECK(status IN ('awaiting_payment','paid_pending_activation','active','paid_pending_review','expired')),
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
 payment_reference text UNIQUE, paid_at timestamptz, event_id text, result jsonb, failure text
);
CREATE INDEX ON public.student_pack_change_orders(user_email,status);
ALTER TABLE public.student_pack_change_orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.student_pack_change_orders FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.student_pack_change_orders TO service_role;

-- Reuse the existing atomic balance/proof guards. Keep offline entry points
-- offline-only; only the private clone can record a Stripe amendment.
DO $migration$
DECLARE definition text; amended text; target text; old text; replacement text;
BEGIN
 SELECT pg_get_functiondef(to_regprocedure('public.admin_change_student_pack_flexible_atomic(text,jsonb,integer,text,text)')) INTO definition;
 IF definition IS NULL THEN RAISE EXCEPTION 'FLEXIBLE_PACK_CHANGE_MIGRATION_REQUIRED'; END IF;
 -- A later paid amendment may rely on a previous verified Stripe amendment.
 old:='source_op.payment_method NOT IN (''cash'',''cheque'',''virement'')';
 replacement:='(source_op.payment_method NOT IN (''cash'',''cheque'',''virement'',''stripe_checkout'') OR (source_op.payment_method=''stripe_checkout'' AND NOT EXISTS(SELECT 1 FROM student_pack_change_orders sc WHERE sc.id=source_op.id AND sc.user_email=source_op.user_email AND sc.status=''active'' AND sc.payment_reference=source_op.payment_reference AND sc.amount_cents=source_op.paid_cents)))';
 IF strpos(definition,old)=0 THEN RAISE EXCEPTION 'PACK_CHANGE_SOURCE_GUARD_NOT_FOUND'; END IF;
 amended:=replace(definition,old,replacement);
 old:='source_payment.payment_id IS DISTINCT FROM ''cash:''||source_op.id::text';
 IF strpos(amended,old)=0 THEN RAISE EXCEPTION 'PACK_CHANGE_RECEIPT_GUARD_NOT_FOUND'; END IF;
 amended:=replace(amended,old,'source_payment.payment_id IS DISTINCT FROM (CASE WHEN source_op.payment_method=''stripe_checkout'' THEN ''stripe:'' ELSE ''cash:'' END)||source_op.id::text');
 EXECUTE amended;
 target:=replace(amended,'public.admin_change_student_pack_flexible_atomic(','public.apply_paid_student_pack_change(');
 IF target=amended THEN RAISE EXCEPTION 'PACK_CHANGE_HEADER_NOT_FOUND'; END IF;
 old:='p_payment_method NOT IN (''cash'',''cheque'',''virement'')';
 IF strpos(target,old)=0 THEN RAISE EXCEPTION 'PACK_CHANGE_PAYMENT_GUARD_NOT_FOUND'; END IF;
 target:=replace(target,old,'p_payment_method IS DISTINCT FROM ''stripe_checkout''');
 target:=replace(target,'''cash:''||request_id','''stripe:''||request_id');
 target:=replace(target,'''FACT-CASH-''','''FACT-STRIPE-''');
 -- Private clone accepts only a previously recorded, bound Stripe payment.
 target:=replace(target,'request_id:=(p_quote->>''request_id'')::uuid;',
   'request_id:=(p_quote->>''request_id'')::uuid;
    IF NOT EXISTS(SELECT 1 FROM student_pack_change_orders sc WHERE sc.id=request_id AND sc.user_email=lower(p_actor)
      AND sc.status=''paid_pending_activation'' AND sc.payment_reference=p_payment_reference AND sc.amount_cents=p_paid_cents)
      THEN RAISE EXCEPTION ''VERIFIED_STRIPE_PAYMENT_REQUIRED''; END IF;');
 EXECUTE target;
 -- The established contract trigger still validates every other balance,
 -- invoice and receipt field. Its Stripe branch also requires the bound order.
 SELECT pg_get_functiondef(to_regprocedure('public.protect_existing_lesson_contract()')) INTO definition;
 old:='p.payment_id=''cash:''||a.id::text';
 IF strpos(definition,old)=0 THEN RAISE EXCEPTION 'PACK_CHANGE_CONTRACT_GUARD_NOT_FOUND'; END IF;
 replacement:='(p.payment_id=''cash:''||a.id::text OR (p.payment_id=''stripe:''||a.id::text AND a.payment_method=''stripe_checkout''
   AND EXISTS(SELECT 1 FROM student_pack_change_orders sc WHERE sc.id=a.id AND sc.user_email=lower(OLD.email)
     AND sc.status=''paid_pending_activation'' AND sc.payment_reference=a.payment_reference AND sc.amount_cents=a.paid_cents)))';
 EXECUTE replace(definition,old,replacement);
 -- New online amendments keep the existing signature gate and record their
 -- own payment reference and distance channel, independently of the old pack.
 IF to_regprocedure('public.record_verified_pack_contract_requirement()') IS NOT NULL THEN
  SELECT pg_get_functiondef(to_regprocedure('public.record_verified_pack_contract_requirement()')) INTO definition;
  old:='IF v_order.id IS NOT NULL AND v_details#>>''{contract_framework,purpose}''=''personal''';
  IF strpos(definition,old)=0 THEN RAISE EXCEPTION 'PACK_CHANGE_SIGNATURE_GUARD_NOT_FOUND'; END IF;
  amended:=replace(definition,old,'IF (v_order.id IS NOT NULL OR v_operation.payment_method=''stripe_checkout'') AND v_details#>>''{contract_framework,purpose}''=''personal''');
  old:='coalesce(v_order.payment_method,v_operation.payment_method),v_order.payment_reference,v_second_due';
  IF strpos(amended,old)=0 THEN RAISE EXCEPTION 'PACK_CHANGE_SIGNATURE_RECEIPT_NOT_FOUND'; END IF;
  EXECUTE replace(amended,old,'coalesce(v_order.payment_method,v_operation.payment_method),coalesce(v_order.payment_reference,v_operation.payment_reference),v_second_due');
 END IF;
 -- Block a simultaneous renewal checkout while a complement is outstanding.
 FOR definition IN SELECT pg_get_functiondef(p.oid) FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname='prepare_pack_purchase' AND p.prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql') LOOP
  old:='PERFORM pg_advisory_xact_lock(20260908,1);';
  IF strpos(definition,old)=0 THEN RAISE EXCEPTION 'PACK_CHANGE_PURCHASE_LOCK_NOT_FOUND'; END IF;
  EXECUTE replace(definition,old,old||' IF EXISTS(SELECT 1 FROM student_pack_change_orders WHERE user_email=lower(p_email) AND (status IN (''paid_pending_activation'',''paid_pending_review'') OR (status=''awaiting_payment'' AND expires_at>now()))) THEN RAISE EXCEPTION ''PACK_CHECKOUT_ALREADY_OPEN''; END IF;');
 END LOOP;
END $migration$;
REVOKE ALL ON FUNCTION public.apply_paid_student_pack_change(text,jsonb,integer,text,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.prepare_student_pack_change(p_email text,p_quote jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE existing student_pack_change_orders%ROWTYPE; u users%ROWTYPE; next_id uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(20260908,1);
 SELECT * INTO STRICT u FROM users WHERE lower(email)=lower(p_email) FOR UPDATE;
 IF p_quote->>'actor' IS DISTINCT FROM lower(p_email) OR p_quote->>'email' IS DISTINCT FROM lower(p_email)
   OR p_quote->>'mode' IS DISTINCT FROM 'amendment' OR p_quote->>'prior_payment_source' IS DISTINCT FROM 'verified'
   OR (p_quote->>'amount_due_cents')::int<=0 OR (p_quote->>'credit_issued_cents')::int<>0
   OR p_quote->'expected'->>'forfait' IS DISTINCT FROM u.forfait
   OR (p_quote->'expected'->>'hours_goal')::numeric IS DISTINCT FROM u.hours_goal
   OR (p_quote->'expected'->>'active_lesson_contract_id')::uuid IS DISTINCT FROM u.active_lesson_contract_id
   THEN RAISE EXCEPTION 'STALE_PACK_CHANGE'; END IF;
 IF EXISTS(SELECT 1 FROM pack_purchase_orders WHERE user_email=lower(p_email) AND
   (status='paid_pending_review' OR (status='awaiting_payment' AND expires_at>now()))) THEN RAISE EXCEPTION 'PACK_CHECKOUT_ALREADY_OPEN'; END IF;
 UPDATE student_pack_change_orders SET status='expired' WHERE user_email=lower(p_email) AND status='awaiting_payment' AND expires_at<=now();
 SELECT * INTO existing FROM student_pack_change_orders WHERE user_email=lower(p_email)
   AND status IN ('awaiting_payment','paid_pending_activation','paid_pending_review') ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
 IF FOUND THEN
  IF existing.status<>'awaiting_payment' OR existing.quote->>'new_pack' IS DISTINCT FROM p_quote->>'new_pack'
    OR existing.amount_cents IS DISTINCT FROM (p_quote->>'amount_due_cents')::int
    OR existing.quote->'expected' IS DISTINCT FROM p_quote->'expected' THEN RAISE EXCEPTION 'PACK_CHECKOUT_ALREADY_OPEN'; END IF;
  RETURN jsonb_build_object('id',existing.id,'amount_cents',existing.amount_cents,'expires_at',existing.expires_at);
 END IF;
 next_id:=(p_quote->>'request_id')::uuid;
 INSERT INTO student_pack_change_orders(id,user_email,quote,amount_cents,expires_at)
 VALUES(next_id,lower(p_email),p_quote,(p_quote->>'amount_due_cents')::int,to_timestamp((p_quote->>'expires_at')::numeric/1000)) RETURNING * INTO existing;
 RETURN jsonb_build_object('id',existing.id,'amount_cents',existing.amount_cents,'expires_at',existing.expires_at);
END $$;

CREATE FUNCTION public.record_paid_student_pack_change(p_order_id uuid,p_email text,p_reference text,p_amount_cents int,p_currency text,p_event_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE item student_pack_change_orders%ROWTYPE; u users%ROWTYPE; q jsonb; usage jsonb; v_result jsonb; operation admin_pack_change_operations%ROWTYPE; v_failure text; booking jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(20260908,1);
 SELECT * INTO STRICT item FROM student_pack_change_orders WHERE id=p_order_id FOR UPDATE;
 IF item.user_email IS DISTINCT FROM lower(p_email) OR p_amount_cents IS DISTINCT FROM item.amount_cents OR p_currency IS DISTINCT FROM 'eur'
   OR p_reference !~ '^pi_[a-zA-Z0-9]+$' OR p_reference IS NULL OR length(coalesce(p_event_id,''))=0 THEN RAISE EXCEPTION 'PAYMENT_NOT_VERIFIED'; END IF;
 IF item.payment_reference IS NOT NULL THEN
  IF item.payment_reference<>p_reference THEN RAISE EXCEPTION 'PAYMENT_REFERENCE_MISMATCH'; END IF;
  RETURN item.result||jsonb_build_object('duplicate',true);
 END IF;
 UPDATE student_pack_change_orders SET payment_reference=p_reference,paid_at=now(),event_id=p_event_id,status='paid_pending_activation' WHERE id=item.id;
 -- A failed recheck preserves the verified receipt and the old contract.
 BEGIN
  SELECT * INTO STRICT u FROM users WHERE lower(email)=item.user_email FOR UPDATE;
  q:=item.quote;
  IF u.account_deleted_at IS NOT NULL OR q->'expected'->>'forfait' IS DISTINCT FROM u.forfait
    OR (q->'expected'->>'hours_goal')::numeric IS DISTINCT FROM u.hours_goal
    OR (q->'expected'->>'hours_completed_initial')::numeric IS DISTINCT FROM coalesce(u.hours_completed_initial,0)
    OR (q->'expected'->>'lesson_unit_minutes')::int IS DISTINCT FROM u.lesson_unit_minutes
    OR q->'expected'->>'transmission_type' IS DISTINCT FROM u.transmission_type
    OR (q->'expected'->>'active_lesson_contract_id')::uuid IS DISTINCT FROM u.active_lesson_contract_id
    THEN RAISE EXCEPTION 'STALE_PACK_CHANGE'; END IF;
  usage:=contract_usage(u.email,u.active_lesson_contract_id,u.lesson_unit_minutes);
  q:=jsonb_set(q,'{expected}',q->'expected'||jsonb_build_object('used',(usage->>'used')::numeric,'future',(usage->>'future')::int,'invalid',(usage->>'invalid')::int));
  q:=jsonb_set(q,'{expires_at}',to_jsonb(extract(epoch FROM now()+interval '1 minute')*1000));
  q:=jsonb_set(q,'{balance,remaining_seconds}',to_jsonb(((q->>'new_goal')::numeric-coalesce(u.hours_completed_initial,0)-(usage->>'used')::numeric)*(CASE WHEN u.lesson_unit_minutes=45 THEN 2700 ELSE 3600 END)));
  IF u.lesson_unit_minutes=45 THEN q:=jsonb_set(q,'{balance,remaining_course_count}',to_jsonb((q->>'new_goal')::numeric-coalesce(u.hours_completed_initial,0)-(usage->>'used')::numeric)); END IF;
  PERFORM set_config('breteuil.pack_contract_operation',item.id::text,true);
  v_result:=public.apply_paid_student_pack_change(item.user_email,q,item.amount_cents,'stripe_checkout',p_reference);
  SELECT * INTO STRICT operation FROM admin_pack_change_operations WHERE id=item.id;
  UPDATE invoices SET stripe_payment_intent_id=p_reference WHERE id=operation.invoice_id;
  UPDATE payments SET stripe_payment_intent_id=p_reference WHERE id=operation.payment_id;
  booking:='{}';
  IF to_regprocedure('public.current_pack_contract_booking_status(text)') IS NOT NULL THEN EXECUTE 'SELECT public.current_pack_contract_booking_status($1)' INTO booking USING item.user_email; END IF;
  v_result:=v_result||jsonb_build_object('ok',true,'activation_status','active','pack_contract_required',coalesce((booking->>'blocked')::boolean,false));
  UPDATE student_pack_change_orders SET status='active',result=v_result WHERE id=item.id;
 EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_failure=MESSAGE_TEXT;
  v_result:=jsonb_build_object('ok',true,'activation_status','pending_review','order_id',item.id);
  UPDATE student_pack_change_orders SET status='paid_pending_review',failure=v_failure,result=v_result WHERE id=item.id;
 END;
 RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.prepare_student_pack_change(text,jsonb),public.record_paid_student_pack_change(uuid,text,text,integer,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_student_pack_change(text,jsonb),public.record_paid_student_pack_change(uuid,text,text,integer,text,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
