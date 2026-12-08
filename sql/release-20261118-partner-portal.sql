-- Local preparation. No account, invitation or historical attribution is created.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE public.partner_organizations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL CHECK(length(name) BETWEEN 2 AND 180),
 email text NOT NULL UNIQUE CHECK(email=lower(trim(email))), telephone text NOT NULL,
 prenom text NOT NULL, nom text NOT NULL, address text NOT NULL,
 password_hash text NOT NULL, is_active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL
);
CREATE TABLE public.partner_candidates (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.partner_organizations(id),
 prenom text NOT NULL, nom text NOT NULL, email text NOT NULL, telephone text NOT NULL,
 student_id text, linked_at timestamptz, linked_by text,
 referred_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL,
 UNIQUE(organization_id,email), UNIQUE(student_id),
 CHECK ((student_id IS NULL AND linked_at IS NULL AND linked_by IS NULL)
   OR (student_id IS NOT NULL AND linked_at IS NOT NULL AND linked_by IS NOT NULL))
);
CREATE TABLE public.partner_quotes (
 id uuid PRIMARY KEY, organization_id uuid NOT NULL REFERENCES public.partner_organizations(id),
 candidate_id uuid NOT NULL REFERENCES public.partner_candidates(id),
 reference text NOT NULL UNIQUE, quote jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL
);
CREATE INDEX ON public.partner_candidates(organization_id,referred_at);
CREATE INDEX ON public.partner_quotes(organization_id,created_at);
ALTER TABLE public.partner_organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_quotes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.partner_organizations,public.partner_candidates,public.partner_quotes FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.partner_organizations,public.partner_candidates,public.partner_quotes TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
