-- Install after the instructor break reschedule, opening cleanup and email migrations.
-- The production-compatible default retains the existing strict trigger behavior.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public.instructor_break_opening_is_disposable(p_id uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $opening$
DECLARE relation_name text; in_use boolean;
BEGIN
    IF NOT EXISTS(SELECT 1 FROM public.slots s WHERE s.id=p_id AND s.status='available'
        AND coalesce(s.notes,'') ~* '^[[:space:]]*(\[vehicle:[a-z0-9-]+\][[:space:]]*)*$')
       OR EXISTS(SELECT 1 FROM public.reservations WHERE slot_id=p_id) THEN RETURN false; END IF;
    FOREACH relation_name IN ARRAY ARRAY['lesson_reports','lesson_attendance_events','student_supplemental_lesson_assignments','student_mock_exam_reports'] LOOP
        IF to_regclass('public.'||relation_name) IS NULL THEN CONTINUE; END IF;
        EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.%I WHERE %s)',relation_name,
            CASE WHEN relation_name='student_mock_exam_reports' THEN '$1=ANY(slot_ids)' ELSE 'slot_id=$1' END) INTO in_use USING p_id;
        IF in_use THEN RETURN false; END IF;
    END LOOP;
    RETURN true;
END;
$opening$;

-- Identify only moved members of newly created conflicts. Fixed rows are used as
-- constraints but never selected for change. This helper runs inside the trigger.
CREATE OR REPLACE FUNCTION public.instructor_break_plan_conflicts()
RETURNS TABLE(slot_id uuid, reason text) LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $conflicts$
DECLARE lesson record;
BEGIN
    RETURN QUERY
    WITH p AS MATERIALIZED (
      SELECT s.*, s.status='available' AND public.instructor_break_opening_is_disposable(s.id) AS disposable
      FROM pg_temp.instructor_break_projected_slots s
    ), teacher AS (
      SELECT a.id, b.id other FROM p a JOIN p b ON a.id<b.id AND a.teacher_key=b.teacher_key
       AND a.start_at<b.end_at AND a.end_at>b.start_at
      WHERE (a.changed OR b.changed) AND NOT (a.disposable OR b.disposable)
       AND ((a.status IN ('booked','permis','indisponible') AND b.status IN ('booked','permis','indisponible'))
           OR (a.status='available' AND b.status IN ('booked','permis','indisponible'))
           OR (b.status='available' AND a.status IN ('booked','permis','indisponible')))
    ), vehicle AS (
      SELECT a.id, b.id other FROM p a JOIN p b ON a.id<b.id AND a.start_at<b.end_at AND a.end_at>b.start_at
      WHERE (a.changed OR b.changed) AND a.status IN ('booked','permis') AND b.status IN ('booked','permis')
       AND (a.vehicles && b.vehicles OR cardinality(a.vehicles)=0 OR cardinality(b.vehicles)=0)
    ), student_lessons AS (
      SELECT r.id, s.id slot_id, lower(r.email) email, s.original_start, s.original_end, s.start_at, s.end_at, s.changed
      FROM public.reservations r JOIN p s ON s.id=r.slot_id
      WHERE coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
    ), student AS (
      SELECT a.slot_id id,b.slot_id other FROM student_lessons a JOIN student_lessons b ON a.id<b.id AND a.email=b.email
       AND a.start_at<b.end_at AND a.end_at>b.start_at WHERE a.changed OR b.changed
    ), preceding AS (
      SELECT l.*,max(original_end) OVER(PARTITION BY email ORDER BY original_start,original_end,id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) old_previous_end,
       max(end_at) OVER(PARTITION BY email ORDER BY start_at,end_at,id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) new_previous_end
      FROM student_lessons l
    ), islands AS (
      SELECT l.*,sum(CASE WHEN old_previous_end IS NULL OR original_start>old_previous_end THEN 1 ELSE 0 END) OVER(PARTITION BY email ORDER BY original_start,original_end,id) old_group,
       sum(CASE WHEN new_previous_end IS NULL OR start_at>new_previous_end THEN 1 ELSE 0 END) OVER(PARTITION BY email ORDER BY start_at,end_at,id) new_group
      FROM preceding l
    ), old_chains AS (
      SELECT email,old_group,max(original_end)-min(original_start) duration FROM islands GROUP BY email,old_group
    ), oversized_chains AS (
      SELECT i.email,i.new_group FROM islands i GROUP BY i.email,i.new_group
      HAVING bool_or(i.changed) AND max(i.end_at)-min(i.start_at)>interval '135 minutes'
       AND max(i.end_at)-min(i.start_at)>(SELECT max(o.duration) FROM old_chains o JOIN islands k ON k.email=o.email AND k.old_group=o.old_group
         WHERE k.email=i.email AND k.new_group=i.new_group)
    ), detected AS (
      SELECT v.slot,'INSTRUCTOR_RESCHEDULE_INSTRUCTOR_CONFLICT'::text AS reason,1 priority FROM teacher t CROSS JOIN LATERAL (VALUES (t.id),(t.other)) v(slot)
      UNION ALL SELECT v.slot,'INSTRUCTOR_RESCHEDULE_VEHICLE_CONFLICT',2 FROM vehicle t CROSS JOIN LATERAL (VALUES (t.id),(t.other)) v(slot)
      UNION ALL SELECT v.slot,'INSTRUCTOR_RESCHEDULE_STUDENT_CONFLICT',3 FROM student t CROSS JOIN LATERAL (VALUES (t.id),(t.other)) v(slot)
      UNION ALL SELECT i.slot_id,'INSTRUCTOR_RESCHEDULE_CONSECUTIVE_COURSE_LIMIT',4 FROM islands i JOIN oversized_chains o USING(email,new_group)
    )
    SELECT DISTINCT ON(d.slot) d.slot,d.reason FROM detected d JOIN p ON p.id=d.slot AND p.changed ORDER BY d.slot,d.priority;

    -- This guard is optional on older projects; the supervisor may not override it.
    IF to_regprocedure('public.assert_consumer_lesson_start(text,timestamptz)') IS NOT NULL THEN
        FOR lesson IN SELECT s.id,s.start_at,r.email FROM pg_temp.instructor_break_projected_slots s
            JOIN public.reservations r ON r.slot_id=s.id WHERE s.changed AND s.status='booked'
              AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed') LOOP
            BEGIN
                PERFORM public.assert_consumer_lesson_start(lesson.email,lesson.start_at);
            EXCEPTION WHEN raise_exception THEN
                IF SQLERRM<>'CONTRACT_EARLY_START_CONSENT_REQUIRED' THEN RAISE; END IF;
                slot_id:=lesson.id;
                reason:='CONTRACT_EARLY_START_CONSENT_REQUIRED';
                RETURN NEXT;
            END;
        END LOOP;
    END IF;
