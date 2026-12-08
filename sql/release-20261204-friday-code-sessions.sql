BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.friday_code_sessions (
    week date NOT NULL CHECK (extract(isodow FROM week) = 5),
    hour smallint NOT NULL CHECK (hour IN (14, 15, 16)),
    PRIMARY KEY (week, hour)
);

CREATE TABLE public.friday_code_requests (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    week date NOT NULL CHECK (extract(isodow FROM week) = 5),
    organization_id uuid REFERENCES public.partner_organizations(id) ON DELETE CASCADE,
    candidate_id uuid REFERENCES public.partner_candidates(id) ON DELETE CASCADE,
    student_id bigint REFERENCES public.users(id) ON DELETE CASCADE,
    identity_email text NOT NULL CHECK (identity_email = lower(btrim(identity_email)) AND identity_email <> ''),
    preferred_hour smallint CHECK (preferred_hour IN (14, 15, 16)),
    certainty text NOT NULL CHECK (certainty IN ('sure', 'to_confirm')),
    assigned_hour smallint,
    waiting_since timestamptz,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    removed_at timestamptz,
    FOREIGN KEY (week, assigned_hour) REFERENCES public.friday_code_sessions(week, hour),
    CHECK ((candidate_id IS NULL) = (organization_id IS NULL)),
    CHECK (candidate_id IS NOT NULL OR student_id IS NOT NULL),
    CHECK (assigned_hour IS NULL OR (removed_at IS NULL AND waiting_since IS NULL))
);

CREATE UNIQUE INDEX friday_code_requests_email_week ON public.friday_code_requests(week, identity_email) WHERE removed_at IS NULL;
CREATE UNIQUE INDEX friday_code_requests_user_week ON public.friday_code_requests(week, student_id) WHERE student_id IS NOT NULL AND removed_at IS NULL;
CREATE UNIQUE INDEX friday_code_requests_candidate_week ON public.friday_code_requests(week, candidate_id) WHERE candidate_id IS NOT NULL AND removed_at IS NULL;
CREATE INDEX friday_code_requests_org_week ON public.friday_code_requests(organization_id, week) WHERE removed_at IS NULL;
CREATE INDEX friday_code_requests_assigned ON public.friday_code_requests(week, assigned_hour) WHERE assigned_hour IS NOT NULL;
CREATE INDEX friday_code_requests_student_dates ON public.friday_code_requests(student_id, week) WHERE student_id IS NOT NULL;
CREATE INDEX friday_code_requests_email_dates ON public.friday_code_requests(identity_email, week) WHERE student_id IS NULL;
CREATE INDEX partner_candidate_submissions_candidate_latest ON public.partner_candidate_submissions(candidate_id, created_at DESC, id);

ALTER TABLE public.friday_code_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.friday_code_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.friday_code_sessions, public.friday_code_requests FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.friday_code_sessions TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.friday_code_requests TO service_role;

-- Keep the existing submission's snapshot and retry hash identical for callers
-- that omit genre. Preserve the same allowlist and immutability guarantees.
DO $profile_genre$
DECLARE
    definition text := replace(pg_get_functiondef('public.submit_partner_candidate_profile(uuid,uuid,jsonb,text)'::regprocedure), E'\r\n', E'\n');
    anchor text := '    v_hash:=encode(sha256(convert_to(v_profile::text,''UTF8'')),''hex'');';
    replacement text := $body$
    IF coalesce(jsonb_typeof(p_profile->'genre'),'null') <> 'null' THEN
        IF jsonb_typeof(p_profile->'genre') <> 'string' OR p_profile->>'genre' NOT IN ('femme','homme','autre') THEN
            RAISE EXCEPTION 'INVALID_CANDIDATE_PROFILE';
        END IF;
        v_profile := v_profile || jsonb_build_object('genre',p_profile->>'genre');
    END IF;
