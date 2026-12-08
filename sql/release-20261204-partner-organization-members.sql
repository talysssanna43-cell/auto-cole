-- Comptes nominatifs des collaborateurs. Conserve les comptes principaux existants.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.partner_organization_members (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES public.partner_organizations(id),
    prenom text NOT NULL CHECK (char_length(btrim(prenom)) BETWEEN 1 AND 100),
    nom text NOT NULL CHECK (char_length(btrim(nom)) BETWEEN 1 AND 100),
    email text NOT NULL CHECK (email = lower(btrim(email)) AND char_length(email) BETWEEN 3 AND 254),
    telephone text NOT NULL DEFAULT '' CHECK (char_length(telephone) <= 40),
    status text NOT NULL CHECK (status IN ('pending', 'active', 'revoked')),
    invitation_token_hash text UNIQUE CHECK (invitation_token_hash ~ '^[0-9a-f]{64}$'),
    invitation_expires_at timestamptz NOT NULL,
    password_hash text,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    activated_at timestamptz,
    revoked_at timestamptz,
    CHECK (
        (status = 'pending' AND invitation_token_hash IS NOT NULL AND password_hash IS NULL AND activated_at IS NULL AND revoked_at IS NULL)
        OR (status = 'active' AND invitation_token_hash IS NULL AND password_hash IS NOT NULL AND activated_at IS NOT NULL AND revoked_at IS NULL)
        OR (status = 'revoked' AND invitation_token_hash IS NULL AND password_hash IS NULL AND revoked_at IS NOT NULL)
    )
);
CREATE UNIQUE INDEX partner_organization_members_current_email
    ON public.partner_organization_members(email) WHERE status IN ('pending', 'active');
CREATE INDEX partner_organization_members_org
    ON public.partner_organization_members(organization_id, created_at, id);

