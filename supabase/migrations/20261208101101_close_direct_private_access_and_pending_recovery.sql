BEGIN;

ALTER TABLE public.pending_registrations ADD COLUMN IF NOT EXISTS superseded_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS pending_registrations_active_user_uidx
    ON public.pending_registrations(lower(user_email)) WHERE superseded_at IS NULL;
DROP INDEX IF EXISTS public.pending_registrations_user_uidx;

-- App sessions terminate at Netlify. Old Supabase-signed sessions must also
-- lose access; changing the app signer alone does not invalidate their DB JWTs.
DO $acl$
DECLARE r record; c record; f record;
BEGIN
  FOR r IN
    WITH RECURSIVE protected(oid) AS (
      SELECT pc.oid FROM pg_class pc JOIN pg_namespace n ON n.oid=pc.relnamespace
      WHERE n.nspname='public' AND pc.relname=ANY(ARRAY['users','instructors','slots','reservations',
        'driving_exam_dates','exam_results','inscription_notifications','referrals','instructor_bonuses'])
      UNION
      SELECT rw.ev_class FROM protected p JOIN pg_depend d ON d.refobjid=p.oid
        AND d.classid='pg_rewrite'::regclass JOIN pg_rewrite rw ON rw.oid=d.objid
      WHERE rw.ev_class<>p.oid
    )
    SELECT pc.oid,n.nspname,pc.relname,pc.relkind FROM protected p JOIN pg_class pc ON pc.oid=p.oid
      JOIN pg_namespace n ON n.oid=pc.relnamespace WHERE n.nspname='public' AND pc.relkind IN ('r','p','v','m')
  LOOP
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE %I.%I FROM PUBLIC,anon,authenticated',r.nspname,r.relname);
    -- Table-level REVOKE does not remove grants made on individual columns.
    FOR c IN SELECT attname FROM pg_attribute WHERE attrelid=r.oid AND attnum>0 AND NOT attisdropped LOOP
      EXECUTE format('REVOKE ALL PRIVILEGES (%I) ON TABLE %I.%I FROM PUBLIC,anon,authenticated',c.attname,r.nspname,r.relname);
    END LOOP;
    EXECUTE format('GRANT ALL PRIVILEGES ON TABLE %I.%I TO service_role',r.nspname,r.relname);
    IF r.relkind IN ('r','p') THEN EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY',r.nspname,r.relname); END IF;
  END LOOP;
  FOR f IN SELECT p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname IN ('credit_referral_reward','credit_verified_referral')
  LOOP
    EXECUTE format('REVOKE ALL PRIVILEGES ON FUNCTION %s FROM PUBLIC,anon,authenticated',f.signature);
  END LOOP;
END $acl$;

-- Email ownership recovery covers unpaid registrations too. Keep every provider
-- reference and payment state: do not cancel another person's live checkout.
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

CREATE OR REPLACE FUNCTION public.consume_password_reset(p_token_hash text,p_password_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_email text; v_updated boolean:=false;
BEGIN
  IF p_password_hash IS NULL OR p_password_hash !~ '^scrypt\$' THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(20260908,1);
  UPDATE public.password_reset_tokens SET used_at=now()
    WHERE token_hash=p_token_hash AND used_at IS NULL AND expires_at>now() RETURNING user_email INTO v_email;
  IF v_email IS NULL THEN RETURN false; END IF;
  UPDATE public.users SET password_hash=p_password_hash WHERE lower(trim(email))=lower(trim(v_email));
  v_updated:=FOUND;
  UPDATE public.instructors SET password_hash=p_password_hash WHERE lower(trim(email))=lower(trim(v_email));
  v_updated:=v_updated OR FOUND;
  UPDATE public.pending_registrations SET profile=jsonb_set(coalesce(profile,'{}'::jsonb),'{password_hash}',to_jsonb(p_password_hash),true)
    WHERE lower(trim(user_email))=lower(trim(v_email));
  v_updated:=v_updated OR FOUND;
  IF NOT v_updated THEN RAISE EXCEPTION 'ACCOUNT_NOT_FOUND'; END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.consume_password_reset(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.consume_password_reset(text,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
