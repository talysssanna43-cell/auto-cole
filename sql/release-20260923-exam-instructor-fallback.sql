begin;

create or replace function public.book_exam_block_atomic(
    p_start_at timestamptz,p_end_at timestamptz,p_instructor text,p_location text,
    p_candidates jsonb,p_actor_email text,p_register_email text default null,p_request_id text default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_slot public.slots%rowtype; v_profile public.instructors%rowtype;
    v_data jsonb; v_candidates jsonb:='[]'; v_candidate jsonb; v_vehicles text[]:=array[]::text[];
    v_manual text; v_existing text[]; v_end timestamptz; v_exam public.driving_exam_dates%rowtype;
    v_slot_id uuid; v_date date:= (p_start_at at time zone 'Europe/Paris')::date; v_markers text;
    v_instructor_name text;
begin
    perform pg_advisory_xact_lock(20260908,1);
    if p_start_at is null or p_end_at is null or p_end_at<=p_start_at or p_start_at<=now()
       or (p_end_at at time zone 'Europe/Paris')::date<>v_date or p_end_at-p_start_at>interval '12 hours'
       or p_location is null or p_location not in ('Aubagne','Saint-Henri','Salon','Aix-en-Provence')
       or coalesce(trim(p_actor_email),'')='' or jsonb_typeof(p_candidates) is distinct from 'array'
       or jsonb_array_length(p_candidates) not between 1 and 12 then raise exception 'INVALID_EXAM_DATE'; end if;
    select * into v_profile from instructors where booking_name(prenom)=booking_name(p_instructor)
        or booking_name(prenom||' '||nom)=booking_name(p_instructor) order by id limit 1;
    if found then
        if not coalesce(v_profile.is_active,true) then raise exception 'INSTRUCTOR_NOT_AVAILABLE'; end if;
        v_instructor_name:=v_profile.prenom;
    elsif booking_name(p_instructor) in (booking_name('Nail'),booking_name('Daho'),booking_name('Eric')) then
        v_instructor_name:=trim(p_instructor);
    else
        raise exception 'INSTRUCTOR_NOT_AVAILABLE';
    end if;
    select * into v_slot from slots where start_at=p_start_at
        and booking_instructor_key(instructor,instructor_id)=booking_instructor_key(v_instructor_name,v_profile.id)
        order by id limit 1 for update;
    if v_slot.id is not null and v_slot.status not in ('available','permis') then raise exception 'EXAM_SLOT_ALREADY_BOOKED'; end if;
    v_end:=greatest(p_end_at,case when v_slot.status='permis' then v_slot.end_at end);
    if v_slot.status='permis' then
        if left(v_slot.notes,13)<>'PERMIS_JSON::' then raise exception 'EXAM_NOTES_REQUIRE_REVIEW'; end if;
        v_data:=substring(v_slot.notes from 14)::jsonb;
        if v_data->>'location' is distinct from p_location then raise exception 'EXAM_LOCATION_CONFLICT'; end if;
        v_candidates:=coalesce(v_data->'candidates','[]');
    end if;
    for v_candidate in select value from jsonb_array_elements(p_candidates) loop
        if coalesce(trim(v_candidate->>'email'),'')='' or coalesce(trim(v_candidate->>'name'),'')=''
           or v_candidate->>'transmission' is null or v_candidate->>'transmission' not in ('BM','BA') then raise exception 'INVALID_EXAM_CANDIDATE'; end if;
        if not exists(select 1 from jsonb_array_elements(v_candidates) c where lower(c->>'email')=lower(v_candidate->>'email')) then
            v_candidates:=v_candidates||jsonb_build_array(v_candidate);
        end if;
    end loop;
    if exists(select 1 from jsonb_array_elements(v_candidates) c where c->>'transmission' is null or c->>'transmission' not in ('BM','BA')) then raise exception 'INVALID_EXAM_CANDIDATE'; end if;
    v_existing:=booking_vehicles(v_slot.notes);
    if exists(select 1 from jsonb_array_elements(v_candidates) c where c->>'transmission'='BM') then
        for v_manual in select v from unnest(case when 'c3-1'=any(v_existing) then array['c3-1','c3-2'] else array['c3-2','c3-1'] end) v loop
            exit when not exists(select 1 from slots s where s.id is distinct from v_slot.id and s.status in ('booked','permis')
                and s.start_at<v_end and s.end_at>p_start_at and (v_manual=any(booking_vehicles(s.notes)) or cardinality(booking_vehicles(s.notes))=0));
            v_manual:=null;
        end loop;
        if v_manual is null then raise exception 'VEHICLE_TIME_CONFLICT'; end if;
        v_vehicles:=array_append(v_vehicles,v_manual);
    end if;
    if exists(select 1 from jsonb_array_elements(v_candidates) c where c->>'transmission'='BA') then v_vehicles:=array_append(v_vehicles,'c4'); end if;
    select string_agg('[VEHICLE:'||v||']',' ') into v_markers from unnest(v_vehicles) v;
    v_data:=coalesce(v_data,'{}')||jsonb_build_object('location',p_location,'examDate',v_date,'candidates',v_candidates,'vehicleMarkers',v_markers);
    if v_slot.id is null then
        insert into slots(start_at,end_at,instructor,instructor_id,status,notes)
        values(p_start_at,v_end,v_instructor_name,v_profile.id,'permis','PERMIS_JSON::'||v_data::text) returning id into v_slot_id;
    else
        v_slot_id:=v_slot.id;
        update slots set end_at=v_end,status='permis',notes='PERMIS_JSON::'||v_data::text where id=v_slot_id;
    end if;
    if coalesce(p_register_email,'')<>'' then
        select value into v_candidate from jsonb_array_elements(v_candidates) where lower(value->>'email')=lower(p_register_email) limit 1;
        if v_candidate is null then raise exception 'INVALID_EXAM_CANDIDATE'; end if;
        select * into v_exam from driving_exam_dates where lower(student_email)=lower(p_register_email)
            and exam_date=v_date and instructor=v_instructor_name and location=p_location order by created_at desc limit 1;
        if not found then
            insert into driving_exam_dates(student_email,student_name,location,exam_date,instructor,created_by)
            values(lower(p_register_email),v_candidate->>'name',p_location,v_date,v_instructor_name,p_actor_email) returning * into v_exam;
        end if;
        if to_regclass('public.exam_requests') is not null then
            update public.exam_requests set status='scheduled'
            where status='pending' and lower(student_email)=lower(p_register_email)
              and (p_request_id is null or id::text=p_request_id);
        end if;
        update contact_requests set status='exam_scheduled',updated_at=now()
        where lower(email)=lower(p_register_email) and sujet='Demande permis à planifier' and status='exam_pending'
          and (p_request_id is null or id::text=p_request_id);
    end if;
    return jsonb_build_object('ok',true,'slot_id',v_slot_id,'vehicle_ids',to_jsonb(v_vehicles),'exam',case when v_exam.id is not null then to_jsonb(v_exam) else null end);
end;
$$;

revoke all on function public.book_exam_block_atomic(timestamptz,timestamptz,text,text,jsonb,text,text,text) from public,anon,authenticated;
grant execute on function public.book_exam_block_atomic(timestamptz,timestamptz,text,text,jsonb,text,text,text) to service_role;
notify pgrst,'reload schema';
commit;
