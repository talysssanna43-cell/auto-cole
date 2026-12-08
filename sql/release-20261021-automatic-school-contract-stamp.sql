-- Owner-authorized school stamp. Local preparation only: no existing signature is changed.
-- Requires release-20261014-contract-signature-workflow.sql.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $prerequisite$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.school_contract_settings WHERE id='main') THEN
  RAISE EXCEPTION 'SCHOOL_CONTRACT_SETTINGS_REQUIRED';
 END IF;
END;
$prerequisite$;

-- Preserve any later explicit policy decision, including a disabled policy.
UPDATE public.school_contract_settings
SET settings=jsonb_set(settings,'{automatic_school_stamp}',jsonb_build_object(
 'enabled',true,'mode','automatic_school_stamp','stamp_id','breteuil-owner-stamp-20261021-v1',
 'stamp_sha256','2dad3f9f03810b6ceca22931ffa812c30cf303cea1380f71169c91c6f4c7ab74',
 'authorized_at','2026-10-21T00:00:00+02:00','authorization_reference','owner-request-20261021'),true),updated_at=now()
WHERE id='main' AND NOT settings ? 'automatic_school_stamp';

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
  'school_signature_method','automatic_school_stamp','fully_signed',true);
END;
$automatic_stamp$;
REVOKE ALL ON FUNCTION public.record_student_contract_signature_with_school_stamp(uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_student_contract_signature_with_school_stamp(uuid,text,jsonb) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
