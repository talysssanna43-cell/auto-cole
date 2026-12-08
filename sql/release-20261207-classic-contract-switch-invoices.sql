BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.classic_contract_switches ADD COLUMN IF NOT EXISTS invoice_reconciliation jsonb;
CREATE INDEX IF NOT EXISTS classic_contract_switch_invoice_summaries
    ON public.classic_contract_switches(student_id,activated_at DESC,id)
    WHERE state='activated' AND invoice_reconciliation IS NOT NULL;

CREATE OR REPLACE FUNCTION public.classic_switch_prior_invoices(p_contract_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $prior$
    WITH receipts AS (
        SELECT i.id,i.invoice_number,i.issued_at,i.payment_date,e.amount_cents
        FROM public.professional_agency_payments e
        JOIN public.student_contracts c ON c.id=e.contract_id
        JOIN public.payments p ON p.payment_id='contract-agency:'||e.id
            AND p.payment_status='paid' AND p.payment_method=e.method AND p.currency='eur'
            AND p.amount*100=e.amount_cents AND p.metadata->>'invoice_id'=e.invoice_id::text
            AND lower(p.user_email)=lower(c.student_email)
        JOIN public.invoices i ON i.id=e.invoice_id AND i.payment_method=e.method
            AND i.amount*100=e.amount_cents AND lower(i.user_email)=lower(c.student_email)
        WHERE e.contract_id=p_contract_id AND e.paid_on IS NOT NULL
        UNION
        SELECT i.id,i.invoice_number,i.issued_at,i.payment_date,o.amount_cents
        FROM public.contract_installment_checkouts o
        JOIN public.payments p ON p.payment_id='contract-review:'||o.contract_id||':'||o.stage
            AND p.stripe_payment_intent_id=o.payment_intent_id AND p.payment_status='paid'
            AND p.currency='eur' AND p.amount*100=o.amount_cents AND lower(p.user_email)=lower(o.student_email)
        JOIN public.stripe_payment_ledger l ON l.payment_reference=o.payment_intent_id
            AND l.source='professional_contract_installment' AND l.amount*100=o.amount_cents
            AND lower(l.user_email)=lower(o.student_email)
        JOIN public.invoices i ON i.id::text=p.metadata->>'invoice_id'
            AND i.stripe_payment_intent_id=o.payment_intent_id AND i.amount*100=o.amount_cents
            AND lower(i.user_email)=lower(o.student_email)
        WHERE o.contract_id=p_contract_id AND o.status='paid' AND o.paid_at IS NOT NULL
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object('invoice_number',invoice_number,
        'issued_at',issued_at,'payment_date',payment_date,'amount_cents',amount_cents)
        ORDER BY coalesce(issued_at,payment_date),invoice_number),'[]'::jsonb) FROM receipts;
$prior$;

CREATE OR REPLACE FUNCTION public.build_classic_switch_invoice_reconciliation(
    s public.classic_contract_switches,p_balance_paid_cents bigint,p_review_required boolean DEFAULT false
) RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $reconciliation$
    WITH previous AS (
        SELECT CASE WHEN NOT p_review_required THEN public.classic_switch_prior_invoices(s.original_contract_id) END AS invoices
    )
    SELECT jsonb_build_object('new_contract_reference',replacement.contract_reference,
        'original_contract_reference',original.contract_reference,'balance_paid_cents',p_balance_paid_cents)
    || CASE WHEN p_review_required THEN jsonb_build_object('review_required',true)
    ELSE jsonb_build_object('prior_invoices',previous.invoices,
        'prior_invoices_complete',s.paid_cents = coalesce((SELECT sum((i->>'amount_cents')::bigint)
            FROM jsonb_array_elements(previous.invoices) i),0),
        'prior_paid_cents',s.paid_cents,'total_cents',s.total_cents,
        'paid_cents',s.paid_cents+p_balance_paid_cents,'remaining_cents',s.total_cents-s.paid_cents-p_balance_paid_cents) END
    FROM public.student_contracts original
    JOIN public.student_contracts replacement ON replacement.id=s.new_contract_id AND replacement.student_id=s.student_id
    CROSS JOIN previous
    WHERE original.id=s.original_contract_id AND original.student_id=s.student_id;
$reconciliation$;

-- Alphabetically after issue_invoice_chronologically. Enrich the newly issued
-- snapshot in the original INSERT, before the issued row becomes immutable.
CREATE OR REPLACE FUNCTION public.link_classic_switch_balance_invoice()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $invoice$
DECLARE
    s public.classic_contract_switches%ROWTYPE;
    reconciliation jsonb;
    signed_student jsonb;
    invoice_student jsonb;
    review_required boolean;
