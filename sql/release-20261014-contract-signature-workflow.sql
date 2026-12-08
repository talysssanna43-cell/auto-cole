-- Evaluation completed -> private individualized contract -> pupil/parent -> school.
-- Install dormant. Activation is a separate, explicit website release operation.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE IF NOT EXISTS public.contract_workflow_settings (
 id text PRIMARY KEY DEFAULT 'main' CHECK(id='main'), enabled boolean NOT NULL DEFAULT false,
 required_from timestamptz NOT NULL DEFAULT now(), activated_by text, updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.contract_workflow_settings(id) VALUES('main') ON CONFLICT(id) DO NOTHING;
ALTER TABLE public.contract_workflow_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.contract_workflow_settings FROM PUBLIC,anon,authenticated;
GRANT SELECT,UPDATE ON public.contract_workflow_settings TO service_role;

-- Owner-supplied contract, including insurance/mediator, and owner-confirmed approval date.
-- Never replace an administrator's already verified configuration.
INSERT INTO public.school_contract_settings(id,settings,verified_at,verified_by)
VALUES('main','{
 "legal_name":"AUTO ECOLE BRETEUIL","trade_name":"Auto-École Breteuil","legal_form":"SARL",
 "share_capital":"7 622,45 €","siren":"398665596","siret":"39866559600027","rcs":"398665596 RCS Marseille",
 "vat_number":"FR89398665596","address":"1A rue Édouard Delanglade, 13006 Marseille","phone":"04 91 53 36 98",
 "email":"breteuilautoecole@gmail.com","operator_name":"Naila SANNA","operator_capacity":"Gérante",
 "approval_number":"E1501300290","approval_date":"2025-05-20","approval_authority":"Préfecture des Bouches-du-Rhône",
 "insurer_name":"Abeille Assurances","insurance_policy_number":"74863965","financial_guarantee":"Non",
 "quality_label":"Non","privacy_contact":"breteuilautoecole@gmail.com","data_retention_years":"5",
 "mediator_name":"CM2C","mediator_address":"49 rue de Ponthieu, 75008 Paris","mediator_email":"declarer-un-litige@cm2c.net",
 "data_processors":"Hébergement, base de données et stockage des dossiers; paiement sécurisé; messagerie et notifications; planification et suivi pédagogique; préparation du code de la route.",
 "internal_rules":true,"legal_confirmed":true
}'::jsonb,now(),'owner-confirmed-20261014/source-contract') ON CONFLICT(id) DO NOTHING;

UPDATE storage.buckets SET file_size_limit=20971520 WHERE id='student-contracts' AND file_size_limit<20971520;

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS contract_student_details jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.inscription_notifications ADD COLUMN IF NOT EXISTS contract_student_details jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS contract_purchase_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.inscription_notifications ADD COLUMN IF NOT EXISTS contract_purchase_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.student_contracts
 ADD COLUMN IF NOT EXISTS student_id text,
 ADD COLUMN IF NOT EXISTS evaluation_id uuid REFERENCES public.student_evaluations(id),
 ADD COLUMN IF NOT EXISTS workflow_key text,
 ADD COLUMN IF NOT EXISTS pdf_sha256 text,
 ADD COLUMN IF NOT EXISTS school_signed_at timestamptz,
 ADD COLUMN IF NOT EXISTS school_signed_by text,
 ADD COLUMN IF NOT EXISTS school_signed_pdf_path text,
 ADD COLUMN IF NOT EXISTS school_signed_pdf_sha256 text,
 ADD COLUMN IF NOT EXISTS school_signature_evidence jsonb;
CREATE UNIQUE INDEX IF NOT EXISTS student_contracts_workflow_key ON public.student_contracts(workflow_key) WHERE workflow_key IS NOT NULL;
ALTER TABLE public.student_contract_decisions
 ADD COLUMN IF NOT EXISTS approval_text text,
 ADD COLUMN IF NOT EXISTS representative_full_name text,
 ADD COLUMN IF NOT EXISTS representative_approval_text text,
 ADD COLUMN IF NOT EXISTS representative_confirmed boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS signed_pdf_sha256 text;

CREATE TABLE IF NOT EXISTS public.contract_signature_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), student_email text NOT NULL,
 evaluation_id uuid NOT NULL UNIQUE REFERENCES public.student_evaluations(id),
 contract_id uuid REFERENCES public.student_contracts(id),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN('pending','processing','ready','sending','sent','failed','cancelled','needs_review')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0), next_attempt_at timestamptz NOT NULL DEFAULT now(),
 locked_at timestamptz, last_error text, frozen_payload jsonb, email_sent_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS contract_signature_jobs_contract ON public.contract_signature_jobs(contract_id) WHERE contract_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS contract_signature_jobs_due ON public.contract_signature_jobs(status,next_attempt_at);
