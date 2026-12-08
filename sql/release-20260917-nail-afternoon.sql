-- Future bookings only: no changes to reservations, slots or balances.
-- Keep the other guards in the installed booking function intact.
BEGIN;
DO $patch$
DECLARE
    v_definition text;
    v_anchor text := '    v_special := v_name=''nail'' AND v_day BETWEEN 1 AND 5 AND v_start IN (900,945) AND v_minutes=45;';
    v_guard text := E'\n    -- Nail afternoon: only the two new-pack lessons, including admin bookings.\n    IF v_name=''nail'' AND v_start<1020 AND v_start+v_minutes>900 AND NOT v_special THEN\n        RAISE EXCEPTION ''INCOMPATIBLE_PLANNING_MODE'';\n    END IF;';
BEGIN
    SELECT pg_get_functiondef('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)'::regprocedure)
        INTO v_definition;
    IF position(v_guard IN v_definition)>0 THEN RETURN; END IF;
    IF position(v_anchor IN v_definition)=0
       OR length(v_definition)-length(replace(v_definition,v_anchor,''))<>length(v_anchor) THEN
        RAISE EXCEPTION 'NAIL_SCHEDULE_PATCH_ANCHOR_MISMATCH';
    END IF;
    EXECUTE replace(v_definition,v_anchor,v_anchor || v_guard);
END;
$patch$;
COMMIT;
