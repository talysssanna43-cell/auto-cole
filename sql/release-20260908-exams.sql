-- Same planning lock as lessons: the candidate, slot and vehicles commit together.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE OR REPLACE FUNCTION public.book_exam_block_atomic(
    p_start_at timestamptz,p_end_at timestamptz,p_instructor text,p_location text,
    p_candidates jsonb,p_actor_email text,p_register_email text DEFAULT NULL,p_request_id text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_slot public.slots%ROWTYPE; v_profile public.instructors%ROWTYPE;
    v_data jsonb; v_candidates jsonb:='[]'; v_candidate jsonb; v_vehicles text[]:=ARRAY[]::text[];
    v_manual text; v_existing text[]; v_end timestamptz; v_exam public.driving_exam_dates%ROWTYPE;
    v_slot_id uuid; v_date date:= (p_start_at AT TIME ZONE 'Europe/Paris')::date; v_markers text;
BEGIN
    PERFORM pg_advisory_xact_lock(20260908,1);
    IF p_start_at IS NULL OR p_end_at IS NULL OR p_end_at<=p_start_at OR p_start_at<=now()
       OR (p_end_at AT TIME ZONE 'Europe/Paris')::date<>v_date OR p_end_at-p_start_at>interval '12 hours'
       OR p_location IS NULL OR p_location NOT IN ('Aubagne','Saint-Henri','Salon','Aix-en-Provence')
       OR coalesce(trim(p_actor_email),'')='' OR jsonb_typeof(p_candidates) IS DISTINCT FROM 'array'
       OR jsonb_array_length(p_candidates) NOT BETWEEN 1 AND 12 THEN RAISE EXCEPTION 'INVALID_EXAM_DATE'; END IF;
    SELECT * INTO v_profile FROM instructors WHERE booking_name(prenom)=booking_name(p_instructor)
        OR booking_name(prenom||' '||nom)=booking_name(p_instructor) ORDER BY id LIMIT 1;
    IF NOT FOUND OR NOT coalesce(v_profile.is_active,true) THEN RAISE EXCEPTION 'INSTRUCTOR_NOT_AVAILABLE'; END IF;
    SELECT * INTO v_slot FROM slots WHERE start_at=p_start_at
        AND booking_instructor_key(instructor,instructor_id)=booking_instructor_key(p_instructor,v_profile.id)
        ORDER BY id LIMIT 1 FOR UPDATE;
    IF v_slot.id IS NOT NULL AND v_slot.status NOT IN ('available','permis') THEN RAISE EXCEPTION 'EXAM_SLOT_ALREADY_BOOKED'; END IF;
    v_end:=greatest(p_end_at,CASE WHEN v_slot.status='permis' THEN v_slot.end_at END);
    IF v_slot.status='permis' THEN
        IF left(v_slot.notes,13)<>'PERMIS_JSON::' THEN RAISE EXCEPTION 'EXAM_NOTES_REQUIRE_REVIEW'; END IF;
        v_data:=substring(v_slot.notes from 14)::jsonb;
        IF v_data->>'location' IS DISTINCT FROM p_location THEN RAISE EXCEPTION 'EXAM_LOCATION_CONFLICT'; END IF;
        v_candidates:=coalesce(v_data->'candidates','[]');
    END IF;
    FOR v_candidate IN SELECT value FROM jsonb_array_elements(p_candidates) LOOP
        IF coalesce(trim(v_candidate->>'email'),'')='' OR coalesce(trim(v_candidate->>'name'),'')=''
           OR v_candidate->>'transmission' IS NULL OR v_candidate->>'transmission' NOT IN ('BM','BA') THEN RAISE EXCEPTION 'INVALID_EXAM_CANDIDATE'; END IF;
        IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_candidates) c WHERE lower(c->>'email')=lower(v_candidate->>'email')) THEN
            v_candidates:=v_candidates||jsonb_build_array(v_candidate);
        END IF;
    END LOOP;
    IF EXISTS(SELECT 1 FROM jsonb_array_elements(v_candidates) c WHERE c->>'transmission' IS NULL OR c->>'transmission' NOT IN ('BM','BA')) THEN RAISE EXCEPTION 'INVALID_EXAM_CANDIDATE'; END IF;
    v_existing:=booking_vehicles(v_slot.notes);
    IF EXISTS(SELECT 1 FROM jsonb_array_elements(v_candidates) c WHERE c->>'transmission'='BM') THEN
        FOR v_manual IN SELECT v FROM unnest(CASE WHEN 'c3-1'=ANY(v_existing) THEN ARRAY['c3-1','c3-2'] ELSE ARRAY['c3-2','c3-1'] END) v LOOP
            EXIT WHEN NOT EXISTS(SELECT 1 FROM slots s WHERE s.id IS DISTINCT FROM v_slot.id AND s.status IN ('booked','permis')
                AND s.start_at<v_end AND s.end_at>p_start_at AND (v_manual=ANY(booking_vehicles(s.notes)) OR cardinality(booking_vehicles(s.notes))=0));
            v_manual:=NULL;
        END LOOP;
        IF v_manual IS NULL THEN RAISE EXCEPTION 'VEHICLE_TIME_CONFLICT'; END IF;
        v_vehicles:=array_append(v_vehicles,v_manual);
    END IF;
    IF EXISTS(SELECT 1 FROM jsonb_array_elements(v_candidates) c WHERE c->>'transmission'='BA') THEN v_vehicles:=array_append(v_vehicles,'c4'); END IF;
    SELECT string_agg('[VEHICLE:'||v||']',' ') INTO v_markers FROM unnest(v_vehicles) v;
    v_data:=coalesce(v_data,'{}')||jsonb_build_object('location',p_location,'examDate',v_date,'candidates',v_candidates,'vehicleMarkers',v_markers);
    IF v_slot.id IS NULL THEN
        INSERT INTO slots(start_at,end_at,instructor,instructor_id,status,notes)
        VALUES(p_start_at,v_end,v_profile.prenom,v_profile.id,'permis','PERMIS_JSON::'||v_data::text) RETURNING id INTO v_slot_id;
    ELSE
        v_slot_id:=v_slot.id;
        UPDATE slots SET end_at=v_end,status='permis',notes='PERMIS_JSON::'||v_data::text WHERE id=v_slot_id;
    END IF;
    IF coalesce(p_register_email,'')<>'' THEN
        SELECT value INTO v_candidate FROM jsonb_array_elements(v_candidates) WHERE lower(value->>'email')=lower(p_register_email) LIMIT 1;
        IF v_candidate IS NULL THEN RAISE EXCEPTION 'INVALID_EXAM_CANDIDATE'; END IF;
        SELECT * INTO v_exam FROM driving_exam_dates WHERE lower(student_email)=lower(p_register_email)
            AND exam_date=v_date AND instructor=v_profile.prenom AND location=p_location ORDER BY created_at DESC LIMIT 1;
        IF NOT FOUND THEN
            INSERT INTO driving_exam_dates(student_email,student_name,location,exam_date,instructor,created_by)
            VALUES(lower(p_register_email),v_candidate->>'name',p_location,v_date,v_profile.prenom,p_actor_email) RETURNING * INTO v_exam;
        END IF;
        IF to_regclass('public.exam_requests') IS NOT NULL THEN
            EXECUTE 'UPDATE public.exam_requests SET status=''scheduled'' WHERE status=''pending'' AND lower(student_email)=lower($1) AND ($2 IS NULL OR id::text=$2)' USING p_register_email,p_request_id;
        END IF;
        UPDATE contact_requests SET status='exam_scheduled',updated_at=now()
        WHERE lower(email)=lower(p_register_email) AND sujet=U&'Demande permis \00e0 planifier' AND status='exam_pending'
          AND (p_request_id IS NULL OR id::text=p_request_id);
    END IF;
    RETURN jsonb_build_object('ok',true,'slot_id',v_slot_id,'vehicle_ids',to_jsonb(v_vehicles),'exam',CASE WHEN v_exam.id IS NOT NULL THEN to_jsonb(v_exam) ELSE NULL END);
END;
$$;
REVOKE ALL ON FUNCTION public.book_exam_block_atomic(timestamptz,timestamptz,text,text,jsonb,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.book_exam_block_atomic(timestamptz,timestamptz,text,text,jsonb,text,text,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