END;
$conflicts$;

-- Preserve the installed strict trigger and existing locks/atomic audited writes.
-- The administrator RPC opts in using a transaction-scoped instructor ID.
DO $migration$
DECLARE
    definition text:=replace(pg_get_functiondef(to_regprocedure('public.protect_instructor_break_preference()')),chr(13)||chr(10),chr(10));
    patch record;
BEGIN
    IF strpos(definition,'-- ADMIN_BREAK_REVIEW_20261116')>0 THEN RETURN; END IF;
    IF definition IS NULL OR strpos(definition,'retired_openings jsonb')=0 OR strpos(definition,'opening_in_use')=0 THEN
        RAISE EXCEPTION 'INSTRUCTOR_BREAK_REVIEW_BASELINE_REQUIRED'; END IF;
    FOR patch IN SELECT * FROM (VALUES
      ($old$    changes jsonb;$old$,
       $new$    changes jsonb;
    -- ADMIN_BREAK_REVIEW_20261116
    reviewed boolean:=coalesce(current_setting('breteuil_migration.instructor_break_choice',true), '')=OLD.id::text;
    kept jsonb:='[]'::jsonb;
    kept_this_round jsonb;
    result_moves jsonb;
    result_retired jsonb;$new$),
      ($old$        IF extract(epoch FROM item.end_at-item.start_at) NOT IN (2700,5400,8100)$old$,
       $new$        IF (reviewed AND item.status='indisponible') OR extract(epoch FROM item.end_at-item.start_at) NOT IN (2700,5400,8100)$new$),
      ($old$        IF NOT (SELECT bool_and(new_grid[ordinal]+n*45=ANY(new_grid)) FROM generate_series(0,course_count-1) n) THEN
            RAISE EXCEPTION 'INSTRUCTOR_RESCHEDULE_GROUP_CROSSES_BREAK' USING DETAIL=item.id::text;
        END IF;
        projected_start:=((item.start_at AT TIME ZONE 'Europe/Paris')::date::timestamp
            +make_interval(mins=>new_grid[ordinal])) AT TIME ZONE 'Europe/Paris';$old$,
       $new$        projected_start:=((item.start_at AT TIME ZONE 'Europe/Paris')::date::timestamp
            +make_interval(mins=>new_grid[ordinal])) AT TIME ZONE 'Europe/Paris';
        IF NOT (SELECT bool_and(new_grid[ordinal]+n*45=ANY(new_grid)) FROM generate_series(0,course_count-1) n) THEN
            IF NOT reviewed THEN RAISE EXCEPTION 'INSTRUCTOR_RESCHEDULE_GROUP_CROSSES_BREAK' USING DETAIL=item.id::text; END IF;
            kept:=kept||jsonb_build_array(jsonb_build_object('slot_id',item.id,'status',item.status,
              'start_at',item.start_at,'end_at',item.end_at,'proposed_start',projected_start,
              'proposed_end',projected_start+(item.end_at-item.start_at),'reason','INSTRUCTOR_RESCHEDULE_GROUP_CROSSES_BREAK'));
            CONTINUE;
        END IF;$new$),
      ($old$    -- An empty grid opening yields to a course, exam or closed interval.$old$,
       $new$    IF reviewed THEN
        LOOP
            SELECT coalesce(jsonb_agg(jsonb_build_object('slot_id',p.id,'status',s.status,'start_at',p.old_start,
                'end_at',p.old_end,'proposed_start',p.new_start,'proposed_end',p.new_end,'reason',c.reason)
                ORDER BY p.old_start,p.id),'[]'::jsonb)
            INTO kept_this_round FROM pg_temp.instructor_break_retime_plan p
            JOIN pg_temp.instructor_break_projected_slots s ON s.id=p.id
            JOIN (SELECT DISTINCT ON(slot_id) slot_id,reason FROM public.instructor_break_plan_conflicts() ORDER BY slot_id,reason) c ON c.slot_id=p.id;
            EXIT WHEN jsonb_array_length(kept_this_round)=0;
            kept:=kept||kept_this_round;
            UPDATE pg_temp.instructor_break_projected_slots SET start_at=original_start,end_at=original_end,changed=false
              WHERE id IN (SELECT (k.value->>'slot_id')::uuid FROM jsonb_array_elements(kept_this_round) k);
            DELETE FROM pg_temp.instructor_break_retime_plan
              WHERE id IN (SELECT (k.value->>'slot_id')::uuid FROM jsonb_array_elements(kept_this_round) k);
        END LOOP;
    END IF;
    -- An empty grid opening yields to a course, exam or closed interval.$new$),
      ($old$    RETURN NEW;
END;$old$,
       $new$    IF reviewed THEN
        SELECT coalesce(jsonb_agg(jsonb_build_object('slot_id',p.id,'status',p.before_state->>'status',
            'start_at',p.old_start,'end_at',p.old_end,'proposed_start',p.new_start,'proposed_end',p.new_end)
            ORDER BY p.old_start,p.id),'[]'::jsonb) INTO result_moves FROM pg_temp.instructor_break_retime_plan p;
        SELECT coalesce(jsonb_agg(jsonb_build_object('slot_id',c->>'id','status','available',
            'start_at',c->'before'->>'start_at','end_at',c->'before'->>'end_at') ORDER BY c->'before'->>'start_at',c->>'id'),'[]'::jsonb)
            INTO result_retired FROM jsonb_array_elements(retired_openings) c;
        SELECT coalesce(jsonb_agg(c ORDER BY (c->>'start_at')::timestamptz,c->>'slot_id'),'[]'::jsonb)
            INTO kept FROM jsonb_array_elements(kept) c;
        PERFORM set_config('breteuil_migration.instructor_break_plan',jsonb_build_object('effective_date',effective_date,
            'moves',result_moves,'moved_count',jsonb_array_length(result_moves),'retired',result_retired,'retired_count',jsonb_array_length(result_retired),
            'kept_count',jsonb_array_length(kept),'conflicts',kept,'retained',kept,'can_apply',true)::text,true);
    END IF;
    RETURN NEW;
END;$new$)
    ) AS patches(anchor,replacement) LOOP
        -- The SQL editor may transport these dollar quotes with Windows line endings.
        patch.anchor:=replace(patch.anchor,chr(13)||chr(10),chr(10));
        patch.replacement:=replace(patch.replacement,chr(13)||chr(10),chr(10));
        IF length(definition)-length(replace(definition,patch.anchor,''))<>length(patch.anchor) THEN
            RAISE EXCEPTION 'INSTRUCTOR_BREAK_REVIEW_BASELINE_CHANGED'; END IF;
        definition:=replace(definition,patch.anchor,patch.replacement);
    END LOOP;
    EXECUTE definition;
