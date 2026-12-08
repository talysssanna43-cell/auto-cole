-- Add a separately authorized school countersignature for eligible online contracts.
-- Apply after the 14 November signature and intake compatibility migrations.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.school_contract_advance_approvals (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    contract_id uuid NOT NULL UNIQUE REFERENCES public.student_contracts(id) ON DELETE CASCADE,
    pdf_sha256 text NOT NULL CHECK (pdf_sha256 ~ '^[a-f0-9]{64}$'),
    stamp_id text NOT NULL,
    stamp_sha256 text NOT NULL CHECK (stamp_sha256 ~ '^[a-f0-9]{64}$'),
    approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    approver_email text NOT NULL,
    approver_user_id text NOT NULL,
    approver_name text NOT NULL,
    authorization_text text NOT NULL
);

CREATE TABLE public.school_contract_automatic_approval_policies (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    template_version text NOT NULL,
    stamp_id text NOT NULL,
    stamp_sha256 text NOT NULL CHECK (stamp_sha256 ~ '^[a-f0-9]{64}$'),
    approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    approver_email text NOT NULL,
    approver_user_id text NOT NULL,
    approver_name text NOT NULL,
    authorization_text text NOT NULL,
    revoked_at timestamptz,
    revoked_by text
);
CREATE UNIQUE INDEX school_contract_one_active_approval_policy
ON public.school_contract_automatic_approval_policies ((true)) WHERE revoked_at IS NULL;

ALTER TABLE public.school_contract_advance_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_contract_automatic_approval_policies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.school_contract_advance_approvals, public.school_contract_automatic_approval_policies
FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.school_contract_automatic_approval_policies TO service_role;

