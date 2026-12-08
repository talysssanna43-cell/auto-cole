-- Local preparation. New explicit installation approval is required.
-- Preserves configuration, historical rows and immutable PDF versions.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public.initial_evaluation_contract_ready(p_evaluation jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=public,pg_temp AS $ready$
BEGIN
 IF p_evaluation IS NULL OR jsonb_typeof(p_evaluation)<>'object' OR coalesce(p_evaluation->>'source','teacher_assessment')<>'teacher_assessment' THEN RETURN false; END IF;
 RETURN coalesce((p_evaluation->>'evaluated_at')::date<=(now() AT TIME ZONE 'Europe/Paris')::date
  AND btrim(p_evaluation->>'evaluator_name')<>'' AND btrim(p_evaluation->>'method')<>''
  AND btrim(p_evaluation->>'authorization_number')<>''
  AND (p_evaluation->>'authorization_date')::date<=(p_evaluation->>'evaluated_at')::date
  AND (p_evaluation->>'recommended_hours')::numeric>0
  AND jsonb_typeof(p_evaluation->'answers')='array' AND jsonb_array_length(p_evaluation->'answers')>0,false);
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN RETURN false;
END;
$ready$;

CREATE OR REPLACE FUNCTION public.student_contract_booking_status(p_email text,p_preview boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $gate$
DECLARE v_user public.users%rowtype; v_settings public.contract_workflow_settings%rowtype;
 v_evaluation public.student_evaluations%rowtype; v_contract public.student_contracts%rowtype;
 v_decision public.student_contract_decisions%rowtype; v_reason text; v_evaluated boolean:=false;
BEGIN
 SELECT * INTO v_settings FROM public.contract_workflow_settings WHERE id='main';
 IF NOT coalesce(v_settings.enabled,false) AND NOT p_preview THEN
  RETURN jsonb_build_object('required',false,'completed',false,'blocked',false,'reason','workflow_inactive','evaluation_completed',false);
 END IF;
 SELECT * INTO v_user FROM public.users WHERE lower(email)=lower(btrim(p_email));
 IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND'; END IF;
 IF v_user.created_at IS NULL OR v_user.created_at<v_settings.required_from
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
 OR (c.status='signed_copy' AND c.signed_at>=v_user.created_at AND c.signed_at<=now()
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
 IF NOT FOUND OR v_user.created_at IS NULL OR v_user.created_at<v_from OR coalesce(v_user.is_admin,false)
  OR coalesce(v_user.is_moniteur,false) OR NOT public.contract_is_b_training(v_user.forfait) THEN RETURN NEW; END IF;
 IF NOT public.initial_evaluation_contract_ready(to_jsonb(NEW)) THEN RETURN NEW; END IF;
 IF EXISTS(SELECT 1 FROM public.student_contracts c JOIN public.student_contract_decisions d ON d.contract_id=c.id
  WHERE lower(c.student_email)=lower(NEW.student_email) AND c.school_signed_at IS NOT NULL AND coalesce(c.school_signature_evidence->>'signature_method','')<>'automatic_school_stamp' AND d.decision='accepted') THEN RETURN NEW; END IF;
 INSERT INTO public.contract_signature_jobs(student_email,evaluation_id) VALUES(lower(NEW.student_email),NEW.id)
 ON CONFLICT(evaluation_id) DO NOTHING;
 RETURN NEW;
END;
$queue$;

CREATE OR REPLACE FUNCTION public.record_student_contract_signature(p_contract_id uuid,p_email text,p_record jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $student_signature$
DECLARE c public.student_contracts%rowtype; e public.student_evaluations%rowtype; d public.student_contract_decisions%rowtype;
 v_today date:=(now() AT TIME ZONE 'Europe/Paris')::date; v_phrase text; v_minor boolean;
BEGIN
 SELECT * INTO c FROM public.student_contracts WHERE id=p_contract_id AND lower(student_email)=lower(p_email) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CONTRACT_NOT_FOUND'; END IF;
 IF EXISTS(SELECT 1 FROM public.student_contract_decisions WHERE contract_id=c.id) THEN RAISE EXCEPTION 'ALREADY_DECIDED'; END IF;
 IF c.evaluation_id IS NULL OR c.pdf_sha256 IS DISTINCT FROM p_record->>'pdf_sha256' THEN RAISE EXCEPTION 'CONTRACT_CHANGED'; END IF;
 SELECT * INTO e FROM public.student_evaluations WHERE id=c.evaluation_id;
 IF NOT FOUND OR c.evaluation_id IS DISTINCT FROM (SELECT id FROM public.student_evaluations WHERE lower(student_email)=lower(p_email)
  ORDER BY evaluated_at DESC,created_at DESC LIMIT 1) THEN RAISE EXCEPTION 'EVALUATION_CHANGED'; END IF;
 IF p_record->>'decision' NOT IN('accepted','declined') THEN RAISE EXCEPTION 'INVALID_DECISION'; END IF;
 v_phrase:='Lue et approuvée le '||to_char(v_today,'DD/MM/YYYY');
 v_minor:=coalesce((c.contract_data#>>'{student,is_minor}')::boolean,false);
 IF p_record->>'decision'='accepted' THEN
  IF p_record->>'approval_text' IS DISTINCT FROM v_phrase OR (p_record->>'decided_at')::timestamptz AT TIME ZONE 'Europe/Paris' < v_today
   OR (p_record->>'decided_at')::timestamptz AT TIME ZONE 'Europe/Paris' >= v_today+1 THEN RAISE EXCEPTION 'APPROVAL_TEXT_MISMATCH'; END IF;
  IF v_minor AND (p_record->>'representative_approval_text' IS DISTINCT FROM v_phrase
   OR coalesce((p_record->>'representative_confirmed')::boolean,false)=false
   OR btrim(coalesce(p_record->>'representative_full_name',''))='') THEN RAISE EXCEPTION 'LEGAL_REPRESENTATIVE_REQUIRED'; END IF;
  IF nullif(p_record->>'signed_pdf_path','') IS NULL OR coalesce(p_record->>'signed_pdf_sha256','') !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'SIGNED_PDF_REQUIRED'; END IF;
 END IF;
 INSERT INTO public.student_contract_decisions(contract_id,student_email,decision,full_name,pdf_sha256,signed_pdf_path,decided_at,evidence,
  approval_text,representative_full_name,representative_approval_text,representative_confirmed,signed_pdf_sha256)
 VALUES(c.id,lower(p_email),p_record->>'decision',p_record->>'full_name',c.pdf_sha256,p_record->>'signed_pdf_path',
  (p_record->>'decided_at')::timestamptz,coalesce(p_record->'evidence','{}'),p_record->>'approval_text',p_record->>'representative_full_name',
  p_record->>'representative_approval_text',coalesce((p_record->>'representative_confirmed')::boolean,false),p_record->>'signed_pdf_sha256') RETURNING * INTO d;
 RETURN jsonb_build_object('ok',true,'decision',d.decision,'decided_at',d.decided_at);
END;
$student_signature$;

CREATE OR REPLACE FUNCTION public.record_school_contract_signature(p_contract_id uuid,p_actor_email text,p_record jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $school_signature$
DECLARE c public.student_contracts%rowtype; d public.student_contract_decisions%rowtype;
 v_phrase text:='Lue et approuvée le '||to_char((now() AT TIME ZONE 'Europe/Paris')::date,'DD/MM/YYYY');
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.users WHERE lower(email)=lower(p_actor_email) AND is_admin=true) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 SELECT * INTO c FROM public.student_contracts WHERE id=p_contract_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CONTRACT_NOT_FOUND'; END IF;
 IF c.school_signed_at IS NOT NULL AND coalesce(c.school_signature_evidence->>'signature_method','')<>'automatic_school_stamp' THEN RAISE EXCEPTION 'ALREADY_COUNTERSIGNED'; END IF;
 SELECT * INTO d FROM public.student_contract_decisions WHERE contract_id=c.id AND decision='accepted';
 IF NOT FOUND OR d.signed_pdf_path IS NULL OR (coalesce((c.contract_data#>>'{student,is_minor}')::boolean,false) AND NOT d.representative_confirmed)
  THEN RAISE EXCEPTION 'STUDENT_SIGNATURE_REQUIRED'; END IF;
 IF c.evaluation_id IS DISTINCT FROM (SELECT id FROM public.student_evaluations WHERE lower(student_email)=lower(c.student_email)
  ORDER BY evaluated_at DESC,created_at DESC LIMIT 1) THEN RAISE EXCEPTION 'EVALUATION_CHANGED'; END IF;
 IF p_record->>'source_pdf_sha256' IS DISTINCT FROM (CASE WHEN c.school_signature_evidence->>'signature_method'='automatic_school_stamp' THEN c.school_signed_pdf_sha256 ELSE d.signed_pdf_sha256 END) THEN RAISE EXCEPTION 'CONTRACT_CHANGED'; END IF;
 IF p_record->>'approval_text' IS DISTINCT FROM v_phrase THEN RAISE EXCEPTION 'APPROVAL_TEXT_MISMATCH'; END IF;
 IF coalesce(p_record->>'pdf_sha256','') !~ '^[a-f0-9]{64}$' OR nullif(p_record->>'storage_path','') IS NULL THEN RAISE EXCEPTION 'SIGNED_PDF_REQUIRED'; END IF;
 IF p_record#>>'{evidence,signature_method}' IS DISTINCT FROM 'personal_school_approval' OR coalesce((p_record#>>'{evidence,authority_confirmed}')::boolean,false)=false THEN RAISE EXCEPTION 'PERSONAL_SCHOOL_APPROVAL_REQUIRED'; END IF;
 UPDATE public.student_contracts SET school_signed_at=now(),school_signed_by=lower(p_actor_email),
  school_signed_pdf_path=p_record->>'storage_path',school_signed_pdf_sha256=p_record->>'pdf_sha256',
  school_signature_evidence=(p_record->'evidence')||CASE WHEN c.school_signature_evidence->>'signature_method'='automatic_school_stamp' THEN jsonb_build_object('prior_school_stamp',c.school_signature_evidence,'prior_school_pdf_path',c.school_signed_pdf_path,'prior_school_pdf_sha256',c.school_signed_pdf_sha256) ELSE '{}'::jsonb END,updated_at=now() WHERE id=c.id;
 RETURN jsonb_build_object('ok',true,'school_signed_at',now(),'contract_id',c.id);
END;
$school_signature$;

CREATE OR REPLACE FUNCTION public.record_student_contract_signature_with_school_stamp(p_contract_id uuid,p_email text,p_record jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $automatic_stamp$
DECLARE c public.student_contracts%rowtype; policy jsonb; seal jsonb; evidence jsonb; result jsonb;
 v_signed_at timestamptz; today date:=(now() AT TIME ZONE 'Europe/Paris')::date; months integer;
BEGIN
 -- Serialize with policy changes; the exact image/version must match the policy used by the server.
 SELECT settings->'automatic_school_stamp' INTO policy FROM public.school_contract_settings WHERE id='main' FOR SHARE;
 seal:=p_record->'school_stamp'; evidence:=seal->'evidence';
 IF policy IS NULL OR policy->>'enabled' IS DISTINCT FROM 'true'
  OR policy->>'mode' IS DISTINCT FROM 'automatic_school_stamp'
  OR policy->>'stamp_id' IS DISTINCT FROM 'breteuil-owner-stamp-20261021-v1'
  OR policy->>'stamp_sha256' IS DISTINCT FROM '2dad3f9f03810b6ceca22931ffa812c30cf303cea1380f71169c91c6f4c7ab74'
  OR nullif(policy->>'authorization_reference','') IS NULL
  OR nullif(policy->>'authorized_at','') IS NULL
  OR (policy->>'authorized_at')::timestamptz>now()
  OR evidence->>'signature_method' IS DISTINCT FROM 'automatic_school_stamp'
  OR evidence->>'signer_role' IS DISTINCT FROM 'school'
  OR evidence->>'stamp_id' IS DISTINCT FROM policy->>'stamp_id'
  OR evidence->>'stamp_sha256' IS DISTINCT FROM policy->>'stamp_sha256'
  OR evidence->>'authorized_at' IS DISTINCT FROM policy->>'authorized_at'
  OR evidence->>'authorization_reference' IS DISTINCT FROM policy->>'authorization_reference'
 THEN RAISE EXCEPTION 'SCHOOL_STAMP_POLICY_CHANGED'; END IF;
 SELECT * INTO c FROM public.student_contracts WHERE id=p_contract_id AND lower(student_email)=lower(p_email) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CONTRACT_NOT_FOUND'; END IF;
 IF c.evaluation_id IS NULL OR c.status<>'available' OR c.school_signed_at IS NOT NULL THEN RAISE EXCEPTION 'CONTRACT_CHANGED'; END IF;
 IF c.contract_data#>>'{document,automatic_school_stamp,stamp_id}' IS DISTINCT FROM policy->>'stamp_id'
  OR c.contract_data#>>'{document,automatic_school_stamp,stamp_sha256}' IS DISTINCT FROM policy->>'stamp_sha256'
 THEN RAISE EXCEPTION 'CONTRACT_REISSUE_REQUIRED'; END IF;
 IF p_record->>'decision' IS DISTINCT FROM 'accepted'
  OR seal->>'source_pdf_sha256' IS DISTINCT FROM p_record->>'signed_pdf_sha256'
  OR evidence->>'original_pdf_sha256' IS DISTINCT FROM p_record->>'signed_pdf_sha256'
  OR evidence->>'contract_initial_sha256' IS DISTINCT FROM c.pdf_sha256
  OR coalesce(seal->>'pdf_sha256','') !~ '^[a-f0-9]{64}$'
  OR nullif(seal->>'storage_path','') IS NULL OR seal->>'storage_path'=c.storage_path
  OR seal->>'storage_path'=p_record->>'signed_pdf_path'
  OR evidence->>'approval_text' IS DISTINCT FROM 'Tampon de l’auto-école apposé automatiquement après la signature de l’élève'
  OR evidence->>'full_name' IS DISTINCT FROM c.contract_data#>>'{school,legal_name}'
  OR nullif(evidence->>'full_name','') IS NULL
 THEN RAISE EXCEPTION 'CONTRACT_CHANGED'; END IF;
 v_signed_at:=(p_record->>'decided_at')::timestamptz;
 months:=(c.contract_data#>>'{training,duration_months}')::integer;
 IF v_signed_at<(policy->>'authorized_at')::timestamptz
  OR v_signed_at AT TIME ZONE 'Europe/Paris'<today OR v_signed_at AT TIME ZONE 'Europe/Paris'>=today+1
  OR v_signed_at>now()+interval '5 minutes'
  OR evidence->>'signed_at' IS DISTINCT FROM p_record->>'decided_at'
  OR (evidence->>'effective_date')::date IS DISTINCT FROM today
  OR months IS NULL OR months<=0 OR months>120
  OR (evidence->>'end_date')::date IS DISTINCT FROM (today+make_interval(months=>months))::date
 THEN RAISE EXCEPTION 'APPROVAL_TEXT_MISMATCH'; END IF;
 -- Reuse all pupil/parent/current-evaluation safeguards, in this same transaction.
 result:=public.record_student_contract_signature(p_contract_id,p_email,p_record);
 UPDATE public.student_contracts SET school_signed_at=v_signed_at,
  school_signed_by='automatic-school-stamp:'||(policy->>'stamp_id'),
  school_signed_pdf_path=seal->>'storage_path',school_signed_pdf_sha256=seal->>'pdf_sha256',
  school_signature_evidence=evidence,updated_at=now() WHERE id=c.id;
 RETURN result||jsonb_build_object('contract_id',c.id,'school_signed_at',v_signed_at,
  'school_signature_method','automatic_school_stamp','fully_signed',false,'awaiting_school_signature',true);
END;
$automatic_stamp$;

REVOKE ALL ON FUNCTION public.initial_evaluation_contract_ready(jsonb),public.student_contract_booking_status(text,boolean),public.queue_initial_contract_signature(),public.record_student_contract_signature(uuid,text,jsonb),public.record_school_contract_signature(uuid,text,jsonb),public.record_student_contract_signature_with_school_stamp(uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.initial_evaluation_contract_ready(jsonb),public.student_contract_booking_status(text,boolean),public.record_student_contract_signature(uuid,text,jsonb),public.record_school_contract_signature(uuid,text,jsonb),public.record_student_contract_signature_with_school_stamp(uuid,text,jsonb) TO service_role;
COMMIT;
