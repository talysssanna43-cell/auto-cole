-- Additive mail queue. Applying this migration does NOT activate delivery.
-- After an explicitly authorized compatible publication, activate with:
-- UPDATE public.student_milestone_email_config SET enabled_at=now()
-- WHERE singleton=true AND enabled_at IS NULL;
BEGIN;

CREATE TABLE IF NOT EXISTS public.student_milestone_email_config (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    enabled_at timestamptz
);
INSERT INTO public.student_milestone_email_config(singleton,enabled_at)
VALUES(true,NULL) ON CONFLICT(singleton) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.student_milestone_emails (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    kind text NOT NULL CHECK(kind IN ('first_lesson','midpack_referral')),
    event_key text NOT NULL CHECK(length(event_key) BETWEEN 1 AND 400),
    student_email text NOT NULL CHECK(student_email=lower(btrim(student_email))),
    event_at timestamptz NOT NULL,
    context jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(context)='object'),
    payload text NOT NULL CHECK(length(payload)<=200000),
    status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','cancelled','failed')),
    created_at timestamptz NOT NULL DEFAULT now(),
    claimed_at timestamptz,
    claim_token uuid,
    first_attempted_at timestamptz,
    attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
    sent_at timestamptz,
    provider_id text,
    last_error text,
    UNIQUE(kind,event_key)
);
CREATE INDEX IF NOT EXISTS student_milestone_pending_idx
ON public.student_milestone_emails(kind,created_at) WHERE status IN ('pending','sending');

CREATE OR REPLACE FUNCTION public.preserve_student_milestone_payload()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
    IF ROW(NEW.id,NEW.kind,NEW.event_key,NEW.student_email,NEW.event_at,NEW.context,NEW.payload,NEW.created_at)
       IS DISTINCT FROM ROW(OLD.id,OLD.kind,OLD.event_key,OLD.student_email,OLD.event_at,OLD.context,OLD.payload,OLD.created_at)
       OR (OLD.first_attempted_at IS NOT NULL AND NEW.first_attempted_at IS DISTINCT FROM OLD.first_attempted_at) THEN
        RAISE EXCEPTION 'MILESTONE_PAYLOAD_IMMUTABLE';
    END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS preserve_student_milestone_payload ON public.student_milestone_emails;
CREATE TRIGGER preserve_student_milestone_payload BEFORE UPDATE ON public.student_milestone_emails
FOR EACH ROW EXECUTE FUNCTION public.preserve_student_milestone_payload();

ALTER TABLE public.student_milestone_email_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_milestone_emails ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.student_milestone_email_config,public.student_milestone_emails FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.student_milestone_email_config,public.student_milestone_emails TO service_role;

