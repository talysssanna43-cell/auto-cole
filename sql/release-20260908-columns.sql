-- Required schema additions for the prepared September 8 release.
-- Validate on an isolated database before applying to production.
-- Existing balances and lesson formats are deliberately left unchanged.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS lesson_unit_minutes INTEGER;
ALTER TABLE public.pending_registrations ADD COLUMN IF NOT EXISTS lesson_unit_minutes INTEGER;
ALTER TABLE public.inscription_notifications ADD COLUMN IF NOT EXISTS lesson_unit_minutes INTEGER;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS lesson_unit_minutes INTEGER;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS lesson_unit_minutes INTEGER;
NOTIFY pgrst, 'reload schema';
COMMIT;
