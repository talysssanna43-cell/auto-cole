BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.funded_training_cases (
    id uuid PRIMARY KEY,
    quote_request_id uuid NOT NULL UNIQUE REFERENCES public.partner_quote_requests(id),
    organization_id uuid NOT NULL REFERENCES public.partner_organizations(id),
    candidate_id uuid NOT NULL REFERENCES public.partner_candidates(id),
    student_id bigint NOT NULL REFERENCES public.users(id),
    quote_reference text NOT NULL,
    quote_snapshot jsonb NOT NULL,
    approval_hash text NOT NULL,
    request_fingerprint text NOT NULL CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
    accepted_on date NOT NULL,
    starts_on date NOT NULL,
    ends_on date NOT NULL,
    agreement_reference text NOT NULL CHECK (length(agreement_reference) BETWEEN 3 AND 180),
    created_by text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK (isfinite(accepted_on) AND isfinite(starts_on) AND isfinite(ends_on)
        AND accepted_on <= starts_on AND starts_on <= ends_on)
);
CREATE INDEX funded_training_cases_student_dates ON public.funded_training_cases (student_id, starts_on, ends_on);

CREATE TABLE public.funded_training_agreements (
    case_id uuid PRIMARY KEY REFERENCES public.funded_training_cases(id),
    name text NOT NULL CHECK (length(name) BETWEEN 5 AND 180),
    pdf bytea NOT NULL CHECK (octet_length(pdf) BETWEEN 6 AND 3145728),
    sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$')
);

CREATE TABLE public.funded_training_payers (
    id uuid PRIMARY KEY,
    case_id uuid NOT NULL REFERENCES public.funded_training_cases(id),
    name text NOT NULL CHECK (length(name) BETWEEN 2 AND 180),
    address text NOT NULL CHECK (length(address) BETWEEN 5 AND 500),
    identifier text CHECK (length(identifier) <= 100),
    channel text NOT NULL CHECK (channel IN ('opco', 'employer', 'aif', 'cpf', 'other', 'student')),
    commitment_cents bigint NOT NULL CHECK (commitment_cents BETWEEN 1 AND 100000000),
    UNIQUE (id, case_id)
);
CREATE INDEX funded_training_payers_case_id ON public.funded_training_payers (case_id);

CREATE TABLE public.funded_training_milestones (
    id uuid PRIMARY KEY,
    case_id uuid NOT NULL,
    payer_id uuid NOT NULL,
    label text NOT NULL CHECK (length(label) BETWEEN 2 AND 120),
    due_on date NOT NULL CHECK (isfinite(due_on)),
    amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN 1 AND 100000000),
    driving_minutes integer NOT NULL CHECK (driving_minutes BETWEEN 0 AND 100000),
    remote_minutes integer NOT NULL CHECK (remote_minutes BETWEEN 0 AND 100000),
    FOREIGN KEY (payer_id, case_id) REFERENCES public.funded_training_payers(id, case_id),
    UNIQUE (id, case_id, payer_id),
    CHECK (driving_minutes + remote_minutes > 0)
);
CREATE INDEX funded_training_milestones_case_due ON public.funded_training_milestones (case_id, due_on, id);

CREATE TABLE public.funded_training_bills (
    id uuid PRIMARY KEY,
    case_id uuid NOT NULL,
    payer_id uuid NOT NULL,
    amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN 1 AND 100000000),
    snapshot jsonb NOT NULL,
    prepared_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    prepared_by text NOT NULL,
    issue_number text CHECK (length(issue_number) BETWEEN 3 AND 120),
    issued_on date,
    issue_recorded_by text,
    issue_recorded_at timestamptz,
    FOREIGN KEY (id, case_id, payer_id) REFERENCES public.funded_training_milestones(id, case_id, payer_id),
    CHECK ((issue_number IS NULL AND issued_on IS NULL AND issue_recorded_by IS NULL AND issue_recorded_at IS NULL)
        OR (issue_number IS NOT NULL AND issued_on IS NOT NULL AND issue_recorded_by IS NOT NULL AND issue_recorded_at IS NOT NULL))
);
CREATE INDEX funded_training_bills_case_id ON public.funded_training_bills (case_id);
CREATE UNIQUE INDEX funded_training_bills_issue_number_unique
ON public.funded_training_bills (lower(issue_number)) WHERE issue_number IS NOT NULL;

CREATE TABLE public.funded_training_bill_evidence (
    bill_id uuid NOT NULL REFERENCES public.funded_training_bills(id),
    evidence_id uuid NOT NULL,
    PRIMARY KEY (bill_id, evidence_id)
);
CREATE INDEX funded_training_bill_evidence_evidence_id ON public.funded_training_bill_evidence (evidence_id);

CREATE TABLE public.funded_training_portal_history (
    id uuid PRIMARY KEY,
    bill_id uuid NOT NULL REFERENCES public.funded_training_bills(id),
    status text NOT NULL CHECK (status IN ('submitted', 'received', 'suspended', 'rejected', 'payment_ordered')),
    reference text CHECK (length(reference) <= 180),
    notes text CHECK (length(notes) <= 1000),
    reported_on date NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    recorded_by text NOT NULL,
    CHECK (status <> 'submitted' OR nullif(btrim(reference), '') IS NOT NULL)
);
CREATE INDEX funded_training_portal_history_bill_status
ON public.funded_training_portal_history (bill_id, reported_on DESC, recorded_at DESC, id DESC);

