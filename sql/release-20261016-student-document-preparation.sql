-- Preparation only: no RPC replacement, document transfer, upload or publication.
-- Run before a separately authorized, coordinated application release.
-- Requires the already active 13 October document-batches migration.
BEGIN ISOLATION LEVEL REPEATABLE READ;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $preflight$
BEGIN
    IF to_regclass('public.student_document_submissions') IS NULL
        OR to_regprocedure('public.submit_student_document(text,text,jsonb,text)') IS NULL
        OR to_regprocedure('public.review_student_document(text,text,text,text,text,text)') IS NULL
        OR to_regprocedure('public.admin_document_review_queue(timestamp with time zone)') IS NULL
        OR to_regprocedure('public.student_document_is_file(jsonb)') IS NULL
        OR to_regprocedure('public.student_document_profile(text,jsonb)') IS NULL THEN
        RAISE EXCEPTION 'DOCUMENT_BATCHES_PREREQUISITE_MISSING';
    END IF;
    IF to_regprocedure('public.student_document_workspace(text,boolean)') IS NOT NULL
        OR to_regprocedure('public.update_student_document_workspace(text,text,text,jsonb,text,text)') IS NOT NULL THEN
        RAISE EXCEPTION 'DOCUMENT_WORKSPACE_ALREADY_ACTIVE';
    END IF;
    IF EXISTS (SELECT 1 FROM storage.buckets WHERE id='student-documents' AND (
        name IS DISTINCT FROM 'student-documents' OR public IS DISTINCT FROM false
        OR file_size_limit IS DISTINCT FROM 20000000
        OR allowed_mime_types IS NULL
        OR NOT allowed_mime_types @> ARRAY['application/pdf','image/jpeg','image/png','image/webp']::text[]
        OR NOT allowed_mime_types <@ ARRAY['application/pdf','image/jpeg','image/png','image/webp']::text[])) THEN
        RAISE EXCEPTION 'DOCUMENT_BUCKET_CONFIGURATION_CONFLICT';
    END IF;
END;
$preflight$;

-- Only hashes/counts are retained, never document contents or student identities.
CREATE TEMP TABLE breteuil_document_preparation_before ON COMMIT DROP AS
    SELECT 'user_documents'::text kind,count(*)::bigint row_count,
        md5(coalesce(string_agg(u.id::text||':'||md5(coalesce(to_jsonb(u)->'documents','null'::jsonb)::text),E'\n' ORDER BY u.id),'')) digest
    FROM public.users u
    UNION ALL
    SELECT 'registration_documents',count(*)::bigint,
        md5(coalesce(string_agg(n.id::text||':'||md5(coalesce(to_jsonb(n)->'documents','null'::jsonb)::text)
            ||':'||coalesce(to_jsonb(n)->'documents_count','null'::jsonb)::text,E'\n' ORDER BY n.id),''))
    FROM public.inscription_notifications n
    UNION ALL
    SELECT 'document_submissions',count(*)::bigint,
        md5(coalesce(string_agg(md5(to_jsonb(s)::text),E'\n' ORDER BY s.user_id),''))
    FROM public.student_document_submissions s
    UNION ALL
    SELECT 'public_functions',count(*)::bigint,
        md5(coalesce(string_agg(p.oid::text||':'||md5(pg_get_functiondef(p.oid))||':'||p.proowner::text
            ||':'||coalesce(p.proacl::text,'<NULL>'),E'\n' ORDER BY p.oid),''))
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.prokind IN ('f','p','w')
    UNION ALL
    SELECT 'other_buckets',count(*)::bigint,
        md5(coalesce(string_agg(md5(to_jsonb(b)::text),E'\n' ORDER BY b.id),''))
    FROM storage.buckets b WHERE b.id<>'student-documents'
    UNION ALL
    SELECT 'storage_objects',count(*)::bigint,
        md5(coalesce(string_agg(md5(to_jsonb(o)::text),E'\n' ORDER BY o.id),''))
    FROM storage.objects o;

-- Preserve a previous preparation's draft rows as well as existing dossiers.
DO $draft_snapshot$
BEGIN
    IF to_regclass('public.student_document_drafts') IS NOT NULL THEN
        EXECUTE $snapshot$INSERT INTO breteuil_document_preparation_before
            SELECT 'document_drafts',count(*)::bigint,
                md5(coalesce(string_agg(md5(to_jsonb(d)::text),E'\n' ORDER BY d.user_id),''))
            FROM public.student_document_drafts d$snapshot$;
    ELSE
        INSERT INTO breteuil_document_preparation_before VALUES('document_drafts',0,md5(''));
    END IF;
