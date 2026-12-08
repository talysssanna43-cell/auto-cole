BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE IF NOT EXISTS public.lesson_cancellation_audit (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    reservation_id uuid NOT NULL,
    slot_id uuid NOT NULL,
    actor_role text NOT NULL,
    actor_email text NOT NULL,
    reservation_snapshot jsonb NOT NULL,
    slot_snapshot jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.lesson_cancellation_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lesson_cancellation_audit FROM anon,authenticated;
GRANT ALL ON public.lesson_cancellation_audit TO service_role;

CREATE OR REPLACE FUNCTION public.cancel_lesson_atomic(
    p_actor_role text,p_actor_email text,p_reservation_id uuid DEFAULT NULL,p_slot_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_res public.reservations%ROWTYPE; v_slot public.slots%ROWTYPE; v_count integer:=0;
    v_user public.users%ROWTYPE; v_unit numeric; v_used numeric;
BEGIN
    PERFORM pg_advisory_xact_lock(20260908,1);
    IF p_actor_role IS NULL OR p_actor_role NOT IN ('student','admin') OR coalesce(trim(p_actor_email),'')='' THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
    SELECT * INTO v_res FROM public.reservations
    WHERE (p_reservation_id IS NOT NULL AND id=p_reservation_id) OR
        (p_reservation_id IS NULL AND p_slot_id IS NOT NULL AND slot_id=p_slot_id)
    ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'RESERVATION_NOT_FOUND'; END IF;
    IF p_slot_id IS NOT NULL AND p_slot_id<>v_res.slot_id THEN RAISE EXCEPTION 'RESERVATION_NOT_FOUND'; END IF;
    IF p_actor_role<>'admin' AND lower(v_res.email)<>lower(trim(p_actor_email)) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
    SELECT * INTO v_slot FROM public.slots WHERE id=v_res.slot_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'SLOT_NOT_FOUND'; END IF;
    IF p_actor_role='student' THEN
        IF v_slot.start_at<=now() OR coalesce(v_res.status,'upcoming') NOT IN ('upcoming','booked','pending') THEN RAISE EXCEPTION 'RESERVATION_NOT_CANCELLABLE'; END IF;
        IF v_res.created_at<now()-interval '15 minutes' AND v_slot.start_at<now()+interval '48 hours' THEN RAISE EXCEPTION 'JUSTIFICATION_REQUIRED'; END IF;
    END IF;
    INSERT INTO public.lesson_cancellation_audit(reservation_id,slot_id,actor_role,actor_email,reservation_snapshot,slot_snapshot)
    SELECT r.id,r.slot_id,p_actor_role,lower(trim(p_actor_email)),to_jsonb(r),to_jsonb(v_slot)
    FROM public.reservations r WHERE r.id=v_res.id OR (p_actor_role='admin' AND p_reservation_id IS NULL AND r.slot_id=v_res.slot_id);
    UPDATE public.cancellation_requests SET status='accepted',updated_at=now()
    WHERE status='pending' AND reservation_id IN (SELECT id::text FROM public.reservations
        WHERE id=v_res.id OR (p_actor_role='admin' AND p_reservation_id IS NULL AND slot_id=v_res.slot_id));
    DELETE FROM public.reservations WHERE id=v_res.id OR (p_actor_role='admin' AND p_reservation_id IS NULL AND slot_id=v_res.slot_id);
    GET DIAGNOSTICS v_count=ROW_COUNT;
    SELECT * INTO v_slot FROM public.slots WHERE id=v_res.slot_id;
    SELECT * INTO v_user FROM public.users WHERE lower(email)=lower(v_res.email);
    v_unit:=CASE WHEN v_user.lesson_unit_minutes=45 OR (v_user.lesson_unit_minutes IS NULL AND lower(coalesce(v_user.forfait,'')) LIKE 'tarif-%') THEN 2700 ELSE 3600 END;
    SELECT coalesce(sum(greatest(0,round(extract(epoch FROM s.end_at-s.start_at)/v_unit))),0)+greatest(coalesce(v_user.hours_completed_initial,0),0)
    INTO v_used FROM public.reservations r JOIN public.slots s ON s.id=r.slot_id
    WHERE lower(r.email)=lower(v_res.email) AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed');
    RETURN jsonb_build_object('ok',true,'slot_id',v_slot.id,'slot',to_jsonb(v_slot),'reservations_deleted',v_count,
        'balance',jsonb_build_object('purchased',coalesce(v_user.hours_goal,0),'used',v_used,'remaining',greatest(coalesce(v_user.hours_goal,0)-v_used,0),'unit',CASE WHEN v_unit=2700 THEN 'cours' ELSE 'heures' END));
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_lesson_atomic(text,text,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_lesson_atomic(text,text,uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.cancel_own_reservation(p_reservation_id uuid DEFAULT NULL,p_slot_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
    RETURN public.cancel_lesson_atomic(current_app_role(),current_app_email(),p_reservation_id,p_slot_id);
EXCEPTION WHEN raise_exception THEN RETURN jsonb_build_object('ok',false,'error',SQLERRM);
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_own_reservation(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cancel_own_reservation(uuid,uuid) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.request_lesson_cancellation(
    p_email text,p_reservation_id uuid,p_reason text,p_file text,p_filename text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_res public.reservations%ROWTYPE; v_slot public.slots%ROWTYPE; v_id uuid;
BEGIN
    PERFORM pg_advisory_xact_lock(20260908,1);
    IF coalesce(trim(p_reason),'')='' OR length(p_reason)>1000 OR coalesce(p_file,'')!~*'^data:[a-z0-9.+-]+/[a-z0-9.+-]+;base64,'
       OR length(p_file)>7*1024*1024 OR coalesce(trim(p_filename),'')='' THEN RAISE EXCEPTION 'INVALID_CANCELLATION_REQUEST'; END IF;
    SELECT * INTO v_res FROM public.reservations WHERE id=p_reservation_id AND lower(email)=lower(trim(p_email)) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'RESERVATION_NOT_FOUND'; END IF;
    SELECT id INTO v_id FROM public.cancellation_requests WHERE reservation_id=p_reservation_id::text AND status='pending' ORDER BY created_at DESC LIMIT 1;
    IF FOUND THEN RETURN jsonb_build_object('ok',true,'request_id',v_id,'duplicate',true); END IF;
    SELECT * INTO v_slot FROM public.slots WHERE id=v_res.slot_id FOR UPDATE;
    IF v_slot.id IS NULL OR v_slot.start_at<=now() OR coalesce(v_res.status,'upcoming') NOT IN ('upcoming','booked','pending') THEN RAISE EXCEPTION 'RESERVATION_NOT_CANCELLABLE'; END IF;
    INSERT INTO public.cancellation_requests(reservation_id,user_email,user_name,reason,justification_file,justification_filename,status,slot_date,slot_time,instructor)
    VALUES(v_res.id,lower(v_res.email),trim(coalesce(v_res.first_name,'')||' '||coalesce(v_res.last_name,'')),p_reason,p_file,p_filename,'pending',
        to_char(v_slot.start_at AT TIME ZONE 'Europe/Paris','YYYY-MM-DD'),to_char(v_slot.start_at AT TIME ZONE 'Europe/Paris','HH24:MI'),v_slot.instructor) RETURNING id INTO v_id;
    UPDATE public.reservations SET status='pending' WHERE id=v_res.id;
    RETURN jsonb_build_object('ok',true,'request_id',v_id);
END;
$$;
REVOKE ALL ON FUNCTION public.request_lesson_cancellation(text,uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.request_lesson_cancellation(text,uuid,text,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.decide_lesson_cancellation(p_request_id uuid,p_decision text,p_reason text,p_actor_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_request public.cancellation_requests%ROWTYPE; v_res public.reservations%ROWTYPE; v_result jsonb;
BEGIN
    PERFORM pg_advisory_xact_lock(20260908,1);
    IF p_decision IS NULL OR p_decision NOT IN ('accepted','refused') THEN RAISE EXCEPTION 'INVALID_DECISION'; END IF;
    IF p_decision='refused' AND length(trim(coalesce(p_reason,'')))<3 THEN RAISE EXCEPTION 'ADMIN_REASON_REQUIRED'; END IF;
    SELECT * INTO v_request FROM public.cancellation_requests WHERE id=p_request_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'REQUEST_NOT_FOUND'; END IF;
    IF v_request.status IS DISTINCT FROM 'pending' THEN RAISE EXCEPTION 'REQUEST_ALREADY_PROCESSED'; END IF;
    SELECT * INTO v_res FROM public.reservations WHERE id::text=v_request.reservation_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'RESERVATION_NOT_FOUND'; END IF;
    IF p_decision='accepted' THEN
        v_result:=public.cancel_lesson_atomic('admin',p_actor_email,v_res.id);
    ELSE
        UPDATE public.reservations SET status=CASE WHEN status='pending' THEN 'upcoming' ELSE status END,
            notes=concat_ws(E'\n',nullif(notes,''),'Demande d''annulation refusee par l''admin - '||p_reason) WHERE id=v_res.id;
    END IF;
    UPDATE public.cancellation_requests SET status=p_decision,admin_response=p_reason,updated_at=now() WHERE id=v_request.id;
    RETURN jsonb_build_object('ok',true,'slot_id',CASE WHEN p_decision='accepted' THEN v_res.slot_id END,
        'request',to_jsonb(v_request)-'justification_file');
END;
$$;
REVOKE ALL ON FUNCTION public.decide_lesson_cancellation(uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.decide_lesson_cancellation(uuid,text,text,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
