-- Keep the existing private RPC and response contract used by the published site.
-- Skip complete/reviewed dossiers before inspecting file contents and revisions.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $$
BEGIN
    IF to_regprocedure('public.admin_document_review_queue(timestamp with time zone)') IS NULL
        OR to_regclass('public.student_document_submissions') IS NULL THEN
        RAISE EXCEPTION 'DOCUMENT_REVIEW_QUEUE_PREREQUISITE_MISSING';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_proc
        WHERE oid = 'public.admin_document_review_queue(timestamptz)'::regprocedure
            AND md5(replace(prosrc,chr(13),'')) IN (
                'ab01bd56e62430ecf48d36a08be0cab6',
                '608186d35781cc079f8398c5e03d2eff'
            )
            AND prosecdef AND provolatile = 's'
    ) THEN
        RAISE EXCEPTION 'DOCUMENT_REVIEW_QUEUE_DEFINITION_CHANGED';
    END IF;
    IF has_function_privilege('anon','public.admin_document_review_queue(timestamptz)','EXECUTE')
        OR has_function_privilege('authenticated','public.admin_document_review_queue(timestamptz)','EXECUTE')
        OR NOT has_function_privilege('service_role','public.admin_document_review_queue(timestamptz)','EXECUTE') THEN
        RAISE EXCEPTION 'DOCUMENT_REVIEW_QUEUE_ACCESS_CHANGED';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_document_review_queue(p_since timestamptz)
RETURNS TABLE(user_email text,user_name text,pending_count integer,documents_count integer,last_uploaded_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    item record;
    docs jsonb;
    pending integer;
    required text[];
    profile jsonb;
BEGIN
    IF p_since IS NULL THEN RAISE EXCEPTION 'SINCE_REQUIRED'; END IF;
    FOR item IN
        WITH latest_notifications AS MATERIALIZED (
            -- Sort identifiers and scalar fields without materializing historical files.
            SELECT DISTINCT ON (lower(trim(historical.user_email))) historical.id
            FROM public.inscription_notifications historical
            WHERE coalesce(trim(historical.user_email),'') <> ''
            ORDER BY lower(trim(historical.user_email)),historical.created_at DESC,historical.id DESC
        ), submitted_emails AS MATERIALIZED (
            SELECT lower(trim(u.email)) email
            FROM public.student_document_submissions s
            JOIN public.users u ON u.id = s.user_id
        )
        SELECT lower(trim(u.email)) email,concat_ws(' ',u.prenom,u.nom) name,
            u.documents::jsonb docs,s.submitted_at uploaded,true is_batch,
            s.content_revision revision,u.id user_id
        FROM public.student_document_submissions s
        JOIN public.users u ON u.id = s.user_id
        WHERE s.submitted_at >= p_since
        UNION ALL
        SELECT lower(trim(n.user_email)),
            coalesce(nullif(trim(concat_ws(' ',n.user_prenom,n.user_nom)),''),n.user_name,n.user_email),
            n.documents::jsonb,n.created_at,false,NULL::text,NULL::bigint
        FROM latest_notifications latest
        JOIN public.inscription_notifications n ON n.id = latest.id
        WHERE n.status IN ('approved','accepted')
            AND NOT EXISTS (
                SELECT 1 FROM submitted_emails submitted
                WHERE submitted.email = lower(trim(n.user_email))
            )
    LOOP
        docs := public.student_document_map(item.docs);
        -- CASE prevents file validation from being evaluated for accepted/rejected files.
        SELECT count(*)::integer INTO pending
        FROM jsonb_each(docs) d
        WHERE CASE
            WHEN lower(coalesce(d.value->>'status','')) = 'pending'
                OR (coalesce(d.value->>'status','') = ''
                    AND (coalesce(d.value->>'name','') <> '' OR coalesce(d.value->>'data','') <> ''))
            THEN CASE
                WHEN item.is_batch THEN public.student_document_is_file(d.value)
                ELSE public.student_document_uploaded_at(d.value,item.uploaded) >= p_since
            END
            ELSE false
        END;
        IF pending = 0 THEN CONTINUE; END IF;

        IF item.is_batch THEN
            -- A full profile is needed only for a dossier with files awaiting review.
            SELECT to_jsonb(u) - 'documents' INTO profile
            FROM public.users u WHERE u.id = item.user_id;
            required := public.student_document_required_keys(public.student_document_profile(item.email,profile));
            IF cardinality(required) = 0
                OR public.student_document_revision(docs,required) IS DISTINCT FROM item.revision
                OR EXISTS (
                    SELECT 1 FROM unnest(required) key
                    WHERE NOT public.student_document_is_file(docs->key)
                        OR lower(coalesce(docs->key->>'status','')) = 'rejected'
                ) THEN
                CONTINUE;
            END IF;
        END IF;

        user_email := item.email;
        user_name := coalesce(nullif(trim(item.name),''),item.email);
        pending_count := pending;
        documents_count := pending;
        last_uploaded_at := item.uploaded;
        RETURN NEXT;
    END LOOP;
END;
$$;

COMMIT;
