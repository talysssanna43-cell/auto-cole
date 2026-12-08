-- Préparation locale du circuit privé de demandes de devis d’assurance automobile.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.partner_organizations
    ADD COLUMN IF NOT EXISTS auto_insurance_authorized_at timestamptz,
    ADD COLUMN IF NOT EXISTS auto_insurance_authorized_by text;

CREATE TABLE IF NOT EXISTS public.auto_insurance_requests (
    id uuid PRIMARY KEY,
    student_id text NOT NULL,
    details jsonb NOT NULL CHECK (jsonb_typeof(details) = 'object' AND octet_length(details::text) <= 8000),
    consent_version text NOT NULL,
    partner_roster text NOT NULL CHECK (partner_roster ~ '^[a-f0-9]{32}$'),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.auto_insurance_request_partners (
    request_id uuid NOT NULL REFERENCES public.auto_insurance_requests(id) ON DELETE CASCADE,
    organization_id uuid NOT NULL REFERENCES public.partner_organizations(id),
    organization_name text NOT NULL,
    authorization_at timestamptz NOT NULL,
    PRIMARY KEY (request_id, organization_id)
);

CREATE INDEX IF NOT EXISTS auto_insurance_student_request_idx
    ON public.auto_insurance_requests(student_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS auto_insurance_partner_request_idx
    ON public.auto_insurance_request_partners(organization_id, authorization_at, request_id);
CREATE INDEX IF NOT EXISTS auto_insurance_request_expiry_idx
    ON public.auto_insurance_requests(created_at, id);
CREATE INDEX IF NOT EXISTS auto_insurance_passed_exam_idx
    ON public.exam_results(lower(trim(student_email)), exam_date DESC) WHERE result = 'passed';

ALTER TABLE public.auto_insurance_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auto_insurance_request_partners ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.auto_insurance_requests, public.auto_insurance_request_partners FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.auto_insurance_requests, public.auto_insurance_request_partners TO service_role;
GRANT DELETE ON public.auto_insurance_requests TO service_role;

CREATE OR REPLACE FUNCTION public.auto_insurance_passed_exam_date(p_student_email text)
RETURNS date
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
    SELECT max(exam_date) FROM public.exam_results
    WHERE lower(trim(student_email)) = p_student_email AND result = 'passed'
      AND exam_date <= (now() AT TIME ZONE 'Europe/Paris')::date;
$$;

CREATE OR REPLACE FUNCTION public.set_auto_insurance_partner(
    p_organization_id uuid, p_enabled boolean, p_admin_email text
) RETURNS boolean
LANGUAGE sql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
    WITH updated AS (
        UPDATE public.partner_organizations
        SET auto_insurance_authorized_at = CASE WHEN p_enabled THEN coalesce(auto_insurance_authorized_at, clock_timestamp()) END,
            auto_insurance_authorized_by = CASE WHEN p_enabled THEN coalesce(auto_insurance_authorized_by, p_admin_email) END
        WHERE id = p_organization_id AND (NOT p_enabled OR is_active)
        RETURNING id
    )
    SELECT exists(SELECT 1 FROM updated);
$$;

CREATE OR REPLACE FUNCTION public.auto_insurance_current_roster()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
    SELECT jsonb_build_object(
        'partners', coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) ORDER BY name, id), '[]'::jsonb),
        'partner_roster', md5(coalesce(jsonb_agg(jsonb_build_array(id, name, extract(epoch FROM auto_insurance_authorized_at)) ORDER BY id), '[]'::jsonb)::text)
    )
    FROM public.partner_organizations
    WHERE is_active AND auto_insurance_authorized_at IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.submit_auto_insurance_request(
    p_id uuid, p_student_id text, p_student_email text, p_details jsonb, p_partner_names jsonb, p_partner_roster text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE
    v_request public.auto_insurance_requests%ROWTYPE;
    v_roster jsonb;
    v_shared_names jsonb;
    v_created boolean;
BEGIN
    IF p_id IS NULL OR jsonb_typeof(p_details) IS DISTINCT FROM 'object'
       OR jsonb_typeof(p_partner_names) IS DISTINCT FROM 'object'
       OR p_partner_names = '{}'::jsonb OR p_partner_roster IS NULL OR p_partner_roster !~ '^[a-f0-9]{32}$'
       OR p_details->>'email' IS DISTINCT FROM p_student_email THEN
        RAISE EXCEPTION 'INVALID_REQUEST';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.users u
        WHERE u.id::text = p_student_id AND lower(trim(u.email)) = p_student_email
          AND u.account_deleted_at IS NULL AND NOT coalesce(u.is_admin, false)
          AND public.auto_insurance_passed_exam_date(p_student_email) IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'NOT_ELIGIBLE';
    END IF;

    INSERT INTO public.auto_insurance_requests(id, student_id, details, consent_version, partner_roster)
    VALUES (p_id, p_student_id, p_details, '2026-11-26-v2', p_partner_roster)
    ON CONFLICT (id) DO NOTHING
    RETURNING * INTO v_request;
    v_created := FOUND;

    IF v_created THEN
        -- Serialize roster changes with the short share transaction, including newly authorized organizations.
        LOCK TABLE public.partner_organizations IN SHARE MODE;
        SELECT public.auto_insurance_current_roster() INTO v_roster;
        SELECT jsonb_object_agg(partner->>'id', partner->>'name') INTO v_shared_names
        FROM jsonb_array_elements(v_roster->'partners') AS partner;
        IF v_roster->>'partner_roster' IS DISTINCT FROM p_partner_roster OR v_shared_names IS DISTINCT FROM p_partner_names THEN
            RAISE EXCEPTION 'INSURER_LIST_CHANGED';
        END IF;

        INSERT INTO public.auto_insurance_request_partners(request_id, organization_id, organization_name, authorization_at)
        SELECT v_request.id, o.id, o.name, o.auto_insurance_authorized_at
        FROM public.partner_organizations o
        WHERE o.is_active AND o.auto_insurance_authorized_at IS NOT NULL;
    ELSE
        SELECT * INTO v_request FROM public.auto_insurance_requests WHERE id = p_id;
        SELECT jsonb_object_agg(organization_id::text, organization_name) INTO v_shared_names
        FROM public.auto_insurance_request_partners WHERE request_id = p_id;
        IF v_request.student_id IS DISTINCT FROM p_student_id OR v_request.details IS DISTINCT FROM p_details
           OR v_request.partner_roster IS DISTINCT FROM p_partner_roster OR v_shared_names IS DISTINCT FROM p_partner_names THEN
            RAISE EXCEPTION 'REQUEST_CONFLICT';
        END IF;
    END IF;

    RETURN jsonb_build_object('id', v_request.id, 'created_at', v_request.created_at,
        'partners', (SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name) ORDER BY name, id)
                     FROM jsonb_each_text(v_shared_names) AS partner(id, name)));
