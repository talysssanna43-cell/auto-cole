-- Approved scope: automatic allocation of the two automatic cars and the two
-- manual cars. The published admin sends a legacy car identifier; it now
-- validates the transmission, while the allocator picks the first free car.
-- BA order: c4 then auto-2. BM order: c3-1 then c3-2.
-- Only two function bodies change. No tables, instructor preferences,
-- timetables, costs, balances or existing bookings are changed.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SELECT pg_advisory_xact_lock(20260908,1);

DO $automatic_vehicle_allocation$
DECLARE
    parser_definition text;
    booking_definition text;
    parser_old text := '(c3-1|c3-2|c4)';
    parser_new text := '(c3-1|c3-2|c4|auto-2)';
    allocation_old text := $old$IF v_user.transmission_type='auto' THEN v_candidates:=ARRAY['c4'];$old$;
    allocation_new text := $new$IF v_user.transmission_type='auto' THEN v_candidates:=ARRAY['c4','auto-2']; -- AUTOMATIC_VEHICLE_ALLOCATION_ONLY_20261026$new$;
    manual_old text := $old$ELSE v_candidates:=CASE WHEN booking_vehicle(v_slot.notes,p_instructor)='c3-2' THEN ARRAY['c3-2','c3-1'] ELSE ARRAY['c3-1','c3-2'] END; END IF;$old$;
    manual_new text := $new$ELSE v_candidates:=ARRAY['c3-1','c3-2']; END IF;$new$;
    explicit_old text := $old$v_candidates:=ARRAY[p_vehicle_id];$old$;
    explicit_new text := $new$NULL; -- Legacy identifiers validate transmission above; allocation stays automatic.$new$;
BEGIN
    IF to_regprocedure('public.booking_vehicles(text)') IS NULL
        OR to_regprocedure('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)') IS NULL THEN
        RAISE EXCEPTION 'AUTOMATIC_VEHICLE_ALLOCATION_PREREQUISITE_MISSING';
    END IF;
    parser_definition := pg_get_functiondef('public.booking_vehicles(text)'::regprocedure);
    booking_definition := pg_get_functiondef('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)'::regprocedure);
    IF position('AUTOMATIC_VEHICLE_ALLOCATION_ONLY_20261026' IN booking_definition)>0 THEN
        IF position(parser_new IN parser_definition)=0 THEN
            RAISE EXCEPTION 'AUTOMATIC_VEHICLE_ALLOCATION_PARTIAL_STATE_REQUIRES_REVIEW';
        END IF;
        RETURN;
    END IF;
    IF position(allocation_old IN booking_definition)=0
        OR (length(booking_definition)-length(replace(booking_definition,allocation_old,'')))/length(allocation_old)<>1
        OR position(parser_old IN parser_definition)=0
        OR (length(parser_definition)-length(replace(parser_definition,parser_old,'')))/length(parser_old)<>1
        OR position(manual_old IN booking_definition)=0
        OR (length(booking_definition)-length(replace(booking_definition,manual_old,'')))/length(manual_old)<>1
        OR position(explicit_old IN booking_definition)=0
        OR (length(booking_definition)-length(replace(booking_definition,explicit_old,'')))/length(explicit_old)<>1 THEN
        RAISE EXCEPTION 'AUTOMATIC_VEHICLE_ALLOCATION_REQUIRES_REVIEW';
    END IF;
    EXECUTE replace(parser_definition,parser_old,parser_new);
    EXECUTE replace(replace(replace(booking_definition,allocation_old,allocation_new),manual_old,manual_new),explicit_old,explicit_new);
END;
$automatic_vehicle_allocation$;

NOTIFY pgrst,'reload schema';
COMMIT;
