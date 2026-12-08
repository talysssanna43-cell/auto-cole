-- Apply only after release-20260908-columns.sql and isolated concurrency tests.
-- No existing balance, lesson format, vehicle allocation or booking is backfilled.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.booking_name(p_name text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
    SELECT translate(lower(trim(coalesce(p_name, ''))),
        U&'\00e0\00e2\00e4\00e9\00e8\00ea\00eb\00ee\00ef\00f4\00f6\00f9\00fb\00fc\00e7',
        'aaaeeeeiioouuuc');
$$;

CREATE OR REPLACE FUNCTION public.booking_vehicles(p_notes text)
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
    -- A teacher can drive both transmissions; their name is not a vehicle assignment.
    SELECT coalesce(array_agg(DISTINCT matched[1] ORDER BY matched[1]),ARRAY[]::text[])
    FROM regexp_matches(lower(coalesce(p_notes,'')),'\[vehicle:(c3-1|c3-2|c4)\]','g') matched;
$$;
CREATE OR REPLACE FUNCTION public.booking_vehicle(p_notes text, p_instructor text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
    SELECT (booking_vehicles(p_notes))[1];
$$;

CREATE OR REPLACE FUNCTION public.booking_instructor_key(p_name text,p_id uuid DEFAULT NULL)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
    SELECT coalesce((SELECT 'id:'||id::text FROM public.instructors
        WHERE id=p_id OR booking_name(prenom)=booking_name(p_name) OR booking_name(prenom||' '||nom)=booking_name(p_name)
        ORDER BY (id=p_id) DESC NULLS LAST,id LIMIT 1),'name:'||booking_name(p_name));
$$;

CREATE OR REPLACE FUNCTION public.lock_planning_write()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    -- A single short planning lock covers differently named resources and time ranges.
    -- Statement triggers acquire it before row locks, including direct admin writes.
    PERFORM pg_advisory_xact_lock(20260908, 1);
    RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS planning_write_lock ON public.slots;
CREATE TRIGGER planning_write_lock BEFORE INSERT OR UPDATE OR DELETE ON public.slots
FOR EACH STATEMENT EXECUTE FUNCTION public.lock_planning_write();
DROP TRIGGER IF EXISTS planning_write_lock ON public.reservations;
CREATE TRIGGER planning_write_lock BEFORE INSERT OR UPDATE OR DELETE ON public.reservations
FOR EACH STATEMENT EXECUTE FUNCTION public.lock_planning_write();

CREATE OR REPLACE FUNCTION public.assert_booking_balance(p_res public.reservations, p_slot public.slots)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_user public.users%ROWTYPE;
    v_unit numeric;
    v_used numeric;
    v_requested numeric;
BEGIN
    IF coalesce(p_res.status, 'upcoming') NOT IN ('upcoming','booked','pending','done','completed') THEN RETURN; END IF;
    SELECT * INTO STRICT v_user FROM public.users WHERE lower(email) = lower(p_res.email) FOR UPDATE;
    v_unit := CASE WHEN v_user.lesson_unit_minutes = 45 OR
        (v_user.lesson_unit_minutes IS NULL AND lower(coalesce(v_user.forfait,'')) LIKE 'tarif-%') THEN 2700 ELSE 3600 END;
    v_requested := round(extract(epoch FROM p_slot.end_at - p_slot.start_at) / v_unit);
    IF v_requested <= 0 THEN RAISE EXCEPTION 'INVALID_SLOT_DURATION'; END IF;
    IF EXISTS (SELECT 1 FROM public.reservations r JOIN public.slots s ON s.id=r.slot_id
        WHERE lower(r.email)=lower(p_res.email) AND r.id IS DISTINCT FROM p_res.id
          AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
          AND s.start_at < p_slot.end_at AND s.end_at > p_slot.start_at) THEN
        RAISE EXCEPTION 'STUDENT_TIME_CONFLICT';
    END IF;
    SELECT coalesce(sum(greatest(0, round(extract(epoch FROM s.end_at-s.start_at)/v_unit))),0)
    INTO v_used FROM public.reservations r JOIN public.slots s ON s.id=r.slot_id
    WHERE lower(r.email)=lower(p_res.email) AND r.id IS DISTINCT FROM p_res.id
      AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed');
    IF v_used + greatest(coalesce(v_user.hours_completed_initial,0),0) + v_requested > greatest(coalesce(v_user.hours_goal,0),0) THEN
        RAISE EXCEPTION 'INSUFFICIENT_BALANCE';
    END IF;
EXCEPTION WHEN no_data_found THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND';
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_slot_resources()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_vehicles text[]; v_res public.reservations%ROWTYPE;
BEGIN
    IF NEW.end_at <= NEW.start_at THEN RAISE EXCEPTION 'INVALID_SLOT_DURATION'; END IF;
    IF TG_OP='UPDATE' AND (NEW.start_at,NEW.end_at,NEW.status,NEW.instructor,NEW.instructor_id,NEW.notes)
        IS NOT DISTINCT FROM (OLD.start_at,OLD.end_at,OLD.status,OLD.instructor,OLD.instructor_id,OLD.notes) THEN RETURN NEW; END IF;
    IF NEW.status NOT IN ('booked','permis','indisponible') THEN RETURN NEW; END IF;
    IF EXISTS (SELECT 1 FROM public.slots s WHERE s.id IS DISTINCT FROM NEW.id
        AND s.status IN ('booked','permis','indisponible')
        AND booking_instructor_key(s.instructor,s.instructor_id)=booking_instructor_key(NEW.instructor,NEW.instructor_id)
        AND s.start_at < NEW.end_at AND s.end_at > NEW.start_at) THEN
        RAISE EXCEPTION 'SLOT_NOT_AVAILABLE';
    END IF;
    v_vehicles := booking_vehicles(NEW.notes);
    IF NEW.status IN ('booked','permis') AND cardinality(v_vehicles)=0 THEN RAISE EXCEPTION 'VEHICLE_ALLOCATION_REQUIRED'; END IF;
    IF NEW.status='booked' AND cardinality(v_vehicles)<>1 THEN RAISE EXCEPTION 'INVALID_VEHICLE'; END IF;
    IF cardinality(v_vehicles)>0 AND EXISTS (SELECT 1 FROM public.slots s WHERE s.id IS DISTINCT FROM NEW.id
        AND s.status IN ('booked','permis') AND s.start_at < NEW.end_at AND s.end_at > NEW.start_at
        AND (booking_vehicles(s.notes) && v_vehicles OR cardinality(booking_vehicles(s.notes))=0)) THEN
        RAISE EXCEPTION 'VEHICLE_TIME_CONFLICT';
    END IF;
    IF TG_OP='UPDATE' AND (NEW.start_at,NEW.end_at) IS DISTINCT FROM (OLD.start_at,OLD.end_at) THEN
        FOR v_res IN SELECT * FROM public.reservations WHERE slot_id=NEW.id LOOP
            PERFORM public.assert_booking_balance(v_res,NEW);
        END LOOP;
    END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_slot_resources ON public.slots;
CREATE TRIGGER guard_slot_resources BEFORE INSERT OR UPDATE ON public.slots
FOR EACH ROW EXECUTE FUNCTION public.guard_slot_resources();

CREATE OR REPLACE FUNCTION public.guard_reservation_resources()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_slot public.slots%ROWTYPE;
BEGIN
    IF coalesce(NEW.status,'upcoming') NOT IN ('upcoming','booked','pending','done','completed') THEN RETURN NEW; END IF;
    IF TG_OP='UPDATE' AND (NEW.slot_id,lower(NEW.email)) IS NOT DISTINCT FROM (OLD.slot_id,lower(OLD.email))
        AND coalesce(OLD.status,'upcoming') IN ('upcoming','booked','pending','done','completed') THEN RETURN NEW; END IF;
    SELECT * INTO STRICT v_slot FROM public.slots WHERE id=NEW.slot_id FOR UPDATE;
    IF v_slot.status NOT IN ('available','booked') THEN RAISE EXCEPTION 'SLOT_NOT_AVAILABLE'; END IF;
    IF EXISTS (SELECT 1 FROM public.reservations r WHERE r.slot_id=NEW.slot_id AND r.id IS DISTINCT FROM NEW.id
        AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed')) THEN
        RAISE EXCEPTION 'SLOT_NOT_AVAILABLE';
    END IF;
    PERFORM public.assert_booking_balance(NEW,v_slot);
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_reservation_resources ON public.reservations;
CREATE TRIGGER guard_reservation_resources BEFORE INSERT OR UPDATE ON public.reservations
FOR EACH ROW EXECUTE FUNCTION public.guard_reservation_resources();

CREATE OR REPLACE FUNCTION public.sync_slot_status()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_slot_id uuid;
BEGIN
    v_slot_id := CASE WHEN TG_OP='DELETE' THEN OLD.slot_id ELSE NEW.slot_id END;
    UPDATE public.slots SET status = CASE WHEN EXISTS (
        SELECT 1 FROM public.reservations WHERE slot_id=v_slot_id
          AND coalesce(status,'upcoming') IN ('upcoming','booked','pending','done','completed')) THEN 'booked' ELSE 'available' END
    WHERE id=v_slot_id AND status IN ('available','booked');
    IF TG_OP='UPDATE' AND OLD.slot_id IS DISTINCT FROM NEW.slot_id THEN
        UPDATE public.slots SET status='available' WHERE id=OLD.slot_id AND status='booked'
          AND NOT EXISTS (SELECT 1 FROM public.reservations WHERE slot_id=OLD.slot_id
            AND coalesce(status,'upcoming') IN ('upcoming','booked','pending','done','completed'));
    END IF;
    RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS sync_slot_on_reservation_change ON public.reservations;
CREATE TRIGGER sync_slot_on_reservation_change AFTER INSERT OR UPDATE OR DELETE ON public.reservations
FOR EACH ROW EXECUTE FUNCTION public.sync_slot_status();

CREATE OR REPLACE FUNCTION public.book_lesson_atomic(
    p_start_at timestamptz, p_end_at timestamptz, p_instructor text, p_email text,
    p_actor_role text DEFAULT 'student', p_vehicle_id text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_user public.users%ROWTYPE; v_profile public.instructors%ROWTYPE; v_slot public.slots%ROWTYPE;
    v_slot_id uuid; v_reservation_id uuid; v_name text := booking_name(p_instructor);
    v_email text := lower(trim(p_email)); v_vehicle text; v_candidates text[];
    v_minutes numeric := extract(epoch FROM p_end_at-p_start_at)/60;
    v_local timestamp := p_start_at AT TIME ZONE 'Europe/Paris';
    v_end timestamp := p_end_at AT TIME ZONE 'Europe/Paris';
    v_day integer := extract(isodow FROM p_start_at AT TIME ZONE 'Europe/Paris');
    v_start integer; v_unit integer; v_special boolean; v_schedule jsonb; v_notes text;
BEGIN
    PERFORM pg_advisory_xact_lock(20260908,1);
    IF p_actor_role NOT IN ('student','admin') OR p_actor_role IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
    IF p_start_at IS NULL OR p_end_at IS NULL OR v_minutes <= 0 OR v_minutes > 135 OR v_name='' OR coalesce(v_email,'')='' THEN RAISE EXCEPTION 'INVALID_SLOT_DATA'; END IF;
    IF p_actor_role='student' AND p_start_at <= now() THEN RAISE EXCEPTION 'SLOT_IN_PAST'; END IF;
    IF v_day=7 THEN RAISE EXCEPTION 'SUNDAY_CLOSED'; END IF;
    SELECT * INTO v_user FROM public.users WHERE lower(email)=v_email FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND'; END IF;
    IF p_actor_role='student' AND (SELECT status FROM public.inscription_notifications WHERE lower(user_email)=v_email ORDER BY created_at DESC,id DESC LIMIT 1) IN ('pending','rejected') THEN
        RAISE EXCEPTION 'ACCOUNT_NOT_APPROVED';
    END IF;
    SELECT * INTO v_profile FROM public.instructors
    WHERE booking_name(prenom)=v_name OR booking_name(prenom || ' ' || nom)=v_name ORDER BY id LIMIT 1;
    IF v_profile.id IS NOT NULL THEN v_name:=booking_name(v_profile.prenom); END IF;
    v_unit := coalesce(v_user.lesson_unit_minutes, CASE WHEN lower(coalesce(v_user.forfait,'')) LIKE 'tarif-%' THEN 45 ELSE 120 END);
    IF (v_unit=45 AND (v_minutes NOT IN (45,90,135) OR (p_actor_role='student' AND v_minutes=135)))
        OR (v_unit<>45 AND v_minutes NOT IN (60,120)) THEN RAISE EXCEPTION 'INVALID_SLOT_DURATION'; END IF;
    v_start := extract(hour FROM v_local)*60 + extract(minute FROM v_local);
    v_special := v_name='nail' AND v_day BETWEEN 1 AND 5 AND v_start IN (900,945) AND v_minutes=45;
    IF (v_unit=45 AND v_name IN ('mylene','sammy','nail','daho') AND NOT v_special)
       OR (v_unit<>45 AND (v_name NOT IN ('mylene','sammy','nail','daho') OR v_special)) THEN RAISE EXCEPTION 'INCOMPATIBLE_PLANNING_MODE'; END IF;
    IF (v_profile.id IS NOT NULL AND NOT coalesce(v_profile.is_active,false)) OR
       (v_profile.id IS NULL AND NOT EXISTS (SELECT 1 FROM public.slots WHERE booking_name(instructor)=v_name AND status='available' AND start_at<=p_start_at AND end_at>=p_end_at)) THEN
        RAISE EXCEPTION 'INSTRUCTOR_NOT_AVAILABLE';
    END IF;
    IF p_actor_role='student' THEN
        IF v_local::date<>v_end::date OR v_local::time<'07:00'::time OR v_end::time>'19:00'::time
            OR extract(second FROM v_local)<>0 OR extract(second FROM v_end)<>0 THEN RAISE EXCEPTION 'OUTSIDE_WORKING_HOURS'; END IF;
        IF v_unit=45 AND NOT v_special AND (v_start-420)%45<>0 THEN RAISE EXCEPTION 'INVALID_SLOT_TIME'; END IF;
        IF v_unit<>45 AND (v_start-420)%60<>0 THEN RAISE EXCEPTION 'INVALID_SLOT_TIME'; END IF;
        IF v_name='nail' AND v_unit<>45 AND v_day BETWEEN 1 AND 5 AND v_start<990 AND v_start+v_minutes>900 THEN RAISE EXCEPTION 'INCOMPATIBLE_PLANNING_MODE'; END IF;
        IF v_name='daho' AND NOT ((v_day=1 AND v_start>=900) OR (v_day BETWEEN 2 AND 5 AND v_start>=1020) OR (v_day=6 AND v_start+v_minutes<=780)) THEN RAISE EXCEPTION 'OUTSIDE_WORKING_HOURS'; END IF;
        IF v_profile.work_schedule='part_time' THEN
            v_schedule := v_profile.custom_schedule -> (ARRAY['lundi','mardi','mercredi','jeudi','vendredi','samedi','dimanche'])[v_day];
            IF v_schedule IS NULL OR v_schedule->>'start' IS NULL OR v_schedule->>'end' IS NULL
                OR v_local::time < (v_schedule->>'start')::time OR v_end::time > (v_schedule->>'end')::time THEN RAISE EXCEPTION 'OUTSIDE_WORKING_HOURS'; END IF;
        END IF;
    END IF;
    SELECT * INTO v_slot FROM public.slots WHERE booking_instructor_key(instructor,instructor_id)=booking_instructor_key(p_instructor,v_profile.id) AND start_at=p_start_at
        ORDER BY (status='available'),id LIMIT 1 FOR UPDATE;
    IF v_slot.id IS NOT NULL AND v_slot.status<>'available' THEN RAISE EXCEPTION 'SLOT_NOT_AVAILABLE'; END IF;
    IF v_user.transmission_type='auto' THEN v_candidates:=ARRAY['c4'];
    ELSE v_candidates:=CASE WHEN booking_vehicle(v_slot.notes,p_instructor)='c3-2' THEN ARRAY['c3-2','c3-1'] ELSE ARRAY['c3-1','c3-2'] END; END IF;
    IF p_vehicle_id IS NOT NULL THEN
        IF NOT p_vehicle_id=ANY(v_candidates) THEN RAISE EXCEPTION 'INVALID_VEHICLE'; END IF;
        v_candidates:=ARRAY[p_vehicle_id];
    END IF;
    FOREACH v_vehicle IN ARRAY v_candidates LOOP
        EXIT WHEN NOT EXISTS (SELECT 1 FROM public.slots s WHERE s.id IS DISTINCT FROM v_slot.id AND s.status IN ('booked','permis')
            AND s.start_at<p_end_at AND s.end_at>p_start_at
            AND (v_vehicle=ANY(booking_vehicles(s.notes)) OR cardinality(booking_vehicles(s.notes))=0));
        v_vehicle:=NULL;
    END LOOP;
    IF v_vehicle IS NULL THEN RAISE EXCEPTION 'VEHICLE_TIME_CONFLICT'; END IF;
    v_notes := trim(regexp_replace(coalesce(v_slot.notes,''),'\s*\[VEHICLE(_NAME)?:[^\]]+\]','','gi')) || ' [VEHICLE:' || v_vehicle || ']';
    IF v_slot.id IS NULL THEN
        INSERT INTO public.slots(start_at,end_at,instructor,instructor_id,status,notes)
        VALUES(p_start_at,p_end_at,coalesce(v_profile.prenom,p_instructor),v_profile.id,'booked',trim(v_notes)) RETURNING id INTO v_slot_id;
    ELSE
        v_slot_id:=v_slot.id;
        UPDATE public.slots SET status='booked',end_at=p_end_at,notes=trim(v_notes) WHERE id=v_slot_id;
    END IF;
    INSERT INTO public.reservations(slot_id,email,user_id,first_name,last_name,phone,status)
    VALUES(v_slot_id,v_email,v_user.id,v_user.prenom,v_user.nom,v_user.telephone,'upcoming') RETURNING id INTO v_reservation_id;
    RETURN jsonb_build_object('ok',true,'slot_id',v_slot_id,'reservation_id',v_reservation_id);
END;
$$;
REVOKE ALL ON FUNCTION public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.book_slot(p_start_at timestamptz,p_end_at timestamptz,p_instructor text,p_email text,
    p_first_name text DEFAULT NULL,p_last_name text DEFAULT NULL,p_phone text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    IF current_app_role() NOT IN ('student','admin') THEN RETURN jsonb_build_object('ok',false,'error','AUTH_REQUIRED'); END IF;
    IF current_app_role()<>'admin' AND lower(trim(p_email))<>current_app_email() THEN RETURN jsonb_build_object('ok',false,'error','FORBIDDEN'); END IF;
    RETURN public.book_lesson_atomic(p_start_at,p_end_at,p_instructor,p_email,current_app_role());
EXCEPTION WHEN raise_exception THEN RETURN jsonb_build_object('ok',false,'error',SQLERRM);
END;
$$;
REVOKE ALL ON FUNCTION public.book_slot(timestamptz,timestamptz,text,text,text,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.book_slot(timestamptz,timestamptz,text,text,text,text,text) TO authenticated,service_role;

-- Keep validation internals off the public RPC surface.
REVOKE ALL ON FUNCTION public.assert_booking_balance(public.reservations,public.slots) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.booking_instructor_key(text,uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.guard_slot_resources() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.guard_reservation_resources() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.lock_planning_write() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.sync_slot_status() FROM PUBLIC,anon,authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
