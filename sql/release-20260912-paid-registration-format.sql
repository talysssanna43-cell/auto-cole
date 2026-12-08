-- Prepared locally only. Repair only new-format registrations with a verified
-- completed payment. Legacy contracts, reservations and balances are untouched.
BEGIN;
UPDATE public.users u SET lesson_unit_minutes=45
WHERE u.lesson_unit_minutes IS NULL
  AND u.active_lesson_contract_id IS NULL
  AND u.forfait LIKE 'tarif-%'
  AND EXISTS (
      SELECT 1 FROM public.inscription_notifications n
      JOIN public.payments p ON p.stripe_payment_intent_id=n.stripe_payment_intent_id
        AND p.payment_status='completed'
        AND (lower(p.user_email)=lower(n.user_email) OR lower(p.customer_email)=lower(n.user_email))
      WHERE lower(n.user_email)=lower(u.email)
        AND n.status='pending'
        AND lower(coalesce(n.payment_method,'')) LIKE 'stripe%'
        AND n.stripe_payment_intent_id IS NOT NULL
        AND n.lesson_unit_minutes IS NULL
        AND n.pack=u.forfait
        AND n.created_at >= '2026-09-08 00:00:00+00'::timestamptz
  );

UPDATE public.inscription_notifications n SET lesson_unit_minutes=45
FROM public.users u
WHERE lower(u.email)=lower(n.user_email)
  AND u.lesson_unit_minutes=45
  AND u.active_lesson_contract_id IS NULL
  AND n.status='pending'
  AND lower(coalesce(n.payment_method,'')) LIKE 'stripe%'
  AND n.pack=u.forfait
  AND n.lesson_unit_minutes IS NULL
  AND n.created_at >= '2026-09-08 00:00:00+00'::timestamptz
  AND EXISTS (
      SELECT 1 FROM public.payments p
      WHERE p.stripe_payment_intent_id=n.stripe_payment_intent_id
        AND p.payment_status='completed'
        AND (lower(p.user_email)=lower(n.user_email) OR lower(p.customer_email)=lower(n.user_email))
  );
NOTIFY pgrst,'reload schema';
COMMIT;