CREATE FUNCTION public.school_contract_approval_name(p_name text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $name$
 SELECT lower(regexp_replace(btrim(coalesce(p_name,'')), '[[:space:]]+', ' ', 'g'));
$name$;

CREATE FUNCTION public.school_contract_approval_actor(p_actor_email text,p_operator_name text)
RETURNS public.users LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $actor$
DECLARE v_actor public.users%rowtype;
BEGIN
 SELECT * INTO v_actor FROM public.users
 WHERE lower(email)=lower(btrim(p_actor_email)) AND is_admin IS TRUE
   AND nullif(btrim(prenom),'') IS NOT NULL AND nullif(btrim(nom),'') IS NOT NULL
   AND public.school_contract_approval_name(p_operator_name) IN (
     public.school_contract_approval_name(concat_ws(' ',prenom,nom)),
     public.school_contract_approval_name(concat_ws(' ',nom,prenom)));
 IF NOT FOUND THEN RAISE EXCEPTION 'SCHOOL_APPROVER_NOT_AUTHORIZED'; END IF;
 RETURN v_actor;
END;
$actor$;

CREATE FUNCTION public.school_contract_eligible_for_automatic_approval(c public.student_contracts)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $eligible$
 SELECT coalesce(c.status='available' AND c.evaluation_id IS NOT NULL AND c.issued_at IS NOT NULL
   AND c.storage_path IS NOT NULL AND c.pdf_sha256 ~ '^[a-f0-9]{64}$'
   AND public.contract_document_from_student_registration(c.contract_data)
   AND c.contract_data#>>'{document,signature_channel}'='online'
   AND c.contract_data#>'{document,internal_funding_draft}' IS DISTINCT FROM 'true'::jsonb
   AND c.contract_data#>>'{framework,conclusion_mode}'='distance'
   AND c.contract_data#>>'{framework,payer}'='student'
   AND c.contract_data#>>'{framework,purpose}' IN ('personal','professional')
   AND c.contract_data#>>'{document,advance_school_approval,template_version}'='2026-11-14-online-standard-v1'
   AND c.contract_data#>>'{document,advance_school_approval,stamp_id}'='breteuil-owner-stamp-20261114-v2'
   AND c.contract_data#>>'{document,advance_school_approval,stamp_sha256}'='cc332aa3be9b6fe6c36c44b9fd4e96bd0bb017038203a50d65bf1777339dd7ee',false);
$eligible$;

CREATE FUNCTION public.configure_school_contract_automatic_approval(
 p_actor_email text,p_enabled boolean,p_template_version text,p_stamp_id text,p_stamp_sha256 text,p_authorization_text text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $configure$
DECLARE
 v_settings public.school_contract_settings%rowtype;
 v_actor public.users%rowtype;
 v_policy public.school_contract_automatic_approval_policies%rowtype;
 v_authorization constant text := 'J’autorise la contresignature automatique des contrats en ligne de permis personnel et de formation professionnelle autofinancée qui utilisent cette version des modèles. Chaque contresignature est enregistrée après la signature de l’élève.';
BEGIN
 SELECT * INTO v_settings FROM public.school_contract_settings WHERE id='main' FOR UPDATE;
 IF NOT FOUND OR v_settings.verified_at IS NULL THEN RAISE EXCEPTION 'SCHOOL_APPROVAL_SETTINGS_NOT_VERIFIED'; END IF;
 v_actor:=public.school_contract_approval_actor(p_actor_email,v_settings.settings->>'operator_name');
 IF p_enabled IS NULL THEN RAISE EXCEPTION 'INVALID_SCHOOL_APPROVAL_CONFIGURATION'; END IF;
 SELECT * INTO v_policy FROM public.school_contract_automatic_approval_policies WHERE revoked_at IS NULL FOR UPDATE;
 IF NOT p_enabled THEN
  IF FOUND THEN UPDATE public.school_contract_automatic_approval_policies SET revoked_at=clock_timestamp(),revoked_by=lower(v_actor.email) WHERE id=v_policy.id; END IF;
  RETURN jsonb_build_object('enabled',false);
 END IF;
 IF p_authorization_text IS DISTINCT FROM v_authorization
  OR p_template_version IS DISTINCT FROM '2026-11-14-online-standard-v1'
  OR p_stamp_id IS DISTINCT FROM 'breteuil-owner-stamp-20261114-v2'
  OR p_stamp_sha256 IS DISTINCT FROM 'cc332aa3be9b6fe6c36c44b9fd4e96bd0bb017038203a50d65bf1777339dd7ee'
 THEN RAISE EXCEPTION 'INVALID_SCHOOL_APPROVAL_CONFIGURATION'; END IF;
 IF FOUND THEN
  IF v_policy.template_version=p_template_version AND v_policy.stamp_sha256=p_stamp_sha256 AND v_policy.approver_user_id=v_actor.id::text
   THEN RETURN to_jsonb(v_policy)||jsonb_build_object('enabled',true); END IF;
  RAISE EXCEPTION 'REVOKE_EXISTING_SCHOOL_APPROVAL_POLICY';
 END IF;
 INSERT INTO public.school_contract_automatic_approval_policies(template_version,stamp_id,stamp_sha256,approver_email,approver_user_id,approver_name,authorization_text)
 VALUES(p_template_version,p_stamp_id,p_stamp_sha256,lower(v_actor.email),v_actor.id::text,v_settings.settings->>'operator_name',v_authorization)
 RETURNING * INTO v_policy;
 RETURN to_jsonb(v_policy)||jsonb_build_object('enabled',true);
END;
$configure$;

CREATE FUNCTION public.approve_school_contract_in_advance(p_contract_id uuid,p_actor_email text,p_pdf_sha256 text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $approval$
DECLARE
 c public.student_contracts%rowtype;
 v_settings public.school_contract_settings%rowtype;
 v_actor public.users%rowtype;
 v_approval public.school_contract_advance_approvals%rowtype;
 v_authorization constant text := 'J’approuve ce contrat au nom de l’auto-école et autorise sa contresignature automatique après la signature de l’élève.';
BEGIN
 SELECT * INTO c FROM public.student_contracts WHERE id=p_contract_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CONTRACT_NOT_FOUND'; END IF;
 IF NOT public.school_contract_eligible_for_automatic_approval(c) THEN RAISE EXCEPTION 'SCHOOL_ADVANCE_APPROVAL_NOT_AVAILABLE'; END IF;
 SELECT * INTO v_settings FROM public.school_contract_settings WHERE id='main' FOR SHARE;
 IF NOT FOUND OR v_settings.verified_at IS NULL
  OR public.school_contract_approval_name(v_settings.settings->>'operator_name') IS DISTINCT FROM
     public.school_contract_approval_name(c.contract_data#>>'{school,operator_name}')
 THEN RAISE EXCEPTION 'SCHOOL_APPROVAL_SETTINGS_NOT_VERIFIED'; END IF;
 v_actor:=public.school_contract_approval_actor(p_actor_email,v_settings.settings->>'operator_name');
 IF p_pdf_sha256 IS DISTINCT FROM c.pdf_sha256 THEN RAISE EXCEPTION 'CONTRACT_CHANGED'; END IF;
 IF c.school_signed_at IS NOT NULL OR EXISTS (SELECT 1 FROM public.student_contract_decisions WHERE contract_id=c.id)
 THEN RAISE EXCEPTION 'ALREADY_DECIDED'; END IF;
 SELECT * INTO v_approval FROM public.school_contract_advance_approvals WHERE contract_id=c.id;
 IF FOUND THEN
  IF v_approval.approver_user_id=v_actor.id::text AND v_approval.pdf_sha256=c.pdf_sha256
   THEN RETURN to_jsonb(v_approval); END IF;
  RAISE EXCEPTION 'SCHOOL_ADVANCE_APPROVAL_ALREADY_EXISTS';
 END IF;
 INSERT INTO public.school_contract_advance_approvals(contract_id,pdf_sha256,stamp_id,stamp_sha256,approver_email,approver_user_id,approver_name,authorization_text)
 VALUES(c.id,c.pdf_sha256,c.contract_data#>>'{document,advance_school_approval,stamp_id}',
  c.contract_data#>>'{document,advance_school_approval,stamp_sha256}',lower(v_actor.email),v_actor.id::text,c.contract_data#>>'{school,operator_name}',v_authorization)
 RETURNING * INTO v_approval;
 RETURN to_jsonb(v_approval);
END;
$approval$;

CREATE FUNCTION public.resolve_school_contract_advance_approval(c public.student_contracts,p_lock boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $resolve$
DECLARE
 v_approval public.school_contract_advance_approvals%rowtype;
 v_policy public.school_contract_automatic_approval_policies%rowtype;
 v_settings public.school_contract_settings%rowtype;
BEGIN
 IF NOT public.school_contract_eligible_for_automatic_approval(c) THEN RETURN NULL; END IF;
 SELECT * INTO v_approval FROM public.school_contract_advance_approvals WHERE contract_id=c.id;
 IF FOUND THEN
  IF v_approval.pdf_sha256 IS DISTINCT FROM c.pdf_sha256 THEN RAISE EXCEPTION 'CONTRACT_CHANGED'; END IF;
  RETURN to_jsonb(v_approval)||jsonb_build_object('approval_scope','document');
 END IF;
 IF p_lock THEN
  SELECT * INTO v_settings FROM public.school_contract_settings WHERE id='main' FOR SHARE;
  SELECT * INTO v_policy FROM public.school_contract_automatic_approval_policies WHERE revoked_at IS NULL FOR SHARE;
 ELSE
  SELECT * INTO v_settings FROM public.school_contract_settings WHERE id='main';
  SELECT * INTO v_policy FROM public.school_contract_automatic_approval_policies WHERE revoked_at IS NULL;
 END IF;
 IF NOT FOUND OR v_policy.approved_at>c.issued_at
  OR v_settings.verified_at IS NULL
  OR public.school_contract_approval_name(v_policy.approver_name) IS DISTINCT FROM
     public.school_contract_approval_name(v_settings.settings->>'operator_name')
  OR v_policy.template_version IS DISTINCT FROM c.contract_data#>>'{document,advance_school_approval,template_version}'
  OR v_policy.stamp_id IS DISTINCT FROM c.contract_data#>>'{document,advance_school_approval,stamp_id}'
  OR v_policy.stamp_sha256 IS DISTINCT FROM c.contract_data#>>'{document,advance_school_approval,stamp_sha256}'
  OR public.school_contract_approval_name(v_policy.approver_name) IS DISTINCT FROM public.school_contract_approval_name(c.contract_data#>>'{school,operator_name}')
  OR NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id::text=v_policy.approver_user_id AND lower(u.email)=v_policy.approver_email AND u.is_admin IS TRUE)
 THEN RETURN NULL; END IF;
 RETURN to_jsonb(v_policy)||jsonb_build_object('contract_id',c.id,'pdf_sha256',c.pdf_sha256,'approval_scope','template');
END;
$resolve$;

CREATE FUNCTION public.get_school_contract_advance_approval(p_contract_id uuid,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $read$
DECLARE c public.student_contracts%rowtype;
BEGIN
 SELECT * INTO c FROM public.student_contracts WHERE id=p_contract_id AND lower(student_email)=lower(btrim(p_email));
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN public.resolve_school_contract_advance_approval(c,false);
END;
$read$;

-- Reuse the installed pupil/representative/evaluation verification. A second
-- entry point preserves the old call signature while serializing a newly
-- approved document against a concurrent pupil-only signature.
DO $copy_pupil_signature$
DECLARE
 v_definition text:=pg_get_functiondef(to_regprocedure('public.record_student_contract_signature(uuid,text,jsonb)'));
 v_header constant text:='CREATE OR REPLACE FUNCTION public.record_student_contract_signature(';
BEGIN
 IF v_definition IS NULL OR strpos(v_definition,v_header)<>1 OR strpos(v_definition,'REPRESENTATIVE_REQUIRED')=0
 THEN RAISE EXCEPTION 'SCHOOL_APPROVAL_REQUIRES_PUPIL_SIGNATURE_BASELINE'; END IF;
 EXECUTE replace(v_definition,v_header,'CREATE FUNCTION public.record_verified_pupil_contract_signature(');
END;
$copy_pupil_signature$;

CREATE OR REPLACE FUNCTION public.record_student_contract_signature(p_contract_id uuid,p_email text,p_record jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $pupil_signature$
DECLARE c public.student_contracts%rowtype;
BEGIN
 IF p_record->>'decision'='accepted' THEN
  SELECT * INTO c FROM public.student_contracts WHERE id=p_contract_id AND lower(student_email)=lower(p_email) FOR UPDATE;
  IF FOUND AND public.resolve_school_contract_advance_approval(c,true) IS NOT NULL
   THEN RAISE EXCEPTION 'AUTHORIZED_SCHOOL_COUNTERSIGNATURE_REQUIRED'; END IF;
 END IF;
 RETURN public.record_verified_pupil_contract_signature(p_contract_id,p_email,p_record);
END;
$pupil_signature$;

CREATE FUNCTION public.record_student_contract_signature_with_delegated_approval(p_contract_id uuid,p_email text,p_record jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $delegated$
DECLARE
 c public.student_contracts%rowtype;
 v_approval jsonb;
 v_school jsonb:=p_record->'school_approval';
 v_evidence jsonb:=v_school->'evidence';
 v_result jsonb;
 v_signed_at timestamptz;
 v_approval_text constant text:='Contresignature automatique de l’auto-école selon l’autorisation préalable du représentant habilité.';
BEGIN
 SELECT * INTO c FROM public.student_contracts WHERE id=p_contract_id AND lower(student_email)=lower(p_email) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CONTRACT_NOT_FOUND'; END IF;
 IF c.school_signed_at IS NOT NULL THEN RAISE EXCEPTION 'ALREADY_COUNTERSIGNED'; END IF;
 v_approval:=public.resolve_school_contract_advance_approval(c,true);
 IF v_approval IS NULL THEN RAISE EXCEPTION 'SCHOOL_ADVANCE_APPROVAL_NOT_AVAILABLE'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.student_evaluations e WHERE e.id=c.evaluation_id
  AND lower(e.student_email)=lower(c.student_email) AND public.initial_evaluation_contract_ready_for_intake(to_jsonb(e)))
 THEN RAISE EXCEPTION 'VALIDATED_EVALUATION_REQUIRED'; END IF;
 v_signed_at:=(p_record->>'decided_at')::timestamptz;
 IF p_record->>'decision' IS DISTINCT FROM 'accepted' OR p_record->>'pdf_sha256' IS DISTINCT FROM c.pdf_sha256
  OR v_signed_at IS NULL OR v_signed_at>clock_timestamp()+interval '5 minutes'
  OR v_signed_at<date_trunc('milliseconds',(v_approval->>'approved_at')::timestamptz)
  OR v_signed_at<date_trunc('milliseconds',c.issued_at)
  OR v_school->>'source_pdf_sha256' IS DISTINCT FROM p_record->>'signed_pdf_sha256'
  OR coalesce(v_school->>'pdf_sha256','') !~ '^[a-f0-9]{64}$'
  OR v_school->>'pdf_sha256' IN (c.pdf_sha256,p_record->>'signed_pdf_sha256')
  OR nullif(v_school->>'storage_path','') IS NULL
  OR v_school->>'storage_path' IN (c.storage_path,p_record->>'signed_pdf_path')
  OR v_evidence->>'signature_method' IS DISTINCT FROM 'delegated_school_approval'
  OR v_evidence->>'signer_role' IS DISTINCT FROM 'school'
  OR v_evidence->>'conclusion_mode' IS DISTINCT FROM 'distance'
  OR v_evidence->>'contract_reference' IS DISTINCT FROM c.contract_reference
  OR (v_evidence->>'signed_at')::timestamptz IS DISTINCT FROM v_signed_at
  OR v_evidence->>'original_pdf_sha256' IS DISTINCT FROM p_record->>'signed_pdf_sha256'
  OR v_evidence->>'contract_initial_sha256' IS DISTINCT FROM c.pdf_sha256
  OR v_evidence->>'authority_approval_id' IS DISTINCT FROM v_approval->>'id'
  OR (v_evidence->>'authority_approved_at')::timestamptz IS DISTINCT FROM (v_approval->>'approved_at')::timestamptz
  OR v_evidence->>'authority_approver_email' IS DISTINCT FROM v_approval->>'approver_email'
  OR v_evidence->>'authority_approver_user_id' IS DISTINCT FROM v_approval->>'approver_user_id'
  OR v_evidence->>'full_name' IS DISTINCT FROM v_approval->>'approver_name'
  OR v_evidence->>'stamp_id' IS DISTINCT FROM v_approval->>'stamp_id'
  OR v_evidence->>'stamp_sha256' IS DISTINCT FROM v_approval->>'stamp_sha256'
  OR v_evidence->>'approval_text' IS DISTINCT FROM v_approval_text
 THEN RAISE EXCEPTION 'DELEGATED_SCHOOL_SIGNATURE_MISMATCH'; END IF;
 v_result:=public.record_verified_pupil_contract_signature(p_contract_id,p_email,p_record);
 UPDATE public.student_contracts SET school_signed_at=v_signed_at,school_signed_by=v_approval->>'approver_email',
  school_signed_pdf_path=v_school->>'storage_path',school_signed_pdf_sha256=v_school->>'pdf_sha256',
  school_signature_evidence=v_evidence||jsonb_build_object('authority_approval_scope',v_approval->>'approval_scope',
    'authority_template_version',v_approval->>'template_version','authority_authorization_text',v_approval->>'authorization_text',
    'final_pdf_sha256',v_school->>'pdf_sha256'),
  updated_at=clock_timestamp() WHERE id=c.id;
 RETURN v_result||jsonb_build_object('contract_id',c.id,'school_signed_at',v_signed_at,
  'school_signature_method','delegated_school_approval','school_signed_by',v_approval->>'approver_email',
  'fully_signed',true,'awaiting_school_signature',false);
END;
$delegated$;

CREATE FUNCTION public.school_contract_has_documented_approval(c public.student_contracts)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $documented$
 SELECT coalesce(c.school_signature_evidence->>'signature_method'='personal_school_approval' OR (
  c.school_signature_evidence->>'signature_method'='delegated_school_approval'
  AND c.school_signature_evidence->>'authority_approval_id' ~ '^[a-f0-9-]{36}$'
  AND c.school_signature_evidence->>'contract_initial_sha256'=c.pdf_sha256
  AND c.school_signature_evidence->>'final_pdf_sha256'=c.school_signed_pdf_sha256
 ),false);
$documented$;

DO $recognize_school_approval$
DECLARE
 v_signature text;
 v_function text;
 v_anchor constant text:='c.school_signature_evidence->>''signature_method''';
 v_expression text;
BEGIN
 FOREACH v_signature IN ARRAY ARRAY[
  'public.student_registration_contract_booking_status(text)',
  'public.queue_student_registration_contract_signature(public.student_evaluations)',
  'public.process_contract_review(uuid,text,text,jsonb,boolean)',
  'public.assert_consumer_lesson_start(text,timestamptz)'
 ] LOOP
  v_function:=pg_get_functiondef(to_regprocedure(v_signature));
  IF v_function IS NULL AND v_signature LIKE 'public.assert_consumer_lesson_start(%' THEN CONTINUE; END IF;
  v_expression:=CASE WHEN v_signature LIKE 'public.assert_consumer_lesson_start(%'
    THEN v_anchor||' = ''personal_school_approval''' ELSE v_anchor||'=''personal_school_approval''' END;
  IF v_function IS NULL OR length(v_function)-length(replace(v_function,v_expression,''))<>length(v_expression)
   THEN RAISE EXCEPTION 'SCHOOL_APPROVAL_REQUIRES_GATE_BASELINE: %',v_signature; END IF;
  EXECUTE replace(v_function,v_expression,'public.school_contract_has_documented_approval(c)');
 END LOOP;
END;
$recognize_school_approval$;

REVOKE ALL ON FUNCTION
 public.school_contract_approval_name(text), public.school_contract_approval_actor(text,text),
 public.school_contract_eligible_for_automatic_approval(public.student_contracts),
 public.resolve_school_contract_advance_approval(public.student_contracts,boolean),
 public.record_verified_pupil_contract_signature(uuid,text,jsonb),
 public.school_contract_has_documented_approval(public.student_contracts),
 public.configure_school_contract_automatic_approval(text,boolean,text,text,text,text),
 public.approve_school_contract_in_advance(uuid,text,text),
 public.get_school_contract_advance_approval(uuid,text),
 public.record_student_contract_signature_with_delegated_approval(uuid,text,jsonb)
 FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION
 public.configure_school_contract_automatic_approval(text,boolean,text,text,text,text),
 public.approve_school_contract_in_advance(uuid,text,text),
 public.get_school_contract_advance_approval(uuid,text),
 public.record_student_contract_signature_with_delegated_approval(uuid,text,jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
