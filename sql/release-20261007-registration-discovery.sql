-- Local preparation: optional historical acquisition source, required for new pack registrations by the application.
-- Existing registration facts, acknowledgements, payment records, routines and access policies remain unchanged.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.inscription_notifications
    ADD COLUMN IF NOT EXISTS discovery_source text,
    ADD COLUMN IF NOT EXISTS discovery_source_detail text;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.inscription_notifications'::regclass
          AND conname = 'inscription_discovery_source_valid'
    ) THEN
        ALTER TABLE public.inscription_notifications
            ADD CONSTRAINT inscription_discovery_source_valid CHECK (
                discovery_source IS NULL OR discovery_source IN (
                    'google', 'word_of_mouth', 'social_media', 'artificial_intelligence', 'other'
                )
            );
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.inscription_notifications'::regclass
          AND conname = 'inscription_discovery_detail_valid'
    ) THEN
        ALTER TABLE public.inscription_notifications
            ADD CONSTRAINT inscription_discovery_detail_valid CHECK (
                CASE WHEN discovery_source = 'other' THEN
                    discovery_source_detail IS NOT NULL
                    AND char_length(discovery_source_detail) <= 200
                    AND char_length(btrim(discovery_source_detail, E' \t\n\r\f' || chr(11))) BETWEEN 1 AND 200
                ELSE discovery_source_detail IS NULL
                END
            );
    END IF;
END
$$;

COMMIT;
