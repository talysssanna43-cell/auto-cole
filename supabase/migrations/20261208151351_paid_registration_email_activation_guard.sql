BEGIN;
-- This marker is written only by trusted checkout handlers after mailbox proof.
-- Old paid attempts without proof enter the existing manual reconciliation path.
CREATE OR REPLACE FUNCTION public.guard_pending_registration_email_proof()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
 IF nullif(NEW.profile->>'registration_email_verified_at','') IS NULL THEN
   RAISE EXCEPTION 'REGISTRATION_EMAIL_VERIFICATION_REQUIRED';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER pending_registration_email_proof_before_insert
BEFORE INSERT ON public.pending_registrations FOR EACH ROW
EXECUTE FUNCTION public.guard_pending_registration_email_proof();
CREATE OR REPLACE FUNCTION public.activate_pending_registration_account(
  p_reference text,p_data jsonb,p_paid_amount numeric,p_provider text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE r public.pending_registrations%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(20260908,1);
  SELECT * INTO r FROM public.pending_registrations WHERE stripe_payment_intent_id=p_reference FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PENDING_REGISTRATION_NOT_FOUND'; END IF;
  IF EXISTS(SELECT 1 FROM public.stripe_payment_ledger l WHERE l.payment_reference=p_reference
      AND lower(trim(l.user_email))=lower(trim(r.user_email)) AND l.amount=p_paid_amount AND l.source='registration') THEN
    RETURN jsonb_build_object('state','already_recorded');
  END IF;
  IF r.superseded_at IS NOT NULL OR nullif(r.profile->>'registration_email_verified_at','') IS NULL THEN
    IF r.payment_review_required_at IS NULL THEN
      INSERT INTO public.contact_requests(prenom,nom,email,telephone,sujet,message,newsletter,checkin_eligible,status)
      VALUES('Paiement','À vérifier',r.user_email,NULL,'autre',
        format('PAYMENT_REVIEW : paiement %s reçu sur une inscription remplacée ou sans confirmation d’adresse e-mail. Référence %s ; montant reçu %s EUR. Aucun forfait obsolète activé. Rapprocher le paiement avec le dossier avant toute action.',p_provider,p_reference,p_paid_amount),
        false,false,'nouveau');
      UPDATE public.pending_registrations SET payment_review_required_at=now() WHERE stripe_payment_intent_id=p_reference;
    END IF;
    RETURN jsonb_build_object('state','review_required');
  END IF;
  UPDATE public.pending_registrations SET fulfillment_locked=true WHERE stripe_payment_intent_id=p_reference;
  INSERT INTO public.users(prenom,nom,email,telephone,date_nais,adresse,code_postal,ville,numero_neph,
      contract_student_details,contract_purchase_snapshot,password_hash,forfait,hours_goal,transmission_type,lesson_unit_minutes)
  VALUES(p_data->>'prenom',p_data->>'nom',r.user_email,p_data->>'telephone',(p_data->>'date_nais')::date,
      p_data->>'adresse',p_data->>'code_postal',p_data->>'ville',p_data->>'numero_neph',
      p_data->'contract_student_details',p_data->'contract_purchase_snapshot',r.profile->>'password_hash',r.pack,
      coalesce(r.hours_purchased,0),r.transmission_type,coalesce(r.lesson_unit_minutes,(r.profile->>'lesson_unit_minutes')::integer,45))
  ON CONFLICT(email) DO NOTHING;
  RETURN jsonb_build_object('state','activated');
END $$;
REVOKE ALL ON FUNCTION public.activate_pending_registration_account(text,jsonb,numeric,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.activate_pending_registration_account(text,jsonb,numeric,text) TO service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