CREATE OR REPLACE FUNCTION public.freeze_student_milestone_email(
    p_kind text,p_event_key text,p_student_email text,p_event_at timestamptz,p_context jsonb,p_payload text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
    v_row public.student_milestone_emails%ROWTYPE;
    v_email text:=lower(btrim(p_student_email));
    v_payload jsonb;
BEGIN
    IF NOT EXISTS(SELECT 1 FROM public.student_milestone_email_config WHERE singleton AND enabled_at<=now()) THEN
        RETURN jsonb_build_object('disabled',true);
    END IF;
    IF p_kind IS NULL OR p_kind NOT IN ('first_lesson','midpack_referral') OR p_event_key IS NULL OR length(p_event_key) NOT BETWEEN 1 AND 400
       OR v_email IS NULL OR v_email='' OR p_event_at IS NULL OR p_payload IS NULL OR length(p_payload)>200000
       OR p_context IS NULL OR jsonb_typeof(p_context)<>'object' THEN
        RAISE EXCEPTION 'INVALID_MILESTONE_EMAIL';
    END IF;
    -- Recovery uses only the existing immutable provider body. If it disappeared,
    -- an empty replacement body cannot create a new email.
    SELECT * INTO v_row FROM public.student_milestone_emails WHERE kind=p_kind AND event_key=p_event_key;
    IF FOUND THEN
        IF v_row.student_email IS DISTINCT FROM v_email THEN RAISE EXCEPTION 'EMAIL_EVENT_OWNER_MISMATCH'; END IF;
        RETURN jsonb_build_object('id',v_row.id,'status',v_row.status);
    END IF;
    IF p_kind='midpack_referral' AND p_event_at<(SELECT enabled_at FROM public.student_milestone_email_config WHERE singleton) THEN
        RETURN jsonb_build_object('skipped','before_activation');
    END IF;
    IF p_kind='midpack_referral' AND (to_regprocedure('public.credit_verified_referral(uuid,text)') IS NULL
       OR to_regclass('public.referral_reward_credits') IS NULL) THEN
        RETURN jsonb_build_object('skipped','referral_reward_not_ready');
    END IF;
    v_payload:=p_payload::jsonb;
    IF jsonb_typeof(v_payload)<>'object' OR v_payload->>'to' IS DISTINCT FROM v_email
       OR coalesce(v_payload->>'from','')='' OR coalesce(v_payload->>'subject','')=''
       OR coalesce(v_payload->>'html','')='' OR v_payload->'attachments' IS DISTINCT FROM '[]'::jsonb THEN
        RAISE EXCEPTION 'INVALID_MILESTONE_PAYLOAD';
    END IF;
    INSERT INTO public.student_milestone_emails(kind,event_key,student_email,event_at,context,payload)
    VALUES(p_kind,p_event_key,v_email,p_event_at,p_context,p_payload)
    ON CONFLICT(kind,event_key) DO NOTHING;
    SELECT * INTO v_row FROM public.student_milestone_emails WHERE kind=p_kind AND event_key=p_event_key;
    IF v_row.student_email IS DISTINCT FROM v_email THEN RAISE EXCEPTION 'EMAIL_EVENT_OWNER_MISMATCH'; END IF;
    RETURN jsonb_build_object('id',v_row.id,'status',v_row.status);
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_student_milestone_email(p_kind text,p_event_key text,p_student_email text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_count integer;
BEGIN
    UPDATE public.student_milestone_emails SET status='cancelled',claim_token=NULL,claimed_at=NULL
    WHERE kind=p_kind AND event_key=p_event_key AND student_email=lower(btrim(p_student_email))
      AND (status='pending' OR (status='sending' AND claimed_at<now()-interval '15 minutes'));
    GET DIAGNOSTICS v_count=ROW_COUNT;
    RETURN v_count=1;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_student_milestone_email(p_email_id uuid,p_claim_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_row public.student_milestone_emails%ROWTYPE;
BEGIN
    IF p_claim_token IS NULL THEN RAISE EXCEPTION 'CLAIM_TOKEN_REQUIRED'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.student_milestone_email_config WHERE singleton AND enabled_at<=now()) THEN
        RETURN jsonb_build_object('claimed',false,'reason','disabled');
    END IF;
    SELECT * INTO v_row FROM public.student_milestone_emails WHERE id=p_email_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('claimed',false,'reason','not_found'); END IF;
    IF v_row.kind='midpack_referral' AND (to_regprocedure('public.credit_verified_referral(uuid,text)') IS NULL
       OR to_regclass('public.referral_reward_credits') IS NULL) THEN
        RETURN jsonb_build_object('claimed',false,'reason','referral_reward_not_ready');
    END IF;
    IF v_row.status IN ('sent','cancelled','failed') THEN
        RETURN jsonb_build_object('claimed',false,'reason',CASE WHEN v_row.status='sent' THEN 'already_sent' ELSE v_row.status END);
    END IF;
    -- Resend keeps an idempotency key for 24 hours. Stop ambiguous automatic
    -- retries before it expires rather than risking a second delivery.
    IF v_row.first_attempted_at IS NOT NULL AND v_row.first_attempted_at<now()-interval '23 hours' THEN
        UPDATE public.student_milestone_emails SET status='failed',last_error='EMAIL_RETRY_WINDOW_EXPIRED',claim_token=NULL,claimed_at=NULL WHERE id=p_email_id;
        RETURN jsonb_build_object('claimed',false,'reason','retry_window_expired');
    END IF;
    IF v_row.status='sending' AND v_row.claimed_at>=now()-interval '15 minutes' THEN
        RETURN jsonb_build_object('claimed',false,'reason','in_progress');
    END IF;
    UPDATE public.student_milestone_emails SET status='sending',claim_token=p_claim_token,claimed_at=now(),
        first_attempted_at=coalesce(first_attempted_at,now()),attempts=attempts+1
    WHERE id=p_email_id RETURNING * INTO v_row;
    RETURN jsonb_build_object('claimed',true,'payload',v_row.payload);
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_student_milestone_email(
    p_email_id uuid,p_claim_token uuid,p_result text,p_provider_id text DEFAULT NULL,p_error_code text DEFAULT NULL
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_count integer;
BEGIN
    IF p_result IS NULL OR p_result NOT IN ('sent','retry','cancelled') THEN RAISE EXCEPTION 'INVALID_DELIVERY_RESULT'; END IF;
    UPDATE public.student_milestone_emails SET
        status=CASE p_result WHEN 'retry' THEN 'pending' ELSE p_result END,
        sent_at=CASE WHEN p_result='sent' THEN now() ELSE sent_at END,
        provider_id=CASE WHEN p_result='sent' THEN left(p_provider_id,200) ELSE provider_id END,
        last_error=CASE WHEN p_result='retry' THEN left(p_error_code,100) ELSE NULL END,
        claim_token=NULL,claimed_at=NULL
    WHERE id=p_email_id AND status='sending' AND claim_token=p_claim_token;
    GET DIAGNOSTICS v_count=ROW_COUNT;
    RETURN v_count=1;
END;
$$;

CREATE OR REPLACE FUNCTION public.append_student_lesson_mail_marker(p_reservation_ids text[],p_marker text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET statement_timeout='4s' AS $$
DECLARE v_count integer;
BEGIN
    IF p_reservation_ids IS NULL OR cardinality(p_reservation_ids) NOT BETWEEN 1 AND 3
       OR p_marker IS NULL OR length(p_marker) NOT BETWEEN 1 AND 300
       OR p_marker !~ '^\[PREP_REMINDER_SENT_AT:' THEN
        RAISE EXCEPTION 'INVALID_LESSON_MAIL_MARKER';
    END IF;
    -- Concatenate against the locked current row rather than a JavaScript copy
    -- of notes read before the email was delivered. No administrative note is lost.
    UPDATE public.reservations SET notes=CASE WHEN coalesce(notes,'')=''
        THEN p_marker ELSE notes||' '||p_marker END
    WHERE id::text=ANY(p_reservation_ids) AND lower(status) IN ('upcoming','booked','pending')
      AND strpos(coalesce(notes,''),p_marker)=0;
    GET DIAGNOSTICS v_count=ROW_COUNT;
    RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.freeze_student_milestone_email(text,text,text,timestamptz,jsonb,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.claim_student_milestone_email(uuid,uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.finish_student_milestone_email(uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.cancel_student_milestone_email(text,text,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.preserve_student_milestone_payload() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.append_student_lesson_mail_marker(text[],text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.freeze_student_milestone_email(text,text,text,timestamptz,jsonb,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_student_milestone_email(uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_student_milestone_email(uuid,uuid,text,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.cancel_student_milestone_email(text,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.append_student_lesson_mail_marker(text[],text) TO service_role;
COMMIT;
