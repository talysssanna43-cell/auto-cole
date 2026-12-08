-- Preserve an expired duplicate registration and the verified paid registration
-- when the admin corrects the email of the same student.
BEGIN;
SET LOCAL lock_timeout = '4s';
SET LOCAL statement_timeout = '25s';

ALTER TABLE public.pending_registrations ADD COLUMN superseded_at timestamptz;
CREATE UNIQUE INDEX pending_registrations_active_user_uidx
    ON public.pending_registrations (lower(user_email)) WHERE superseded_at IS NULL;
DROP INDEX public.pending_registrations_user_uidx;

CREATE OR REPLACE FUNCTION public.prepare_student_email_correction()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
    old_address text := lower(trim(OLD.email));
    student_phone text := regexp_replace(coalesce(OLD.telephone, ''), '[^0-9]', '', 'g');
    claim_role text;
BEGIN
    IF NEW.email IS NOT DISTINCT FROM OLD.email THEN RETURN NEW; END IF;
    claim_role := coalesce(nullif(current_setting('request.jwt.claim.role', true), ''),
        nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'role', current_setting('role', true));
    IF session_user NOT IN ('postgres', 'supabase_admin', 'service_role') AND claim_role IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'EMAIL_CORRECTION_ADMIN_REQUIRED';
    END IF;
    IF coalesce(OLD.is_admin, false) OR coalesce((to_jsonb(OLD)->>'is_moniteur')::boolean, false)
        OR EXISTS (SELECT 1 FROM public.instructors WHERE lower(trim(email)) = old_address) THEN
        RAISE EXCEPTION 'EMAIL_CORRECTION_STUDENT_ONLY';
    END IF;
    NEW.email := lower(trim(NEW.email));
    IF NEW.email IS NULL OR length(NEW.email) > 320 OR NEW.email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' THEN
        RAISE EXCEPTION 'INVALID_EMAIL';
    END IF;
    PERFORM pg_advisory_xact_lock(20260908, 1);
    IF EXISTS (SELECT 1 FROM public.users WHERE id <> OLD.id AND lower(trim(email)) = NEW.email)
        OR EXISTS (SELECT 1 FROM public.instructors WHERE lower(trim(email)) = NEW.email) THEN
        RAISE EXCEPTION 'EMAIL_ALREADY_USED';
    END IF;
    IF pg_trigger_depth() = 1 AND NEW.email <> old_address
        AND EXISTS (SELECT 1 FROM public.inscription_notifications WHERE lower(trim(user_email)) = NEW.email) THEN
        RAISE EXCEPTION 'EMAIL_REGISTRATION_ALREADY_EXISTS';
    END IF;

    IF NEW.email <> old_address THEN
        -- Retire only old PayPal CAPTURE attempts whose identity and pack agree
        -- with a paid registration for this account. Retain the provider ID and
        -- original row so payment history can still be reconciled by reference.
        UPDATE public.pending_registrations AS attempt
           SET superseded_at = now()
         WHERE lower(trim(attempt.user_email)) = NEW.email AND attempt.superseded_at IS NULL
           AND attempt.stripe_payment_intent_id ~ '^[A-Z0-9]{10,25}$'
           AND attempt.created_at < now() - interval '7 days' AND attempt.expires_at <= now()
           AND length(student_phone) >= 8 AND OLD.date_nais IS NOT NULL
           AND nullif(lower(trim(OLD.prenom)), '') = lower(trim(attempt.profile->>'prenom'))
           AND nullif(lower(trim(OLD.nom)), '') = lower(trim(attempt.profile->>'nom'))
           AND OLD.date_nais::text = attempt.profile->>'date_nais'
           AND student_phone = regexp_replace(attempt.profile->>'telephone', '[^0-9]', '', 'g')
           AND EXISTS (
               SELECT 1 FROM public.pending_registrations AS paid
               JOIN public.stripe_payment_ledger AS receipt
                 ON receipt.payment_reference = paid.stripe_payment_intent_id
               WHERE lower(trim(paid.user_email)) = old_address AND paid.superseded_at IS NULL
                 AND paid.pack = attempt.pack AND paid.amount > 0 AND receipt.amount > 0
                 AND receipt.source = 'registration' AND lower(trim(receipt.user_email)) = old_address
           )
           AND NOT EXISTS (SELECT 1 FROM public.stripe_payment_ledger AS receipt
               WHERE receipt.payment_reference = attempt.stripe_payment_intent_id OR lower(trim(receipt.user_email)) = NEW.email)
           AND NOT EXISTS (SELECT 1 FROM public.payments AS payment
               WHERE payment.stripe_payment_intent_id = attempt.stripe_payment_intent_id
                  OR payment.payment_id = attempt.stripe_payment_intent_id OR lower(trim(payment.user_email)) = NEW.email)
           AND NOT EXISTS (SELECT 1 FROM public.installment_plans AS plan
               WHERE plan.initial_payment_intent_id = attempt.stripe_payment_intent_id OR lower(trim(plan.user_email)) = NEW.email);

        IF EXISTS (SELECT 1 FROM public.pending_registrations WHERE lower(trim(user_email)) = NEW.email AND superseded_at IS NULL) THEN
            RAISE EXCEPTION 'EMAIL_REGISTRATION_ALREADY_EXISTS';
        END IF;
    END IF;

    INSERT INTO public.student_email_corrections(user_id, old_email, new_email) VALUES (OLD.id::text, old_address, NEW.email);
    RETURN NEW;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
