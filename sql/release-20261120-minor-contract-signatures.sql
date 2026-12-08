-- Independent pupil and representative signatures for an existing immutable contract.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.minor_contract_signature_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 contract_id uuid NOT NULL UNIQUE REFERENCES public.student_contracts(id),
 student_email text NOT NULL,
 representative_email text NOT NULL CHECK (representative_email<>student_email),
 document_sha256 text NOT NULL CHECK (document_sha256~'^[a-f0-9]{64}$'),
 pupil_signed_at timestamptz NOT NULL,
 pupil_evidence jsonb NOT NULL,
 expires_at timestamptz NOT NULL CHECK (expires_at>pupil_signed_at),
 completed_at timestamptz CHECK (completed_at>=pupil_signed_at AND completed_at<=expires_at),
 email_sent_at timestamptz,
 email_locked_at timestamptz,
 email_first_attempt_at timestamptz,
 email_attempts integer NOT NULL DEFAULT 0 CHECK (email_attempts BETWEEN 0 AND 6),
 next_email_attempt_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS minor_contract_signature_email_queue
 ON public.minor_contract_signature_requests(next_email_attempt_at,id)
 WHERE completed_at IS NULL AND email_sent_at IS NULL;
ALTER TABLE public.minor_contract_signature_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.minor_contract_signature_requests FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON TABLE public.minor_contract_signature_requests TO service_role;