$body$;
BEGIN
    IF length(definition) - length(replace(definition,anchor,'')) <> length(anchor) THEN
        RAISE EXCEPTION 'FRIDAY_CODE_CANDIDATE_PROFILE_SCHEMA_MISMATCH';
    END IF;
    EXECUTE replace(definition, anchor, replacement || anchor);
END;
$profile_genre$;

CREATE FUNCTION public.friday_code_fold(p_text text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, pg_temp
AS $fold$
    SELECT regexp_replace(lower(translate(normalize(p_text,NFC),
        'àâäáãåçèéêëìíîïñòóôöõøùúûüýÿÀÂÄÁÃÅÇÈÉÊËÌÍÎÏÑÒÓÔÖÕØÙÚÛÜÝŸ’-,‘',
        'aaaaaaceeeeiiiinoooooouuuuyyaaaaaaceeeeiiiinoooooouuuuyy    ')), '[[:space:]]+', ' ', 'g');
$fold$;

CREATE FUNCTION public.friday_code_search(p_query text, p_organization_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $search$
    SELECT coalesce(jsonb_agg(to_jsonb(hit) ORDER BY lower(hit.last_name),lower(hit.first_name),hit.id), '[]'::jsonb)
    FROM (
        SELECT matches.* FROM (
            SELECT u.id::text AS id, 'student'::text AS identity_kind,
                coalesce(u.prenom,'') AS first_name, coalesce(u.nom,'') AS last_name,
                -- Older student profiles may have no dedicated gender field.
                coalesce(u.telephone,'') AS phone, to_jsonb(u)->>'genre' AS genre, NULL::text AS organization_name
            FROM public.users u
            WHERE p_organization_id IS NULL AND u.account_deleted_at IS NULL AND NOT coalesce(u.is_admin,false)
                AND nullif(btrim(u.email),'') IS NOT NULL
                AND (strpos(public.friday_code_fold(concat_ws(' ',u.prenom,u.nom)), public.friday_code_fold(p_query)) > 0
                    OR strpos(public.friday_code_fold(concat_ws(' ',u.nom,u.prenom)), public.friday_code_fold(p_query)) > 0
                    OR strpos(lower(u.email),lower(p_query)) > 0)
            UNION ALL
            SELECT c.id::text, 'candidate', c.prenom, c.nom, c.telephone, coalesce(profile.genre,to_jsonb(u)->>'genre'), o.name
            FROM public.partner_candidates c
            JOIN public.partner_organizations o ON o.id = c.organization_id AND o.is_active
            LEFT JOIN public.users u ON u.id::text = c.student_id
            LEFT JOIN LATERAL (
                SELECT s.profile->>'genre' AS genre FROM public.partner_candidate_submissions s
                WHERE s.candidate_id = c.id AND s.organization_id = c.organization_id
                ORDER BY s.created_at DESC,s.id LIMIT 1
            ) profile ON true
            WHERE (c.organization_id = p_organization_id OR (p_organization_id IS NULL AND c.student_id IS NULL))
                AND (c.student_id IS NULL OR (u.id IS NOT NULL AND u.account_deleted_at IS NULL))
                AND (strpos(public.friday_code_fold(concat_ws(' ',c.prenom,c.nom)), public.friday_code_fold(p_query)) > 0
                    OR strpos(public.friday_code_fold(concat_ws(' ',c.nom,c.prenom)), public.friday_code_fold(p_query)) > 0)
        ) matches
        WHERE length(p_query) BETWEEN 2 AND 80
        ORDER BY lower(matches.last_name), lower(matches.first_name), matches.id LIMIT 20
    ) hit;
$search$;

CREATE FUNCTION public.friday_code_student_requests(p_week date, p_student_email text)
RETURNS TABLE (id uuid, week date, removed_at timestamptz)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $student_requests$
    WITH student AS MATERIALIZED (
        SELECT u.id, lower(btrim(u.email)) AS email FROM public.users u
        WHERE lower(btrim(u.email)) = p_student_email AND u.account_deleted_at IS NULL
        ORDER BY u.id LIMIT 1
    )
    SELECT r.id,r.week,r.removed_at FROM student u
    JOIN public.friday_code_requests r ON (r.student_id = u.id OR (r.student_id IS NULL AND r.identity_email = u.email))
    LEFT JOIN public.partner_candidates c ON c.id = r.candidate_id
    WHERE r.week >= p_week AND (r.student_id IS NOT NULL OR c.student_id IS NULL OR c.student_id = u.id::text)
    UNION
    SELECT r.id,r.week,r.removed_at FROM student u
    JOIN public.partner_candidates c ON c.student_id = u.id::text
    JOIN public.friday_code_requests r ON r.candidate_id = c.id AND r.student_id IS NULL
    WHERE r.week >= p_week;
$student_requests$;

CREATE FUNCTION public.friday_code_overview(p_week date, p_role text, p_organization_id uuid, p_student_email text, p_automatic boolean)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $overview$
    WITH own_requests AS MATERIALIZED (
        SELECT r.id,r.week FROM public.friday_code_student_requests(p_week, p_student_email) r
        WHERE p_role = 'student' AND r.removed_at IS NULL
    ), target AS (
        SELECT CASE WHEN p_automatic AND p_role = 'student' THEN coalesce((SELECT min(week) FROM own_requests),p_week)
            ELSE p_week END AS week
    ), requested_weeks AS (
        SELECT week FROM target
        UNION SELECT week FROM own_requests WHERE p_automatic
    ), session_info AS MATERIALIZED (
        SELECT w.week, slot.hour, s.hour IS NOT NULL AS opened,
            (SELECT count(*) FROM public.friday_code_requests r
            WHERE r.week = w.week AND r.assigned_hour = slot.hour AND r.removed_at IS NULL) AS occupied,
            (SELECT count(*) FROM public.friday_code_requests r JOIN own_requests a ON a.id = r.id
            WHERE r.week = w.week AND r.assigned_hour = slot.hour AND r.removed_at IS NULL) AS own_count
        FROM requested_weeks w CROSS JOIN (VALUES (14),(15),(16)) slot(hour)
        LEFT JOIN public.friday_code_sessions s ON s.week = w.week AND s.hour = slot.hour
    ), capacity AS (
        SELECT week, count(*) FILTER (WHERE opened) AS opened,
            count(*) FILTER (WHERE opened AND occupied < 10) AS available
        FROM session_info GROUP BY week
    ), visible_requests AS MATERIALIZED (
        SELECT r.id,r.candidate_id,CASE WHEN r.candidate_id IS NULL THEN 'student' ELSE 'candidate' END AS identity_kind,
            coalesce(c.prenom,u.prenom,'') AS first_name,coalesce(c.nom,u.nom,'') AS last_name,
            CASE WHEN p_role = 'student' THEN NULL ELSE coalesce(c.telephone,u.telephone,'') END AS phone,
            CASE WHEN p_role = 'student' THEN NULL ELSE coalesce(profile.genre,to_jsonb(u)->>'genre') END AS genre,
            r.week,r.preferred_hour,r.certainty,r.assigned_hour,o.name AS organization_name,
            CASE WHEN r.assigned_hour IS NOT NULL THEN 'assigned'
                WHEN r.waiting_since IS NOT NULL OR (capacity.opened > 0 AND capacity.available = 0) THEN 'waiting'
                ELSE 'pending' END AS status,
            r.created_at,r.updated_at
        FROM requested_weeks w JOIN public.friday_code_requests r ON r.week = w.week
        JOIN capacity ON capacity.week = w.week
        LEFT JOIN public.partner_organizations o ON o.id = r.organization_id
        LEFT JOIN public.partner_candidates c ON c.id = r.candidate_id
        LEFT JOIN public.users u ON u.id = coalesce(r.student_id,c.student_id::bigint)
        LEFT JOIN LATERAL (
            SELECT s.profile->>'genre' AS genre FROM public.partner_candidate_submissions s
            WHERE s.candidate_id = r.candidate_id AND s.organization_id = r.organization_id
            ORDER BY s.created_at DESC,s.id LIMIT 1
        ) profile ON p_role <> 'student'
        WHERE r.removed_at IS NULL AND u.account_deleted_at IS NULL
            AND (p_role = 'admin' OR (p_role = 'partner' AND r.organization_id = p_organization_id)
                OR (p_role = 'student' AND EXISTS (SELECT 1 FROM own_requests a WHERE a.id = r.id)))
    )
    SELECT jsonb_build_object(
        'ok', true,
        'week', (SELECT week FROM target),
        'sessions', (SELECT jsonb_agg(jsonb_build_object('hour',hour,
            'opened',opened AND (p_role <> 'student' OR own_count > 0),
            'count',CASE WHEN p_role = 'student' THEN own_count ELSE occupied END) ORDER BY hour)
            FROM session_info WHERE week = (SELECT week FROM target)),
        'requests', (SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.week,v.created_at,v.id),'[]'::jsonb) FROM visible_requests v),
        'totals', (SELECT jsonb_build_object('requested',count(*),'sure',count(*) FILTER (WHERE certainty='sure'),
            'assigned',count(*) FILTER (WHERE status='assigned'),'waiting',count(*) FILTER (WHERE status='waiting'),
            'pending',count(*) FILTER (WHERE status='pending'),'suggested_sessions',least(3,ceil(count(*)/10.0)),
            'overflow',greatest(0,count(*)-30)) FROM visible_requests));
