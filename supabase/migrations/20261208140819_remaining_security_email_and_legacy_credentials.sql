-- Preserve historical records and credentials while retiring plaintext registration history.
ALTER TABLE public.inscription_notifications ADD COLUMN IF NOT EXISTS legacy_password_hash text;
CREATE OR REPLACE FUNCTION public.reject_plaintext_registration_password()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
 IF NEW.user_password IS NOT NULL THEN RAISE EXCEPTION 'PLAINTEXT_REGISTRATION_PASSWORD_DISABLED'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER reject_plaintext_registration_password BEFORE INSERT OR UPDATE OF user_password
 ON public.inscription_notifications FOR EACH ROW EXECUTE FUNCTION public.reject_plaintext_registration_password();

CREATE OR REPLACE FUNCTION public.migrate_legacy_registration_credential(p_id text,p_expected_digest text,p_password_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_plain text;v_existing text;
BEGIN
 PERFORM pg_advisory_xact_lock(20260908,1);
 SELECT user_password,legacy_password_hash INTO v_plain,v_existing FROM public.inscription_notifications WHERE id::text=p_id FOR UPDATE;
 IF NOT FOUND OR v_plain IS NULL THEN RETURN false; END IF;
 IF encode(sha256(convert_to(v_plain,'UTF8')),'hex') IS DISTINCT FROM p_expected_digest THEN RETURN false; END IF;
 IF p_password_hash IS NULL OR p_password_hash !~ '^scrypt\
 UPDATE public.inscription_notifications SET legacy_password_hash=coalesce(v_existing,p_password_hash),user_password=NULL WHERE id::text=p_id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.migrate_legacy_registration_credential(text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.migrate_legacy_registration_credential(text,text,text) TO service_role;
REVOKE ALL ON FUNCTION public.reject_plaintext_registration_password() FROM PUBLIC,anon,authenticated;

-- Reserve partner identities at the shared database boundary, including payment activation and admin paths.
CREATE OR REPLACE FUNCTION public.guard_student_partner_email()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_email text:=lower(trim(NEW.email));v_conflict boolean;
BEGIN
 IF TG_OP='UPDATE' AND lower(trim(OLD.email)) IS NOT DISTINCT FROM v_email AND (TG_TABLE_NAME<>'partner_organization_members' OR (to_jsonb(OLD)->>'status') IS NOT DISTINCT FROM (to_jsonb(NEW)->>'status')) THEN RETURN NEW; END IF;
 IF v_email IS NULL OR v_email='' THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('student-partner-email:'||v_email,0));
 IF TG_TABLE_NAME='users' THEN
   IF to_regclass('public.partner_organizations') IS NOT NULL THEN
     EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.partner_organizations WHERE lower(trim(email))=$1)' INTO v_conflict USING v_email;
     IF v_conflict THEN RAISE EXCEPTION 'ACCOUNT_EXISTS'; END IF;
   END IF;
   IF to_regclass('public.partner_organization_members') IS NOT NULL THEN
     EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.partner_organization_members WHERE lower(trim(email))=$1 AND status IN (''active'',''pending''))' INTO v_conflict USING v_email;
     IF v_conflict THEN RAISE EXCEPTION 'ACCOUNT_EXISTS'; END IF;
   END IF;
 ELSE
   IF TG_TABLE_NAME='partner_organization_members' AND coalesce(to_jsonb(NEW)->>'status','') NOT IN ('active','pending') THEN RETURN NEW; END IF;
   SELECT EXISTS(SELECT 1 FROM public.users WHERE lower(trim(email))=v_email) INTO v_conflict;
   IF v_conflict THEN RAISE EXCEPTION 'ACCOUNT_EXISTS'; END IF;
 END IF;
 RETURN NEW;
END $$;
DO $$ DECLARE t text;BEGIN
 FOREACH t IN ARRAY ARRAY['users','partner_organizations','partner_organization_members'] LOOP
   IF to_regclass('public.'||t) IS NOT NULL THEN
     EXECUTE format('CREATE TRIGGER guard_student_partner_email BEFORE INSERT OR UPDATE OF %s ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_student_partner_email()',CASE WHEN t='partner_organization_members' THEN 'email,status' ELSE 'email' END,t);
   END IF;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.guard_student_partner_email() FROM PUBLIC,anon,authenticated;
 THEN RETURN false; END IF;
 UPDATE public.inscription_notifications SET legacy_password_hash=coalesce(v_existing,p_password_hash),user_password=NULL WHERE id::text=p_id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.migrate_legacy_registration_credential(text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.migrate_legacy_registration_credential(text,text,text) TO service_role;
REVOKE ALL ON FUNCTION public.reject_plaintext_registration_password() FROM PUBLIC,anon,authenticated;

-- Reserve partner identities at the shared database boundary, including payment activation and admin paths.
CREATE OR REPLACE FUNCTION public.guard_student_partner_email()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_email text:=lower(trim(NEW.email));v_conflict boolean;
BEGIN
 IF TG_OP='UPDATE' AND lower(trim(OLD.email)) IS NOT DISTINCT FROM v_email AND (TG_TABLE_NAME<>'partner_organization_members' OR (to_jsonb(OLD)->>'status') IS NOT DISTINCT FROM (to_jsonb(NEW)->>'status')) THEN RETURN NEW; END IF;
 IF v_email IS NULL OR v_email='' THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('student-partner-email:'||v_email,0));
 IF TG_TABLE_NAME='users' THEN
   IF to_regclass('public.partner_organizations') IS NOT NULL THEN
     EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.partner_organizations WHERE lower(trim(email))=$1)' INTO v_conflict USING v_email;
     IF v_conflict THEN RAISE EXCEPTION 'ACCOUNT_EXISTS'; END IF;
   END IF;
   IF to_regclass('public.partner_organization_members') IS NOT NULL THEN
     EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.partner_organization_members WHERE lower(trim(email))=$1 AND status IN (''active'',''pending''))' INTO v_conflict USING v_email;
     IF v_conflict THEN RAISE EXCEPTION 'ACCOUNT_EXISTS'; END IF;
   END IF;
 ELSE
   IF TG_TABLE_NAME='partner_organization_members' AND coalesce(to_jsonb(NEW)->>'status','') NOT IN ('active','pending') THEN RETURN NEW; END IF;
   SELECT EXISTS(SELECT 1 FROM public.users WHERE lower(trim(email))=v_email) INTO v_conflict;
   IF v_conflict THEN RAISE EXCEPTION 'ACCOUNT_EXISTS'; END IF;
 END IF;
 RETURN NEW;
END $$;
DO $$ DECLARE t text;BEGIN
 FOREACH t IN ARRAY ARRAY['users','partner_organizations','partner_organization_members'] LOOP
   IF to_regclass('public.'||t) IS NOT NULL THEN
     EXECUTE format('CREATE TRIGGER guard_student_partner_email BEFORE INSERT OR UPDATE OF %s ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_student_partner_email()',CASE WHEN t='partner_organization_members' THEN 'email,status' ELSE 'email' END,t);
   END IF;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.guard_student_partner_email() FROM PUBLIC,anon,authenticated;
