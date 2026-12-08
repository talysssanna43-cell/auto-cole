-- Prepared only: staff have no direct database/browser access and no admin JWT.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE IF NOT EXISTS public.staff_accounts (
 id uuid PRIMARY KEY, prenom text NOT NULL, nom text NOT NULL,
 email text NOT NULL CHECK(email=lower(trim(email))), telephone text NOT NULL DEFAULT '',
 role text NOT NULL CHECK(role IN ('secretary','marketing')),
 password_hash text NOT NULL CHECK(password_hash LIKE 'scrypt$%'),
 is_active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS staff_accounts_email_unique ON public.staff_accounts(lower(email));
ALTER TABLE public.staff_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.staff_accounts FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON public.staff_accounts TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
