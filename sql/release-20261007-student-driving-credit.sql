-- Private driving credit: issued once by an approved pack amendment, reserved at
-- checkout and consumed with course activation in a single transaction.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE IF NOT EXISTS public.student_driving_credit_topup_orders (
 id uuid PRIMARY KEY, user_email text NOT NULL, quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 40),
 unit_amount_cents integer NOT NULL CHECK(unit_amount_cents>0), total_cents integer NOT NULL CHECK(total_cents>0),
 credit_cents integer NOT NULL CHECK(credit_cents>=0), amount_due_cents integer NOT NULL CHECK(amount_due_cents>=0),
 contract_id uuid REFERENCES lesson_contracts(id), lesson_unit_minutes integer NOT NULL CHECK(lesson_unit_minutes IN(45,120)),
 transmission text NOT NULL CHECK(transmission IN('manual','auto')), payer_email text NOT NULL, parent_access_id uuid,
 pack_label text NOT NULL, terms_metadata jsonb NOT NULL DEFAULT '{}',
 status text NOT NULL DEFAULT 'creating' CHECK(status IN('creating','checkout','settled','expired','failed','pending_review')),
 checkout_session_id text UNIQUE, checkout_expires_at timestamptz, checkout_payload jsonb, checkout_protocol_version integer NOT NULL DEFAULT 1, payment_reference text UNIQUE,
 invoice_id uuid REFERENCES invoices(id), result jsonb, created_at timestamptz NOT NULL DEFAULT now(), settled_at timestamptz, last_reconciled_at timestamptz,
 CHECK(total_cents=quantity*unit_amount_cents), CHECK(total_cents=credit_cents+amount_due_cents),
 CHECK(user_email=lower(user_email)), CHECK(payer_email=lower(payer_email))
);
CREATE TABLE IF NOT EXISTS public.student_driving_credit_entries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_email text NOT NULL,
 amount_cents integer NOT NULL CHECK(amount_cents<>0),
 entry_kind text NOT NULL CHECK(entry_kind IN('issued','spent')),
 source_operation_id uuid UNIQUE REFERENCES admin_pack_change_operations(id),
 topup_order_id uuid UNIQUE REFERENCES student_driving_credit_topup_orders(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(user_email=lower(user_email)),
 CHECK((entry_kind='issued' AND amount_cents>0 AND source_operation_id IS NOT NULL AND topup_order_id IS NULL)
    OR(entry_kind='spent' AND amount_cents<0 AND source_operation_id IS NULL AND topup_order_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS student_driving_credit_entries_user ON student_driving_credit_entries(user_email);
CREATE INDEX IF NOT EXISTS student_driving_credit_orders_user ON student_driving_credit_topup_orders(user_email,status);
-- A previous draft may have created the table without these optional fields.
-- Historical protocol stays NULL: absence of a payload cannot prove no provider request was sent under an unknown old implementation.
ALTER TABLE student_driving_credit_topup_orders ADD COLUMN IF NOT EXISTS checkout_payload jsonb;
ALTER TABLE student_driving_credit_topup_orders ADD COLUMN IF NOT EXISTS last_reconciled_at timestamptz;
ALTER TABLE student_driving_credit_topup_orders ADD COLUMN IF NOT EXISTS checkout_protocol_version integer;
ALTER TABLE student_driving_credit_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_driving_credit_topup_orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON student_driving_credit_entries,student_driving_credit_topup_orders FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON student_driving_credit_entries,student_driving_credit_topup_orders TO service_role;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS driving_credit_used_cents integer NOT NULL DEFAULT 0 CHECK(driving_credit_used_cents>=0);
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS driving_credit_total_cents integer CHECK(driving_credit_total_cents>=0);
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS driving_credit_order_id uuid UNIQUE REFERENCES student_driving_credit_topup_orders(id);

CREATE OR REPLACE FUNCTION public.prevent_student_driving_credit_edit()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$ BEGIN
 RAISE EXCEPTION 'DRIVING_CREDIT_IMMUTABLE';
END $$;
DROP TRIGGER IF EXISTS student_driving_credit_immutable ON student_driving_credit_entries;
CREATE TRIGGER student_driving_credit_immutable BEFORE UPDATE OR DELETE ON student_driving_credit_entries
FOR EACH ROW EXECUTE FUNCTION prevent_student_driving_credit_edit();

CREATE OR REPLACE FUNCTION public.student_driving_credit_balance(p_email text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('balance_cents',b.amount,'reserved_cents',h.amount,'available_cents',b.amount-h.amount)
 FROM (SELECT coalesce(sum(amount_cents),0) amount FROM student_driving_credit_entries WHERE user_email=lower(trim(p_email))) b,
 (SELECT coalesce(sum(credit_cents),0) amount FROM student_driving_credit_topup_orders
  WHERE user_email=lower(trim(p_email)) AND status IN('creating','checkout','pending_review')) h;
$$;

CREATE OR REPLACE FUNCTION public.issue_student_driving_credit(p_operation_id uuid,p_email text,p_amount_cents integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE op admin_pack_change_operations%ROWTYPE; old student_driving_credit_entries%ROWTYPE;
BEGIN
 PERFORM pg_advisory_xact_lock(20260908,1);
 PERFORM 1 FROM users WHERE lower(email)=lower(trim(p_email)) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND'; END IF;
 SELECT * INTO STRICT op FROM admin_pack_change_operations WHERE id=p_operation_id;
 IF op.user_email<>lower(trim(p_email)) OR NOT op.applied OR p_amount_cents IS NULL OR p_amount_cents<=0
    OR op.quote->>'credit_policy' IS DISTINCT FROM 'account-driving-credit-v1'
    OR (op.quote->>'credit_issued_cents')::integer IS DISTINCT FROM p_amount_cents
    OR (op.quote->>'difference_cents')::integer IS DISTINCT FROM -p_amount_cents
    OR (op.quote->>'amount_due_cents')::integer IS DISTINCT FROM 0
    OR (op.quote->>'total_cents')::integer-(op.quote->>'prior_paid_cents')::integer IS DISTINCT FROM -p_amount_cents
    OR op.paid_cents<>0 THEN RAISE EXCEPTION 'INVALID_DRIVING_CREDIT_ISSUE'; END IF;
 SELECT * INTO old FROM student_driving_credit_entries WHERE source_operation_id=p_operation_id;
 IF FOUND THEN
   IF old.user_email<>lower(trim(p_email)) OR old.amount_cents<>p_amount_cents OR old.entry_kind<>'issued' THEN RAISE EXCEPTION 'DRIVING_CREDIT_OWNER_MISMATCH'; END IF;
 ELSE
   INSERT INTO student_driving_credit_entries(user_email,amount_cents,entry_kind,source_operation_id)
   VALUES(lower(trim(p_email)),p_amount_cents,'issued',p_operation_id);
 END IF;
 RETURN student_driving_credit_balance(p_email)||jsonb_build_object('credit_issued_cents',p_amount_cents);
END $$;

CREATE OR REPLACE FUNCTION public.reserve_driving_credit_topup(p_order jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE u users%ROWTYPE; o student_driving_credit_topup_orders%ROWTYPE; balance jsonb; credit integer; total integer;
 request uuid:=(p_order->>'request_id')::uuid; v_email text:=lower(trim(p_order->>'email'));
 quantity integer:=(p_order->>'quantity')::integer; price integer:=(p_order->>'unit_amount_cents')::integer;
 minutes integer:=(p_order->>'lesson_unit_minutes')::integer; contract uuid:=nullif(p_order->>'contract_id','')::uuid;
 transmission text:=p_order->>'transmission'; payer text:=lower(trim(p_order->>'payer_email'));
 parent_id uuid:=nullif(p_order->>'parent_access_id','')::uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(20260908,1);
 SELECT * INTO STRICT u FROM users WHERE lower(users.email)=v_email FOR UPDATE;
 IF request IS NULL OR quantity IS NULL OR quantity NOT BETWEEN 1 AND 40 OR minutes IS NULL OR minutes NOT IN(45,120)
    OR transmission IS NULL OR transmission NOT IN('manual','auto') OR price IS DISTINCT FROM (CASE WHEN transmission='auto' THEN 6000 ELSE 5000 END)
    OR coalesce(payer,'')='' OR u.active_lesson_contract_id IS DISTINCT FROM contract OR u.lesson_unit_minutes IS DISTINCT FROM minutes
    OR u.transmission_type IS DISTINCT FROM transmission OR coalesce(trim(p_order->>'pack_label'),'')=''
    OR jsonb_typeof(p_order->'terms_metadata') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'INVALID_DRIVING_CREDIT_ORDER'; END IF;
 SELECT * INTO o FROM student_driving_credit_topup_orders WHERE id=request FOR UPDATE;
 IF FOUND THEN
   IF o.user_email<>v_email OR o.quantity<>quantity OR o.unit_amount_cents<>price OR o.contract_id IS DISTINCT FROM contract
      OR o.lesson_unit_minutes<>minutes OR o.transmission<>transmission OR o.payer_email<>payer
      OR o.parent_access_id IS DISTINCT FROM parent_id THEN RAISE EXCEPTION 'DRIVING_CREDIT_REQUEST_REUSED'; END IF;
   RETURN to_jsonb(o);
 END IF;
 balance:=student_driving_credit_balance(v_email);total:=quantity*price;
 IF (balance->>'available_cents')::bigint<0 OR (balance->>'balance_cents')::bigint>2147483647 THEN RAISE EXCEPTION 'DRIVING_CREDIT_BALANCE_MISMATCH'; END IF;
 credit:=least(total,(balance->>'available_cents')::integer);
 INSERT INTO student_driving_credit_topup_orders(id,user_email,quantity,unit_amount_cents,total_cents,credit_cents,amount_due_cents,
   contract_id,lesson_unit_minutes,transmission,payer_email,parent_access_id,pack_label,terms_metadata,checkout_protocol_version)
 VALUES(request,v_email,quantity,price,total,credit,total-credit,contract,minutes,transmission,payer,parent_id,p_order->>'pack_label',p_order->'terms_metadata',1) RETURNING * INTO o;
 RETURN to_jsonb(o);
END $$;

CREATE OR REPLACE FUNCTION public.attach_driving_credit_checkout(p_order_id uuid,p_checkout_session_id text,p_expires_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE o student_driving_credit_topup_orders%ROWTYPE;
BEGIN
 SELECT * INTO STRICT o FROM student_driving_credit_topup_orders WHERE id=p_order_id FOR UPDATE;
 IF p_checkout_session_id IS NULL OR p_checkout_session_id!~'^cs_[a-zA-Z0-9_]+$' OR p_expires_at IS NULL OR o.amount_due_cents<=0
    OR o.status NOT IN('creating','checkout','settled','pending_review') OR (o.checkout_session_id IS NOT NULL AND o.checkout_session_id<>p_checkout_session_id)
    THEN RAISE EXCEPTION 'DRIVING_CREDIT_CHECKOUT_MISMATCH'; END IF;
 UPDATE student_driving_credit_topup_orders SET checkout_session_id=p_checkout_session_id,checkout_expires_at=p_expires_at,
   status=CASE WHEN o.status='creating' THEN 'checkout' ELSE o.status END WHERE id=o.id RETURNING * INTO o;
 RETURN to_jsonb(o);
END $$;

CREATE OR REPLACE FUNCTION public.prepare_driving_credit_checkout(p_order_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE o student_driving_credit_topup_orders%ROWTYPE;
BEGIN
 SELECT * INTO STRICT o FROM student_driving_credit_topup_orders WHERE id=p_order_id FOR UPDATE;
 IF o.status NOT IN('creating','checkout') OR o.amount_due_cents<=0 OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR p_payload->>'mode' IS DISTINCT FROM 'payment' OR p_payload->>'customer_email' IS DISTINCT FROM o.payer_email
    OR p_payload->>'client_reference_id' IS DISTINCT FROM o.id::text OR jsonb_array_length(p_payload->'line_items')<>1
    OR (p_payload#>>'{line_items,0,quantity}')::integer IS DISTINCT FROM 1
    OR (p_payload#>>'{line_items,0,price_data,unit_amount}')::integer IS DISTINCT FROM o.amount_due_cents
    OR p_payload#>>'{line_items,0,price_data,currency}' IS DISTINCT FROM 'eur'
    OR p_payload#>>'{metadata,source}' IS DISTINCT FROM 'driving_credit_topup'
    OR p_payload#>>'{metadata,driving_credit_order_id}' IS DISTINCT FROM o.id::text
    OR p_payload#>>'{metadata,customer_email}' IS DISTINCT FROM o.user_email
    OR (p_payload#>>'{metadata,credit_used_cents}')::integer IS DISTINCT FROM o.credit_cents
    OR (p_payload#>>'{metadata,total_cents}')::integer IS DISTINCT FROM o.total_cents
    OR p_payload#>'{payment_intent_data,metadata}' IS DISTINCT FROM p_payload->'metadata'
    THEN RAISE EXCEPTION 'DRIVING_CREDIT_CHECKOUT_MISMATCH'; END IF;
 IF o.checkout_payload IS NULL THEN UPDATE student_driving_credit_topup_orders SET checkout_payload=p_payload WHERE id=o.id RETURNING * INTO o; END IF;
 RETURN o.checkout_payload;
END $$;

CREATE OR REPLACE FUNCTION public.release_driving_credit_topup(p_order_id uuid,p_checkout_session_id text,p_creation_failed boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE o student_driving_credit_topup_orders%ROWTYPE; owner text;
BEGIN
 PERFORM pg_advisory_xact_lock(20260908,1);
 SELECT user_email INTO STRICT owner FROM student_driving_credit_topup_orders WHERE id=p_order_id;
 PERFORM 1 FROM users WHERE lower(email)=owner FOR UPDATE;
 SELECT * INTO STRICT o FROM student_driving_credit_topup_orders WHERE id=p_order_id FOR UPDATE;
 IF o.status IN('settled','pending_review') THEN RAISE EXCEPTION 'DRIVING_CREDIT_ORDER_ALREADY_PAID'; END IF;
 IF p_creation_failed THEN
   IF o.checkout_session_id IS NOT NULL OR p_checkout_session_id IS NOT NULL THEN RAISE EXCEPTION 'DRIVING_CREDIT_CHECKOUT_MISMATCH'; END IF;
 ELSE
   IF p_checkout_session_id IS NULL OR o.checkout_session_id IS DISTINCT FROM p_checkout_session_id THEN RAISE EXCEPTION 'DRIVING_CREDIT_CHECKOUT_MISMATCH'; END IF;
 END IF;
 UPDATE student_driving_credit_topup_orders SET status=CASE WHEN p_creation_failed THEN 'failed' ELSE 'expired' END WHERE id=o.id;
 RETURN student_driving_credit_balance(owner)||jsonb_build_object('released',true);
END $$;

CREATE OR REPLACE FUNCTION public.settle_driving_credit_topup(p_order_id uuid,p_payment_reference text,p_amount_cents integer,p_currency text,p_event_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE o student_driving_credit_topup_orders%ROWTYPE; u users%ROWTYPE; c lesson_contracts%ROWTYPE; owner text; review boolean; available bigint;
 inv_id uuid:=gen_random_uuid();pay_id uuid:=gen_random_uuid();number text; payment_method text; credit_applied integer;
BEGIN
 PERFORM pg_advisory_xact_lock(20260908,1);
 SELECT user_email INTO STRICT owner FROM student_driving_credit_topup_orders WHERE id=p_order_id;
 SELECT * INTO STRICT u FROM users WHERE lower(email)=owner FOR UPDATE;
 SELECT * INTO STRICT o FROM student_driving_credit_topup_orders WHERE id=p_order_id FOR UPDATE;
 IF p_currency IS DISTINCT FROM 'eur' OR p_amount_cents IS DISTINCT FROM o.amount_due_cents
    OR (o.amount_due_cents=0 AND p_payment_reference IS DISTINCT FROM 'credit:'||o.id::text)
    OR (o.amount_due_cents>0 AND (p_payment_reference IS NULL OR p_payment_reference!~'^pi_[a-zA-Z0-9]+$'))
    OR coalesce(trim(p_event_id),'')='' THEN RAISE EXCEPTION 'DRIVING_CREDIT_PAYMENT_MISMATCH'; END IF;
 IF o.status IN('settled','pending_review') THEN
   IF o.payment_reference IS DISTINCT FROM p_payment_reference THEN RAISE EXCEPTION 'DRIVING_CREDIT_PAYMENT_MISMATCH'; END IF;
   RETURN o.result||jsonb_build_object('duplicate',true);
 END IF;
 IF o.status NOT IN('creating','checkout') THEN RAISE EXCEPTION 'DRIVING_CREDIT_ORDER_CLOSED'; END IF;
 IF o.contract_id IS NOT NULL THEN SELECT * INTO c FROM lesson_contracts WHERE id=o.contract_id FOR UPDATE; END IF;
 review:=u.active_lesson_contract_id IS DISTINCT FROM o.contract_id OR u.lesson_unit_minutes IS DISTINCT FROM o.lesson_unit_minutes OR u.transmission_type IS DISTINCT FROM o.transmission
   OR (o.contract_id IS NOT NULL AND (c.id IS NULL OR c.status IS DISTINCT FROM 'active' OR lower(c.user_email) IS DISTINCT FROM owner OR c.lesson_unit_minutes IS DISTINCT FROM o.lesson_unit_minutes));
 -- A completely covered order has no external receipt to retain if its contract changed.
 IF review AND o.amount_due_cents=0 THEN RAISE EXCEPTION 'CONTRACT_RECONCILIATION_REQUIRED'; END IF;
 SELECT coalesce(sum(amount_cents),0) INTO available FROM student_driving_credit_entries WHERE user_email=owner;
 IF available<o.credit_cents THEN RAISE EXCEPTION 'DRIVING_CREDIT_BALANCE_MISMATCH'; END IF;
 credit_applied:=CASE WHEN review THEN 0 ELSE o.credit_cents END;
 IF credit_applied>0 THEN
   INSERT INTO student_driving_credit_entries(user_email,amount_cents,entry_kind,topup_order_id) VALUES(owner,-credit_applied,'spent',o.id);
 END IF;
 IF NOT review THEN
   UPDATE users SET hours_goal=coalesce(hours_goal,0)+o.quantity WHERE id=u.id RETURNING * INTO u;
   IF o.contract_id IS NOT NULL THEN UPDATE lesson_contracts SET hours_goal=u.hours_goal WHERE id=o.contract_id AND status='active';
     IF NOT FOUND THEN RAISE EXCEPTION 'CONTRACT_RECONCILIATION_REQUIRED'; END IF;
   END IF;
 END IF;
 number:='FACT-CREDIT-'||replace(o.id::text,'-','');payment_method:=CASE WHEN o.amount_due_cents=0 THEN 'driving_credit' ELSE 'stripe_card_and_credit' END;
 INSERT INTO invoices(id,invoice_number,user_email,student_name,amount,payment_method,description,forfait,hours_purchased,payment_date,
   stripe_payment_intent_id,lesson_unit_minutes,lesson_contract_id,contract_review_required,driving_credit_used_cents,driving_credit_total_cents,driving_credit_order_id)
 VALUES(inv_id,number,owner,trim(concat_ws(' ',u.prenom,u.nom)),o.amount_due_cents/100.0,payment_method,o.pack_label,'heures-conduite',o.quantity,now(),
   CASE WHEN o.amount_due_cents>0 THEN p_payment_reference END,o.lesson_unit_minutes,o.contract_id,review,credit_applied,o.total_cents,o.id);
 INSERT INTO payments(id,user_email,customer_email,user_name,amount,amount_eur,currency,payment_method,payment_status,payment_id,stripe_payment_intent_id,
   pack_id,pack_label,hours_purchased,transmission_type,lesson_unit_minutes,metadata)
 VALUES(pay_id,owner,o.payer_email,trim(concat_ws(' ',u.prenom,u.nom)),o.amount_due_cents/100.0,o.amount_due_cents/100.0,'eur',payment_method,'completed',p_payment_reference,
   CASE WHEN o.amount_due_cents>0 THEN p_payment_reference END,'heures-conduite',o.pack_label,o.quantity,o.transmission,o.lesson_unit_minutes,
   jsonb_build_object('source','driving_credit_topup','invoice_id',inv_id,'driving_credit_order_id',o.id,'credit_used_cents',credit_applied,'total_cents',o.total_cents,
     'quoted_contract_id',o.contract_id,'parent_access_id',o.parent_access_id,'activation_status',CASE WHEN review THEN 'pending_review' ELSE 'active' END));
 IF o.amount_due_cents>0 THEN
   INSERT INTO stripe_payment_ledger(event_id,payment_reference,user_email,amount,source,hours_credited)
   VALUES(p_event_id,p_payment_reference,owner,o.amount_due_cents/100.0,'driving_credit_topup',CASE WHEN review THEN 0 ELSE o.quantity END);
 END IF;
 IF review THEN
   INSERT INTO support_tickets(user_email,user_name,category,subject,message,metadata,source_reference,status,updated_at)
   VALUES(owner,trim(concat_ws(' ',u.prenom,u.nom)),'pack_change','Cours payés avec avoir - contrat à rapprocher',
     'Le contrat a changé pendant le paiement. Le complément est reçu, l''avoir reste réservé et aucun cours n''est ajouté au nouveau contrat.',
     jsonb_build_object('driving_credit_order_id',o.id,'payment_reference',p_payment_reference,'amount_paid_cents',o.amount_due_cents,'credit_reserved_cents',o.credit_cents),
     'driving-credit-topup:'||o.id,'pending',now());
 END IF;
 UPDATE student_driving_credit_topup_orders SET status=CASE WHEN review THEN 'pending_review' ELSE 'settled' END,payment_reference=p_payment_reference,invoice_id=inv_id,settled_at=now(),
   result=jsonb_build_object('ok',true,'duplicate',false,'hours_available',u.hours_goal,'hours_credited',CASE WHEN review THEN 0 ELSE o.quantity END,
     'lesson_unit_minutes',o.lesson_unit_minutes,'activation_status',CASE WHEN review THEN 'pending_review' ELSE 'active' END,
     'credit_used_cents',credit_applied,'amount_paid_cents',o.amount_due_cents,'payment_reference',p_payment_reference,'invoice_id',inv_id) WHERE id=o.id RETURNING * INTO o;
 RETURN o.result||student_driving_credit_balance(owner);
END $$;

CREATE OR REPLACE FUNCTION public.mark_driving_credit_topup_checked(p_order_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp AS $$
 UPDATE student_driving_credit_topup_orders SET last_reconciled_at=now() WHERE id=p_order_id;
$$;

REVOKE ALL ON FUNCTION prevent_student_driving_credit_edit(),issue_student_driving_credit(uuid,text,integer),student_driving_credit_balance(text),
 reserve_driving_credit_topup(jsonb),attach_driving_credit_checkout(uuid,text,timestamptz),prepare_driving_credit_checkout(uuid,jsonb),release_driving_credit_topup(uuid,text,boolean),
 settle_driving_credit_topup(uuid,text,integer,text,text),mark_driving_credit_topup_checked(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION student_driving_credit_balance(text),reserve_driving_credit_topup(jsonb),attach_driving_credit_checkout(uuid,text,timestamptz),prepare_driving_credit_checkout(uuid,jsonb),
 release_driving_credit_topup(uuid,text,boolean),settle_driving_credit_topup(uuid,text,integer,text,text),mark_driving_credit_topup_checked(uuid) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
