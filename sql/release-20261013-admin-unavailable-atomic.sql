-- Transactional administrative unavailability. No existing planning row is
-- changed by installation; rows are changed only by an authenticated API call.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.admin_block_unavailable(
    p_start_at timestamptz, p_end_at timestamptz, p_instructor text,
    p_reason text DEFAULT 'Indisponible')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $block$
DECLARE
    teacher public.instructors%ROWTYPE;
    existing public.slots%ROWTYPE;
    result_slot public.slots%ROWTYPE;
    teacher_count integer;
    legacy_labels text[];
    teacher_label text;
    teacher_key text;
    affected jsonb;
    original jsonb;
    remainders jsonb := '[]'::jsonb;
    remainder jsonb;
    anchor_id uuid;
    removed_ids jsonb := '[]'::jsonb;
BEGIN
    -- Use the same lock as bookings, exams and resource-guard statement triggers.
    -- It is taken before every observation, so retries cannot race the first write.
    PERFORM pg_advisory_xact_lock(20260908,1);
    IF p_start_at IS NULL OR p_end_at IS NULL OR p_end_at<=p_start_at
        OR p_end_at-p_start_at>interval '24 hours'
        OR length(trim(coalesce(p_instructor,''))) NOT BETWEEN 1 AND 120
        OR length(coalesce(p_reason,''))>500 THEN
        RAISE EXCEPTION 'INVALID_SLOT_DATA';
    END IF;
    IF p_end_at<=now() THEN RAISE EXCEPTION 'SLOT_IN_PAST'; END IF;

    SELECT count(*) INTO teacher_count FROM public.instructors
        WHERE is_active=true AND (public.booking_name(prenom)=public.booking_name(p_instructor)
            OR public.booking_name(concat_ws(' ',prenom,nom))=public.booking_name(p_instructor));
    IF teacher_count>1 THEN RAISE EXCEPTION 'AMBIGUOUS_INSTRUCTOR'; END IF;
    IF teacher_count=1 THEN
        SELECT * INTO teacher FROM public.instructors
            WHERE is_active=true AND (public.booking_name(prenom)=public.booking_name(p_instructor)
                OR public.booking_name(concat_ws(' ',prenom,nom))=public.booking_name(p_instructor));
        teacher_label:=coalesce(nullif(trim(teacher.prenom),''),trim(p_instructor));
        teacher_key:='id:'||teacher.id::text;
    ELSE
        -- Historical planning names remain usable only when already stored.
        -- This preserves Nail's historical admin planning without inventing a profile.
        SELECT array_agg(label ORDER BY label) INTO legacy_labels FROM
            (SELECT DISTINCT trim(instructor) label FROM public.slots
                WHERE public.booking_name(instructor)=public.booking_name(p_instructor)
                    AND trim(coalesce(instructor,''))<>'') labels;
        IF coalesce(cardinality(legacy_labels),0)=0 THEN RAISE EXCEPTION 'INSTRUCTOR_NOT_FOUND'; END IF;
        IF cardinality(legacy_labels)>1 THEN RAISE EXCEPTION 'AMBIGUOUS_INSTRUCTOR'; END IF;
        teacher_label:=legacy_labels[1];
        teacher_key:=public.booking_instructor_key(teacher_label,NULL);
    END IF;

    -- Lock all aliases of the same teacher, including old rows without an id.
    PERFORM s.id FROM public.slots s
        WHERE public.booking_instructor_key(s.instructor,s.instructor_id)=teacher_key
            AND s.start_at<p_end_at AND s.end_at>p_start_at
        ORDER BY s.id FOR UPDATE;
    IF EXISTS (SELECT 1 FROM public.slots s JOIN public.reservations r ON r.slot_id=s.id
        WHERE public.booking_instructor_key(s.instructor,s.instructor_id)=teacher_key
            AND s.start_at<p_end_at AND s.end_at>p_start_at
            AND public.booking_name(coalesce(r.status,'upcoming')) NOT IN ('cancelled','canceled','annulee')) THEN
        RAISE EXCEPTION 'RESERVATION_EXISTS';
    END IF;

    SELECT * INTO result_slot FROM public.slots s
        WHERE public.booking_instructor_key(s.instructor,s.instructor_id)=teacher_key
            AND s.status='indisponible' AND s.start_at<=p_start_at AND s.end_at>=p_end_at
        ORDER BY s.start_at,s.id LIMIT 1;
    IF FOUND AND NOT EXISTS (SELECT 1 FROM public.slots s
        WHERE public.booking_instructor_key(s.instructor,s.instructor_id)=teacher_key
            AND s.start_at<p_end_at AND s.end_at>p_start_at
            AND s.status NOT IN ('available','indisponible')) THEN
        RETURN jsonb_build_object('ok',true,'slot_id',result_slot.id,'already_blocked',true,
            'removedSlotIds','[]'::jsonb,
            'slot',jsonb_build_object('id',result_slot.id,'start_at',result_slot.start_at,'end_at',result_slot.end_at,
                'instructor',result_slot.instructor,'instructor_id',result_slot.instructor_id,
                'status',result_slot.status,'notes',result_slot.notes));
    END IF;
    IF EXISTS (SELECT 1 FROM public.slots s
        WHERE public.booking_instructor_key(s.instructor,s.instructor_id)=teacher_key
            AND s.start_at<p_end_at AND s.end_at>p_start_at AND s.status<>'available') THEN
        RAISE EXCEPTION 'SLOT_NOT_AVAILABLE';
    END IF;
    -- Even a cancelled reservation is a historical record: never change its slot.
    IF EXISTS (SELECT 1 FROM public.slots s JOIN public.reservations r ON r.slot_id=s.id
        WHERE public.booking_instructor_key(s.instructor,s.instructor_id)=teacher_key
            AND s.start_at<p_end_at AND s.end_at>p_start_at) THEN
        RAISE EXCEPTION 'SLOT_HAS_RESERVATIONS';
    END IF;

    SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.start_at,s.id),'[]'::jsonb) INTO affected
        FROM public.slots s WHERE public.booking_instructor_key(s.instructor,s.instructor_id)=teacher_key
            AND s.start_at<p_end_at AND s.end_at>p_start_at;
    SELECT s.id INTO anchor_id FROM public.slots s
        WHERE public.booking_instructor_key(s.instructor,s.instructor_id)=teacher_key
            AND s.start_at=p_start_at AND s.status='available' ORDER BY s.id LIMIT 1;

    FOR original IN SELECT value FROM jsonb_array_elements(affected) LOOP
        existing:=jsonb_populate_record(NULL::public.slots,original);
        IF existing.end_at>p_end_at THEN
            remainders:=remainders||jsonb_build_array(jsonb_build_object(
                'start_at',p_end_at,'end_at',existing.end_at,'instructor',existing.instructor,
                'instructor_id',existing.instructor_id,'notes',existing.notes));
        END IF;
        IF existing.id=anchor_id THEN
            -- Keep both the id and the historical label to avoid the unique
            -- (start_at,instructor) collision when a 90-minute opening is split.
            UPDATE public.slots SET end_at=p_end_at,status='indisponible',
                notes='INDISPONIBLE - '||coalesce(p_reason,'Indisponible') WHERE id=existing.id
                RETURNING * INTO result_slot;
        ELSIF existing.start_at<p_start_at THEN
            UPDATE public.slots SET end_at=p_start_at WHERE id=existing.id;
        ELSE
            -- Only empty available rows are removed; histories were checked above.
            DELETE FROM public.slots WHERE id=existing.id;
            removed_ids:=removed_ids||jsonb_build_array(existing.id);
        END IF;
    END LOOP;
    IF anchor_id IS NULL THEN
        INSERT INTO public.slots(start_at,end_at,instructor,instructor_id,status,notes)
            VALUES(p_start_at,p_end_at,teacher_label,teacher.id,'indisponible',
                'INDISPONIBLE - '||coalesce(p_reason,'Indisponible')) RETURNING * INTO result_slot;
    END IF;

    FOR remainder IN SELECT value FROM jsonb_array_elements(remainders)
        ORDER BY (value->>'end_at')::timestamptz DESC LOOP
        IF EXISTS (SELECT 1 FROM public.slots s
            WHERE public.booking_instructor_key(s.instructor,s.instructor_id)=teacher_key
                AND s.status IN ('available','indisponible','booked','permis')
                AND s.start_at<=(remainder->>'start_at')::timestamptz
                AND s.end_at>=(remainder->>'end_at')::timestamptz) THEN
            -- Keep a neighbour that already covers the entire remainder, with
            -- its current status and history. Never reopen occupied time.
            CONTINUE;
        END IF;
        IF EXISTS (SELECT 1 FROM public.slots s
            WHERE public.booking_instructor_key(s.instructor,s.instructor_id)=teacher_key
                AND s.start_at<(remainder->>'end_at')::timestamptz
                AND s.end_at>(remainder->>'start_at')::timestamptz) THEN
            -- Do not overwrite an occupied or partially overlapping neighbour.
            -- The transaction rolls back every earlier edit before returning a conflict.
            RAISE EXCEPTION 'SLOT_NOT_AVAILABLE';
        END IF;
        INSERT INTO public.slots(start_at,end_at,instructor,instructor_id,status,notes)
            VALUES((remainder->>'start_at')::timestamptz,(remainder->>'end_at')::timestamptz,
                remainder->>'instructor',(remainder->>'instructor_id')::uuid,'available',remainder->>'notes');
    END LOOP;

    RETURN jsonb_build_object('ok',true,'slot_id',result_slot.id,'already_blocked',false,
        'removedSlotIds',removed_ids,
        'slot',jsonb_build_object('id',result_slot.id,'start_at',result_slot.start_at,'end_at',result_slot.end_at,
            'instructor',result_slot.instructor,'instructor_id',result_slot.instructor_id,
            'status',result_slot.status,'notes',result_slot.notes));
END;
$block$;
REVOKE ALL ON FUNCTION public.admin_block_unavailable(timestamptz,timestamptz,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_block_unavailable(timestamptz,timestamptz,text,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
