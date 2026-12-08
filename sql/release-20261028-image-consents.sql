-- Local preparation only. Apply separately after explicit owner authorization.
-- No invitation, existing student record, lesson or balance is changed by this migration.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE IF NOT EXISTS public.student_image_consents (
    id uuid PRIMARY KEY,
    request_key uuid NOT NULL UNIQUE,
    student_email text NOT NULL CHECK (student_email = lower(trim(student_email))),
    snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
    document_version text NOT NULL CHECK (length(document_version) BETWEEN 1 AND 100),
    document_sha256 text NOT NULL CHECK (document_sha256 ~ '^[a-f0-9]{64}$'),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','revoked','superseded')),
    created_by text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    invite_expires_at timestamptz NOT NULL DEFAULT now() + interval '30 days',
    accepted_at timestamptz,
    declined_at timestamptz,
    revoked_at timestamptz,
    valid_until timestamptz,
    CHECK ((status <> 'accepted') OR (accepted_at IS NOT NULL AND valid_until = accepted_at + interval '24 months'))
);
CREATE INDEX IF NOT EXISTS student_image_consents_student_idx ON public.student_image_consents(student_email,created_at DESC);
CREATE TABLE IF NOT EXISTS public.student_image_consent_signers (
    id uuid PRIMARY KEY,
    consent_id uuid NOT NULL REFERENCES public.student_image_consents(id) ON DELETE CASCADE,
    role text NOT NULL CHECK (role IN ('student','representative')),
    ordinal integer NOT NULL CHECK (ordinal BETWEEN 0 AND 2),
    name text NOT NULL CHECK (length(name) BETWEEN 1 AND 220),
    email text NOT NULL CHECK (email = lower(trim(email))),
    token_sha256 text NOT NULL UNIQUE CHECK (token_sha256 ~ '^[a-f0-9]{64}$'),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','revoked')),
    email_status text NOT NULL DEFAULT 'sending' CHECK (email_status IN ('sending','sent','failed')),
    sent_at timestamptz,
    provider_id text,
    decided_at timestamptz,
    evidence jsonb,
    UNIQUE (consent_id,ordinal),
    UNIQUE (consent_id,email)
);
CREATE TABLE IF NOT EXISTS public.student_image_consent_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    consent_id uuid NOT NULL REFERENCES public.student_image_consents(id) ON DELETE CASCADE,
    signer_id uuid REFERENCES public.student_image_consent_signers(id) ON DELETE CASCADE,
    action text NOT NULL CHECK (action IN ('requested','accepted','declined','revoked','admin_revoked')),
    recorded_at timestamptz NOT NULL DEFAULT now(),
    document_version text NOT NULL,
    document_sha256 text NOT NULL,
    actor text NOT NULL,
    evidence jsonb
);

ALTER TABLE public.student_image_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_image_consent_signers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_image_consent_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.student_image_consents,public.student_image_consent_signers,public.student_image_consent_events FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.student_image_consents,public.student_image_consent_signers,public.student_image_consent_events TO service_role;

CREATE OR REPLACE FUNCTION public.image_consent_protect_snapshot()
RETURNS trigger LANGUAGE plpgsql SET search_path = public,pg_temp AS $$
BEGIN
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.request_key IS DISTINCT FROM OLD.request_key
        OR NEW.student_email IS DISTINCT FROM OLD.student_email OR NEW.snapshot IS DISTINCT FROM OLD.snapshot
        OR NEW.document_version IS DISTINCT FROM OLD.document_version OR NEW.document_sha256 IS DISTINCT FROM OLD.document_sha256
        OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at
        OR NEW.invite_expires_at IS DISTINCT FROM OLD.invite_expires_at THEN RAISE EXCEPTION 'IMAGE_CONSENT_SNAPSHOT_IMMUTABLE'; END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS image_consent_protect_snapshot ON public.student_image_consents;
CREATE TRIGGER image_consent_protect_snapshot BEFORE UPDATE ON public.student_image_consents FOR EACH ROW EXECUTE FUNCTION public.image_consent_protect_snapshot();

