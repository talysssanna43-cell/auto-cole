-- Apply after the organization access, Friday sessions, candidate and insurance migrations.
-- Preserve the installed versions of these routines, including the Friday candidate fields.
BEGIN;

DO $patch$
DECLARE
    change record;
    definition text;
BEGIN
    FOR change IN
        SELECT * FROM (VALUES
            ('public.friday_code_update(date,text,uuid,text,jsonb)',
             'AND o.email = lower(btrim(p_actor))',
             'AND (o.email = lower(btrim(p_actor)) OR public.partner_organization_member_active(o.id,p_actor))'),
            ('public.submit_partner_candidate_profile(uuid,uuid,jsonb,text)',
             'IF NOT FOUND OR lower(btrim(p_actor)) IS DISTINCT FROM org.email THEN',
             'IF NOT FOUND OR (lower(btrim(p_actor)) IS DISTINCT FROM org.email AND NOT public.partner_organization_member_active(org.id,p_actor)) THEN'),
            ('public.submit_partner_candidate_profile(uuid,uuid,jsonb,text)',
             'v_email,v_profile->>''telephone'',org.email)',
             'v_email,v_profile->>''telephone'',lower(btrim(p_actor)))'),
            ('public.submit_partner_candidate_profile(uuid,uuid,jsonb,text)',
             'v_profile,v_hash,v_organization,org.email)',
             'v_profile,v_hash,v_organization,lower(btrim(p_actor)))'),
            ('public.refer_insurance_partner_prospect(uuid,uuid,text,text,text,text,text,text,text,text,boolean)',
             'AND email = p_organization_email AND is_active',
             'AND (email = p_organization_email OR public.partner_organization_member_active(id,p_organization_email)) AND is_active'),
            ('public.list_insurance_partner_referrals(uuid,text,integer)',
             'AND email = p_organization_email AND is_active',
             'AND (email = p_organization_email OR public.partner_organization_member_active(id,p_organization_email)) AND is_active'),
            ('public.list_auto_insurance_partner_requests(uuid,text,integer)',
             'AND email = p_organization_email AND is_active',
             'AND (email = p_organization_email OR public.partner_organization_member_active(id,p_organization_email)) AND is_active')
        ) AS patches(signature, old_fragment, new_fragment)
    LOOP
        definition := pg_get_functiondef(to_regprocedure(change.signature));
        IF definition IS NULL THEN
            RAISE EXCEPTION 'Missing prerequisite routine %', change.signature;
        END IF;
        IF strpos(definition, change.new_fragment) > 0 THEN
            CONTINUE;
        END IF;
        IF strpos(definition, change.old_fragment) = 0 THEN
            RAISE EXCEPTION 'Unexpected definition for %', change.signature;
        END IF;
        EXECUTE replace(definition, change.old_fragment, change.new_fragment);
    END LOOP;
END;
$patch$;

COMMIT;
