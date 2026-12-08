-- Apply after the flexible pack, agency payment and pack-signature migrations.
-- The existing balance, financial and signature routines remain authoritative.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SELECT pg_advisory_xact_lock(20260908,1);

DO $migration$
DECLARE
    definition text;
    renewal_anchor text := $anchor$IF mode='renewal' AND (prior<>0 OR goal<>courses) THEN RAISE EXCEPTION 'INVALID_PRIOR_PAYMENT'; END IF;$anchor$;
    unchanged_anchor text := $anchor$IF u.forfait=p_quote->>'new_pack' THEN RAISE EXCEPTION 'PACK_UNCHANGED'; END IF;$anchor$;
    validation text := $guard$
 -- ADMIN_PACK_CUSTOM_COURSE_VOLUME_20261116
 IF p_quote ? 'admin_course_override' THEN
   IF NOT EXISTS(SELECT 1 FROM public.users actor
       WHERE lower(trim(actor.email))=lower(trim(p_actor)) AND actor.is_admin IS TRUE
         AND to_jsonb(actor)->>'is_active' IS DISTINCT FROM 'false') THEN
     RAISE EXCEPTION 'CUSTOM_COURSE_VOLUME_UNAVAILABLE';
   END IF;
   IF u.lesson_unit_minutes IS DISTINCT FROM 45
       OR coalesce(to_jsonb(u)#>>'{contract_student_details,contract_framework,purpose}','personal') <> 'personal'
       OR coalesce(to_jsonb(u)#>>'{contract_student_details,contract_framework,payer}','student') NOT IN ('student','relative')
       OR to_jsonb(u)#>'{contract_student_details,professional_purpose,professional_need}' = 'true'::jsonb
       OR COALESCE(p_quote->>'new_pack','') !~ '^tarif-(chill|premium|accelere|aac|supervisee)(-auto)?(-accelere)?-[0-9]+$' THEN
     RAISE EXCEPTION 'CUSTOM_COURSE_VOLUME_UNAVAILABLE';
   END IF;
   IF courses NOT BETWEEN 1 AND 40
       OR jsonb_typeof(p_quote->'admin_course_override') IS DISTINCT FROM 'object'
       OR p_quote#>'{admin_course_override,course_count}' IS DISTINCT FROM to_jsonb(courses)
       OR p_quote#>'{admin_course_override,catalog_course_count}' IS DISTINCT FROM
           to_jsonb(substring(p_quote->>'new_pack' from '[0-9]+$')::integer) THEN
     RAISE EXCEPTION 'INVALID_CUSTOM_COURSE_COUNT';
   END IF;
   IF p_quote#>'{admin_course_override,kept_catalog_price}' IS DISTINCT FROM 'true'::jsonb THEN
     RAISE EXCEPTION 'CATALOG_PRICE_CONFIRMATION_REQUIRED';
   END IF;
 END IF;
 $guard$;
BEGIN
    IF to_regprocedure('public.admin_change_student_pack_flexible_atomic(text,jsonb,integer,text,text)') IS NULL
        OR to_regprocedure('public.admin_change_student_pack_flexible_atomic_with_contract(text,jsonb,integer,text,text)') IS NULL THEN
        RAISE EXCEPTION 'ADMIN_PACK_COURSE_VOLUME_BASELINE_REQUIRED';
    END IF;
    definition := pg_get_functiondef('public.admin_change_student_pack_flexible_atomic(text,jsonb,integer,text,text)'::regprocedure);
    IF strpos(definition, 'ADMIN_PACK_CUSTOM_COURSE_VOLUME_20261116') > 0 THEN RETURN; END IF;
    IF strpos(definition, 'ADMIN_PACK_LEGACY_BASE_PROOF_20261107') = 0
        OR strpos(definition, 'ADMIN_PACK_AGENCY_RENEWAL_V1') = 0
        OR length(definition) - length(replace(definition, renewal_anchor, '')) <> length(renewal_anchor)
        OR length(definition) - length(replace(definition, unchanged_anchor, '')) <> length(unchanged_anchor) THEN
        RAISE EXCEPTION 'ADMIN_PACK_COURSE_VOLUME_BASELINE_CHANGED';
    END IF;
    definition := replace(definition, renewal_anchor, validation || renewal_anchor);
    definition := replace(definition, unchanged_anchor, $replacement$
   IF u.forfait=p_quote->>'new_pack' AND (NOT (p_quote ? 'admin_course_override')
       OR courses IS NOT DISTINCT FROM (p_quote->>'base_courses_before')::integer) THEN
     RAISE EXCEPTION 'PACK_UNCHANGED';
   END IF;$replacement$);
    EXECUTE definition;
END;
$migration$;

DO $capabilities$
DECLARE
    definition text;
    anchor text := $anchor$'driving_credit',ready$anchor$;
BEGIN
    definition := pg_get_functiondef(to_regprocedure('public.admin_flexible_pack_change_capabilities()'));
    IF position($marker$'custom_course_volume'$marker$ in definition) > 0 THEN RETURN; END IF;
    IF definition IS NULL OR length(definition) - length(replace(definition, anchor, '')) <> length(anchor) THEN
        RAISE EXCEPTION 'ADMIN_PACK_COURSE_VOLUME_CAPABILITIES_CHANGED';
    END IF;
    EXECUTE replace(definition, anchor, anchor || $volume$,
        'custom_course_volume',ready AND EXISTS(SELECT 1 FROM pg_proc
          WHERE oid=to_regprocedure('public.admin_change_student_pack_flexible_atomic(text,jsonb,integer,text,text)')
            AND strpos(prosrc,'ADMIN_PACK_CUSTOM_COURSE_VOLUME_20261116') > 0)
          AND to_regprocedure('public.admin_change_student_pack_flexible_atomic_with_contract(text,jsonb,integer,text,text)') IS NOT NULL$volume$);
END;
$capabilities$;

NOTIFY pgrst,'reload schema';
COMMIT;
