BEGIN;
SET LOCAL lock_timeout = '5s';

-- Orders reserved before a CGV-aware request retain their original proof.
ALTER TABLE public.pack_purchase_orders ADD COLUMN IF NOT EXISTS terms_acceptance jsonb;
ALTER TABLE public.student_pack_change_orders ADD COLUMN IF NOT EXISTS terms_acceptance jsonb;

CREATE OR REPLACE FUNCTION public.pack_order_terms_proof(p_version text,p_sha256 text)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = pg_catalog,pg_temp AS $proof$
BEGIN
    IF p_version IS NULL OR p_version !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       OR p_sha256 IS NULL OR p_sha256 !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'INVALID_PACK_TERMS';
    END IF;
    RETURN jsonb_build_object('version',p_version,'sha256',p_sha256,'accepted_at',now());
END
$proof$;

CREATE OR REPLACE FUNCTION public.prepare_pack_purchase(
    p_email text,p_pack_id text,p_pack_label text,p_amount_cents integer,p_courses integer,
    p_transmission text,p_terms_version text,p_terms_sha256 text,p_payment_method text DEFAULT 'stripe_checkout'
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,pg_temp AS $prepare$
DECLARE
    candidates uuid[];
    prepared jsonb;
    order_id uuid;
    offered jsonb := public.pack_order_terms_proof(p_terms_version,p_terms_sha256);
    recorded jsonb;
BEGIN
    PERFORM pg_advisory_xact_lock(20260908,1);
    SELECT array_agg(id) INTO candidates FROM public.pack_purchase_orders
        WHERE user_email=lower(p_email) AND status='awaiting_payment';
    prepared := public.prepare_pack_purchase(p_email,p_pack_id,p_pack_label,p_amount_cents,p_courses,p_transmission,p_payment_method);
    order_id := (prepared->>'id')::uuid;
    IF order_id IS NULL THEN RETURN prepared; END IF;
    IF order_id = ANY(coalesce(candidates,'{}'::uuid[])) THEN
        SELECT terms_acceptance INTO recorded FROM public.pack_purchase_orders WHERE id=order_id;
    ELSE
        UPDATE public.pack_purchase_orders SET terms_acceptance=offered WHERE id=order_id RETURNING terms_acceptance INTO recorded;
    END IF;
    IF recorded IS NOT NULL AND (recorded->>'version' IS DISTINCT FROM p_terms_version
       OR recorded->>'sha256' IS DISTINCT FROM p_terms_sha256) THEN
        RAISE EXCEPTION 'PACK_TERMS_ORDER_CHANGED';
    END IF;
    RETURN prepared||jsonb_build_object('terms_acceptance',recorded);
END
$prepare$;

CREATE OR REPLACE FUNCTION public.prepare_student_pack_change(
    p_email text,p_quote jsonb,p_terms_version text,p_terms_sha256 text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,pg_temp AS $prepare$
DECLARE
    candidates uuid[];
    prepared jsonb;
    order_id uuid;
    offered jsonb := public.pack_order_terms_proof(p_terms_version,p_terms_sha256);
    recorded jsonb;
BEGIN
    PERFORM pg_advisory_xact_lock(20260908,1);
    SELECT array_agg(id) INTO candidates FROM public.student_pack_change_orders
        WHERE user_email=lower(p_email) AND status='awaiting_payment';
    prepared := public.prepare_student_pack_change(p_email,p_quote);
    order_id := (prepared->>'id')::uuid;
    IF order_id IS NULL THEN RETURN prepared; END IF;
    IF order_id = ANY(coalesce(candidates,'{}'::uuid[])) THEN
        SELECT terms_acceptance INTO recorded FROM public.student_pack_change_orders WHERE id=order_id;
    ELSE
        UPDATE public.student_pack_change_orders SET terms_acceptance=offered WHERE id=order_id RETURNING terms_acceptance INTO recorded;
    END IF;
    IF recorded IS NOT NULL AND (recorded->>'version' IS DISTINCT FROM p_terms_version
       OR recorded->>'sha256' IS DISTINCT FROM p_terms_sha256) THEN
        RAISE EXCEPTION 'PACK_TERMS_ORDER_CHANGED';
    END IF;
    RETURN prepared||jsonb_build_object('terms_acceptance',recorded);
END
$prepare$;

REVOKE ALL ON FUNCTION public.pack_order_terms_proof(text,text),
    public.prepare_pack_purchase(text,text,text,integer,integer,text,text,text,text),
    public.prepare_student_pack_change(text,jsonb,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.prepare_pack_purchase(text,text,text,integer,integer,text,text,text,text),
    public.prepare_student_pack_change(text,jsonb,text,text) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
