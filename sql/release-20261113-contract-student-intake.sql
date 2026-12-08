-- Apply after release-20261113-contract-framework and the evaluation migration.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public.student_contract_booking_status(p_email text,p_preview boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $gate$
DECLARE v_user public.users%rowtype; v_settings public.contract_workflow_settings%rowtype;
 v_evaluation public.student_evaluations%rowtype; v_contract public.student_contracts%rowtype;
 v_decision public.student_contract_decisions%rowtype; v_reason text; v_evaluated boolean:=false; v_intake boolean:=false;
BEGIN
 SELECT * INTO v_settings FROM public.contract_workflow_settings WHERE id='main';
 SELECT * INTO v_user FROM public.users WHERE lower(email)=lower(btrim(p_email));
 IF NOT FOUND AND (coalesce(v_settings.enabled,false) OR p_preview) THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND'; END IF;
 v_intake:=coalesce(v_user.contract_student_details->'contract_intake'='{"source":"student_registration","version":1}'::jsonb,false);
 IF NOT v_intake AND NOT coalesce(v_settings.enabled,false) AND NOT p_preview THEN
  RETURN jsonb_build_object('required',false,'completed',false,'blocked',false,'reason','workflow_inactive','evaluation_completed',false);
 END IF;
 IF v_user.created_at IS NULL OR (NOT v_intake AND v_user.created_at<v_settings.required_from)
  OR coalesce(v_user.is_admin,false) OR coalesce(v_user.is_moniteur,false)
  OR NOT public.contract_is_b_training(v_user.forfait) THEN
  RETURN jsonb_build_object('required',false,'completed',false,'blocked',false,'reason','existing_student','evaluation_completed',false);
 END IF;
 -- A completed initial contract is never revoked by a later evaluation or purchase.
 SELECT c.* INTO v_contract FROM public.student_contracts c
 LEFT JOIN public.student_contract_decisions d ON d.contract_id=c.id
 WHERE lower(c.student_email)=lower(v_user.email) AND (c.student_id=v_user.id::text OR c.student_id IS NULL)
 AND coalesce(c.school_signature_evidence->>'signature_method','')<>'automatic_school_stamp'
 AND ((c.school_signed_at>=v_user.created_at AND c.school_signed_at<=now()
  AND d.decision='accepted' AND d.signed_pdf_path IS NOT NULL
  AND d.decided_at>=v_user.created_at AND d.decided_at<=now())
 OR (c.status='signed_copy' AND (c.signed_at>=v_user.created_at OR (v_intake AND c.contract_data#>>'{document,signature_evidence,pdf_sha256}'=c.pdf_sha256 AND (c.signed_at AT TIME ZONE 'Europe/Paris')::date=(v_user.created_at AT TIME ZONE 'Europe/Paris')::date)) AND c.signed_at<=now()
  AND coalesce(c.storage_path,c.file_url,'')<>''))
 ORDER BY c.created_at DESC LIMIT 1;
 IF FOUND THEN
  RETURN jsonb_build_object('required',true,'completed',true,'blocked',false,'reason','complete','contract_id',v_contract.id,
   'evaluation_completed',true,'contract_url','espace-eleve.html#mon-parcours-contract');
 END IF;
 SELECT * INTO v_evaluation FROM public.student_evaluations WHERE lower(student_email)=lower(v_user.email)
 ORDER BY evaluated_at DESC,created_at DESC LIMIT 1;
 v_evaluated:=FOUND AND public.initial_evaluation_contract_ready(to_jsonb(v_evaluation));
 IF NOT v_evaluated THEN v_reason:='evaluation_required';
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

CREATE OR REPLACE FUNCTION public.queue_initial_contract_signature() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $queue$
DECLARE v_user public.users%rowtype; v_from timestamptz;
BEGIN
 SELECT required_from INTO v_from FROM public.contract_workflow_settings WHERE id='main';
 SELECT * INTO v_user FROM public.users WHERE lower(email)=lower(NEW.student_email);
 IF NOT FOUND OR v_user.created_at IS NULL OR (v_user.created_at<v_from AND v_user.contract_student_details->'contract_intake' IS DISTINCT FROM '{"source":"student_registration","version":1}'::jsonb) OR coalesce(v_user.is_admin,false)
  OR coalesce(v_user.is_moniteur,false) OR NOT public.contract_is_b_training(v_user.forfait) THEN RETURN NEW; END IF;
 IF NOT public.initial_evaluation_contract_ready(to_jsonb(NEW)) THEN RETURN NEW; END IF;
 IF EXISTS (SELECT 1 FROM public.student_contracts c WHERE lower(c.student_email)=lower(NEW.student_email)
       AND c.student_id=v_user.id::text AND c.status='signed_copy' AND c.signed_at IS NOT NULL
       AND c.contract_data#>>'{document,signature_evidence,pdf_sha256}'=c.pdf_sha256) THEN RETURN NEW; END IF;
 IF EXISTS(SELECT 1 FROM public.student_contracts c JOIN public.student_contract_decisions d ON d.contract_id=c.id
  WHERE lower(c.student_email)=lower(NEW.student_email) AND c.school_signed_at IS NOT NULL AND coalesce(c.school_signature_evidence->>'signature_method','')<>'automatic_school_stamp' AND d.decision='accepted') THEN RETURN NEW; END IF;
 INSERT INTO public.contract_signature_jobs(student_email,evaluation_id) VALUES(lower(NEW.student_email),NEW.id)
 ON CONFLICT(evaluation_id) DO NOTHING;
 RETURN NEW;
END;
$queue$;

CREATE OR REPLACE FUNCTION public.claim_initial_contract_jobs(p_limit integer,p_prepare_only boolean)
RETURNS SETOF public.contract_signature_jobs LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $claim$
BEGIN
 RETURN QUERY WITH due AS (
  SELECT id FROM public.contract_signature_jobs j WHERE
  ((status IN('pending','failed') AND next_attempt_at<=now()) OR
  (status IN('processing','ready','sending') AND locked_at<now()-interval '10 minutes') OR
  (NOT p_prepare_only AND status='ready' AND locked_at IS NULL))
  AND ((NOT p_prepare_only AND EXISTS(SELECT 1 FROM public.contract_workflow_settings WHERE id='main' AND enabled))
   OR EXISTS(SELECT 1 FROM public.users u WHERE lower(u.email)=lower(j.student_email)
     AND u.contract_student_details->'contract_intake'='{"source":"student_registration","version":1}'::jsonb))
  ORDER BY next_attempt_at,created_at FOR UPDATE SKIP LOCKED LIMIT greatest(1,least(coalesce(p_limit,20),50))
 ) UPDATE public.contract_signature_jobs j SET status='processing',locked_at=clock_timestamp(),attempts=j.attempts+1,updated_at=now()
 FROM due WHERE j.id=due.id RETURNING j.*;
END;
$claim$;

CREATE OR REPLACE FUNCTION public.claim_contract_signature_jobs(p_limit integer DEFAULT 20)
RETURNS SETOF public.contract_signature_jobs LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp AS $claim$
 SELECT * FROM public.claim_initial_contract_jobs(p_limit,false);
$claim$;
REVOKE ALL ON FUNCTION public.claim_initial_contract_jobs(integer,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_initial_contract_jobs(integer,boolean) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