ALTER TABLE public.contract_signature_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.contract_signature_jobs FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.contract_signature_jobs TO service_role;
GRANT SELECT,INSERT,UPDATE ON public.student_contracts,public.student_contract_decisions,public.school_contract_settings TO service_role;

CREATE OR REPLACE FUNCTION public.contract_is_b_training(p_pack text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
 SELECT p_pack IS NULL OR btrim(p_pack)='' OR p_pack IN('boite-auto','20h','chill','zen','premium','accelere','aac','supervisee','heures-conduite')
 OR p_pack LIKE 'heure-conduite%' OR p_pack ~ '^tarif-(chill|zen|premium|accelere|express|aac|supervisee)(-auto|-accelere)*-[0-9]+$';
$$;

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
 -- A completed initial contract is never revoked by a later progress evaluation or purchase.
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
 v_evaluated:=FOUND AND v_evaluation.evaluated_at<=CURRENT_DATE AND btrim(v_evaluation.evaluator_name)<>''
  AND btrim(v_evaluation.method)<>'' AND btrim(v_evaluation.authorization_number)<>''
  AND v_evaluation.authorization_date IS NOT NULL AND v_evaluation.recommended_hours>0
  AND jsonb_typeof(v_evaluation.answers)='array' AND jsonb_array_length(v_evaluation.answers)>0;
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
 IF NEW.evaluated_at>CURRENT_DATE OR NEW.recommended_hours<=0 OR btrim(NEW.evaluator_name)=''
  OR btrim(NEW.method)='' OR btrim(NEW.authorization_number)='' OR NEW.authorization_date IS NULL
  OR jsonb_typeof(NEW.answers)<>'array' OR jsonb_array_length(NEW.answers)=0 THEN RETURN NEW; END IF;
 IF EXISTS(SELECT 1 FROM public.student_contracts c JOIN public.student_contract_decisions d ON d.contract_id=c.id
  WHERE lower(c.student_email)=lower(NEW.student_email) AND c.school_signed_at IS NOT NULL AND d.decision='accepted') THEN RETURN NEW; END IF;
 INSERT INTO public.contract_signature_jobs(student_email,evaluation_id) VALUES(lower(NEW.student_email),NEW.id)
 ON CONFLICT(evaluation_id) DO NOTHING;
 RETURN NEW;
END;
$queue$;
DROP TRIGGER IF EXISTS queue_initial_contract_signature ON public.student_evaluations;
CREATE TRIGGER queue_initial_contract_signature AFTER INSERT ON public.student_evaluations
FOR EACH ROW EXECUTE FUNCTION public.queue_initial_contract_signature();

CREATE OR REPLACE FUNCTION public.claim_contract_signature_jobs(p_limit integer DEFAULT 20)
RETURNS SETOF public.contract_signature_jobs LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $claim$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.contract_workflow_settings WHERE id='main' AND enabled) THEN RETURN; END IF;
 RETURN QUERY WITH due AS (
  SELECT id FROM public.contract_signature_jobs WHERE
  (status IN('pending','failed') AND next_attempt_at<=now()) OR
  (status IN('processing','ready','sending') AND locked_at<now()-interval '10 minutes')
  ORDER BY next_attempt_at,created_at FOR UPDATE SKIP LOCKED LIMIT greatest(1,least(coalesce(p_limit,20),50))
 ) UPDATE public.contract_signature_jobs j SET status='processing',locked_at=clock_timestamp(),attempts=j.attempts+1,updated_at=now()
 FROM due WHERE j.id=due.id RETURNING j.*;
END;
$claim$;

CREATE OR REPLACE FUNCTION public.protect_contract_signature_payload() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $frozen$
BEGIN
 IF OLD.frozen_payload IS NOT NULL AND NEW.frozen_payload IS DISTINCT FROM OLD.frozen_payload THEN
  IF (NEW.frozen_payload-'first_attempt_at') IS DISTINCT FROM (OLD.frozen_payload-'first_attempt_at')
   OR nullif(OLD.frozen_payload->>'first_attempt_at','') IS NOT NULL
   OR nullif(NEW.frozen_payload->>'first_attempt_at','') IS NULL THEN
   RAISE EXCEPTION 'CONTRACT_EMAIL_PAYLOAD_IMMUTABLE';
  END IF;
 END IF;
 RETURN NEW;
