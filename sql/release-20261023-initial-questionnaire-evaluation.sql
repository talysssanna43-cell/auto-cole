-- The pupil's submitted questionnaire is the initial evaluation. No teacher is
-- impersonated and no existing evaluation, signed contract or balance is replaced.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.student_evaluations
 ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'teacher_assessment',
 ADD COLUMN IF NOT EXISTS questionnaire_data jsonb,
 ADD COLUMN IF NOT EXISTS questionnaire_source_reference text,
 ADD COLUMN IF NOT EXISTS pdf_storage_path text,
 ADD COLUMN IF NOT EXISTS pdf_sha256 text,
 ADD COLUMN IF NOT EXISTS pdf_ready_at timestamptz,
 ALTER COLUMN evaluator_name DROP NOT NULL,
 ALTER COLUMN authorization_number DROP NOT NULL,
 ALTER COLUMN authorization_date DROP NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_student_initial_questionnaire_reference
 ON public.student_evaluations(questionnaire_source_reference) WHERE questionnaire_source_reference IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_student_initial_questionnaire_email
 ON public.student_evaluations(lower(student_email)) WHERE source='student_questionnaire';

INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 VALUES('student-initial-evaluations','student-initial-evaluations',false,20971520,ARRAY['application/pdf'])
 ON CONFLICT(id) DO NOTHING;

-- A previous bucket with public access is an unsafe prerequisite: do not hide
-- the mismatch or alter unrelated bucket settings during this installation.
DO $private_bucket$
BEGIN
 PERFORM 1 FROM storage.buckets WHERE id='student-initial-evaluations' AND public IS FALSE FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'INITIAL_EVALUATION_PRIVATE_BUCKET_REQUIRED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='storage.objects'::regclass AND relrowsecurity) THEN
  RAISE EXCEPTION 'INITIAL_EVALUATION_STORAGE_RLS_REQUIRED';
 END IF;
END;
$private_bucket$;

-- Existing project-wide upload policies must not permit a browser to create,
-- list or change another pupil's initial-evaluation PDF. The backend service
-- role keeps its existing Storage access; all other buckets retain their rules.
DROP POLICY IF EXISTS student_initial_evaluations_private_browser ON storage.objects;
CREATE POLICY student_initial_evaluations_private_browser ON storage.objects AS RESTRICTIVE FOR ALL TO anon,authenticated
 USING(bucket_id<>'student-initial-evaluations') WITH CHECK(bucket_id<>'student-initial-evaluations');

