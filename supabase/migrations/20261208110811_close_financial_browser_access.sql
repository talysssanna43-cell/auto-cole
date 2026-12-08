BEGIN;
DO $acl$
DECLARE r record; c record;
BEGIN
  FOR r IN
    WITH RECURSIVE protected(oid) AS (
      SELECT pc.oid FROM pg_class pc JOIN pg_namespace n ON n.oid=pc.relnamespace
      WHERE n.nspname='public' AND pc.relname IN ('payments','invoices')
      UNION
      SELECT rw.ev_class FROM protected p JOIN pg_depend d ON d.refobjid=p.oid
        AND d.classid='pg_rewrite'::regclass JOIN pg_rewrite rw ON rw.oid=d.objid WHERE rw.ev_class<>p.oid
    )
    SELECT pc.oid,n.nspname,pc.relname FROM protected p JOIN pg_class pc ON pc.oid=p.oid
      JOIN pg_namespace n ON n.oid=pc.relnamespace WHERE n.nspname='public' AND pc.relkind IN ('r','p','v','m')
  LOOP
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE %I.%I FROM PUBLIC,anon,authenticated',r.nspname,r.relname);
    FOR c IN SELECT attname FROM pg_attribute WHERE attrelid=r.oid AND attnum>0 AND NOT attisdropped LOOP
      EXECUTE format('REVOKE ALL PRIVILEGES (%I) ON TABLE %I.%I FROM PUBLIC,anon,authenticated',c.attname,r.nspname,r.relname);
    END LOOP;
    EXECUTE format('GRANT ALL PRIVILEGES ON TABLE %I.%I TO service_role',r.nspname,r.relname);
  END LOOP;
END $acl$;
ALTER TABLE public.pending_registrations ADD COLUMN IF NOT EXISTS fulfillment_locked boolean NOT NULL DEFAULT false;
ALTER TABLE public.pending_registrations ADD COLUMN IF NOT EXISTS payment_review_required_at timestamptz;
CREATE OR REPLACE FUNCTION public.replace_pending_registration(
  p_registration jsonb,p_previous_reference text,p_previous_password_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE v_email text:=lower(trim(p_registration->>'user_email')); old_row public.pending_registrations%ROWTYPE;
BEGIN
  IF v_email IS NULL OR length(v_email)>320 OR position('@' in v_email)<2
     OR p_registration->'profile'->>'password_hash' IS NULL THEN RAISE EXCEPTION 'INVALID_REGISTRATION'; END IF;
  PERFORM pg_advisory_xact_lock(20260908,1);
  SELECT * INTO old_row FROM public.pending_registrations
    WHERE lower(user_email)=v_email AND superseded_at IS NULL FOR UPDATE;
  IF (FOUND AND (old_row.stripe_payment_intent_id IS DISTINCT FROM p_previous_reference
      OR old_row.profile->>'password_hash' IS DISTINCT FROM p_previous_password_hash))
     OR (NOT FOUND AND p_previous_reference IS NOT NULL) THEN RAISE EXCEPTION 'REGISTRATION_ALREADY_STARTED'; END IF;
  IF old_row.fulfillment_locked IS TRUE THEN RAISE EXCEPTION 'PAYMENT_ALREADY_PROCESSING'; END IF;
  IF old_row.stripe_payment_intent_id IS NOT NULL THEN
    UPDATE public.pending_registrations SET superseded_at=now()
      WHERE stripe_payment_intent_id=old_row.stripe_payment_intent_id AND superseded_at IS NULL;
  END IF;
  INSERT INTO public.pending_registrations(stripe_payment_intent_id,user_email,profile,pack,pack_label,hours_purchased,
      lesson_unit_minutes,transmission_type,amount,expires_at)
    VALUES(p_registration->>'stripe_payment_intent_id',v_email,p_registration->'profile',p_registration->>'pack',
      p_registration->>'pack_label',(p_registration->>'hours_purchased')::numeric,(p_registration->>'lesson_unit_minutes')::integer,
      p_registration->>'transmission_type',(p_registration->>'amount')::numeric,(p_registration->>'expires_at')::timestamptz);
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.replace_pending_registration(jsonb,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.replace_pending_registration(jsonb,text,text) TO service_role;
-- Account creation and replacement use the same lock. A verified payment freezes
-- its reference before creating any account; a late superseded capture is kept
-- for reconciliation, never turned into the obsolete entitlement.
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
  IF r.superseded_at IS NOT NULL THEN
    IF r.payment_review_required_at IS NULL THEN
      INSERT INTO public.contact_requests(prenom,nom,email,telephone,sujet,message,newsletter,checkin_eligible,status)
      VALUES('Paiement','À vérifier',r.user_email,NULL,'autre',
        format('PAYMENT_REVIEW : paiement %s reçu sur une inscription remplacée. Référence %s ; montant reçu %s EUR. Aucun forfait obsolète activé. Rapprocher le paiement avec le dossier avant toute action.',p_provider,p_reference,p_paid_amount),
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

-- Only the trusted SQL service role may supply application role context.
CREATE OR REPLACE FUNCTION public.app_backend_request()
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT current_setting('role',true)='service_role';
$$;
CREATE OR REPLACE FUNCTION public.current_app_role()
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT CASE WHEN public.app_backend_request() THEN coalesce(nullif(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'app_role',''),'admin') ELSE '' END;
$$;
CREATE OR REPLACE FUNCTION public.current_app_email()
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT CASE WHEN public.app_backend_request() THEN lower(nullif(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'email','')) ELSE '' END;
$$;
CREATE OR REPLACE FUNCTION public.current_app_instructor()
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT CASE WHEN public.app_backend_request() THEN nullif(nullif(current_setting('request.jwt.claims',true),'')::jsonb->'profile'->>'instructor_name','') ELSE '' END;
$$;
REVOKE ALL ON FUNCTION public.app_backend_request(),public.current_app_role(),public.current_app_email(),public.current_app_instructor() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_backend_request(),public.current_app_role(),public.current_app_email(),public.current_app_instructor() TO anon,authenticated,service_role;

COMMIT;
