-- Prepared locally; do not apply without an explicitly authorized release.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.admin_block_unavailable(
    p_start_at timestamptz, p_end_at timestamptz, p_instructor text, p_reason text DEFAULT 'Indisponible')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE teacher public.instructors%ROWTYPE; existing public.slots%ROWTYPE; result_id uuid; matches integer;
BEGIN
    PERFORM pg_advisory_xact_lock(20260908,1);
    IF p_start_at IS NULL OR p_end_at IS NULL OR p_end_at<=p_start_at
        OR p_end_at-p_start_at>interval '24 hours' OR length(coalesce(p_reason,''))>500 THEN
        RAISE EXCEPTION 'INVALID_SLOT_DATA';
    END IF;
    IF p_end_at<=now() THEN RAISE EXCEPTION 'SLOT_IN_PAST'; END IF;
    SELECT count(*) INTO matches FROM public.instructors
        WHERE is_active=true AND (booking_name(prenom)=booking_name(p_instructor) OR booking_name(prenom||' '||nom)=booking_name(p_instructor));
    IF matches=0 THEN RAISE EXCEPTION 'INSTRUCTOR_NOT_FOUND'; END IF;
    IF matches>1 THEN RAISE EXCEPTION 'AMBIGUOUS_INSTRUCTOR'; END IF;
    SELECT * INTO teacher FROM public.instructors
        WHERE is_active=true AND (booking_name(prenom)=booking_name(p_instructor) OR booking_name(prenom||' '||nom)=booking_name(p_instructor));
    -- Refuse occupied intervals even if an old slot has an inconsistent available status.
    IF EXISTS (SELECT 1 FROM public.slots s JOIN public.reservations r ON r.slot_id=s.id
        WHERE booking_instructor_key(s.instructor,s.instructor_id)='id:'||teacher.id::text
        AND s.start_at<p_end_at AND s.end_at>p_start_at
        AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed')) THEN
        RAISE EXCEPTION 'RESERVATION_EXISTS';
    END IF;
    SELECT * INTO existing FROM public.slots s
        WHERE booking_instructor_key(s.instructor,s.instructor_id)='id:'||teacher.id::text
        AND s.start_at=p_start_at AND s.end_at=p_end_at AND s.status='indisponible' FOR UPDATE;
    IF FOUND THEN RETURN jsonb_build_object('ok',true,'slot_id',existing.id,'already_blocked',true); END IF;
    IF EXISTS (SELECT 1 FROM public.slots s
        WHERE booking_instructor_key(s.instructor,s.instructor_id)='id:'||teacher.id::text
        AND s.start_at<p_end_at AND s.end_at>p_start_at AND s.status IN ('booked','permis','indisponible')) THEN
        RAISE EXCEPTION 'SLOT_NOT_AVAILABLE';
    END IF;
    SELECT * INTO existing FROM public.slots s
        WHERE booking_instructor_key(s.instructor,s.instructor_id)='id:'||teacher.id::text
        AND s.start_at=p_start_at AND s.status='available' FOR UPDATE;
    IF FOUND THEN
        IF EXISTS (SELECT 1 FROM public.reservations WHERE slot_id=existing.id) THEN RAISE EXCEPTION 'RESERVATION_EXISTS'; END IF;
        UPDATE public.slots SET end_at=p_end_at,status='indisponible',notes='INDISPONIBLE - '||coalesce(p_reason,'Indisponible')
            WHERE id=existing.id RETURNING id INTO result_id;
    ELSE
        INSERT INTO public.slots(start_at,end_at,instructor,instructor_id,status,notes)
            VALUES(p_start_at,p_end_at,teacher.prenom,teacher.id,'indisponible','INDISPONIBLE - '||coalesce(p_reason,'Indisponible'))
            RETURNING id INTO result_id;
    END IF;
    RETURN jsonb_build_object('ok',true,'slot_id',result_id,'already_blocked',false);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_block_unavailable(timestamptz,timestamptz,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_block_unavailable(timestamptz,timestamptz,text,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