CREATE OR REPLACE FUNCTION public.complete_student_initial_questionnaire(p_email text,p_record jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $questionnaire$
DECLARE
 v_email text:=lower(btrim(p_email)); v_user public.users%rowtype; v_existing public.student_evaluations%rowtype;
 v_ticket public.support_tickets%rowtype; v_snapshot jsonb:=p_record->'questionnaire_data';
 v_answers jsonb:=v_snapshot->'answers'; v_estimate jsonb:=v_snapshot->'estimate'; v_details jsonb:=v_snapshot->'details';
 v_score integer:=0; v_min integer; v_max integer; v_offset integer; v_expected_ranges jsonb;
 v_key text; v_choices jsonb; v_item jsonb; v_detail_score integer; v_submitted timestamptz; v_id uuid; v_path text; v_pdf_date timestamptz;
 v_options jsonb:='{"experience":["never","private","school","other"],"previousLessons":["none","one-to-five","six-to-nineteen","twenty-plus"],"previousExam":["never","yes"],"otherPermit":["none","am","motorcycle","other"],"code":["obtained","preparing","not-started"],"transmission":["manual","auto","undecided"],"vehicleControls":["yes","a-little","no"],"roadExperience":["regular","occasional","none"],"confidence":["comfortable","some-concern","very-concerned","unsure"],"goal":["work","studies","daily-life","other"],"availability":["weekday","evening","weekend","variable"],"passengerExperience":["frequent","occasional","rare"],"learningInterest":["high","moderate","unsure"],"learningFeeling":["pleased","mixed","concerned","unsure"],"setbackReaction":["ask-and-retry","need-a-break","unsure"],"learningConfidence":["confident","need-support","unsure"],"safetyKnowledge":["some","none","unsure"],"selfAssessment":["beginner","some-experience","experienced","unsure"]}'::jsonb;
BEGIN
 IF v_email IS NULL OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN RAISE EXCEPTION 'INVALID_STUDENT'; END IF;
 SELECT * INTO v_user FROM public.users WHERE lower(email)=v_email FOR UPDATE;
 IF NOT FOUND OR coalesce(v_user.is_admin,false) OR coalesce(v_user.is_moniteur,false) THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND'; END IF;
 -- Locking the pupil makes retries and simultaneous browser tabs idempotent.
 SELECT * INTO v_existing FROM public.student_evaluations WHERE lower(student_email)=v_email
 ORDER BY evaluated_at DESC,created_at DESC LIMIT 1;
 IF FOUND THEN RETURN to_jsonb(v_existing); END IF;
 IF p_record->>'source' IS DISTINCT FROM 'student_questionnaire'
  OR v_snapshot->>'version' IS DISTINCT FROM 'breteuil-initial-questionnaire-v1'
  OR v_snapshot->>'rubric_version' IS DISTINCT FROM 'breteuil-declaratif-v1'
  OR v_estimate->>'version' IS DISTINCT FROM 'breteuil-declaratif-v1'
  OR v_estimate->>'provisional' IS DISTINCT FROM 'false'
  OR v_estimate->>'lesson_duration_minutes' IS DISTINCT FROM '45'
  OR jsonb_typeof(v_answers) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'INVALID_QUESTIONNAIRE'; END IF;
 FOR v_key,v_choices IN SELECT key,value FROM jsonb_each(v_options) LOOP
  IF jsonb_typeof(v_answers->v_key) IS DISTINCT FROM 'string'
   OR NOT(v_choices ? (v_answers->>v_key)) THEN RAISE EXCEPTION 'INVALID_ANSWERS'; END IF;
 END LOOP;
 IF length(coalesce(v_answers->>'note',''))>500 THEN RAISE EXCEPTION 'INVALID_ANSWERS'; END IF;
 IF v_answers->>'otherPermit' IN ('am','motorcycle') THEN v_score:=v_score+2; END IF;
 IF v_answers->>'experience'<>'never' THEN v_score:=v_score+CASE WHEN v_answers->>'previousLessons'='twenty-plus' THEN 2 ELSE 1 END; END IF;
 IF v_answers->>'experience'='school' THEN v_score:=v_score+2; END IF;
 IF v_answers->>'vehicleControls'='yes' THEN v_score:=v_score+1; END IF;
 v_score:=v_score+CASE v_answers->>'learningInterest' WHEN 'high' THEN 2 WHEN 'moderate' THEN -2 ELSE 0 END;
 v_score:=v_score+CASE v_answers->>'learningFeeling' WHEN 'pleased' THEN 1 WHEN 'concerned' THEN -1 ELSE 0 END;
 v_score:=v_score+CASE v_answers->>'confidence' WHEN 'comfortable' THEN 1 WHEN 'very-concerned' THEN -1 ELSE 0 END;
 IF v_score>=11 THEN v_min:=20;v_max:=20;
 ELSIF v_score>=9 THEN v_min:=21;v_max:=23;
 ELSIF v_score>=5 THEN v_min:=24;v_max:=27;
 ELSIF v_score>=0 THEN v_min:=28;v_max:=30;
 ELSIF v_score>=-5 THEN v_min:=31;v_max:=35;
 ELSE v_min:=40;v_max:=40; END IF;
 v_expected_ranges:='{}'::jsonb;
 IF v_answers->>'transmission' IN ('manual','undecided') THEN v_expected_ranges:=v_expected_ranges||jsonb_build_object('manual',jsonb_build_object('minHours',v_min,'maxHours',v_max,'minLessons',ceil(v_min*60.0/45)::integer,'maxLessons',ceil(v_max*60.0/45)::integer)); END IF;
 IF v_answers->>'transmission' IN ('auto','undecided') THEN v_expected_ranges:=v_expected_ranges||jsonb_build_object('auto',jsonb_build_object('minHours',v_min-7,'maxHours',v_max-7,'minLessons',ceil((v_min-7)*60.0/45)::integer,'maxLessons',ceil((v_max-7)*60.0/45)::integer)); END IF;
 IF v_estimate->>'score' IS DISTINCT FROM v_score::text OR p_record->>'score_total' IS DISTINCT FROM v_score::text
  OR v_estimate->>'transmission' IS DISTINCT FROM v_answers->>'transmission'
  OR v_estimate->'ranges' IS DISTINCT FROM v_expected_ranges THEN RAISE EXCEPTION 'EVALUATION_SCORE_MISMATCH'; END IF;
 IF jsonb_typeof(v_details) IS DISTINCT FROM 'array' OR jsonb_array_length(v_details)<>18
  OR p_record->'answers' IS DISTINCT FROM v_details
  OR (SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(v_details)x)<>18
  OR (SELECT sum((x->>'score')::integer) FROM jsonb_array_elements(v_details)x)<>v_score THEN RAISE EXCEPTION 'INVALID_QUESTIONNAIRE_DETAILS'; END IF;
 FOR v_item IN SELECT value FROM jsonb_array_elements(v_details) LOOP
  IF NOT v_options ? (v_item->>'id') OR v_item->>'response_code' IS DISTINCT FROM v_answers->>(v_item->>'id')
   OR coalesce(v_item->>'question','')='' OR coalesce(v_item->>'response','')='' OR coalesce(v_item->>'scoring_rule','')='' THEN RAISE EXCEPTION 'INVALID_QUESTIONNAIRE_DETAILS'; END IF;
  -- Validate each coefficient, not only the sum: compensating edits to two
  -- question scores must not produce a plausible but incorrect PDF rubric.
  v_detail_score:=CASE v_item->>'id'
   WHEN 'experience' THEN CASE WHEN v_answers->>'experience'='never' THEN 0 WHEN v_answers->>'experience'='school' THEN 3 ELSE 1 END
   WHEN 'previousLessons' THEN CASE WHEN v_answers->>'experience'<>'never' AND v_answers->>'previousLessons'='twenty-plus' THEN 1 ELSE 0 END
   WHEN 'otherPermit' THEN CASE WHEN v_answers->>'otherPermit' IN ('am','motorcycle') THEN 2 ELSE 0 END
   WHEN 'vehicleControls' THEN CASE WHEN v_answers->>'vehicleControls'='yes' THEN 1 ELSE 0 END
   WHEN 'confidence' THEN CASE v_answers->>'confidence' WHEN 'comfortable' THEN 1 WHEN 'very-concerned' THEN -1 ELSE 0 END
   WHEN 'learningInterest' THEN CASE v_answers->>'learningInterest' WHEN 'high' THEN 2 WHEN 'moderate' THEN -2 ELSE 0 END
   WHEN 'learningFeeling' THEN CASE v_answers->>'learningFeeling' WHEN 'pleased' THEN 1 WHEN 'concerned' THEN -1 ELSE 0 END
   ELSE 0 END;
  IF v_item->>'score' IS DISTINCT FROM v_detail_score::text THEN RAISE EXCEPTION 'INVALID_QUESTIONNAIRE_DETAILS'; END IF;
 END LOOP;
 v_submitted:=(v_snapshot->>'submitted_at')::timestamptz;
 IF v_submitted IS NULL OR v_submitted>now()+interval '5 minutes' THEN RAISE EXCEPTION 'INVALID_SUBMISSION_DATE'; END IF;
 SELECT * INTO v_ticket FROM public.support_tickets WHERE source_reference='evaluation-depart:'||v_email AND lower(user_email)=v_email FOR UPDATE;
 IF FOUND THEN
  IF v_ticket.metadata->'evaluation_answers' IS DISTINCT FROM v_answers OR v_ticket.created_at IS DISTINCT FROM v_submitted THEN RAISE EXCEPTION 'QUESTIONNAIRE_CHANGED'; END IF;
 ELSIF v_submitted<now()-interval '10 minutes' THEN RAISE EXCEPTION 'INVALID_SUBMISSION_DATE'; END IF;
 v_id:=(p_record->>'id')::uuid; v_path:=p_record->>'pdf_storage_path'; v_pdf_date:=(p_record->>'pdf_ready_at')::timestamptz;
 IF v_id IS NULL OR v_path IS DISTINCT FROM 'students/'||substr(encode(sha256(convert_to(v_email,'UTF8')),'hex'),1,24)||'/'||v_id::text||'.pdf'
  OR p_record->>'pdf_sha256' !~ '^[0-9a-f]{64}$' OR coalesce(p_record->>'pdf_sha256','')=''
  OR v_pdf_date IS NULL OR v_pdf_date<v_submitted OR v_pdf_date>now()+interval '5 minutes'
  OR v_pdf_date<now()-interval '10 minutes' THEN RAISE EXCEPTION 'EVALUATION_PDF_REQUIRED'; END IF;
 -- PDF bytes were generated, hashed and uploaded by the service before this
 -- atomic insert. The AFTER INSERT contract trigger can now see a ready sheet.
 INSERT INTO public.student_evaluations(id,student_email,evaluated_at,evaluator_name,method,transmission,authorization_number,authorization_date,
  answers,score_total,score_max,recommended_hours,notes,created_by,source,questionnaire_data,questionnaire_source_reference,pdf_storage_path,pdf_sha256,pdf_ready_at)
 VALUES(v_id,v_email,(v_submitted AT TIME ZONE 'Europe/Paris')::date,NULL,'Questionnaire initial en ligne',
  CASE WHEN v_answers->>'transmission'='auto' THEN 'automatic' ELSE 'manual' END,NULL,NULL,v_details,v_score,11,
  CASE WHEN v_answers->>'transmission'='auto' THEN v_max-7 ELSE v_max END,coalesce(v_answers->>'note',''),'student:'||v_user.id::text,
  'student_questionnaire',v_snapshot,'evaluation-depart:'||v_email,v_path,p_record->>'pdf_sha256',v_pdf_date)
 RETURNING * INTO v_existing;
 IF v_ticket.id IS NULL THEN
  INSERT INTO public.support_tickets(user_email,user_name,category,subject,message,source_reference,metadata,status,created_at)
  VALUES(v_email,btrim(concat_ws(' ',v_user.prenom,v_user.nom)),'other','Évaluation initiale transmise',
   'Évaluation initiale complétée par l’élève. Le PDF reprend ses réponses et le barème ; aucune nouvelle saisie par l’administration n’est nécessaire.',
   'evaluation-depart:'||v_email,jsonb_build_object('kind','initial_evaluation_questionnaire','version',3,'evaluation_answers',v_answers,'initial_estimate',v_estimate,'evaluation_id',v_id),'resolved',v_submitted);
 END IF;
 RETURN to_jsonb(v_existing);
END;
$questionnaire$;
REVOKE ALL ON FUNCTION public.complete_student_initial_questionnaire(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.complete_student_initial_questionnaire(text,jsonb) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
