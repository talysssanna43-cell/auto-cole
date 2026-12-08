-- Partner requests are inserted by the server after validation.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.contact_requests
    ADD COLUMN lead_source text,
    ADD COLUMN lead_source_ref text,
    ADD CONSTRAINT contact_requests_lead_source_check CHECK (
        (lead_source IS NULL AND lead_source_ref IS NULL)
        OR (lead_source IS NOT NULL AND lead_source IN ('pagesjaunes', 'permifast')
            AND lead_source_ref IS NOT NULL AND char_length(lead_source_ref) BETWEEN 1 AND 160)
    ),
    ADD CONSTRAINT contact_requests_lead_source_ref_unique UNIQUE (lead_source, lead_source_ref);

NOTIFY pgrst, 'reload schema';
COMMIT;
