-- Capabilities only: no account is removed or archived by this migration.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
DECLARE original text; metadata record;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='users' AND column_name='account_deleted_at' AND data_type='timestamp with time zone') THEN
   RAISE EXCEPTION 'STUDENT_REMOVAL_ACCESS_REQUIRES_ACCOUNT_MIGRATION';
 END IF;
 SELECT p.prosrc,p.prosecdef,p.provolatile,l.lanname INTO metadata FROM pg_proc p JOIN pg_language l ON l.oid=p.prolang WHERE p.oid=to_regprocedure('public.current_app_role()');
 IF NOT FOUND OR metadata.prosecdef OR metadata.provolatile<>'s' OR metadata.lanname<>'sql' THEN
   RAISE EXCEPTION 'STUDENT_REMOVAL_ACCESS_ROLE_REQUIRES_REVIEW';
 END IF;
 original:=regexp_replace(lower(metadata.prosrc),'\s','','g');
 IF original<>regexp_replace(lower($body$SELECT COALESCE(current_setting('request.jwt.claims', true)::jsonb ->> 'app_role', '');$body$),'\s','','g')
    AND original<>regexp_replace(lower($body$-- STUDENT_REMOVAL_ACCESS_20261016
 SELECT CASE WHEN public.student_account_session_active()
   THEN coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'app_role','') ELSE '' END;$body$),'\s','','g') THEN
   RAISE EXCEPTION 'STUDENT_REMOVAL_ACCESS_ROLE_REQUIRES_REVIEW';
 END IF;
 IF to_regclass('public.student_parent_access') IS NOT NULL AND
    (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='student_parent_access' AND column_name IN ('student_email','status','revoked_at','code_hash','code_expires_at'))<>5 THEN
   RAISE EXCEPTION 'STUDENT_REMOVAL_ACCESS_PARENTS_REQUIRES_REVIEW';
 END IF;
END $preflight$;

CREATE OR REPLACE FUNCTION public.student_account_session_active()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp SET row_security=off AS $active$
 SELECT CASE
   WHEN coalesce(claims->>'role','')='service_role' OR coalesce(claims->>'app_role','') IN ('admin','instructor') THEN true
   WHEN coalesce(claims->>'app_role','')='student' THEN EXISTS (
     SELECT 1 FROM public.users u WHERE lower(trim(u.email))=lower(trim(claims->>'email'))
       AND u.account_deleted_at IS NULL
       AND (nullif(claims->'profile'->>'id','') IS NULL OR u.id::text=claims->'profile'->>'id')
   )
   -- Native Supabase JWTs do not carry app_role. An archived identity must
   -- also be denied there; all unrelated existing roles retain their rules.
   ELSE NOT EXISTS (SELECT 1 FROM public.users u WHERE lower(trim(u.email))=lower(trim(claims->>'email')) AND u.account_deleted_at IS NOT NULL)
 END
 FROM (SELECT coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb) claims) jwt;
$active$;
REVOKE ALL ON FUNCTION public.student_account_session_active() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.student_account_session_active() TO anon,authenticated,service_role;

-- SECURITY DEFINER RPCs using the historical role helper must also reject
-- previously issued student JWTs after account removal.
CREATE OR REPLACE FUNCTION public.current_app_role()
RETURNS text LANGUAGE sql STABLE AS $role$
 -- STUDENT_REMOVAL_ACCESS_20261016
 SELECT CASE WHEN public.student_account_session_active()
   THEN coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'app_role','') ELSE '' END;
$role$;

-- Restrictive policies add an AND condition. Existing policies, grants and
-- RLS-enabled flags are kept exactly as installed.
DO $policies$ DECLARE item record;
BEGIN
 FOR item IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relkind IN ('r','p') ORDER BY c.relname LOOP
   EXECUTE format('DROP POLICY IF EXISTS student_account_access_active ON public.%I',item.relname);
   EXECUTE format('CREATE POLICY student_account_access_active ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.student_account_session_active())) WITH CHECK ((SELECT public.student_account_session_active()))',item.relname);
 END LOOP;
END $policies$;

-- Revoke linked parent invitations/tokens in the same removal transaction,
-- including when the existing published parent handlers have not changed yet.
CREATE OR REPLACE FUNCTION public.revoke_parent_access_on_student_removal()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $parents$
BEGIN
 IF NEW.account_deleted_at IS NOT NULL AND OLD.account_deleted_at IS NULL AND to_regclass('public.student_parent_access') IS NOT NULL THEN
   EXECUTE 'UPDATE public.student_parent_access SET status=''revoked'',revoked_at=coalesce(revoked_at,now()),code_hash=NULL,code_expires_at=NULL WHERE lower(trim(student_email))=lower(trim($1)) AND (status<>''revoked'' OR revoked_at IS NULL OR code_hash IS NOT NULL OR code_expires_at IS NOT NULL)' USING NEW.email;
 END IF;
 RETURN NEW;
END $parents$;
REVOKE ALL ON FUNCTION public.revoke_parent_access_on_student_removal() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS revoke_parent_access_on_student_removal ON public.users;
CREATE TRIGGER revoke_parent_access_on_student_removal AFTER UPDATE OF account_deleted_at ON public.users
 FOR EACH ROW EXECUTE FUNCTION public.revoke_parent_access_on_student_removal();
NOTIFY pgrst,'reload schema';
COMMIT;
