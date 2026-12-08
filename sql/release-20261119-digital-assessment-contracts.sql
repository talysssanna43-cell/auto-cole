-- Forward migration after contract intake, delegated approval and pack signatures.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $baseline$
BEGIN
 IF to_regprocedure('public.claim_initial_contract_jobs_with_pack_contract(integer,boolean)') IS NULL
  OR to_regprocedure('public.school_contract_eligible_for_automatic_approval(public.student_contracts)') IS NULL
  OR to_regclass('public.contract_signature_jobs_initial_evaluation') IS NULL
  OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.users'::regclass AND attname='account_deleted_at' AND NOT attisdropped)
  OR NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='student-initial-evaluations' AND public IS FALSE)
 THEN RAISE EXCEPTION 'DIGITAL_ASSESSMENT_CONTRACT_BASELINE_REQUIRED'; END IF;
END;
$baseline$;

CREATE UNIQUE INDEX IF NOT EXISTS student_one_digital_assessment
 ON public.student_evaluations(lower(student_email)) WHERE source='digital_assessment';

CREATE OR REPLACE FUNCTION public.initial_digital_assessment_ready(p_evaluation jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $ready$
DECLARE
 snapshot jsonb := p_evaluation->'questionnaire_data';
 exercises jsonb := snapshot->'exercises';
 submitted timestamptz;
 pdf_ready timestamptz;
 score integer;
 total integer;
BEGIN
 IF p_evaluation->>'source' IS DISTINCT FROM 'digital_assessment'
  OR snapshot->>'version' IS DISTINCT FROM 'breteuil-digital-v1'
  OR p_evaluation->>'method' IS DISTINCT FROM 'Évaluation initiale numérique'
  OR p_evaluation->>'evaluator_name' IS NOT NULL OR p_evaluation->>'authorization_number' IS NOT NULL
  OR p_evaluation->>'authorization_date' IS NOT NULL
  OR jsonb_typeof(snapshot->'answers') IS DISTINCT FROM 'object'
  OR jsonb_typeof(snapshot->'details') IS DISTINCT FROM 'array'
  OR jsonb_typeof(snapshot->'estimate') IS DISTINCT FROM 'object'
  OR jsonb_typeof(exercises->'results') IS DISTINCT FROM 'array'
  OR exercises->'results' IS DISTINCT FROM snapshot->'details'
  OR jsonb_typeof(exercises->'score') IS DISTINCT FROM 'number'
  OR jsonb_typeof(exercises->'total') IS DISTINCT FROM 'number'
  OR p_evaluation->'answers' IS DISTINCT FROM snapshot->'details'
  OR coalesce(p_evaluation->>'transmission','') NOT IN ('manual','automatic')
  OR nullif(p_evaluation->>'student_email','') IS NULL OR nullif(p_evaluation->>'id','') IS NULL
  OR p_evaluation->>'questionnaire_source_reference' IS DISTINCT FROM 'digital-assessment:'||lower(p_evaluation->>'student_email')
  OR coalesce(p_evaluation->>'pdf_sha256','') !~ '^[a-f0-9]{64}$'
  OR p_evaluation->>'pdf_storage_path' IS DISTINCT FROM 'students/'||substr(encode(sha256(convert_to(lower(p_evaluation->>'student_email'),'UTF8')),'hex'),1,24)||'/'||(p_evaluation->>'id')||'.pdf'
 THEN RETURN false; END IF;
 score := (exercises->>'score')::integer;
 total := (exercises->>'total')::integer;
 submitted := (snapshot->>'submitted_at')::timestamptz;
 pdf_ready := (p_evaluation->>'pdf_ready_at')::timestamptz;
 RETURN coalesce(total=6 AND score BETWEEN 0 AND total
  AND jsonb_array_length(exercises->'results')=total
  AND (SELECT count(DISTINCT result->>'id') FROM jsonb_array_elements(exercises->'results') result
    WHERE result->>'id' IN ('direction','brakes','speed','signal','blind-spot','wet')
     AND result->>'score' IN ('0','1'))=total
  AND (SELECT sum((result->>'score')::integer) FROM jsonb_array_elements(exercises->'results') result)=score
  AND (p_evaluation->>'score_max')::integer=total
  AND (p_evaluation->>'score_total')::integer=score
  AND snapshot#>>'{estimate,transmission}'=CASE WHEN p_evaluation->>'transmission'='automatic' THEN 'auto' ELSE 'manual' END
  AND (p_evaluation->>'recommended_hours')::numeric=(snapshot->'estimate'->'ranges'->(snapshot#>>'{estimate,transmission}')->>'maxHours')::numeric
  AND (p_evaluation->>'recommended_hours')::numeric BETWEEN CASE WHEN p_evaluation->>'transmission'='automatic' THEN 13 ELSE 20 END AND 60
  AND submitted<=pdf_ready AND pdf_ready<=now()+interval '5 minutes'
  AND (submitted AT TIME ZONE 'Europe/Paris')::date=(p_evaluation->>'evaluated_at')::date
  AND (p_evaluation->>'evaluated_at')::date<=(now() AT TIME ZONE 'Europe/Paris')::date,false);
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow
 OR numeric_value_out_of_range OR invalid_parameter_value THEN RETURN false;
END;
$ready$;

CREATE OR REPLACE FUNCTION public.contract_document_from_digital_assessment(p_contract_data jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $document$
 SELECT coalesce(p_contract_data#>'{document,digital_assessment_contract}'='true'::jsonb
  AND p_contract_data#>>'{document,signature_channel}'='online'
  AND p_contract_data#>>'{evaluation,source}'='digital_assessment'
  AND p_contract_data#>'{document,internal_funding_draft}' IS DISTINCT FROM 'true'::jsonb
  AND p_contract_data#>>'{framework,conclusion_mode}'='distance'
  AND p_contract_data#>>'{framework,payer}'='student'
  AND p_contract_data#>>'{framework,purpose}' IN ('personal','professional'),false);
$document$;

CREATE OR REPLACE FUNCTION public.contract_initial_evaluation_ready(p_contract_data jsonb,p_evaluation jsonb)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $ready$
 SELECT CASE WHEN public.contract_document_from_digital_assessment(p_contract_data)
  THEN public.initial_digital_assessment_ready(p_evaluation)
   AND p_contract_data#>>'{evaluation,initial_pdf_sha256}'=p_evaluation->>'pdf_sha256'
  ELSE public.initial_evaluation_contract_ready_for_intake(p_evaluation) END;
$ready$;

CREATE OR REPLACE FUNCTION public.student_digital_assessment_contract_eligibility(p_email text,p_evaluation_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $eligibility$
DECLARE
 learner public.users%rowtype;
 registration public.inscription_notifications%rowtype;
 evaluation public.student_evaluations%rowtype;
 framework jsonb;
 purchase jsonb;
BEGIN
 SELECT * INTO learner FROM public.users WHERE lower(email)=lower(btrim(p_email));
 IF NOT FOUND OR coalesce(learner.is_admin,false) OR coalesce(learner.is_moniteur,false)
  OR learner.account_deleted_at IS NOT NULL
  OR NOT public.contract_is_b_training(learner.forfait) THEN RETURN jsonb_build_object('eligible',false); END IF;

 SELECT * INTO evaluation FROM public.student_evaluations
  WHERE lower(student_email)=lower(learner.email) ORDER BY evaluated_at DESC,created_at DESC LIMIT 1;
 IF NOT FOUND OR evaluation.id IS DISTINCT FROM p_evaluation_id
  OR NOT public.initial_digital_assessment_ready(to_jsonb(evaluation)) THEN RETURN jsonb_build_object('eligible',false); END IF;

 SELECT * INTO registration FROM public.inscription_notifications
  WHERE lower(user_email)=lower(learner.email) AND pack=learner.forfait
  ORDER BY created_at DESC,id DESC LIMIT 1;
 IF NOT FOUND THEN RETURN jsonb_build_object('eligible',false); END IF;
 framework := registration.contract_student_details->'contract_framework';
 purchase := registration.contract_purchase_snapshot;
 IF framework->>'conclusion_mode' IS DISTINCT FROM 'distance' OR framework->>'payer' IS DISTINCT FROM 'student'
  OR NOT coalesce((framework->>'purpose'='personal' AND registration.status='approved')
   OR (framework->>'purpose'='professional' AND registration.payment_method='contract_review' AND registration.status IN ('pending','approved')),false)
  OR purchase->>'pack_id' IS DISTINCT FROM registration.pack OR purchase->>'lesson_unit_minutes' IS DISTINCT FROM '45'
  OR coalesce((purchase->>'hours_purchased')::integer,0)<=0
  OR coalesce((purchase->>'base_amount_cents')::integer,0)<=0
  OR coalesce((purchase->>'total_due_cents')::integer,0) IS DISTINCT FROM
   ((purchase->>'base_amount_cents')::integer+(purchase->>'installment_fee_cents')::integer)
  OR nullif(purchase->>'quoted_at','') IS NULL
  OR (CASE purchase->>'transmission_type' WHEN 'auto' THEN 'automatic' WHEN 'manual' THEN 'manual' END) IS DISTINCT FROM evaluation.transmission
 THEN RETURN jsonb_build_object('eligible',false); END IF;

 IF EXISTS (SELECT 1 FROM public.student_contracts c WHERE lower(c.student_email)=lower(learner.email)
  AND c.evaluation_id IS DISTINCT FROM evaluation.id AND c.status IN ('available','signed_copy')
  AND (c.contract_data#>>'{traceability,registration_id}'=registration.id::text
    OR (c.student_id=learner.id::text AND c.workflow_key LIKE 'initial:%')))
 THEN RETURN jsonb_build_object('eligible',false); END IF;

 RETURN jsonb_build_object('eligible',true,'registration_id',registration.id::text,'student_id',learner.id::text,
  'purpose',framework->>'purpose','purchase',purchase,'evaluation_pdf_sha256',evaluation.pdf_sha256);
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN jsonb_build_object('eligible',false);
END;
$eligibility$;

CREATE OR REPLACE FUNCTION public.complete_student_digital_assessment(p_email text,p_record jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $complete$
DECLARE
 v_email text := lower(btrim(p_email));
 learner public.users%rowtype;
 assessment public.student_evaluations%rowtype;
 snapshot jsonb := p_record->'questionnaire_data';
 submitted timestamptz;
BEGIN
 IF v_email IS NULL OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN RAISE EXCEPTION 'INVALID_STUDENT'; END IF;
 SELECT * INTO learner FROM public.users u WHERE lower(u.email)=v_email FOR UPDATE;
 IF NOT FOUND OR coalesce(learner.is_admin,false) OR coalesce(learner.is_moniteur,false) OR learner.account_deleted_at IS NOT NULL
 THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND'; END IF;

 SELECT * INTO assessment FROM public.student_evaluations e WHERE lower(e.student_email)=v_email AND e.source='digital_assessment';
 IF FOUND THEN RETURN to_jsonb(assessment); END IF;
 IF EXISTS (SELECT 1 FROM public.student_evaluations e WHERE lower(e.student_email)=v_email AND e.source='teacher_assessment')
  OR EXISTS (SELECT 1 FROM public.student_contracts c WHERE lower(c.student_email)=v_email AND c.status IN ('available','signed_copy'))
 THEN RAISE EXCEPTION 'ASSESSMENT_ALREADY_OFFICIAL'; END IF;

 IF p_record->>'source' IS DISTINCT FROM 'digital_assessment' THEN RAISE EXCEPTION 'INVALID_DIGITAL_ASSESSMENT'; END IF;
 submitted := (snapshot->>'submitted_at')::timestamptz;
 IF submitted IS NULL OR submitted NOT BETWEEN now()-interval '10 minutes' AND now()+interval '5 minutes'
 THEN RAISE EXCEPTION 'INVALID_SUBMISSION_DATE'; END IF;

 assessment.id := (p_record->>'id')::uuid;
 assessment.student_email := v_email;
 assessment.evaluated_at := (submitted AT TIME ZONE 'Europe/Paris')::date;
 assessment.method := 'Évaluation initiale numérique';
 assessment.transmission := p_record->>'transmission';
 assessment.answers := p_record->'answers';
 assessment.score_total := (p_record->>'score_total')::integer;
 assessment.score_max := (p_record->>'score_max')::integer;
 assessment.recommended_hours := (p_record->>'recommended_hours')::numeric;
 assessment.notes := left(coalesce(p_record->>'notes',''),2000);
 assessment.created_by := 'student:'||learner.id::text;
 assessment.source := 'digital_assessment';
 assessment.questionnaire_data := snapshot;
 assessment.questionnaire_source_reference := 'digital-assessment:'||v_email;
 assessment.pdf_storage_path := p_record->>'pdf_storage_path';
 assessment.pdf_sha256 := p_record->>'pdf_sha256';
 assessment.pdf_ready_at := (p_record->>'pdf_ready_at')::timestamptz;
 IF NOT public.initial_digital_assessment_ready(to_jsonb(assessment)) THEN RAISE EXCEPTION 'INVALID_DIGITAL_ASSESSMENT'; END IF;

 INSERT INTO public.student_evaluations(id,student_email,evaluated_at,method,transmission,answers,score_total,score_max,recommended_hours,notes,created_by,
  source,questionnaire_data,questionnaire_source_reference,pdf_storage_path,pdf_sha256,pdf_ready_at)
 VALUES(assessment.id,v_email,assessment.evaluated_at,assessment.method,assessment.transmission,assessment.answers,assessment.score_total,assessment.score_max,
  assessment.recommended_hours,assessment.notes,assessment.created_by,assessment.source,snapshot,assessment.questionnaire_source_reference,
  assessment.pdf_storage_path,assessment.pdf_sha256,assessment.pdf_ready_at) RETURNING * INTO assessment;

 IF (public.student_digital_assessment_contract_eligibility(v_email,assessment.id)->>'eligible')::boolean THEN
  INSERT INTO public.contract_signature_jobs(student_email,evaluation_id) VALUES(v_email,assessment.id)
  ON CONFLICT(evaluation_id) WHERE pack_requirement_id IS NULL DO NOTHING;
 END IF;
 RETURN to_jsonb(assessment);
END;
$complete$;

CREATE OR REPLACE FUNCTION public.guard_digital_assessment_contract()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $guard$
DECLARE eligibility jsonb;
BEGIN
 IF NEW.contract_data#>'{document,digital_assessment_contract}' IS DISTINCT FROM 'true'::jsonb THEN RETURN NEW; END IF;
 eligibility := public.student_digital_assessment_contract_eligibility(NEW.student_email,NEW.evaluation_id);
 IF NOT public.contract_document_from_digital_assessment(NEW.contract_data)
  OR eligibility->>'eligible' IS DISTINCT FROM 'true'
  OR NEW.student_id IS DISTINCT FROM eligibility->>'student_id'
  OR NEW.contract_data#>>'{traceability,registration_id}' IS DISTINCT FROM eligibility->>'registration_id'
  OR NEW.contract_data#>>'{evaluation,initial_pdf_sha256}' IS DISTINCT FROM eligibility->>'evaluation_pdf_sha256'
  OR NEW.contract_data#>>'{framework,purpose}' IS DISTINCT FROM eligibility->>'purpose'
  OR NEW.contract_data#>>'{training,pack_id}' IS DISTINCT FROM eligibility#>>'{purchase,pack_id}'
  OR NEW.contract_data#>>'{training,practical_lessons}' IS DISTINCT FROM eligibility#>>'{purchase,hours_purchased}'
  OR NEW.contract_data#>>'{pricing,total_cents}' IS DISTINCT FROM eligibility#>>'{purchase,base_amount_cents}'
 THEN RAISE EXCEPTION 'DIGITAL_ASSESSMENT_CONTRACT_NOT_ELIGIBLE'; END IF;
 RETURN NEW;
END;
$guard$;

DROP TRIGGER IF EXISTS guard_digital_assessment_contract ON public.student_contracts;
CREATE TRIGGER guard_digital_assessment_contract BEFORE INSERT OR UPDATE OF contract_data,evaluation_id,student_id,student_email
 ON public.student_contracts FOR EACH ROW EXECUTE FUNCTION public.guard_digital_assessment_contract();

-- Keep the existing claim, signing and payment implementations. Patch only
-- the cohort or evaluation checks and abort if an installed baseline differs.
DO $compatibility$
DECLARE patch record; definition text;
BEGIN
 FOR patch IN SELECT * FROM (VALUES
  ('public.student_registration_contract_booking_status(text)',
   $old$v_evaluated:=FOUND AND public.initial_evaluation_contract_ready_for_intake(to_jsonb(v_evaluation));$old$,
   $new$v_evaluated:=FOUND AND (public.initial_evaluation_contract_ready_for_intake(to_jsonb(v_evaluation))
  OR coalesce((public.student_digital_assessment_contract_eligibility(v_user.email,v_evaluation.id)->>'eligible')::boolean,false));$new$),
  ('public.claim_initial_contract_jobs(integer,boolean)',
   $old$AND public.has_student_registration_contract_intake(u.contract_student_details)) AS marked$old$,
   $new$AND public.has_student_registration_contract_intake(u.contract_student_details))
    OR EXISTS(SELECT 1 FROM public.student_evaluations e WHERE e.id=j.evaluation_id
     AND e.source='digital_assessment' AND j.pack_requirement_id IS NULL) AS marked$new$),
  ('public.claim_contract_signature_jobs(integer)',
   $old$AND NOT EXISTS(SELECT 1 FROM public.users u WHERE lower(u.email)=lower(j.student_email)$old$,
   $new$AND NOT EXISTS(SELECT 1 FROM public.student_evaluations e WHERE e.id=j.evaluation_id AND e.source='digital_assessment')
  AND NOT EXISTS(SELECT 1 FROM public.users u WHERE lower(u.email)=lower(j.student_email)$new$),
  ('public.school_contract_eligible_for_automatic_approval(public.student_contracts)',
   $old$AND public.contract_document_from_student_registration(c.contract_data)$old$,
   $new$AND (public.contract_document_from_student_registration(c.contract_data)
    OR public.contract_document_from_digital_assessment(c.contract_data))$new$),
  ('public.record_verified_pupil_contract_signature(uuid,text,jsonb)',
   $old$IF p_record->>'decision' NOT IN('accepted','declined')$old$,
   $new$IF public.contract_document_from_digital_assessment(c.contract_data)
  AND (lower(e.student_email) IS DISTINCT FROM lower(c.student_email)
   OR NOT coalesce(public.contract_initial_evaluation_ready(c.contract_data,to_jsonb(e)),false))
 THEN RAISE EXCEPTION 'VALIDATED_EVALUATION_REQUIRED'; END IF;
 IF p_record->>'decision' NOT IN('accepted','declined')$new$),
  ('public.record_school_contract_signature(uuid,text,jsonb)',
   $old$IF v_student_registration AND NOT EXISTS ($old$,
   $new$IF (v_student_registration OR public.contract_document_from_digital_assessment(c.contract_data)) AND NOT EXISTS ($new$),
  ('public.record_school_contract_signature(uuid,text,jsonb)',
   $old$public.initial_evaluation_contract_ready_for_intake(to_jsonb(e))$old$,
   $new$public.contract_initial_evaluation_ready(c.contract_data,to_jsonb(e))$new$),
  ('public.record_student_contract_signature_with_delegated_approval(uuid,text,jsonb)',
   $old$public.initial_evaluation_contract_ready_for_intake(to_jsonb(e))$old$,
   $new$public.contract_initial_evaluation_ready(c.contract_data,to_jsonb(e))$new$),
  ('public.process_contract_review(uuid,text,text,jsonb,boolean)',
   $old$CASE WHEN public.contract_document_from_student_registration(c.contract_data)$old$,
   $new$CASE WHEN public.contract_document_from_student_registration(c.contract_data)
                      OR public.contract_document_from_digital_assessment(c.contract_data)$new$),
  ('public.process_contract_review(uuid,text,text,jsonb,boolean)',
   $old$public.initial_evaluation_contract_ready_for_intake(to_jsonb(e))$old$,
   $new$public.contract_initial_evaluation_ready(c.contract_data,to_jsonb(e))$new$)
 ) AS p(signature,anchor,replacement) LOOP
  definition := pg_get_functiondef(to_regprocedure(patch.signature));
  IF position(patch.replacement IN definition)>0 THEN CONTINUE; END IF;
  IF definition IS NULL OR length(definition)-length(replace(definition,patch.anchor,''))<>length(patch.anchor)
  THEN RAISE EXCEPTION 'DIGITAL_ASSESSMENT_CONTRACT_BASELINE_CHANGED: %',patch.signature; END IF;
  EXECUTE replace(definition,patch.anchor,patch.replacement);
 END LOOP;
END;
$compatibility$;

REVOKE ALL ON FUNCTION public.initial_digital_assessment_ready(jsonb), public.contract_document_from_digital_assessment(jsonb),
 public.contract_initial_evaluation_ready(jsonb,jsonb),
 public.guard_digital_assessment_contract() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.complete_student_digital_assessment(text,jsonb),
 public.student_digital_assessment_contract_eligibility(text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.complete_student_digital_assessment(text,jsonb),
 public.student_digital_assessment_contract_eligibility(text,uuid) TO service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