CREATE TABLE public.partner_organization_member_access_audit (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    member_id uuid NOT NULL REFERENCES public.partner_organization_members(id),
    actor_email text NOT NULL,
    action text NOT NULL CHECK (action IN ('invited', 'activated', 'revoked')),
    occurred_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
CREATE INDEX partner_organization_member_access_audit_member
    ON public.partner_organization_member_access_audit(member_id, occurred_at);

ALTER TABLE public.partner_organization_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_organization_member_access_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.partner_organization_members, public.partner_organization_member_access_audit
    FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.partner_organization_members, public.partner_organization_member_access_audit TO service_role;

CREATE FUNCTION public.partner_organization_member_active(p_organization_id uuid, p_email text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$
    SELECT EXISTS (
        SELECT FROM public.partner_organization_members m
        JOIN public.partner_organizations o ON o.id = m.organization_id
        WHERE m.organization_id = p_organization_id AND m.email = lower(btrim(p_email))
            AND m.status = 'active' AND o.is_active
    );
$$;

CREATE FUNCTION public.partner_member_email_in_use(p_email text)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF EXISTS (SELECT FROM public.users u WHERE lower(btrim(u.email)) = p_email)
        OR EXISTS (SELECT FROM public.instructors i WHERE lower(btrim(i.email)) = p_email)
        OR EXISTS (SELECT FROM public.partner_organizations o WHERE o.email = p_email)
    THEN RETURN true; END IF;
    -- A pending provider transaction can still complete while its registration row exists.
    IF to_regclass('public.pending_registrations') IS NOT NULL THEN
        IF EXISTS (SELECT FROM public.pending_registrations r WHERE lower(r.user_email) = p_email) THEN RETURN true; END IF;
    END IF;
    IF EXISTS (
        SELECT FROM public.inscription_notifications n
        WHERE lower(n.user_email) = p_email AND n.status IN ('pending', 'approved')
    ) THEN RETURN true; END IF;
    IF to_regclass('public.staff_accounts') IS NOT NULL THEN
        RETURN EXISTS (SELECT FROM public.staff_accounts s WHERE lower(btrim(s.email)) = p_email);
    END IF;
    RETURN false;
END;
$$;

-- Serialize reservations of an email with concurrent writes in the existing account tables.
CREATE FUNCTION public.reject_partner_member_email_collision()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_email text := lower(btrim(to_jsonb(NEW)->>TG_ARGV[0]));
BEGIN
    IF nullif(v_email, '') IS NULL THEN RETURN NEW; END IF;
    IF TG_OP = 'UPDATE' AND v_email IS NOT DISTINCT FROM lower(btrim(to_jsonb(OLD)->>TG_ARGV[0])) THEN RETURN NEW; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('partner-member-email:' || v_email, 0));
    IF EXISTS (SELECT FROM public.partner_organization_members m WHERE m.email = v_email AND m.status IN ('pending', 'active')) THEN
        RAISE EXCEPTION 'EMAIL_ALREADY_USED' USING ERRCODE = '23505';
    END IF;
    RETURN NEW;
END;
$$;

DO $$
DECLARE
    account_table regclass;
    email_column text;
BEGIN
    FOREACH account_table IN ARRAY ARRAY[to_regclass('public.users'), to_regclass('public.instructors'),
        to_regclass('public.staff_accounts'), to_regclass('public.partner_organizations'),
        to_regclass('public.pending_registrations'), to_regclass('public.inscription_notifications')] LOOP
        IF account_table IS NOT NULL THEN
            email_column := CASE WHEN account_table IN (to_regclass('public.pending_registrations'),
                to_regclass('public.inscription_notifications')) THEN 'user_email' ELSE 'email' END;
            EXECUTE format('CREATE TRIGGER reserve_partner_member_email BEFORE INSERT OR UPDATE OF %I ON %s
                FOR EACH ROW EXECUTE FUNCTION public.reject_partner_member_email_collision(%L)', email_column, account_table, email_column);
        END IF;
    END LOOP;
END;
$$;

CREATE FUNCTION public.invite_partner_organization_member(
    p_organization_id uuid, p_actor text, p_prenom text, p_nom text, p_email text, p_telephone text, p_token_hash text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_email text := lower(btrim(p_email));
    v_actor text := lower(btrim(p_actor));
    v_member public.partner_organization_members%ROWTYPE;
BEGIN
    PERFORM FROM public.partner_organizations o
        WHERE o.id = p_organization_id AND o.email = v_actor AND o.is_active FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
    IF v_email IS NULL OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
        OR char_length(v_email) > 254 OR coalesce(char_length(btrim(p_prenom)), 0) NOT BETWEEN 1 AND 100
        OR coalesce(char_length(btrim(p_nom)), 0) NOT BETWEEN 1 AND 100
        OR char_length(coalesce(p_telephone, '')) > 40
        OR p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'INVALID_PARTNER_MEMBER';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended('partner-member-email:' || v_email, 0));
    IF public.partner_member_email_in_use(v_email) OR EXISTS (
        SELECT FROM public.partner_organization_members m WHERE m.email = v_email AND m.status IN ('pending', 'active')
    ) THEN RAISE EXCEPTION 'EMAIL_ALREADY_USED'; END IF;

    INSERT INTO public.partner_organization_members
        (organization_id, prenom, nom, email, telephone, status, invitation_token_hash, invitation_expires_at)
    VALUES (p_organization_id, btrim(p_prenom), btrim(p_nom), v_email, btrim(coalesce(p_telephone, '')),
        'pending', p_token_hash, statement_timestamp() + interval '7 days')
    RETURNING * INTO v_member;
    INSERT INTO public.partner_organization_member_access_audit(member_id, actor_email, action)
        VALUES (v_member.id, v_actor, 'invited');
    RETURN to_jsonb(v_member) - ARRAY['password_hash', 'invitation_token_hash'];
END;
$$;

CREATE FUNCTION public.activate_partner_organization_member(p_token_hash text, p_password_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_member public.partner_organization_members%ROWTYPE;
BEGIN
    IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' OR p_password_hash IS NULL
        OR p_password_hash !~ '^scrypt\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{86}$' THEN
        RAISE EXCEPTION 'PARTNER_INVITATION_INVALID';
    END IF;
    SELECT * INTO v_member FROM public.partner_organization_members
        WHERE invitation_token_hash = p_token_hash AND status = 'pending' AND invitation_expires_at > statement_timestamp();
    IF NOT FOUND THEN RAISE EXCEPTION 'PARTNER_INVITATION_INVALID'; END IF;

    PERFORM FROM public.partner_organizations o WHERE o.id = v_member.organization_id AND o.is_active FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PARTNER_INVITATION_INVALID'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('partner-member-email:' || v_member.email, 0));
    IF public.partner_member_email_in_use(v_member.email) THEN RAISE EXCEPTION 'PARTNER_INVITATION_INVALID'; END IF;

    UPDATE public.partner_organization_members
    SET status = 'active', invitation_token_hash = NULL, password_hash = p_password_hash, activated_at = statement_timestamp()
    WHERE id = v_member.id AND status = 'pending' AND invitation_token_hash = p_token_hash
        AND invitation_expires_at > statement_timestamp()
    RETURNING * INTO v_member;
    IF NOT FOUND THEN RAISE EXCEPTION 'PARTNER_INVITATION_INVALID'; END IF;
    INSERT INTO public.partner_organization_member_access_audit(member_id, actor_email, action)
        VALUES (v_member.id, v_member.email, 'activated');
    RETURN to_jsonb(v_member) - ARRAY['password_hash', 'invitation_token_hash'];
END;
$$;

CREATE FUNCTION public.revoke_partner_organization_member(p_organization_id uuid, p_actor text, p_member_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_actor text := lower(btrim(p_actor));
    v_member public.partner_organization_members%ROWTYPE;
BEGIN
    PERFORM FROM public.partner_organizations o
        WHERE o.id = p_organization_id AND o.email = v_actor AND o.is_active FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;

    SELECT * INTO v_member FROM public.partner_organization_members
        WHERE organization_id = p_organization_id AND id = p_member_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PARTNER_MEMBER_NOT_FOUND'; END IF;
    IF v_member.status <> 'revoked' THEN
        UPDATE public.partner_organization_members
        SET status = 'revoked', revoked_at = statement_timestamp(), invitation_token_hash = NULL, password_hash = NULL
        WHERE id = v_member.id RETURNING * INTO v_member;
        INSERT INTO public.partner_organization_member_access_audit(member_id, actor_email, action)
            VALUES (v_member.id, v_actor, 'revoked');
    END IF;
    RETURN to_jsonb(v_member) - ARRAY['password_hash', 'invitation_token_hash'];
END;
$$;

REVOKE ALL ON FUNCTION public.reject_partner_member_email_collision(), public.partner_member_email_in_use(text),
    public.partner_organization_member_active(uuid,text), public.invite_partner_organization_member(uuid,text,text,text,text,text,text),
    public.activate_partner_organization_member(text,text), public.revoke_partner_organization_member(uuid,text,uuid)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.partner_organization_member_active(uuid,text),
    public.invite_partner_organization_member(uuid,text,text,text,text,text,text),
    public.activate_partner_organization_member(text,text), public.revoke_partner_organization_member(uuid,text,uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
