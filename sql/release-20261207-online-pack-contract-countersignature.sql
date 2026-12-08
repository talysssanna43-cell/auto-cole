BEGIN;
SET LOCAL lock_timeout = '5s';

-- A genuine online contract issued for the current purchase or agency pack
-- operation may use the same standing delegation as an initial enrolment.
-- No policy or signed document is modified by this migration.
CREATE FUNCTION public.current_pack_contract_for_school_approval(c public.student_contracts)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $current$
    SELECT c.contract_data#>>'{traceability,registration_origin}' = 'pack_change'
      AND c.contract_data#>>'{framework,purpose}' = 'personal'
      AND EXISTS (
          SELECT 1 FROM public.pack_contract_requirements r
          JOIN public.users u ON u.id::text = r.student_id
          WHERE r.id = CASE
              WHEN c.contract_data#>>'{traceability,pack_requirement_id}' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
              THEN (c.contract_data#>>'{traceability,pack_requirement_id}')::uuid
          END
          AND u.account_deleted_at IS NULL AND lower(u.email) = lower(c.student_email)
          AND c.student_id = r.student_id AND public.pack_contract_matches_current(r,u)
          AND c.workflow_key = 'pack-change:'||r.id||':evaluation:'||c.evaluation_id
          AND c.issued_at >= r.created_at
          AND c.contract_data#>>'{training,pack_id}' = r.pack_id
          AND c.contract_data#>>'{training,practical_lessons}' = r.courses::text
          AND c.contract_data#>>'{training,lesson_unit_minutes}' = r.lesson_unit_minutes::text
          AND c.contract_data#>>'{payment,total_due_cents}' = r.total_cents::text
      );
$current$;
REVOKE ALL ON FUNCTION public.current_pack_contract_for_school_approval(public.student_contracts)
FROM PUBLIC, anon, authenticated, service_role;

DO $update_eligibility$
DECLARE definition text := pg_get_functiondef('public.school_contract_eligible_for_automatic_approval(public.student_contracts)'::regprocedure);
    anchor text := 'public.contract_document_from_student_registration(c.contract_data)';
    channel text := 'AND c.contract_data#>>''{document,signature_channel}''=''online''';
BEGIN
    IF length(definition) - length(replace(definition,anchor,'')) <> length(anchor)
        OR length(definition) - length(replace(definition,channel,'')) <> length(channel) THEN
        RAISE EXCEPTION 'PACK_CONTRACT_AUTO_APPROVAL_BASELINE_REQUIRED';
    END IF;
    definition := replace(definition,anchor,'('||anchor||' OR public.current_pack_contract_for_school_approval(c))');
    EXECUTE replace(definition,channel,channel||$check$
   AND (c.contract_data#>>'{traceability,registration_origin}' IS DISTINCT FROM 'pack_change'
        OR public.current_pack_contract_for_school_approval(c))$check$);
    ALTER FUNCTION public.school_contract_eligible_for_automatic_approval(public.student_contracts) STABLE;
END;
$update_eligibility$;

NOTIFY pgrst,'reload schema';
COMMIT;
