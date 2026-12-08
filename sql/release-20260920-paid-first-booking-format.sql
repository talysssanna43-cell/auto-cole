-- Apply after release-20260913-booking-observed-format.sql.
-- A verified registration payment can establish the lesson format before the
-- first booking. Never infer a historical contract from its current pack name.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.confirm_observed_course_format(p_email text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE u users%ROWTYPE; before_doc jsonb; after_doc jsonb; paid_registration boolean;
BEGIN
 PERFORM pg_advisory_xact_lock(20260908,1);
 SELECT * INTO u FROM users WHERE lower(email)=lower(trim(p_email)) FOR UPDATE;
 IF NOT FOUND OR u.lesson_unit_minutes IS NOT NULL
    OR lower(coalesce(u.forfait,'')) NOT LIKE 'tarif-%' THEN RETURN; END IF;

 SELECT EXISTS (
   SELECT 1 FROM public.payments p
   JOIN public.stripe_payment_ledger l ON l.payment_reference=p.stripe_payment_intent_id
   WHERE lower(p.user_email)=lower(u.email) AND lower(l.user_email)=lower(u.email)
     AND p.pack_id=u.forfait AND p.lesson_unit_minutes=45
     AND p.payment_status='completed' AND lower(p.currency)='eur'
     AND p.amount>0 AND l.amount=p.amount AND l.source='registration'
     AND p.metadata->>'source'='registration'
 ) INTO paid_registration;

 IF u.active_lesson_contract_id IS NOT NULL OR coalesce(u.hours_completed_initial,0)<>0
    OR EXISTS(SELECT 1 FROM sessions WHERE user_id=u.id)
    OR NOT EXISTS(SELECT 1 FROM inscription_notifications n
       WHERE lower(n.user_email)=lower(u.email) AND n.pack=u.forfait
       AND n.status IN ('approved','accepted')
       AND (n.lesson_unit_minutes IS NULL OR n.lesson_unit_minutes=45))
    OR NOT (paid_registration OR EXISTS(
       SELECT 1 FROM reservations r JOIN slots s ON s.id=r.slot_id
       WHERE lower(r.email)=lower(u.email) AND r.lesson_contract_id IS NULL
       AND extract(epoch FROM s.end_at-s.start_at)=2700))
    OR EXISTS(SELECT 1 FROM reservations r LEFT JOIN slots s ON s.id=r.slot_id
       WHERE lower(r.email)=lower(u.email) AND (
          r.lesson_contract_id IS NOT NULL OR coalesce(r.lesson_unit_minutes,45)<>45
          OR s.start_at IS NULL OR s.end_at IS NULL
          OR extract(epoch FROM s.end_at-s.start_at) NOT IN (2700,5400,8100)))
 THEN RAISE EXCEPTION 'LESSON_FORMAT_REQUIRED'; END IF;
 before_doc:=to_jsonb(u);
 after_doc:=before_doc || jsonb_build_object('lesson_unit_minutes',45);
 INSERT INTO lesson_contract_reconciliations(user_email,actor_email,evidence,before_state,after_state)
 VALUES(lower(u.email),'system:booking-format',
   CASE WHEN paid_registration THEN 'Matching completed registration payment and verified ledger establish 45-minute format; no conflicting history or contract.'
   ELSE 'Approved matching tarif pack; recorded 45-minute lessons; no conflicting duration, aggregate or contract.' END,
   before_doc,after_doc);
 UPDATE users SET lesson_unit_minutes=45 WHERE id=u.id AND lesson_unit_minutes IS NULL;
END $$;
REVOKE ALL ON FUNCTION public.confirm_observed_course_format(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_observed_course_format(text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