CREATE OR REPLACE FUNCTION public.image_consent_create(
    p_id uuid,p_request_key uuid,p_student_email text,p_snapshot jsonb,p_document_version text,p_document_sha256 text,p_signers jsonb,p_admin_email text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public,pg_temp SET statement_timeout = '5s' AS $$
DECLARE v_row public.student_image_consents; v_signer jsonb; v_count integer; v_minor boolean;
BEGIN
    IF p_id IS NULL OR p_request_key IS NULL OR p_student_email IS NULL OR p_student_email <> lower(trim(p_student_email))
        OR length(p_student_email)>254 OR p_student_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
        OR p_document_sha256 IS NULL OR p_document_sha256 !~ '^[a-f0-9]{64}$' OR p_document_version IS DISTINCT FROM 'breteuil-image-voix-20261028-v2'
        OR nullif(trim(p_admin_email),'') IS NULL OR p_snapshot IS NULL OR jsonb_typeof(p_snapshot) <> 'object' OR octet_length(p_snapshot::text)>15000
        OR p_snapshot->'student'->>'email' IS DISTINCT FROM p_student_email
        OR p_snapshot->'scope'->>'paid_ads' IS DISTINCT FROM 'false' OR p_snapshot->'scope'->>'duration_months' IS DISTINCT FROM '24'
        OR p_signers IS NULL OR jsonb_typeof(p_signers) <> 'array' THEN RAISE EXCEPTION 'IMAGE_CONSENT_INVALID_REQUEST'; END IF;
    PERFORM pg_advisory_xact_lock(20261028,hashtext(p_student_email));
    SELECT * INTO v_row FROM public.student_image_consents WHERE request_key=p_request_key;
    IF FOUND THEN
        IF v_row.student_email <> p_student_email OR v_row.document_sha256 <> p_document_sha256 THEN RAISE EXCEPTION 'IMAGE_CONSENT_IDEMPOTENCY_CONFLICT'; END IF;
        RETURN jsonb_build_object('created',false,'reason','already_requested','id',v_row.id);
    END IF;
    SELECT * INTO v_row FROM public.student_image_consents WHERE student_email=p_student_email
        AND ((status='pending' AND invite_expires_at>now()) OR (status='accepted' AND valid_until>now() AND document_sha256=p_document_sha256))
        ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
    IF FOUND THEN RETURN jsonb_build_object('created',false,'reason','already_requested','id',v_row.id); END IF;
    SELECT count(*) INTO v_count FROM public.student_image_consents WHERE student_email=p_student_email AND created_at>now()-interval '24 hours';
    IF v_count>=3 OR EXISTS (SELECT 1 FROM public.student_image_consents WHERE student_email=p_student_email AND created_at>now()-interval '2 minutes') THEN
        RAISE EXCEPTION 'IMAGE_CONSENT_RATE_LIMIT'; END IF;
    v_minor := (p_snapshot->>'requires_representative')::boolean;
    IF v_minor IS NULL OR (v_minor AND (p_snapshot->>'authority_verified' IS DISTINCT FROM 'true'
        OR p_snapshot->>'authority_mode' NOT IN ('joint','sole') OR nullif(trim(p_snapshot->>'authority_reference'),'') IS NULL)) THEN
        RAISE EXCEPTION 'IMAGE_CONSENT_AUTHORITY_REQUIRED'; END IF;
    v_count := CASE WHEN NOT v_minor THEN 1 WHEN p_snapshot->>'authority_mode'='joint' THEN 3 ELSE 2 END;
    IF jsonb_array_length(p_signers)<>v_count OR (SELECT count(*) FROM jsonb_array_elements(p_signers) s WHERE s->>'role'='student')<>1
        OR (SELECT count(*) FROM jsonb_array_elements(p_signers) s WHERE s->>'role'='representative')<>v_count-1
        OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_signers) s WHERE s->>'role'='student' AND s->>'email'=p_student_email AND s->>'ordinal'='0') THEN
        RAISE EXCEPTION 'IMAGE_CONSENT_SIGNERS_REQUIRED'; END IF;
    INSERT INTO public.student_image_consents(id,request_key,student_email,snapshot,document_version,document_sha256,created_by)
        VALUES(p_id,p_request_key,p_student_email,p_snapshot,p_document_version,p_document_sha256,p_admin_email);
    FOR v_signer IN SELECT value FROM jsonb_array_elements(p_signers) LOOP
        IF v_signer->>'token_sha256' !~ '^[a-f0-9]{64}$' OR nullif(trim(v_signer->>'name'),'') IS NULL
            OR v_signer->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN RAISE EXCEPTION 'IMAGE_CONSENT_INVALID_SIGNER'; END IF;
        INSERT INTO public.student_image_consent_signers(id,consent_id,role,ordinal,name,email,token_sha256)
            VALUES((v_signer->>'id')::uuid,p_id,v_signer->>'role',(v_signer->>'ordinal')::integer,v_signer->>'name',v_signer->>'email',v_signer->>'token_sha256');
    END LOOP;
    INSERT INTO public.student_image_consent_events(consent_id,action,document_version,document_sha256,actor)
        VALUES(p_id,'requested',p_document_version,p_document_sha256,p_admin_email);
    RETURN jsonb_build_object('created',true,'id',p_id);
