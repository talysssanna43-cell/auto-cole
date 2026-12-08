-- Repair missing units only when the approved pack and recorded lessons agree.
-- No balance, past reservation, payment or contract identifier is rewritten.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.confirm_observed_course_format(p_email text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE u users%ROWTYPE; before_doc jsonb; after_doc jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(20260908,1);
 SELECT * INTO u FROM users WHERE lower(email)=lower(trim(p_email)) FOR UPDATE;
 IF NOT FOUND OR u.lesson_unit_minutes IS NOT NULL
    OR lower(coalesce(u.forfait,'')) NOT LIKE 'tarif-%' THEN RETURN; END IF;
 IF u.active_lesson_contract_id IS NOT NULL OR coalesce(u.hours_completed_initial,0)<>0
    OR EXISTS(SELECT 1 FROM sessions WHERE user_id=u.id)
    OR NOT EXISTS(SELECT 1 FROM inscription_notifications n
       WHERE lower(n.user_email)=lower(u.email) AND n.pack=u.forfait
       AND n.status IN ('approved','accepted')
       AND (n.lesson_unit_minutes IS NULL OR n.lesson_unit_minutes=45))
    OR NOT EXISTS(SELECT 1 FROM reservations r JOIN slots s ON s.id=r.slot_id
       WHERE lower(r.email)=lower(u.email) AND r.lesson_contract_id IS NULL
       AND extract(epoch FROM s.end_at-s.start_at)=2700)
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
   'Approved matching tarif pack; recorded 45-minute lessons; no conflicting duration, aggregate or contract. Only the missing unit is confirmed.',
   before_doc,after_doc);
 UPDATE users SET lesson_unit_minutes=45 WHERE id=u.id AND lesson_unit_minutes IS NULL;
END $$;
REVOKE ALL ON FUNCTION public.confirm_observed_course_format(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_observed_course_format(text) TO service_role;

-- Preserve the live atomic booking implementation and all its other guards.
DO $$ DECLARE definition text; anchor text := 'SELECT * INTO v_user FROM public.users WHERE lower(email)=v_email FOR UPDATE;'; BEGIN
 SELECT pg_get_functiondef('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)'::regprocedure) INTO definition;
 IF position('PERFORM public.confirm_observed_course_format(v_email);' IN definition)=0 THEN
   IF position(anchor IN definition)=0 OR (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 THEN
     RAISE EXCEPTION 'BOOKING_FORMAT_PATCH_REQUIRES_REVIEW';
   END IF;
   EXECUTE replace(definition,anchor,'PERFORM public.confirm_observed_course_format(v_email);' || chr(10) || anchor);
 END IF;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