CREATE TABLE public.funded_training_bank_transfers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    reference text NOT NULL CHECK (length(reference) BETWEEN 3 AND 180),
    received_on date NOT NULL,
    total_cents bigint NOT NULL CHECK (total_cents BETWEEN 1 AND 100000000),
    recorded_by text NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX funded_training_bank_transfer_reference
ON public.funded_training_bank_transfers (received_on, lower(reference));

CREATE TABLE public.funded_training_payments (
    id uuid PRIMARY KEY,
    transfer_id uuid NOT NULL REFERENCES public.funded_training_bank_transfers(id),
    bill_id uuid NOT NULL REFERENCES public.funded_training_bills(id),
    amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN 1 AND 100000000),
    recorded_by text NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (transfer_id, bill_id)
);
CREATE INDEX funded_training_payments_bill_id ON public.funded_training_payments (bill_id);

DO $permissions$
DECLARE table_name text;
BEGIN
    FOREACH table_name IN ARRAY ARRAY[
        'funded_training_cases', 'funded_training_agreements', 'funded_training_payers',
        'funded_training_milestones', 'funded_training_bills', 'funded_training_bill_evidence',
        'funded_training_portal_history', 'funded_training_bank_transfers', 'funded_training_payments'
    ] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
        EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated, service_role', table_name);
    END LOOP;
END;
$permissions$;

-- Only the attendance and billing server endpoints need direct, read-only access.
GRANT SELECT ON public.funded_training_cases, public.funded_training_bills,
    public.funded_training_bill_evidence TO service_role;

CREATE FUNCTION public.guard_funded_training_legacy_invoice()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $guard$
BEGIN
    -- Serializes whole-quote invoice issuance with registration of paid milestones.
    PERFORM 1 FROM public.partner_quote_requests WHERE id = NEW.quote_request_id FOR SHARE;
    IF EXISTS (SELECT 1 FROM public.funded_training_cases WHERE quote_request_id = NEW.quote_request_id) THEN
        RAISE EXCEPTION 'FUNDED_TRAINING_LEGACY_INVOICE_BLOCKED';
    END IF;
    RETURN NEW;
