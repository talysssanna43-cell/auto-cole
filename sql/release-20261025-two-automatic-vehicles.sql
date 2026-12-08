-- Local preparation only. Does not move lessons, change allocations or balances.
-- Keep the historical c4 identifier; auto-2 is the second automatic vehicle.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SELECT pg_advisory_xact_lock(20260908,1);

ALTER TABLE public.instructors ADD COLUMN IF NOT EXISTS preferred_automatic_vehicle_id text;
DO $constraint$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.instructors'::regclass
        AND conname IN ('instructors_automatic_vehicle_valid','instructors_automatic_vehicle_fk')) THEN
        ALTER TABLE public.instructors ADD CONSTRAINT instructors_automatic_vehicle_valid
            CHECK (preferred_automatic_vehicle_id IS NULL OR preferred_automatic_vehicle_id IN ('c4','auto-2'));
    END IF;
END;
$constraint$;
COMMENT ON COLUMN public.instructors.preferred_automatic_vehicle_id IS
    'Preferred automatic car for new bookings: c4 (historical car) or auto-2. Existing bookings are unchanged.';

-- A rerun after the registry migration must retain its dynamic vehicle parser.
DO $parser$
BEGIN
    IF to_regprocedure('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)') IS NOT NULL
        AND position('DYNAMIC_VEHICLE_REGISTRY_20261026' IN pg_get_functiondef(
            'public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)'::regprocedure))>0 THEN
        IF to_regclass('public.vehicles') IS NULL OR position('[a-z0-9][a-z0-9-]{0,63}' IN pg_get_functiondef(
            'public.booking_vehicles(text)'::regprocedure))=0 THEN
            RAISE EXCEPTION 'TWO_AUTOMATIC_VEHICLES_REGISTRY_PARTIAL_STATE_REQUIRES_REVIEW';
        END IF;
        RETURN;
    END IF;
    EXECUTE $definition$
CREATE OR REPLACE FUNCTION public.booking_vehicles(p_notes text)
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $vehicles$
    SELECT coalesce(array_agg(DISTINCT matched[1] ORDER BY matched[1]),ARRAY[]::text[])
    FROM regexp_matches(lower(coalesce(p_notes,'')),'\[vehicle:(c3-1|c3-2|c4|auto-2)\]','g') matched;
$vehicles$;
    $definition$;
END;
$parser$;

-- Patch the installed function so every intervening safeguard is preserved.
-- Preserve the automatic first-available policy separately authorized and
-- installed on 26 October. An old pre-policy database retains exact selections.
-- The shared planning advisory lock and resource triggers remain unchanged.
DO $booking$
DECLARE
    definition text;
    automatic_fragment text := $automatic$IF v_user.transmission_type='auto' THEN v_candidates:=ARRAY['c4','auto-2']; -- AUTOMATIC_VEHICLE_ALLOCATION_ONLY_20261026$automatic$;
    automatic_manual text := $manual$ELSE v_candidates:=ARRAY['c3-1','c3-2']; END IF;$manual$;
    automatic_explicit text := 'NULL; -- Legacy identifiers validate transmission above; allocation stays automatic.';
    old_fragment text := $old$IF v_user.transmission_type='auto' THEN v_candidates:=ARRAY['c4'];$old$;
    new_fragment text := $new$IF v_user.transmission_type='auto' THEN
        -- TWO_AUTOMATIC_VEHICLES_20261025
        v_candidates := CASE
            WHEN booking_vehicle(v_slot.notes,p_instructor)='auto-2'
                OR (booking_vehicle(v_slot.notes,p_instructor) IS NULL AND v_profile.preferred_automatic_vehicle_id='auto-2')
            THEN ARRAY['auto-2','c4'] ELSE ARRAY['c4','auto-2'] END;$new$;
BEGIN
    IF to_regprocedure('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)') IS NULL THEN
        RAISE EXCEPTION 'TWO_AUTOMATIC_VEHICLES_BOOKING_PREREQUISITE_MISSING';
    END IF;
    definition := pg_get_functiondef('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)'::regprocedure);
    IF position('DYNAMIC_VEHICLE_REGISTRY_20261026' IN definition)>0 THEN RETURN; END IF;
    IF position('AUTOMATIC_VEHICLE_ALLOCATION_ONLY_20261026' IN definition)>0 THEN
        -- The live allocation already supports both cars. Only add the nullable
        -- instructor preference column; never undo its approved allocation rule.
        IF (length(definition)-length(replace(definition,automatic_fragment,'')))/length(automatic_fragment)<>1
            OR (length(definition)-length(replace(definition,automatic_manual,'')))/length(automatic_manual)<>1
            OR (length(definition)-length(replace(definition,automatic_explicit,'')))/length(automatic_explicit)<>1
            OR position('v_candidates:=ARRAY[p_vehicle_id];' IN definition)>0 THEN
            RAISE EXCEPTION 'TWO_AUTOMATIC_VEHICLES_AUTOMATIC_POLICY_REQUIRES_REVIEW';
        END IF;
        RETURN;
    END IF;
    IF position('TWO_AUTOMATIC_VEHICLES_20261025' IN definition)>0 THEN RETURN; END IF;
    IF position(old_fragment IN definition)=0 THEN
        RAISE EXCEPTION 'TWO_AUTOMATIC_VEHICLES_BOOKING_REQUIRES_REVIEW';
    END IF;
    EXECUTE replace(definition,old_fragment,new_fragment);
END;
$booking$;

NOTIFY pgrst,'reload schema';
COMMIT;
