-- Scope: recognise only the second automatic vehicle (auto-2) and make it
-- available to the existing atomic booking allocator. No tables, instructor
-- settings, timetables, costs, balances or existing bookings are changed.
-- An explicit vehicle choice stays exact; an unselected automatic vehicle is
-- allocated to c4 first, then auto-2 if c4 is already occupied.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SELECT pg_advisory_xact_lock(20260908,1);

DO $second_automatic_car$
DECLARE
    parser_definition text;
    booking_definition text;
    parser_old text := '(c3-1|c3-2|c4)';
    parser_new text := '(c3-1|c3-2|c4|auto-2)';
    booking_old text := $old$IF v_user.transmission_type='auto' THEN v_candidates:=ARRAY['c4'];$old$;
    booking_new text := $new$IF v_user.transmission_type='auto' THEN
        -- SECOND_AUTOMATIC_CAR_ONLY_20261026
        v_candidates := CASE WHEN booking_vehicle(v_slot.notes,p_instructor)='auto-2'
            THEN ARRAY['auto-2','c4'] ELSE ARRAY['c4','auto-2'] END;$new$;
BEGIN
    IF to_regprocedure('public.booking_vehicles(text)') IS NULL
        OR to_regprocedure('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)') IS NULL THEN
        RAISE EXCEPTION 'SECOND_AUTOMATIC_CAR_PREREQUISITE_MISSING';
    END IF;
    parser_definition := pg_get_functiondef('public.booking_vehicles(text)'::regprocedure);
    booking_definition := pg_get_functiondef('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)'::regprocedure);
    IF position('SECOND_AUTOMATIC_CAR_ONLY_20261026' IN booking_definition)>0 THEN
        IF position(parser_new IN parser_definition)=0 THEN
            RAISE EXCEPTION 'SECOND_AUTOMATIC_CAR_PARTIAL_STATE_REQUIRES_REVIEW';
        END IF;
        RETURN;
    END IF;
    -- Match the audited allocation fragment exactly and preserve all other
    -- clauses, SECURITY DEFINER, ACLs, locks and triggers of the installed code.
    IF position(booking_old IN booking_definition)=0
        OR (length(booking_definition)-length(replace(booking_definition,booking_old,'')))/length(booking_old)<>1
        OR position(parser_old IN parser_definition)=0
        OR (length(parser_definition)-length(replace(parser_definition,parser_old,'')))/length(parser_old)<>1 THEN
        RAISE EXCEPTION 'SECOND_AUTOMATIC_CAR_REQUIRES_REVIEW';
    END IF;
    EXECUTE replace(parser_definition,parser_old,parser_new);
    EXECUTE replace(booking_definition,booking_old,booking_new);
END;
$second_automatic_car$;

NOTIFY pgrst,'reload schema';
COMMIT;
