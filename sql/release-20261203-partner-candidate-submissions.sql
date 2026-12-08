BEGIN;
SET LOCAL lock_timeout='5s';

-- A partner's referral application is separate from enrollment, account
-- creation, legal signatures, money and marketing permission.
CREATE TABLE public.partner_candidate_submissions (
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL REFERENCES public.partner_organizations(id),
    candidate_id uuid NOT NULL REFERENCES public.partner_candidates(id),
    status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processed')),
    profile jsonb NOT NULL CHECK(jsonb_typeof(profile)='object'),
    profile_hash text NOT NULL CHECK(profile_hash ~ '^[a-f0-9]{64}$'),
    organization_snapshot jsonb NOT NULL CHECK(jsonb_typeof(organization_snapshot)='object'),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    submitted_by text NOT NULL,
    reviewed_at timestamptz,
    reviewed_by text,
    CHECK((status='pending' AND reviewed_at IS NULL AND reviewed_by IS NULL)
        OR (status='processed' AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL))
);
CREATE UNIQUE INDEX partner_candidate_submissions_pending_email ON public.partner_candidate_submissions
    (organization_id,lower(profile->>'email')) WHERE status='pending';
CREATE INDEX partner_candidate_submissions_pending ON public.partner_candidate_submissions(status,organization_id,created_at);
CREATE INDEX partner_candidate_submissions_organization ON public.partner_candidate_submissions(organization_id,created_at DESC,id);
ALTER TABLE public.partner_candidate_submissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.partner_candidate_submissions FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.partner_candidate_submissions TO service_role;

CREATE FUNCTION public.guard_partner_candidate_submission()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $guard$
BEGIN
    IF TG_OP='UPDATE' AND OLD.status='pending' AND NEW.status='processed'
        AND (to_jsonb(NEW)-ARRAY['status','reviewed_at','reviewed_by'])=(to_jsonb(OLD)-ARRAY['status','reviewed_at','reviewed_by'])
        AND NEW.reviewed_at IS NOT NULL AND nullif(btrim(NEW.reviewed_by),'') IS NOT NULL THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'CANDIDATE_SUBMISSION_IMMUTABLE';
