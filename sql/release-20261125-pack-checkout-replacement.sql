BEGIN;

CREATE TABLE public.pack_checkout_leases (
    user_email text PRIMARY KEY,
    token uuid NOT NULL,
    expires_at timestamptz NOT NULL
);
ALTER TABLE public.pack_checkout_leases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pack_checkout_leases FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public.pack_purchase_orders ADD COLUMN paypal_capture_started_at timestamptz;

CREATE FUNCTION public.manage_pack_checkout_lease(p_email text, p_token uuid, p_acquire boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF p_acquire THEN
        INSERT INTO public.pack_checkout_leases AS existing (user_email, token, expires_at)
        VALUES (lower(trim(p_email)), p_token, now() + interval '2 minutes')
        ON CONFLICT (user_email) DO UPDATE SET token = excluded.token, expires_at = excluded.expires_at
        WHERE existing.expires_at <= now();
    ELSE
        DELETE FROM public.pack_checkout_leases WHERE user_email = lower(trim(p_email)) AND token = p_token;
    END IF;
    RETURN FOUND;
END;
$$;

CREATE FUNCTION public.set_paypal_pack_capture_started(p_order_id uuid, p_email text, p_provider_order_id text, p_started boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    UPDATE public.pack_purchase_orders
    SET paypal_capture_started_at = CASE WHEN p_started THEN coalesce(paypal_capture_started_at, now()) END
    WHERE id = p_order_id AND user_email = lower(trim(p_email)) AND provider_order_id = p_provider_order_id
      AND payment_method = 'paypal' AND status = 'awaiting_payment'
      AND (expires_at > now() OR paypal_capture_started_at IS NOT NULL)
      AND payment_reference IS NULL AND paid_at IS NULL;
    RETURN FOUND;
END;
$$;

CREATE FUNCTION public.pack_paypal_capture_pending(p_email text)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.pack_purchase_orders WHERE user_email = lower(trim(p_email))
          AND status = 'awaiting_payment' AND paypal_capture_started_at IS NOT NULL
    );
$$;

CREATE FUNCTION public.release_unpaid_pack_checkout(p_email text, p_token uuid, p_order_id uuid, p_kind text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(20260908, 1);
    PERFORM 1 FROM public.pack_checkout_leases
    WHERE user_email = lower(trim(p_email)) AND token = p_token AND expires_at > now() FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;

    IF p_kind = 'pack_purchase' THEN
        UPDATE public.pack_purchase_orders SET expires_at = least(expires_at, now())
        WHERE id = p_order_id AND user_email = lower(trim(p_email)) AND status = 'awaiting_payment'
          AND payment_reference IS NULL AND paid_at IS NULL AND paypal_capture_started_at IS NULL;
    ELSIF p_kind = 'pack_change' THEN
        UPDATE public.student_pack_change_orders SET status = 'expired', expires_at = least(expires_at, now())
        WHERE id = p_order_id AND user_email = lower(trim(p_email)) AND status = 'awaiting_payment'
          AND payment_reference IS NULL AND paid_at IS NULL;
    ELSE
        RETURN false;
    END IF;
    RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.manage_pack_checkout_lease(text,uuid,boolean),
    public.set_paypal_pack_capture_started(uuid,text,text,boolean), public.pack_paypal_capture_pending(text),
    public.release_unpaid_pack_checkout(text,uuid,uuid,text)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.manage_pack_checkout_lease(text,uuid,boolean),
    public.set_paypal_pack_capture_started(uuid,text,text,boolean), public.pack_paypal_capture_pending(text),
    public.release_unpaid_pack_checkout(text,uuid,uuid,text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
