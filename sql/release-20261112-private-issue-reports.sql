BEGIN;
SET LOCAL lock_timeout = '5s';

-- Keep private threads out of support_tickets. That table is shared by legacy
-- student requests, contract decisions, questionnaires and staff inboxes.
CREATE TABLE IF NOT EXISTS public.issue_reports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    author_role text NOT NULL CHECK (author_role IN ('student','instructor','admin')),
    author_key text NOT NULL,
    author_name text NOT NULL CHECK (length(author_name) BETWEEN 1 AND 120),
    category text NOT NULL CHECK (category IN ('tool','planning','dossier','formation','agency','other')),
    subject text NOT NULL CHECK (length(btrim(subject)) BETWEEN 1 AND 120),
    status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','in_progress','resolved')),
    assigned_role text CHECK (assigned_role IN ('instructor','admin')),
    assigned_key text,
    assigned_email text,
    assigned_name text CHECK (length(assigned_name) BETWEEN 1 AND 120),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    CHECK ((assigned_role IS NULL AND assigned_key IS NULL AND assigned_email IS NULL AND assigned_name IS NULL)
        OR (assigned_role IS NOT NULL AND assigned_key IS NOT NULL AND assigned_email IS NOT NULL AND assigned_name IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS public.issue_report_messages (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    report_id uuid NOT NULL REFERENCES public.issue_reports(id) ON DELETE CASCADE,
    author_role text NOT NULL CHECK (author_role IN ('student','instructor','admin')),
    author_key text NOT NULL,
    author_name text NOT NULL CHECK (length(author_name) BETWEEN 1 AND 120),
    request_id uuid NOT NULL,
    message text NOT NULL CHECK (length(btrim(message)) BETWEEN 1 AND 4000),
    internal boolean NOT NULL DEFAULT false CHECK (NOT internal OR author_role IN ('admin','instructor')),
    initial boolean NOT NULL DEFAULT false CHECK (NOT initial OR NOT internal),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    UNIQUE (author_role, author_key, request_id)
);

CREATE TABLE IF NOT EXISTS public.issue_report_attachments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id uuid NOT NULL UNIQUE REFERENCES public.issue_report_messages(id) ON DELETE CASCADE,
    name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120 AND name !~ '[[:cntrl:]/\\]'),
    type text NOT NULL CHECK (type IN ('image/jpeg','image/png','image/webp','image/gif','application/pdf','text/plain')),
    content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 3145728)
);

