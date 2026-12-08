-- Prepared only: enable communication applications without unrelated availability answers.
-- Preserve historical dossiers, their access rules, documents and receipt queue.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE public.candidatures DROP CONSTRAINT IF EXISTS candidatures_recruitment_details_shape;
ALTER TABLE public.candidatures ADD CONSTRAINT candidatures_recruitment_details_shape CHECK (
    recruitment_details IS NULL OR (
        jsonb_typeof(recruitment_details) = 'object'
        AND octet_length(recruitment_details::text) <= 6000
        AND recruitment_details->>'version' = '1'
        AND (
            -- The historical structure stays valid, including pre-existing dossiers.
            (recruitment_details->>'workload' IN ('full_time', 'half_time')
                AND jsonb_typeof(recruitment_details->'saturday') = 'boolean'
                AND jsonb_typeof(recruitment_details->'weekdays') = 'array'
                AND jsonb_typeof(recruitment_details->'periods') = 'array')
            OR
            (poste = 'Communication et réseaux'
                AND jsonb_typeof(recruitment_details->'start_date') = 'string'
                AND recruitment_details->>'start_date' ~ '^\d{4}-\d{2}-\d{2}$'
                AND jsonb_typeof(recruitment_details->'communication') = 'object'
                AND recruitment_details#>>'{communication,profile}' IN ('internship', 'graduate')
                AND jsonb_typeof(recruitment_details#>'{communication,portfolio_url}') = 'string'
                AND btrim(recruitment_details#>>'{communication,portfolio_url}') ~ '^https?://[^[:space:]]+$'
                AND CASE WHEN jsonb_typeof(recruitment_details#>'{communication,video_urls}') = 'array'
                    THEN jsonb_array_length(recruitment_details#>'{communication,video_urls}') BETWEEN
                        CASE WHEN recruitment_details#>>'{communication,profile}' = 'internship' THEN 4 ELSE 0 END AND 12
                    ELSE false END
                AND (recruitment_details#>>'{communication,profile}' = 'graduate' OR (
                    jsonb_typeof(recruitment_details#>'{communication,internship_duration}') = 'string'
                    AND btrim(recruitment_details#>>'{communication,internship_duration}') <> ''
                    AND jsonb_typeof(recruitment_details#>'{communication,school}') = 'string'
                    AND btrim(recruitment_details#>>'{communication,school}') <> ''
                    AND jsonb_typeof(recruitment_details#>'{communication,study_program}') = 'string'
                    AND btrim(recruitment_details#>>'{communication,study_program}') <> ''
                ))
            )
        )
    ) IS TRUE
);

COMMENT ON COLUMN public.candidatures.recruitment_details IS 'Versioned recruitment details: availability/teaching qualifications for existing roles; portfolio and optional internship details for Communication et réseaux. NULL for historical applications.';
COMMIT;
