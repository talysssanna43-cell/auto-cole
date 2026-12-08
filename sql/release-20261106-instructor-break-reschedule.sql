-- Local preparation. No live installation or publication is implied.
-- Updating a break preference atomically retimes future lessons from tomorrow
-- in Europe/Paris. IDs, durations, reservations and financial records stay intact.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
SELECT pg_advisory_xact_lock(20260908,1);

ALTER TABLE public.instructors ADD COLUMN IF NOT EXISTS break_schedule_history jsonb NOT NULL DEFAULT '[]'::jsonb;
CREATE TABLE IF NOT EXISTS public.instructor_break_reschedule_audit (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    instructor_id uuid NOT NULL,
    effective_date date NOT NULL,
    before_state jsonb NOT NULL,
    after_state jsonb NOT NULL,
    slot_changes jsonb NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.instructor_break_reschedule_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.instructor_break_reschedule_audit FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.instructor_break_reschedule_audit TO service_role;

CREATE OR REPLACE FUNCTION public.lesson_break_preferences_for_date(p_profile jsonb,p_date date)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=public,pg_temp AS $prefs$
DECLARE revision jsonb;
BEGIN
    FOR revision IN SELECT value FROM jsonb_array_elements(coalesce(p_profile->'break_schedule_history','[]'::jsonb))
        WITH ORDINALITY changes(value,position)
        WHERE (value->>'effective_date')::date>p_date ORDER BY (value->>'effective_date')::date,position LOOP
        RETURN revision->'before';
    END LOOP;
    RETURN jsonb_build_object('extra_ten_minute_breaks',coalesce((p_profile->>'extra_ten_minute_breaks')::boolean,false),
        'no_automatic_breaks',coalesce((p_profile->>'no_automatic_breaks')::boolean,false));
END;
$prefs$;

CREATE OR REPLACE FUNCTION public.lesson_course_starts_for_preferences(p_teacher text,p_extra boolean,p_none boolean)
RETURNS integer[] LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $starts$
    SELECT CASE WHEN p_none OR split_part(replace(public.booking_name(p_teacher),'-',' '),' ',1) IN ('nail','jean')
        THEN ARRAY[420,465,510,555,600,645,690,735,780,825,870,915,960,1005,1050,1095]
        WHEN split_part(replace(public.booking_name(p_teacher),'-',' '),' ',1)='said'
        THEN ARRAY[420,465,510,555,600,645,690,735,780,825,870,915,970,1015,1060,1105]
        WHEN p_extra THEN ARRAY[420,465,510,565,610,655,720,765,810,855,900,955,1000,1045,1110,1155]
        ELSE ARRAY[420,465,510,555,620,665,710,755,800,845,890,935,1000,1045,1090,1135] END;
$starts$;

-- A nested transition retains earlier part-time working windows as well.
CREATE OR REPLACE FUNCTION public.lesson_custom_schedule_for_date(p_schedule jsonb,p_start timestamptz)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=public,pg_temp AS $bounds$
DECLARE schedule jsonb:=p_schedule; local_date date:=(p_start AT TIME ZONE 'Europe/Paris')::date;
BEGIN
    WHILE jsonb_typeof(schedule->'__lesson_break_schedule'->'original_custom_schedule')='object'
        AND (schedule->'__lesson_break_schedule'->>'effective_date') ~ '^\d{4}-\d{2}-\d{2}$'
        AND local_date<(schedule->'__lesson_break_schedule'->>'effective_date')::date LOOP
        schedule:=schedule->'__lesson_break_schedule'->'original_custom_schedule';
    END LOOP;
    RETURN schedule;
END;
$bounds$;

-- Preserve the installed booking validator; change only its preference lookup.
DO $validator$
DECLARE definition text; old_text text:=E'SELECT count(*),coalesce(bool_or(extra_ten_minute_breaks),false),coalesce(bool_or(no_automatic_breaks),false)';
    new_text text:=E'SELECT count(*),coalesce(bool_or((public.lesson_break_preferences_for_date(to_jsonb(instructors),local_start::date)->>''extra_ten_minute_breaks'')::boolean),false),coalesce(bool_or((public.lesson_break_preferences_for_date(to_jsonb(instructors),local_start::date)->>''no_automatic_breaks'')::boolean),false)';
BEGIN
    SELECT pg_get_functiondef('public.assert_lesson_course_schedule(timestamptz,timestamptz,text)'::regprocedure) INTO definition;
    IF position('lesson_break_preferences_for_date' IN definition)>0 THEN RETURN; END IF;
    IF (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 THEN
        RAISE EXCEPTION 'INSTRUCTOR_RESCHEDULE_VALIDATOR_REQUIRES_REVIEW';
    END IF;
    EXECUTE replace(definition,old_text,new_text);
END;
$validator$;

CREATE OR REPLACE FUNCTION public.protect_instructor_break_preference()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $retime$
DECLARE
    effective_date date:=(now() AT TIME ZONE 'Europe/Paris')::date+1;
    boundary timestamptz;
    old_grid integer[];
    new_grid integer[];
    item record;
    start_minute integer;
    ordinal integer;
    course_count integer;
    offset_course integer;
    projected_start timestamptz;
    audit_id uuid:=gen_random_uuid();
    changes jsonb;
    schedule jsonb;
    day_name text;
    day_value jsonb;
    first_minute integer;
    last_minute integer;
BEGIN
    IF NEW.extra_ten_minute_breaks IS NOT DISTINCT FROM OLD.extra_ten_minute_breaks
        AND NEW.no_automatic_breaks IS NOT DISTINCT FROM OLD.no_automatic_breaks THEN RETURN NEW; END IF;
    IF NEW.extra_ten_minute_breaks AND NEW.no_automatic_breaks THEN RAISE EXCEPTION 'INVALID_INSTRUCTOR_BREAK_PREFERENCE'; END IF;
    PERFORM pg_advisory_xact_lock(20260908,1);
    LOCK TABLE public.slots,public.reservations IN SHARE ROW EXCLUSIVE MODE;
    boundary:=effective_date::timestamp AT TIME ZONE 'Europe/Paris';
    old_grid:=public.lesson_course_starts_for_preferences(OLD.prenom,OLD.extra_ten_minute_breaks,OLD.no_automatic_breaks);
    new_grid:=public.lesson_course_starts_for_preferences(OLD.prenom,NEW.extra_ten_minute_breaks,NEW.no_automatic_breaks);
    IF EXISTS(SELECT 1 FROM public.instructors i WHERE i.id<>OLD.id AND i.is_active
        AND public.booking_name(i.prenom)=public.booking_name(OLD.prenom)) THEN RAISE EXCEPTION 'AMBIGUOUS_INSTRUCTOR'; END IF;

    CREATE TEMP TABLE IF NOT EXISTS instructor_break_retime_plan (
        id uuid PRIMARY KEY,old_start timestamptz,old_end timestamptz,new_start timestamptz,new_end timestamptz,before_state jsonb
    ) ON COMMIT DROP;
    TRUNCATE pg_temp.instructor_break_retime_plan;
    FOR item IN SELECT s.* FROM public.slots s WHERE s.start_at>=boundary
        AND s.status IN ('available','booked','indisponible')
        AND (s.instructor_id=OLD.id OR (s.instructor_id IS NULL AND public.booking_name(s.instructor)=public.booking_name(OLD.prenom)))
        ORDER BY s.start_at,s.id LOOP
        -- Examinations, fixed blocks, hourly contracts and dated off-grid
        -- exceptions keep their real times; collision checks include them.
        IF extract(epoch FROM item.end_at-item.start_at) NOT IN (2700,5400,8100)
            OR (item.start_at AT TIME ZONE 'Europe/Paris')::date<>(item.end_at AT TIME ZONE 'Europe/Paris')::date
            OR extract(second FROM item.start_at)<>0 THEN CONTINUE; END IF;
        start_minute:=extract(hour FROM item.start_at AT TIME ZONE 'Europe/Paris')::integer*60
            +extract(minute FROM item.start_at AT TIME ZONE 'Europe/Paris')::integer;
        ordinal:=array_position(old_grid,start_minute);
        course_count:=extract(epoch FROM item.end_at-item.start_at)::integer/2700;
        IF ordinal IS NULL OR NOT (SELECT bool_and(start_minute+n*45=ANY(old_grid)) FROM generate_series(0,course_count-1) n) THEN CONTINUE; END IF;
        IF NOT (SELECT bool_and(new_grid[ordinal]+n*45=ANY(new_grid)) FROM generate_series(0,course_count-1) n) THEN
            RAISE EXCEPTION 'INSTRUCTOR_RESCHEDULE_GROUP_CROSSES_BREAK' USING DETAIL=item.id::text;
        END IF;
        projected_start:=((item.start_at AT TIME ZONE 'Europe/Paris')::date::timestamp
            +make_interval(mins=>new_grid[ordinal])) AT TIME ZONE 'Europe/Paris';
        IF projected_start IS DISTINCT FROM item.start_at THEN
            INSERT INTO pg_temp.instructor_break_retime_plan VALUES(item.id,item.start_at,item.end_at,
                projected_start,projected_start+(item.end_at-item.start_at),to_jsonb(item));
        END IF;
    END LOOP;

    CREATE TEMP TABLE IF NOT EXISTS instructor_break_projected_slots (
        id uuid,status text,teacher_key text,vehicles text[],original_start timestamptz,original_end timestamptz,
        start_at timestamptz,end_at timestamptz,changed boolean
    ) ON COMMIT DROP;
    TRUNCATE pg_temp.instructor_break_projected_slots;
    INSERT INTO pg_temp.instructor_break_projected_slots
        SELECT s.id,s.status,public.booking_instructor_key(s.instructor,s.instructor_id),public.booking_vehicles(s.notes),
            s.start_at,s.end_at,coalesce(p.new_start,s.start_at),coalesce(p.new_end,s.end_at),p.id IS NOT NULL
        FROM public.slots s LEFT JOIN pg_temp.instructor_break_retime_plan p ON p.id=s.id WHERE s.end_at>=boundary;
    IF EXISTS(SELECT 1 FROM pg_temp.instructor_break_projected_slots a JOIN pg_temp.instructor_break_projected_slots b
        ON a.id<b.id AND a.teacher_key=b.teacher_key AND a.start_at<b.end_at AND a.end_at>b.start_at
        WHERE (a.changed OR b.changed) AND (
            (a.status IN ('booked','permis','indisponible') AND b.status IN ('booked','permis','indisponible'))
            OR (a.status='available' AND b.status IN ('booked','permis','indisponible'))
            OR (b.status='available' AND a.status IN ('booked','permis','indisponible')))) THEN
        RAISE EXCEPTION 'INSTRUCTOR_RESCHEDULE_INSTRUCTOR_CONFLICT';
    END IF;
    IF EXISTS(SELECT 1 FROM pg_temp.instructor_break_projected_slots a JOIN pg_temp.instructor_break_projected_slots b
        ON a.id<b.id AND a.start_at<b.end_at AND a.end_at>b.start_at
        WHERE (a.changed OR b.changed) AND a.status IN ('booked','permis') AND b.status IN ('booked','permis')
            AND (a.vehicles && b.vehicles OR cardinality(a.vehicles)=0 OR cardinality(b.vehicles)=0)) THEN
        RAISE EXCEPTION 'INSTRUCTOR_RESCHEDULE_VEHICLE_CONFLICT';
    END IF;
    IF EXISTS(SELECT 1 FROM public.reservations a JOIN pg_temp.instructor_break_projected_slots sa ON sa.id=a.slot_id
        JOIN public.reservations b ON a.id<b.id AND lower(a.email)=lower(b.email)
        JOIN pg_temp.instructor_break_projected_slots sb ON sb.id=b.slot_id
        WHERE (sa.changed OR sb.changed) AND sa.start_at<sb.end_at AND sa.end_at>sb.start_at
            AND coalesce(a.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
            AND coalesce(b.status,'upcoming') IN ('upcoming','booked','pending','done','completed')) THEN
        RAISE EXCEPTION 'INSTRUCTOR_RESCHEDULE_STUDENT_CONFLICT';
    END IF;
    IF EXISTS(
        WITH lessons AS (
            SELECT r.id,lower(r.email) email,s.original_start,s.original_end,s.start_at,s.end_at,s.changed
            FROM public.reservations r JOIN pg_temp.instructor_break_projected_slots s ON s.id=r.slot_id
            WHERE coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
        ), preceding AS (
            SELECT l.*,max(original_end) OVER(PARTITION BY email ORDER BY original_start,original_end,id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) old_previous_end,
                max(end_at) OVER(PARTITION BY email ORDER BY start_at,end_at,id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) new_previous_end FROM lessons l
        ), islands AS (
            SELECT p.*,sum(CASE WHEN old_previous_end IS NULL OR original_start>old_previous_end THEN 1 ELSE 0 END) OVER(PARTITION BY email ORDER BY original_start,original_end,id) old_group,
                sum(CASE WHEN new_previous_end IS NULL OR start_at>new_previous_end THEN 1 ELSE 0 END) OVER(PARTITION BY email ORDER BY start_at,end_at,id) new_group FROM preceding p
        ), old_chains AS (
            SELECT email,old_group,max(original_end)-min(original_start) duration FROM islands GROUP BY email,old_group
        ), new_chains AS (
            SELECT email,new_group,max(end_at)-min(start_at) duration,bool_or(changed) changed FROM islands GROUP BY email,new_group
        ) SELECT 1 FROM new_chains p WHERE p.changed AND p.duration>interval '135 minutes'
            AND p.duration>(SELECT max(o.duration) FROM old_chains o JOIN islands i ON i.email=o.email AND i.old_group=o.old_group WHERE i.email=p.email AND i.new_group=p.new_group)
    ) THEN RAISE EXCEPTION 'INSTRUCTOR_RESCHEDULE_CONSECUTIVE_COURSE_LIMIT'; END IF;

    -- Keep the same ordinal teaching windows for part-time instructors.
    IF NEW.work_schedule='part_time' AND jsonb_typeof(NEW.custom_schedule)='object' THEN
        schedule:=NEW.custom_schedule;
        FOR day_name,day_value IN SELECT key,value FROM jsonb_each(schedule) WHERE key IN ('lundi','mardi','mercredi','jeudi','vendredi','samedi','dimanche') LOOP
            IF coalesce(day_value->>'start','')='' AND coalesce(day_value->>'end','')='' THEN CONTINUE; END IF;
            IF NOT coalesce(day_value->>'start','') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
                OR NOT coalesce(day_value->>'end','') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
                RAISE EXCEPTION 'INSTRUCTOR_SCHEDULE_TRANSITION_REQUIRES_REVIEW';
            END IF;
            SELECT min(new_grid[n]),max(new_grid[n]+45) INTO first_minute,last_minute FROM generate_subscripts(old_grid,1) n
                WHERE old_grid[n]>=extract(epoch FROM (day_value->>'start')::time)::integer/60
                    AND old_grid[n]+45<=extract(epoch FROM (day_value->>'end')::time)::integer/60;
            IF first_minute IS NOT NULL THEN
                schedule:=jsonb_set(schedule,ARRAY[day_name],day_value || jsonb_build_object(
                    'start',to_char(time '00:00'+make_interval(mins=>first_minute),'HH24:MI'),
                    'end',to_char(time '00:00'+make_interval(mins=>last_minute),'HH24:MI')));
            END IF;
        END LOOP;
        NEW.custom_schedule:=jsonb_set(schedule,ARRAY['__lesson_break_schedule'],jsonb_build_object(
            'effective_date',effective_date,'original_custom_schedule',coalesce(OLD.custom_schedule,'{}'::jsonb)));
    END IF;
    NEW.break_schedule_history:=OLD.break_schedule_history || jsonb_build_array(jsonb_build_object(
        'id',audit_id,'effective_date',effective_date,'before',jsonb_build_object(
            'extra_ten_minute_breaks',OLD.extra_ten_minute_breaks,'no_automatic_breaks',OLD.no_automatic_breaks),
        'moved_slots',(SELECT count(*) FROM pg_temp.instructor_break_retime_plan)));
    -- Earlier shifts first, later shifts last-to-first: keep installed resource
    -- guards active without transient collisions against an adjacent old slot.
    FOR item IN SELECT * FROM pg_temp.instructor_break_retime_plan
        ORDER BY new_start>old_start,CASE WHEN new_start<old_start THEN old_start END ASC,
            CASE WHEN new_start>old_start THEN old_start END DESC,id LOOP
        UPDATE public.slots SET start_at=item.new_start,end_at=item.new_end WHERE id=item.id;
    END LOOP;
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'before',p.before_state,'after',to_jsonb(s)) ORDER BY p.old_start,p.id),'[]'::jsonb)
        INTO changes FROM pg_temp.instructor_break_retime_plan p JOIN public.slots s ON s.id=p.id;
    INSERT INTO public.instructor_break_reschedule_audit(id,instructor_id,effective_date,before_state,after_state,slot_changes)
        VALUES(audit_id,OLD.id,effective_date,to_jsonb(OLD),to_jsonb(NEW),changes);
    RETURN NEW;
END;
$retime$;
REVOKE ALL ON FUNCTION public.lesson_break_preferences_for_date(jsonb,date),public.lesson_course_starts_for_preferences(text,boolean,boolean),public.lesson_custom_schedule_for_date(jsonb,timestamptz),public.protect_instructor_break_preference() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.lesson_break_preferences_for_date(jsonb,date),public.lesson_course_starts_for_preferences(text,boolean,boolean),public.lesson_custom_schedule_for_date(jsonb,timestamptz),public.protect_instructor_break_preference() TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