CREATE OR REPLACE FUNCTION public.record_minor_pupil_signature(p_contract_id uuid,p_email text,p_evidence jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $pupil$
DECLARE
 c public.student_contracts%ROWTYPE;
 e public.student_evaluations%ROWTYPE;
 invitation public.minor_contract_signature_requests%ROWTYPE;
 pupil_email text:=lower(btrim(p_email));
 parent_email text;
 pupil_name text;
 pupil_time timestamptz;
 current_paris_date date:=(statement_timestamp() AT TIME ZONE 'Europe/Paris')::date;
BEGIN
 SELECT * INTO c FROM public.student_contracts WHERE id=p_contract_id AND lower(student_email)=pupil_email FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CONTRACT_NOT_FOUND'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.users u WHERE lower(u.email)=pupil_email AND u.account_deleted_at IS NULL)
 THEN RAISE EXCEPTION 'ACCOUNT_DISABLED'; END IF;
 IF c.contract_data#>>'{student,is_minor}' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'MINOR_SIGNATURE_NOT_REQUIRED'; END IF;
 IF c.status IS DISTINCT FROM 'available' OR c.evaluation_id IS NULL OR nullif(c.storage_path,'') IS NULL
  OR coalesce(c.pdf_sha256,'') !~ '^[a-f0-9]{64}$' OR c.school_signed_at IS NOT NULL
  OR c.contract_data#>>'{document,signature_channel}'='verified_copy'
  OR c.contract_data#>>'{document,internal_funding_draft}'='true'
  OR p_evidence->>'original_pdf_sha256' IS DISTINCT FROM c.pdf_sha256 THEN RAISE EXCEPTION 'CONTRACT_CHANGED'; END IF;
 IF EXISTS(SELECT 1 FROM public.student_contract_decisions WHERE contract_id=c.id) THEN RAISE EXCEPTION 'ALREADY_DECIDED'; END IF;

 parent_email:=lower(btrim(c.contract_data#>>'{student,parent_email}'));
 IF parent_email IS NULL OR parent_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' OR parent_email=pupil_email
  OR nullif(btrim(c.contract_data#>>'{student,legal_representative}'),'') IS NULL THEN RAISE EXCEPTION 'LEGAL_REPRESENTATIVE_REQUIRED'; END IF;

 SELECT * INTO e FROM public.student_evaluations WHERE lower(student_email)=pupil_email
  ORDER BY evaluated_at DESC,created_at DESC LIMIT 1;
 IF NOT FOUND OR e.id IS DISTINCT FROM c.evaluation_id OR e.evaluated_at>current_paris_date THEN RAISE EXCEPTION 'EVALUATION_CHANGED'; END IF;
 IF public.contract_document_from_digital_assessment(c.contract_data)
  AND NOT coalesce(public.contract_initial_evaluation_ready(c.contract_data,to_jsonb(e)),false)
 THEN RAISE EXCEPTION 'VALIDATED_EVALUATION_REQUIRED'; END IF;

 pupil_name:=btrim(concat_ws(' ',c.contract_data#>>'{student,first_name}',c.contract_data#>>'{student,last_name}'));
 pupil_time:=(p_evidence->>'decided_at')::timestamptz;
 IF p_evidence->>'signer_role' IS DISTINCT FROM 'student' OR pupil_name='' OR p_evidence->>'full_name' IS DISTINCT FROM pupil_name
  OR (p_evidence ? 'account_email' AND lower(btrim(p_evidence->>'account_email')) IS DISTINCT FROM pupil_email)
  OR pupil_time IS NULL OR pupil_time NOT BETWEEN statement_timestamp()-interval '10 minutes' AND statement_timestamp()+interval '5 minutes'
  OR (pupil_time AT TIME ZONE 'Europe/Paris')::date IS DISTINCT FROM current_paris_date
  OR p_evidence->>'approval_text' IS DISTINCT FROM 'Lue et approuvée le '||to_char(current_paris_date,'DD/MM/YYYY')
 THEN RAISE EXCEPTION 'APPROVAL_TEXT_MISMATCH'; END IF;

 SELECT * INTO invitation FROM public.minor_contract_signature_requests WHERE contract_id=c.id FOR UPDATE;
 IF FOUND THEN
  IF invitation.student_email IS DISTINCT FROM pupil_email OR invitation.representative_email IS DISTINCT FROM parent_email
   OR invitation.document_sha256 IS DISTINCT FROM c.pdf_sha256 OR invitation.completed_at IS NOT NULL
  THEN RAISE EXCEPTION 'CONTRACT_CHANGED'; END IF;
  IF invitation.expires_at<=statement_timestamp() THEN
   -- An expired invitation can be requested again without changing the stored pupil signature.
   UPDATE public.minor_contract_signature_requests SET expires_at=statement_timestamp()+interval '7 days',
    email_sent_at=NULL,email_locked_at=NULL,email_first_attempt_at=NULL,email_attempts=0,next_email_attempt_at=statement_timestamp()
   WHERE id=invitation.id RETURNING * INTO invitation;
  END IF;
 ELSE
  INSERT INTO public.minor_contract_signature_requests(contract_id,student_email,representative_email,document_sha256,
   pupil_signed_at,pupil_evidence,expires_at)
  VALUES(c.id,pupil_email,parent_email,c.pdf_sha256,pupil_time,p_evidence,statement_timestamp()+interval '7 days')
  RETURNING * INTO invitation;
 END IF;
 RETURN to_jsonb(invitation);
END;
$pupil$;

CREATE OR REPLACE FUNCTION public.finish_minor_contract_signature(p_request_id uuid,p_record jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $representative$
DECLARE
 c public.student_contracts%ROWTYPE;
 d public.student_contract_decisions%ROWTYPE;
 invitation public.minor_contract_signature_requests%ROWTYPE;
 contract_id_for_lock uuid;
 representative_name text;
 representative_time timestamptz;
 current_paris_date date:=(statement_timestamp() AT TIME ZONE 'Europe/Paris')::date;
 signature_result jsonb;
BEGIN
 SELECT contract_id INTO contract_id_for_lock FROM public.minor_contract_signature_requests WHERE id=p_request_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'MINOR_SIGNATURE_REQUEST_NOT_FOUND'; END IF;
 -- Take locks in the same order as pupil staging and the existing signature recorder.
 SELECT * INTO c FROM public.student_contracts WHERE id=contract_id_for_lock FOR UPDATE;
 SELECT * INTO invitation FROM public.minor_contract_signature_requests WHERE id=p_request_id FOR UPDATE;
 IF c.id IS NULL OR lower(c.student_email) IS DISTINCT FROM invitation.student_email
  OR c.contract_data#>>'{student,is_minor}' IS DISTINCT FROM 'true'
  OR lower(btrim(c.contract_data#>>'{student,parent_email}')) IS DISTINCT FROM invitation.representative_email
  OR c.pdf_sha256 IS DISTINCT FROM invitation.document_sha256 THEN RAISE EXCEPTION 'CONTRACT_CHANGED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.users u WHERE lower(u.email)=invitation.student_email AND u.account_deleted_at IS NULL)
 THEN RAISE EXCEPTION 'ACCOUNT_DISABLED'; END IF;

 IF invitation.completed_at IS NOT NULL THEN
  SELECT * INTO d FROM public.student_contract_decisions WHERE contract_id=c.id AND decision='accepted';
  IF NOT FOUND THEN RAISE EXCEPTION 'CONTRACT_CHANGED'; END IF;
  RETURN jsonb_build_object('ok',true,'duplicate',true,'decision',d.decision,'decided_at',d.decided_at,
   'completed_at',invitation.completed_at,
   'fully_signed',public.school_contract_has_documented_approval(c),
   'awaiting_school_signature',NOT public.school_contract_has_documented_approval(c),
   'school_signed_at',c.school_signed_at,'school_signature_method',c.school_signature_evidence->>'signature_method');
 END IF;
 IF invitation.expires_at<=statement_timestamp() THEN RAISE EXCEPTION 'MINOR_SIGNATURE_REQUEST_EXPIRED'; END IF;
 IF c.status IS DISTINCT FROM 'available' OR c.school_signed_at IS NOT NULL OR nullif(c.storage_path,'') IS NULL
  OR c.contract_data#>>'{document,signature_channel}'='verified_copy'
  OR c.contract_data#>>'{document,internal_funding_draft}'='true' THEN RAISE EXCEPTION 'CONTRACT_CHANGED'; END IF;

 representative_name:=btrim(c.contract_data#>>'{student,legal_representative}');
 representative_time:=(p_record->>'decided_at')::timestamptz;
 IF p_record->>'decision' IS DISTINCT FROM 'accepted' OR p_record->>'pdf_sha256' IS DISTINCT FROM invitation.document_sha256
  OR p_record->>'signed_pdf_sha256'=invitation.document_sha256 OR p_record->>'signed_pdf_path'=c.storage_path
  OR p_record->>'full_name' IS DISTINCT FROM invitation.pupil_evidence->>'full_name'
  OR p_record->>'approval_text' IS DISTINCT FROM invitation.pupil_evidence->>'approval_text'
  OR (p_record#>>'{evidence,pupil_signed_at}')::timestamptz IS DISTINCT FROM invitation.pupil_signed_at
  OR representative_name IS NULL OR representative_name='' OR p_record->>'representative_full_name' IS DISTINCT FROM representative_name
  OR p_record->>'representative_confirmed' IS DISTINCT FROM 'true'
  OR lower(btrim(p_record#>>'{evidence,representative_email}')) IS DISTINCT FROM invitation.representative_email
  OR (p_record#>>'{evidence,representative_signed_at}')::timestamptz IS DISTINCT FROM representative_time
  OR representative_time IS NULL OR representative_time<invitation.pupil_signed_at OR representative_time>invitation.expires_at
  OR representative_time NOT BETWEEN statement_timestamp()-interval '10 minutes' AND statement_timestamp()+interval '5 minutes'
  OR (representative_time AT TIME ZONE 'Europe/Paris')::date IS DISTINCT FROM current_paris_date
  OR p_record->>'representative_approval_text' IS DISTINCT FROM 'Lue et approuvée le '||to_char(current_paris_date,'DD/MM/YYYY')
 THEN RAISE EXCEPTION 'MINOR_SIGNATURE_EVIDENCE_MISMATCH'; END IF;

 p_record:=jsonb_set(p_record,'{evidence,pupil_evidence}',invitation.pupil_evidence,true);
 -- The canonical recorder only accepts a staged signature in the transaction
 -- that consumes the invitation. Both changes roll back if any check fails.
 UPDATE public.minor_contract_signature_requests SET completed_at=representative_time WHERE id=invitation.id;
 IF jsonb_typeof(p_record->'school_approval')='object' THEN
  signature_result:=public.record_student_contract_signature_with_delegated_approval(c.id,invitation.student_email,p_record);
 ELSE
  signature_result:=public.record_student_contract_signature(c.id,invitation.student_email,p_record)
   ||jsonb_build_object('fully_signed',false,'awaiting_school_signature',true);
 END IF;
 RETURN signature_result||jsonb_build_object('completed_at',representative_time);
END;
$representative$;

DO $extend_recorder$
DECLARE
 definition text:=pg_get_functiondef(to_regprocedure('public.record_verified_pupil_contract_signature(uuid,text,jsonb)'));
 declaration text:='v_phrase text; v_minor boolean;';
 staged_declaration text:='v_phrase text; v_minor boolean; v_pupil_phrase text; v_invitation public.minor_contract_signature_requests%ROWTYPE;';
 accepted text:=$before$IF p_record->>'approval_text' IS DISTINCT FROM v_phrase OR (p_record->>'decided_at')::timestamptz AT TIME ZONE 'Europe/Paris' < v_today$before$;
 staged_acceptance text:=$after$v_pupil_phrase:=v_phrase;
  IF v_minor THEN
   SELECT * INTO v_invitation FROM public.minor_contract_signature_requests WHERE contract_id=c.id;
   IF FOUND THEN
    IF v_invitation.completed_at IS NULL OR v_invitation.document_sha256 IS DISTINCT FROM c.pdf_sha256
     OR v_invitation.completed_at IS DISTINCT FROM (p_record->>'decided_at')::timestamptz
     OR p_record#>'{evidence,pupil_evidence}' IS DISTINCT FROM v_invitation.pupil_evidence
    THEN RAISE EXCEPTION 'MINOR_SEPARATE_SIGNATURE_REQUIRED'; END IF;
    v_pupil_phrase:=v_invitation.pupil_evidence->>'approval_text';
   END IF;
  END IF;
  IF p_record->>'approval_text' IS DISTINCT FROM v_pupil_phrase OR (p_record->>'decided_at')::timestamptz AT TIME ZONE 'Europe/Paris' < v_today$after$;
BEGIN
 IF definition IS NOT NULL AND strpos(definition,'MINOR_SEPARATE_SIGNATURE_REQUIRED')>0 THEN RETURN; END IF;
 IF definition IS NULL OR to_regprocedure('public.contract_initial_evaluation_ready(jsonb,jsonb)') IS NULL
  OR length(definition)-length(replace(definition,declaration,''))<>length(declaration)
  OR length(definition)-length(replace(definition,accepted,''))<>length(accepted)
 THEN RAISE EXCEPTION 'MINOR_SIGNATURE_BASELINE_CHANGED'; END IF;
 EXECUTE replace(replace(definition,declaration,staged_declaration),accepted,staged_acceptance);
END;
$extend_recorder$;

CREATE OR REPLACE FUNCTION public.claim_minor_signature_emails(p_limit integer,p_request_id uuid DEFAULT NULL)
RETURNS SETOF public.minor_contract_signature_requests LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $claim$
BEGIN
 RETURN QUERY WITH due AS (
  SELECT r.id FROM public.minor_contract_signature_requests r
  JOIN public.student_contracts c ON c.id=r.contract_id AND lower(c.student_email)=r.student_email
   AND c.pdf_sha256=r.document_sha256 AND c.status='available'
   AND lower(btrim(c.contract_data#>>'{student,parent_email}'))=r.representative_email
  JOIN public.users u ON lower(u.email)=r.student_email AND u.account_deleted_at IS NULL
  WHERE r.completed_at IS NULL AND r.expires_at>statement_timestamp() AND r.email_sent_at IS NULL
   AND r.email_attempts<6 AND r.next_email_attempt_at<=statement_timestamp()
   AND (r.email_first_attempt_at IS NULL OR r.email_first_attempt_at>statement_timestamp()-interval '23 hours')
   AND (p_request_id IS NULL OR r.id=p_request_id)
   AND (r.email_locked_at IS NULL OR r.email_locked_at<statement_timestamp()-interval '10 minutes')
   AND NOT EXISTS(SELECT 1 FROM public.student_contract_decisions d WHERE d.contract_id=c.id)
  ORDER BY r.next_email_attempt_at,r.id FOR UPDATE OF r SKIP LOCKED LIMIT greatest(1,least(coalesce(p_limit,20),50))
 ) UPDATE public.minor_contract_signature_requests r SET email_locked_at=clock_timestamp(),email_attempts=r.email_attempts+1,
  email_first_attempt_at=coalesce(r.email_first_attempt_at,statement_timestamp())
 FROM due WHERE r.id=due.id RETURNING r.*;
END;
$claim$;

CREATE OR REPLACE FUNCTION public.finish_minor_signature_email(p_request_id uuid,p_locked_at timestamptz,p_sent boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $finish$
BEGIN
 IF p_sent IS NULL THEN RETURN false; END IF;
 UPDATE public.minor_contract_signature_requests SET email_locked_at=NULL,
  email_sent_at=CASE WHEN p_sent THEN clock_timestamp() ELSE NULL END,
  next_email_attempt_at=clock_timestamp()+make_interval(mins=>least(60, 5*email_attempts))
 WHERE id=p_request_id AND email_locked_at=p_locked_at AND email_sent_at IS NULL;
 RETURN FOUND;
END;
$finish$;

REVOKE ALL ON FUNCTION public.record_minor_pupil_signature(uuid,text,jsonb),public.finish_minor_contract_signature(uuid,jsonb),
 public.claim_minor_signature_emails(integer,uuid),public.finish_minor_signature_email(uuid,timestamptz,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_minor_pupil_signature(uuid,text,jsonb),public.finish_minor_contract_signature(uuid,jsonb),
 public.claim_minor_signature_emails(integer,uuid),public.finish_minor_signature_email(uuid,timestamptz,boolean) TO service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
