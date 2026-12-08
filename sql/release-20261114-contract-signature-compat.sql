-- Compatibility for the published contract API and contracts generated from the new registration.
-- Install after release-20261113-contract-framework.sql and before the new intake migration.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- The document payload is supplied by the trusted contract builder and stored in the private
-- student_contracts table. Neither the student's signature request nor school evidence sets it.
CREATE OR REPLACE FUNCTION public.contract_document_from_student_registration(p_contract_data jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $registration_document$
 SELECT coalesce(
   p_contract_data#>'{traceability,contract_intake}' = '{"source":"student_registration","version":1}'::jsonb
   OR p_contract_data#>'{document,student_registration}' = 'true'::jsonb,
   false
 );
$registration_document$;

CREATE OR REPLACE FUNCTION public.initial_evaluation_contract_ready_for_intake(p_evaluation jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $ready$
BEGIN
 IF jsonb_typeof(p_evaluation) IS DISTINCT FROM 'object'
  OR p_evaluation->>'source' IS DISTINCT FROM 'teacher_assessment'
  OR jsonb_typeof(p_evaluation->'answers') IS DISTINCT FROM 'array' THEN
  RETURN false;
 END IF;
 RETURN coalesce((p_evaluation->>'evaluated_at')::date<=(now() AT TIME ZONE 'Europe/Paris')::date
  AND btrim(p_evaluation->>'evaluator_name')<>'' AND btrim(p_evaluation->>'method')<>''
  AND btrim(p_evaluation->>'authorization_number')<>''
  AND (p_evaluation->>'authorization_date')::date<=(p_evaluation->>'evaluated_at')::date
  AND (p_evaluation->>'recommended_hours')::numeric>0
  AND jsonb_array_length(p_evaluation->'answers')>0,false);
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow
 OR numeric_value_out_of_range THEN RETURN false;
END;
$ready$;

-- Explicit staff approval can complete an already-stamped document. The published server has
-- no evidence.signature_method in its manual countersignature and keeps the legacy path.
CREATE OR REPLACE FUNCTION public.record_school_contract_signature(p_contract_id uuid,p_actor_email text,p_record jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $school_signature$
DECLARE c public.student_contracts%rowtype; d public.student_contract_decisions%rowtype;
 v_phrase text:='Lue et approuvée le '||to_char((now() AT TIME ZONE 'Europe/Paris')::date,'DD/MM/YYYY');
 v_student_registration boolean;
 v_requires_personal_approval boolean;
 v_previously_stamped boolean;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.users WHERE lower(email)=lower(p_actor_email) AND is_admin=true) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 SELECT * INTO c FROM public.student_contracts WHERE id=p_contract_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CONTRACT_NOT_FOUND'; END IF;
 v_student_registration := public.contract_document_from_student_registration(c.contract_data);
 v_requires_personal_approval := v_student_registration
     OR coalesce(p_record#>>'{evidence,signature_method}'='personal_school_approval',false);
 v_previously_stamped := coalesce(c.school_signature_evidence->>'signature_method'='automatic_school_stamp',false);
 IF c.school_signed_at IS NOT NULL AND NOT (v_requires_personal_approval AND v_previously_stamped)
  THEN RAISE EXCEPTION 'ALREADY_COUNTERSIGNED'; END IF;
 SELECT * INTO d FROM public.student_contract_decisions WHERE contract_id=c.id AND decision='accepted';
 IF NOT FOUND OR d.signed_pdf_path IS NULL OR (coalesce((c.contract_data#>>'{student,is_minor}')::boolean,false) AND NOT d.representative_confirmed)
  THEN RAISE EXCEPTION 'STUDENT_SIGNATURE_REQUIRED'; END IF;
 IF c.evaluation_id IS DISTINCT FROM (SELECT id FROM public.student_evaluations WHERE lower(student_email)=lower(c.student_email)
  ORDER BY evaluated_at DESC,created_at DESC LIMIT 1) THEN RAISE EXCEPTION 'EVALUATION_CHANGED'; END IF;
 IF v_student_registration AND NOT EXISTS (
  SELECT 1 FROM public.student_evaluations e WHERE e.id=c.evaluation_id
   AND lower(e.student_email)=lower(c.student_email)
   AND public.initial_evaluation_contract_ready_for_intake(to_jsonb(e))
 ) THEN RAISE EXCEPTION 'VALIDATED_EVALUATION_REQUIRED'; END IF;
 IF p_record->>'source_pdf_sha256' IS DISTINCT FROM (CASE WHEN c.school_signature_evidence->>'signature_method'='automatic_school_stamp' THEN c.school_signed_pdf_sha256 ELSE d.signed_pdf_sha256 END) THEN RAISE EXCEPTION 'CONTRACT_CHANGED'; END IF;
 IF p_record->>'approval_text' IS DISTINCT FROM v_phrase THEN RAISE EXCEPTION 'APPROVAL_TEXT_MISMATCH'; END IF;
 IF coalesce(p_record->>'pdf_sha256','') !~ '^[a-f0-9]{64}$' OR nullif(p_record->>'storage_path','') IS NULL THEN RAISE EXCEPTION 'SIGNED_PDF_REQUIRED'; END IF;
 IF v_requires_personal_approval AND (p_record#>>'{evidence,signature_method}' IS DISTINCT FROM 'personal_school_approval'
  OR p_record#>'{evidence,authority_confirmed}' IS DISTINCT FROM 'true'::jsonb)
  THEN RAISE EXCEPTION 'PERSONAL_SCHOOL_APPROVAL_REQUIRED'; END IF;
 UPDATE public.student_contracts SET school_signed_at=now(),school_signed_by=lower(p_actor_email),
  school_signed_pdf_path=p_record->>'storage_path',school_signed_pdf_sha256=p_record->>'pdf_sha256',
  school_signature_evidence=(p_record->'evidence')||CASE WHEN c.school_signature_evidence->>'signature_method'='automatic_school_stamp' THEN jsonb_build_object('prior_school_stamp',c.school_signature_evidence,'prior_school_pdf_path',c.school_signed_pdf_path,'prior_school_pdf_sha256',c.school_signed_pdf_sha256) ELSE '{}'::jsonb END,updated_at=now() WHERE id=c.id;
 RETURN jsonb_build_object('ok',true,'school_signed_at',now(),'contract_id',c.id);
END;
$school_signature$;

-- Only registration documents need the new interpretation of an automatic stamp.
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
 IF public.contract_document_from_student_registration(c.contract_data) THEN
  RETURN result||jsonb_build_object('contract_id',c.id,'school_signed_at',v_signed_at,
   'school_signature_method','automatic_school_stamp','fully_signed',false,'awaiting_school_signature',true);
 END IF;
 RETURN result||jsonb_build_object('contract_id',c.id,'school_signed_at',v_signed_at,
  'school_signature_method','automatic_school_stamp','fully_signed',true);
END;
$automatic_stamp$;

-- Keep activation validation consistent with the marked registration path without changing
-- the legacy readiness helper used by the published questionnaire and contract functions.
DO $professional_evaluation$
DECLARE
 signature constant text := 'public.process_contract_review(uuid,text,text,jsonb,boolean)';
 legacy_check constant text := 'AND lower(e.student_email)=lower(c.student_email) AND public.initial_evaluation_contract_ready(to_jsonb(e)))';
 new_check constant text := $check$AND lower(e.student_email)=lower(c.student_email)
             AND CASE WHEN public.contract_document_from_student_registration(c.contract_data)
                      THEN public.initial_evaluation_contract_ready_for_intake(to_jsonb(e))
                      ELSE public.initial_evaluation_contract_ready(to_jsonb(e)) END)$check$;
 definition text;
BEGIN
 SELECT pg_get_functiondef(to_regprocedure(signature)) INTO definition;
 IF definition IS NULL THEN RAISE EXCEPTION 'CONTRACT_FRAMEWORK_REQUIRED'; END IF;
 IF strpos(definition,new_check)>0 AND strpos(definition,legacy_check)=0 THEN RETURN; END IF;
 IF (length(definition)-length(replace(definition,legacy_check,'')))<>length(legacy_check)
    OR strpos(definition,'public.initial_evaluation_contract_ready_for_intake(')>0 THEN
   RAISE EXCEPTION 'CONTRACT_FRAMEWORK_EVALUATION_REQUIRES_REVIEW';
 END IF;
 EXECUTE replace(definition,legacy_check,new_check);
END;
$professional_evaluation$;

REVOKE ALL ON FUNCTION public.contract_document_from_student_registration(jsonb),
 public.initial_evaluation_contract_ready_for_intake(jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.record_school_contract_signature(uuid,text,jsonb),
 public.record_student_contract_signature_with_school_stamp(uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_school_contract_signature(uuid,text,jsonb),
 public.record_student_contract_signature_with_school_stamp(uuid,text,jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
