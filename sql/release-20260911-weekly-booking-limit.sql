-- Prepared locally only. Requires the installed booking and contract-cycle migrations.
-- Existing reservations, contracts, balances, slots and instructor rules are not rewritten.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.weekly_booking_courses(p_start timestamptz, p_end timestamptz, p_unit integer)
RETURNS numeric LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
    SELECT greatest(0, ceil(extract(epoch FROM p_end-p_start) / CASE WHEN p_unit=45 THEN 2700 ELSE 7200 END));
$$;

CREATE OR REPLACE FUNCTION public.book_lesson_with_weekly_limit(
    p_start_at timestamptz, p_end_at timestamptz, p_instructor text, p_email text,
    p_actor_role text DEFAULT 'student', p_vehicle_id text DEFAULT NULL,
    p_confirm_weekly_override boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
    u public.users%ROWTYPE;
    week_local timestamp := date_trunc('week',p_start_at AT TIME ZONE 'Europe/Paris');
    week_start timestamptz := week_local AT TIME ZONE 'Europe/Paris';
    week_end timestamptz := (week_local + interval '7 days') AT TIME ZONE 'Europe/Paris';
    used numeric; requested numeric; accelerated boolean; detail jsonb; result jsonb;
BEGIN
    -- Same lock/order as the existing booking transaction: concurrent clicks cannot both take course #4.
    PERFORM pg_advisory_xact_lock(20260908,1);
    IF p_actor_role IS NULL OR p_actor_role NOT IN ('student','admin') THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
    IF p_start_at IS NULL OR p_end_at IS NULL OR p_end_at<=p_start_at THEN RAISE EXCEPTION 'INVALID_SLOT_DATA'; END IF;
    SELECT * INTO u FROM public.users WHERE lower(email)=lower(trim(p_email)) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND'; END IF;
    accelerated := booking_name(u.forfait) ~ '^(tarif-)?accelere(-auto)?(-[0-9]+)?$';
    IF NOT coalesce(accelerated,false) THEN
        requested := weekly_booking_courses(p_start_at,p_end_at,
            coalesce(u.lesson_unit_minutes,CASE WHEN lower(coalesce(u.forfait,'')) LIKE 'tarif-%' THEN 45 ELSE 120 END));
        -- Include all teachers, admin placements and contracts in that calendar week.
        -- A renewal must not reset the weekly allowance; stored formats preserve historical units.
        SELECT coalesce(sum(weekly_booking_courses(s.start_at,s.end_at,
            coalesce(r.lesson_unit_minutes,c.lesson_unit_minutes,u.lesson_unit_minutes,
                CASE WHEN lower(coalesce(u.forfait,'')) LIKE 'tarif-%' THEN 45 ELSE 120 END))),0)
        INTO used FROM public.reservations r JOIN public.slots s ON s.id=r.slot_id
        LEFT JOIN public.lesson_contracts c ON c.id=r.lesson_contract_id
        WHERE lower(r.email)=lower(u.email) AND s.start_at>=week_start AND s.start_at<week_end
            AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed');
        detail := jsonb_build_object('limit',4,'used',used,'requested',requested,'total',used+requested,
            'week_start',week_local::date,'week_end',(week_local+interval '6 days')::date);
        IF used+requested>4 THEN
            IF p_actor_role='student' THEN
                RETURN jsonb_build_object('ok',false,'error','WEEKLY_COURSE_LIMIT','weekly',detail);
            END IF;
            IF p_confirm_weekly_override IS DISTINCT FROM true THEN
                RETURN jsonb_build_object('ok',false,'error','WEEKLY_LIMIT_CONFIRMATION_REQUIRED','weekly',detail);
            END IF;
        END IF;
    END IF;
    result := public.book_lesson_atomic(p_start_at,p_end_at,p_instructor,p_email,p_actor_role,p_vehicle_id);
    IF result->>'ok'='true' AND coalesce(used+requested,0)>4 THEN
        result := result || jsonb_build_object('weekly_override',true,'weekly',detail);
    END IF;
    RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.weekly_booking_courses(timestamptz,timestamptz,integer) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.book_lesson_with_weekly_limit(timestamptz,timestamptz,text,text,text,text,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.book_lesson_with_weekly_limit(timestamptz,timestamptz,text,text,text,text,boolean) TO service_role;

-- Preserve the legacy RPC's identity checks, routing it through the same weekly guard.
CREATE OR REPLACE FUNCTION public.book_slot(p_start_at timestamptz,p_end_at timestamptz,p_instructor text,p_email text,
    p_first_name text DEFAULT NULL,p_last_name text DEFAULT NULL,p_phone text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
    IF current_app_role() NOT IN ('student','admin') THEN RETURN jsonb_build_object('ok',false,'error','AUTH_REQUIRED'); END IF;
    IF current_app_role()<>'admin' AND lower(trim(p_email))<>current_app_email() THEN RETURN jsonb_build_object('ok',false,'error','FORBIDDEN'); END IF;
    RETURN public.book_lesson_with_weekly_limit(p_start_at,p_end_at,p_instructor,p_email,current_app_role());
EXCEPTION WHEN raise_exception THEN RETURN jsonb_build_object('ok',false,'error',SQLERRM);
END;
$$;
REVOKE ALL ON FUNCTION public.book_slot(timestamptz,timestamptz,text,text,text,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.book_slot(timestamptz,timestamptz,text,text,text,text,text) TO authenticated,service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
