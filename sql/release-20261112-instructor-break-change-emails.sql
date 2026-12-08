BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.instructor_break_change_emails (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    audit_id uuid NOT NULL REFERENCES public.instructor_break_reschedule_audit(id),
    recipient_email text NOT NULL,
    recipient_role text NOT NULL CHECK (recipient_role IN ('student','instructor')),
    changes jsonb NOT NULL,
    queued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','skipped','needs_review')),
    attempts integer NOT NULL DEFAULT 0,
    claim_token uuid,
    lease_until timestamptz,
    claimed_changes jsonb,
    first_attempt_at timestamptz,
    frozen_payload text,
    sent_at timestamptz,
    provider_id text,
    last_error text,
    UNIQUE (audit_id,recipient_role,recipient_email),
    CHECK ((status='sending')=(claim_token IS NOT NULL AND lease_until IS NOT NULL)),
    CHECK (status<>'sent' OR (sent_at IS NOT NULL AND provider_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS instructor_break_change_emails_due_idx
    ON public.instructor_break_change_emails(available_at,id) WHERE status IN ('pending','sending');
CREATE INDEX IF NOT EXISTS instructor_break_change_emails_recipient_idx
    ON public.instructor_break_change_emails(recipient_role,recipient_email,queued_at);
ALTER TABLE public.instructor_break_change_emails ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.instructor_break_change_emails FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.enqueue_instructor_break_change_emails()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $enqueue$
BEGIN
    WITH moved AS (
        SELECT c.id AS slot_id,(c.before->>'start_at')::timestamptz AS old_start,
            (c.before->>'end_at')::timestamptz AS old_end,(c.after->>'start_at')::timestamptz AS new_start,
            (c.after->>'end_at')::timestamptz AS new_end
        FROM jsonb_to_recordset(NEW.slot_changes) AS c(id uuid,before jsonb,after jsonb)
        WHERE c.after->>'status'='booked' AND c.before->>'start_at' IS DISTINCT FROM c.after->>'start_at'
    ), recipients AS (
        SELECT DISTINCT m.*, lower(btrim(r.email)) AS email,'student'::text AS role
        FROM moved m JOIN public.reservations r ON r.slot_id=m.slot_id
        WHERE coalesce(r.status,'upcoming') IN ('upcoming','booked','pending')
        UNION ALL
        SELECT m.*,lower(btrim(NEW.after_state->>'email')),'instructor' FROM moved m
    )
    INSERT INTO public.instructor_break_change_emails(audit_id,recipient_email,recipient_role,changes)
    SELECT NEW.id,r.email,r.role,jsonb_agg(to_jsonb(r)-'email'-'role' ORDER BY r.new_start,r.slot_id)
    FROM recipients r WHERE r.email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    GROUP BY r.email,r.role ON CONFLICT (audit_id,recipient_role,recipient_email) DO NOTHING;
    RETURN NEW;
END;
$enqueue$;

DROP TRIGGER IF EXISTS enqueue_instructor_break_change_emails ON public.instructor_break_reschedule_audit;
CREATE TRIGGER enqueue_instructor_break_change_emails AFTER INSERT ON public.instructor_break_reschedule_audit
FOR EACH ROW EXECUTE FUNCTION public.enqueue_instructor_break_change_emails();

CREATE OR REPLACE FUNCTION public.current_instructor_break_email_changes(p_job public.instructor_break_change_emails)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $context$
    SELECT coalesce(jsonb_agg(c.value ORDER BY c.value->>'new_start',s.id),'[]'::jsonb)
    FROM jsonb_array_elements(p_job.changes) c
    JOIN public.slots s ON s.id=(c.value->>'slot_id')::uuid
        AND s.start_at=(c.value->>'new_start')::timestamptz AND s.end_at=(c.value->>'new_end')::timestamptz
    WHERE s.status='booked' AND s.start_at>statement_timestamp()
        AND CASE WHEN p_job.recipient_role='student' THEN EXISTS (
            SELECT 1 FROM public.reservations r WHERE r.slot_id=s.id AND lower(btrim(r.email))=p_job.recipient_email
                AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending')
        ) AND EXISTS (
            SELECT 1 FROM public.users u WHERE lower(btrim(u.email))=p_job.recipient_email
                AND to_jsonb(u)->>'account_deleted_at' IS NULL AND to_jsonb(u)->>'is_active' IS DISTINCT FROM 'false'
        ) ELSE EXISTS (
            SELECT 1 FROM public.instructor_break_reschedule_audit a JOIN public.instructors i ON i.id=a.instructor_id
            WHERE a.id=p_job.audit_id AND i.is_active AND lower(btrim(i.email))=p_job.recipient_email
                AND (s.instructor_id=i.id OR (s.instructor_id IS NULL AND public.booking_name(s.instructor)=public.booking_name(i.prenom)))
        ) END
        AND NOT EXISTS (
            SELECT 1 FROM public.instructor_break_change_emails q WHERE q.recipient_role=p_job.recipient_role
                AND q.recipient_email=p_job.recipient_email AND q.queued_at>p_job.queued_at
                AND q.changes @> jsonb_build_array(jsonb_build_object('slot_id',s.id))
        );
$context$;

CREATE OR REPLACE FUNCTION public.claim_instructor_break_change_emails(p_limit integer DEFAULT 5)
RETURNS TABLE(id uuid,claim_token uuid,recipient_email text,recipient_role text,changes jsonb,first_attempt_at timestamptz,frozen_payload text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $claim$
DECLARE
    job public.instructor_break_change_emails%ROWTYPE;
    current_changes jsonb;
    at_time timestamptz:=clock_timestamp();
    max_claims integer:=greatest(1,least(coalesce(p_limit,5),20));
BEGIN
    FOR job IN SELECT q.* FROM public.instructor_break_change_emails q
        WHERE (q.status='pending' AND q.available_at<=at_time) OR (q.status='sending' AND q.lease_until<=at_time)
        ORDER BY q.available_at,q.id LIMIT max_claims*5 FOR UPDATE OF q SKIP LOCKED
    LOOP
        current_changes:=public.current_instructor_break_email_changes(job);
        IF current_changes='[]'::jsonb OR job.attempts>=8 OR job.first_attempt_at<=at_time-interval '23 hours'
            OR (job.first_attempt_at IS NOT NULL AND current_changes IS DISTINCT FROM job.claimed_changes) THEN
            UPDATE public.instructor_break_change_emails q
            SET status=CASE WHEN current_changes='[]'::jsonb AND job.first_attempt_at IS NULL THEN 'skipped' ELSE 'needs_review' END,
                claim_token=NULL,lease_until=NULL,last_error='NO_LONGER_ELIGIBLE'
            WHERE q.id=job.id;
            CONTINUE;
        END IF;
        UPDATE public.instructor_break_change_emails q
        SET status='sending',claim_token=gen_random_uuid(),lease_until=at_time+interval '10 minutes',
            attempts=q.attempts+1,claimed_changes=current_changes
        WHERE q.id=job.id RETURNING q.* INTO job;
        RETURN QUERY SELECT job.id,job.claim_token,job.recipient_email,job.recipient_role,
            job.claimed_changes,job.first_attempt_at,job.frozen_payload;
        max_claims:=max_claims-1;
        EXIT WHEN max_claims=0;
    END LOOP;
END;
$claim$;

CREATE OR REPLACE FUNCTION public.prepare_instructor_break_change_email(p_id uuid,p_claim_token uuid,p_payload text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $prepare$
DECLARE
    job public.instructor_break_change_emails%ROWTYPE;
    current_changes jsonb;
    at_time timestamptz;
    next_status text;
BEGIN
    PERFORM pg_advisory_xact_lock(20260908,1);
    at_time:=clock_timestamp();
    SELECT * INTO job FROM public.instructor_break_change_emails
    WHERE id=p_id AND status='sending' AND claim_token=p_claim_token AND lease_until>at_time FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('status','lease_lost'); END IF;
    current_changes:=public.current_instructor_break_email_changes(job);
    IF current_changes IS DISTINCT FROM job.claimed_changes OR job.first_attempt_at<=at_time-interval '23 hours' THEN
        next_status:=CASE WHEN job.first_attempt_at IS NOT NULL THEN 'needs_review'
            WHEN current_changes='[]'::jsonb THEN 'skipped' ELSE 'pending' END;
        UPDATE public.instructor_break_change_emails SET status=next_status,claim_token=NULL,lease_until=NULL,
            available_at=at_time,last_error='SCHEDULE_CHANGED' WHERE id=p_id;
        RETURN jsonb_build_object('status',CASE WHEN next_status='pending' THEN 'retry' ELSE next_status END);
    END IF;
    IF job.frozen_payload IS NULL THEN
        IF p_payload IS NULL OR octet_length(p_payload) NOT BETWEEN 2 AND 131072
            OR p_payload::jsonb->>'to' IS DISTINCT FROM job.recipient_email
            OR p_payload::jsonb ?| ARRAY['cc','bcc'] THEN
            RAISE EXCEPTION 'INVALID_BREAK_CHANGE_EMAIL_PAYLOAD';
        END IF;
        UPDATE public.instructor_break_change_emails SET frozen_payload=p_payload,first_attempt_at=at_time
        WHERE id=p_id RETURNING * INTO job;
    END IF;
    RETURN jsonb_build_object('status','ready','payload',job.frozen_payload);
END;
$prepare$;

CREATE OR REPLACE FUNCTION public.finish_instructor_break_change_email(
    p_id uuid,p_claim_token uuid,p_status text,p_provider_id text,p_error text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $finish$
DECLARE
    at_time timestamptz:=clock_timestamp();
BEGIN
    IF p_status IS NULL OR p_status NOT IN ('sent','retry','needs_review')
        OR (p_status='sent' AND length(btrim(coalesce(p_provider_id,''))) NOT BETWEEN 1 AND 200) THEN
        RAISE EXCEPTION 'INVALID_BREAK_CHANGE_EMAIL_RESULT';
    END IF;
    UPDATE public.instructor_break_change_emails
    SET status=CASE WHEN p_status='retry' AND attempts<8
            AND (first_attempt_at IS NULL OR first_attempt_at>at_time-interval '23 hours') THEN 'pending'
        WHEN p_status='retry' THEN 'needs_review' ELSE p_status END,
        claim_token=NULL,lease_until=NULL,
        available_at=at_time+make_interval(mins=>least(60,1<<least(attempts,6))),
        sent_at=CASE WHEN p_status='sent' THEN at_time END,
        provider_id=CASE WHEN p_status='sent' THEN btrim(p_provider_id) END,
        frozen_payload=CASE WHEN p_status='sent' THEN NULL ELSE frozen_payload END,
        last_error=CASE WHEN p_status='sent' THEN NULL WHEN p_error ~ '^[A-Z0-9_:-]{1,100}$' THEN p_error ELSE 'DELIVERY_UNAVAILABLE' END
    WHERE id=p_id AND status='sending' AND claim_token=p_claim_token
        AND (p_status<>'sent' OR first_attempt_at IS NOT NULL);
    RETURN FOUND;
END;
$finish$;

REVOKE ALL ON FUNCTION public.enqueue_instructor_break_change_emails(),
    public.current_instructor_break_email_changes(public.instructor_break_change_emails),
    public.claim_instructor_break_change_emails(integer),public.prepare_instructor_break_change_email(uuid,uuid,text),
    public.finish_instructor_break_change_email(uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_instructor_break_change_emails(integer),
    public.prepare_instructor_break_change_email(uuid,uuid,text),public.finish_instructor_break_change_email(uuid,uuid,text,text,text)
TO service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
