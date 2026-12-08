-- Prefectural renewal E1501300290, signed on 11 August 2025 (page 3),
-- valid through 11 August 2030 (article 2). Keep archived contracts intact.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $approval_dates$
DECLARE current_settings jsonb;
BEGIN
    SELECT settings INTO current_settings FROM public.school_contract_settings
        WHERE id='main' FOR UPDATE;
    IF current_settings->>'approval_number' IS DISTINCT FROM 'E1501300290'
       OR coalesce(current_settings->>'approval_date','') NOT IN ('','2025-05-20','2025-08-11')
       OR coalesce(current_settings->>'approval_valid_until','') NOT IN ('','2030-05-20','2030-08-11') THEN
        RAISE EXCEPTION 'BRETEUIL_APPROVAL_SETTINGS_CHANGED';
    END IF;

    UPDATE public.school_contract_settings SET settings=settings||jsonb_build_object(
        'approval_date','2025-08-11','approval_valid_until','2030-08-11'),updated_at=now()
    WHERE id='main' AND (settings->>'approval_date' IS DISTINCT FROM '2025-08-11'
        OR settings->>'approval_valid_until' IS DISTINCT FROM '2030-08-11');
END;
$approval_dates$;

COMMIT;