END;
$guard$;
CREATE TRIGGER guard_partner_candidate_submission BEFORE UPDATE OR DELETE ON public.partner_candidate_submissions
FOR EACH ROW EXECUTE FUNCTION public.guard_partner_candidate_submission();
REVOKE ALL ON FUNCTION public.guard_partner_candidate_submission() FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.submit_partner_candidate_profile(p_submission_id uuid,p_organization_id uuid,p_profile jsonb,p_actor text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $submit$
DECLARE
    org public.partner_organizations%ROWTYPE;
    candidate public.partner_candidates%ROWTYPE;
    submitted public.partner_candidate_submissions%ROWTYPE;
    v_profile jsonb;
    v_representative jsonb;
    v_organization jsonb;
    v_email text;
    v_hash text;
    v_birth date;
    v_key text;
BEGIN
    IF p_submission_id IS NULL OR p_organization_id IS NULL OR jsonb_typeof(p_profile) IS DISTINCT FROM 'object'
        THEN RAISE EXCEPTION 'INVALID_CANDIDATE_SUBMISSION'; END IF;
    -- Reserve the request identity before a new referral can be inserted.
    PERFORM pg_advisory_xact_lock(hashtextextended('partner-candidate-submission:'||p_submission_id::text,0));
    SELECT * INTO org FROM public.partner_organizations WHERE id=p_organization_id AND is_active FOR SHARE;
    IF NOT FOUND OR lower(btrim(p_actor)) IS DISTINCT FROM org.email THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
    FOR v_key IN SELECT unnest(ARRAY['prenom','nom','email','telephone','date_naissance','lieu_naissance','adresse','code_postal','ville','formation']) LOOP
        IF jsonb_typeof(p_profile->v_key) IS DISTINCT FROM 'string' OR nullif(btrim(p_profile->>v_key),'') IS NULL
            OR p_profile->>v_key ~ '[[:cntrl:]<>]' THEN RAISE EXCEPTION 'INVALID_CANDIDATE_PROFILE'; END IF;
    END LOOP;
    FOR v_key IN SELECT unnest(ARRAY['code_obtenu','finance_par_organisme','transmission_requested']) LOOP
        IF coalesce(jsonb_typeof(p_profile->v_key),'null') NOT IN ('boolean','null') THEN RAISE EXCEPTION 'INVALID_CANDIDATE_PROFILE'; END IF;
    END LOOP;
    FOR v_key IN SELECT unnest(ARRAY['transmission','neph','organisme_financeur']) LOOP
        IF coalesce(jsonb_typeof(p_profile->v_key),'null') NOT IN ('string','null') THEN RAISE EXCEPTION 'INVALID_CANDIDATE_PROFILE'; END IF;
    END LOOP;
    v_email:=lower(btrim(p_profile->>'email'));
    IF nullif(p_profile->>'prenom','') IS NULL OR length(p_profile->>'prenom')>100
        OR nullif(p_profile->>'nom','') IS NULL OR length(p_profile->>'nom')>100
        OR length(v_email)>254 OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
        OR length(p_profile->>'telephone')>30 OR length(regexp_replace(p_profile->>'telephone','[^0-9]','','g'))<8
        OR length(coalesce(p_profile->>'lieu_naissance','')) NOT BETWEEN 1 AND 160
        OR length(coalesce(p_profile->>'adresse','')) NOT BETWEEN 1 AND 300
        OR coalesce(p_profile->>'code_postal','') !~ '^[0-9]{5}$'
        OR length(coalesce(p_profile->>'ville','')) NOT BETWEEN 1 AND 100
        OR p_profile->>'formation' NOT IN ('permis','aac','supervisee','code')
        OR (p_profile->>'formation'='code' AND nullif(p_profile->>'transmission','') IS NOT NULL)
        OR (p_profile->>'formation'<>'code' AND coalesce(p_profile->>'transmission','') NOT IN ('manual','auto'))
        OR (nullif(p_profile->>'neph','') IS NOT NULL AND p_profile->>'neph' !~ '^[0-9]{12}$')
        OR length(coalesce(p_profile->>'organisme_financeur',''))>180
        OR p_profile->>'date_naissance' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        THEN RAISE EXCEPTION 'INVALID_CANDIDATE_PROFILE'; END IF;
    BEGIN
        v_birth:=(p_profile->>'date_naissance')::date;
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RAISE EXCEPTION 'INVALID_CANDIDATE_PROFILE'; END;
    IF v_birth<'1900-01-01'::date OR v_birth>(clock_timestamp() AT TIME ZONE 'Europe/Paris')::date
        THEN RAISE EXCEPTION 'INVALID_CANDIDATE_PROFILE'; END IF;
    IF coalesce(jsonb_typeof(p_profile->'representant'),'null') NOT IN ('object','null') THEN RAISE EXCEPTION 'INVALID_CANDIDATE_PROFILE'; END IF;
    IF jsonb_typeof(p_profile->'representant')='object' THEN
        FOR v_key IN SELECT unnest(ARRAY['prenom','nom','email','telephone','lien','adresse','code_postal','ville']) LOOP
            IF coalesce(jsonb_typeof(p_profile->'representant'->v_key),'null') NOT IN ('string','null') THEN RAISE EXCEPTION 'INVALID_CANDIDATE_PROFILE'; END IF;
        END LOOP;
        v_representative:=jsonb_build_object('prenom',coalesce(p_profile#>>'{representant,prenom}',''),
            'nom',coalesce(p_profile#>>'{representant,nom}',''),'email',lower(coalesce(p_profile#>>'{representant,email}','')),
            'telephone',coalesce(p_profile#>>'{representant,telephone}',''),'lien',coalesce(p_profile#>>'{representant,lien}',''),
            'adresse',coalesce(p_profile#>>'{representant,adresse}',''),'code_postal',coalesce(p_profile#>>'{representant,code_postal}',''),
            'ville',coalesce(p_profile#>>'{representant,ville}',''));
        IF nullif(v_representative->>'prenom','') IS NULL OR length(v_representative->>'prenom')>100
            OR nullif(v_representative->>'nom','') IS NULL OR length(v_representative->>'nom')>100
            OR length(v_representative->>'email')>254
            OR (v_representative->>'email'<>'' AND v_representative->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
            OR length(v_representative->>'telephone')>30
            OR (v_representative->>'telephone'<>'' AND length(regexp_replace(v_representative->>'telephone','[^0-9]','','g'))<8)
            OR length(v_representative->>'lien')>80 OR length(v_representative->>'adresse')>300 OR length(v_representative->>'ville')>100
            OR (v_representative->>'code_postal'<>'' AND v_representative->>'code_postal' !~ '^[0-9]{5}$')
            THEN RAISE EXCEPTION 'INVALID_CANDIDATE_PROFILE'; END IF;
    END IF;
    -- Persist the allowlist only. A JSON property such as password, medical
    -- information, acceptance or payment cannot enter a submission snapshot.
    v_profile:=jsonb_build_object('prenom',btrim(p_profile->>'prenom'),'nom',btrim(p_profile->>'nom'),'email',v_email,
        'telephone',p_profile->>'telephone','date_naissance',v_birth::text,'lieu_naissance',p_profile->>'lieu_naissance',
        'adresse',p_profile->>'adresse','code_postal',p_profile->>'code_postal','ville',p_profile->>'ville',
        'formation',p_profile->>'formation','transmission',nullif(p_profile->>'transmission',''),
        'neph',nullif(p_profile->>'neph',''),'representant',v_representative,
        'code_obtenu',p_profile->'code_obtenu','finance_par_organisme',p_profile->'finance_par_organisme',
        'organisme_financeur',CASE WHEN p_profile->'finance_par_organisme'='false'::jsonb THEN '' ELSE coalesce(p_profile->>'organisme_financeur','') END,
        'transmission_requested',p_profile->'transmission_requested');
    v_hash:=encode(sha256(convert_to(v_profile::text,'UTF8')),'hex');
    SELECT * INTO submitted FROM public.partner_candidate_submissions WHERE id=p_submission_id;
    IF FOUND THEN
        IF submitted.organization_id<>org.id OR submitted.profile_hash<>v_hash THEN RAISE EXCEPTION 'CANDIDATE_SUBMISSION_ALREADY_USED'; END IF;
        RETURN jsonb_build_object('ok',true,'duplicate',true,'item',to_jsonb(submitted));
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('partner-candidate-profile:'||org.id::text||':'||v_email,0));
    SELECT * INTO submitted FROM public.partner_candidate_submissions
        WHERE organization_id=org.id AND lower(profile->>'email')=v_email AND status='pending' FOR UPDATE;
    IF FOUND THEN
        IF submitted.profile_hash<>v_hash THEN RAISE EXCEPTION 'CANDIDATE_PROFILE_ALREADY_PENDING'; END IF;
        RETURN jsonb_build_object('ok',true,'duplicate',true,'item',to_jsonb(submitted));
    END IF;
    SELECT * INTO candidate FROM public.partner_candidates WHERE organization_id=org.id AND lower(email)=v_email
        ORDER BY referred_at,id LIMIT 1 FOR UPDATE;
    IF NOT FOUND THEN
        INSERT INTO public.partner_candidates(organization_id,prenom,nom,email,telephone,created_by)
        VALUES(org.id,v_profile->>'prenom',v_profile->>'nom',v_email,v_profile->>'telephone',org.email)
        ON CONFLICT(organization_id,email) DO NOTHING;
        SELECT * INTO STRICT candidate FROM public.partner_candidates WHERE organization_id=org.id AND lower(email)=v_email
            ORDER BY referred_at,id LIMIT 1 FOR UPDATE;
    END IF;
    v_organization:=jsonb_build_object('id',org.id,'name',org.name,'email',org.email,'telephone',org.telephone,
        'prenom',org.prenom,'nom',org.nom,'address',org.address);
    INSERT INTO public.partner_candidate_submissions(id,organization_id,candidate_id,profile,profile_hash,organization_snapshot,submitted_by)
    VALUES(p_submission_id,org.id,candidate.id,v_profile,v_hash,v_organization,org.email) RETURNING * INTO submitted;
    RETURN jsonb_build_object('ok',true,'duplicate',false,'item',to_jsonb(submitted));
END;
$submit$;

CREATE FUNCTION public.review_partner_candidate_profile(p_submission_id uuid,p_actor text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $review$
DECLARE submitted public.partner_candidate_submissions%ROWTYPE;
BEGIN
    IF NOT EXISTS(SELECT 1 FROM public.users u WHERE lower(u.email)=lower(btrim(p_actor)) AND u.is_admin=true
        AND to_jsonb(u)->>'account_deleted_at' IS NULL) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
    IF p_submission_id IS NULL THEN RAISE EXCEPTION 'INVALID_CANDIDATE_SUBMISSION'; END IF;
    SELECT * INTO submitted FROM public.partner_candidate_submissions WHERE id=p_submission_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'CANDIDATE_SUBMISSION_NOT_FOUND'; END IF;
    IF submitted.status='processed' THEN RETURN jsonb_build_object('ok',true,'duplicate',true,'item',to_jsonb(submitted)); END IF;
    UPDATE public.partner_candidate_submissions SET status='processed',reviewed_at=clock_timestamp(),reviewed_by=lower(btrim(p_actor))
        WHERE id=submitted.id RETURNING * INTO submitted;
    RETURN jsonb_build_object('ok',true,'duplicate',false,'item',to_jsonb(submitted));
END;
$review$;
REVOKE ALL ON FUNCTION public.submit_partner_candidate_profile(uuid,uuid,jsonb,text),
    public.review_partner_candidate_profile(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.submit_partner_candidate_profile(uuid,uuid,jsonb,text),
    public.review_partner_candidate_profile(uuid,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
