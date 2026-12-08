-- Additive reminder outbox. Existing exam appointments and student records stay unchanged.
-- No email is sent by this migration. The scheduled worker requires an authorized publication.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

CREATE TABLE IF NOT EXISTS public.exam_question_reminder_emails (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    exam_id uuid NOT NULL REFERENCES public.driving_exam_dates(id) ON DELETE CASCADE,
    exam_date date NOT NULL,
    student_email text NOT NULL CHECK(student_email=lower(trim(student_email))),
    due_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','cancelled','review')),
    payload text CHECK(payload IS NULL OR octet_length(payload)<=16000),
    first_attempted_at timestamptz,
    claimed_at timestamptz,
    claim_token uuid,
    attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
    next_attempt_at timestamptz NOT NULL,
    sent_at timestamptz,
    provider_id text,
    last_error text,
    UNIQUE(exam_id,exam_date,student_email)
);
ALTER TABLE public.exam_question_reminder_emails ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.exam_question_reminder_emails FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.exam_question_reminder_emails TO service_role;
CREATE INDEX IF NOT EXISTS exam_question_reminder_pending_idx
    ON public.exam_question_reminder_emails(next_attempt_at,created_at)
    WHERE status IN ('pending','sending');

CREATE OR REPLACE FUNCTION public.exam_question_reminder_due(p_exam_date date)
RETURNS timestamptz LANGUAGE sql IMMUTABLE STRICT SET search_path=public,pg_temp AS $$
    SELECT ((p_exam_date-5)+time '09:00') AT TIME ZONE 'Europe/Paris'
$$;

CREATE OR REPLACE FUNCTION public.enqueue_exam_question_reminder()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_email text:=lower(trim(NEW.student_email)); v_due timestamptz;
BEGIN
    -- The parent exam is already locked by INSERT/UPDATE, then the child outbox is locked.
    UPDATE public.exam_question_reminder_emails SET status='cancelled',claim_token=NULL,claimed_at=NULL,
        last_error='EXAM_CHANGED'
        WHERE exam_id=NEW.id AND status IN ('pending','sending')
          AND (exam_date IS DISTINCT FROM NEW.exam_date OR student_email IS DISTINCT FROM v_email OR NEW.result IS NOT NULL);
    IF NEW.result IS NOT NULL OR NEW.exam_date<=(now() AT TIME ZONE 'Europe/Paris')::date
        OR v_email IS NULL OR length(v_email)>320 OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN RETURN NEW; END IF;
    v_due:=public.exam_question_reminder_due(NEW.exam_date);
    INSERT INTO public.exam_question_reminder_emails(exam_id,exam_date,student_email,due_at,next_attempt_at)
        VALUES(NEW.id,NEW.exam_date,v_email,v_due,v_due)
        ON CONFLICT(exam_id,exam_date,student_email) DO UPDATE SET status='pending',last_error=NULL
        WHERE exam_question_reminder_emails.status='cancelled' AND exam_question_reminder_emails.first_attempted_at IS NULL;
    RETURN NEW;
END $$;
DO $$ BEGIN
    IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.driving_exam_dates'::regclass AND tgname='enqueue_exam_question_reminder') THEN
        CREATE TRIGGER enqueue_exam_question_reminder AFTER INSERT OR UPDATE OF exam_date,student_email,result
            ON public.driving_exam_dates FOR EACH ROW EXECUTE FUNCTION public.enqueue_exam_question_reminder();
    END IF;
END $$;

-- Only future appointments enter the new outbox; no retrospective reminders or exam edits.
INSERT INTO public.exam_question_reminder_emails(exam_id,exam_date,student_email,due_at,next_attempt_at)
SELECT id,exam_date,lower(trim(student_email)),public.exam_question_reminder_due(exam_date),public.exam_question_reminder_due(exam_date)
    FROM public.driving_exam_dates
    WHERE result IS NULL AND exam_date>(now() AT TIME ZONE 'Europe/Paris')::date
      AND length(trim(student_email))<=320 AND trim(student_email) ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
