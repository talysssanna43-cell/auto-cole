-- Local preparation only. Install after the initial-questionnaire schema/RPC.
-- Preserve the existing cohort, activation flag, signed contracts and balances.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public.initial_evaluation_contract_ready(p_evaluation jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=public,pg_temp AS $ready$
DECLARE q jsonb:=p_evaluation->'questionnaire_data'; submitted timestamptz; ready_at timestamptz;
BEGIN
 IF p_evaluation IS NULL OR jsonb_typeof(p_evaluation)<>'object' THEN RETURN false; END IF;
 IF coalesce(p_evaluation->>'source','teacher_assessment')='teacher_assessment' THEN
  -- The historical, instructor-observed branch remains unchanged.
  RETURN coalesce((p_evaluation->>'evaluated_at')::date<=CURRENT_DATE
   AND btrim(p_evaluation->>'evaluator_name')<>'' AND btrim(p_evaluation->>'method')<>''
   AND btrim(p_evaluation->>'authorization_number')<>'' AND p_evaluation->>'authorization_date' IS NOT NULL
   AND (p_evaluation->>'recommended_hours')::numeric>0
   AND jsonb_typeof(p_evaluation->'answers')='array' AND jsonb_array_length(p_evaluation->'answers')>0,false);
 END IF;
 IF p_evaluation->>'source'<>'student_questionnaire'
  OR q->>'version' IS DISTINCT FROM 'breteuil-initial-questionnaire-v1'
  OR q->>'rubric_version' IS DISTINCT FROM 'breteuil-declaratif-v1'
  OR q#>>'{estimate,version}' IS DISTINCT FROM 'breteuil-declaratif-v1'
  OR q#>>'{estimate,provisional}' IS DISTINCT FROM 'false'
  OR q#>>'{estimate,lesson_duration_minutes}' IS DISTINCT FROM '45'
  OR NOT public.general_evaluation_answers_complete(q->'answers')
  OR jsonb_typeof(q->'details') IS DISTINCT FROM 'array'
  OR jsonb_typeof(q#>'{estimate,ranges}') IS DISTINCT FROM 'object'
  OR jsonb_typeof(p_evaluation->'answers') IS DISTINCT FROM 'array'
  OR p_evaluation->'answers' IS DISTINCT FROM q->'details'
  OR q#>>'{estimate,score}' IS DISTINCT FROM p_evaluation->>'score_total'
  OR p_evaluation->>'questionnaire_source_reference' IS DISTINCT FROM 'evaluation-depart:'||lower(p_evaluation->>'student_email')
  OR p_evaluation->>'evaluator_name' IS NOT NULL OR p_evaluation->>'authorization_number' IS NOT NULL
  OR p_evaluation->>'authorization_date' IS NOT NULL THEN RETURN false; END IF;
 IF jsonb_array_length(q->'details')<>18
  OR (SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(q->'details')x)<>18
  OR (SELECT sum((x->>'score')::integer) FROM jsonb_array_elements(q->'details')x) IS DISTINCT FROM (p_evaluation->>'score_total')::integer
  OR btrim(coalesce(p_evaluation->>'method',''))=''
  OR coalesce((p_evaluation->>'recommended_hours')::numeric,0)<=0
  OR (p_evaluation->>'evaluated_at')::date>CURRENT_DATE
  OR coalesce(p_evaluation->>'pdf_sha256','') !~ '^[a-f0-9]{64}$'
  OR p_evaluation->>'pdf_storage_path' IS DISTINCT FROM 'students/'||substr(encode(sha256(convert_to(lower(p_evaluation->>'student_email'),'UTF8')),'hex'),1,24)||'/'||(p_evaluation->>'id')||'.pdf'
  THEN RETURN false; END IF;
 submitted:=(q->>'submitted_at')::timestamptz; ready_at:=(p_evaluation->>'pdf_ready_at')::timestamptz;
 RETURN coalesce(submitted IS NOT NULL AND ready_at IS NOT NULL AND submitted<=ready_at
  AND ready_at<=now()+interval '5 minutes'
  AND (submitted AT TIME ZONE 'Europe/Paris')::date=(p_evaluation->>'evaluated_at')::date,false);
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow
 OR numeric_value_out_of_range OR invalid_parameter_value THEN RETURN false;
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
  WHERE lower(c.student_email)=lower(NEW.student_email) AND c.school_signed_at IS NOT NULL AND d.decision='accepted') THEN RETURN NEW; END IF;
 INSERT INTO public.contract_signature_jobs(student_email,evaluation_id) VALUES(lower(NEW.student_email),NEW.id)
 ON CONFLICT(evaluation_id) DO NOTHING;
 RETURN NEW;
END;
$queue$;
DROP TRIGGER IF EXISTS queue_initial_contract_signature ON public.student_evaluations;
CREATE TRIGGER queue_initial_contract_signature AFTER INSERT OR UPDATE OF source,questionnaire_data,answers,score_total,
 recommended_hours,pdf_storage_path,pdf_sha256,pdf_ready_at ON public.student_evaluations
FOR EACH ROW EXECUTE FUNCTION public.queue_initial_contract_signature();

REVOKE ALL ON FUNCTION public.initial_evaluation_contract_ready(jsonb),public.student_contract_booking_status(text,boolean),
 public.queue_initial_contract_signature() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.initial_evaluation_contract_ready(jsonb),public.student_contract_booking_status(text,boolean) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
