-- Additive bridge for known historical hourly packs with incomplete metadata.
-- Installation changes no student, balance, reservation, invoice or payment.
-- Apply with the compatible Netlify code; no frontend or SQL auto-publication.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$ BEGIN
 IF to_regprocedure('public.admin_change_student_pack_flexible_atomic(text,jsonb,integer,text,text)') IS NULL
    OR to_regprocedure('public.contract_usage(text,uuid,integer)') IS NULL
    OR to_regclass('public.lesson_contract_reconciliations') IS NULL
    THEN RAISE EXCEPTION 'LEGACY_PROFILE_CHANGE_PREREQUISITES_REQUIRED'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.confirm_known_legacy_lesson_profile(
 p_email text, p_expected jsonb, p_actor text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE u users%ROWTYPE; unit integer; transmission text; usage jsonb; before_doc jsonb; after_doc jsonb;
BEGIN
 IF coalesce(trim(p_actor),'')='' OR p_expected IS NULL THEN RAISE EXCEPTION 'INVALID_PROFILE_CONFIRMATION'; END IF;
 PERFORM pg_advisory_xact_lock(20260908,1);
 SELECT * INTO STRICT u FROM users WHERE lower(email)=lower(trim(p_email)) FOR UPDATE;
 IF lower(trim(coalesce(u.forfait,''))) NOT IN ('boite-auto','20h','chill','zen','accelere','aac')
    THEN RAISE EXCEPTION 'LESSON_FORMAT_REQUIRED'; END IF;
 IF u.forfait IS DISTINCT FROM p_expected->>'forfait'
    OR u.hours_goal IS DISTINCT FROM (p_expected->>'hours_goal')::numeric
    OR coalesce(u.hours_completed_initial,0) IS DISTINCT FROM (p_expected->>'hours_completed_initial')::numeric
    OR u.lesson_unit_minutes IS DISTINCT FROM (p_expected->>'lesson_unit_minutes')::integer
    OR u.transmission_type IS DISTINCT FROM p_expected->>'transmission_type'
    OR u.active_lesson_contract_id IS DISTINCT FROM (p_expected->>'active_lesson_contract_id')::uuid
    THEN RAISE EXCEPTION 'STALE_PACK_CHANGE'; END IF;
 unit:=coalesce(u.lesson_unit_minutes,120);
 IF unit NOT IN (45,120) THEN RAISE EXCEPTION 'LESSON_FORMAT_REQUIRED'; END IF;
 transmission:=CASE WHEN lower(trim(u.forfait))='boite-auto' THEN 'auto'
    WHEN u.transmission_type IN ('auto','manual') THEN u.transmission_type ELSE 'manual' END;
 usage:=contract_usage(u.email,u.active_lesson_contract_id,unit);
 IF (usage->>'used')::numeric IS DISTINCT FROM (p_expected->>'used')::numeric
    OR (usage->>'future')::integer IS DISTINCT FROM (p_expected->>'future')::integer
    OR (usage->>'invalid')::integer IS DISTINCT FROM (p_expected->>'invalid')::integer
    THEN RAISE EXCEPTION 'STALE_PACK_CHANGE'; END IF;
 -- Metadata confirmation preserves the existing hourly accounting, including
 -- an already-overdrawn historical balance. The financial transaction retains
 -- its independent overdrawn-balance guard before any new purchase is applied.
 IF (usage->>'invalid')::integer<>0 OR u.hours_goal IS NULL OR u.hours_goal<0
    OR coalesce(u.hours_completed_initial,0)<0
    OR EXISTS(SELECT 1 FROM reservations r WHERE lower(r.email)=lower(u.email)
       AND r.lesson_contract_id IS NOT DISTINCT FROM u.active_lesson_contract_id
       AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
       AND r.lesson_unit_minutes IS NOT NULL AND r.lesson_unit_minutes<>unit)
    THEN RAISE EXCEPTION 'CONTRACT_BALANCE_MISMATCH'; END IF;
 IF u.active_lesson_contract_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM lesson_contracts c WHERE c.id=u.active_lesson_contract_id
    AND lower(c.user_email)=lower(u.email) AND c.status='active' AND c.lesson_unit_minutes=unit)
    THEN RAISE EXCEPTION 'CONTRACT_FORMAT_IMMUTABLE'; END IF;
 before_doc:=jsonb_build_object('forfait',u.forfait,'hours_goal',u.hours_goal,
    'hours_completed_initial',u.hours_completed_initial,'lesson_unit_minutes',u.lesson_unit_minutes,
    'transmission_type',u.transmission_type,'active_lesson_contract_id',u.active_lesson_contract_id);
 after_doc:=before_doc||jsonb_build_object('lesson_unit_minutes',unit,'transmission_type',transmission);
 IF before_doc IS DISTINCT FROM after_doc THEN
   INSERT INTO lesson_contract_reconciliations(user_email,actor_email,evidence,before_state,after_state)
   VALUES(lower(u.email),p_actor,
     'Known historical hourly pack; recorded durations and contract checked. Missing format and unambiguous automatic transmission confirmed; all balances and lessons preserved.',
     before_doc,after_doc);
   UPDATE users SET lesson_unit_minutes=unit,transmission_type=transmission WHERE id=u.id;
 END IF;
 RETURN jsonb_build_object('ok',true,'lesson_unit_minutes',unit,'transmission_type',transmission);
