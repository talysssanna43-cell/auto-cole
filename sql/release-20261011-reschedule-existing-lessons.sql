-- Local preparation only. Install after release-20261011-lesson-break-schedule.sql
-- only on an explicit owner publication request. For a dry run, use ROLLBACK
-- instead of the final COMMIT. Every preflight check runs before durable writes.
-- Preserve IDs, durations, reservations, contracts, invoices and lesson balances.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.lesson_schedule_migration_runs (
    revision text PRIMARY KEY,
    effective_date date NOT NULL,
    slots_recorded integer NOT NULL,
    slots_moved integer NOT NULL,
    instructors_updated integer NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.lesson_schedule_change_audit (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    revision text NOT NULL,
    record_kind text NOT NULL CHECK(record_kind IN ('slot','instructor')),
    record_id uuid NOT NULL,
    before_state jsonb NOT NULL,
    after_state jsonb NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(revision,record_kind,record_id)
);
ALTER TABLE public.lesson_schedule_migration_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lesson_schedule_change_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lesson_schedule_migration_runs,public.lesson_schedule_change_audit FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.lesson_schedule_migration_runs,public.lesson_schedule_change_audit TO service_role;

DO $reschedule$
DECLARE
    v_revision constant text:='lesson-breaks-20261101-including-nail';
    v_effective_date constant date:=date '2026-11-01';
    boundary constant timestamptz:='2026-11-01 00:00 Europe/Paris'::timestamptz;
    old_starts constant time[]:=ARRAY[time '07:00',time '07:45',time '08:30',time '09:15',time '10:00',time '10:45',time '11:30',time '12:15',time '13:00',time '13:45',time '14:30',time '15:15',time '16:00',time '16:45',time '17:30',time '18:15'];
    new_starts constant time[]:=ARRAY[time '07:00',time '07:45',time '08:30',time '09:25',time '10:10',time '10:55',time '12:00',time '12:45',time '13:30',time '14:15',time '15:00',time '15:55',time '16:40',time '17:25',time '18:30',time '19:15'];
    slot_row public.slots%ROWTYPE;
    teacher_row public.instructors%ROWTYPE;
    item record;
    original_index integer;
    projected_start timestamptz;
    schedule jsonb;
    day_name text;
    day_value jsonb;
    first_time time;
    last_time time;
    after_state jsonb;
    recorded integer;
    moved integer;
    teachers integer;
    protected_table text;
    table_state jsonb;
    business_before jsonb:='{}'::jsonb;
    business_after jsonb:='{}'::jsonb;
    expected_slot_records jsonb;
    actual_slot_records jsonb;
BEGIN
    IF to_regprocedure('public.assert_lesson_break_schedule(timestamptz,timestamptz)') IS NULL
        OR position('LESSON_BREAK_SCHEDULE_20261011' IN pg_get_functiondef('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)'::regprocedure))=0 THEN
        RAISE EXCEPTION 'LESSON_RESCHEDULE_PREREQUISITES_MISSING';
    END IF;
    PERFORM pg_advisory_xact_lock(20260908,1);
    LOCK TABLE public.slots,public.reservations,public.instructors,public.users,
        public.lesson_contracts,public.invoices,public.payments IN SHARE ROW EXCLUSIVE MODE;
    IF EXISTS(SELECT 1 FROM public.lesson_schedule_migration_runs r WHERE r.revision=v_revision) THEN RETURN; END IF;

    -- Snapshot every business row, including inactive and historical records.
    -- The locks keep concurrent legitimate writes outside this comparison.
    FOREACH protected_table IN ARRAY ARRAY['users','reservations','lesson_contracts','invoices','payments'] LOOP
        EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.id),''[]''::jsonb) FROM public.%I t',protected_table)
            INTO table_state;
        business_before:=business_before || jsonb_build_object(protected_table,table_state);
    END LOOP;

    CREATE TEMP TABLE lesson_break_slot_plan (
        id uuid PRIMARY KEY,
        old_start timestamptz NOT NULL,
        old_end timestamptz NOT NULL,
        new_start timestamptz NOT NULL,
        new_end timestamptz NOT NULL,
        before_state jsonb NOT NULL
    ) ON COMMIT DROP;
    CREATE TEMP TABLE lesson_break_teacher_plan (
        id uuid PRIMARY KEY,
        schedule jsonb NOT NULL,
        before_state jsonb NOT NULL
    ) ON COMMIT DROP;

    FOR slot_row IN SELECT s.* FROM public.slots s
        WHERE s.start_at>=boundary AND s.start_at>now()
            AND (s.status IN ('available','booked')
                OR (s.status='indisponible' AND s.end_at-s.start_at=interval '45 minutes'))
            AND split_part(public.booking_name(s.instructor),' ',1)<>'daho'
        ORDER BY s.start_at,s.id LOOP
        -- The 15 October audit identified this exact unreserved 15-minute
        -- residual opening. Preserve it rather than inventing a driving course.
        -- Any changed evidence requires review; no other duration is exempted.
        IF slot_row.id='c1f67cb9-3eb6-4a14-a5a8-1fe71cce7c61'::uuid THEN
            IF slot_row.status IS DISTINCT FROM 'available'
                OR slot_row.start_at IS DISTINCT FROM '2026-11-02 15:45 Europe/Paris'::timestamptz
                OR slot_row.end_at IS DISTINCT FROM '2026-11-02 16:00 Europe/Paris'::timestamptz
                OR split_part(public.booking_name(slot_row.instructor),' ',1) IS DISTINCT FROM 'said'
                OR position('[ADMIN_OPEN]' IN coalesce(slot_row.notes,''))>0
                OR EXISTS(SELECT 1 FROM public.reservations r WHERE r.slot_id=slot_row.id) THEN
                RAISE EXCEPTION 'LESSON_RESCHEDULE_RESIDUAL_OPENING_REQUIRES_REVIEW: %',slot_row.id;
            END IF;
            CONTINUE;
        END IF;
        -- The owner approved only these two existing hourly bookings on 13 October.
        -- Unreserved legacy openings stay fixed and cannot bypass the new booking guard.
        IF split_part(public.booking_name(slot_row.instructor),' ',1)='nail'
            AND slot_row.end_at-slot_row.start_at<>interval '45 minutes' THEN
            IF EXISTS(SELECT 1 FROM public.reservations r WHERE r.slot_id=slot_row.id
                AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed'))
                AND (NOT (
                    (slot_row.id='33c35ae4-73fc-4050-b651-8cd8b7f8cc83'::uuid
                        AND slot_row.start_at='2026-11-02 11:00 Europe/Paris'::timestamptz
                        AND slot_row.end_at='2026-11-02 13:00 Europe/Paris'::timestamptz)
                    OR (slot_row.id='4db68872-ffb4-4319-bbf0-ffcf7fed2246'::uuid
                        AND slot_row.start_at='2026-11-07 09:00 Europe/Paris'::timestamptz
                        AND slot_row.end_at='2026-11-07 11:00 Europe/Paris'::timestamptz))
                    OR EXISTS(SELECT 1 FROM public.reservations r LEFT JOIN public.users u ON lower(u.email)=lower(r.email)
                        LEFT JOIN public.lesson_contracts c ON c.id=r.lesson_contract_id
                        WHERE r.slot_id=slot_row.id AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
                            AND coalesce(r.lesson_unit_minutes,c.lesson_unit_minutes,u.lesson_unit_minutes,0)<>120)) THEN
                RAISE EXCEPTION 'NAIL_HOURLY_EXCEPTION_REQUIRES_REVIEW: %',slot_row.id;
            END IF;
            CONTINUE;
        END IF;
        -- Aggregated lessons require a separate reviewed split. Do not invent
        -- additional reservations or let pauses become billable driving time.
        IF slot_row.end_at-slot_row.start_at<>interval '45 minutes' THEN
            RAISE EXCEPTION 'LESSON_RESCHEDULE_DURATION_REQUIRES_REVIEW: %',slot_row.id;
        END IF;
        original_index:=array_position(old_starts,(slot_row.start_at AT TIME ZONE 'Europe/Paris')::time);
        IF split_part(public.booking_name(slot_row.instructor),' ',1)='nail'
            AND (slot_row.start_at AT TIME ZONE 'Europe/Paris')::time IN (time '15:00',time '15:45') THEN
            projected_start:=((slot_row.start_at AT TIME ZONE 'Europe/Paris')::date
                + CASE WHEN (slot_row.start_at AT TIME ZONE 'Europe/Paris')::time=time '15:00'
                    THEN time '15:00' ELSE time '15:55' END) AT TIME ZONE 'Europe/Paris';
        ELSIF original_index IS NULL THEN
            -- Already aligned lessons are preserved, never remapped a second time.
            BEGIN
                PERFORM public.assert_lesson_break_schedule(slot_row.start_at,slot_row.end_at);
            EXCEPTION WHEN raise_exception THEN
                RAISE EXCEPTION 'LESSON_RESCHEDULE_TIME_REQUIRES_REVIEW: %',slot_row.id;
            END;
            CONTINUE;
        ELSE
            projected_start:=((slot_row.start_at AT TIME ZONE 'Europe/Paris')::date+new_starts[original_index]) AT TIME ZONE 'Europe/Paris';
        END IF;
        IF EXISTS(SELECT 1 FROM public.reservations r LEFT JOIN public.users u ON lower(u.email)=lower(r.email)
            LEFT JOIN public.lesson_contracts c ON c.id=r.lesson_contract_id
            WHERE r.slot_id=slot_row.id AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
                AND coalesce(r.lesson_unit_minutes,c.lesson_unit_minutes,u.lesson_unit_minutes,0)<>45) THEN
            RAISE EXCEPTION 'LESSON_RESCHEDULE_CONTRACT_REQUIRES_REVIEW: %',slot_row.id;
        END IF;
        PERFORM public.assert_lesson_break_schedule(projected_start,projected_start+interval '45 minutes');
        INSERT INTO lesson_break_slot_plan VALUES(slot_row.id,slot_row.start_at,slot_row.end_at,
            projected_start,projected_start+interval '45 minutes',jsonb_build_object('id',slot_row.id,
                'start_at',slot_row.start_at,'end_at',slot_row.end_at,'instructor',slot_row.instructor,
                'instructor_id',slot_row.instructor_id,'status',slot_row.status));
    END LOOP;

    -- Preserve the set of complete old-grid lessons covered by each existing
    -- part-time working window. Closed days remain unchanged, including Nail.
    FOR teacher_row IN SELECT i.* FROM public.instructors i WHERE i.work_schedule='part_time'
        AND i.custom_schedule IS NOT NULL AND split_part(public.booking_name(i.prenom),' ',1)<>'daho' LOOP
        schedule:=teacher_row.custom_schedule;
        IF jsonb_typeof(schedule)<>'object' THEN RAISE EXCEPTION 'LESSON_RESCHEDULE_CUSTOM_SCHEDULE_REQUIRES_REVIEW'; END IF;
        IF schedule ? '__lesson_break_schedule' THEN
            RAISE EXCEPTION 'LESSON_RESCHEDULE_CUSTOM_SCHEDULE_TRANSITION_REQUIRES_REVIEW: %',teacher_row.id;
        END IF;
        FOR day_name,day_value IN SELECT key,value FROM jsonb_each(schedule) LOOP
            IF coalesce(day_value->>'start','')='' AND coalesce(day_value->>'end','')='' THEN CONTINUE; END IF;
            IF NOT coalesce(day_value->>'start','') ~ '^(0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$'
                OR NOT coalesce(day_value->>'end','') ~ '^(0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$' THEN
                RAISE EXCEPTION 'LESSON_RESCHEDULE_CUSTOM_SCHEDULE_REQUIRES_REVIEW: %',teacher_row.id;
            END IF;
            SELECT min(new_starts[n]),max(new_starts[n]+interval '45 minutes')
                INTO first_time,last_time FROM generate_subscripts(old_starts,1) n
                WHERE old_starts[n]>=(day_value->>'start')::time
                    AND old_starts[n]+interval '45 minutes'<=(day_value->>'end')::time;
            IF first_time IS NOT NULL THEN
                schedule:=jsonb_set(schedule,ARRAY[day_name],day_value || jsonb_build_object(
                    'start',left(first_time::text,5),'end',left(last_time::text,5)));
            END IF;
        END LOOP;
        IF schedule IS DISTINCT FROM teacher_row.custom_schedule THEN
            schedule:=jsonb_set(schedule,ARRAY['__lesson_break_schedule'],jsonb_build_object(
                'effective_date',v_effective_date,'original_custom_schedule',teacher_row.custom_schedule));
            INSERT INTO lesson_break_teacher_plan VALUES(teacher_row.id,schedule,jsonb_build_object('id',teacher_row.id,'custom_schedule',teacher_row.custom_schedule));
        END IF;
    END LOOP;

    CREATE TEMP TABLE lesson_break_projected_slots ON COMMIT DROP AS
        SELECT s.id,s.status,s.instructor,s.instructor_id,
            public.booking_instructor_key(s.instructor,s.instructor_id) teacher_key,
            public.booking_vehicles(s.notes) vehicles,
            s.start_at original_start,s.end_at original_end,
            coalesce(p.new_start,s.start_at) start_at,coalesce(p.new_end,s.end_at) end_at,
            p.id IS NOT NULL AND p.new_start IS DISTINCT FROM p.old_start changed
        FROM public.slots s LEFT JOIN lesson_break_slot_plan p ON p.id=s.id;
    -- These comparisons include the approved hourly exceptions, examination and leave blocks.
    IF EXISTS(SELECT 1 FROM lesson_break_projected_slots a JOIN lesson_break_projected_slots b
        ON a.id<b.id AND a.teacher_key=b.teacher_key AND a.start_at<b.end_at AND a.end_at>b.start_at
        WHERE (a.changed OR b.changed) AND (
            (a.status IN ('booked','permis','indisponible') AND b.status IN ('booked','permis','indisponible'))
            OR (a.status='available' AND b.status IN ('booked','permis','indisponible'))
            OR (b.status='available' AND a.status IN ('booked','permis','indisponible')))) THEN
        RAISE EXCEPTION 'LESSON_RESCHEDULE_INSTRUCTOR_CONFLICT';
    END IF;
    IF EXISTS(SELECT 1 FROM lesson_break_projected_slots a JOIN lesson_break_projected_slots b
        ON a.id<b.id AND a.start_at<b.end_at AND a.end_at>b.start_at
        WHERE (a.changed OR b.changed) AND a.status IN ('booked','permis') AND b.status IN ('booked','permis')
            AND (a.vehicles && b.vehicles OR cardinality(a.vehicles)=0 OR cardinality(b.vehicles)=0)) THEN
        RAISE EXCEPTION 'LESSON_RESCHEDULE_VEHICLE_CONFLICT';
    END IF;
    IF EXISTS(SELECT 1 FROM public.reservations a JOIN lesson_break_projected_slots sa ON sa.id=a.slot_id
        JOIN public.reservations b ON a.id<b.id AND lower(a.email)=lower(b.email)
        JOIN lesson_break_projected_slots sb ON sb.id=b.slot_id
        WHERE (sa.changed OR sb.changed) AND sa.start_at<sb.end_at AND sa.end_at>sb.start_at
            AND coalesce(a.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
            AND coalesce(b.status,'upcoming') IN ('upcoming','booked','pending','done','completed')) THEN
        RAISE EXCEPTION 'LESSON_RESCHEDULE_STUDENT_CONFLICT';
    END IF;
    -- A moved teacher can join previously separated lessons. Compare the
    -- projected continuous chains with their original constituent chains and
    -- reject any newly lengthened chain exceeding the existing three-course cap.
    -- Unchanged historical overruns are not rewritten by this migration.
    IF EXISTS(
        WITH lessons AS (
            SELECT r.id,lower(r.email) email,s.original_start,s.original_end,s.start_at,s.end_at,s.changed
            FROM public.reservations r JOIN lesson_break_projected_slots s ON s.id=r.slot_id
            WHERE coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
        ), preceding AS (
            SELECT l.*,
                max(original_end) OVER(PARTITION BY email ORDER BY original_start,original_end,id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) original_previous_end,
                max(end_at) OVER(PARTITION BY email ORDER BY start_at,end_at,id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) projected_previous_end
            FROM lessons l
        ), islands AS (
            SELECT p.*,
                sum(CASE WHEN original_previous_end IS NULL OR original_start>original_previous_end THEN 1 ELSE 0 END)
                    OVER(PARTITION BY email ORDER BY original_start,original_end,id) original_group,
                sum(CASE WHEN projected_previous_end IS NULL OR start_at>projected_previous_end THEN 1 ELSE 0 END)
                    OVER(PARTITION BY email ORDER BY start_at,end_at,id) projected_group
            FROM preceding p
        ), original_chains AS (
            SELECT email,original_group,max(original_end)-min(original_start) duration
            FROM islands GROUP BY email,original_group
        ), projected_chains AS (
            SELECT email,projected_group,max(end_at)-min(start_at) duration,bool_or(changed) changed
            FROM islands GROUP BY email,projected_group
        )
        SELECT 1 FROM projected_chains p WHERE p.changed AND p.duration>interval '135 minutes'
            AND p.duration>(SELECT max(o.duration) FROM original_chains o JOIN islands i
                ON i.email=o.email AND i.original_group=o.original_group
                WHERE i.email=p.email AND i.projected_group=p.projected_group)
    ) THEN RAISE EXCEPTION 'LESSON_RESCHEDULE_CONSECUTIVE_COURSE_LIMIT'; END IF;

    -- Only the explicitly planned start/end changes are permitted on slots.
    -- This also preserves all past lessons and every unplanned row exactly,
    -- including IDs, duration and metadata; technical updated_at is ignored.
    SELECT coalesce(jsonb_agg((to_jsonb(s)-'updated_at') || jsonb_build_object(
        'start_at',coalesce(p.new_start,s.start_at),'end_at',coalesce(p.new_end,s.end_at)) ORDER BY s.id),'[]'::jsonb)
        INTO expected_slot_records FROM public.slots s LEFT JOIN lesson_break_slot_plan p ON p.id=s.id;

    -- All shifts are forward. Moving the latest lessons first avoids transient
    -- overlaps with the not-yet-shifted adjacent rows and keeps resource guards active.
    FOR item IN SELECT * FROM lesson_break_slot_plan ORDER BY old_start DESC,id DESC LOOP
        IF item.new_start IS DISTINCT FROM item.old_start THEN
            UPDATE public.slots SET start_at=item.new_start,end_at=item.new_end WHERE id=item.id;
        END IF;
        SELECT jsonb_build_object('id',s.id,'start_at',s.start_at,'end_at',s.end_at,'instructor',s.instructor,
            'instructor_id',s.instructor_id,'status',s.status) INTO after_state FROM public.slots s WHERE s.id=item.id;
        INSERT INTO public.lesson_schedule_change_audit(revision,record_kind,record_id,before_state,after_state)
            VALUES(v_revision,'slot',item.id,item.before_state,after_state);
    END LOOP;
    FOR item IN SELECT * FROM lesson_break_teacher_plan ORDER BY id LOOP
        UPDATE public.instructors SET custom_schedule=item.schedule WHERE id=item.id;
        SELECT jsonb_build_object('id',i.id,'custom_schedule',i.custom_schedule) INTO after_state FROM public.instructors i WHERE i.id=item.id;
        INSERT INTO public.lesson_schedule_change_audit(revision,record_kind,record_id,before_state,after_state)
            VALUES(v_revision,'instructor',item.id,item.before_state,after_state);
    END LOOP;
    SELECT count(*),count(*) FILTER(WHERE new_start IS DISTINCT FROM old_start) INTO recorded,moved FROM lesson_break_slot_plan;
    SELECT count(*) INTO teachers FROM lesson_break_teacher_plan;
    INSERT INTO public.lesson_schedule_migration_runs VALUES(v_revision,v_effective_date,recorded,moved,teachers,now());

    -- Fail the whole transaction if an installed trigger or another side effect
    -- changed accounts, purchases, reservations or any unplanned slot field.
    SET CONSTRAINTS ALL IMMEDIATE;
    FOREACH protected_table IN ARRAY ARRAY['users','reservations','lesson_contracts','invoices','payments'] LOOP
        EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.id),''[]''::jsonb) FROM public.%I t',protected_table)
            INTO table_state;
        business_after:=business_after || jsonb_build_object(protected_table,table_state);
    END LOOP;
    IF business_after IS DISTINCT FROM business_before THEN
        RAISE EXCEPTION 'LESSON_RESCHEDULE_BUSINESS_RECORDS_CHANGED';
    END IF;
    SELECT coalesce(jsonb_agg(to_jsonb(s)-'updated_at' ORDER BY s.id),'[]'::jsonb)
        INTO actual_slot_records FROM public.slots s;
    IF actual_slot_records IS DISTINCT FROM expected_slot_records THEN
        RAISE EXCEPTION 'LESSON_RESCHEDULE_SLOT_RECORDS_CHANGED';
    END IF;
END;
$reschedule$;
NOTIFY pgrst,'reload schema';
COMMIT;