END;
$frozen$;
DROP TRIGGER IF EXISTS protect_contract_signature_payload ON public.contract_signature_jobs;
CREATE TRIGGER protect_contract_signature_payload BEFORE UPDATE ON public.contract_signature_jobs
FOR EACH ROW EXECUTE FUNCTION public.protect_contract_signature_payload();

CREATE OR REPLACE FUNCTION public.guard_unsigned_student_contract() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $reservation$
DECLARE v_gate jsonb; v_identity_correction boolean:=false;
BEGIN
 IF NEW.status NOT IN('upcoming','booked','pending','done','completed') THEN RETURN NEW; END IF;
 -- Contact corrections and unchanged historical reservations are not new bookings.
 IF TG_OP='UPDATE' AND NEW.slot_id IS NOT DISTINCT FROM OLD.slot_id AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
  IF lower(btrim(NEW.email)) IS NOT DISTINCT FROM lower(btrim(OLD.email)) THEN RETURN NEW; END IF;
  -- An audited email correction preserves this same student's reservation.
  -- A reassignment to a different pupil must still pass the contract gate.
  IF to_jsonb(NEW)-'email'=to_jsonb(OLD)-'email'
   AND to_regprocedure('public.student_email_identity_change_allowed(text,text)') IS NOT NULL THEN
   EXECUTE 'SELECT public.student_email_identity_change_allowed($1,$2)'
    INTO v_identity_correction USING OLD.email,NEW.email;
   IF v_identity_correction THEN RETURN NEW; END IF;
  END IF;
 END IF;
 v_gate:=public.student_contract_booking_status(NEW.email,false);
 IF (v_gate->>'blocked')::boolean THEN RAISE EXCEPTION 'STUDENT_CONTRACT_REQUIRED'; END IF;
 RETURN NEW;
END;
$reservation$;
DROP TRIGGER IF EXISTS guard_unsigned_student_contract ON public.reservations;
CREATE TRIGGER guard_unsigned_student_contract BEFORE INSERT OR UPDATE ON public.reservations
FOR EACH ROW EXECUTE FUNCTION public.guard_unsigned_student_contract();

CREATE OR REPLACE FUNCTION public.sync_contract_student_details() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $details$
BEGIN
 IF NEW.contract_student_details<>'{}'::jsonb AND jsonb_typeof(NEW.contract_student_details)='object' THEN
  UPDATE public.users SET contract_student_details=NEW.contract_student_details
  WHERE lower(email)=lower(NEW.user_email) AND contract_student_details IS DISTINCT FROM NEW.contract_student_details;
 END IF;
 IF NEW.contract_purchase_snapshot<>'{}'::jsonb AND jsonb_typeof(NEW.contract_purchase_snapshot)='object' THEN
  UPDATE public.users SET contract_purchase_snapshot=NEW.contract_purchase_snapshot
  WHERE lower(email)=lower(NEW.user_email) AND contract_purchase_snapshot='{}'::jsonb;
 END IF;
 RETURN NEW;
END;
$details$;
DROP TRIGGER IF EXISTS sync_contract_student_details ON public.inscription_notifications;
CREATE TRIGGER sync_contract_student_details AFTER INSERT OR UPDATE OF contract_student_details,contract_purchase_snapshot ON public.inscription_notifications
FOR EACH ROW EXECUTE FUNCTION public.sync_contract_student_details();

-- Extend the existing registration RPC in place, retaining all current purchase/access safeguards.
DO $registration_patch$
DECLARE definition text; anchor text; injection text;
BEGIN
 IF to_regprocedure('public.create_registration_account(jsonb,text,boolean)') IS NOT NULL THEN
  SELECT pg_get_functiondef('public.create_registration_account(jsonb,text,boolean)'::regprocedure) INTO definition;
  IF position('CONTRACT_REGISTRATION_SNAPSHOT_V1' IN definition)=0 THEN
   anchor:='RETURN jsonb_build_object(''ok'', TRUE, ''user_id'', v_user_id, ''notification_id'', v_notification_id);';
   IF position(anchor IN definition)=0 THEN RAISE EXCEPTION 'CONTRACT_REGISTRATION_PATCH_REQUIRES_REVIEW'; END IF;
   injection:=$metadata$
   -- CONTRACT_REGISTRATION_SNAPSHOT_V1
   UPDATE public.users SET
     contract_student_details=CASE WHEN contract_student_details='{}'::jsonb AND jsonb_typeof(p_data->'contract_student_details')='object'
       THEN p_data->'contract_student_details' ELSE contract_student_details END,
     contract_purchase_snapshot=CASE WHEN contract_purchase_snapshot='{}'::jsonb AND jsonb_typeof(p_data->'contract_purchase_snapshot')='object'
       THEN p_data->'contract_purchase_snapshot' ELSE contract_purchase_snapshot END
   WHERE id=v_user_id;
   UPDATE public.inscription_notifications SET
     contract_student_details=CASE WHEN jsonb_typeof(p_data->'contract_student_details')='object' THEN p_data->'contract_student_details' ELSE contract_student_details END,
     contract_purchase_snapshot=CASE WHEN jsonb_typeof(p_data->'contract_purchase_snapshot')='object' THEN p_data->'contract_purchase_snapshot' ELSE contract_purchase_snapshot END
   WHERE id=v_notification_id;
   $metadata$;
   EXECUTE replace(definition,anchor,injection||E'\n'||anchor);
  END IF;
 END IF;
