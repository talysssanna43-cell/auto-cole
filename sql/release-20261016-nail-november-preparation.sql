-- Compatible preparation only. No activation, retiming or publication.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
SELECT pg_advisory_xact_lock(20260908,1);
CREATE TEMP TABLE nail_preparation_business(before_state jsonb) ON COMMIT DROP;
CREATE TEMP TABLE nail_preparation_routines ON COMMIT DROP AS SELECT p.oid,md5(pg_get_functiondef(p.oid)) definition,p.proowner,p.proacl::text acl FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.prokind IN ('f','p') AND p.proname NOT IN ('uses_lesson_course_schedule','assert_lesson_course_schedule','open_nail_course');
DO $guard$
BEGIN
IF to_regprocedure('public.uses_lesson_course_schedule(timestamptz,text)') IS NOT NULL AND (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.uses_lesson_course_schedule(timestamptz,text)'))<>'2d4783dd57b9bee8c2cda645cc77c6d8' THEN RAISE EXCEPTION 'NAIL_PREPARATION_HELPER_REQUIRES_REVIEW: uses_lesson_course_schedule'; END IF;
IF to_regprocedure('public.assert_lesson_course_schedule(timestamptz,timestamptz,text)') IS NOT NULL AND (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.assert_lesson_course_schedule(timestamptz,timestamptz,text)'))<>'af393c0b3e9a317257ffae0d8d3793de' THEN RAISE EXCEPTION 'NAIL_PREPARATION_HELPER_REQUIRES_REVIEW: assert_lesson_course_schedule'; END IF;
IF to_regprocedure('public.open_nail_course(timestamptz,timestamptz,text)') IS NOT NULL AND (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.open_nail_course(timestamptz,timestamptz,text)'))<>'c49ea6880e3d6dcef38f2943b7e54229' THEN RAISE EXCEPTION 'NAIL_PREPARATION_HELPER_REQUIRES_REVIEW: open_nail_course'; END IF;
IF to_regprocedure('public.uses_lesson_break_schedule(timestamptz,text)') IS NULL OR to_regclass('public.lesson_schedule_migration_runs') IS NULL THEN RAISE EXCEPTION 'NAIL_PREPARATION_PREREQUISITES_MISSING'; END IF;
END;
$guard$;
DO $snapshot$
DECLARE table_name text; state jsonb:='{}'::jsonb; digest text;
BEGIN
FOREACH table_name IN ARRAY ARRAY['users','slots','reservations','instructors','lesson_contracts','invoices','payments','lesson_schedule_migration_runs','lesson_schedule_change_audit'] LOOP
EXECUTE format('SELECT md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),''[]''::jsonb)::text) FROM public.%I t',table_name) INTO digest;
state:=state||jsonb_build_object(table_name,digest);
END LOOP;
INSERT INTO nail_preparation_business VALUES(state);
END;
$snapshot$;
CREATE OR REPLACE FUNCTION public.uses_lesson_course_schedule(p_start timestamptz,p_teacher text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $s$
 SELECT coalesce((p_start AT TIME ZONE 'Europe/Paris')::date>=date '2026-11-01',false);
$s$;
REVOKE ALL ON FUNCTION public.uses_lesson_course_schedule(timestamptz,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.uses_lesson_course_schedule(timestamptz,text) TO service_role;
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
REVOKE ALL ON FUNCTION public.assert_lesson_course_schedule(timestamptz,timestamptz,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.assert_lesson_course_schedule(timestamptz,timestamptz,text) TO service_role;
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
DO $verify$
DECLARE table_name text; state jsonb:='{}'::jsonb; digest text;
BEGIN
FOREACH table_name IN ARRAY ARRAY['users','slots','reservations','instructors','lesson_contracts','invoices','payments','lesson_schedule_migration_runs','lesson_schedule_change_audit'] LOOP
EXECUTE format('SELECT md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),''[]''::jsonb)::text) FROM public.%I t',table_name) INTO digest;
state:=state||jsonb_build_object(table_name,digest);
END LOOP;
IF state IS DISTINCT FROM (SELECT before_state FROM nail_preparation_business) THEN RAISE EXCEPTION 'NAIL_PREPARATION_BUSINESS_RECORDS_CHANGED'; END IF;
IF EXISTS(SELECT 1 FROM nail_preparation_routines old FULL JOIN (SELECT p.oid,md5(pg_get_functiondef(p.oid)) definition,p.proowner,p.proacl::text acl FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.prokind IN ('f','p') AND p.proname NOT IN ('uses_lesson_course_schedule','assert_lesson_course_schedule','open_nail_course')) current USING(oid) WHERE old IS DISTINCT FROM current) THEN RAISE EXCEPTION 'NAIL_PREPARATION_ACTIVE_ROUTINES_CHANGED'; END IF;
END;
$verify$;
NOTIFY pgrst,'reload schema';
COMMIT;
