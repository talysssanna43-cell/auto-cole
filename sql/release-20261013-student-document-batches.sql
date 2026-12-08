-- Private atomic document saves/reviews. No historical backfill, mail or student changes.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE IF NOT EXISTS public.student_document_submissions (
    user_id bigint PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
    content_revision text NOT NULL CHECK (content_revision ~ '^[0-9a-f]{32}$'),
    submitted_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.student_document_submissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.student_document_submissions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.student_document_submissions TO service_role;

CREATE OR REPLACE FUNCTION public.student_document_map(p_value jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = public, pg_temp AS $$
BEGIN
    IF jsonb_typeof(p_value) = 'string' THEN
        BEGIN p_value := (p_value #>> '{}')::jsonb;
        EXCEPTION WHEN invalid_text_representation THEN RETURN '{}'::jsonb; END;
    END IF;
    RETURN CASE WHEN jsonb_typeof(p_value) = 'object' THEN p_value ELSE '{}'::jsonb END;
END;
$$;

CREATE OR REPLACE FUNCTION public.student_document_required_keys(p_profile jsonb)
RETURNS text[] LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE keys text[]; birth date; today date := (now() AT TIME ZONE 'Europe/Paris')::date;
BEGIN
    IF lower(trim(coalesce(p_profile->>'forfait', ''))) IN ('code','code-etudiant','code-classique') THEN RETURN ARRAY[]::text[]; END IF;
    keys := CASE WHEN lower(coalesce(p_profile->>'permis_invalide', '')) = 'oui'
        THEN ARRAY['pieceIdentite','ephoto'] ELSE ARRAY['pieceIdentite','assr','jdc','justifDomicile','ephoto'] END;
    IF lower(coalesce(p_profile->>'is_heberge', '')) = 'oui' THEN keys := keys || ARRAY['certifHebergement','pieceHebergeur']; END IF;
    BEGIN birth := nullif(left(p_profile->>'date_nais', 10),'')::date;
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN birth := NULL; END;
    IF birth IS NOT NULL AND birth <= today AND birth > today - interval '18 years' THEN keys := keys || ARRAY['pieceIdentiteParent']; END IF;
    RETURN keys;
END;
$$;

CREATE OR REPLACE FUNCTION public.student_document_profile(p_email text,p_profile jsonb)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT (coalesce(p_profile,'{}') - 'documents') || jsonb_build_object(
        'is_heberge',coalesce(nullif(p_profile->>'is_heberge',''),
            (SELECT is_heberge FROM public.inscription_notifications WHERE lower(trim(user_email))=lower(trim(p_email))
                AND lower(trim(is_heberge)) IN ('oui','non') ORDER BY created_at DESC,id DESC LIMIT 1)),
        'permis_invalide',coalesce(nullif(p_profile->>'permis_invalide',''),
            (SELECT permis_invalide FROM public.inscription_notifications WHERE lower(trim(user_email))=lower(trim(p_email))
                AND lower(trim(permis_invalide)) IN ('oui','non') ORDER BY created_at DESC,id DESC LIMIT 1)),
        'date_nais',coalesce(nullif(p_profile->>'date_nais',''),
            (SELECT user_date_naissance::text FROM public.inscription_notifications WHERE lower(trim(user_email))=lower(trim(p_email))
                AND user_date_naissance IS NOT NULL ORDER BY created_at DESC,id DESC LIMIT 1)))
$$;

CREATE OR REPLACE FUNCTION public.student_document_uploaded_at(p_document jsonb,p_fallback timestamptz)
RETURNS timestamptz LANGUAGE plpgsql IMMUTABLE SET search_path = public, pg_temp AS $$
BEGIN
    RETURN coalesce(nullif(p_document->>'uploaded_at','')::timestamptz,p_fallback);
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.student_document_is_file(p_document jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
    SELECT coalesce(jsonb_typeof(p_document) = 'object' AND
        (p_document->>'data') ~* '^data:(image/(png|jpeg|jpg|webp)|application/pdf);base64,[A-Za-z0-9+/=\r\n]+$', false)
$$;

CREATE OR REPLACE FUNCTION public.student_document_revision(p_documents jsonb,p_required text[])
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
    SELECT md5(coalesce(jsonb_object_agg(key,jsonb_build_object('data',md5(value->>'data'),
        'upload',value->>'uploaded_at'))::text,'{}') || to_jsonb(p_required)::text)
    FROM jsonb_each(p_documents) WHERE public.student_document_is_file(value)
$$;

CREATE OR REPLACE FUNCTION public.submit_student_document(p_email text, p_key text, p_document jsonb, p_actor text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE student public.users%ROWTYPE; notification public.inscription_notifications%ROWTYPE;
    docs jsonb; existing jsonb; saved jsonb; required text[]; missing text[]; revision text;
    previous_revision text; submitted boolean := false; pending integer; changed boolean := false;
    now_at timestamptz := clock_timestamp();
BEGIN
    IF coalesce(trim(p_email),'') = '' OR coalesce(trim(p_actor),'') = '' OR
       coalesce(p_key,'') NOT IN ('pieceIdentite','assr','jdc','justifDomicile','ephoto','certifHebergement','pieceHebergeur','pieceIdentiteParent','codeStudentCardFile') OR
       NOT public.student_document_is_file(p_document) OR length(p_document->>'data') > 1400000 THEN
        RAISE EXCEPTION 'INVALID_DOCUMENT';
    END IF;
    -- Match the existing registration approval order: notification first, user second.
    SELECT * INTO notification FROM public.inscription_notifications
        WHERE lower(trim(user_email)) = lower(trim(p_email)) ORDER BY created_at DESC, id DESC LIMIT 1 FOR UPDATE;
    SELECT * INTO student FROM public.users WHERE lower(trim(email)) = lower(trim(p_email)) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND'; END IF;
    docs := public.student_document_map(to_jsonb(student)->'documents');
    -- Preserve historical notification-only documents on a student's first save.
    IF notification.id IS NOT NULL THEN docs := public.student_document_map(to_jsonb(notification)->'documents') || docs; END IF;
    existing := docs->p_key;
    IF existing->>'status' = 'accepted' AND existing->>'data' IS DISTINCT FROM p_document->>'data' THEN RAISE EXCEPTION 'DOCUMENT_ALREADY_ACCEPTED'; END IF;
    IF existing->>'status' IS DISTINCT FROM 'accepted' AND (existing->>'data' IS DISTINCT FROM p_document->>'data' OR existing->>'status' = 'rejected' OR
       existing->>'name' IS DISTINCT FROM p_document->>'name') THEN
        saved := jsonb_build_object('name', left(coalesce(p_document->>'name','document'),180),
            'type',left(coalesce(p_document->>'type',''),100),'data',p_document->>'data',
            'status','pending','admin_comment','','uploaded_by',lower(trim(p_actor)),
            'uploaded_at',now_at);
        docs := jsonb_set(docs, ARRAY[p_key], saved, true);
        changed := true;
    END IF;
    IF docs IS DISTINCT FROM public.student_document_map(to_jsonb(student)->'documents') THEN
        UPDATE public.users SET documents=docs WHERE id=student.id;
    END IF;
    required := public.student_document_required_keys(public.student_document_profile(student.email,to_jsonb(student)));
    SELECT coalesce(array_agg(key),ARRAY[]::text[]) INTO missing FROM unnest(required) key
        WHERE NOT public.student_document_is_file(docs->key) OR lower(coalesce(docs->key->>'status','')) = 'rejected';
    IF cardinality(required)>0 AND cardinality(missing) = 0 THEN
        revision := public.student_document_revision(docs,required);
        SELECT content_revision INTO previous_revision FROM public.student_document_submissions WHERE user_id = student.id;
        IF previous_revision IS DISTINCT FROM revision THEN
            INSERT INTO public.student_document_submissions(user_id,content_revision,submitted_at) VALUES(student.id,revision,now_at)
            ON CONFLICT (user_id) DO UPDATE SET content_revision=excluded.content_revision,submitted_at=excluded.submitted_at;
            SELECT count(*)::integer INTO pending FROM jsonb_each(docs)
                WHERE public.student_document_is_file(value) AND lower(coalesce(value->>'status','pending')) = 'pending';
            IF notification.id IS NOT NULL THEN
                UPDATE public.inscription_notifications SET documents=docs,documents_count=pending WHERE id=notification.id;
            END IF;
            submitted := true;
        END IF;
    END IF;
    RETURN jsonb_build_object('documents',docs,'expected',required,'missing',missing,
        'complete',cardinality(missing)=0,'submitted',submitted,'changed',changed);
END;
$$;

CREATE OR REPLACE FUNCTION public.review_student_document(p_email text,p_key text,p_status text,p_comment text,p_actor text,p_revision text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE student public.users%ROWTYPE; notification public.inscription_notifications%ROWTYPE;
    docs jsonb; reviewed jsonb; notification_docs jsonb; pending integer;
BEGIN
    IF coalesce(p_status,'') NOT IN ('accepted','rejected','pending') OR coalesce(trim(p_email),'')='' OR coalesce(trim(p_actor),'')='' OR
       coalesce(p_key,'') !~ '^[A-Za-z0-9_-]{1,60}$' THEN RAISE EXCEPTION 'INVALID_REQUEST'; END IF;
    IF p_status='rejected' AND coalesce(trim(p_comment),'')='' THEN RAISE EXCEPTION 'COMMENT_REQUIRED'; END IF;
    SELECT * INTO notification FROM public.inscription_notifications WHERE lower(trim(user_email))=lower(trim(p_email))
        ORDER BY created_at DESC,id DESC LIMIT 1 FOR UPDATE;
    SELECT * INTO student FROM public.users WHERE lower(trim(email))=lower(trim(p_email)) FOR UPDATE;
    docs := public.student_document_map(to_jsonb(notification)->'documents') || public.student_document_map(to_jsonb(student)->'documents');
    IF NOT public.student_document_is_file(docs->p_key) THEN RAISE EXCEPTION 'DOCUMENT_NOT_FOUND'; END IF;
    IF coalesce(p_revision,'')<>'' AND md5(docs->p_key->>'data')<>p_revision THEN RAISE EXCEPTION 'DOCUMENT_CHANGED'; END IF;
    reviewed := (docs->p_key) || jsonb_build_object('status',p_status,
        'admin_comment',CASE WHEN p_status='rejected' THEN left(trim(p_comment),800) ELSE '' END,
        'reviewed_by',lower(trim(p_actor)),'reviewed_at',clock_timestamp());
    docs := jsonb_set(docs,ARRAY[p_key],reviewed,true);
    IF student.id IS NOT NULL THEN UPDATE public.users SET documents=docs WHERE id=student.id; END IF;
    -- Review only the matching notification version; never copy a stale file over a replacement.
    notification_docs := public.student_document_map(to_jsonb(notification)->'documents');
    IF notification.id IS NOT NULL AND notification_docs->p_key->>'data' = reviewed->>'data' THEN
        notification_docs := jsonb_set(notification_docs,ARRAY[p_key],reviewed,true);
        SELECT count(*)::integer INTO pending FROM jsonb_each(notification_docs)
            WHERE public.student_document_is_file(value) AND lower(coalesce(value->>'status','pending'))='pending';
        UPDATE public.inscription_notifications SET documents=notification_docs,documents_count=pending WHERE id=notification.id;
    END IF;
    RETURN jsonb_build_object('status',p_status,'admin_comment',reviewed->>'admin_comment');
END;
$$;

-- Keep existing historical queue entries; new saves enter this queue only as a complete dossier.
CREATE OR REPLACE FUNCTION public.admin_document_review_queue(p_since timestamptz)
RETURNS TABLE(user_email text,user_name text,pending_count integer,documents_count integer,last_uploaded_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE item record; docs jsonb; pending integer; required text[];
BEGIN
    IF p_since IS NULL THEN RAISE EXCEPTION 'SINCE_REQUIRED'; END IF;
    FOR item IN
        SELECT lower(trim(u.email)) email,concat_ws(' ',u.prenom,u.nom) name,u.documents::jsonb docs,s.submitted_at uploaded,
            true is_batch,s.content_revision revision,to_jsonb(u)-'documents' profile
        FROM public.student_document_submissions s JOIN public.users u ON u.id=s.user_id WHERE s.submitted_at>=p_since
        UNION ALL
        SELECT lower(trim(n.user_email)),coalesce(nullif(trim(concat_ws(' ',n.user_prenom,n.user_nom)),''),n.user_name,n.user_email),
            n.documents::jsonb,n.created_at,false,NULL::text,NULL::jsonb
        FROM (SELECT DISTINCT ON (lower(trim(historical.user_email))) historical.* FROM public.inscription_notifications historical
            WHERE coalesce(trim(historical.user_email),'')<>'' ORDER BY lower(trim(historical.user_email)),historical.created_at DESC,historical.id DESC) n
        WHERE n.status IN ('approved','accepted') AND NOT EXISTS (
            SELECT 1 FROM public.student_document_submissions s JOIN public.users u ON u.id=s.user_id
            WHERE lower(trim(u.email))=lower(trim(n.user_email)))
    LOOP
        docs := public.student_document_map(item.docs);
        IF item.is_batch THEN
            required := public.student_document_required_keys(public.student_document_profile(item.email,item.profile));
            IF cardinality(required)=0 OR public.student_document_revision(docs,required) IS DISTINCT FROM item.revision OR EXISTS (
                SELECT 1 FROM unnest(required) key WHERE NOT public.student_document_is_file(docs->key)
                    OR lower(coalesce(docs->key->>'status',''))='rejected') THEN CONTINUE; END IF;
        END IF;
        SELECT count(*)::integer INTO pending FROM jsonb_each(docs) d
            WHERE (lower(coalesce(d.value->>'status',''))='pending' OR (coalesce(d.value->>'status','')=''
                AND (coalesce(d.value->>'name','')<>'' OR coalesce(d.value->>'data','')<>'')))
            AND (NOT item.is_batch OR public.student_document_is_file(d.value))
            AND (item.is_batch OR public.student_document_uploaded_at(d.value,item.uploaded)>=p_since);
        IF pending=0 THEN CONTINUE; END IF;
        user_email:=item.email;user_name:=coalesce(nullif(trim(item.name),''),item.email);
        pending_count:=pending;documents_count:=pending;last_uploaded_at:=item.uploaded;RETURN NEXT;
    END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.student_document_map(jsonb), public.student_document_required_keys(jsonb), public.student_document_is_file(jsonb),public.student_document_revision(jsonb,text[]),public.student_document_uploaded_at(jsonb,timestamptz),public.student_document_profile(text,jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.submit_student_document(text,text,jsonb,text), public.review_student_document(text,text,text,text,text,text), public.admin_document_review_queue(timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.submit_student_document(text,text,jsonb,text), public.review_student_document(text,text,text,text,text,text), public.admin_document_review_queue(timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.student_document_profile(text,jsonb) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
