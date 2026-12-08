-- LOCAL PREPARATION ONLY. No automatic contract activation or historical backfill.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS contract_review_required boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS public.pack_purchase_orders (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_email text NOT NULL,
    pack_id text NOT NULL,
    pack_label text NOT NULL,
    amount_cents integer NOT NULL CHECK (amount_cents > 0),
    courses integer NOT NULL CHECK (courses > 0),
    lesson_unit_minutes integer NOT NULL DEFAULT 45 CHECK (lesson_unit_minutes = 45),
    transmission text NOT NULL CHECK (transmission IN ('auto', 'manual')),
    previous_contract jsonb NOT NULL,
    status text NOT NULL DEFAULT 'awaiting_payment' CHECK (status IN ('awaiting_payment', 'paid_pending_review')),
    payment_reference text UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL DEFAULT now() + interval '1 hour',
    paid_at timestamptz,
    CHECK ((status = 'awaiting_payment' AND payment_reference IS NULL AND paid_at IS NULL)
        OR (status = 'paid_pending_review' AND payment_reference IS NOT NULL AND paid_at IS NOT NULL))
);
ALTER TABLE public.pack_purchase_orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pack_purchase_orders FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.pack_purchase_orders TO service_role;
CREATE INDEX IF NOT EXISTS pack_purchase_orders_student ON public.pack_purchase_orders(user_email, created_at DESC);

CREATE OR REPLACE FUNCTION public.protect_existing_lesson_contract()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    IF (NEW.forfait IS DISTINCT FROM OLD.forfait OR NEW.lesson_unit_minutes IS DISTINCT FROM OLD.lesson_unit_minutes)
        AND (coalesce(OLD.hours_completed_initial, 0) > 0
            OR EXISTS (SELECT 1 FROM reservations WHERE lower(email) = lower(OLD.email))
            OR EXISTS (SELECT 1 FROM sessions WHERE user_id = OLD.id)) THEN
        RAISE EXCEPTION 'CONTRACT_RECONCILIATION_REQUIRED';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.protect_existing_lesson_contract() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS protect_existing_lesson_contract ON public.users;
CREATE TRIGGER protect_existing_lesson_contract BEFORE UPDATE OF forfait, lesson_unit_minutes ON public.users
FOR EACH ROW EXECUTE FUNCTION public.protect_existing_lesson_contract();

