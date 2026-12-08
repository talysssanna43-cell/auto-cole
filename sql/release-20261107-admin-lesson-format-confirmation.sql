-- Additive admin confirmation of a missing lesson format, after checking the
-- original record. Installation performs no student or financial backfill.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

DO $prerequisites$
BEGIN
    IF to_regclass('public.lesson_contract_reconciliations') IS NULL
        OR to_regprocedure('public.protect_existing_lesson_contract()') IS NULL
        OR position('a.before_state->>''lesson_unit_minutes''' IN pg_get_functiondef('public.protect_existing_lesson_contract()'::regprocedure))=0
        OR position('a.after_state->>''lesson_unit_minutes''' IN pg_get_functiondef('public.protect_existing_lesson_contract()'::regprocedure))=0 THEN
        RAISE EXCEPTION 'LESSON_FORMAT_CONFIRMATION_PREREQUISITES_REQUIRED';
    END IF;
END;
$prerequisites$;

CREATE OR REPLACE FUNCTION public.admin_confirm_student_lesson_format_atomic(
    p_email text,p_expected jsonb,p_minutes integer,p_transmission text,
    p_evidence text,p_actor text,p_request_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE u public.users%ROWTYPE; prior public.lesson_contract_reconciliations%ROWTYPE;
    current_doc jsonb; after_doc jsonb; transmission text; marker jsonb; student jsonb; validation_unit_seconds integer;
BEGIN
    IF coalesce(trim(p_actor),'')='' OR coalesce(trim(p_email),'')=''
        OR p_request_id IS NULL OR p_request_id::text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        OR p_minutes IS NULL OR p_minutes NOT IN (45,120)
        OR p_transmission IS NULL OR p_transmission NOT IN ('manual','auto')
        OR length(trim(coalesce(p_evidence,''))) NOT BETWEEN 30 AND 1000
        OR jsonb_typeof(p_expected) IS DISTINCT FROM 'object'
        OR NOT (p_expected ?& ARRAY['forfait','hours_goal','hours_completed_initial','lesson_unit_minutes','transmission_type','active_lesson_contract_id'])
        OR p_expected-ARRAY['forfait','hours_goal','hours_completed_initial','lesson_unit_minutes','transmission_type','active_lesson_contract_id']<>'{}'::jsonb THEN
        RAISE EXCEPTION 'INVALID_FORMAT_CONFIRMATION';
    END IF;
    PERFORM pg_advisory_xact_lock(20260908,1);
    SELECT * INTO STRICT u FROM public.users WHERE lower(email)=lower(trim(p_email)) FOR UPDATE;
    IF coalesce(u.is_admin,false) THEN RAISE EXCEPTION 'NON_STUDENT_PROFILE'; END IF;
    IF lower(trim(coalesce(u.forfait,''))) IN ('code','code-etudiant','code-classique','am') THEN RAISE EXCEPTION 'NON_DRIVING_PROFILE'; END IF;
    current_doc:=jsonb_build_object('forfait',u.forfait,'hours_goal',u.hours_goal,
        'hours_completed_initial',u.hours_completed_initial,'lesson_unit_minutes',u.lesson_unit_minutes,
        'transmission_type',u.transmission_type,'active_lesson_contract_id',u.active_lesson_contract_id);
    SELECT * INTO prior FROM public.lesson_contract_reconciliations WHERE id=p_request_id;
    IF FOUND THEN
        marker:=prior.after_state->'format_confirmation';
        IF prior.user_email IS DISTINCT FROM lower(u.email) OR lower(trim(prior.actor_email)) IS DISTINCT FROM lower(trim(p_actor))
            OR prior.evidence IS DISTINCT FROM trim(p_evidence) OR prior.before_state IS DISTINCT FROM p_expected
            OR marker->>'version' IS DISTINCT FROM '20261107'
            OR marker->>'request_id' IS DISTINCT FROM p_request_id::text
            OR marker->>'minutes' IS DISTINCT FROM p_minutes::text
            OR marker->>'transmission' IS DISTINCT FROM p_transmission THEN RAISE EXCEPTION 'REQUEST_ID_REUSED'; END IF;
        IF current_doc IS DISTINCT FROM (prior.after_state-'format_confirmation') THEN RAISE EXCEPTION 'STALE_LESSON_FORMAT_REVIEW'; END IF;
        student:=jsonb_build_object('id',u.id,'email',u.email,'prenom',u.prenom,'nom',u.nom)||current_doc;
        RETURN jsonb_build_object('ok',true,'student',student,'audit_id',prior.id,'already_confirmed',true);
    END IF;
    IF current_doc IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'STALE_LESSON_FORMAT_REVIEW'; END IF;
    IF u.lesson_unit_minutes IS NOT NULL THEN RAISE EXCEPTION 'LESSON_FORMAT_ALREADY_CONFIRMED'; END IF;
    validation_unit_seconds:=CASE WHEN p_minutes=45 THEN 2700 ELSE 3600 END;
    IF u.hours_goal IS NULL OR u.hours_goal<0 OR coalesce(u.hours_completed_initial,0)<0
        OR u.hours_goal::text IN ('NaN','Infinity','-Infinity')
        OR coalesce(u.hours_completed_initial,0)::text IN ('NaN','Infinity','-Infinity')
        OR u.hours_goal*validation_unit_seconds>9007199254740991
        OR coalesce(u.hours_completed_initial,0)*validation_unit_seconds>9007199254740991
        OR (p_minutes=45 AND (u.hours_goal<>trunc(u.hours_goal)
            OR coalesce(u.hours_completed_initial,0)<>trunc(coalesce(u.hours_completed_initial,0))))
        OR (p_minutes=120 AND (abs(u.hours_goal*3600-round(u.hours_goal*3600))>=0.0001
            OR abs(coalesce(u.hours_completed_initial,0)*3600-round(coalesce(u.hours_completed_initial,0)*3600))>=0.0001)) THEN
        RAISE EXCEPTION 'CONTRACT_BALANCE_MISMATCH';
    END IF;
    IF u.transmission_type IN ('manual','auto') THEN
        IF p_transmission IS DISTINCT FROM u.transmission_type THEN RAISE EXCEPTION 'TRANSMISSION_CHANGE_NOT_ALLOWED'; END IF;
        transmission:=u.transmission_type;
    ELSIF coalesce(trim(u.transmission_type),'')='' THEN transmission:=p_transmission;
    ELSE RAISE EXCEPTION 'TRANSMISSION_REVIEW_REQUIRED'; END IF;
    IF EXISTS(SELECT 1 FROM public.reservations r WHERE lower(r.email)=lower(u.email)
        AND r.lesson_contract_id IS NOT DISTINCT FROM u.active_lesson_contract_id
        AND r.lesson_unit_minutes IS NOT NULL AND r.lesson_unit_minutes<>p_minutes) THEN RAISE EXCEPTION 'RESERVATION_FORMAT_CONFLICT'; END IF;
    IF EXISTS(SELECT 1 FROM public.reservations r LEFT JOIN public.slots s ON s.id=r.slot_id
        WHERE lower(r.email)=lower(u.email) AND r.lesson_contract_id IS NOT DISTINCT FROM u.active_lesson_contract_id
            AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
            AND (s.id IS NULL OR s.start_at IS NULL OR s.end_at IS NULL OR s.end_at<=s.start_at
                OR extract(epoch FROM s.end_at-s.start_at)%CASE WHEN p_minutes=45 THEN 2700 ELSE 3600 END<>0)) THEN
        RAISE EXCEPTION 'HISTORICAL_DURATION_MISMATCH';
    END IF;
    IF u.active_lesson_contract_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.lesson_contracts c
        WHERE c.id=u.active_lesson_contract_id AND lower(c.user_email)=lower(u.email) AND c.status='active'
            AND c.lesson_unit_minutes=p_minutes) THEN RAISE EXCEPTION 'CONTRACT_FORMAT_IMMUTABLE'; END IF;
    after_doc:=current_doc||jsonb_build_object('lesson_unit_minutes',p_minutes,'transmission_type',transmission);
    marker:=jsonb_build_object('version','20261107','request_id',p_request_id,'minutes',p_minutes,'transmission',transmission);
    INSERT INTO public.lesson_contract_reconciliations(id,user_email,actor_email,evidence,before_state,after_state)
        VALUES(p_request_id,lower(u.email),lower(trim(p_actor)),trim(p_evidence),current_doc,
            after_doc||jsonb_build_object('format_confirmation',marker));
    -- The installed contract guard authorizes this exact audited metadata fill.
    -- Goal, initial usage, pack, contract pointer and all dated records stay intact.
    UPDATE public.users SET lesson_unit_minutes=p_minutes,transmission_type=transmission WHERE id=u.id;
    student:=jsonb_build_object('id',u.id,'email',u.email,'prenom',u.prenom,'nom',u.nom)||after_doc;
    RETURN jsonb_build_object('ok',true,'student',student,'audit_id',p_request_id,'already_confirmed',false);
EXCEPTION WHEN no_data_found THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND';
END;
$$;
REVOKE ALL ON FUNCTION public.admin_confirm_student_lesson_format_atomic(text,jsonb,integer,text,text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_confirm_student_lesson_format_atomic(text,jsonb,integer,text,text,text,uuid) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
