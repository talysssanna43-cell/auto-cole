-- CANDIDATE ONLY: requires the owner's separate approval of legacy-admin
-- compatibility. The published admin cannot distinguish automatic cars and
-- always sends c4. For that admin-only BA request, c4 means first available
-- automatic car: c4, then auto-2. An explicit auto-2 choice remains strict.
-- Scope remains two function bodies. No tables, instructor preferences,
-- timetables, costs, balances or existing bookings are changed.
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
    explicit_old text := $old$v_candidates:=ARRAY[p_vehicle_id];$old$;
    explicit_new text := $new$-- SECOND_AUTOMATIC_CAR_LEGACY_ADMIN_20261026
        IF p_actor_role='admin' AND v_user.transmission_type='auto' AND p_vehicle_id='c4' THEN
            v_candidates:=ARRAY['c4','auto-2'];
        ELSE v_candidates:=ARRAY[p_vehicle_id]; END IF;$new$;
BEGIN
    IF to_regprocedure('public.booking_vehicles(text)') IS NULL
        OR to_regprocedure('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)') IS NULL THEN
        RAISE EXCEPTION 'SECOND_AUTOMATIC_CAR_PREREQUISITE_MISSING';
    END IF;
    parser_definition := pg_get_functiondef('public.booking_vehicles(text)'::regprocedure);
    booking_definition := pg_get_functiondef('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)'::regprocedure);
    IF position('SECOND_AUTOMATIC_CAR_LEGACY_ADMIN_20261026' IN booking_definition)>0 THEN
        IF position(parser_new IN parser_definition)=0
            OR position('SECOND_AUTOMATIC_CAR_ONLY_20261026' IN booking_definition)=0 THEN
            RAISE EXCEPTION 'SECOND_AUTOMATIC_CAR_PARTIAL_STATE_REQUIRES_REVIEW';
        END IF;
        RETURN;
    END IF;
    IF position(booking_old IN booking_definition)=0
        OR (length(booking_definition)-length(replace(booking_definition,booking_old,'')))/length(booking_old)<>1
        OR position(parser_old IN parser_definition)=0
        OR (length(parser_definition)-length(replace(parser_definition,parser_old,'')))/length(parser_old)<>1
        OR position(explicit_old IN booking_definition)=0
        OR (length(booking_definition)-length(replace(booking_definition,explicit_old,'')))/length(explicit_old)<>1 THEN
        RAISE EXCEPTION 'SECOND_AUTOMATIC_CAR_REQUIRES_REVIEW';
    END IF;
    EXECUTE replace(parser_definition,parser_old,parser_new);
    EXECUTE replace(replace(booking_definition,booking_old,booking_new),explicit_old,explicit_new);
END;
$second_automatic_car$;

NOTIFY pgrst,'reload schema';
COMMIT;