END;
$registration_patch$;

-- Email ownership follows the existing audited account correction. Frozen mail bodies and PDFs do not.
CREATE OR REPLACE FUNCTION public.sync_contract_job_email_identity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $identity$
BEGIN
 IF NEW.email IS NOT DISTINCT FROM OLD.email THEN RETURN NEW; END IF;
 UPDATE public.contract_signature_jobs SET student_email=lower(NEW.email),
  status=CASE WHEN status IN('pending','processing','ready','sending','failed','needs_review') THEN 'cancelled' ELSE status END,
  locked_at=NULL,last_error=CASE WHEN status IN('pending','processing','ready','sending','failed','needs_review') THEN 'EMAIL_ADDRESS_CHANGED' ELSE last_error END,
  updated_at=now() WHERE lower(student_email)=lower(OLD.email);
 RETURN NEW;
END;
$identity$;
DROP TRIGGER IF EXISTS sync_contract_job_email_identity ON public.users;
CREATE TRIGGER sync_contract_job_email_identity AFTER UPDATE OF email ON public.users
FOR EACH ROW EXECUTE FUNCTION public.sync_contract_job_email_identity();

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
 IF c.school_signed_at IS NOT NULL THEN RAISE EXCEPTION 'ALREADY_COUNTERSIGNED'; END IF;
 SELECT * INTO d FROM public.student_contract_decisions WHERE contract_id=c.id AND decision='accepted';
 IF NOT FOUND OR d.signed_pdf_path IS NULL OR (coalesce((c.contract_data#>>'{student,is_minor}')::boolean,false) AND NOT d.representative_confirmed)
  THEN RAISE EXCEPTION 'STUDENT_SIGNATURE_REQUIRED'; END IF;
 IF c.evaluation_id IS DISTINCT FROM (SELECT id FROM public.student_evaluations WHERE lower(student_email)=lower(c.student_email)
  ORDER BY evaluated_at DESC,created_at DESC LIMIT 1) THEN RAISE EXCEPTION 'EVALUATION_CHANGED'; END IF;
 IF p_record->>'source_pdf_sha256' IS DISTINCT FROM d.signed_pdf_sha256 THEN RAISE EXCEPTION 'CONTRACT_CHANGED'; END IF;
 IF p_record->>'approval_text' IS DISTINCT FROM v_phrase THEN RAISE EXCEPTION 'APPROVAL_TEXT_MISMATCH'; END IF;
 IF coalesce(p_record->>'pdf_sha256','') !~ '^[a-f0-9]{64}$' OR nullif(p_record->>'storage_path','') IS NULL THEN RAISE EXCEPTION 'SIGNED_PDF_REQUIRED'; END IF;
 UPDATE public.student_contracts SET school_signed_at=now(),school_signed_by=lower(p_actor_email),
  school_signed_pdf_path=p_record->>'storage_path',school_signed_pdf_sha256=p_record->>'pdf_sha256',
  school_signature_evidence=p_record->'evidence',updated_at=now() WHERE id=c.id;
 RETURN jsonb_build_object('ok',true,'school_signed_at',now(),'contract_id',c.id);
END;
$school_signature$;

REVOKE ALL ON FUNCTION public.contract_is_b_training(text),public.student_contract_booking_status(text,boolean),
 public.queue_initial_contract_signature(),public.claim_contract_signature_jobs(integer),public.protect_contract_signature_payload(),
 public.guard_unsigned_student_contract(),public.sync_contract_student_details(),public.sync_contract_job_email_identity(),
 public.record_student_contract_signature(uuid,text,jsonb),public.record_school_contract_signature(uuid,text,jsonb)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.contract_is_b_training(text),public.student_contract_booking_status(text,boolean),
 public.claim_contract_signature_jobs(integer),public.record_student_contract_signature(uuid,text,jsonb),
 public.record_school_contract_signature(uuid,text,jsonb) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
