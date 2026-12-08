BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.initial_saved_questionnaire_assessment_ready(p_evaluation jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $ready$
DECLARE
 snapshot jsonb := p_evaluation->'questionnaire_data';
 email text := lower(p_evaluation->>'student_email');
 gearbox text := CASE p_evaluation->>'transmission' WHEN 'automatic' THEN 'auto' WHEN 'manual' THEN 'manual' END;
 submitted timestamptz := (snapshot->>'submitted_at')::timestamptz;
 pdf_ready timestamptz := (p_evaluation->>'pdf_ready_at')::timestamptz;
 hours numeric := (p_evaluation->>'recommended_hours')::numeric;
BEGIN
 RETURN coalesce(p_evaluation->>'source'='digital_assessment'
  AND p_evaluation->>'method'='Évaluation initiale en ligne par questionnaire déclaratif'
  AND p_evaluation->>'evaluator_name' IS NULL AND p_evaluation->>'authorization_number' IS NULL AND p_evaluation->>'authorization_date' IS NULL
  AND snapshot->>'version'='breteuil-digital-questionnaire-v1'
  AND snapshot->>'rubric_version'='breteuil-declaratif-v1'
  AND (snapshot->>'questionnaire_id')::uuid IS NOT NULL AND NOT (snapshot ? 'exercises')
  AND jsonb_typeof(snapshot->'answers')='object' AND jsonb_typeof(snapshot->'details')='array'
  AND jsonb_array_length(snapshot->'details')=18 AND p_evaluation->'answers'=snapshot->'details'
  AND p_evaluation->>'score_total'=snapshot#>>'{estimate,score}' AND p_evaluation->>'score_max'='11'
  AND gearbox=snapshot#>>'{estimate,transmission}'
  AND hours=(snapshot#>>ARRAY['estimate','ranges',gearbox,'maxHours'])::numeric
  AND hours=(snapshot->>'recommended_hours')::numeric
  AND hours BETWEEN CASE WHEN gearbox='auto' THEN 13 ELSE 20 END AND 60
  AND p_evaluation->>'questionnaire_source_reference'='digital-assessment:'||email
  AND p_evaluation->>'pdf_sha256' ~ '^[a-f0-9]{64}$'
  AND p_evaluation->>'pdf_storage_path'='students/'||substr(encode(sha256(convert_to(email,'UTF8')),'hex'),1,24)||'/'||(p_evaluation->>'id')||'.pdf'
  AND submitted<=pdf_ready AND pdf_ready<=now()+interval '5 minutes'
  AND (submitted AT TIME ZONE 'Europe/Paris')::date=(p_evaluation->>'evaluated_at')::date
  AND (p_evaluation->>'evaluated_at')::date<=(now() AT TIME ZONE 'Europe/Paris')::date,false);
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow
 OR numeric_value_out_of_range OR invalid_parameter_value THEN RETURN false;
END;
$ready$;

DO $compatibility$
DECLARE
 definition text := pg_get_functiondef('public.initial_digital_assessment_ready(jsonb)'::regprocedure);
 original text := 'IF p_evaluation->>''source'' IS DISTINCT FROM ''digital_assessment''';
 added text := 'RETURN public.initial_saved_questionnaire_assessment_ready(p_evaluation);';
BEGIN
 IF strpos(definition,added)>0 THEN RETURN; END IF;
 IF strpos(definition,original)=0 OR strpos(definition,'breteuil-digital-v1')=0 THEN RAISE EXCEPTION 'ASSESSMENT_BASELINE_REQUIRED'; END IF;
 EXECUTE replace(definition,original,'IF snapshot->>''version''=''breteuil-digital-questionnaire-v1'' THEN '||added||' END IF; '||original);
END;
$compatibility$;

CREATE OR REPLACE FUNCTION public.student_questionnaire_contract_candidate(p_email text,p_evaluation_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $candidate$
DECLARE
 learner public.users%rowtype;
 questionnaire public.student_evaluations%rowtype;
 registration public.inscription_notifications%rowtype;
 framework jsonb;
 purchase jsonb;
BEGIN
 SELECT * INTO learner FROM public.users WHERE lower(email)=lower(btrim(p_email));
 IF NOT FOUND OR coalesce(learner.is_admin,false) OR coalesce(learner.is_moniteur,false)
  OR learner.account_deleted_at IS NOT NULL OR NOT public.contract_is_b_training(learner.forfait) THEN RETURN NULL; END IF;
 SELECT * INTO questionnaire FROM public.student_evaluations WHERE lower(student_email)=lower(learner.email)
  AND id=p_evaluation_id AND source='student_questionnaire';
 IF NOT FOUND OR questionnaire.questionnaire_data->>'version' IS DISTINCT FROM 'breteuil-initial-questionnaire-v1'
  OR questionnaire.questionnaire_data->>'rubric_version' IS DISTINCT FROM 'breteuil-declaratif-v1'
  OR questionnaire.pdf_ready_at IS NULL OR questionnaire.pdf_storage_path IS NULL
  OR coalesce(questionnaire.pdf_sha256,'') !~ '^[a-f0-9]{64}$' THEN RETURN NULL; END IF;
 IF EXISTS(SELECT 1 FROM public.student_evaluations WHERE lower(student_email)=lower(learner.email) AND source IN ('teacher_assessment','digital_assessment'))
  OR EXISTS(SELECT 1 FROM public.student_contracts WHERE lower(student_email)=lower(learner.email) AND status IN ('available','signed_copy'))
 THEN RETURN NULL; END IF;
 SELECT * INTO registration FROM public.inscription_notifications WHERE lower(user_email)=lower(learner.email) AND pack=learner.forfait
  ORDER BY created_at DESC,id DESC LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 framework:=registration.contract_student_details->'contract_framework';
 purchase:=registration.contract_purchase_snapshot;
 IF framework->>'conclusion_mode' IS DISTINCT FROM 'distance' OR framework->>'payer' IS DISTINCT FROM 'student'
  OR NOT coalesce((framework->>'purpose'='personal' AND registration.status='approved')
   OR (framework->>'purpose'='professional' AND registration.payment_method='contract_review' AND registration.status IN ('pending','approved')),false)
  OR purchase->>'pack_id' IS DISTINCT FROM registration.pack OR purchase->>'lesson_unit_minutes' IS DISTINCT FROM '45'
  OR coalesce(purchase->>'transmission_type','') NOT IN ('auto','manual')
  OR coalesce((purchase->>'hours_purchased')::integer,0)<=0 OR coalesce((purchase->>'base_amount_cents')::integer,0)<=0
  OR (purchase->>'total_due_cents')::integer IS DISTINCT FROM ((purchase->>'base_amount_cents')::integer+(purchase->>'installment_fee_cents')::integer)
  OR nullif(purchase->>'quoted_at','') IS NULL THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('transmission',purchase->>'transmission_type');
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN NULL;
END;
$candidate$;

CREATE OR REPLACE FUNCTION public.complete_saved_student_questionnaire_assessment(p_email text,p_record jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $complete$
DECLARE
 learner public.users%rowtype;
 initial public.student_evaluations%rowtype;
 assessment public.student_evaluations%rowtype;
 snapshot jsonb := p_record->'questionnaire_data';
 candidate jsonb;
 target text;
 original text;
 expected_hours integer;
 submitted timestamptz;
BEGIN
 SELECT * INTO learner FROM public.users WHERE lower(email)=lower(btrim(p_email)) FOR UPDATE;
 IF NOT FOUND OR coalesce(learner.is_admin,false) OR coalesce(learner.is_moniteur,false) OR learner.account_deleted_at IS NOT NULL
 THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND'; END IF;
 SELECT * INTO assessment FROM public.student_evaluations WHERE lower(student_email)=lower(learner.email)
  ORDER BY evaluated_at DESC,created_at DESC LIMIT 1;
 IF FOUND AND assessment.source IN ('teacher_assessment','digital_assessment') THEN RETURN to_jsonb(assessment); END IF;
 SELECT * INTO initial FROM public.student_evaluations WHERE id=(snapshot->>'questionnaire_id')::uuid
  AND lower(student_email)=lower(learner.email) AND source='student_questionnaire' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SAVED_QUESTIONNAIRE_REQUIRED'; END IF;
 candidate:=public.student_questionnaire_contract_candidate(learner.email,initial.id);
 IF candidate IS NULL THEN RETURN to_jsonb(initial); END IF;
 target:=candidate->>'transmission';
 original:=CASE WHEN initial.transmission='automatic' THEN 'auto' ELSE 'manual' END;
 expected_hours:=initial.recommended_hours + CASE WHEN target=original THEN 0 WHEN target='auto' THEN -7 ELSE 7 END;
 submitted:=(snapshot->>'submitted_at')::timestamptz;
 IF p_record->>'source' IS DISTINCT FROM 'digital_assessment'
  OR snapshot->'answers' IS DISTINCT FROM initial.questionnaire_data->'answers'
  OR snapshot->'details' IS DISTINCT FROM initial.questionnaire_data->'details'
  OR p_record->>'score_total' IS DISTINCT FROM initial.score_total::text
  OR p_record->>'recommended_hours' IS DISTINCT FROM expected_hours::text
  OR p_record->>'transmission' IS DISTINCT FROM (CASE WHEN target='auto' THEN 'automatic' ELSE 'manual' END)
  OR submitted IS DISTINCT FROM (initial.questionnaire_data->>'submitted_at')::timestamptz
  OR (p_record->>'pdf_ready_at')::timestamptz < now()-interval '10 minutes'
 THEN RAISE EXCEPTION 'SAVED_QUESTIONNAIRE_CHANGED'; END IF;
 assessment.id:=(p_record->>'id')::uuid;
 assessment.student_email:=lower(learner.email);
 assessment.evaluated_at:=initial.evaluated_at;
 assessment.method:='Évaluation initiale en ligne par questionnaire déclaratif';
 assessment.transmission:=p_record->>'transmission';
 assessment.answers:=initial.answers;
 assessment.score_total:=initial.score_total;
 assessment.score_max:=11;
 assessment.recommended_hours:=expected_hours;
 assessment.source:='digital_assessment';
 assessment.created_by:='student:'||learner.id::text;
 assessment.questionnaire_data:=snapshot;
 assessment.questionnaire_source_reference:='digital-assessment:'||lower(learner.email);
 assessment.pdf_storage_path:=p_record->>'pdf_storage_path';
 assessment.pdf_sha256:=p_record->>'pdf_sha256';
 assessment.pdf_ready_at:=(p_record->>'pdf_ready_at')::timestamptz;
 IF NOT public.initial_saved_questionnaire_assessment_ready(to_jsonb(assessment)) THEN RAISE EXCEPTION 'INVALID_DIGITAL_ASSESSMENT'; END IF;
 INSERT INTO public.student_evaluations(id,student_email,evaluated_at,method,transmission,answers,score_total,score_max,
  recommended_hours,created_by,source,questionnaire_data,questionnaire_source_reference,pdf_storage_path,pdf_sha256,pdf_ready_at)
 VALUES(assessment.id,assessment.student_email,assessment.evaluated_at,assessment.method,assessment.transmission,assessment.answers,
  assessment.score_total,assessment.score_max,assessment.recommended_hours,assessment.created_by,assessment.source,snapshot,
  assessment.questionnaire_source_reference,assessment.pdf_storage_path,assessment.pdf_sha256,assessment.pdf_ready_at)
 RETURNING * INTO assessment;
 IF (public.student_digital_assessment_contract_eligibility(assessment.student_email,assessment.id)->>'eligible')::boolean THEN
  INSERT INTO public.contract_signature_jobs(student_email,evaluation_id) VALUES(assessment.student_email,assessment.id)
  ON CONFLICT(evaluation_id) WHERE pack_requirement_id IS NULL DO NOTHING;
 END IF;
 RETURN to_jsonb(assessment);
END;
$complete$;

REVOKE ALL ON FUNCTION public.initial_saved_questionnaire_assessment_ready(jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.student_questionnaire_contract_candidate(text,uuid),
 public.complete_saved_student_questionnaire_assessment(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.student_questionnaire_contract_candidate(text,uuid),
 public.complete_saved_student_questionnaire_assessment(text,jsonb) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
