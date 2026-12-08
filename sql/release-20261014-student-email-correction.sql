-- One student identity, even when the owner corrects an email in the Table Editor.
-- No password reset, no account merge, no lesson/payment/assessment changes.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

CREATE TABLE IF NOT EXISTS public.student_email_corrections (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 user_id text NOT NULL, old_email text NOT NULL, new_email text NOT NULL,
 transaction_id bigint NOT NULL DEFAULT txid_current(), created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.student_email_corrections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.student_email_corrections FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE public.student_email_corrections_id_seq FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.student_email_corrections TO service_role;

CREATE OR REPLACE FUNCTION public.student_email_identity_change_allowed(p_old text,p_new text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.student_email_corrections a JOIN public.users u ON u.id::text=a.user_id
  WHERE a.transaction_id=txid_current() AND a.old_email=lower(trim(p_old)) AND a.new_email=lower(trim(p_new))
    AND lower(trim(u.email))=a.new_email AND coalesce(u.is_admin,false)=false)
$$;
REVOKE ALL ON FUNCTION public.student_email_identity_change_allowed(text,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.student_email_exam_notes_match(p_old text,p_new text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE old_note jsonb; expected jsonb; correction record; BEGIN
 IF left(p_old,13)<>'PERMIS_JSON::' OR left(p_new,13)<>'PERMIS_JSON::' THEN RETURN false; END IF;
 BEGIN old_note:=substr(p_old,14)::jsonb; EXCEPTION WHEN invalid_text_representation THEN RETURN false; END;
 IF jsonb_typeof(old_note->'candidates') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
 FOR correction IN SELECT * FROM public.student_email_corrections WHERE transaction_id=txid_current() LOOP
  IF public.student_email_identity_change_allowed(correction.old_email,correction.new_email) THEN
   SELECT jsonb_set(old_note,'{candidates}',jsonb_agg(CASE WHEN lower(trim(c->>'email'))=correction.old_email
     THEN jsonb_set(c,'{email}',to_jsonb(correction.new_email)) ELSE c END ORDER BY n)) INTO expected
    FROM jsonb_array_elements(old_note->'candidates') WITH ORDINALITY x(c,n);
   IF expected IS NOT DISTINCT FROM substr(p_new,14)::jsonb THEN RETURN true; END IF;
  END IF;
 END LOOP;
 RETURN false;
EXCEPTION WHEN invalid_text_representation THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.student_email_exam_notes_match(text,text) FROM PUBLIC,anon,authenticated,service_role;

-- Identity-only edits must not rebook a past lesson or rerun its resource/grade
-- rules. All actual booking and assessment edits keep the installed guards.
DO $$ DECLARE routine text; source text; injection text; BEGIN
 FOREACH routine IN ARRAY ARRAY['guard_reservation_resources','sync_slot_status','guard_refinement_lesson_report','guard_slot_resources'] LOOP
  IF to_regprocedure('public.'||routine||'()') IS NULL THEN CONTINUE; END IF;
  source:=pg_get_functiondef(to_regprocedure('public.'||routine||'()'));
  IF position('STUDENT_EMAIL_IDENTITY_ONLY_V1' IN source)>0 THEN CONTINUE; END IF;
  IF routine IN ('guard_reservation_resources','sync_slot_status') THEN
   injection:=$inject$BEGIN
 -- STUDENT_EMAIL_IDENTITY_ONLY_V1
 IF TG_OP='UPDATE' AND to_jsonb(NEW)-'email'=to_jsonb(OLD)-'email'
   AND NEW.email IS DISTINCT FROM OLD.email AND public.student_email_identity_change_allowed(OLD.email,NEW.email) THEN RETURN NEW; END IF;
$inject$;
  ELSIF routine='guard_refinement_lesson_report' THEN
   injection:=$inject$BEGIN
 -- STUDENT_EMAIL_IDENTITY_ONLY_V1
 IF TG_OP='UPDATE' AND to_jsonb(NEW)-'student_email'=to_jsonb(OLD)-'student_email'
   AND NEW.student_email IS DISTINCT FROM OLD.student_email
   AND public.student_email_identity_change_allowed(OLD.student_email,NEW.student_email) THEN RETURN NEW; END IF;
$inject$;
  ELSE
   injection:=$inject$BEGIN
 -- STUDENT_EMAIL_IDENTITY_ONLY_V1
 IF TG_OP='UPDATE' AND to_jsonb(NEW)-'notes'=to_jsonb(OLD)-'notes'
   AND NEW.notes IS DISTINCT FROM OLD.notes AND public.student_email_exam_notes_match(OLD.notes,NEW.notes) THEN RETURN NEW; END IF;
$inject$;
  END IF;
  IF source !~ '\mBEGIN\M' THEN RAISE EXCEPTION 'IDENTITY_GUARD_REVIEW_REQUIRED'; END IF;
  EXECUTE regexp_replace(source,'\mBEGIN\M',injection);
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.prepare_student_email_correction()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE old_address text:=lower(trim(OLD.email)); claim_role text;
BEGIN
 IF NEW.email IS NOT DISTINCT FROM OLD.email THEN RETURN NEW; END IF;
 claim_role:=coalesce(nullif(current_setting('request.jwt.claim.role',true),''),
   nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role',current_setting('role',true));
 IF session_user NOT IN ('postgres','supabase_admin','service_role') AND claim_role IS DISTINCT FROM 'service_role' THEN
   RAISE EXCEPTION 'EMAIL_CORRECTION_ADMIN_REQUIRED'; END IF;
 IF coalesce(OLD.is_admin,false) OR coalesce((to_jsonb(OLD)->>'is_moniteur')::boolean,false)
    OR EXISTS(SELECT 1 FROM public.instructors WHERE lower(trim(email))=old_address) THEN
   RAISE EXCEPTION 'EMAIL_CORRECTION_STUDENT_ONLY'; END IF;
 NEW.email:=lower(trim(NEW.email));
 IF NEW.email IS NULL OR length(NEW.email)>320 OR NEW.email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
   RAISE EXCEPTION 'INVALID_EMAIL'; END IF;
 PERFORM pg_advisory_xact_lock(20260908,1);
 IF EXISTS(SELECT 1 FROM public.users WHERE id<>OLD.id AND lower(trim(email))=NEW.email)
    OR EXISTS(SELECT 1 FROM public.instructors WHERE lower(trim(email))=NEW.email) THEN
   RAISE EXCEPTION 'EMAIL_ALREADY_USED'; END IF;
 IF pg_trigger_depth()=1 AND NEW.email<>old_address AND EXISTS(SELECT 1 FROM public.inscription_notifications WHERE lower(trim(user_email))=NEW.email) THEN
   RAISE EXCEPTION 'EMAIL_REGISTRATION_ALREADY_EXISTS'; END IF;
 INSERT INTO public.student_email_corrections(user_id,old_email,new_email) VALUES(OLD.id::text,old_address,NEW.email);
 RETURN NEW;
END $$;

-- Preserve the financial ledger's immutability. The only exception is ownership
-- of an unchanged entry in the very transaction that changed its student's email.
CREATE OR REPLACE FUNCTION public.prevent_student_driving_credit_edit()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$ BEGIN
 IF TG_OP='UPDATE' AND to_jsonb(NEW)-'user_email'=to_jsonb(OLD)-'user_email'
   AND public.student_email_identity_change_allowed(OLD.user_email,NEW.user_email) THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'DRIVING_CREDIT_IMMUTABLE';
END $$;
CREATE OR REPLACE FUNCTION public.protect_referral_reward_credit()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$ BEGIN
 IF TG_OP='UPDATE' AND to_jsonb(NEW)-'referrer_email'-'referee_email'=to_jsonb(OLD)-'referrer_email'-'referee_email'
   AND (NEW.referrer_email IS NOT DISTINCT FROM OLD.referrer_email OR public.student_email_identity_change_allowed(OLD.referrer_email,NEW.referrer_email))
   AND (NEW.referee_email IS NOT DISTINCT FROM OLD.referee_email OR public.student_email_identity_change_allowed(OLD.referee_email,NEW.referee_email)) THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'REFERRAL_REWARD_IMMUTABLE';
END $$;
REVOKE ALL ON FUNCTION public.prevent_student_driving_credit_edit(),public.protect_referral_reward_credit() FROM PUBLIC,anon,authenticated,service_role;

-- Keep the same invoice FK, validation and delete behaviour, and add email cascade.
DO $$ DECLARE fk record; definition text; BEGIN
 FOR fk IN SELECT oid,conname,conrelid FROM pg_constraint WHERE contype='f' AND confrelid='public.users'::regclass
  AND pg_get_constraintdef(oid) LIKE 'FOREIGN KEY (user_email) REFERENCES %users(email)%' LOOP
   IF (SELECT confupdtype FROM pg_constraint WHERE oid=fk.oid)<>'c' THEN
    definition:=regexp_replace(pg_get_constraintdef(fk.oid),' ON UPDATE (NO ACTION|RESTRICT|SET NULL|SET DEFAULT|CASCADE)','');
    definition:=regexp_replace(definition,'REFERENCES ([^ ]+)\(email\)','REFERENCES \1(email) ON UPDATE CASCADE');
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I',fk.conrelid::regclass,fk.conname);
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s',fk.conrelid::regclass,fk.conname,definition);
   END IF;
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.propagate_student_email_correction()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE item record; old_address text:=lower(trim(OLD.email)); new_address text:=NEW.email; note record; parsed jsonb;
BEGIN
 IF NEW.email IS NOT DISTINCT FROM OLD.email THEN RETURN NEW; END IF;
 -- Explicit ownership columns only: never rewrite a parent's address, a payer,
 -- an instructor/admin actor, job application, frozen mail body or signed PDF.
 FOR item IN SELECT * FROM (VALUES
  ('inscription_notifications','user_email'),('reservations','email'),('invoices','user_email'),
  ('lesson_contracts','user_email'),('lesson_contract_reconciliations','user_email'),('payments','user_email'),
  ('admin_balance_adjustments','user_email'),('admin_pack_change_operations','user_email'),
  ('ants_notifications','user_email'),('cancellation_requests','user_email'),('driving_log','user_email'),
  ('driving_prep_progress','student_email'),('evaluation_sheets','student_email'),('exam_deadline_entitlements','user_email'),
  ('exam_results','student_email'),('installment_plans','user_email'),('lesson_reports','student_email'),
  ('pack_change_notifications','user_email'),('pack_changes','user_email'),('pack_purchase_orders','user_email'),
  ('pending_registrations','user_email'),('referral_reward_credits','referee_email'),('referral_reward_credits','referrer_email'),
  ('referrals','referee_email'),('referrals','referrer_email'),('reviews','user_email'),('stripe_payment_ledger','user_email'),
  ('student_availability','user_email'),('student_code_access','student_email'),('student_contract_decisions','student_email'),
  ('student_contracts','student_email'),('student_driving_credit_entries','user_email'),('student_driving_credit_topup_orders','user_email'),
  ('student_evaluation_needs','student_email'),('student_evaluations','student_email'),('student_parent_access','student_email'),
  ('support_tickets','user_email'),('user_documents','user_email'),('code_rousseau_paiements','email')
 ) owners(table_name,column_name) LOOP
  IF EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=item.table_name AND column_name=item.column_name) THEN
   EXECUTE format('UPDATE public.%I SET %I=$1 WHERE lower(trim(%I))=$2',item.table_name,item.column_name,item.column_name) USING new_address,old_address;
  END IF;
 END LOOP;
 IF to_regclass('public.pending_registrations') IS NOT NULL THEN
  UPDATE public.pending_registrations SET profile=jsonb_set(profile,'{email}',to_jsonb(new_address))
   WHERE user_email=new_address AND lower(trim(profile->>'email'))=old_address;
 END IF;
 -- Initial-cycle keys include email; UUID-backed contract-cycle keys do not.
 IF to_regclass('public.student_pack_finish_choices') IS NOT NULL THEN
  UPDATE public.student_pack_finish_choices SET student_email=new_address,
   cycle_key=CASE WHEN left(cycle_key,length('initial:'||old_address||':'))='initial:'||old_address||':'
    THEN 'initial:'||new_address||':'||substr(cycle_key,length('initial:'||old_address||':')+1) ELSE cycle_key END
   WHERE lower(trim(student_email))=old_address;
 END IF;
 IF to_regclass('public.student_mock_exam_reports') IS NOT NULL THEN
  UPDATE public.student_mock_exam_reports SET student_email=new_address,
   cycle_key=CASE WHEN left(cycle_key,length('initial:'||old_address||':'))='initial:'||old_address||':'
    THEN 'initial:'||new_address||':'||substr(cycle_key,length('initial:'||old_address||':')+1) ELSE cycle_key END
   WHERE lower(trim(student_email))=old_address;
 END IF;
 -- Links sent to the former address must not give access to the corrected account.
 IF to_regclass('public.password_reset_tokens') IS NOT NULL THEN
  UPDATE public.password_reset_tokens SET used_at=coalesce(used_at,now()) WHERE lower(trim(user_email))=old_address AND used_at IS NULL;
 END IF;
 -- Preserve attempted provider bodies and keys, cancel future delivery to the typo.
 IF to_regclass('public.student_milestone_emails') IS NOT NULL THEN
  UPDATE public.student_milestone_emails SET status='cancelled',claim_token=NULL,claimed_at=NULL,last_error='STUDENT_EMAIL_CORRECTED'
   WHERE student_email=old_address AND status IN ('pending','sending','failed');
 END IF;
 IF to_regclass('public.exam_question_reminder_emails') IS NOT NULL THEN
  UPDATE public.exam_question_reminder_emails SET status='cancelled',claim_token=NULL,claimed_at=NULL,last_error='STUDENT_EMAIL_CORRECTED'
   WHERE student_email=old_address AND status IN ('pending','sending','review');
 END IF;
 -- Its existing trigger creates a new J-5 reminder for a future exam at the new address.
 IF to_regclass('public.driving_exam_dates') IS NOT NULL THEN
  UPDATE public.driving_exam_dates SET student_email=new_address WHERE lower(trim(student_email))=old_address;
 END IF;
 -- Correct exam-slot ownership without changing dates, times or other candidates.
 FOR note IN SELECT id,notes FROM public.slots WHERE status='permis' AND left(notes,13)='PERMIS_JSON::' LOOP
  BEGIN parsed:=substr(note.notes,14)::jsonb; EXCEPTION WHEN invalid_text_representation THEN CONTINUE; END;
  IF jsonb_typeof(parsed->'candidates')='array' AND EXISTS(SELECT 1 FROM jsonb_array_elements(parsed->'candidates') c WHERE lower(trim(c->>'email'))=old_address) THEN
   SELECT jsonb_set(parsed,'{candidates}',jsonb_agg(CASE WHEN lower(trim(c->>'email'))=old_address THEN jsonb_set(c,'{email}',to_jsonb(new_address)) ELSE c END ORDER BY n))
    INTO parsed FROM jsonb_array_elements(parsed->'candidates') WITH ORDINALITY x(c,n);
   UPDATE public.slots SET notes='PERMIS_JSON::'||parsed::text WHERE id=note.id;
  END IF;
 END LOOP;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.correct_student_email_from_registration()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$ BEGIN
 IF NEW.user_email IS DISTINCT FROM OLD.user_email THEN
  UPDATE public.users SET email=NEW.user_email WHERE lower(trim(email))=lower(trim(OLD.user_email)) AND coalesce(is_admin,false)=false;
 END IF;
 RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS prepare_student_email_correction ON public.users;
CREATE TRIGGER prepare_student_email_correction BEFORE UPDATE OF email ON public.users FOR EACH ROW EXECUTE FUNCTION public.prepare_student_email_correction();
DROP TRIGGER IF EXISTS propagate_student_email_correction ON public.users;
CREATE TRIGGER propagate_student_email_correction AFTER UPDATE OF email ON public.users FOR EACH ROW EXECUTE FUNCTION public.propagate_student_email_correction();
DROP TRIGGER IF EXISTS correct_student_email_from_registration ON public.inscription_notifications;
CREATE TRIGGER correct_student_email_from_registration AFTER UPDATE OF user_email ON public.inscription_notifications
 FOR EACH ROW EXECUTE FUNCTION public.correct_student_email_from_registration();
REVOKE ALL ON FUNCTION public.prepare_student_email_correction(),public.propagate_student_email_correction(),public.correct_student_email_from_registration() FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.admin_correct_student_email(p_user_id text,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE student public.users%ROWTYPE; BEGIN
 PERFORM pg_advisory_xact_lock(20260908,1);
 SELECT * INTO student FROM public.users WHERE id::text=p_user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND'; END IF;
 UPDATE public.users SET email=lower(trim(p_email)) WHERE id=student.id;
 RETURN jsonb_build_object('ok',true,'id',student.id,'email',lower(trim(p_email)));
END $$;
REVOKE ALL ON FUNCTION public.admin_correct_student_email(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_correct_student_email(text,text) TO service_role;

-- A frozen request to the old address must never be retried with changed content
-- under its old Resend key. Reject that retry and retain its provider evidence.
DO $$ DECLARE source text; BEGIN
 IF to_regprocedure('public.exam_scheduled_email_context(uuid)') IS NOT NULL THEN
  source:=pg_get_functiondef('public.exam_scheduled_email_context(uuid)'::regprocedure);
  IF position('EXAM_EMAIL_ADDRESS_CHANGED' IN source)=0 THEN
   IF position($find$IF FOUND THEN RETURN jsonb_build_object('payload', v_payload); END IF;$find$ IN source)=0 THEN RAISE EXCEPTION 'EXAM_EMAIL_GUARD_REVIEW_REQUIRED'; END IF;
   source:=replace(source,$find$IF FOUND THEN RETURN jsonb_build_object('payload', v_payload); END IF;$find$,
    $replacement$IF FOUND THEN IF lower(trim(v_payload::jsonb->>'to')) IS DISTINCT FROM lower(trim(v_exam.student_email)) THEN RAISE EXCEPTION 'EXAM_EMAIL_ADDRESS_CHANGED'; END IF; RETURN jsonb_build_object('payload', v_payload); END IF;$replacement$);
   EXECUTE source;
  END IF;
 END IF;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
