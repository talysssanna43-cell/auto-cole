-- Prepared locally only. A code-qualified driving candidate supplies NEPH + e-photo.
-- No file, review, draft, submission, reservation or account is updated/backfilled.
-- Requires the existing document workspace migrations and code_obtained column.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $$ BEGIN
    IF to_regprocedure('public.student_document_profile(text,jsonb)') IS NULL
        OR to_regprocedure('public.student_document_required_keys(jsonb)') IS NULL
        OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public'
            AND table_name='inscription_notifications' AND column_name='code_obtained') THEN
        RAISE EXCEPTION 'DOCUMENT_WORKSPACE_PREREQUISITES_REQUIRED';
    END IF;
END $$;

CREATE OR REPLACE FUNCTION public.student_document_profile(p_email text,p_profile jsonb)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
    SELECT (coalesce(p_profile,'{}') - 'documents') || jsonb_build_object(
        'is_heberge',coalesce(nullif(p_profile->>'is_heberge',''),
            (SELECT is_heberge FROM public.inscription_notifications WHERE lower(trim(user_email))=lower(trim(p_email))
                AND lower(trim(is_heberge)) IN ('oui','non') ORDER BY created_at DESC,id DESC LIMIT 1)),
        'permis_invalide',coalesce(nullif(p_profile->>'permis_invalide',''),
            (SELECT permis_invalide FROM public.inscription_notifications WHERE lower(trim(user_email))=lower(trim(p_email))
                AND lower(trim(permis_invalide)) IN ('oui','non') ORDER BY created_at DESC,id DESC LIMIT 1)),
        'date_nais',coalesce(nullif(p_profile->>'date_nais',''),
            (SELECT user_date_naissance::text FROM public.inscription_notifications WHERE lower(trim(user_email))=lower(trim(p_email))
                AND user_date_naissance IS NOT NULL ORDER BY created_at DESC,id DESC LIMIT 1)),
        'numero_neph',coalesce(nullif(p_profile->>'numero_neph',''),
            (SELECT numero_neph FROM public.inscription_notifications WHERE lower(trim(user_email))=lower(trim(p_email))
                AND nullif(trim(numero_neph),'') IS NOT NULL ORDER BY created_at DESC,id DESC LIMIT 1)),
        'code_obtained',CASE
            WHEN lower(trim(coalesce(p_profile->>'code_obtained',''))) IN ('true','oui') THEN true
            WHEN lower(trim(coalesce(p_profile->>'code_obtained',''))) IN ('false','non') THEN false
            ELSE coalesce((SELECT code_obtained FROM public.inscription_notifications
                WHERE lower(trim(user_email))=lower(trim(p_email)) AND code_obtained IS NOT NULL
                    AND lower(trim(coalesce(status,''))) NOT IN ('rejected','cancelled')
                    AND lower(trim(coalesce(pack,''))) <> 'ajout de solde admin'
                ORDER BY created_at DESC,id DESC LIMIT 1),false) END)
$$;

CREATE OR REPLACE FUNCTION public.student_document_required_keys(p_profile jsonb)
RETURNS text[] LANGUAGE plpgsql STABLE SET search_path=public,pg_temp AS $$
DECLARE keys text[]; birth date; today date := (now() AT TIME ZONE 'Europe/Paris')::date;
BEGIN
    IF lower(trim(coalesce(p_profile->>'forfait',''))) IN ('code','code-etudiant','code-classique') THEN RETURN ARRAY[]::text[]; END IF;
    IF lower(trim(coalesce(p_profile->>'code_obtained',''))) IN ('true','oui') THEN RETURN ARRAY['ephoto']; END IF;
    keys := CASE WHEN lower(coalesce(p_profile->>'permis_invalide',''))='oui'
        THEN ARRAY['pieceIdentite','ephoto'] ELSE ARRAY['pieceIdentite','assr','jdc','justifDomicile','ephoto'] END;
    IF lower(coalesce(p_profile->>'is_heberge',''))='oui' THEN keys:=keys||ARRAY['certifHebergement','pieceHebergeur']; END IF;
    BEGIN birth:=nullif(left(p_profile->>'date_nais',10),'')::date;
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN birth:=NULL; END;
    IF birth IS NOT NULL AND birth<=today AND birth>today-interval '18 years' THEN keys:=keys||ARRAY['pieceIdentiteParent']; END IF;
    RETURN keys;
END;
$$;

-- Preserve the service-only scope; student input can never choose its own requirements.
REVOKE ALL ON FUNCTION public.student_document_profile(text,jsonb),public.student_document_required_keys(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.student_document_profile(text,jsonb) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