BEGIN
    IF coalesce(NEW.issuance_source_reference,'') !~ '^classic-switch:[a-f0-9-]{36}$' THEN
        RETURN NEW;
    END IF;
    SELECT * INTO s FROM public.classic_contract_switches
    WHERE id=substring(NEW.issuance_source_reference FROM length('classic-switch:')+1)::uuid;
    IF NOT FOUND OR s.state<>'approved'
        OR lower(NEW.user_email) IS DISTINCT FROM (SELECT lower(email) FROM public.users WHERE id::text=s.student_id)
        OR NEW.pack_total_cents IS DISTINCT FROM s.total_cents OR NEW.prior_paid_cents IS DISTINCT FROM s.paid_cents
        OR NEW.amount*100 IS DISTINCT FROM (s.total_cents-s.paid_cents)::numeric
        OR NEW.amount<=0 OR coalesce(NEW.issuance_snapshot->>'version','')<>'1' THEN
        RAISE EXCEPTION 'CLASSIC_SWITCH_INVOICE_MISMATCH';
    END IF;
    review_required:=coalesce(current_setting('breteuil.classic_switch_review_id',true)=s.id::text,false);
    reconciliation:=public.build_classic_switch_invoice_reconciliation(s,(NEW.amount*100)::bigint,review_required);
    IF reconciliation IS NULL THEN RAISE EXCEPTION 'CLASSIC_SWITCH_INVOICE_MISMATCH'; END IF;

    SELECT c.contract_data->'student' INTO signed_student FROM public.student_contracts c WHERE c.id=s.new_contract_id;
    NEW.student_name:=coalesce(nullif(btrim(concat_ws(' ',signed_student->>'first_name',signed_student->>'last_name')),''),NEW.student_name);
    invoice_student:=jsonb_strip_nulls(jsonb_build_object('name',NEW.student_name,'email',NEW.user_email,
        'address',nullif(btrim(signed_student->>'address'),''),'postal_code',nullif(btrim(signed_student->>'postal_code'),''),
        'city',nullif(btrim(signed_student->>'city'),''),'phone',nullif(btrim(signed_student->>'phone'),'')));
    IF NOT review_required THEN
        invoice_student:=coalesce(NEW.issuance_snapshot->'student','{}'::jsonb)||invoice_student;
    ELSE
        NEW.description:='Versement de formation classique · dossier en vérification';
        NEW.issuance_snapshot:=jsonb_set(NEW.issuance_snapshot-'prior_paid_cents'-'pack_total_cents',
            '{invoice_items,0,description}',to_jsonb(NEW.description));
    END IF;
    NEW.invoice_kind:='classic_switch_balance';
    NEW.issuance_snapshot:=NEW.issuance_snapshot||jsonb_build_object('invoice_kind',NEW.invoice_kind,
        'description',NEW.description,'student',invoice_student,'classic_switch',reconciliation);
    RETURN NEW;
END;
$invoice$;

DROP TRIGGER IF EXISTS link_classic_switch_balance_invoice ON public.invoices;
CREATE TRIGGER link_classic_switch_balance_invoice BEFORE INSERT ON public.invoices
FOR EACH ROW EXECUTE FUNCTION public.link_classic_switch_balance_invoice();

CREATE OR REPLACE FUNCTION public.freeze_classic_switch_invoice_reconciliation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $freeze$
DECLARE
    reconciliation jsonb;
    related_invoice_number text;
BEGIN
    IF NEW.state NOT IN ('activated','payment_review') OR OLD.state=NEW.state OR OLD.invoice_reconciliation IS NOT NULL THEN
        RETURN NEW;
    END IF;
    IF NEW.invoice_id IS NOT NULL THEN
        SELECT issuance_snapshot->'classic_switch',invoice_number
        INTO reconciliation,related_invoice_number FROM public.invoices WHERE id=NEW.invoice_id;
    ELSIF NEW.total_cents=NEW.paid_cents THEN
        reconciliation:=public.build_classic_switch_invoice_reconciliation(NEW,0);
    END IF;
    IF reconciliation IS NULL OR coalesce((reconciliation->>'review_required')::boolean,false)<>(NEW.state='payment_review') THEN
        RAISE EXCEPTION 'CLASSIC_SWITCH_INVOICE_MISMATCH';
    END IF;
    NEW.invoice_reconciliation:=reconciliation||jsonb_build_object('balance_invoice_number',related_invoice_number);
    RETURN NEW;
END;
$freeze$;

DROP TRIGGER IF EXISTS freeze_classic_switch_invoice_reconciliation ON public.classic_contract_switches;
CREATE TRIGGER freeze_classic_switch_invoice_reconciliation BEFORE UPDATE OF state ON public.classic_contract_switches
FOR EACH ROW EXECUTE FUNCTION public.freeze_classic_switch_invoice_reconciliation();

CREATE OR REPLACE FUNCTION public.list_classic_contract_invoice_summaries(p_student_email text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $list$
    SELECT coalesce(jsonb_agg(s.invoice_reconciliation||jsonb_build_object('activated_at',s.activated_at)
        ORDER BY s.activated_at DESC,s.id),'[]'::jsonb)
    FROM (SELECT id,activated_at,invoice_reconciliation FROM public.classic_contract_switches
        WHERE student_id=(SELECT u.id::text FROM public.users u WHERE u.email=lower(btrim(p_student_email)))
            AND state='activated' AND invoice_reconciliation IS NOT NULL
        ORDER BY activated_at DESC,id LIMIT 20) s;
$list$;

REVOKE ALL ON FUNCTION public.classic_switch_prior_invoices(uuid),
    public.build_classic_switch_invoice_reconciliation(public.classic_contract_switches,bigint,boolean),
    public.link_classic_switch_balance_invoice(),public.freeze_classic_switch_invoice_reconciliation(),
    public.list_classic_contract_invoice_summaries(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.list_classic_contract_invoice_summaries(text) TO service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