END;
$guard$;
CREATE TRIGGER guarded_funded_training_legacy_invoice
BEFORE INSERT ON public.organization_invoices
FOR EACH ROW EXECUTE FUNCTION public.guard_funded_training_legacy_invoice();
REVOKE ALL ON FUNCTION public.guard_funded_training_legacy_invoice() FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.funded_training_create_case(p_actor text, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $create$
DECLARE
    v_case public.funded_training_cases%ROWTYPE;
    v_quote public.partner_quote_requests%ROWTYPE;
    v_candidate public.partner_candidates%ROWTYPE;
    v_case_id uuid := (p_payload->>'id')::uuid;
    v_student_id bigint := (p_payload->>'student_id')::bigint;
    v_starts date := (p_payload->>'starts_on')::date;
    v_ends date := (p_payload->>'ends_on')::date;
    v_accepted date := (p_payload->>'accepted_on')::date;
    v_today date := (clock_timestamp() AT TIME ZONE 'Europe/Paris')::date;
    v_reference text := btrim(p_payload->>'agreement_reference');
    v_payer jsonb;
    v_milestone jsonb;
    v_pdf bytea;
    v_pdf_hash text;
    v_request_fingerprint text;
    v_payer_id uuid;
    v_payer_commitment bigint;
    v_total_committed bigint := 0;
    v_total_milestones bigint;
    v_amount bigint;
    v_due date;
    v_prior_due date;
    v_driving integer;
    v_remote integer;
    v_prior_driving integer;
    v_prior_remote integer;
BEGIN
    IF v_case_id IS NULL OR v_student_id IS NULL OR v_starts IS NULL OR v_ends IS NULL OR v_accepted IS NULL
        OR v_accepted > v_today OR v_accepted > v_starts OR v_starts > v_ends
        OR length(coalesce(v_reference, '')) NOT BETWEEN 3 AND 180
        OR jsonb_typeof(p_payload->'payers') IS DISTINCT FROM 'array'
        OR jsonb_typeof(p_payload->'agreement_document') IS DISTINCT FROM 'object'
        OR length(coalesce(p_payload->'agreement_document'->>'name', '')) NOT BETWEEN 5 AND 180
        OR coalesce(p_payload->'agreement_document'->>'name', '') !~* '\.pdf$'
        OR length(coalesce(p_payload->'agreement_document'->>'base64', '')) NOT BETWEEN 8 AND 4194304 THEN
        RAISE EXCEPTION 'FUNDED_TRAINING_INVALID_DATA';
    END IF;
    IF jsonb_array_length(p_payload->'payers') NOT BETWEEN 1 AND 15 THEN
        RAISE EXCEPTION 'FUNDED_TRAINING_INVALID_PAYERS';
    END IF;
    v_pdf := decode(p_payload->'agreement_document'->>'base64', 'base64');
    IF octet_length(v_pdf) NOT BETWEEN 6 AND 3145728 OR substring(v_pdf FROM 1 FOR 5) <> convert_to('%PDF-', 'UTF8') THEN
        RAISE EXCEPTION 'FUNDED_TRAINING_INVALID_DOCUMENT';
    END IF;
    v_pdf_hash := encode(sha256(v_pdf), 'hex');
    v_request_fingerprint := encode(sha256(convert_to(((p_payload - 'agreement_document') || jsonb_build_object(
        'agreement_document', jsonb_build_object('name', btrim(p_payload->'agreement_document'->>'name'), 'sha256', v_pdf_hash)
    ))::text, 'UTF8')), 'hex');

    SELECT * INTO v_quote FROM public.partner_quote_requests WHERE id = (p_payload->>'quote_request_id')::uuid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'FUNDED_TRAINING_QUOTE_NOT_FOUND'; END IF;
    IF v_quote.status IS DISTINCT FROM 'approved'
        OR v_quote.approved_quote->>'documentVersion' IS DISTINCT FROM '2026-12-03-approved-quote-v1'
        OR nullif(v_quote.approval_hash, '') IS NULL OR nullif(v_quote.approved_reference, '') IS NULL
        OR coalesce((v_quote.approved_quote->>'amountCents')::bigint, 0) NOT BETWEEN 1 AND 100000000
        OR NOT EXISTS (SELECT 1 FROM public.partner_quotes source
            WHERE source.id = v_quote.source_quote_id AND source.candidate_id = v_quote.candidate_id
              AND source.organization_id = v_quote.organization_id) THEN
        RAISE EXCEPTION 'FUNDED_TRAINING_QUOTE_NOT_APPROVED';
    END IF;
    IF jsonb_typeof(v_quote.approved_quote->'trainingProgram') IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'FUNDED_TRAINING_QUOTE_PROGRAM_REQUIRED';
    END IF;
    IF nullif(v_quote.approved_quote->>'createdAt', '') IS NULL OR nullif(v_quote.approved_quote->>'validUntil', '') IS NULL
        OR v_accepted < ((v_quote.approved_quote->>'createdAt')::timestamptz AT TIME ZONE 'Europe/Paris')::date
        OR v_accepted > (v_quote.approved_quote->>'validUntil')::date THEN
        RAISE EXCEPTION 'FUNDED_TRAINING_INVALID_AGREEMENT_DATE';
    END IF;
    SELECT * INTO v_candidate FROM public.partner_candidates
    WHERE id = v_quote.candidate_id AND organization_id = v_quote.organization_id FOR SHARE;
    IF NOT FOUND OR v_candidate.student_id IS DISTINCT FROM v_student_id::text
        OR NOT EXISTS (SELECT 1 FROM public.users WHERE id = v_student_id) THEN
        RAISE EXCEPTION 'FUNDED_TRAINING_STUDENT_NOT_LINKED';
    END IF;
    IF EXISTS (SELECT 1 FROM public.organization_invoices WHERE quote_request_id = v_quote.id)
        OR EXISTS (SELECT 1 FROM public.invoices i WHERE i.issuance_snapshot->>'quote_request_id' = v_quote.id::text
          OR i.issuance_snapshot->>'approved_quote_reference' = v_quote.approved_reference) THEN
        RAISE EXCEPTION 'FUNDED_TRAINING_LEGACY_INVOICE_EXISTS';
    END IF;
    SELECT * INTO v_case FROM public.funded_training_cases
    WHERE quote_request_id = v_quote.id OR id = v_case_id ORDER BY id LIMIT 1;
    IF FOUND THEN
        IF v_case.id = v_case_id AND v_case.quote_request_id = v_quote.id AND v_case.request_fingerprint = v_request_fingerprint THEN
            RETURN to_jsonb(v_case) - 'request_fingerprint';
        END IF;
        RAISE EXCEPTION 'FUNDED_TRAINING_CASE_ALREADY_EXISTS';
    END IF;

    INSERT INTO public.funded_training_cases (
        id, quote_request_id, organization_id, candidate_id, student_id, quote_reference, quote_snapshot,
        approval_hash, request_fingerprint, accepted_on, starts_on, ends_on, agreement_reference, created_by
    ) VALUES (
        v_case_id, v_quote.id, v_quote.organization_id, v_quote.candidate_id, v_student_id, v_quote.approved_reference,
        v_quote.approved_quote, v_quote.approval_hash, v_request_fingerprint, v_accepted, v_starts, v_ends, v_reference, p_actor
    ) RETURNING * INTO v_case;
    INSERT INTO public.funded_training_agreements(case_id, name, pdf, sha256)
    VALUES (v_case_id, btrim(p_payload->'agreement_document'->>'name'), v_pdf, v_pdf_hash);

    FOR v_payer IN SELECT value FROM jsonb_array_elements(p_payload->'payers') LOOP
        v_payer_id := (v_payer->>'id')::uuid;
        v_payer_commitment := (v_payer->>'commitment_cents')::bigint;
        IF v_payer_id IS NULL OR coalesce(v_payer_commitment, 0) NOT BETWEEN 1 AND 100000000
            OR jsonb_typeof(v_payer->'milestones') IS DISTINCT FROM 'array' THEN
            RAISE EXCEPTION 'FUNDED_TRAINING_INVALID_PAYERS';
        END IF;
        IF jsonb_array_length(v_payer->'milestones') NOT BETWEEN 1 AND 60 THEN
            RAISE EXCEPTION 'FUNDED_TRAINING_INVALID_MILESTONES';
        END IF;
        v_total_committed := v_total_committed + v_payer_commitment;
        INSERT INTO public.funded_training_payers (id, case_id, name, address, identifier, channel, commitment_cents)
        VALUES (v_payer_id, v_case_id, btrim(v_payer->>'name'), btrim(v_payer->>'address'),
            nullif(btrim(v_payer->>'identifier'), ''), v_payer->>'channel', v_payer_commitment);
        v_total_milestones := 0;
        v_prior_due := NULL;
        v_prior_driving := 0;
        v_prior_remote := 0;
        FOR v_milestone IN SELECT value FROM jsonb_array_elements(v_payer->'milestones') WITH ORDINALITY
            ORDER BY value->>'due_on', ordinality LOOP
            v_due := (v_milestone->>'due_on')::date;
            v_amount := (v_milestone->>'amount_cents')::bigint;
            v_driving := (v_milestone->>'driving_minutes')::integer;
            v_remote := (v_milestone->>'remote_minutes')::integer;
            IF v_due IS NULL OR v_due < v_starts OR v_prior_due = v_due
                OR coalesce(v_amount, 0) NOT BETWEEN 1 AND v_payer_commitment
                OR v_driving IS NULL OR v_driving < v_prior_driving OR v_remote IS NULL OR v_remote < v_prior_remote
                OR v_driving + v_remote <= v_prior_driving + v_prior_remote THEN
                RAISE EXCEPTION 'FUNDED_TRAINING_INVALID_MILESTONES';
            END IF;
            INSERT INTO public.funded_training_milestones (id, case_id, payer_id, label, due_on,
                amount_cents, driving_minutes, remote_minutes)
            VALUES ((v_milestone->>'id')::uuid, v_case_id, v_payer_id, btrim(v_milestone->>'label'),
                v_due, v_amount, v_driving, v_remote);
            v_total_milestones := v_total_milestones + v_amount;
            v_prior_due := v_due;
            v_prior_driving := v_driving;
            v_prior_remote := v_remote;
        END LOOP;
        IF v_total_milestones > v_payer_commitment THEN RAISE EXCEPTION 'FUNDED_TRAINING_MILESTONE_CAP_EXCEEDED'; END IF;
    END LOOP;
    IF v_total_committed > (v_quote.approved_quote->>'amountCents')::bigint THEN
        RAISE EXCEPTION 'FUNDED_TRAINING_QUOTE_CAP_EXCEEDED';
    END IF;
    RETURN to_jsonb(v_case) - 'request_fingerprint';
END;
$create$;

CREATE FUNCTION public.funded_training_bill_summary(p_bill_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $summary$
SELECT to_jsonb(bill) || jsonb_build_object(
    'portal_status', latest.status, 'portal_reference', latest.reference, 'portal_reported_on', latest.reported_on,
    'collected_cents', paid.total,
    'remaining_due_cents', bill.amount_cents - paid.total,
    'payment_status', CASE WHEN paid.total = bill.amount_cents THEN 'paid'
        WHEN paid.total > 0 THEN 'partial' ELSE 'unpaid' END
)
FROM public.funded_training_bills bill
LEFT JOIN LATERAL (
    SELECT history.status, history.reference, history.reported_on
    FROM public.funded_training_portal_history history
    WHERE history.bill_id = bill.id
    ORDER BY history.reported_on DESC, history.recorded_at DESC, history.id DESC LIMIT 1
) latest ON true
CROSS JOIN LATERAL (
    SELECT coalesce(sum(payment.amount_cents), 0)::bigint AS total
    FROM public.funded_training_payments payment WHERE payment.bill_id = bill.id
) paid
WHERE bill.id = p_bill_id;
$summary$;

CREATE FUNCTION public.funded_training_prepare_bill(p_actor text, p_milestone_id uuid, p_skip_blocked boolean)
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $prepare$
DECLARE
    v_case public.funded_training_cases%ROWTYPE;
    v_milestone public.funded_training_milestones%ROWTYPE;
    v_payer public.funded_training_payers%ROWTYPE;
    v_today date := (clock_timestamp() AT TIME ZONE 'Europe/Paris')::date;
    v_evidence jsonb;
    v_drive bigint;
    v_remote bigint;
    v_first date;
    v_last date;
BEGIN
    SELECT * INTO v_milestone FROM public.funded_training_milestones WHERE id = p_milestone_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'FUNDED_TRAINING_MILESTONE_NOT_FOUND'; END IF;
    -- Evidence writers take this same lock before validating or correcting a session.
    SELECT * INTO STRICT v_case FROM public.funded_training_cases WHERE id = v_milestone.case_id FOR UPDATE;
    IF EXISTS (SELECT 1 FROM public.funded_training_bills WHERE id = p_milestone_id) THEN
        RETURN public.funded_training_bill_summary(p_milestone_id);
    END IF;
    IF v_today < v_milestone.due_on THEN
        IF p_skip_blocked THEN RETURN NULL; END IF;
        RAISE EXCEPTION 'FUNDED_TRAINING_MILESTONE_NOT_DUE';
    END IF;
    IF EXISTS (SELECT 1 FROM public.funded_training_milestones earlier
        WHERE earlier.payer_id = v_milestone.payer_id AND earlier.due_on < v_milestone.due_on
          AND NOT EXISTS (SELECT 1 FROM public.funded_training_bills bill WHERE bill.id = earlier.id)) THEN
        IF p_skip_blocked THEN RETURN NULL; END IF;
        RAISE EXCEPTION 'FUNDED_TRAINING_PREVIOUS_MILESTONE_PENDING';
    END IF;
    SELECT coalesce(sum(e.duration_minutes) FILTER (WHERE e.attendance = 'present' AND e.delivery_mode = 'driving'), 0),
        coalesce(sum(e.duration_minutes) FILTER (WHERE e.attendance = 'present' AND e.delivery_mode = 'distance'), 0),
        min(e.occurred_on) FILTER (WHERE e.attendance = 'present'),
        max(e.occurred_on) FILTER (WHERE e.attendance = 'present'),
        coalesce(jsonb_agg(jsonb_build_object(
            'id', e.id, 'reservation_id', e.reservation_id, 'occurred_on', e.occurred_on,
            'delivery_mode', e.delivery_mode, 'attendance', e.attendance, 'duration_minutes', e.duration_minutes,
            'activity_reference', e.activity_reference, 'activity_label', e.activity_label,
            'starts_at', e.starts_at, 'ends_at', e.ends_at,
            'validated_by', e.validated_by, 'validated_at', e.validated_at, 'validator_role', e.validator_role
        ) ORDER BY e.occurred_on, e.id), '[]'::jsonb)
    INTO v_drive, v_remote, v_first, v_last, v_evidence
    FROM public.funded_training_evidence e
    WHERE e.case_id = v_case.id AND e.student_id = v_case.student_id AND e.validated_at IS NOT NULL
      AND e.occurred_on BETWEEN v_case.starts_on AND least(v_case.ends_on, v_today);
    IF v_drive < v_milestone.driving_minutes OR v_remote < v_milestone.remote_minutes THEN
        IF p_skip_blocked THEN RETURN NULL; END IF;
        RAISE EXCEPTION 'FUNDED_TRAINING_INSUFFICIENT_EVIDENCE';
    END IF;

    SELECT * INTO STRICT v_payer FROM public.funded_training_payers WHERE id = v_milestone.payer_id;
    INSERT INTO public.funded_training_bills (id, case_id, payer_id, amount_cents, snapshot, prepared_by)
    VALUES (v_milestone.id, v_case.id, v_payer.id, v_milestone.amount_cents, jsonb_build_object(
        'case_id', v_case.id, 'quote_request_id', v_case.quote_request_id, 'quote_reference', v_case.quote_reference,
        'quote_snapshot', v_case.quote_snapshot, 'student_id', v_case.student_id, 'agreement_reference', v_case.agreement_reference,
        'accepted_on', v_case.accepted_on, 'starts_on', v_case.starts_on, 'ends_on', v_case.ends_on,
        'payer', to_jsonb(v_payer), 'milestone', to_jsonb(v_milestone), 'amount_cents', v_milestone.amount_cents,
        'service_from', v_first, 'service_through', v_last, 'driving_minutes', v_drive, 'remote_minutes', v_remote, 'evidence', v_evidence
    ), p_actor);
    INSERT INTO public.funded_training_bill_evidence(bill_id, evidence_id)
    SELECT v_milestone.id, (evidence->>'id')::uuid FROM jsonb_array_elements(v_evidence) AS evidence;
    RETURN public.funded_training_bill_summary(v_milestone.id);
END;
$prepare$;

CREATE FUNCTION public.funded_training_record_bank_payment(p_actor text, p_payload jsonb, p_bill_id uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $pay$
DECLARE
    v_bill public.funded_training_bills%ROWTYPE;
    v_transfer public.funded_training_bank_transfers%ROWTYPE;
    v_existing public.funded_training_payments%ROWTYPE;
    v_id uuid := (p_payload->>'request_id')::uuid;
    v_date date := (p_payload->>'received_on')::date;
    v_reference text := btrim(p_payload->>'reference');
    v_amount bigint := (p_payload->>'amount_cents')::bigint;
    v_total bigint := coalesce((p_payload->>'bank_total_cents')::bigint, v_amount);
BEGIN
    SELECT * INTO v_bill FROM public.funded_training_bills WHERE id = p_bill_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'FUNDED_TRAINING_BILL_NOT_FOUND'; END IF;
    IF v_bill.issue_number IS NULL THEN RAISE EXCEPTION 'FUNDED_TRAINING_UNISSUED_BILL'; END IF;
    IF v_id IS NULL OR v_date IS NULL OR v_date < (v_bill.snapshot->>'accepted_on')::date
        OR v_date > (clock_timestamp() AT TIME ZONE 'Europe/Paris')::date
        OR length(coalesce(v_reference, '')) NOT BETWEEN 3 AND 180
        OR coalesce(v_amount, 0) NOT BETWEEN 1 AND 100000000 OR v_total NOT BETWEEN v_amount AND 100000000 THEN
        RAISE EXCEPTION 'FUNDED_TRAINING_INVALID_PAYMENT';
    END IF;

    INSERT INTO public.funded_training_bank_transfers(reference, received_on, total_cents, recorded_by)
    VALUES (v_reference, v_date, v_total, p_actor) ON CONFLICT (received_on, lower(reference)) DO NOTHING;
    SELECT * INTO STRICT v_transfer FROM public.funded_training_bank_transfers
    WHERE received_on = v_date AND lower(reference) = lower(v_reference) FOR UPDATE;
    IF v_transfer.total_cents <> v_total THEN RAISE EXCEPTION 'FUNDED_TRAINING_BANK_TRANSFER_CONFLICT'; END IF;

    SELECT * INTO v_existing FROM public.funded_training_payments WHERE id = v_id;
    IF FOUND THEN
        IF v_existing.transfer_id <> v_transfer.id OR v_existing.bill_id <> p_bill_id OR v_existing.amount_cents <> v_amount THEN
            RAISE EXCEPTION 'FUNDED_TRAINING_BANK_TRANSFER_CONFLICT';
        END IF;
        RETURN true;
    END IF;
    SELECT * INTO v_existing FROM public.funded_training_payments
    WHERE transfer_id = v_transfer.id AND bill_id = p_bill_id;
    IF FOUND THEN
        IF v_existing.amount_cents <> v_amount THEN RAISE EXCEPTION 'FUNDED_TRAINING_BANK_TRANSFER_CONFLICT'; END IF;
        RETURN true;
    END IF;

    IF v_amount + coalesce((SELECT sum(amount_cents) FROM public.funded_training_payments WHERE bill_id = p_bill_id), 0)
        > v_bill.amount_cents THEN RAISE EXCEPTION 'FUNDED_TRAINING_OVERPAYMENT'; END IF;
    IF v_amount + coalesce((SELECT sum(amount_cents) FROM public.funded_training_payments WHERE transfer_id = v_transfer.id), 0)
        > v_transfer.total_cents THEN RAISE EXCEPTION 'FUNDED_TRAINING_BANK_TRANSFER_EXHAUSTED'; END IF;
    INSERT INTO public.funded_training_payments(id, transfer_id, bill_id, amount_cents, recorded_by)
    VALUES (v_id, v_transfer.id, p_bill_id, v_amount, p_actor);
    RETURN false;
END;
$pay$;

CREATE FUNCTION public.manage_funded_training(p_action text, p_actor text, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $manage$
DECLARE
    v_case public.funded_training_cases%ROWTYPE;
    v_agreement public.funded_training_agreements%ROWTYPE;
    v_milestone public.funded_training_milestones%ROWTYPE;
    v_bill public.funded_training_bills%ROWTYPE;
    v_history public.funded_training_portal_history%ROWTYPE;
    v_bill_id uuid;
    v_id uuid;
    v_date date;
    v_reference text;
    v_status text;
    v_notes text;
    v_result jsonb;
    v_duplicate boolean := false;
BEGIN
    IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR length(coalesce(btrim(p_actor), '')) NOT BETWEEN 1 AND 320 THEN
        RAISE EXCEPTION 'FUNDED_TRAINING_INVALID_DATA';
    END IF;
    CASE p_action
    WHEN 'create_case' THEN
        RETURN jsonb_build_object('ok', true, 'case', public.funded_training_create_case(p_actor, p_payload));
    WHEN 'list_cases' THEN
        RETURN jsonb_build_object('ok', true, 'cases', coalesce((
            SELECT jsonb_agg(to_jsonb(dossier) - 'request_fingerprint' ORDER BY dossier.created_at DESC, dossier.id)
            FROM (SELECT * FROM public.funded_training_cases ORDER BY created_at DESC, id LIMIT 200
                OFFSET greatest(0, coalesce((p_payload->>'offset')::integer, 0))) dossier
        ), '[]'::jsonb));
    WHEN 'list_due_cases' THEN
        -- Only return dossiers whose preparation can progress. Incomplete
        -- dossiers must not keep ready work behind the scheduled batch limit.
        WITH pending AS (
            SELECT milestone.case_id, milestone.driving_minutes, milestone.remote_minutes
            FROM public.funded_training_milestones milestone
            WHERE milestone.due_on <= (clock_timestamp() AT TIME ZONE 'Europe/Paris')::date
              AND NOT EXISTS (SELECT 1 FROM public.funded_training_bills bill WHERE bill.id = milestone.id)
              AND NOT EXISTS (
                  SELECT 1 FROM public.funded_training_milestones earlier
                  WHERE earlier.case_id = milestone.case_id AND earlier.payer_id = milestone.payer_id
                    AND earlier.due_on < milestone.due_on
                    AND NOT EXISTS (SELECT 1 FROM public.funded_training_bills bill WHERE bill.id = earlier.id)
              )
        ), totals AS (
            SELECT dossier.id, sum(e.duration_minutes) FILTER (WHERE e.delivery_mode = 'driving') AS driving_minutes,
                sum(e.duration_minutes) FILTER (WHERE e.delivery_mode = 'distance') AS remote_minutes
            FROM (SELECT DISTINCT case_id FROM pending) awaiting
            JOIN public.funded_training_cases dossier ON dossier.id = awaiting.case_id
            JOIN public.funded_training_evidence e ON e.case_id = dossier.id AND e.student_id = dossier.student_id
            WHERE e.attendance = 'present' AND e.validated_at IS NOT NULL
              AND e.occurred_on BETWEEN dossier.starts_on
                AND least(dossier.ends_on, (clock_timestamp() AT TIME ZONE 'Europe/Paris')::date)
            GROUP BY dossier.id
        )
        SELECT coalesce(jsonb_agg(ready.id ORDER BY ready.id), '[]'::jsonb) INTO v_result
        FROM (
            SELECT DISTINCT totals.id FROM totals JOIN pending ON pending.case_id = totals.id
            WHERE coalesce(totals.driving_minutes, 0) >= pending.driving_minutes
              AND coalesce(totals.remote_minutes, 0) >= pending.remote_minutes
            ORDER BY totals.id LIMIT 100
        ) ready;
        RETURN jsonb_build_object('ok', true, 'case_ids', v_result);
    WHEN 'get_case', 'get_agreement', 'refresh_due' THEN
        SELECT * INTO v_case FROM public.funded_training_cases WHERE id = (p_payload->>'case_id')::uuid;
        IF NOT FOUND THEN RAISE EXCEPTION 'FUNDED_TRAINING_CASE_NOT_FOUND'; END IF;
        IF p_action = 'refresh_due' THEN
            FOR v_milestone IN SELECT * FROM public.funded_training_milestones milestone WHERE case_id = v_case.id
                AND due_on <= (clock_timestamp() AT TIME ZONE 'Europe/Paris')::date
                AND NOT EXISTS (SELECT 1 FROM public.funded_training_bills bill WHERE bill.id = milestone.id)
                ORDER BY due_on, id LOOP
                PERFORM public.funded_training_prepare_bill(p_actor, v_milestone.id, true);
            END LOOP;
            RETURN jsonb_build_object('ok', true);
        END IF;
        SELECT * INTO STRICT v_agreement FROM public.funded_training_agreements WHERE case_id = v_case.id;
        IF p_action = 'get_agreement' THEN
            RETURN jsonb_build_object('ok', true, 'agreement', jsonb_build_object('name', v_agreement.name,
                'sha256', v_agreement.sha256, 'base64', translate(encode(v_agreement.pdf, 'base64'), chr(10), '')));
        END IF;
        RETURN jsonb_build_object(
            'ok', true, 'case', to_jsonb(v_case) - 'request_fingerprint',
            'agreement', jsonb_build_object('name', v_agreement.name, 'sha256', v_agreement.sha256),
            'payers', coalesce((SELECT jsonb_agg(to_jsonb(payer) ORDER BY payer.name, payer.id)
                FROM public.funded_training_payers payer WHERE payer.case_id = v_case.id), '[]'::jsonb),
            'milestones', coalesce((SELECT jsonb_agg(to_jsonb(milestone) ORDER BY milestone.due_on, milestone.id)
                FROM public.funded_training_milestones milestone WHERE milestone.case_id = v_case.id), '[]'::jsonb),
            'bills', coalesce((SELECT jsonb_agg(public.funded_training_bill_summary(bill.id) ORDER BY bill.prepared_at, bill.id)
                FROM public.funded_training_bills bill WHERE bill.case_id = v_case.id), '[]'::jsonb),
            'evidence', coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.occurred_on, e.id)
                FROM public.funded_training_evidence e WHERE e.case_id = v_case.id), '[]'::jsonb),
            'status_history', coalesce((SELECT jsonb_agg(to_jsonb(history) ORDER BY history.reported_on, history.recorded_at, history.id)
                FROM public.funded_training_portal_history history JOIN public.funded_training_bills bill ON bill.id = history.bill_id
                WHERE bill.case_id = v_case.id), '[]'::jsonb),
            'payments', coalesce((SELECT jsonb_agg(to_jsonb(payment) || jsonb_build_object(
                    'reference', transfer.reference, 'received_on', transfer.received_on, 'bank_total_cents', transfer.total_cents)
                    ORDER BY transfer.received_on, payment.recorded_at, payment.id)
                FROM public.funded_training_payments payment
                JOIN public.funded_training_bank_transfers transfer ON transfer.id = payment.transfer_id
                JOIN public.funded_training_bills bill ON bill.id = payment.bill_id
                WHERE bill.case_id = v_case.id), '[]'::jsonb)
        );
    WHEN 'prepare_bill' THEN
        RETURN jsonb_build_object('ok', true, 'bill',
            public.funded_training_prepare_bill(p_actor, (p_payload->>'milestone_id')::uuid, false));
    WHEN 'get_bill', 'record_issue', 'record_portal_status', 'record_bank_payment' THEN
        v_bill_id := (p_payload->>'bill_id')::uuid;
    ELSE
        RAISE EXCEPTION 'FUNDED_TRAINING_INVALID_ACTION';
    END CASE;

    IF p_action = 'get_bill' THEN
        v_result := public.funded_training_bill_summary(v_bill_id);
        IF v_result IS NULL THEN RAISE EXCEPTION 'FUNDED_TRAINING_BILL_NOT_FOUND'; END IF;
        RETURN jsonb_build_object('ok', true, 'bill', v_result);
    END IF;
    IF p_action = 'record_bank_payment' THEN
        v_duplicate := public.funded_training_record_bank_payment(p_actor, p_payload, v_bill_id);
        RETURN jsonb_build_object('ok', true, 'duplicate', v_duplicate, 'bill', public.funded_training_bill_summary(v_bill_id));
    END IF;

    SELECT * INTO v_bill FROM public.funded_training_bills WHERE id = v_bill_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'FUNDED_TRAINING_BILL_NOT_FOUND'; END IF;
    IF p_action = 'record_issue' THEN
        v_date := (p_payload->>'issued_on')::date;
        v_reference := btrim(p_payload->>'invoice_number');
        IF v_date IS NULL OR v_date < (v_bill.snapshot->>'service_through')::date
            OR v_date < (v_bill.snapshot->'milestone'->>'due_on')::date
            OR v_date > (clock_timestamp() AT TIME ZONE 'Europe/Paris')::date
            OR length(coalesce(v_reference, '')) NOT BETWEEN 3 AND 120 THEN
            RAISE EXCEPTION 'FUNDED_TRAINING_INVALID_ISSUANCE';
        END IF;
        IF v_bill.issue_number IS NOT NULL THEN
            IF lower(v_bill.issue_number) <> lower(v_reference) OR v_bill.issued_on <> v_date THEN
                RAISE EXCEPTION 'FUNDED_TRAINING_INVOICE_ALREADY_RECORDED';
            END IF;
            v_duplicate := true;
        ELSE
            UPDATE public.funded_training_bills SET issue_number = v_reference, issued_on = v_date,
                issue_recorded_by = p_actor, issue_recorded_at = clock_timestamp() WHERE id = v_bill.id;
        END IF;
    ELSE
        IF v_bill.issue_number IS NULL THEN RAISE EXCEPTION 'FUNDED_TRAINING_UNISSUED_BILL'; END IF;
        v_id := (p_payload->>'request_id')::uuid;
        v_date := (p_payload->>'reported_on')::date;
        v_status := p_payload->>'status';
        v_reference := nullif(btrim(p_payload->>'reference'), '');
        v_notes := nullif(btrim(p_payload->>'notes'), '');
        IF v_id IS NULL OR v_date IS NULL OR v_date < v_bill.issued_on
            OR v_date > (clock_timestamp() AT TIME ZONE 'Europe/Paris')::date
            OR v_status IS NULL OR v_status NOT IN ('submitted', 'received', 'suspended', 'rejected', 'payment_ordered')
            OR (v_status = 'submitted' AND v_reference IS NULL) OR length(v_reference) > 180 OR length(v_notes) > 1000 THEN
            RAISE EXCEPTION 'FUNDED_TRAINING_INVALID_PORTAL_STATUS';
        END IF;
        SELECT * INTO v_history FROM public.funded_training_portal_history WHERE id = v_id;
        IF FOUND THEN
            IF v_history.bill_id <> v_bill_id OR v_history.reported_on <> v_date OR v_history.status <> v_status
                OR v_history.reference IS DISTINCT FROM v_reference OR v_history.notes IS DISTINCT FROM v_notes THEN
                RAISE EXCEPTION 'FUNDED_TRAINING_PORTAL_STATUS_CONFLICT';
            END IF;
            v_duplicate := true;
        ELSE
            INSERT INTO public.funded_training_portal_history (id, bill_id, status, reference, notes, reported_on, recorded_by)
            VALUES (v_id, v_bill_id, v_status, v_reference, v_notes, v_date, p_actor);
        END IF;
    END IF;
    RETURN jsonb_build_object('ok', true, 'duplicate', v_duplicate, 'bill', public.funded_training_bill_summary(v_bill_id));
EXCEPTION
    WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow
        OR numeric_value_out_of_range OR check_violation OR not_null_violation THEN
        RAISE EXCEPTION 'FUNDED_TRAINING_INVALID_DATA';
    WHEN unique_violation THEN
        IF p_action = 'record_issue' THEN RAISE EXCEPTION 'FUNDED_TRAINING_INVOICE_NUMBER_CONFLICT'; END IF;
        RAISE EXCEPTION 'FUNDED_TRAINING_ID_CONFLICT';
END;
$manage$;

REVOKE ALL ON FUNCTION public.funded_training_create_case(text, jsonb),
    public.funded_training_bill_summary(uuid), public.funded_training_prepare_bill(text, uuid, boolean),
    public.funded_training_record_bank_payment(text, jsonb, uuid),
    public.manage_funded_training(text, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.manage_funded_training(text, text, jsonb) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
