-- A paid admin amendment may cover an existing deficit. No historical data is
-- changed by installation; new-goal, payment and concurrency guards stay intact.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
SELECT pg_advisory_xact_lock(20260908,1);
DO $amendment$
DECLARE definition text; old_fragment text; new_fragment text; mode_fragment text; anchor_count integer;
BEGIN
    IF to_regprocedure('public.admin_change_student_pack_flexible_atomic(text,jsonb,integer,text,text)') IS NULL THEN
        RAISE EXCEPTION 'ADMIN_PACK_OVERDRAWN_AMENDMENT_PREREQUISITE_MISSING';
    END IF;
    definition:=pg_get_functiondef('public.admin_change_student_pack_flexible_atomic(text,jsonb,integer,text,text)'::regprocedure);
    IF position('ADMIN_PACK_OVERDRAWN_AMENDMENT_20261107' IN definition)=0 THEN
    old_fragment:=$old$IF (usage->>'invalid')::int>0 OR recorded_seconds+coalesce(u.hours_completed_initial,0)*unit_seconds>u.hours_goal*unit_seconds THEN RAISE EXCEPTION 'CONTRACT_BALANCE_MISMATCH'; END IF;$old$;
    new_fragment:=$new$-- ADMIN_PACK_OVERDRAWN_AMENDMENT_20261107
 IF (usage->>'invalid')::int>0 OR u.hours_goal IS NULL OR u.hours_goal<0
    OR coalesce(u.hours_completed_initial,0)<0 OR recorded_seconds<0
    THEN RAISE EXCEPTION 'CONTRACT_BALANCE_MISMATCH'; END IF;$new$;
    anchor_count:=(length(definition)-length(replace(definition,old_fragment,'')))/length(old_fragment);
    mode_fragment:=$old$mode:=CASE WHEN (usage->>'future')::int=0 AND recorded_seconds+coalesce(u.hours_completed_initial,0)*unit_seconds=u.hours_goal*unit_seconds THEN 'renewal' ELSE 'amendment' END;$old$;
    IF anchor_count<>1
        OR position(mode_fragment IN definition)=0
        OR position('OR remaining<0 OR (new_unit=45' IN definition)=0
        OR position('remaining_seconds:=CASE WHEN mode=''renewal'' THEN goal*unit_seconds ELSE (goal-coalesce(u.hours_completed_initial,0))*unit_seconds-recorded_seconds END;' IN definition)=0
        OR position('goal IS DISTINCT FROM u.hours_goal + (courses-(p_quote->>''base_courses_before'')::integer)*2700.0/unit_seconds' IN definition)=0 THEN
        RAISE EXCEPTION 'ADMIN_PACK_OVERDRAWN_AMENDMENT_REQUIRES_REVIEW';
    END IF;
    -- CREATE OR REPLACE retains the existing function's private ACL and all
    -- other installed rules, including exact receipts and stale-quote checks.
    definition:=replace(definition,old_fragment,new_fragment);
    -- A completed historical contract can be overdrawn. Close it with its exact
    -- original goal, aggregate and lessons; a fresh paid pack starts separately.
    definition:=replace(definition,mode_fragment,replace(mode_fragment,
        '*unit_seconds=u.hours_goal*unit_seconds','*unit_seconds>=u.hours_goal*unit_seconds'));
    EXECUTE definition;
    END IF;

    definition:=pg_get_functiondef('public.admin_change_student_pack_flexible_atomic(text,jsonb,integer,text,text)'::regprocedure);
    IF position('ADMIN_PACK_PRESERVE_ARCHIVE_METADATA_20261107' IN definition)=0 THEN
        old_fragment:=$old$UPDATE reservations SET lesson_contract_id=old_id,lesson_unit_minutes=u.lesson_unit_minutes WHERE lower(email)=lower(u.email) AND lesson_contract_id IS NULL;$old$;
        new_fragment:=$new$-- ADMIN_PACK_PRESERVE_ARCHIVE_METADATA_20261107
     UPDATE reservations SET lesson_contract_id=old_id,lesson_unit_minutes=coalesce(lesson_unit_minutes,u.lesson_unit_minutes) WHERE lower(email)=lower(u.email) AND lesson_contract_id IS NULL;$new$;
        IF (length(definition)-length(replace(definition,old_fragment,'')))/length(old_fragment)<>1 THEN
            RAISE EXCEPTION 'ADMIN_PACK_ARCHIVE_METADATA_REQUIRES_REVIEW';
        END IF;
        definition:=replace(definition,old_fragment,new_fragment);
        old_fragment:=$old$VALUES(lower(u.email),u.forfait,u.lesson_unit_minutes,u.hours_goal,coalesce(u.hours_completed_initial,0),'closed',now()) RETURNING id INTO old_id;$old$;
        new_fragment:=$new$VALUES(lower(u.email),coalesce(u.forfait,'Ancien forfait non renseigné'),u.lesson_unit_minutes,u.hours_goal,coalesce(u.hours_completed_initial,0),'closed',now()) RETURNING id INTO old_id;$new$;
        IF (length(definition)-length(replace(definition,old_fragment,'')))/length(old_fragment)<>1 THEN
            RAISE EXCEPTION 'ADMIN_PACK_ARCHIVE_LABEL_REQUIRES_REVIEW';
        END IF;
        EXECUTE replace(definition,old_fragment,new_fragment);
    END IF;
END;
$amendment$;

-- A null historical label must compare as null, within only the verified V2
-- amendment authorization. All other historic protections remain byte-for-byte.
DO $approval$
DECLARE definition text; approval text; replacement text; old_fragment text;
    first_position integer; last_position integer;
BEGIN
    IF to_regprocedure('public.protect_existing_lesson_contract()') IS NULL THEN
        RAISE EXCEPTION 'ADMIN_PACK_NULL_LABEL_PROTECTION_REQUIRED';
    END IF;
    definition:=pg_get_functiondef('public.protect_existing_lesson_contract()'::regprocedure);
    IF position('ADMIN_PACK_NULL_EXPECTED_LABEL_20261107' IN definition)>0 THEN RETURN; END IF;
    first_position:=position('-- ADMIN_FLEXIBLE_PACKS_APPROVAL_V2_BEGIN' IN definition);
    last_position:=position('-- ADMIN_FLEXIBLE_PACKS_APPROVAL_V2_END' IN definition);
    IF first_position=0 OR last_position<=first_position THEN
        RAISE EXCEPTION 'ADMIN_PACK_NULL_LABEL_APPROVAL_REQUIRES_REVIEW';
    END IF;
    approval:=substring(definition FROM first_position FOR last_position-first_position);
    old_fragment:=$old$a.quote->'expected'->>'forfait'=OLD.forfait$old$;
    IF (length(approval)-length(replace(approval,old_fragment,'')))/length(old_fragment)<>1 THEN
        RAISE EXCEPTION 'ADMIN_PACK_NULL_LABEL_APPROVAL_REQUIRES_REVIEW';
    END IF;
    replacement:=replace(approval,old_fragment,$new$-- ADMIN_PACK_NULL_EXPECTED_LABEL_20261107
        a.quote->'expected'->>'forfait' IS NOT DISTINCT FROM OLD.forfait$new$);
    EXECUTE replace(definition,approval,replacement);
END;
$approval$;
NOTIFY pgrst,'reload schema';
COMMIT;
