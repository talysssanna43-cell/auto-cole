-- Keep the published booking and email paths working for the existing cohort.
-- Apply after the compatible signature migration. The registration marker is
-- written by the registration server, never taken from a browser claim.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.has_student_registration_contract_intake(p_details jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $marker$
 SELECT coalesce(p_details->'contract_intake'='{"source":"student_registration","version":1}'::jsonb,false);
$marker$;

CREATE FUNCTION public.student_registration_contract_booking_status(p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $gate$
DECLARE
 v_user public.users%rowtype;
 v_evaluation public.student_evaluations%rowtype;
 v_contract public.student_contracts%rowtype;
 v_decision public.student_contract_decisions%rowtype;
 v_evaluated boolean;
 v_reason text;
BEGIN
 SELECT * INTO v_user FROM public.users WHERE lower(email)=lower(btrim(p_email));
 IF NOT FOUND OR NOT public.has_student_registration_contract_intake(v_user.contract_student_details)
  OR v_user.created_at IS NULL OR coalesce(v_user.is_admin,false) OR coalesce(v_user.is_moniteur,false)
  OR NOT public.contract_is_b_training(v_user.forfait) THEN
  RETURN jsonb_build_object('required',false,'completed',false,'blocked',false,'reason','existing_student','evaluation_completed',false);
 END IF;

 -- A completed initial contract stays valid after another evaluation or purchase.
 SELECT c.* INTO v_contract FROM public.student_contracts c
 LEFT JOIN public.student_contract_decisions d ON d.contract_id=c.id
 WHERE lower(c.student_email)=lower(v_user.email) AND (c.student_id=v_user.id::text OR c.student_id IS NULL)
  AND coalesce(c.school_signature_evidence->>'signature_method','')<>'automatic_school_stamp'
  AND ((c.school_signature_evidence->>'signature_method'='personal_school_approval'
    AND c.school_signed_at>=v_user.created_at AND c.school_signed_at<=now()
    AND d.decision='accepted' AND d.signed_pdf_path IS NOT NULL
    AND d.decided_at>=v_user.created_at AND d.decided_at<=now())
   OR (c.status='signed_copy' AND c.signed_at<=now() AND coalesce(c.storage_path,c.file_url,'')<>''
    AND (c.signed_at>=v_user.created_at OR
     (c.contract_data#>>'{document,signature_evidence,pdf_sha256}'=c.pdf_sha256
      AND (c.signed_at AT TIME ZONE 'Europe/Paris')::date=(v_user.created_at AT TIME ZONE 'Europe/Paris')::date))))
 ORDER BY c.created_at DESC LIMIT 1;
 IF FOUND THEN
  RETURN jsonb_build_object('required',true,'completed',true,'blocked',false,'reason','complete','contract_id',v_contract.id,
   'evaluation_completed',true,'contract_url','espace-eleve.html#mon-parcours-contract');
 END IF;

 SELECT * INTO v_evaluation FROM public.student_evaluations WHERE lower(student_email)=lower(v_user.email)
 ORDER BY evaluated_at DESC,created_at DESC LIMIT 1;
 v_evaluated:=FOUND AND public.initial_evaluation_contract_ready_for_intake(to_jsonb(v_evaluation));
 IF NOT v_evaluated THEN
  v_reason:='evaluation_required';
 ELSE
  SELECT * INTO v_contract FROM public.student_contracts WHERE lower(student_email)=lower(v_user.email)
   AND evaluation_id=v_evaluation.id AND student_id=v_user.id::text ORDER BY created_at DESC LIMIT 1;
  IF NOT FOUND OR v_contract.storage_path IS NULL OR v_contract.pdf_sha256 IS NULL THEN v_reason:='contract_preparing';
  ELSIF v_contract.contract_data#>>'{document,internal_funding_draft}'='true' THEN v_reason:='funding_evidence_required';
  ELSIF v_contract.contract_data#>>'{document,signature_channel}'='verified_copy' THEN v_reason:='signature_with_agency_required';
  ELSE
   SELECT * INTO v_decision FROM public.student_contract_decisions WHERE contract_id=v_contract.id;
   IF NOT FOUND THEN v_reason:='contract_signature_required';
   ELSIF v_decision.decision='declined' THEN v_reason:='contract_declined';
   ELSE v_reason:='school_signature_required'; END IF;
  END IF;
 END IF;
 RETURN jsonb_build_object('required',true,'completed',false,'blocked',true,'reason',v_reason,
  'evaluation_completed',coalesce(v_evaluated,false),'contract_id',v_contract.id,
  'contract_url','espace-eleve.html#mon-parcours-contract');
END;
$gate$;

CREATE FUNCTION public.queue_student_registration_contract_signature(p_evaluation public.student_evaluations)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $queue$
DECLARE v_user public.users%rowtype;
BEGIN
 SELECT * INTO v_user FROM public.users WHERE lower(email)=lower(p_evaluation.student_email);
 IF NOT FOUND OR NOT public.has_student_registration_contract_intake(v_user.contract_student_details)
  OR v_user.created_at IS NULL OR coalesce(v_user.is_admin,false) OR coalesce(v_user.is_moniteur,false)
  OR NOT public.contract_is_b_training(v_user.forfait)
  OR NOT public.initial_evaluation_contract_ready_for_intake(to_jsonb(p_evaluation)) THEN RETURN; END IF;

 IF EXISTS (SELECT 1 FROM public.student_contracts c WHERE lower(c.student_email)=lower(v_user.email)
  AND c.student_id=v_user.id::text AND c.status='signed_copy' AND c.signed_at IS NOT NULL
  AND c.contract_data#>>'{document,signature_evidence,pdf_sha256}'=c.pdf_sha256) THEN RETURN; END IF;
 IF EXISTS (SELECT 1 FROM public.student_contracts c JOIN public.student_contract_decisions d ON d.contract_id=c.id
  WHERE lower(c.student_email)=lower(v_user.email) AND c.student_id=v_user.id::text AND c.school_signed_at IS NOT NULL
   AND c.school_signature_evidence->>'signature_method'='personal_school_approval' AND d.decision='accepted')
 THEN RETURN; END IF;

 INSERT INTO public.contract_signature_jobs(student_email,evaluation_id) VALUES(lower(v_user.email),p_evaluation.id)
 ON CONFLICT(evaluation_id) DO NOTHING;
END;
$queue$;

CREATE FUNCTION public.claim_initial_contract_jobs(p_limit integer,p_prepare_only boolean)
RETURNS SETOF public.contract_signature_jobs LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $claim$
BEGIN
 RETURN QUERY WITH due AS (
  SELECT j.id FROM public.contract_signature_jobs j
  CROSS JOIN LATERAL (
   SELECT EXISTS(SELECT 1 FROM public.users u WHERE lower(u.email)=lower(j.student_email)
    AND public.has_student_registration_contract_intake(u.contract_student_details)) AS marked
  ) cohort
  WHERE ((j.status IN ('pending','failed') AND j.next_attempt_at<=now())
      OR (j.status IN ('processing','ready','sending') AND j.locked_at<now()-interval '10 minutes')
      OR (p_prepare_only IS FALSE AND cohort.marked AND j.status='ready' AND j.locked_at IS NULL))
   AND ((cohort.marked AND p_prepare_only IS NOT NULL)
     OR (p_prepare_only IS FALSE AND EXISTS(SELECT 1 FROM public.contract_workflow_settings WHERE id='main' AND enabled)))
  ORDER BY j.next_attempt_at,j.created_at
  FOR UPDATE OF j SKIP LOCKED LIMIT greatest(1,least(coalesce(p_limit,20),50))
 ) UPDATE public.contract_signature_jobs j
 SET status='processing',locked_at=clock_timestamp(),attempts=j.attempts+1,updated_at=now()
 FROM due WHERE j.id=due.id RETURNING j.*;
END;
$claim$;

-- Preserve the exact installed gate for unmarked accounts, and the exact legacy
-- trigger and email selection except for routing marked accounts separately.
DO $intake_compat$
DECLARE
 gate_oid oid:=to_regprocedure('public.student_contract_booking_status(text,boolean)');
 queue_oid oid:=to_regprocedure('public.queue_initial_contract_signature()');
 claim_oid oid:=to_regprocedure('public.claim_contract_signature_jobs(integer)');
 header text:='CREATE OR REPLACE FUNCTION public.student_contract_booking_status(';
 queue_anchor text:=E'BEGIN\n SELECT required_from INTO v_from FROM public.contract_workflow_settings WHERE id=''main'';';
 claim_anchor text:=$before$  SELECT id FROM public.contract_signature_jobs WHERE
  (status IN('pending','failed') AND next_attempt_at<=now()) OR
  (status IN('processing','ready','sending') AND locked_at<now()-interval '10 minutes')$before$;
 claim_selection text:=$after$  SELECT j.id FROM public.contract_signature_jobs j WHERE
  ((status IN('pending','failed') AND next_attempt_at<=now()) OR
   (status IN('processing','ready','sending') AND locked_at<now()-interval '10 minutes'))
  AND NOT EXISTS(SELECT 1 FROM public.users u WHERE lower(u.email)=lower(j.student_email)
   AND public.has_student_registration_contract_intake(u.contract_student_details))$after$;
 gate_definition text;
 queue_definition text;
 claim_definition text;
BEGIN
 IF gate_oid IS NULL OR queue_oid IS NULL OR claim_oid IS NULL
  OR to_regprocedure('public.initial_evaluation_contract_ready_for_intake(jsonb)') IS NULL
  OR to_regprocedure('public.student_contract_booking_status_before_intake(text,boolean)') IS NOT NULL
  OR EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid IN(gate_oid,queue_oid,claim_oid) AND p.proowner<>current_user::regrole)
 THEN RAISE EXCEPTION 'CONTRACT_INTAKE_COMPATIBILITY_BASELINE_REQUIRED'; END IF;

 gate_definition:=pg_get_functiondef(gate_oid);
 -- The SQL editor can store a mix of Windows and Unix line endings.
 queue_definition:=replace(pg_get_functiondef(queue_oid),chr(13)||chr(10),chr(10));
 claim_definition:=replace(pg_get_functiondef(claim_oid),chr(13)||chr(10),chr(10));
 claim_anchor:=replace(claim_anchor,chr(13)||chr(10),chr(10));
 claim_selection:=replace(claim_selection,chr(13)||chr(10),chr(10));
 IF strpos(gate_definition,header)<>1 OR strpos(gate_definition,'workflow_inactive')=0
  OR strpos(gate_definition,'has_student_registration_contract_intake')>0
  OR length(queue_definition)-length(replace(queue_definition,queue_anchor,''))<>length(queue_anchor)
  OR length(claim_definition)-length(replace(claim_definition,claim_anchor,''))<>length(claim_anchor)
  OR strpos(claim_definition,'IF NOT EXISTS(SELECT 1 FROM public.contract_workflow_settings WHERE id=''main'' AND enabled) THEN RETURN; END IF;')=0
 THEN RAISE EXCEPTION 'CONTRACT_INTAKE_COMPATIBILITY_DEFINITION_CHANGED'; END IF;

 EXECUTE replace(gate_definition,header,'CREATE FUNCTION public.student_contract_booking_status_before_intake(');
 EXECUTE replace(queue_definition,queue_anchor,replace($marked$BEGIN
 IF EXISTS(SELECT 1 FROM public.users u WHERE lower(u.email)=lower(NEW.student_email)
  AND public.has_student_registration_contract_intake(u.contract_student_details)) THEN
  PERFORM public.queue_student_registration_contract_signature(NEW);
  RETURN NEW;
 END IF;
 SELECT required_from INTO v_from FROM public.contract_workflow_settings WHERE id='main';$marked$,chr(13)||chr(10),chr(10)));
 EXECUTE replace(claim_definition,claim_anchor,claim_selection);
END;
$intake_compat$;

CREATE OR REPLACE FUNCTION public.student_contract_booking_status(p_email text,p_preview boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $dispatch$
BEGIN
 IF EXISTS(SELECT 1 FROM public.users u WHERE lower(u.email)=lower(btrim(p_email))
  AND public.has_student_registration_contract_intake(u.contract_student_details)) THEN
  RETURN public.student_registration_contract_booking_status(p_email);
 END IF;
 RETURN public.student_contract_booking_status_before_intake(p_email,p_preview);
END;
$dispatch$;

REVOKE ALL ON FUNCTION public.has_student_registration_contract_intake(jsonb),
 public.student_registration_contract_booking_status(text),
 public.queue_student_registration_contract_signature(public.student_evaluations),
 public.student_contract_booking_status_before_intake(text,boolean),
 public.claim_initial_contract_jobs(integer,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_initial_contract_jobs(integer,boolean) TO service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