END;
$migration$;

CREATE OR REPLACE FUNCTION public.admin_instructor_break_change_plan(
    p_instructor_id uuid,p_profile jsonb,p_actor text,p_preview_token text,p_preview boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET TimeZone='UTC' AS $plan$
DECLARE
    original public.instructors%ROWTYPE;
    candidate public.instructors%ROWTYPE;
    saved public.instructors%ROWTYPE;
    result jsonb;
    token text;
    reservation_snapshot jsonb;
    previous_choice text:=coalesce(current_setting('breteuil_migration.instructor_break_choice',true),'');
    previous_plan text:=coalesce(current_setting('breteuil_migration.instructor_break_plan',true),'');
BEGIN
    IF NOT EXISTS(SELECT 1 FROM public.users u WHERE lower(btrim(u.email))=lower(btrim(p_actor)) AND u.is_admin IS TRUE
        AND to_jsonb(u)->>'account_deleted_at' IS NULL AND to_jsonb(u)->>'account_archived_at' IS NULL
        AND to_jsonb(u)->>'is_active' IS DISTINCT FROM 'false') THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
    IF jsonb_typeof(p_profile) IS DISTINCT FROM 'object' OR p_preview IS NULL OR (NOT p_preview AND coalesce(p_preview_token,'') !~ '^[a-f0-9]{64}$') THEN
        RAISE EXCEPTION 'INSTRUCTOR_RESCHEDULE_PREVIEW_STALE'; END IF;
    PERFORM pg_advisory_xact_lock(20260908,1);
    BEGIN
        SELECT * INTO original FROM public.instructors WHERE id=p_instructor_id FOR UPDATE NOWAIT;
    EXCEPTION WHEN lock_not_available THEN
        RAISE EXCEPTION 'INSTRUCTOR_RESCHEDULE_PREVIEW_STALE';
    END;
    IF NOT FOUND THEN RAISE EXCEPTION 'INSTRUCTOR_NOT_FOUND'; END IF;
    candidate:=jsonb_populate_record(original,p_profile);
    IF candidate.no_automatic_breaks IS NOT DISTINCT FROM original.no_automatic_breaks AND
       candidate.extra_ten_minute_breaks IS NOT DISTINCT FROM original.extra_ten_minute_breaks THEN
        RAISE EXCEPTION 'INSTRUCTOR_RESCHEDULE_PREVIEW_STALE'; END IF;
    IF candidate.no_automatic_breaks IS NULL OR candidate.extra_ten_minute_breaks IS NULL OR
       (candidate.no_automatic_breaks AND candidate.extra_ten_minute_breaks) THEN RAISE EXCEPTION 'INVALID_INSTRUCTOR_BREAK_PREFERENCE'; END IF;
    IF candidate.work_schedule='part_time' AND p_profile ? 'custom_schedule' THEN
        candidate.custom_schedule:=candidate.custom_schedule-'__lesson_break_schedule';
        IF original.custom_schedule ? '__lesson_break_schedule' THEN
            IF jsonb_typeof(candidate.custom_schedule) IS DISTINCT FROM 'object' THEN
                RAISE EXCEPTION 'INSTRUCTOR_SCHEDULE_TRANSITION_REQUIRES_REVIEW'; END IF;
            candidate.custom_schedule:=candidate.custom_schedule||jsonb_build_object('__lesson_break_schedule',original.custom_schedule->'__lesson_break_schedule');
        END IF;
    END IF;
    BEGIN
        PERFORM set_config('breteuil_migration.instructor_break_choice',p_instructor_id::text,true);
        PERFORM set_config('breteuil_migration.instructor_break_plan','',true);
        UPDATE public.instructors SET prenom=candidate.prenom,nom=candidate.nom,gender=candidate.gender,email=candidate.email,
            telephone=candidate.telephone,teaching_authorization_number=candidate.teaching_authorization_number,
            teaching_authorization_date=candidate.teaching_authorization_date,monthly_salary_charges=candidate.monthly_salary_charges,
            specialites=candidate.specialites,is_active=candidate.is_active,visible_to_students=candidate.visible_to_students,
            work_schedule=candidate.work_schedule,custom_schedule=candidate.custom_schedule,
            preferred_automatic_vehicle_id=candidate.preferred_automatic_vehicle_id,password_hash=candidate.password_hash,
            no_automatic_breaks=candidate.no_automatic_breaks,extra_ten_minute_breaks=candidate.extra_ten_minute_breaks
            WHERE id=p_instructor_id RETURNING * INTO saved;
        result:=nullif(current_setting('breteuil_migration.instructor_break_plan',true),'')::jsonb;
        IF result IS NULL THEN RAISE EXCEPTION 'INSTRUCTOR_RESCHEDULE_PREVIEW_STALE'; END IF;
        SELECT coalesce(jsonb_agg(jsonb_build_array(r.id,r.slot_id,lower(r.email),r.status) ORDER BY r.id),'[]'::jsonb)
          INTO reservation_snapshot FROM public.reservations r
          WHERE r.slot_id IN (SELECT (m->>'slot_id')::uuid FROM jsonb_array_elements((result->'moves')||(result->'retained')) m);
        token:=encode(sha256(convert_to(jsonb_build_array(lower(btrim(p_actor)),to_jsonb(original),
            to_jsonb(candidate)-'password_hash',result,reservation_snapshot)::text,'UTF8')),'hex');
        result:=result||jsonb_build_object('preview_token',token);
        IF p_preview THEN
            -- Force rollback of slot/profile/audit/outbox writes. The local JSON survives.
            RAISE EXCEPTION USING ERRCODE='Z0010', MESSAGE='INSTRUCTOR_BREAK_PREVIEW_COMPLETE';
        END IF;
        IF token IS DISTINCT FROM p_preview_token THEN RAISE EXCEPTION 'INSTRUCTOR_RESCHEDULE_PREVIEW_STALE'; END IF;
        PERFORM set_config('breteuil_migration.instructor_break_choice',previous_choice,true);
        PERFORM set_config('breteuil_migration.instructor_break_plan',previous_plan,true);
        RETURN result||jsonb_build_object('applied',true,'instructor',to_jsonb(saved)-'password_hash');
    EXCEPTION WHEN SQLSTATE 'Z0010' THEN
        IF NOT p_preview OR SQLERRM<>'INSTRUCTOR_BREAK_PREVIEW_COMPLETE' THEN RAISE; END IF;
        RETURN result;
    END;
END;
$plan$;

CREATE OR REPLACE FUNCTION public.admin_preview_instructor_break_change(p_instructor_id uuid,p_profile jsonb,p_actor text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $preview$
    SELECT public.admin_instructor_break_change_plan(p_instructor_id,p_profile,p_actor,NULL,true);
$preview$;

CREATE OR REPLACE FUNCTION public.admin_apply_instructor_break_change(p_instructor_id uuid,p_profile jsonb,p_actor text,p_preview_token text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $apply$
    SELECT public.admin_instructor_break_change_plan(p_instructor_id,p_profile,p_actor,p_preview_token,false);
$apply$;

REVOKE ALL ON FUNCTION public.instructor_break_opening_is_disposable(uuid),public.instructor_break_plan_conflicts(),
    public.admin_instructor_break_change_plan(uuid,jsonb,text,text,boolean),
    public.admin_preview_instructor_break_change(uuid,jsonb,text),public.admin_apply_instructor_break_change(uuid,jsonb,text,text)
    FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.admin_preview_instructor_break_change(uuid,jsonb,text),
    public.admin_apply_instructor_break_change(uuid,jsonb,text,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
