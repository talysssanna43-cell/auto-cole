-- Corrective revision after the installed 15 October timetable migration.
-- Effective 1 November only. Nail: continuous 45-minute courses 07:00–19:00.
-- Afternoon courses require an explicit opening. Other teachers keep pauses.
-- Execute as one transaction; replace its final COMMIT with ROLLBACK for rehearsal.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
SELECT pg_advisory_xact_lock(20260908,1);

CREATE OR REPLACE FUNCTION public.uses_lesson_course_schedule(p_start timestamptz,p_teacher text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $s$
 SELECT coalesce((p_start AT TIME ZONE 'Europe/Paris')::date>=date '2026-11-01',false);
$s$;
CREATE OR REPLACE FUNCTION public.uses_lesson_break_schedule(p_start timestamptz,p_teacher text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $s$
 SELECT public.uses_lesson_course_schedule(p_start,p_teacher)
    AND split_part(public.booking_name(p_teacher),' ',1)<>'nail';
$s$;
CREATE OR REPLACE FUNCTION public.assert_lesson_course_schedule(p_start timestamptz,p_end timestamptz,p_teacher text)
RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path=public,pg_temp AS $s$
DECLARE local_start timestamp:=p_start AT TIME ZONE 'Europe/Paris'; local_end timestamp:=p_end AT TIME ZONE 'Europe/Paris';
 minutes numeric:=extract(epoch FROM p_end-p_start)/60;
BEGIN
 IF NOT public.uses_lesson_course_schedule(p_start,p_teacher) THEN RETURN; END IF;
 IF split_part(public.booking_name(p_teacher),' ',1)<>'nail' THEN
    PERFORM public.assert_lesson_break_schedule(p_start,p_end); RETURN;
 END IF;
 IF minutes IS NULL OR minutes NOT IN (45,90,135) THEN RAISE EXCEPTION 'INVALID_SLOT_DURATION'; END IF;
 IF local_start::date<>local_end::date OR local_start::time<time '07:00' OR local_end::time>time '19:00' THEN
    RAISE EXCEPTION 'OUTSIDE_WORKING_HOURS'; END IF;
 IF extract(second FROM local_start)<>0 OR extract(second FROM local_end)<>0
    OR (extract(hour FROM local_start)*60+extract(minute FROM local_start)-420)::integer%45<>0 THEN
    RAISE EXCEPTION 'INVALID_SLOT_TIME'; END IF;
END;
$s$;
REVOKE ALL ON FUNCTION public.uses_lesson_course_schedule(timestamptz,text),public.assert_lesson_course_schedule(timestamptz,timestamptz,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.uses_lesson_course_schedule(timestamptz,text),public.assert_lesson_course_schedule(timestamptz,timestamptz,text) TO service_role;

CREATE OR REPLACE FUNCTION public.has_planning_opening(p_start timestamptz,p_end timestamptz,p_teacher text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $s$
 SELECT CASE WHEN public.uses_lesson_course_schedule(p_start,p_teacher)
    AND split_part(public.booking_name(p_teacher),' ',1)='nail' THEN
    p_end>p_start AND p_end-p_start IN (interval '45 minutes',interval '90 minutes',interval '135 minutes')
    AND NOT EXISTS(SELECT 1 FROM generate_series(p_start,p_end-interval '45 minutes',interval '45 minutes') g(course_start)
       WHERE NOT EXISTS(SELECT 1 FROM public.slots s WHERE s.status='available'
          AND public.booking_instructor_key(s.instructor,s.instructor_id)=public.booking_instructor_key(p_teacher,NULL)
          AND s.start_at<=g.course_start AND s.end_at>=g.course_start+interval '45 minutes'
          AND position('[ADMIN_OPEN]' IN coalesce(s.notes,''))>0)
       AND NOT ((g.course_start AT TIME ZONE 'Europe/Paris')::time<time '13:00'
          AND ((g.course_start+interval '45 minutes') AT TIME ZONE 'Europe/Paris')::time<=time '13:00'
          AND extract(isodow FROM g.course_start AT TIME ZONE 'Europe/Paris') BETWEEN 1 AND 6
          AND NOT EXISTS(SELECT 1 FROM public.slots busy WHERE busy.status IN ('booked','permis','indisponible')
             AND public.booking_instructor_key(busy.instructor,busy.instructor_id)=public.booking_instructor_key(p_teacher,NULL)
             AND busy.start_at<g.course_start+interval '45 minutes' AND busy.end_at>g.course_start)
          AND NOT EXISTS(SELECT 1 FROM public.instructors i WHERE (public.booking_name(i.prenom)=public.booking_name(p_teacher)
             OR public.booking_name(concat_ws(' ',i.prenom,i.nom))=public.booking_name(p_teacher))
             AND i.work_schedule='part_time' AND NOT coalesce(
                (g.course_start AT TIME ZONE 'Europe/Paris')::time>=(public.lesson_custom_schedule_for_date(i.custom_schedule,g.course_start)
                   ->(ARRAY['lundi','mardi','mercredi','jeudi','vendredi','samedi','dimanche'])[extract(isodow FROM g.course_start AT TIME ZONE 'Europe/Paris')::integer]->>'start')::time
                AND ((g.course_start+interval '45 minutes') AT TIME ZONE 'Europe/Paris')::time<=(public.lesson_custom_schedule_for_date(i.custom_schedule,g.course_start)
                   ->(ARRAY['lundi','mardi','mercredi','jeudi','vendredi','samedi','dimanche'])[extract(isodow FROM g.course_start AT TIME ZONE 'Europe/Paris')::integer]->>'end')::time,false))))
 ELSE EXISTS(SELECT 1 FROM public.slots WHERE status='available' AND start_at=p_start AND end_at=p_end
    AND public.booking_name(instructor)=public.booking_name(p_teacher)
    AND position('[ADMIN_OPEN]' IN coalesce(notes,''))>0) END;
$s$;

DO $patch$
DECLARE definition text; old_text text; new_text text;
BEGIN
 SELECT pg_get_functiondef('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)'::regprocedure) INTO definition;
 IF position('NAIL_NOVEMBER_20261016' IN definition)>0 THEN RETURN; END IF;
 IF position('LESSON_BREAK_SCHEDULE_20261011' IN definition)=0 OR position('v_admin_opening' IN definition)=0
    OR position('public.assert_three_course_chain(p_start_at,p_end_at,v_email)' IN definition)=0 THEN
    RAISE EXCEPTION 'NAIL_NOVEMBER_BOOKING_PREREQUISITES_MISSING'; END IF;
 old_text:='v_break_schedule:=public.uses_lesson_break_schedule(p_start_at,v_name);';
 new_text:='v_break_schedule:=public.uses_lesson_course_schedule(p_start_at,v_name);';
 IF (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 THEN RAISE EXCEPTION 'NAIL_NOVEMBER_BOOKING_ANCHOR_REQUIRES_REVIEW'; END IF;
 definition:=replace(definition,old_text,new_text);
 old_text:='PERFORM public.assert_lesson_break_schedule(p_start_at,p_end_at);';
 new_text:=E'PERFORM public.assert_lesson_course_schedule(p_start_at,p_end_at,v_name);\n        -- NAIL_NOVEMBER_20261016\n        IF v_name=''nail'' AND v_end::time>time ''13:00'' AND NOT v_admin_opening THEN\n            RAISE EXCEPTION ''INSTRUCTOR_NOT_AVAILABLE'';\n        END IF;';
 IF (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 THEN RAISE EXCEPTION 'NAIL_NOVEMBER_BOOKING_ANCHOR_REQUIRES_REVIEW'; END IF;
 definition:=replace(definition,old_text,new_text);
 -- Nail's historical planning has no instructor account. Its new morning
 -- grid remains usable across the old two-hour availability boundaries.
 -- An existing inactive profile still fails the original first condition.
 old_text:='(v_profile.id IS NULL';
 new_text:='(v_profile.id IS NULL AND NOT (v_break_schedule AND v_name=''nail'' AND v_end::time<=time ''13:00'' AND EXISTS (SELECT 1 FROM public.slots WHERE booking_name(instructor)=v_name))';
 IF (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 THEN RAISE EXCEPTION 'NAIL_NOVEMBER_AVAILABILITY_ANCHOR_REQUIRES_REVIEW'; END IF;
 EXECUTE replace(definition,old_text,new_text);
END;
$patch$;

-- A lock opens exactly one course, trimming only empty unavailable/available
-- planning rows. Reservations, including cancelled historical rows, forbid edits.
CREATE OR REPLACE FUNCTION public.open_nail_course(p_start timestamptz,p_end timestamptz,p_teacher text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $s$
DECLARE teacher public.instructors%ROWTYPE; item public.slots%ROWTYPE; result_id uuid;
 remainder jsonb; tails jsonb:='[]'::jsonb; removed jsonb:='[]'::jsonb; target_key text; target_label text;
 touched uuid[]:=ARRAY[]::uuid[]; tail_id uuid; confirmed_slots jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(20260908,1);
 IF split_part(public.booking_name(p_teacher),' ',1)<>'nail'
    OR NOT public.uses_lesson_course_schedule(p_start,p_teacher) OR p_end-p_start<>interval '45 minutes' THEN
    RAISE EXCEPTION 'INVALID_SLOT_DATA'; END IF;
 PERFORM public.assert_lesson_course_schedule(p_start,p_end,p_teacher);
 IF p_start<=now() THEN RAISE EXCEPTION 'SLOT_IN_PAST'; END IF;
 IF (SELECT count(*) FROM public.instructors WHERE public.booking_name(prenom)='nail')>1 THEN
    RAISE EXCEPTION 'AMBIGUOUS_INSTRUCTOR'; END IF;
 SELECT * INTO teacher FROM public.instructors WHERE public.booking_name(prenom)=public.booking_name(p_teacher)
    OR public.booking_name(concat_ws(' ',prenom,nom))=public.booking_name(p_teacher) ORDER BY id LIMIT 1;
 IF teacher.id IS NOT NULL AND NOT coalesce(teacher.is_active,false) THEN RAISE EXCEPTION 'INSTRUCTOR_NOT_AVAILABLE'; END IF;
 target_label:=coalesce(nullif(teacher.prenom,''),p_teacher);
 IF teacher.id IS NULL AND NOT EXISTS(SELECT 1 FROM public.slots WHERE public.booking_name(instructor)=public.booking_name(p_teacher)) THEN
    RAISE EXCEPTION 'INSTRUCTOR_NOT_AVAILABLE'; END IF;
 target_key:=public.booking_instructor_key(target_label,teacher.id);
 PERFORM s.id FROM public.slots s WHERE public.booking_instructor_key(s.instructor,s.instructor_id)=target_key
    AND s.start_at<p_end AND s.end_at>p_start ORDER BY s.id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM public.slots s WHERE public.booking_instructor_key(s.instructor,s.instructor_id)=target_key
    AND s.start_at<p_end AND s.end_at>p_start AND (s.status NOT IN ('available','indisponible')
       OR EXISTS(SELECT 1 FROM public.reservations r WHERE r.slot_id=s.id))) THEN RAISE EXCEPTION 'SLOT_HAS_RESERVATIONS'; END IF;
 -- Never release a multiday or all-day leave from a single course lock.
 IF EXISTS(SELECT 1 FROM public.slots s WHERE public.booking_instructor_key(s.instructor,s.instructor_id)=target_key
    AND s.start_at<p_end AND s.end_at>p_start AND s.status='indisponible'
    AND (s.end_at-s.start_at>interval '12 hours'
       OR (s.start_at AT TIME ZONE 'Europe/Paris')::date<>(s.end_at AT TIME ZONE 'Europe/Paris')::date)) THEN RAISE EXCEPTION 'OVERLAPPING_BLOCK'; END IF;
 FOR item IN SELECT s.* FROM public.slots s WHERE public.booking_instructor_key(s.instructor,s.instructor_id)=target_key
    AND s.start_at<p_end AND s.end_at>p_start ORDER BY s.start_at,s.id LOOP
    touched:=array_append(touched,item.id); removed:=removed||jsonb_build_array(item.id);
    IF item.end_at>p_end THEN tails:=tails||jsonb_build_array(jsonb_build_object('start',p_end,'end',item.end_at,
       'label',item.instructor,'instructor_id',item.instructor_id,'status',item.status,'notes',item.notes)); END IF;
    IF item.start_at<p_start THEN UPDATE public.slots SET end_at=p_start WHERE id=item.id;
    ELSIF item.start_at=p_start AND result_id IS NULL THEN
       UPDATE public.slots SET end_at=p_end,status='available',notes='[ADMIN_OPEN]' WHERE id=item.id;
       result_id:=item.id;
    ELSE DELETE FROM public.slots WHERE id=item.id; END IF;
 END LOOP;
 IF result_id IS NULL THEN INSERT INTO public.slots(start_at,end_at,instructor,instructor_id,status,notes)
    VALUES(p_start,p_end,target_label,teacher.id,'available','[ADMIN_OPEN]') RETURNING id INTO result_id; END IF;
 touched:=array_append(touched,result_id);
 FOR remainder IN SELECT value FROM jsonb_array_elements(tails) LOOP
    INSERT INTO public.slots(start_at,end_at,instructor,instructor_id,status,notes)
       VALUES((remainder->>'start')::timestamptz,(remainder->>'end')::timestamptz,remainder->>'label',
       (remainder->>'instructor_id')::uuid,remainder->>'status',remainder->>'notes') RETURNING id INTO tail_id;
    touched:=array_append(touched,tail_id);
 END LOOP;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'start_at',s.start_at,'end_at',s.end_at,
    'instructor',s.instructor,'instructor_id',s.instructor_id,'status',s.status,'notes',s.notes) ORDER BY s.start_at,s.id),'[]'::jsonb)
    INTO confirmed_slots FROM public.slots s WHERE s.id=ANY(touched);
 RETURN jsonb_build_object('ok',true,'slot_id',result_id,'removedSlotIds',removed,'slots',confirmed_slots);
END;
$s$;
REVOKE ALL ON FUNCTION public.open_nail_course(timestamptz,timestamptz,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.open_nail_course(timestamptz,timestamptz,text) TO service_role;

DO $opening$
DECLARE definition text; old_text text;
BEGIN
 SELECT pg_get_functiondef('public.admin_open_planning_slot(timestamptz,timestamptz,text)'::regprocedure) INTO definition;
 IF position('NAIL_NOVEMBER_OPENING_20261016' IN definition)>0 THEN RETURN; END IF;
 old_text:='PERFORM pg_advisory_xact_lock(20260908,1);';
 IF (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 THEN RAISE EXCEPTION 'NAIL_NOVEMBER_OPENING_ANCHOR_REQUIRES_REVIEW'; END IF;
 definition:=replace(definition,old_text,old_text||E'\n    -- NAIL_NOVEMBER_OPENING_20261016\n    IF split_part(public.booking_name(p_teacher),'' '',1)=''nail'' AND public.uses_lesson_course_schedule(p_start,p_teacher) THEN\n        RETURN public.open_nail_course(p_start,p_end,p_teacher);\n    END IF;');
 EXECUTE definition;
END;
$opening$;

DO $retime$
DECLARE v_revision constant text:='nail-continuous-20261101-v1'; protected_table text; table_state jsonb;
 before_business jsonb:='{}'::jsonb; after_business jsonb:='{}'::jsonb; expected jsonb; actual jsonb; item record;
 pause_starts constant time[]:=ARRAY[time '07:00',time '07:45',time '08:30',time '09:25',time '10:10',time '10:55',time '12:00',time '12:45',time '13:30',time '14:15',time '15:00',time '15:55',time '16:40',time '17:25',time '18:30',time '19:15'];
BEGIN
 LOCK TABLE public.slots,public.reservations,public.instructors,public.users,public.lesson_contracts,public.invoices,public.payments IN SHARE ROW EXCLUSIVE MODE;
 IF EXISTS(SELECT 1 FROM public.lesson_schedule_migration_runs WHERE revision=v_revision) THEN RETURN; END IF;
 FOREACH protected_table IN ARRAY ARRAY['users','reservations','instructors','lesson_contracts','invoices','payments'] LOOP
    EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.id),''[]''::jsonb) FROM public.%I t',protected_table) INTO table_state;
    before_business:=before_business||jsonb_build_object(protected_table,table_state);
 END LOOP;
 CREATE TEMP TABLE nail_course_plan ON COMMIT DROP AS SELECT s.id,s.start_at old_start,s.end_at old_end,
    ((s.start_at AT TIME ZONE 'Europe/Paris')::date+time '07:00'+(array_position(pause_starts,(s.start_at AT TIME ZONE 'Europe/Paris')::time)-1)*interval '45 minutes') AT TIME ZONE 'Europe/Paris' new_start
    FROM public.slots s WHERE s.start_at>='2026-11-01 00:00 Europe/Paris'::timestamptz AND s.start_at>now()
       AND split_part(public.booking_name(s.instructor),' ',1)='nail' AND s.status IN ('available','booked')
       AND s.end_at-s.start_at=interval '45 minutes' AND (s.start_at AT TIME ZONE 'Europe/Paris')::time=ANY(pause_starts);
 IF EXISTS(SELECT 1 FROM public.slots s WHERE s.start_at>='2026-11-01 00:00 Europe/Paris'::timestamptz AND s.start_at>now()
    AND split_part(public.booking_name(s.instructor),' ',1)='nail' AND s.status='booked'
    AND s.end_at-s.start_at NOT IN (interval '45 minutes',interval '120 minutes')) THEN RAISE EXCEPTION 'NAIL_NOVEMBER_DURATION_REQUIRES_REVIEW'; END IF;
 IF EXISTS(SELECT 1 FROM public.slots s WHERE s.start_at>='2026-11-01 00:00 Europe/Paris'::timestamptz AND s.start_at>now()
    AND split_part(public.booking_name(s.instructor),' ',1)='nail' AND s.status='booked'
    AND s.end_at-s.start_at=interval '120 minutes' AND NOT (
       (s.id='33c35ae4-73fc-4050-b651-8cd8b7f8cc83'::uuid AND s.start_at='2026-11-02 11:00 Europe/Paris'::timestamptz AND s.end_at='2026-11-02 13:00 Europe/Paris'::timestamptz)
       OR (s.id='4db68872-ffb4-4319-bbf0-ffcf7fed2246'::uuid AND s.start_at='2026-11-07 09:00 Europe/Paris'::timestamptz AND s.end_at='2026-11-07 11:00 Europe/Paris'::timestamptz))) THEN
    RAISE EXCEPTION 'NAIL_NOVEMBER_HOURLY_EXCEPTION_REQUIRES_REVIEW'; END IF;
 CREATE TEMP TABLE nail_closed_openings ON COMMIT DROP AS SELECT s.id FROM public.slots s
    WHERE s.start_at>='2026-11-01 00:00 Europe/Paris'::timestamptz AND s.start_at>now()
       AND split_part(public.booking_name(s.instructor),' ',1)='nail' AND s.status='available'
       AND (s.end_at AT TIME ZONE 'Europe/Paris')::time>time '13:00'
       AND NOT EXISTS(SELECT 1 FROM public.reservations r WHERE r.slot_id=s.id);
 CREATE TEMP TABLE nail_projected ON COMMIT DROP AS SELECT s.*,coalesce(p.new_start,s.start_at) projected_start,
    coalesce(p.new_start+(s.end_at-s.start_at),s.end_at) projected_end,p.new_start IS DISTINCT FROM s.start_at AND p.id IS NOT NULL changed
    FROM public.slots s LEFT JOIN nail_course_plan p ON p.id=s.id;
 IF EXISTS(SELECT 1 FROM nail_projected a JOIN nail_projected b ON a.id<b.id
    AND a.projected_start<b.projected_end AND a.projected_end>b.projected_start WHERE (a.changed OR b.changed)
    AND a.status IN ('booked','permis','indisponible') AND b.status IN ('booked','permis','indisponible')
    AND (public.booking_instructor_key(a.instructor,a.instructor_id)=public.booking_instructor_key(b.instructor,b.instructor_id)
       OR (a.status IN ('booked','permis') AND b.status IN ('booked','permis') AND
       (public.booking_vehicles(a.notes)&&public.booking_vehicles(b.notes) OR cardinality(public.booking_vehicles(a.notes))=0 OR cardinality(public.booking_vehicles(b.notes))=0)))) THEN RAISE EXCEPTION 'NAIL_NOVEMBER_RESOURCE_CONFLICT'; END IF;
 IF EXISTS(SELECT 1 FROM public.reservations a JOIN nail_projected sa ON sa.id=a.slot_id JOIN public.reservations b
    ON a.id<b.id AND lower(a.email)=lower(b.email) JOIN nail_projected sb ON sb.id=b.slot_id
    WHERE (sa.changed OR sb.changed) AND sa.projected_start<sb.projected_end AND sa.projected_end>sb.projected_start
    AND coalesce(a.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
    AND coalesce(b.status,'upcoming') IN ('upcoming','booked','pending','done','completed')) THEN RAISE EXCEPTION 'NAIL_NOVEMBER_STUDENT_CONFLICT'; END IF;
 IF EXISTS(WITH lessons AS (
    SELECT r.id,lower(r.email) email,s.start_at original_start,s.end_at original_end,
       s.projected_start start_at,s.projected_end end_at,s.changed
    FROM public.reservations r JOIN nail_projected s ON s.id=r.slot_id
    WHERE coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
 ), preceding AS (
    SELECT l.*,max(original_end) OVER(PARTITION BY email ORDER BY original_start,original_end,id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) original_previous_end,
       max(end_at) OVER(PARTITION BY email ORDER BY start_at,end_at,id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) projected_previous_end FROM lessons l
 ), islands AS (
    SELECT p.*,sum(CASE WHEN original_previous_end IS NULL OR original_start>original_previous_end THEN 1 ELSE 0 END)
       OVER(PARTITION BY email ORDER BY original_start,original_end,id) original_group,
       sum(CASE WHEN projected_previous_end IS NULL OR start_at>projected_previous_end THEN 1 ELSE 0 END)
       OVER(PARTITION BY email ORDER BY start_at,end_at,id) projected_group FROM preceding p
 ), original_chains AS (
    SELECT email,original_group,max(original_end)-min(original_start) duration FROM islands GROUP BY email,original_group
 ), projected_chains AS (
    SELECT email,projected_group,max(end_at)-min(start_at) duration,bool_or(changed) changed FROM islands GROUP BY email,projected_group
 ) SELECT 1 FROM projected_chains p WHERE p.changed AND p.duration>interval '135 minutes'
    AND p.duration>(SELECT max(o.duration) FROM original_chains o JOIN islands i ON i.email=o.email AND i.original_group=o.original_group
       WHERE i.email=p.email AND i.projected_group=p.projected_group)) THEN RAISE EXCEPTION 'NAIL_NOVEMBER_CONSECUTIVE_COURSE_LIMIT'; END IF;
 SELECT coalesce(jsonb_agg((to_jsonb(s)-'updated_at')||jsonb_build_object('start_at',coalesce(p.new_start,s.start_at),
    'end_at',coalesce(p.new_start+(s.end_at-s.start_at),s.end_at),'status',CASE WHEN c.id IS NOT NULL THEN 'indisponible' ELSE s.status END,
    'notes',CASE WHEN c.id IS NOT NULL THEN trim(replace(coalesce(s.notes,''),'[ADMIN_OPEN]','')) ELSE s.notes END) ORDER BY s.id),'[]'::jsonb) INTO expected
    FROM public.slots s LEFT JOIN nail_course_plan p ON p.id=s.id LEFT JOIN nail_closed_openings c ON c.id=s.id;
 FOR item IN SELECT s.* FROM public.slots s JOIN nail_closed_openings c ON c.id=s.id ORDER BY s.start_at,s.id LOOP
    UPDATE public.slots SET status='indisponible',notes=trim(replace(coalesce(notes,''),'[ADMIN_OPEN]','')) WHERE id=item.id;
    INSERT INTO public.lesson_schedule_change_audit(revision,record_kind,record_id,before_state,after_state)
       VALUES(v_revision,'slot',item.id,to_jsonb(item),to_jsonb(item)||jsonb_build_object('status','indisponible',
       'notes',trim(replace(coalesce(item.notes,''),'[ADMIN_OPEN]',''))));
 END LOOP;
 -- Shifts are backwards; earliest first avoids transient overlaps.
 FOR item IN SELECT * FROM nail_course_plan ORDER BY old_start,id LOOP
    IF item.new_start IS DISTINCT FROM item.old_start THEN
       UPDATE public.slots SET start_at=item.new_start,end_at=item.new_start+(item.old_end-item.old_start) WHERE id=item.id;
    END IF;
    INSERT INTO public.lesson_schedule_change_audit(revision,record_kind,record_id,before_state,after_state)
       VALUES(v_revision,'slot',item.id,jsonb_build_object('id',item.id,'start_at',item.old_start,'end_at',item.old_end),
       jsonb_build_object('id',item.id,'start_at',item.new_start,'end_at',item.new_start+(item.old_end-item.old_start)))
       ON CONFLICT(revision,record_kind,record_id) DO UPDATE SET after_state=lesson_schedule_change_audit.after_state||EXCLUDED.after_state;
 END LOOP;
 INSERT INTO public.lesson_schedule_migration_runs(revision,effective_date,slots_recorded,slots_moved,instructors_updated)
    SELECT v_revision,date '2026-11-01',count(*),count(*) FILTER(WHERE new_start IS DISTINCT FROM old_start),0 FROM nail_course_plan;
 SET CONSTRAINTS ALL IMMEDIATE;
 FOREACH protected_table IN ARRAY ARRAY['users','reservations','instructors','lesson_contracts','invoices','payments'] LOOP
    EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.id),''[]''::jsonb) FROM public.%I t',protected_table) INTO table_state;
    after_business:=after_business||jsonb_build_object(protected_table,table_state);
 END LOOP;
 IF after_business IS DISTINCT FROM before_business THEN RAISE EXCEPTION 'NAIL_NOVEMBER_BUSINESS_RECORDS_CHANGED'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(s)-'updated_at' ORDER BY s.id),'[]'::jsonb) INTO actual FROM public.slots s;
 IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'NAIL_NOVEMBER_SLOT_RECORDS_CHANGED'; END IF;
END;
$retime$;
NOTIFY pgrst,'reload schema';
COMMIT;
