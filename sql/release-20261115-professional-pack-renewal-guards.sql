-- Resolve the paid account by its lesson cycle and reject stale renewal terms before signature.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public.active_professional_contract_for_service(p_email text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $active$
    SELECT jsonb_build_object('id',c.id,'contract_data',c.contract_data)
    FROM public.users u
    JOIN public.lesson_contracts l ON l.id=u.active_lesson_contract_id AND lower(l.user_email)=lower(u.email) AND l.status='active'
    JOIN public.contract_review_accounts a ON a.lesson_contract_id=l.id
    JOIN public.student_contracts c ON c.id=a.contract_id AND c.student_id=u.id::text AND lower(c.student_email)=lower(u.email)
    WHERE lower(u.email)=lower(btrim(p_email))
      AND c.contract_data#>>'{framework,purpose}'='professional' AND c.contract_data#>>'{framework,payer}'='student'
$active$;

CREATE OR REPLACE FUNCTION public.professional_renewal_snapshot_changed(r public.professional_pack_renewals,u public.users)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $snapshot$
    SELECT r.student_id IS DISTINCT FROM u.id::text OR r.student_email IS DISTINCT FROM lower(u.email)
       OR r.previous_lesson_contract_id IS DISTINCT FROM u.active_lesson_contract_id
       OR r.previous_profile IS DISTINCT FROM public.professional_renewal_profile(u)
       OR r.learner_details IS DISTINCT FROM public.professional_renewal_learner(u)
       OR NOT coalesce((SELECT e.id=r.evaluation_id
         AND public.initial_evaluation_contract_ready_for_intake(to_jsonb(e))
         AND e.transmission=CASE WHEN r.transmission='auto' THEN 'automatic' ELSE 'manual' END
         FROM public.student_evaluations e WHERE lower(e.student_email)=lower(u.email)
         ORDER BY e.evaluated_at DESC,e.created_at DESC LIMIT 1),false)
$snapshot$;

CREATE OR REPLACE FUNCTION public.professional_pack_renewal_status(p_email text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $status$
DECLARE u public.users%ROWTYPE; r public.professional_pack_renewals%ROWTYPE; v_reason text;
        v_stale boolean:=false; v_can_replace boolean:=false;
BEGIN
    SELECT * INTO u FROM public.users WHERE lower(email)=lower(btrim(p_email));
    IF NOT FOUND THEN RETURN jsonb_build_object('available',false); END IF;
    SELECT p.* INTO r FROM public.professional_pack_renewals p
    WHERE p.student_id=u.id::text AND p.closed_at IS NULL AND p.activated_at IS NULL
      AND NOT EXISTS(SELECT 1 FROM public.student_contract_decisions d WHERE d.contract_id=p.contract_id AND d.decision='declined');
    v_reason:=public.professional_pack_renewal_ineligible(u);
    IF r.id IS NOT NULL THEN
        v_stale:=public.professional_renewal_snapshot_changed(r,u);
        v_can_replace:=v_stale AND NOT EXISTS(SELECT 1 FROM public.student_contract_decisions d WHERE d.contract_id=r.contract_id)
                       AND NOT EXISTS(SELECT 1 FROM public.student_contracts c WHERE c.id=r.contract_id AND c.school_signed_at IS NOT NULL);
    END IF;
    RETURN jsonb_build_object(
        'available',v_reason IS NULL AND (v_can_replace OR r.contract_id IS NULL),
        'reason',coalesce(v_reason,CASE WHEN v_stale THEN 'CONTRACT_RENEWAL_CHANGED' END),
        'contract_id',r.contract_id,
        'pending_contract_id',CASE WHEN v_reason IS NULL AND NOT v_stale THEN r.contract_id END,
        'state',CASE WHEN r.id IS NULL THEN NULL WHEN v_stale THEN 'stale'
            WHEN v_reason IS NOT NULL THEN 'blocked' WHEN r.contract_id IS NULL THEN 'preparing' ELSE 'prepared' END);
END;
$status$;

CREATE OR REPLACE FUNCTION public.guard_professional_renewal_signature()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $signature$
DECLARE c public.student_contracts%ROWTYPE; u public.users%ROWTYPE; r public.professional_pack_renewals%ROWTYPE;
        v_declining boolean:=false;
BEGIN
    IF TG_TABLE_NAME='student_contract_decisions' THEN
        SELECT * INTO c FROM public.student_contracts WHERE id=NEW.contract_id;
        v_declining:=NEW.decision='declined';
    ELSE
        IF NEW.school_signed_at IS NOT DISTINCT FROM OLD.school_signed_at THEN RETURN NEW; END IF;
        c:=NEW;
    END IF;
    IF c.contract_data#>>'{traceability,registration_origin}' IS DISTINCT FROM 'professional_pack_renewal' THEN RETURN NEW; END IF;
    SELECT * INTO u FROM public.users WHERE id::text=c.student_id AND lower(email)=lower(c.student_email) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'CONTRACT_CHANGED'; END IF;
    SELECT * INTO r FROM public.professional_pack_renewals
    WHERE contract_id=c.id AND closed_at IS NULL AND activated_at IS NULL FOR SHARE;
    IF NOT FOUND OR r.student_id IS DISTINCT FROM u.id::text OR r.student_email IS DISTINCT FROM lower(u.email) THEN
        RAISE EXCEPTION 'CONTRACT_CHANGED';
    END IF;
    IF NOT v_declining AND (public.professional_renewal_snapshot_changed(r,u)
        OR public.professional_pack_renewal_ineligible(u) IS NOT NULL) THEN
        RAISE EXCEPTION 'CONTRACT_CHANGED';
    END IF;
    RETURN NEW;
END;
$signature$;

-- Replace only the renewal-specific guards in the installed functions.
DO $migration$
DECLARE v_definition text;
    v_prepare_old text:=$old$    IF FOUND THEN
        IF r.pack_id IS DISTINCT FROM p_pack_id THEN RAISE EXCEPTION 'PROFESSIONAL_RENEWAL_ALREADY_OPEN'; END IF;
        IF r.previous_lesson_contract_id IS DISTINCT FROM u.active_lesson_contract_id OR r.evaluation_id IS DISTINCT FROM e.id
           OR r.previous_profile IS DISTINCT FROM public.professional_renewal_profile(u) THEN RAISE EXCEPTION 'CONTRACT_RENEWAL_CHANGED'; END IF;
        RETURN to_jsonb(r);
    END IF;$old$;
    v_attach_old text:=$old$DECLARE r public.professional_pack_renewals%ROWTYPE; c public.student_contracts%ROWTYPE;
BEGIN
    SELECT * INTO r FROM public.professional_pack_renewals WHERE id=p_renewal_id AND closed_at IS NULL FOR UPDATE;
    IF NOT FOUND OR (r.contract_id IS NOT NULL AND r.contract_id<>p_contract_id) THEN RAISE EXCEPTION 'CONTRACT_RENEWAL_CHANGED'; END IF;
    SELECT * INTO c FROM public.student_contracts WHERE id=p_contract_id;$old$;
    v_activate_old text:=$old$       OR r.previous_lesson_contract_id IS DISTINCT FROM u.active_lesson_contract_id
       OR r.previous_profile IS DISTINCT FROM public.professional_renewal_profile(u)$old$;
BEGIN
    v_definition:=replace(pg_get_functiondef('public.prepare_professional_pack_renewal(text,text,text,integer,integer,text,uuid,jsonb)'::regprocedure),E'\r\n',E'\n');
    IF strpos(v_definition,'-- RENEWAL_GUARDS_20261115')=0 THEN
        IF length(v_definition)-length(replace(v_definition,v_prepare_old,''))<>length(v_prepare_old) THEN
            RAISE EXCEPTION 'PROFESSIONAL_RENEWAL_PREPARE_BASELINE_REQUIRED';
        END IF;
        EXECUTE replace(v_definition,v_prepare_old,$new$    -- RENEWAL_GUARDS_20261115
    IF FOUND THEN
        IF public.professional_renewal_snapshot_changed(r,u) THEN
            IF EXISTS(SELECT 1 FROM public.student_contract_decisions d WHERE d.contract_id=r.contract_id)
               OR EXISTS(SELECT 1 FROM public.student_contracts c WHERE c.id=r.contract_id AND c.school_signed_at IS NOT NULL) THEN
                RAISE EXCEPTION 'CONTRACT_RENEWAL_CHANGED';
            END IF;
            UPDATE public.professional_pack_renewals SET closed_at=now() WHERE id=r.id;
        ELSIF r.pack_id IS DISTINCT FROM p_pack_id THEN
            RAISE EXCEPTION 'PROFESSIONAL_RENEWAL_ALREADY_OPEN';
        ELSE
            RETURN to_jsonb(r);
        END IF;
    END IF;$new$);
    END IF;

    v_definition:=replace(pg_get_functiondef('public.attach_professional_pack_renewal_contract(uuid,uuid)'::regprocedure),E'\r\n',E'\n');
    IF strpos(v_definition,'-- RENEWAL_GUARDS_20261115')=0 THEN
        IF length(v_definition)-length(replace(v_definition,v_attach_old,''))<>length(v_attach_old) THEN
            RAISE EXCEPTION 'PROFESSIONAL_RENEWAL_ATTACH_BASELINE_REQUIRED';
        END IF;
        EXECUTE replace(v_definition,v_attach_old,$new$DECLARE r public.professional_pack_renewals%ROWTYPE; c public.student_contracts%ROWTYPE; u public.users%ROWTYPE;
BEGIN
    -- RENEWAL_GUARDS_20261115
    SELECT * INTO c FROM public.student_contracts WHERE id=p_contract_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'CONTRACT_RENEWAL_CHANGED'; END IF;
    SELECT * INTO u FROM public.users WHERE id::text=c.student_id AND lower(email)=lower(c.student_email) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'CONTRACT_RENEWAL_CHANGED'; END IF;
    SELECT * INTO r FROM public.professional_pack_renewals WHERE id=p_renewal_id AND closed_at IS NULL FOR UPDATE;
    IF NOT FOUND OR (r.contract_id IS NOT NULL AND r.contract_id<>p_contract_id) THEN RAISE EXCEPTION 'CONTRACT_RENEWAL_CHANGED'; END IF;
    IF r.activated_at IS NULL AND (public.professional_renewal_snapshot_changed(r,u)
       OR public.professional_pack_renewal_ineligible(u) IS NOT NULL) THEN RAISE EXCEPTION 'CONTRACT_RENEWAL_CHANGED'; END IF;
    SELECT * INTO c FROM public.student_contracts WHERE id=p_contract_id;$new$);
    END IF;

    v_definition:=replace(pg_get_functiondef('public.activate_professional_pack_renewal(public.professional_pack_renewals,public.users,text)'::regprocedure),E'\r\n',E'\n');
    IF strpos(v_definition,'-- RENEWAL_GUARDS_20261115')=0 THEN
        IF length(v_definition)-length(replace(v_definition,v_activate_old,''))<>length(v_activate_old) THEN
            RAISE EXCEPTION 'PROFESSIONAL_RENEWAL_ACTIVATE_BASELINE_REQUIRED';
        END IF;
        EXECUTE replace(v_definition,v_activate_old,$new$       -- RENEWAL_GUARDS_20261115
       OR public.professional_renewal_snapshot_changed(r,u)$new$);
    END IF;
END;
$migration$;

REVOKE ALL ON FUNCTION public.active_professional_contract_for_service(text),
    public.professional_renewal_snapshot_changed(public.professional_pack_renewals,public.users)
FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.active_professional_contract_for_service(text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