ON CONFLICT(exam_id,exam_date,student_email) DO NOTHING;

CREATE OR REPLACE FUNCTION public.claim_exam_question_reminder(p_reminder_id uuid,p_claim_token uuid,p_payload text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='5s' AS $$
DECLARE v_exam public.driving_exam_dates; v_row public.exam_question_reminder_emails;
    v_body jsonb; v_exam_id uuid; v_local timestamp:=now() AT TIME ZONE 'Europe/Paris';
BEGIN
    IF p_claim_token IS NULL THEN RAISE EXCEPTION 'CLAIM_TOKEN_REQUIRED'; END IF;
    SELECT exam_id INTO v_exam_id FROM public.exam_question_reminder_emails WHERE id=p_reminder_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('claimed',false,'reason','reminder_missing'); END IF;
    SELECT * INTO v_exam FROM public.driving_exam_dates WHERE id=v_exam_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('claimed',false,'reason','exam_missing'); END IF;
    SELECT * INTO v_row FROM public.exam_question_reminder_emails WHERE id=p_reminder_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('claimed',false,'reason','reminder_missing'); END IF;
    IF v_row.status IN ('sent','cancelled','review') THEN RETURN jsonb_build_object('claimed',false,'reason',v_row.status); END IF;
    IF v_exam.result IS NOT NULL OR v_exam.exam_date<=v_local::date
        OR v_exam.exam_date IS DISTINCT FROM v_row.exam_date OR lower(trim(v_exam.student_email)) IS DISTINCT FROM v_row.student_email THEN
        UPDATE public.exam_question_reminder_emails SET status='cancelled',claim_token=NULL,claimed_at=NULL,last_error='EXAM_CHANGED' WHERE id=p_reminder_id;
        RETURN jsonb_build_object('claimed',false,'reason','exam_changed');
    END IF;
    IF v_row.first_attempted_at IS NOT NULL AND v_row.first_attempted_at<=now()-interval '23 hours' THEN
        UPDATE public.exam_question_reminder_emails SET status='review',claim_token=NULL,claimed_at=NULL,last_error='EMAIL_RETRY_WINDOW_EXPIRED' WHERE id=p_reminder_id;
        RETURN jsonb_build_object('claimed',false,'reason','retry_window_expired');
    END IF;
    IF v_row.due_at>now() OR v_row.next_attempt_at>now() THEN RETURN jsonb_build_object('claimed',false,'reason','not_due'); END IF;
    IF v_local::time<time '09:00' OR v_local::time>=time '20:00' THEN RETURN jsonb_build_object('claimed',false,'reason','outside_daytime'); END IF;
    IF v_row.status='sending' AND v_row.claimed_at>now()-interval '2 minutes' THEN RETURN jsonb_build_object('claimed',false,'reason','in_progress'); END IF;
    IF v_row.payload IS NULL THEN
        IF p_payload IS NULL OR octet_length(p_payload)>16000 THEN RAISE EXCEPTION 'INVALID_REMINDER_PAYLOAD'; END IF;
        v_body:=p_payload::jsonb;
        IF jsonb_typeof(v_body)<>'object' OR v_body->>'to' IS DISTINCT FROM v_row.student_email
            OR coalesce(v_body->>'from','')='' OR coalesce(v_body->>'subject','')='' OR coalesce(v_body->>'html','')=''
            OR v_body->'attachments' IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'INVALID_REMINDER_PAYLOAD'; END IF;
    END IF;
    UPDATE public.exam_question_reminder_emails SET status='sending',payload=coalesce(payload,p_payload),
        first_attempted_at=coalesce(first_attempted_at,now()),claimed_at=now(),claim_token=p_claim_token,attempts=attempts+1
        WHERE id=p_reminder_id RETURNING * INTO v_row;
    RETURN jsonb_build_object('claimed',true,'payload',v_row.payload);
END $$;

CREATE OR REPLACE FUNCTION public.check_exam_question_reminder(p_reminder_id uuid,p_claim_token uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='5s' AS $$
DECLARE v_exam public.driving_exam_dates; v_row public.exam_question_reminder_emails; v_exam_id uuid;
BEGIN
    SELECT exam_id INTO v_exam_id FROM public.exam_question_reminder_emails WHERE id=p_reminder_id;
    IF NOT FOUND THEN RETURN false; END IF;
    SELECT * INTO v_exam FROM public.driving_exam_dates WHERE id=v_exam_id FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    SELECT * INTO v_row FROM public.exam_question_reminder_emails WHERE id=p_reminder_id FOR UPDATE;
    RETURN FOUND AND v_row.status='sending' AND v_row.claim_token=p_claim_token
        AND v_row.claimed_at>now()-interval '2 minutes' AND v_row.first_attempted_at>now()-interval '23 hours'
        AND v_exam.result IS NULL AND v_exam.exam_date>(now() AT TIME ZONE 'Europe/Paris')::date
        AND v_exam.exam_date=v_row.exam_date AND lower(trim(v_exam.student_email))=v_row.student_email;
END $$;

CREATE OR REPLACE FUNCTION public.finish_exam_question_reminder(p_reminder_id uuid,p_claim_token uuid,p_result text,
    p_provider_id text DEFAULT NULL,p_error_code text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='5s' AS $$
DECLARE v_count integer;
BEGIN
    IF p_result IS NULL OR p_result NOT IN ('sent','retry','cancelled') OR (p_result='sent' AND coalesce(p_provider_id,'')='') THEN
        RAISE EXCEPTION 'INVALID_REMINDER_RESULT';
    END IF;
    UPDATE public.exam_question_reminder_emails SET status=CASE WHEN p_result='retry' THEN 'pending' ELSE p_result END,
        provider_id=CASE WHEN p_result='sent' THEN left(p_provider_id,200) ELSE provider_id END,
        sent_at=CASE WHEN p_result='sent' THEN now() ELSE sent_at END,
        last_error=CASE WHEN p_result='retry' THEN left(p_error_code,100) ELSE NULL END,
        next_attempt_at=CASE WHEN p_result='retry' THEN now()+least(attempts,12)*interval '5 minutes' ELSE next_attempt_at END,
        claim_token=NULL,claimed_at=NULL
        WHERE id=p_reminder_id AND status='sending' AND claim_token=p_claim_token;
    GET DIAGNOSTICS v_count=ROW_COUNT;
    RETURN v_count=1;
END $$;

CREATE OR REPLACE FUNCTION public.protect_exam_question_reminder_payload()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.exam_id IS DISTINCT FROM OLD.exam_id OR NEW.exam_date IS DISTINCT FROM OLD.exam_date
        OR NEW.student_email IS DISTINCT FROM OLD.student_email OR NEW.due_at IS DISTINCT FROM OLD.due_at OR NEW.created_at IS DISTINCT FROM OLD.created_at
        OR (OLD.payload IS NOT NULL AND NEW.payload IS DISTINCT FROM OLD.payload)
        OR (OLD.first_attempted_at IS NOT NULL AND NEW.first_attempted_at IS DISTINCT FROM OLD.first_attempted_at) THEN RAISE EXCEPTION 'REMINDER_PAYLOAD_IMMUTABLE'; END IF;
    RETURN NEW;
END $$;
DO $$ BEGIN
    IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.exam_question_reminder_emails'::regclass AND tgname='protect_exam_question_reminder_payload') THEN
        CREATE TRIGGER protect_exam_question_reminder_payload BEFORE UPDATE ON public.exam_question_reminder_emails
            FOR EACH ROW EXECUTE FUNCTION public.protect_exam_question_reminder_payload();
    END IF;
END $$;

REVOKE ALL ON FUNCTION public.exam_question_reminder_due(date) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.enqueue_exam_question_reminder() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.protect_exam_question_reminder_payload() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.claim_exam_question_reminder(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.check_exam_question_reminder(uuid,uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.finish_exam_question_reminder(uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.exam_question_reminder_due(date) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_exam_question_reminder(uuid,uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.check_exam_question_reminder(uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_exam_question_reminder(uuid,uuid,text,text,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
