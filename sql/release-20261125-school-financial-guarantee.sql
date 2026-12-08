-- Attestation Groupama du 25 novembre 2026, agrément E1501300290.
-- Le formulaire et le générateur doivent accepter une date de renouvellement facultative.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $financial_guarantee$
DECLARE
    current_settings jsonb;
    guarantee_settings constant jsonb := jsonb_build_object(
        'financial_guarantee', 'Oui',
        'guarantor_name', 'Groupama Assurance-crédit & Caution',
        'guarantor_address', '8-10 rue d’Astorg, 75008 Paris',
        'guarantor_reference', '',
        'guarantee_contract_number', '4000719326',
        'guarantee_valid_from', '2026-11-24',
        'guarantee_valid_until', '2027-12-31',
        'guarantee_amount', '46 000 €',
        'guarantee_renewal_date', ''
    );
BEGIN
    SELECT settings INTO current_settings
    FROM public.school_contract_settings WHERE id = 'main' FOR UPDATE;

    IF current_settings->>'approval_number' IS DISTINCT FROM 'E1501300290' THEN
        RAISE EXCEPTION 'BRETEUIL_SCHOOL_SETTINGS_MISSING_OR_UNEXPECTED';
    END IF;

    IF current_settings @> guarantee_settings THEN
        RETURN;
    END IF;

    IF current_settings->>'guarantee_valid_from' > '2026-11-24'
        OR current_settings->>'guarantee_valid_until' > '2027-12-31'
        OR (current_settings->>'guarantee_valid_from' = '2026-11-24'
            AND nullif(current_settings->>'guarantee_renewal_date', '') IS NOT NULL) THEN
        RAISE EXCEPTION 'BRETEUIL_GUARANTEE_SETTINGS_CHANGED';
    END IF;

    UPDATE public.school_contract_settings
    SET settings = current_settings || guarantee_settings, updated_at = now()
    WHERE id = 'main';
END;
$financial_guarantee$;

COMMIT;