CREATE OR REPLACE FUNCTION public.prepare_pack_purchase(p_email text, p_pack_id text, p_pack_label text,
    p_amount_cents integer, p_courses integer, p_transmission text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE u users%ROWTYPE; o pack_purchase_orders%ROWTYPE;
BEGIN
    IF p_pack_id NOT LIKE 'tarif-%' OR p_amount_cents IS NULL OR p_amount_cents <= 0 OR
        p_courses IS NULL OR p_courses <= 0 OR p_transmission NOT IN ('auto', 'manual') THEN
        RAISE EXCEPTION 'INVALID_PACK_ORDER';
    END IF;
    SELECT * INTO STRICT u FROM users WHERE lower(email) = lower(trim(p_email)) FOR UPDATE;
    IF EXISTS (SELECT 1 FROM pack_purchase_orders WHERE user_email = lower(u.email) AND status = 'paid_pending_review') THEN
        RAISE EXCEPTION 'PAID_PACK_AWAITING_REVIEW';
    END IF;
    SELECT * INTO o FROM pack_purchase_orders WHERE user_email = lower(u.email)
        AND pack_id = p_pack_id AND amount_cents = p_amount_cents AND courses = p_courses
        AND transmission = p_transmission AND status = 'awaiting_payment'
        AND expires_at > now() + interval '31 minutes' ORDER BY created_at DESC LIMIT 1;
    IF o.id IS NULL THEN
        IF EXISTS (SELECT 1 FROM pack_purchase_orders WHERE user_email=lower(u.email)
            AND status='awaiting_payment' AND expires_at>now()) THEN
            RAISE EXCEPTION 'PACK_CHECKOUT_ALREADY_OPEN';
        END IF;
        INSERT INTO pack_purchase_orders(user_email, pack_id, pack_label, amount_cents, courses, transmission, previous_contract)
        VALUES(lower(u.email), p_pack_id, p_pack_label, p_amount_cents, p_courses, p_transmission,
            jsonb_build_object('user_id', u.id, 'forfait', u.forfait, 'hours_goal', u.hours_goal,
                'hours_completed_initial', u.hours_completed_initial, 'lesson_unit_minutes', u.lesson_unit_minutes,
                'transmission_type', u.transmission_type, 'active_lesson_contract_id', to_jsonb(u)->'active_lesson_contract_id')) RETURNING * INTO o;
    END IF;
    RETURN jsonb_build_object('id', o.id, 'pack_label', o.pack_label, 'amount_cents', o.amount_cents, 'expires_at', o.expires_at);
END;
$$;

CREATE OR REPLACE FUNCTION public.record_paid_pack_purchase(p_order_id uuid, p_email text,
    p_payment_reference text, p_event_id text, p_amount_cents integer, p_currency text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE o pack_purchase_orders%ROWTYPE; v_name text; v_ticket uuid;
BEGIN
    SELECT * INTO STRICT o FROM pack_purchase_orders WHERE id = p_order_id FOR UPDATE;
    IF lower(trim(p_email)) IS DISTINCT FROM o.user_email OR p_amount_cents IS DISTINCT FROM o.amount_cents
        OR p_currency IS DISTINCT FROM 'eur' OR p_payment_reference IS NULL OR p_payment_reference !~ '^pi_[a-zA-Z0-9]+$' THEN
        RAISE EXCEPTION 'PACK_PAYMENT_MISMATCH';
    END IF;
    IF o.status IN ('paid_pending_review','active') THEN
        IF o.payment_reference IS DISTINCT FROM p_payment_reference THEN RAISE EXCEPTION 'PACK_ALREADY_PAID'; END IF;
        RETURN jsonb_build_object('ok', true, 'duplicate', true, 'activation_status', CASE WHEN o.status='active' THEN 'active' ELSE 'pending_review' END, 'order_id', o.id);
    END IF;
    SELECT concat_ws(' ', prenom, nom) INTO STRICT v_name FROM users WHERE lower(email) = o.user_email;
    INSERT INTO stripe_payment_ledger(event_id, payment_reference, user_email, amount, source, hours_credited)
    VALUES(p_event_id, p_payment_reference, o.user_email, o.amount_cents / 100.0, 'pack_purchase', 0);
    INSERT INTO payments(user_email, customer_email, user_name, amount, amount_eur, currency,
        payment_method, payment_status, payment_id, stripe_payment_intent_id, pack_id, pack_label,
        hours_purchased, transmission_type, lesson_unit_minutes, metadata)
    VALUES(o.user_email, o.user_email, v_name, o.amount_cents / 100.0, o.amount_cents / 100.0, 'eur',
        'stripe_checkout', 'completed', p_payment_reference, p_payment_reference, o.pack_id, o.pack_label,
        o.courses, o.transmission, 45, jsonb_build_object('source', 'pack_purchase', 'order_id', o.id, 'activation_status', 'pending_review'));
    INSERT INTO invoices(invoice_number, user_email, student_name, amount, payment_method, description,
        forfait, hours_purchased, payment_date, stripe_payment_intent_id, lesson_unit_minutes, contract_review_required)
    VALUES('FACT-PACK-' || replace(o.id::text, '-', ''), o.user_email, v_name, o.amount_cents / 100.0,
        'stripe_checkout', o.pack_label || ' - nouveau pack, activation en attente de validation du releve',
        o.pack_id, o.courses, now(), p_payment_reference, 45, true);
    INSERT INTO support_tickets(user_email, user_name, category, subject, message, metadata, source_reference, status, updated_at)
    VALUES(o.user_email, v_name, 'pack_change', 'Nouveau pack paye - releve a valider',
        'Paiement Stripe confirme. Nouveau pack distinct de l''ancien contrat. Rapprocher le releve avant activation : aucun solde, cours ou forfait existant n''a ete modifie.',
        jsonb_build_object('order_id', o.id, 'from_pack', o.previous_contract->>'forfait', 'to_pack', o.pack_id,
            'payment_status', 'paid', 'activation_status', 'pending_review', 'amount_paid', o.amount_cents / 100.0,
            'payment_reference', p_payment_reference), 'pack-purchase:' || o.id::text, 'pending', now()) RETURNING id INTO v_ticket;
    UPDATE pack_purchase_orders SET status = 'paid_pending_review', payment_reference = p_payment_reference, paid_at = now() WHERE id = o.id;
    RETURN jsonb_build_object('ok', true, 'duplicate', false, 'activation_status', 'pending_review', 'order_id', o.id, 'request_id', v_ticket);
END;
$$;
REVOKE ALL ON FUNCTION public.prepare_pack_purchase(text,text,text,integer,integer,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_paid_pack_purchase(uuid,text,text,text,integer,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_pack_purchase(text,text,text,integer,integer,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_paid_pack_purchase(uuid,text,text,text,integer,text) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