END;
$$;

CREATE OR REPLACE FUNCTION public.list_auto_insurance_partner_requests(
    p_organization_id uuid, p_organization_email text, p_offset integer
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE v_org public.partner_organizations%ROWTYPE;
BEGIN
    SELECT * INTO v_org FROM public.partner_organizations
    WHERE id = p_organization_id AND email = p_organization_email AND is_active
      AND auto_insurance_authorized_at IS NOT NULL;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('authorized', false, 'requests', '[]'::jsonb, 'has_more', false);
    END IF;

    RETURN (
        WITH page AS (
            SELECT request.id, request.created_at, request.details
            FROM public.auto_insurance_request_partners partner
            JOIN public.auto_insurance_requests request ON request.id = partner.request_id
            WHERE partner.organization_id = v_org.id AND partner.organization_name = v_org.name
              AND partner.authorization_at = v_org.auto_insurance_authorized_at
              AND request.created_at > now() - interval '90 days'
            ORDER BY request.created_at DESC, request.id DESC
            OFFSET greatest(p_offset, 0) LIMIT 51
        )
        SELECT jsonb_build_object('authorized', true,
            'requests', (SELECT coalesce(jsonb_agg(to_jsonb(entry) ORDER BY entry.created_at DESC, entry.id DESC), '[]'::jsonb)
                         FROM (SELECT * FROM page LIMIT 50) entry),
            'has_more', (SELECT count(*) > 50 FROM page))
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.purge_auto_insurance_requests(p_limit integer DEFAULT 80)
RETURNS integer
LANGUAGE sql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
    WITH expired AS (
        SELECT id FROM public.auto_insurance_requests WHERE created_at <= now() - interval '90 days'
        ORDER BY created_at, id
        LIMIT least(greatest(coalesce(p_limit, 80), 1), 500)
    ), purged AS (
        DELETE FROM public.auto_insurance_requests request USING expired
        WHERE request.id = expired.id RETURNING request.id
    )
    SELECT count(*)::integer FROM purged;
$$;

REVOKE ALL ON FUNCTION public.auto_insurance_passed_exam_date(text), public.set_auto_insurance_partner(uuid, boolean, text),
    public.auto_insurance_current_roster(), public.submit_auto_insurance_request(uuid, text, text, jsonb, jsonb, text),
    public.list_auto_insurance_partner_requests(uuid, text, integer), public.purge_auto_insurance_requests(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.auto_insurance_passed_exam_date(text), public.set_auto_insurance_partner(uuid, boolean, text),
    public.auto_insurance_current_roster(), public.submit_auto_insurance_request(uuid, text, text, jsonb, jsonb, text),
    public.list_auto_insurance_partner_requests(uuid, text, integer), public.purge_auto_insurance_requests(integer) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
