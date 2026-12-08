-- Individual administrative schedule exceptions. No existing lesson is changed.
BEGIN;
CREATE OR REPLACE FUNCTION public.has_planning_opening(p_start timestamptz, p_end timestamptz, p_teacher text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
    SELECT EXISTS (SELECT 1 FROM public.slots WHERE status='available'
        AND start_at=p_start AND end_at=p_end
        AND booking_name(instructor)=booking_name(p_teacher)
        AND position('[ADMIN_OPEN]' in coalesce(notes,''))>0);
$$;
REVOKE ALL ON FUNCTION public.has_planning_opening(timestamptz,timestamptz,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.has_planning_opening(timestamptz,timestamptz,text) TO service_role;

CREATE OR REPLACE FUNCTION public.admin_open_planning_slot(p_start timestamptz,p_end timestamptz,p_teacher text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
    v_slot public.slots%ROWTYPE;
    v_teacher public.instructors%ROWTYPE;
    v_label text;
    v_id uuid;
    v_minutes numeric := extract(epoch FROM p_end-p_start)/60;
BEGIN
    PERFORM pg_advisory_xact_lock(20260908,1);
    IF p_start IS NULL OR p_end IS NULL OR coalesce(trim(p_teacher),'')='' OR v_minutes NOT IN (45,60,90,120,135)
        OR (p_start AT TIME ZONE 'Europe/Paris')::date<>(p_end AT TIME ZONE 'Europe/Paris')::date
        OR (p_start AT TIME ZONE 'Europe/Paris')::time<'07:00' OR (p_end AT TIME ZONE 'Europe/Paris')::time>'19:00'
        OR extract(second FROM p_start)<>0 OR extract(second FROM p_end)<>0 THEN RAISE EXCEPTION 'INVALID_SLOT_DATA'; END IF;
    IF p_end<=now() THEN RAISE EXCEPTION 'SLOT_IN_PAST'; END IF;
    SELECT * INTO v_teacher FROM public.instructors WHERE booking_name(prenom)=booking_name(p_teacher)
        OR booking_name(prenom || ' ' || nom)=booking_name(p_teacher) ORDER BY id LIMIT 1;
    IF v_teacher.id IS NOT NULL AND NOT coalesce(v_teacher.is_active,false) THEN RAISE EXCEPTION 'INSTRUCTOR_NOT_AVAILABLE'; END IF;
    v_label := coalesce(v_teacher.prenom,p_teacher);
    IF v_teacher.id IS NULL AND NOT EXISTS(SELECT 1 FROM public.slots WHERE booking_name(instructor)=booking_name(v_label)) THEN
        RAISE EXCEPTION 'INSTRUCTOR_NOT_FOUND';
    END IF;
    FOR v_slot IN SELECT * FROM public.slots WHERE booking_name(instructor)=booking_name(v_label)
        AND start_at<p_end AND end_at>p_start FOR UPDATE LOOP
        IF v_slot.status NOT IN ('available','indisponible') OR EXISTS(SELECT 1 FROM public.reservations WHERE slot_id=v_slot.id) THEN
            RAISE EXCEPTION 'SLOT_HAS_RESERVATIONS';
        END IF;
        -- Never release an entire leave period when only one cell was requested.
        IF v_slot.start_at<>p_start OR v_slot.end_at<>p_end THEN RAISE EXCEPTION 'OVERLAPPING_BLOCK'; END IF;
        IF v_id IS NOT NULL THEN RAISE EXCEPTION 'OVERLAPPING_BLOCK'; END IF;
        v_id := v_slot.id;
    END LOOP;
    IF v_id IS NULL THEN
        INSERT INTO public.slots(start_at,end_at,instructor,instructor_id,status,notes)
            VALUES(p_start,p_end,v_label,v_teacher.id,'available','[ADMIN_OPEN]') RETURNING id INTO v_id;
    ELSE
        UPDATE public.slots SET status='available',notes=CASE WHEN position('[ADMIN_OPEN]' in coalesce(notes,''))>0
            THEN notes ELSE trim(coalesce(notes,'') || ' [ADMIN_OPEN]') END WHERE id=v_id;
    END IF;
    RETURN jsonb_build_object('ok',true,'slot_id',v_id);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_open_planning_slot(timestamptz,timestamptz,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_open_planning_slot(timestamptz,timestamptz,text) TO service_role;

-- Patch only timetable checks in the installed function, preserving all other guards.
DO $patch$
DECLARE
    definition text;
    old_text text;
    new_text text;
    pair text[];
BEGIN
    SELECT pg_get_functiondef('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)'::regprocedure) INTO definition;
    IF position('v_admin_opening' in definition)>0 THEN RETURN; END IF;
    FOREACH pair SLICE 1 IN ARRAY ARRAY[
        ['    v_start integer;', '    v_admin_opening boolean := false; v_start integer;'],
        ['    PERFORM pg_advisory_xact_lock(20260908,1);', E'    PERFORM pg_advisory_xact_lock(20260908,1);\n    v_admin_opening := public.has_planning_opening(p_start_at,p_end_at,p_instructor);'],
        ['IF v_day=7 THEN', 'IF v_day=7 AND NOT v_admin_opening THEN'],
        ['v_special := v_name=''nail'' AND v_day BETWEEN 1 AND 5', 'v_special := v_name=''nail'' AND (v_day BETWEEN 1 AND 5 OR v_admin_opening)'],
        ['IF v_name=''daho'' AND NOT (', 'IF NOT v_admin_opening AND v_name=''daho'' AND NOT ('],
        ['IF v_profile.work_schedule=''part_time'' THEN', 'IF NOT v_admin_opening AND v_profile.work_schedule=''part_time'' THEN']
    ] LOOP
        old_text := pair[1]; new_text := pair[2];
        IF position(old_text in definition)=0 THEN RAISE EXCEPTION 'OPENING_PATCH_ANCHOR_MISSING: %',old_text; END IF;
        definition := replace(definition,old_text,new_text);
    END LOOP;
    EXECUTE definition;
END;
$patch$;
DO $nail$
DECLARE definition text;
BEGIN
    SELECT pg_get_functiondef('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)'::regprocedure) INTO definition;
    IF position('v_admin_opening' in definition)=0 THEN RAISE EXCEPTION 'OPENING_PATCH_REQUIRED'; END IF;
    definition := replace(definition, 'IF v_name=''nail'' AND v_unit<>45 AND', 'IF NOT v_admin_opening AND v_name=''nail'' AND v_unit<>45 AND');
    definition := replace(definition, 'IF v_name=''nail'' AND v_start<1020 AND', 'IF NOT v_admin_opening AND v_name=''nail'' AND v_start<1020 AND');
    EXECUTE definition;
END;
$nail$;
NOTIFY pgrst,'reload schema';
COMMIT;