END;
$draft_snapshot$;

CREATE TABLE IF NOT EXISTS public.student_document_drafts (
    user_id bigint PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
    documents jsonb NOT NULL CHECK (jsonb_typeof(documents)='object'),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.student_document_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.student_document_drafts FROM PUBLIC,anon,authenticated,service_role;

-- Never alter an existing bucket. A conflicting setting is rejected above.
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES('student-documents','student-documents',false,20000000,
    ARRAY['application/pdf','image/jpeg','image/png','image/webp'])
ON CONFLICT(id) DO NOTHING;

DO $private_policy$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='storage.objects'::regclass
        AND polname='student_documents_private_browser') THEN
        CREATE POLICY student_documents_private_browser ON storage.objects AS RESTRICTIVE FOR ALL TO anon,authenticated
            USING(bucket_id<>'student-documents') WITH CHECK(bucket_id<>'student-documents');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='storage.objects'::regclass
        AND polname='student_documents_private_browser' AND NOT polpermissive AND polcmd='*'
        AND cardinality(polroles)=2
        AND polroles @> ARRAY['anon'::regrole::oid,'authenticated'::regrole::oid]
        AND pg_get_expr(polqual,polrelid)='(bucket_id <> ''student-documents''::text)'
        AND pg_get_expr(polwithcheck,polrelid)='(bucket_id <> ''student-documents''::text)') THEN
        RAISE EXCEPTION 'DOCUMENT_PRIVATE_POLICY_CONFLICT';
    END IF;
END;
$private_policy$;

CREATE TEMP TABLE breteuil_document_preparation_after ON COMMIT DROP AS
    SELECT 'user_documents'::text kind,count(*)::bigint row_count,
        md5(coalesce(string_agg(u.id::text||':'||md5(coalesce(to_jsonb(u)->'documents','null'::jsonb)::text),E'\n' ORDER BY u.id),'')) digest
    FROM public.users u
    UNION ALL
    SELECT 'registration_documents',count(*)::bigint,
        md5(coalesce(string_agg(n.id::text||':'||md5(coalesce(to_jsonb(n)->'documents','null'::jsonb)::text)
            ||':'||coalesce(to_jsonb(n)->'documents_count','null'::jsonb)::text,E'\n' ORDER BY n.id),''))
    FROM public.inscription_notifications n
    UNION ALL
    SELECT 'document_submissions',count(*)::bigint,
        md5(coalesce(string_agg(md5(to_jsonb(s)::text),E'\n' ORDER BY s.user_id),''))
    FROM public.student_document_submissions s
    UNION ALL
    SELECT 'public_functions',count(*)::bigint,
        md5(coalesce(string_agg(p.oid::text||':'||md5(pg_get_functiondef(p.oid))||':'||p.proowner::text
            ||':'||coalesce(p.proacl::text,'<NULL>'),E'\n' ORDER BY p.oid),''))
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.prokind IN ('f','p','w')
    UNION ALL
    SELECT 'other_buckets',count(*)::bigint,
        md5(coalesce(string_agg(md5(to_jsonb(b)::text),E'\n' ORDER BY b.id),''))
    FROM storage.buckets b WHERE b.id<>'student-documents'
    UNION ALL
    SELECT 'storage_objects',count(*)::bigint,
        md5(coalesce(string_agg(md5(to_jsonb(o)::text),E'\n' ORDER BY o.id),''))
    FROM storage.objects o
    UNION ALL
    SELECT 'document_drafts',count(*)::bigint,
        md5(coalesce(string_agg(md5(to_jsonb(d)::text),E'\n' ORDER BY d.user_id),''))
    FROM public.student_document_drafts d;

DO $postflight$
BEGIN
    IF EXISTS (SELECT * FROM breteuil_document_preparation_before EXCEPT SELECT * FROM breteuil_document_preparation_after)
        OR EXISTS (SELECT * FROM breteuil_document_preparation_after EXCEPT SELECT * FROM breteuil_document_preparation_before) THEN
        RAISE EXCEPTION 'DOCUMENT_PREPARATION_PRESERVATION_FAILED';
    END IF;
    IF to_regprocedure('public.student_document_workspace(text,boolean)') IS NOT NULL
        OR to_regprocedure('public.update_student_document_workspace(text,text,text,jsonb,text,text)') IS NOT NULL THEN
        RAISE EXCEPTION 'DOCUMENT_PREPARATION_ACTIVATED_WORKFLOW';
    END IF;
END;
$postflight$;
COMMIT;