CREATE INDEX IF NOT EXISTS issue_reports_updated_idx ON public.issue_reports(updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS issue_reports_owner_idx ON public.issue_reports(author_role, author_key, updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS issue_reports_assignee_idx ON public.issue_reports(assigned_role, assigned_key, updated_at DESC, id DESC)
    WHERE assigned_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS issue_report_messages_thread_idx ON public.issue_report_messages(report_id, created_at, id);
CREATE UNIQUE INDEX IF NOT EXISTS issue_report_messages_initial_idx ON public.issue_report_messages(report_id) WHERE initial;

ALTER TABLE public.issue_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.issue_report_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.issue_report_attachments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.issue_reports, public.issue_report_messages, public.issue_report_attachments
    FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.issue_report_can_note(p_report public.issue_reports, p_actor_role text, p_actor_key text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $function$
    SELECT coalesce(p_actor_role = 'admin' OR (p_actor_role = 'instructor'
        AND p_report.assigned_role = p_actor_role AND p_report.assigned_key = p_actor_key), false);
$function$;

CREATE OR REPLACE FUNCTION public.issue_report_can_view(p_report public.issue_reports, p_actor_role text, p_actor_key text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $function$
    SELECT coalesce((p_report.author_role = p_actor_role AND p_report.author_key = p_actor_key)
        OR public.issue_report_can_note(p_report, p_actor_role, p_actor_key), false);
$function$;

CREATE OR REPLACE FUNCTION public.issue_report_summary(p_report public.issue_reports, p_actor_role text, p_actor_key text)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $function$
    SELECT jsonb_build_object('id',p_report.id,'category',p_report.category,'subject',p_report.subject,
        'status',p_report.status,'created_at',p_report.created_at,'updated_at',p_report.updated_at,
        'author_role',p_report.author_role,'author_name',p_report.author_name,
        'can_note',public.issue_report_can_note(p_report,p_actor_role,p_actor_key),
        'assigned_email',CASE WHEN p_actor_role='admin' THEN p_report.assigned_email END,
        'assigned_name',CASE WHEN public.issue_report_can_note(p_report,p_actor_role,p_actor_key) THEN p_report.assigned_name END);
$function$;

CREATE OR REPLACE FUNCTION public.issue_report_list(p_actor_role text, p_actor_key text, p_offset integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
    SELECT coalesce(jsonb_agg(public.issue_report_summary(items.report,p_actor_role,p_actor_key)
        ORDER BY (items.report).updated_at DESC,(items.report).id DESC),'[]'::jsonb)
    FROM (
        SELECT r AS report FROM public.issue_reports r
        WHERE public.issue_report_can_view(r,p_actor_role,p_actor_key)
        ORDER BY r.updated_at DESC,r.id DESC LIMIT 101 OFFSET greatest(0,p_offset)
    ) items;
$function$;

CREATE OR REPLACE FUNCTION public.issue_report_get(p_actor_role text, p_actor_key text, p_report_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
DECLARE
    v_report public.issue_reports;
    v_notes boolean;
    v_messages jsonb;
BEGIN
    SELECT r.* INTO v_report FROM public.issue_reports r
    WHERE r.id=p_report_id AND public.issue_report_can_view(r,p_actor_role,p_actor_key);
    IF NOT FOUND THEN RETURN NULL; END IF;
    v_notes:=public.issue_report_can_note(v_report,p_actor_role,p_actor_key);
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.id,'author_role',m.author_role,'author_name',m.author_name,
        'message',m.message,'internal',m.internal,'created_at',m.created_at,
        'attachment',CASE WHEN a.id IS NOT NULL THEN jsonb_build_object('id',a.id,'name',a.name,
            'type',a.type,'size',octet_length(a.content)) END) ORDER BY m.created_at,m.id),'[]'::jsonb)
    INTO v_messages FROM public.issue_report_messages m
    LEFT JOIN public.issue_report_attachments a ON a.message_id=m.id
    WHERE m.report_id=p_report_id AND (NOT m.internal OR v_notes);
    RETURN jsonb_build_object('report',public.issue_report_summary(v_report,p_actor_role,p_actor_key),'messages',v_messages);
END;
$function$;

CREATE OR REPLACE FUNCTION public.issue_report_file(p_actor_role text, p_actor_key text, p_file_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
    SELECT jsonb_build_object('name',a.name,'type',a.type,'data',replace(encode(a.content,'base64'),chr(10),''))
    FROM public.issue_report_attachments a
    JOIN public.issue_report_messages m ON m.id=a.message_id
    JOIN public.issue_reports r ON r.id=m.report_id
    WHERE a.id=p_file_id AND public.issue_report_can_view(r,p_actor_role,p_actor_key)
      AND (NOT m.internal OR public.issue_report_can_note(r,p_actor_role,p_actor_key));
$function$;

CREATE OR REPLACE FUNCTION public.issue_report_add_message(p_report_id uuid, p_actor_role text, p_actor_key text,
    p_actor_name text, p_request_id uuid, p_message text, p_internal boolean, p_initial boolean, p_attachment jsonb)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $function$
DECLARE
    v_previous public.issue_report_messages;
    v_file public.issue_report_attachments;
    v_message_id uuid;
    v_bytes bytea;
BEGIN
    IF p_attachment IS NOT NULL THEN
        IF coalesce(length(p_attachment->>'data'),0) NOT BETWEEN 4 AND 4194304 THEN
            RAISE EXCEPTION 'INVALID_ATTACHMENT';
        END IF;
        v_bytes:=decode(p_attachment->>'data','base64');
    END IF;
    SELECT m.* INTO v_previous FROM public.issue_report_messages m
    WHERE m.author_role=p_actor_role AND m.author_key=p_actor_key AND m.request_id=p_request_id;
    IF FOUND THEN
        SELECT a.* INTO v_file FROM public.issue_report_attachments a WHERE a.message_id=v_previous.id;
        IF (v_previous.report_id,v_previous.message,v_previous.internal,v_previous.initial)
                IS DISTINCT FROM (p_report_id,p_message,p_internal,p_initial)
            OR (v_file.name,v_file.type,v_file.content) IS DISTINCT FROM (p_attachment->>'name',p_attachment->>'type',v_bytes) THEN
            RAISE EXCEPTION 'ISSUE_REPORT_RETRY_CONFLICT';
        END IF;
        RETURN false;
    END IF;
    INSERT INTO public.issue_report_messages(report_id,author_role,author_key,author_name,request_id,message,internal,initial)
    VALUES(p_report_id,p_actor_role,p_actor_key,p_actor_name,p_request_id,p_message,p_internal,p_initial)
    RETURNING id INTO v_message_id;
    IF p_attachment IS NOT NULL THEN
        INSERT INTO public.issue_report_attachments(message_id,name,type,content)
        VALUES(v_message_id,p_attachment->>'name',p_attachment->>'type',v_bytes);
    END IF;
    RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.issue_report_create(p_actor_role text, p_actor_key text, p_actor_name text,
    p_request_id uuid, p_category text, p_subject text, p_message text, p_attachment jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
DECLARE
    v_report public.issue_reports;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws(':',p_actor_role,p_actor_key,p_request_id),0));
    SELECT r.* INTO v_report FROM public.issue_report_messages m JOIN public.issue_reports r ON r.id=m.report_id
    WHERE m.author_role=p_actor_role AND m.author_key=p_actor_key AND m.request_id=p_request_id;
    IF FOUND THEN
        IF (v_report.category,v_report.subject) IS DISTINCT FROM (p_category,p_subject) THEN
            RAISE EXCEPTION 'ISSUE_REPORT_RETRY_CONFLICT';
        END IF;
    ELSE
        INSERT INTO public.issue_reports(author_role,author_key,author_name,category,subject)
        VALUES(p_actor_role,p_actor_key,p_actor_name,p_category,p_subject) RETURNING * INTO v_report;
    END IF;
    PERFORM public.issue_report_add_message(v_report.id,p_actor_role,p_actor_key,p_actor_name,
        p_request_id,p_message,false,true,p_attachment);
    RETURN v_report.id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.issue_report_reply(p_actor_role text, p_actor_key text, p_actor_name text,
    p_request_id uuid, p_report_id uuid, p_message text, p_internal boolean, p_attachment jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
DECLARE
    v_report public.issue_reports;
    v_added boolean;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws(':',p_actor_role,p_actor_key,p_request_id),0));
    SELECT r.* INTO v_report FROM public.issue_reports r
    WHERE r.id=p_report_id AND public.issue_report_can_view(r,p_actor_role,p_actor_key) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'ISSUE_REPORT_NOT_FOUND'; END IF;
    IF p_internal AND NOT public.issue_report_can_note(v_report,p_actor_role,p_actor_key) THEN
        RAISE EXCEPTION 'ISSUE_REPORT_FORBIDDEN';
    END IF;
    v_added:=public.issue_report_add_message(p_report_id,p_actor_role,p_actor_key,p_actor_name,
        p_request_id,p_message,p_internal,false,p_attachment);
    IF v_added AND NOT p_internal THEN
        UPDATE public.issue_reports SET updated_at=greatest(updated_at,statement_timestamp()) WHERE id=p_report_id;
    END IF;
    RETURN p_report_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.issue_report_update(p_actor_role text, p_actor_key text, p_report_id uuid,
    p_status text, p_assign boolean, p_relay jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
BEGIN
    IF p_actor_role IS DISTINCT FROM 'admin' OR p_actor_key IS NULL THEN RAISE EXCEPTION 'ISSUE_REPORT_FORBIDDEN'; END IF;
    UPDATE public.issue_reports SET
        status=coalesce(p_status,status),
        assigned_role=CASE WHEN p_assign THEN p_relay->>'role' ELSE assigned_role END,
        assigned_key=CASE WHEN p_assign THEN p_relay->>'key' ELSE assigned_key END,
        assigned_email=CASE WHEN p_assign THEN p_relay->>'email' ELSE assigned_email END,
        assigned_name=CASE WHEN p_assign THEN p_relay->>'name' ELSE assigned_name END,
        updated_at=CASE WHEN p_status IS NOT NULL AND p_status IS DISTINCT FROM status
            THEN greatest(updated_at,statement_timestamp()) ELSE updated_at END
    WHERE id=p_report_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'ISSUE_REPORT_NOT_FOUND'; END IF;
    RETURN p_report_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.issue_report_can_note(public.issue_reports,text,text),
    public.issue_report_can_view(public.issue_reports,text,text), public.issue_report_summary(public.issue_reports,text,text),
    public.issue_report_add_message(uuid,text,text,text,uuid,text,boolean,boolean,jsonb),
    public.issue_report_list(text,text,integer), public.issue_report_get(text,text,uuid),
    public.issue_report_file(text,text,uuid), public.issue_report_create(text,text,text,uuid,text,text,text,jsonb),
    public.issue_report_reply(text,text,text,uuid,uuid,text,boolean,jsonb), public.issue_report_update(text,text,uuid,text,boolean,jsonb)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.issue_report_list(text,text,integer), public.issue_report_get(text,text,uuid),
    public.issue_report_file(text,text,uuid), public.issue_report_create(text,text,text,uuid,text,text,text,jsonb),
    public.issue_report_reply(text,text,text,uuid,uuid,text,boolean,jsonb), public.issue_report_update(text,text,uuid,text,boolean,jsonb)
TO service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
