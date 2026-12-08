-- Private documents up to 20 Mo. Apply after the explicit-validation migration.
-- Existing inline files, drafts, review decisions and notification counts are preserved.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES('student-documents','student-documents',false,20000000,ARRAY['application/pdf','image/jpeg','image/png','image/webp'])
ON CONFLICT(id) DO UPDATE SET public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

-- A permissive policy for another bucket must never expose student identity documents.
DROP POLICY IF EXISTS student_documents_private_browser ON storage.objects;
CREATE POLICY student_documents_private_browser ON storage.objects AS RESTRICTIVE FOR ALL TO anon,authenticated
    USING(bucket_id<>'student-documents') WITH CHECK(bucket_id<>'student-documents');

CREATE OR REPLACE FUNCTION public.student_document_is_file(p_document jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
    SELECT coalesce(jsonb_typeof(p_document)='object' AND (
        (p_document->>'data') ~* '^data:(image/(png|jpeg|jpg|webp)|application/pdf);base64,[A-Za-z0-9+/=\r\n]+$'
        OR (p_document->>'data') ~ '^storage://student-documents/[1-9][0-9]*/(pieceIdentite|assr|jdc|justifDomicile|ephoto|certifHebergement|pieceHebergeur|pieceIdentiteParent|codeStudentCardFile)/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    ),false)
$$;
CREATE OR REPLACE FUNCTION public.update_student_document_workspace(p_email text,p_action text,p_key text,p_document jsonb,p_actor text,p_revision text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE student public.users%ROWTYPE; notification public.inscription_notifications%ROWTYPE;
    workspace_documents jsonb; canonical jsonb; draft jsonb; existing jsonb; required text[]; state jsonb;
    submission public.student_document_submissions%ROWTYPE; now_at timestamptz:=clock_timestamp();
    revision text; pending integer; item record; changed boolean:=false;
BEGIN
    IF coalesce(trim(p_email),'')='' OR coalesce(trim(p_actor),'')='' OR coalesce(p_action,'') NOT IN ('save','delete','submit') THEN RAISE EXCEPTION 'INVALID_REQUEST'; END IF;
    IF p_action<>'submit' AND coalesce(p_key,'') NOT IN
        ('pieceIdentite','assr','jdc','justifDomicile','ephoto','certifHebergement','pieceHebergeur','pieceIdentiteParent','codeStudentCardFile') THEN RAISE EXCEPTION 'INVALID_DOCUMENT'; END IF;
    IF p_action='save' AND (NOT public.student_document_is_file(p_document) OR length(p_document->>'data')>1400000) THEN RAISE EXCEPTION 'INVALID_DOCUMENT'; END IF;
    -- Use the registration/review lock order, then serialize all changes for this student.
    SELECT * INTO notification FROM public.inscription_notifications WHERE lower(trim(user_email))=lower(trim(p_email))
        ORDER BY created_at DESC,id DESC LIMIT 1 FOR UPDATE;
    SELECT * INTO student FROM public.users WHERE lower(trim(email))=lower(trim(p_email)) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND'; END IF;
    IF p_action='save' AND p_document->>'data' LIKE 'storage://%' THEN
        IF split_part(p_document->>'data','/',4) IS DISTINCT FROM student.id::text
            OR split_part(p_document->>'data','/',5) IS DISTINCT FROM p_key
            OR coalesce(p_document->>'type','') NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
            OR jsonb_typeof(p_document->'size_bytes') IS DISTINCT FROM 'number'
            OR coalesce(p_document->>'size_bytes','') !~ '^[1-9][0-9]{0,7}$' THEN RAISE EXCEPTION 'INVALID_DOCUMENT'; END IF;
        IF (p_document->>'size_bytes')::bigint>20000000 THEN RAISE EXCEPTION 'INVALID_DOCUMENT'; END IF;
    END IF;
    canonical:=public.student_document_map(to_jsonb(notification)->'documents') || public.student_document_map(to_jsonb(student)->'documents');
    SELECT d.documents INTO draft FROM public.student_document_drafts d WHERE user_id=student.id FOR UPDATE;
    workspace_documents:=coalesce(draft,canonical);
    FOR item IN SELECT key,value FROM jsonb_each(canonical) LOOP
        IF item.value->>'status'='accepted' OR (workspace_documents->item.key->>'data'=item.value->>'data' AND workspace_documents->item.key->>'status' IS DISTINCT FROM 'draft') THEN
            workspace_documents:=jsonb_set(workspace_documents,ARRAY[item.key],item.value,true);
        END IF;
    END LOOP;
    required:=public.student_document_required_keys(public.student_document_profile(student.email,to_jsonb(student)));
    SELECT * INTO submission FROM public.student_document_submissions WHERE user_id=student.id;
    existing:=workspace_documents->p_key;
    IF p_action='save' THEN
        IF existing->>'status'='accepted' AND existing->>'data' IS DISTINCT FROM p_document->>'data' THEN RAISE EXCEPTION 'DOCUMENT_ALREADY_ACCEPTED'; END IF;
        IF existing->>'status' IS DISTINCT FROM 'accepted' AND
            (existing->>'data' IS DISTINCT FROM p_document->>'data' OR existing->>'status'='rejected' OR existing->>'name' IS DISTINCT FROM p_document->>'name') THEN
            workspace_documents:=jsonb_set(workspace_documents,ARRAY[p_key],jsonb_build_object('name',left(coalesce(p_document->>'name','document'),180),
                'type',left(coalesce(p_document->>'type',''),100),'data',p_document->>'data','size_bytes',p_document->'size_bytes',
                'status','draft','admin_comment','','uploaded_by',lower(trim(p_actor)),'uploaded_at',now_at),true);
            changed:=true;
        END IF;
    ELSIF p_action='delete' THEN
        IF NOT public.student_document_is_file(existing) THEN RAISE EXCEPTION 'DOCUMENT_NOT_FOUND'; END IF;
        IF existing->>'status'='accepted' THEN RAISE EXCEPTION 'DOCUMENT_ALREADY_ACCEPTED'; END IF;
        IF coalesce(p_revision,'')='' OR md5(existing->>'data') IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'DOCUMENT_CHANGED'; END IF;
        workspace_documents:=workspace_documents-p_key;changed:=true;
    ELSE
        state:=public.student_document_workspace_state(workspace_documents,required,submission.content_revision,draft IS NOT NULL,submission.submitted_at);
        IF coalesce(p_revision,'')='' OR state->>'revision' IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'DOCUMENT_CHANGED'; END IF;
        IF cardinality(required)=0 THEN RETURN state||jsonb_build_object('error','DOCUMENTS_NOT_REQUIRED'); END IF;
        IF NOT (state->>'complete')::boolean THEN RETURN state||jsonb_build_object('error','DOCUMENTS_INCOMPLETE'); END IF;
        -- Accepted files can never be replaced by an older draft, including a concurrent review.
        FOR item IN SELECT key,value FROM jsonb_each(workspace_documents) WHERE value->>'status'='draft' LOOP
            workspace_documents:=jsonb_set(workspace_documents,ARRAY[item.key],item.value||jsonb_build_object('status','pending'),true);
        END LOOP;
        revision:=public.student_document_revision(workspace_documents,required);
        IF submission.content_revision IS DISTINCT FROM revision THEN
            INSERT INTO public.student_document_submissions(user_id,content_revision,submitted_at) VALUES(student.id,revision,now_at)
                ON CONFLICT(user_id) DO UPDATE SET content_revision=excluded.content_revision,submitted_at=excluded.submitted_at;
            UPDATE public.users u SET documents=workspace_documents WHERE u.id=student.id;
            SELECT count(*)::integer INTO pending FROM jsonb_each(workspace_documents) WHERE public.student_document_is_file(value) AND lower(coalesce(value->>'status','pending'))='pending';
            IF notification.id IS NOT NULL THEN UPDATE public.inscription_notifications n SET documents=workspace_documents,documents_count=pending WHERE n.id=notification.id; END IF;
            submission.content_revision:=revision;submission.submitted_at:=now_at;changed:=true;
        END IF;
        DELETE FROM public.student_document_drafts WHERE user_id=student.id;
        RETURN public.student_document_workspace_state(workspace_documents,required,submission.content_revision,false,submission.submitted_at)||jsonb_build_object('changed',changed);
    END IF;
    IF changed THEN
        INSERT INTO public.student_document_drafts(user_id,documents,updated_at) VALUES(student.id,workspace_documents,now_at)
            ON CONFLICT(user_id) DO UPDATE SET documents=excluded.documents,updated_at=excluded.updated_at;
        draft:=workspace_documents;
    END IF;
    RETURN public.student_document_workspace_state(workspace_documents,required,submission.content_revision,draft IS NOT NULL,submission.submitted_at)||jsonb_build_object('changed',changed);
END;
$$;
REVOKE ALL ON FUNCTION public.student_document_is_file(jsonb),public.update_student_document_workspace(text,text,text,jsonb,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.update_student_document_workspace(text,text,text,jsonb,text,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
