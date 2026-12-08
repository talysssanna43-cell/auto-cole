-- Local preparation only. Install on explicit publication request.
-- Preserve all existing courses, balances and contracts.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.assert_three_course_chain(p_start timestamptz,p_end timestamptz,p_email text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE chain_start timestamptz:=p_start; chain_end timestamptz:=p_end;
    next_start timestamptz; next_end timestamptz;
BEGIN
    -- Caller holds the atomic booking lock. Include every teacher and contract.
    LOOP
        SELECT least(chain_start,coalesce(min(s.start_at),chain_start)),
            greatest(chain_end,coalesce(max(s.end_at),chain_end))
        INTO next_start,next_end FROM public.reservations r JOIN public.slots s ON s.id=r.slot_id
        WHERE lower(r.email)=lower(trim(p_email))
            AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
            AND s.start_at<=chain_end AND s.end_at>=chain_start;
        EXIT WHEN next_start=chain_start AND next_end=chain_end;
        chain_start:=next_start; chain_end:=next_end;
    END LOOP;
    IF chain_end-chain_start>interval '135 minutes' THEN RAISE EXCEPTION 'CONSECUTIVE_COURSE_LIMIT'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.assert_three_course_chain(timestamptz,timestamptz,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.assert_three_course_chain(timestamptz,timestamptz,text) TO service_role;

-- Retain all later timetable and contract patches in the installed routine.
DO $patch$
DECLARE definition text;
    old_guard text := '(v_minutes NOT IN (45,90,135) OR (p_actor_role=''student'' AND v_minutes=135))';
    anchor text := '    v_start := extract(hour FROM v_local)*60 + extract(minute FROM v_local);';
    guard text := E'    IF v_unit=45 THEN PERFORM public.assert_three_course_chain(p_start_at,p_end_at,v_email); END IF;\n';
BEGIN
    SELECT pg_get_functiondef('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)'::regprocedure) INTO definition;
    IF position(old_guard IN definition)>0 THEN
        definition:=replace(definition,old_guard,'v_minutes NOT IN (45,90,135)');
    ELSIF position('v_unit=45 AND v_minutes NOT IN (45,90,135)' IN definition)=0 THEN
        RAISE EXCEPTION 'THREE_COURSE_DURATION_PATCH_REQUIRES_REVIEW';
    END IF;
    IF position(guard IN definition)=0 THEN
        IF (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 THEN
            RAISE EXCEPTION 'THREE_COURSE_CHAIN_PATCH_REQUIRES_REVIEW';
        END IF;
        definition:=replace(definition,anchor,guard || anchor);
    END IF;
    EXECUTE definition;
END;
$patch$;

-- Preserve the explicit admin override; only extend recognized accelerated packs.
DO $weekly$
DECLARE definition text;
    old_pack text:='^(tarif-)?accelere(-auto)?(-[0-9]+)?$';
    new_pack text:='^(tarif-)?(accelere(-auto)?|(aac|supervisee)(-auto)?-accelere)(-[0-9]+)?$';
BEGIN
    SELECT pg_get_functiondef('public.book_lesson_with_weekly_limit(timestamptz,timestamptz,text,text,text,text,boolean)'::regprocedure) INTO definition;
    IF position('WEEKLY_LIMIT_CONFIRMATION_REQUIRED' IN definition)=0 THEN
        RAISE EXCEPTION 'ADMIN_WEEKLY_OVERRIDE_PATCH_REQUIRES_REVIEW';
    END IF;
    IF position(old_pack IN definition)>0 THEN definition:=replace(definition,old_pack,new_pack);
    ELSIF position(new_pack IN definition)=0 THEN RAISE EXCEPTION 'ACCELERATED_WEEKLY_PATCH_REQUIRES_REVIEW'; END IF;
    EXECUTE definition;
END;
$weekly$;
NOTIFY pgrst,'reload schema';
COMMIT;