END $$;

CREATE OR REPLACE FUNCTION public.image_consent_finish_email(p_signer_id uuid,p_state text,p_provider_id text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public,pg_temp AS $$
BEGIN
    IF p_state IS NULL OR p_state NOT IN ('sent','failed') THEN RAISE EXCEPTION 'INVALID_EMAIL_STATE'; END IF;
    UPDATE public.student_image_consent_signers SET email_status=p_state,
        sent_at=CASE WHEN p_state='sent' THEN now() ELSE NULL END,provider_id=left(p_provider_id,200)
        WHERE id=p_signer_id AND email_status='sending';
    RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION public.image_consent_decide(
    p_consent_id uuid,p_signer_id uuid,p_action text,p_document_version text,p_document_sha256 text,p_identity_confirmed boolean,p_consent boolean,p_evidence jsonb
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public,pg_temp SET statement_timeout = '5s' AS $$
DECLARE v_row public.student_image_consents; v_signer public.student_image_consent_signers;
BEGIN
    IF p_action IS NULL OR p_action NOT IN ('accept','decline','revoke') OR octet_length(coalesce(p_evidence,'{}')::text)>2000 THEN RAISE EXCEPTION 'IMAGE_CONSENT_INVALID_DECISION'; END IF;
    SELECT * INTO v_row FROM public.student_image_consents WHERE id=p_consent_id FOR UPDATE;
    IF NOT FOUND THEN RETURN 'not_found'; END IF;
    SELECT * INTO v_signer FROM public.student_image_consent_signers WHERE id=p_signer_id AND consent_id=p_consent_id FOR UPDATE;
    IF NOT FOUND THEN RETURN 'not_found'; END IF;
    IF p_document_version IS DISTINCT FROM v_row.document_version OR p_document_sha256 IS DISTINCT FROM v_row.document_sha256 THEN RETURN 'document_changed'; END IF;
    IF p_action='revoke' THEN
        IF v_signer.status='revoked' THEN RETURN 'recorded'; END IF;
        IF v_signer.status<>'accepted' OR v_row.status IN ('declined','revoked','superseded') THEN RETURN 'status_changed'; END IF;
        UPDATE public.student_image_consent_signers SET status='revoked',decided_at=now(),evidence=coalesce(p_evidence,'{}') WHERE id=v_signer.id;
        UPDATE public.student_image_consents SET status='revoked',revoked_at=now() WHERE id=v_row.id;
    ELSE
        IF p_action='accept' AND (p_identity_confirmed IS NOT TRUE OR p_consent IS NOT TRUE) THEN RETURN 'explicit_consent_required'; END IF;
        IF v_signer.status=(CASE WHEN p_action='accept' THEN 'accepted' ELSE 'declined' END) THEN RETURN 'recorded'; END IF;
        IF v_row.status<>'pending' OR v_signer.status<>'pending' THEN RETURN 'status_changed'; END IF;
        IF v_row.invite_expires_at<=now() THEN RETURN 'expired'; END IF;
        UPDATE public.student_image_consent_signers SET status=CASE WHEN p_action='accept' THEN 'accepted' ELSE 'declined' END,
            decided_at=now(),evidence=coalesce(p_evidence,'{}')||jsonb_build_object('identity_confirmed',p_identity_confirmed,'explicit_consent',p_consent,
                'document_version',v_row.document_version,'document_sha256',v_row.document_sha256) WHERE id=v_signer.id;
        IF p_action='decline' THEN UPDATE public.student_image_consents SET status='declined',declined_at=now() WHERE id=v_row.id;
        ELSIF NOT EXISTS(SELECT 1 FROM public.student_image_consent_signers WHERE consent_id=v_row.id AND status<>'accepted') THEN
            UPDATE public.student_image_consents SET status='accepted',accepted_at=now(),valid_until=now()+interval '24 months' WHERE id=v_row.id;
        END IF;
    END IF;
    INSERT INTO public.student_image_consent_events(consent_id,signer_id,action,document_version,document_sha256,actor,evidence)
        VALUES(v_row.id,v_signer.id,CASE p_action WHEN 'accept' THEN 'accepted' WHEN 'decline' THEN 'declined' ELSE 'revoked' END,
            v_row.document_version,v_row.document_sha256,v_signer.email,coalesce(p_evidence,'{}'));
    RETURN 'recorded';
END $$;

CREATE OR REPLACE FUNCTION public.image_consent_admin_revoke(p_consent_id uuid,p_admin_email text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public,pg_temp AS $$
DECLARE v_row public.student_image_consents;
BEGIN
    SELECT * INTO v_row FROM public.student_image_consents WHERE id=p_consent_id FOR UPDATE;
    IF NOT FOUND OR v_row.status NOT IN ('pending','accepted') THEN RETURN false; END IF;
    IF nullif(trim(p_admin_email),'') IS NULL THEN RAISE EXCEPTION 'ADMIN_IDENTITY_REQUIRED'; END IF;
    UPDATE public.student_image_consents SET status='revoked',revoked_at=now() WHERE id=v_row.id;
    INSERT INTO public.student_image_consent_events(consent_id,action,document_version,document_sha256,actor)
        VALUES(v_row.id,'admin_revoked',v_row.document_version,v_row.document_sha256,p_admin_email);
    RETURN true;
END $$;

-- Retention maintenance; not scheduled or executed by this migration.
CREATE OR REPLACE FUNCTION public.purge_student_image_consents()
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = public,pg_temp AS $$
DECLARE v_count bigint;
BEGIN
    WITH deleted AS (DELETE FROM public.student_image_consents c WHERE
        (c.status='pending' AND c.invite_expires_at<now()-interval '60 days' AND NOT EXISTS
            (SELECT 1 FROM public.student_image_consent_signers s WHERE s.consent_id=c.id AND s.status<>'pending'))
        OR coalesce(c.revoked_at,c.declined_at,c.valid_until,c.invite_expires_at)<now()-interval '5 years' RETURNING 1)
    SELECT count(*) INTO v_count FROM deleted;
    RETURN v_count;
END $$;

REVOKE ALL ON FUNCTION public.image_consent_protect_snapshot() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.image_consent_create(uuid,uuid,text,jsonb,text,text,jsonb,text),public.image_consent_finish_email(uuid,text,text),
    public.image_consent_decide(uuid,uuid,text,text,text,boolean,boolean,jsonb),public.image_consent_admin_revoke(uuid,text),public.purge_student_image_consents() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.image_consent_create(uuid,uuid,text,jsonb,text,text,jsonb,text),public.image_consent_finish_email(uuid,text,text),
    public.image_consent_decide(uuid,uuid,text,text,text,boolean,boolean,jsonb),public.image_consent_admin_revoke(uuid,text),public.purge_student_image_consents() TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
