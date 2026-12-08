-- Install after release-20261114-partner-leads.sql and before the partner mail queue.
-- Unknowns and previously imported rows carry no inferred consent or reply request.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.contact_requests
    ADD COLUMN IF NOT EXISTS lead_transmission text,
    ADD COLUMN IF NOT EXISTS lead_request_kind text,
    ADD COLUMN IF NOT EXISTS lead_reply_requested boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS lead_email_consent_at timestamptz,
    ADD COLUMN IF NOT EXISTS lead_email_consent_ref text;

DO $migration$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_constraint
        WHERE conrelid = 'public.contact_requests'::regclass
        AND conname = 'contact_requests_partner_preferences_check') THEN
        ALTER TABLE public.contact_requests ADD CONSTRAINT contact_requests_partner_preferences_check CHECK (
            (lead_transmission IS NULL OR (lead_source IS NOT NULL AND lead_transmission IN ('manual', 'auto')))
            AND (lead_request_kind IS NULL OR (lead_source IS NOT NULL AND lead_request_kind IN ('quote', 'appointment', 'contact')))
            AND (NOT lead_reply_requested OR (lead_source IS NOT NULL AND lead_request_kind IS NOT DISTINCT FROM 'quote'
                AND COALESCE(email, '') ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'))
            AND (
                (lead_email_consent_at IS NULL AND lead_email_consent_ref IS NULL)
                OR (lead_source IS NOT NULL AND created_at IS NOT NULL AND lead_email_consent_at IS NOT NULL
                    AND lead_email_consent_at >= created_at AND lead_email_consent_ref IS NOT NULL
                    AND lead_email_consent_ref ~* '^[a-z0-9][a-z0-9._:-]{0,159}$'
                    AND COALESCE(email, '') ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
            )
        );
    END IF;
END;
$migration$;

NOTIFY pgrst, 'reload schema';
COMMIT;
