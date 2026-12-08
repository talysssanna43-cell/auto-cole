-- Apply after release-20261116-prospect-offer-course-count.sql.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE public.prospect_offer_emails
    DROP CONSTRAINT IF EXISTS prospect_offer_category_check,
    ADD CONSTRAINT prospect_offer_category_check CHECK (
        offer_category IS NULL OR (
            source = 'admin' AND offer_category IN (
                'accelere', 'manuelle', 'automatique', 'accompagnee', 'supervisee', 'sans-permis', 'intensif'
            )
        )
    );

CREATE OR REPLACE FUNCTION public.enqueue_prospect_offer_selection(
    p_email text, p_first text, p_last text, p_approval text, p_category text,
    p_course_count integer, p_legacy boolean
)
RETURNS text LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE
    v_status text;
    v_category text;
    v_course_count smallint;
BEGIN
    IF nullif(trim(p_first), '') IS NULL OR nullif(trim(p_last), '') IS NULL
        OR p_approval IS NULL OR p_approval !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'INVALID_PROSPECT_OFFER';
    END IF;
    IF (p_category IS NULL AND NOT p_legacy) OR p_category NOT IN (
        'accelere', 'manuelle', 'automatique', 'accompagnee', 'supervisee', 'sans-permis', 'intensif'
    ) THEN
        RAISE EXCEPTION 'INVALID_OFFER_CATEGORY';
    END IF;
    IF NOT p_legacy AND NOT (CASE p_category
        WHEN 'manuelle' THEN coalesce(p_course_count IN (5, 10, 20), false)
        WHEN 'automatique' THEN coalesce(p_course_count IN (5, 10, 13), false)
        ELSE p_course_count IS NULL
    END) THEN
        RAISE EXCEPTION 'INVALID_OFFER_COURSE_COUNT';
    END IF;
    IF NOT coalesce(public.can_receive_prospect_offer(p_email), false) THEN
        RETURN 'ineligible';
    END IF;

    INSERT INTO public.prospect_offer_emails AS offer(
        email, prenom, nom, source, approval_hash, offer_category, offer_course_count
    )
    VALUES (p_email, left(trim(p_first), 100), left(trim(p_last), 100), 'admin', p_approval, p_category, p_course_count)
    ON CONFLICT(email) DO UPDATE SET
        prenom = excluded.prenom, nom = excluded.nom, source = 'admin', contact_id = NULL,
        approval_hash = excluded.approval_hash, offer_category = excluded.offer_category,
        offer_course_count = excluded.offer_course_count,
        status = 'pending', consent_at = now(), next_attempt_at = now(), last_error = NULL
        WHERE offer.status = 'review' AND offer.payload IS NULL AND offer.unsubscribed_at IS NULL
            AND (excluded.offer_category IS NOT NULL OR offer.offer_category IS NULL)
            AND (NOT p_legacy OR offer.offer_course_count IS NULL)
    RETURNING status INTO v_status;
    IF FOUND THEN
        RETURN 'queued';
    END IF;

    SELECT status, offer_category, offer_course_count INTO v_status, v_category, v_course_count
        FROM public.prospect_offer_emails WHERE email = p_email;
    IF p_category IS DISTINCT FROM v_category OR p_course_count IS DISTINCT FROM v_course_count THEN
        RETURN 'offer_exists';
    END IF;
    RETURN CASE WHEN v_status = 'sent' THEN 'sent' ELSE 'duplicate' END;
END $$;

REVOKE ALL ON FUNCTION public.enqueue_prospect_offer_selection(text,text,text,text,text,integer,boolean)
FROM PUBLIC, anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