$overview$;

CREATE FUNCTION public.friday_code_pending_count(p_week date)
RETURNS integer LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $pending$
    SELECT count(*)::integer FROM public.friday_code_requests r
    LEFT JOIN public.users u ON u.id = r.student_id
    WHERE r.week >= p_week AND r.removed_at IS NULL AND r.assigned_hour IS NULL
        AND r.waiting_since IS NULL AND u.account_deleted_at IS NULL;
$pending$;

CREATE FUNCTION public.friday_code_require_seat(p_week date, p_hour integer, p_request_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $seat$
BEGIN
    IF p_hour IS NULL THEN RETURN; END IF;
    IF NOT EXISTS (SELECT FROM public.friday_code_sessions s WHERE s.week = p_week AND s.hour = p_hour)
        THEN RAISE EXCEPTION 'FRIDAY_CODE_SESSION_CLOSED'; END IF;
    IF (SELECT count(*) FROM public.friday_code_requests r
        WHERE r.week = p_week AND r.assigned_hour = p_hour AND r.id IS DISTINCT FROM p_request_id) >= 10
        THEN RAISE EXCEPTION 'FRIDAY_CODE_SESSION_FULL'; END IF;
END;
$seat$;

CREATE FUNCTION public.friday_code_update(p_week date, p_role text, p_organization_id uuid, p_actor text, p_payload jsonb)
RETURNS uuid LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $update$
DECLARE
    action text := p_payload->>'action';
    candidate public.partner_candidates%ROWTYPE;
    student public.users%ROWTYPE;
    request public.friday_code_requests%ROWTYPE;
    requested_hours integer[];
    requested_hour integer := (p_payload->>'hour')::integer;
    preferred integer := (p_payload->>'preferred_hour')::integer;
    confidence text := p_payload->>'certainty';
    candidate_key uuid;
    student_key bigint;
    address text;
    request_id uuid := (p_payload->>'id')::uuid;
BEGIN
    IF p_week IS NULL OR extract(isodow FROM p_week) <> 5 THEN RAISE EXCEPTION 'INVALID_FRIDAY_CODE_WEEK'; END IF;
    IF p_role IS NULL OR action IS NULL OR (
        NOT (p_role = 'admin' AND action IN ('set_sessions','assign','admin_add','remove'))
        AND NOT (p_role = 'partner' AND action IN ('request','update','remove'))
        AND NOT (p_role IN ('student','assignment_ticket') AND action = 'remove')) THEN
        RAISE EXCEPTION 'FORBIDDEN';
    END IF;
    IF p_role = 'partner' AND NOT EXISTS (
        SELECT FROM public.partner_organizations o WHERE o.id = p_organization_id AND o.is_active AND o.email = lower(btrim(p_actor))
    ) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('friday-code:' || p_week::text,0));

    IF action = 'set_sessions' THEN
        SELECT ARRAY(SELECT value::integer FROM jsonb_array_elements_text(p_payload->'hours')) INTO requested_hours;
        IF (p_payload->'hours') IS NULL OR EXISTS (SELECT FROM unnest(requested_hours) value WHERE value IS NULL OR value NOT IN (14,15,16))
            THEN RAISE EXCEPTION 'INVALID_FRIDAY_CODE_SESSION'; END IF;
        IF EXISTS (SELECT FROM public.friday_code_requests r WHERE r.week = p_week AND r.assigned_hour <> ALL(requested_hours))
            THEN RAISE EXCEPTION 'FRIDAY_CODE_SESSION_OCCUPIED'; END IF;
        DELETE FROM public.friday_code_sessions s WHERE s.week = p_week AND s.hour <> ALL(requested_hours);
        INSERT INTO public.friday_code_sessions (week,hour) SELECT p_week,value FROM unnest(requested_hours) value
        ON CONFLICT DO NOTHING;
        RETURN NULL;
    END IF;

    IF action IN ('update','remove','assign') OR (action = 'request' AND request_id IS NOT NULL) THEN
        SELECT * INTO request FROM public.friday_code_requests r
        WHERE r.id = request_id AND r.week = p_week AND (action = 'remove' OR r.removed_at IS NULL)
            AND (p_role IN ('admin','assignment_ticket') OR (p_role = 'partner' AND r.organization_id = p_organization_id)
                OR (p_role = 'student' AND EXISTS (
                    SELECT 1 FROM public.friday_code_student_requests(p_week,lower(btrim(p_actor))) own WHERE own.id = r.id
                )));
        IF NOT FOUND THEN RAISE EXCEPTION 'FRIDAY_CODE_REQUEST_NOT_FOUND'; END IF;
    END IF;

    IF action = 'remove' THEN
        UPDATE public.friday_code_requests r
        SET assigned_hour = NULL, waiting_since = NULL, removed_at = statement_timestamp(), updated_at = statement_timestamp()
        WHERE r.id = request.id AND r.removed_at IS NULL;
        RETURN request.id;
    END IF;
    IF action = 'assign' THEN
        PERFORM public.friday_code_require_seat(p_week,requested_hour,request.id);
        UPDATE public.friday_code_requests r SET assigned_hour = requested_hour,
            waiting_since = CASE WHEN requested_hour IS NULL THEN coalesce(r.waiting_since,statement_timestamp()) END,
            updated_at = statement_timestamp()
        WHERE r.id = request.id;
        RETURN request.id;
    END IF;

    IF confidence IS NULL OR confidence NOT IN ('sure','to_confirm') OR (preferred IS NOT NULL AND preferred NOT IN (14,15,16))
        THEN RAISE EXCEPTION 'INVALID_FRIDAY_CODE_REQUEST'; END IF;
    IF request.id IS NULL THEN
        IF p_role = 'partner' OR p_payload ? 'candidate_id' THEN
            candidate_key := (p_payload->>'candidate_id')::uuid;
            IF p_payload->>'identity_kind' = 'submission' THEN
                SELECT s.candidate_id INTO candidate_key FROM public.partner_candidate_submissions s
                WHERE s.id = candidate_key AND s.organization_id = p_organization_id;
            END IF;
            SELECT c.* INTO candidate FROM public.partner_candidates c
            JOIN public.partner_organizations o ON o.id = c.organization_id AND o.is_active
            WHERE c.id = candidate_key AND (p_role = 'admin' OR c.organization_id = p_organization_id);
            IF NOT FOUND THEN RAISE EXCEPTION 'FRIDAY_CODE_CANDIDATE_NOT_FOUND'; END IF;
            IF candidate.student_id IS NOT NULL THEN
                SELECT * INTO student FROM public.users u WHERE u.id = candidate.student_id::bigint AND u.account_deleted_at IS NULL;
                IF NOT FOUND THEN RAISE EXCEPTION 'FRIDAY_CODE_CANDIDATE_NOT_FOUND'; END IF;
            END IF;
            address := lower(btrim(coalesce(student.email,candidate.email)));
        ELSE
            SELECT * INTO student FROM public.users u WHERE u.id = (p_payload->>'student_id')::bigint AND u.account_deleted_at IS NULL
                AND NOT coalesce(u.is_admin,false) AND nullif(btrim(u.email),'') IS NOT NULL;
            IF NOT FOUND THEN RAISE EXCEPTION 'FRIDAY_CODE_CANDIDATE_NOT_FOUND'; END IF;
            SELECT c.* INTO candidate FROM public.partner_candidates c
            JOIN public.partner_organizations o ON o.id = c.organization_id AND o.is_active
            WHERE c.student_id = student.id::text;
            address := lower(btrim(student.email));
        END IF;
        student_key := student.id;
        SELECT * INTO request FROM public.friday_code_requests r WHERE r.week = p_week AND r.removed_at IS NULL
            AND (r.identity_email = address OR r.student_id = student_key OR r.candidate_id = candidate.id)
        ORDER BY r.created_at,r.id LIMIT 1;
        IF action = 'admin_add' THEN
            PERFORM public.friday_code_require_seat(p_week,requested_hour,request.id);
        ELSE
            requested_hour := NULL;
        END IF;
        IF request.id IS NULL THEN
            INSERT INTO public.friday_code_requests (week,organization_id,candidate_id,student_id,identity_email,preferred_hour,certainty,assigned_hour)
            VALUES (p_week,candidate.organization_id,candidate.id,student_key,address,preferred,confidence,requested_hour)
            RETURNING id INTO request_id;
            RETURN request_id;
        END IF;
        IF p_role = 'partner' AND request.organization_id IS DISTINCT FROM p_organization_id
            THEN RAISE EXCEPTION 'FRIDAY_CODE_DUPLICATE_REQUEST'; END IF;
        IF p_role = 'admin' THEN
            IF requested_hour IS NOT NULL THEN
                UPDATE public.friday_code_requests r SET assigned_hour = requested_hour, waiting_since = NULL,
                    updated_at = statement_timestamp() WHERE r.id = request.id AND r.assigned_hour IS DISTINCT FROM requested_hour;
            END IF;
            RETURN request.id;
        END IF;
    END IF;
    UPDATE public.friday_code_requests r SET preferred_hour = preferred, certainty = confidence, updated_at = statement_timestamp()
    WHERE r.id = request.id AND (r.preferred_hour IS DISTINCT FROM preferred OR r.certainty IS DISTINCT FROM confidence);
    RETURN request.id;
END;
$update$;

REVOKE ALL ON FUNCTION public.friday_code_fold(text),public.friday_code_pending_count(date),public.friday_code_require_seat(date,integer,uuid),
    public.friday_code_search(text,uuid),public.friday_code_overview(date,text,uuid,text,boolean),
    public.friday_code_student_requests(date,text),public.friday_code_update(date,text,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.friday_code_fold(text),public.friday_code_pending_count(date),public.friday_code_require_seat(date,integer,uuid),
    public.friday_code_search(text,uuid),public.friday_code_overview(date,text,uuid,text,boolean),
    public.friday_code_student_requests(date,text),public.friday_code_update(date,text,uuid,text,jsonb) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
