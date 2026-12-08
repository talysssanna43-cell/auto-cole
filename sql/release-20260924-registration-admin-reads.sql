-- No backfill, no existing student/booking changes, no payment operations.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Patch only the inspected legacy function. Abort if its definition has drifted.
DO $$
DECLARE
    definition text := pg_get_functiondef('public.create_registration_account(jsonb,text,boolean)'::regprocedure);
    before_definition text := definition;
BEGIN
    IF position('v_registration_unit' in definition) > 0 THEN RETURN; END IF;
    IF position('lesson_unit_minutes' in definition) > 0 THEN
        RAISE EXCEPTION 'REGISTRATION_DEFINITION_CHANGED';
    END IF;
    definition := replace(definition, 'v_completed INTEGER :=',
        'v_registration_unit INTEGER := NULLIF(p_data ->> ''lesson_unit_minutes'', '''')::INTEGER;
    v_completed INTEGER :=');
    definition := replace(definition, 'IF v_email =',
        'IF v_registration_unit IS NOT NULL AND v_registration_unit NOT IN (45,120) THEN
        RAISE EXCEPTION ''INVALID_LESSON_FORMAT'';
    END IF;
    IF v_email =');
    definition := replace(definition,
        'transmission_type, documents, notes_admin',
        'transmission_type, documents, notes_admin, lesson_unit_minutes');
    definition := replace(definition,
        'v_documents, NULLIF(p_data ->> ''notes_admin'', '''')',
        'v_documents, NULLIF(p_data ->> ''notes_admin'', ''''), v_registration_unit');
    definition := replace(definition,
        'hours_purchased, amount_paid,',
        'hours_purchased, amount_paid, lesson_unit_minutes,');
    -- Existing-account mode keeps the existing contract format, never converts it.
    definition := replace(definition, 'v_hours, 0,',
        'v_hours, 0, (SELECT lesson_unit_minutes FROM public.users WHERE id = v_user_id),');
    IF definition = before_definition
        OR position('notes_admin, lesson_unit_minutes' in definition) = 0
        OR position('amount_paid, lesson_unit_minutes' in definition) = 0
        OR position('notes_admin'', ''''), v_registration_unit' in definition) = 0
        OR position('SELECT lesson_unit_minutes FROM public.users WHERE id = v_user_id' in definition) = 0 THEN
        RAISE EXCEPTION 'REGISTRATION_PATCH_INCOMPLETE';
    END IF;
    EXECUTE definition;
END;
$$;

-- Return review metadata only. Files remain available through the student record.
CREATE OR REPLACE FUNCTION public.admin_document_review_queue(p_since timestamptz)
RETURNS TABLE(user_email text, user_name text, pending_count integer,
              documents_count integer, last_uploaded_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    item record;
    docs jsonb;
    doc jsonb;
    uploaded timestamptz;
    pending integer;
BEGIN
    IF p_since IS NULL THEN RAISE EXCEPTION 'SINCE_REQUIRED'; END IF;
    FOR item IN
        SELECT latest.* FROM (
            SELECT DISTINCT ON (lower(trim(n.user_email)))
                n.user_email, n.user_prenom, n.user_nom, n.user_name,
                n.status, n.created_at, n.documents
            FROM public.inscription_notifications n
            WHERE coalesce(trim(n.user_email), '') <> ''
            ORDER BY lower(trim(n.user_email)), n.created_at DESC, n.id DESC
        ) latest WHERE latest.status IN ('approved', 'accepted')
    LOOP
        docs := item.documents::jsonb;
        IF jsonb_typeof(docs) = 'string' THEN
            BEGIN docs := (docs #>> '{}')::jsonb;
            EXCEPTION WHEN invalid_text_representation THEN docs := '{}'::jsonb; END;
        END IF;
        IF jsonb_typeof(docs) IS DISTINCT FROM 'object' THEN CONTINUE; END IF;
        pending := 0;
        FOR doc IN SELECT value FROM jsonb_each(docs) LOOP
            IF lower(coalesce(doc->>'status', '')) <> 'pending' AND NOT (
                coalesce(doc->>'status', '') = '' AND
                (coalesce(doc->>'name', '') <> '' OR coalesce(doc->>'data', '') <> '')
            ) THEN CONTINUE; END IF;
            BEGIN
                uploaded := coalesce(nullif(doc->>'uploaded_at', '')::timestamptz, item.created_at);
            EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN CONTINUE; END;
            IF uploaded >= p_since THEN pending := pending + 1; END IF;
        END LOOP;
        IF pending = 0 THEN CONTINUE; END IF;
        user_email := item.user_email;
        user_name := coalesce(nullif(trim(concat_ws(' ', item.user_prenom, item.user_nom)), ''),
                              nullif(item.user_name, ''), item.user_email);
        pending_count := pending;
        documents_count := pending;
        last_uploaded_at := item.created_at;
        RETURN NEXT;
    END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_document_review_queue(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_document_review_queue(timestamptz) TO service_role;
COMMIT;
