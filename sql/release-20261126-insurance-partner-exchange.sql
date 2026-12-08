-- Circuit de transmission des prospects permis par les assureurs partenaires.
-- À appliquer après les migrations des prospects et des demandes de devis assurance.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Les catégories historiques restent valides. La contrainte s’applique immédiatement aux nouvelles écritures.
ALTER TABLE public.contact_requests DROP CONSTRAINT IF EXISTS contact_requests_lead_source_check;
ALTER TABLE public.contact_requests ADD CONSTRAINT contact_requests_lead_source_check CHECK (
    (lead_source IS NULL AND lead_source_ref IS NULL)
    OR (lead_source IS NOT NULL AND lead_source IN ('pagesjaunes', 'permifast', 'insurance_partner')
        AND lead_source_ref IS NOT NULL AND char_length(lead_source_ref) BETWEEN 1 AND 160)
) NOT VALID;

CREATE TABLE IF NOT EXISTS public.insurance_partner_referrals (
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL REFERENCES public.partner_organizations(id),
    organization_name text NOT NULL,
    authorization_at timestamptz NOT NULL,
    contact_id uuid NOT NULL UNIQUE REFERENCES public.contact_requests(id) ON DELETE CASCADE,
    pack_id text NOT NULL,
    pack_label text NOT NULL,
    consent_attested_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS insurance_partner_referrals_by_insurer
    ON public.insurance_partner_referrals(organization_id, authorization_at, consent_attested_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS insurance_partner_referrals_by_date
    ON public.insurance_partner_referrals(consent_attested_at DESC, id DESC);

ALTER TABLE public.insurance_partner_referrals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.insurance_partner_referrals FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.insurance_partner_referrals TO service_role;

CREATE OR REPLACE FUNCTION public.refer_insurance_partner_prospect(
    p_id uuid, p_organization_id uuid, p_organization_email text, p_first_name text, p_last_name text,
    p_email text, p_telephone text, p_pack_id text, p_pack_label text, p_transmission text, p_consent boolean
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE
    v_org public.partner_organizations%ROWTYPE;
    v_contact public.contact_requests%ROWTYPE;
    v_referral public.insurance_partner_referrals%ROWTYPE;
BEGIN
    IF p_id IS NULL OR p_consent IS DISTINCT FROM true OR
       coalesce(char_length(p_first_name), 0) NOT BETWEEN 1 AND 100 OR
       coalesce(char_length(p_last_name), 0) NOT BETWEEN 1 AND 100 OR
       coalesce(char_length(p_email), 0) NOT BETWEEN 3 AND 254 OR
       p_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' OR
       coalesce(char_length(p_telephone), 0) NOT BETWEEN 8 AND 16 OR
       p_telephone !~ '^[+]?[0-9]+$' OR
       p_pack_id IS NULL OR p_pack_id !~ '^tarif-[a-z0-9-]+$' OR
       coalesce(char_length(p_pack_label), 0) NOT BETWEEN 1 AND 180 OR
       p_transmission IS NULL OR p_transmission NOT IN ('manual', 'auto') THEN
        RAISE EXCEPTION 'INVALID_REFERRAL';
    END IF;

    SELECT * INTO v_org FROM public.partner_organizations
    WHERE id = p_organization_id AND email = p_organization_email AND is_active
      AND auto_insurance_authorized_at IS NOT NULL
    FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'INSURER_NOT_AUTHORIZED'; END IF;

    INSERT INTO public.contact_requests(prenom, nom, email, telephone, sujet, message, status, created_at,
        lead_source, lead_source_ref, lead_transmission, lead_request_kind, lead_reply_requested,
        newsletter, checkin_eligible, prospect_followup_consent, prospect_offer_consent,
        lead_email_consent_at, lead_email_consent_ref)
    VALUES (p_first_name, p_last_name, p_email, p_telephone, 'inscription',
        format('Orientation transmise par %s. Forfait demandé : %s.', v_org.name, p_pack_label), 'nouveau', now(),
        'insurance_partner', p_id::text, p_transmission, 'contact', false,
        false, false, false, false, NULL, NULL)
    ON CONFLICT (lead_source, lead_source_ref) DO NOTHING
    RETURNING * INTO v_contact;

    IF FOUND THEN
        INSERT INTO public.insurance_partner_referrals(id, organization_id, organization_name, authorization_at,
            contact_id, pack_id, pack_label, consent_attested_at)
        VALUES (p_id, v_org.id, v_org.name, v_org.auto_insurance_authorized_at,
            v_contact.id, p_pack_id, p_pack_label, v_contact.created_at)
        RETURNING * INTO v_referral;
    ELSE
        SELECT * INTO v_referral FROM public.insurance_partner_referrals
        WHERE id = p_id AND organization_id = v_org.id AND organization_name = v_org.name
          AND authorization_at = v_org.auto_insurance_authorized_at;
        IF NOT FOUND OR v_referral.pack_id IS DISTINCT FROM p_pack_id THEN RAISE EXCEPTION 'REFERRAL_CONFLICT'; END IF;

        SELECT * INTO v_contact FROM public.contact_requests WHERE id = v_referral.contact_id;
        IF NOT FOUND OR v_contact.prenom IS DISTINCT FROM p_first_name OR v_contact.nom IS DISTINCT FROM p_last_name
           OR v_contact.email IS DISTINCT FROM p_email OR v_contact.telephone IS DISTINCT FROM p_telephone THEN
            RAISE EXCEPTION 'REFERRAL_CONFLICT';
        END IF;
    END IF;

    RETURN jsonb_build_object('id', v_referral.id, 'created_at', v_referral.consent_attested_at,
        'first_name', v_contact.prenom, 'last_name', v_contact.nom, 'email', v_contact.email,
        'telephone', v_contact.telephone, 'pack_id', v_referral.pack_id, 'pack_label', v_referral.pack_label);
END;
$$;

CREATE OR REPLACE FUNCTION public.list_insurance_partner_referrals(
    p_organization_id uuid, p_organization_email text, p_offset integer
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
    WITH organization AS (
        SELECT id, name, auto_insurance_authorized_at FROM public.partner_organizations
        WHERE id = p_organization_id AND email = p_organization_email AND is_active
          AND auto_insurance_authorized_at IS NOT NULL
    ), page AS (
        SELECT r.id, r.consent_attested_at AS created_at, c.prenom AS first_name, c.nom AS last_name,
            c.email, c.telephone, r.pack_id, r.pack_label
        FROM organization org JOIN public.insurance_partner_referrals r ON r.organization_id = org.id
        JOIN public.contact_requests c ON c.id = r.contact_id
        WHERE r.authorization_at = org.auto_insurance_authorized_at AND r.organization_name = org.name
        ORDER BY r.consent_attested_at DESC, r.id DESC
        OFFSET greatest(p_offset, 0) LIMIT 51
    )
    SELECT jsonb_build_object('authorized', exists(SELECT 1 FROM organization),
        'referrals', (SELECT coalesce(jsonb_agg(to_jsonb(entry) ORDER BY entry.created_at DESC, entry.id DESC), '[]'::jsonb)
                      FROM (SELECT * FROM page LIMIT 50) entry),
        'has_more', (SELECT count(*) > 50 FROM page));
$$;

CREATE OR REPLACE FUNCTION public.list_insurance_partner_exchange_admin(p_action text, p_offset integer)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
    IF p_action = 'referrals' THEN
        RETURN (
            WITH page AS (
                SELECT r.id, r.consent_attested_at AS created_at, r.organization_id, r.organization_name, r.contact_id,
                    r.pack_id, r.pack_label, c.prenom AS first_name, c.nom AS last_name, c.email, c.telephone, c.status
                FROM public.insurance_partner_referrals r JOIN public.contact_requests c ON c.id = r.contact_id
                ORDER BY r.consent_attested_at DESC, r.id DESC
                OFFSET greatest(p_offset, 0) LIMIT 51
            )
            SELECT jsonb_build_object('referrals',
                (SELECT coalesce(jsonb_agg(to_jsonb(entry) ORDER BY entry.created_at DESC, entry.id DESC), '[]'::jsonb)
                 FROM (SELECT * FROM page LIMIT 50) entry),
                'has_more', (SELECT count(*) > 50 FROM page))
        );
    ELSIF p_action = 'requests' THEN
        RETURN (
            WITH page AS (
                SELECT id, created_at, details FROM public.auto_insurance_requests
                WHERE created_at > now() - interval '90 days'
                ORDER BY created_at DESC, id DESC
                OFFSET greatest(p_offset, 0) LIMIT 51
            ), entries AS (
                SELECT q.id, q.created_at,
                    jsonb_build_object('first_name', q.details->>'first_name', 'last_name', q.details->>'last_name',
                        'email', q.details->>'email', 'telephone', q.details->>'telephone') AS student,
                    jsonb_build_object('make', q.details->'vehicle'->'make', 'model', q.details->'vehicle'->'model',
                        'year', q.details->'vehicle'->'year') AS vehicle,
                    (SELECT coalesce(jsonb_agg(jsonb_build_object('id', partner.organization_id, 'name', partner.organization_name)
                            ORDER BY partner.organization_name, partner.organization_id), '[]'::jsonb)
                     FROM public.auto_insurance_request_partners partner WHERE partner.request_id = q.id) AS partners
                FROM page q ORDER BY q.created_at DESC, q.id DESC LIMIT 50
            )
            SELECT jsonb_build_object('requests',
                (SELECT coalesce(jsonb_agg(to_jsonb(entry) ORDER BY entry.created_at DESC, entry.id DESC), '[]'::jsonb)
                 FROM entries entry),
                'has_more', (SELECT count(*) > 50 FROM page))
        );
    END IF;
    RAISE EXCEPTION 'INVALID_REQUEST';
END;
$$;

REVOKE ALL ON FUNCTION public.refer_insurance_partner_prospect(uuid, uuid, text, text, text, text, text, text, text, text, boolean),
    public.list_insurance_partner_referrals(uuid, text, integer), public.list_insurance_partner_exchange_admin(text, integer)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refer_insurance_partner_prospect(uuid, uuid, text, text, text, text, text, text, text, text, boolean),
    public.list_insurance_partner_referrals(uuid, text, integer), public.list_insurance_partner_exchange_admin(text, integer)
    TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
