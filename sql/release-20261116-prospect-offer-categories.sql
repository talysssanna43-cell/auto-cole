-- Apply after release-20261110-prospect-offers.sql.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE public.prospect_offer_emails ADD COLUMN IF NOT EXISTS offer_category text;
ALTER TABLE public.prospect_offer_emails
    DROP CONSTRAINT IF EXISTS prospect_offer_category_check,
    ADD CONSTRAINT prospect_offer_category_check CHECK (
        offer_category IS NULL OR (
            source = 'admin' AND offer_category IN (
                'accelere', 'manuelle', 'automatique', 'accompagnee', 'sans-permis', 'intensif'
            )
        )
    );

CREATE OR REPLACE FUNCTION public.enqueue_admin_prospect_offer(
    p_email text, p_first text, p_last text, p_approval text, p_category text
)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='5s' AS $$
DECLARE
    v_status text;
    v_category text;
BEGIN
    IF nullif(trim(p_first), '') IS NULL OR nullif(trim(p_last), '') IS NULL
        OR p_approval IS NULL OR p_approval !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'INVALID_PROSPECT_OFFER';
    END IF;
    IF p_category IS NOT NULL AND p_category NOT IN (
        'accelere', 'manuelle', 'automatique', 'accompagnee', 'sans-permis', 'intensif'
    ) THEN
        RAISE EXCEPTION 'INVALID_OFFER_CATEGORY';
    END IF;
    IF NOT coalesce(public.can_receive_prospect_offer(p_email), false) THEN
        RETURN 'ineligible';
    END IF;

    INSERT INTO public.prospect_offer_emails AS offer(email, prenom, nom, source, approval_hash, offer_category)
    VALUES (p_email, left(trim(p_first), 100), left(trim(p_last), 100), 'admin', p_approval, p_category)
    ON CONFLICT(email) DO UPDATE SET
        prenom = excluded.prenom, nom = excluded.nom, source = 'admin', contact_id = NULL,
        approval_hash = excluded.approval_hash, offer_category = excluded.offer_category,
        status = 'pending', consent_at = now(), next_attempt_at = now(), last_error = NULL
        WHERE offer.status = 'review' AND offer.payload IS NULL AND offer.unsubscribed_at IS NULL
            AND (excluded.offer_category IS NOT NULL OR offer.offer_category IS NULL)
    RETURNING status INTO v_status;
    IF FOUND THEN
        RETURN 'queued';
    END IF;

    SELECT status, offer_category INTO v_status, v_category FROM public.prospect_offer_emails WHERE email = p_email;
    IF p_category IS DISTINCT FROM v_category THEN
        RETURN 'offer_exists';
    END IF;
    RETURN CASE WHEN v_status = 'sent' THEN 'sent' ELSE 'duplicate' END;
END $$;

-- Keep the original signature for callers that still enqueue the generic offer.
CREATE OR REPLACE FUNCTION public.enqueue_admin_prospect_offer(p_email text, p_first text, p_last text, p_approval text)
RETURNS text LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='5s' AS $$
    SELECT CASE result WHEN 'offer_exists' THEN 'duplicate' ELSE result END
    FROM public.enqueue_admin_prospect_offer(p_email, p_first, p_last, p_approval, NULL) AS r(result)
$$;

REVOKE ALL ON FUNCTION public.enqueue_admin_prospect_offer(text,text,text,text),
    public.enqueue_admin_prospect_offer(text,text,text,text,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.enqueue_admin_prospect_offer(text,text,text,text),
    public.enqueue_admin_prospect_offer(text,text,text,text,text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