END $$;

CREATE OR REPLACE FUNCTION public.admin_change_legacy_student_pack_atomic(
 p_actor text,p_quote jsonb,p_paid_cents integer,p_payment_method text,p_payment_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF lower(trim(coalesce(p_actor,''))) IS DISTINCT FROM p_quote->>'actor'
    OR p_quote->>'version' IS DISTINCT FROM '20261007-auto-balance'
    OR p_quote->>'balance_policy' IS DISTINCT FROM 'admin-flexible-v2'
    OR jsonb_typeof(p_quote->'profile_metadata_before') IS DISTINCT FROM 'object'
    THEN RAISE EXCEPTION 'INVALID_PROFILE_CONFIRMATION'; END IF;
 PERFORM pg_advisory_xact_lock(20260908,1);
 -- The existing transaction validates duplicate request IDs, exact quote and payment.
 -- Do this before normalizing again: a successful prior request has changed the profile.
 IF EXISTS(SELECT 1 FROM admin_pack_change_operations WHERE id=(p_quote->>'request_id')::uuid) THEN
   RETURN admin_change_student_pack_flexible_atomic(p_actor,p_quote,p_paid_cents,p_payment_method,p_payment_reference);
 END IF;
 PERFORM confirm_known_legacy_lesson_profile(p_quote->>'email',p_quote->'profile_metadata_before',p_actor);
 -- One transaction: financial failure also rolls back the metadata confirmation.
 RETURN admin_change_student_pack_flexible_atomic(p_actor,p_quote,p_paid_cents,p_payment_method,p_payment_reference);
END $$;

CREATE OR REPLACE FUNCTION public.admin_legacy_profile_change_capabilities()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('legacy_profile_metadata',
   to_regprocedure('public.confirm_known_legacy_lesson_profile(text,jsonb,text)') IS NOT NULL
   AND to_regprocedure('public.admin_change_legacy_student_pack_atomic(text,jsonb,integer,text,text)') IS NOT NULL
   AND to_regprocedure('public.admin_change_student_pack_flexible_atomic(text,jsonb,integer,text,text)') IS NOT NULL,
   'version','20261012');
$$;

REVOKE ALL ON FUNCTION public.confirm_known_legacy_lesson_profile(text,jsonb,text),
 public.admin_change_legacy_student_pack_atomic(text,jsonb,integer,text,text),
 public.admin_legacy_profile_change_capabilities() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_known_legacy_lesson_profile(text,jsonb,text),
 public.admin_change_legacy_student_pack_atomic(text,jsonb,integer,text,text),
 public.admin_legacy_profile_change_capabilities() TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
