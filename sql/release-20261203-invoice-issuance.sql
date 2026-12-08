BEGIN;
SET LOCAL lock_timeout = '5s';

-- All new rows use a single transactional sequence. Earlier invoices retain
-- their original identifiers and document data.
CREATE TABLE IF NOT EXISTS public.invoice_issuance_counter (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    last_number bigint NOT NULL CHECK (last_number>=0),
    last_issued_at timestamptz NOT NULL
);
ALTER TABLE public.invoice_issuance_counter ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invoice_issuance_counter FROM PUBLIC,anon,authenticated,service_role;

ALTER TABLE public.invoices
    ADD COLUMN IF NOT EXISTS issued_at timestamptz,
    ADD COLUMN IF NOT EXISTS issuance_source_reference text,
    ADD COLUMN IF NOT EXISTS issuance_snapshot jsonb;

CREATE UNIQUE INDEX IF NOT EXISTS invoices_issuance_source_reference_unique
    ON public.invoices(issuance_source_reference) WHERE issuance_source_reference IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.invoice_issued_documents (
    invoice_id uuid PRIMARY KEY REFERENCES public.invoices(id),
    pdf_base64 text NOT NULL CHECK (octet_length(pdf_base64) BETWEEN 8 AND 4000000),
    pdf_sha256 text NOT NULL CHECK (pdf_sha256 ~ '^[a-f0-9]{64}$'),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.invoice_issued_documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invoice_issued_documents FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.get_issued_invoice_document(p_invoice_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $document$
    SELECT jsonb_build_object('pdf_base64',pdf_base64,'pdf_sha256',pdf_sha256)
    FROM public.invoice_issued_documents WHERE invoice_id=p_invoice_id;
$document$;

CREATE OR REPLACE FUNCTION public.store_issued_invoice_document(p_invoice_id uuid,p_pdf_base64 text,p_pdf_sha256 text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $store$
DECLARE v_document public.invoice_issued_documents%ROWTYPE; v_pdf bytea;
BEGIN
    IF p_pdf_base64 IS NULL OR octet_length(p_pdf_base64) NOT BETWEEN 8 AND 4000000
        OR p_pdf_sha256 IS NULL OR p_pdf_sha256 !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'INVALID_ISSUED_INVOICE_DOCUMENT'; END IF;
    v_pdf:=decode(p_pdf_base64,'base64');
    IF substring(v_pdf FROM 1 FOR 5)<>decode('255044462d','hex')
        OR encode(sha256(v_pdf),'hex') IS DISTINCT FROM p_pdf_sha256 THEN RAISE EXCEPTION 'INVALID_ISSUED_INVOICE_DOCUMENT'; END IF;
    PERFORM 1 FROM public.invoices WHERE id=p_invoice_id AND issuance_snapshot->>'version'='1' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'ISSUED_INVOICE_NOT_FOUND'; END IF;
    INSERT INTO public.invoice_issued_documents(invoice_id,pdf_base64,pdf_sha256)
    VALUES(p_invoice_id,p_pdf_base64,p_pdf_sha256) ON CONFLICT(invoice_id) DO NOTHING;
    SELECT * INTO STRICT v_document FROM public.invoice_issued_documents WHERE invoice_id=p_invoice_id;
    RETURN jsonb_build_object('pdf_base64',v_document.pdf_base64,'pdf_sha256',v_document.pdf_sha256);
END;
$store$;
REVOKE ALL ON FUNCTION public.get_issued_invoice_document(uuid),public.store_issued_invoice_document(uuid,text,text)
FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_issued_invoice_document(uuid),public.store_issued_invoice_document(uuid,text,text) TO service_role;

INSERT INTO public.invoice_issuance_counter(singleton,last_number,last_issued_at)
SELECT true,coalesce(max((substring(invoice_number FROM '^FACT-[0-9]{4}-([0-9]{6,})$'))::bigint),0),'-infinity'::timestamptz
FROM public.invoices
ON CONFLICT(singleton) DO NOTHING;

-- This legacy helper creates a provisional request identifier. A definitive
-- number is consumed only when an invoice is inserted successfully.
CREATE OR REPLACE FUNCTION public.generate_invoice_number()
RETURNS text LANGUAGE sql VOLATILE SET search_path=pg_catalog,pg_temp AS $provisional$
    SELECT 'PENDING-'||gen_random_uuid()::text;
$provisional$;

CREATE OR REPLACE FUNCTION public.issue_invoice_chronologically()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $issue$
DECLARE
    v_counter public.invoice_issuance_counter%ROWTYPE;
    v_previous public.invoices%ROWTYPE;
    v_customer public.users%ROWTYPE;
    v_cash_cents bigint;
    v_source text;
    v_issued timestamptz;
    v_taxable_cents bigint;
    v_ht_cents bigint;
    v_vat_cents bigint;
    v_known_vat boolean;
    v_pending boolean;
    v_student jsonb;
    v_description text;
    v_snapshot jsonb;
    v_extra jsonb;
    v_operation jsonb;
    v_payment_metadata jsonb;
    v_installment jsonb;
    v_advances jsonb;
    v_online_plan jsonb;
    v_reference text;
    v_order public.pack_purchase_orders%ROWTYPE;
BEGIN
    -- Agency account creation can stage a price without confirming receipt.
    -- Keep that internal projection outside the issued invoice sequence.
    IF NEW.payment_method='admin' AND NEW.admin_operation_id IS NULL THEN
        IF NEW.invoice_number IS NULL OR NEW.invoice_number !~ '^FACT-ADMIN-[0-9]{14}-' THEN
            NEW.invoice_number:='FACT-ADMIN-'||to_char(clock_timestamp() AT TIME ZONE 'Europe/Paris','YYYYMMDDHH24MISS')
                ||'-'||left(replace(NEW.id::text,'-',''),8);
        END IF;
        NEW.issued_at:=NULL;
        NEW.issuance_source_reference:=NULL;
        NEW.issuance_snapshot:=NULL;
        RETURN NEW;
    END IF;
    SELECT * INTO STRICT v_counter FROM public.invoice_issuance_counter WHERE singleton FOR UPDATE;
    v_source:=coalesce(nullif(btrim(NEW.issuance_source_reference),''),
        CASE WHEN nullif(btrim(NEW.invoice_number),'') IS NOT NULL THEN 'legacy:'||btrim(NEW.invoice_number)
            ELSE 'invoice:'||NEW.id::text END);
    SELECT * INTO v_previous FROM public.invoices
    WHERE id=NEW.id OR (NEW.stripe_payment_intent_id IS NOT NULL AND stripe_payment_intent_id=NEW.stripe_payment_intent_id)
        OR issuance_source_reference=v_source OR invoice_number=NEW.invoice_number
    ORDER BY issued_at NULLS FIRST,id LIMIT 1;
    IF FOUND THEN
        IF NEW.amount IS DISTINCT FROM v_previous.amount OR lower(NEW.user_email) IS DISTINCT FROM lower(v_previous.user_email)
            OR NEW.forfait IS DISTINCT FROM v_previous.forfait OR NEW.payment_method IS DISTINCT FROM v_previous.payment_method
            OR (NEW.stripe_payment_intent_id IS NOT NULL
                AND NEW.stripe_payment_intent_id IS DISTINCT FROM v_previous.stripe_payment_intent_id) THEN
            RAISE EXCEPTION 'INVOICE_ISSUANCE_SOURCE_MISMATCH';
        END IF;
        RETURN NULL;
    END IF;
    IF NEW.amount IS NULL OR NEW.amount<0 OR NEW.amount*100<>trunc(NEW.amount*100) THEN
        RAISE EXCEPTION 'INVALID_INVOICE_ISSUANCE_AMOUNT';
    END IF;
    v_cash_cents:=(NEW.amount*100)::bigint;
    v_issued:=greatest(clock_timestamp(),v_counter.last_issued_at+interval '1 microsecond');
    IF NEW.payment_date IS NOT NULL AND NEW.payment_date>v_issued+interval '1 minute' THEN
        RAISE EXCEPTION 'INVOICE_PAYMENT_DATE_IN_FUTURE';
    END IF;
    UPDATE public.invoice_issuance_counter SET last_number=last_number+1,last_issued_at=v_issued
    WHERE singleton RETURNING * INTO v_counter;
    NEW.invoice_number:='FACT-'||to_char(v_issued AT TIME ZONE 'Europe/Paris','YYYY')||'-'
        ||lpad(v_counter.last_number::text,greatest(6,length(v_counter.last_number::text)),'0');
    NEW.issued_at:=v_issued;
    NEW.issuance_source_reference:=v_source;
    SELECT * INTO v_customer FROM public.users WHERE lower(email)=lower(NEW.user_email);
    v_student:=jsonb_strip_nulls(jsonb_build_object('name',NEW.student_name,'email',NEW.user_email,
        'phone',nullif(v_customer.telephone,''),'address',nullif(v_customer.adresse,''),
        'postal_code',nullif(v_customer.code_postal,''),'city',nullif(v_customer.ville,'')));
    v_extra:=coalesce(nullif(current_setting('breteuil.invoice_issuance_context',true),''),'{}')::jsonb;
    SELECT jsonb_build_object('pack_id',quote->>'new_pack','pack_label',quote->>'pack_label',
        'total_cents',quote->'total_cents','courses',quote->'courses','transmission',quote->>'transmission',
        'prior_paid_cents',quote->'prior_paid_cents'),nullif(btrim(payment_reference),'')
    INTO v_operation,v_reference FROM public.admin_pack_change_operations WHERE invoice_id=NEW.id;
    IF NEW.stripe_payment_intent_id IS NOT NULL THEN
        SELECT metadata||jsonb_build_object('installments_count',coalesce(to_jsonb(installments_count),metadata->'installments_count'),'installment_number',
            coalesce(metadata->'installment_number',CASE WHEN installments_count=2
                AND metadata->>'source' IN ('registration','pack_purchase') THEN '1'::jsonb END))
        INTO v_payment_metadata FROM public.payments WHERE stripe_payment_intent_id=NEW.stripe_payment_intent_id
            ORDER BY created_at,id LIMIT 1;
        SELECT jsonb_build_object('total_cents',plan.total_amount_cents,'count',plan.installment_count)
        INTO v_online_plan FROM public.installment_plans plan
        WHERE plan.initial_payment_intent_id=coalesce(v_payment_metadata->>'installment_plan_reference',NEW.stripe_payment_intent_id)
            AND lower(plan.user_email)=lower(NEW.user_email) AND plan.pack_id=NEW.forfait;
        IF v_payment_metadata->>'source'='pack_purchase' THEN
            SELECT * INTO v_order FROM public.pack_purchase_orders purchase
            WHERE purchase.id::text=v_payment_metadata->>'order_id' AND purchase.user_email=lower(NEW.user_email)
                AND purchase.pack_id=NEW.forfait;
            IF FOUND AND v_online_plan IS NULL THEN
                v_online_plan:=jsonb_build_object('total_cents',v_order.amount_cents,
                    'count',CASE WHEN v_order.payment_method='stripe_card_installment' THEN 2 ELSE 1 END);
            END IF;
        END IF;
    END IF;
    IF coalesce(v_extra->>'installment_number',v_payment_metadata->>'installment_number') ~ '^[1-9][0-9]*$' THEN
        v_installment:=jsonb_build_object('number',coalesce(v_extra->>'installment_number',v_payment_metadata->>'installment_number')::integer,
            'count',coalesce(v_extra->'installments_count',v_online_plan->'count',v_payment_metadata->'installments_count'),
            'total_cents',coalesce(v_extra->'installment_plan_total_cents',v_online_plan->'total_cents'));
    END IF;
    IF v_extra->>'installment_number'='2' THEN
        SELECT jsonb_build_array(jsonb_build_object('id',first_invoice.id,'invoice_number',first_invoice.invoice_number,
            'amount_cents',(first_invoice.amount*100)::bigint,'issued_at',first_invoice.issued_at,'payment_date',first_invoice.payment_date))
        INTO v_advances FROM public.agency_cash_installments plan
        JOIN public.invoices first_invoice ON first_invoice.id=plan.first_invoice_id
        WHERE plan.id=(v_extra->>'plan_id')::uuid AND lower(first_invoice.user_email)=lower(NEW.user_email)
            AND first_invoice.payment_method=NEW.payment_method AND first_invoice.amount*100=plan.first_amount_cents;
    END IF;
    v_pending:=NEW.payment_method='admin' AND NEW.admin_operation_id IS NULL;
    v_description:=regexp_replace(NEW.description,
        ' - (nouveau pack, activation en attente.*|nouveau contrat actif|échéance 1/2, nouveau contrat actif)$','','i');
    -- Credit offsets retain their explicit amounts. Their tax history cannot
    -- be reconstructed from the cash balance alone.
    v_known_vat:=coalesce(NEW.driving_credit_used_cents,0)=0 AND NEW.driving_credit_order_id IS NULL
        AND (NEW.forfait='heures-conduite' OR NEW.forfait ~ '^tarif-(chill|premium|accelere|express|aac|supervisee|second-chance)(-auto|-accelere)*-[0-9]+$');
    v_taxable_cents:=v_cash_cents;
    IF v_known_vat THEN
        v_ht_cents:=round(v_taxable_cents/1.2)::bigint;
        v_vat_cents:=v_taxable_cents-v_ht_cents;
    END IF;
    v_snapshot:=jsonb_build_object(
        'version',1,'invoice_number',NEW.invoice_number,'issued_at',NEW.issued_at,
        'payment_date',NEW.payment_date,'currency','EUR','amount_cents',v_cash_cents,
        'payment_method',NEW.payment_method,'payment_evidence_required',v_pending,
        'invoice_kind',coalesce(NEW.invoice_kind,v_extra->>'invoice_kind',CASE WHEN v_order.id IS NOT NULL THEN 'pack_renewal' END),'description',v_description,
        'forfait',NEW.forfait,'hours_purchased',NEW.hours_purchased,
        'lesson_unit_minutes',CASE WHEN v_extra ? 'lesson_unit_minutes' THEN (v_extra->>'lesson_unit_minutes')::integer ELSE NEW.lesson_unit_minutes END,
        'student',v_student,
        'issuer',jsonb_build_object('legal_name','AUTO ECOLE BRETEUIL','legal_form','SARL',
            'capital_euros','7 622,45','siren','398665596','siret','39866559600027','rcs','Marseille',
            'address','1A rue Édouard Delanglade','postal_code','13006','city','Marseille',
            'vat_number','FR89398665596','approval_number','E1501300290',
            'phone','04 91 53 36 98','email','breteuilautoecole@gmail.com'),
        'pack_total_cents',coalesce(NEW.pack_total_cents,(v_extra->>'installment_plan_total_cents')::integer,v_order.amount_cents,(v_online_plan->>'total_cents')::integer),
        'pack_total_courses',coalesce(NEW.pack_total_courses,(v_extra->>'courses')::integer,v_order.courses),
        'prior_paid_cents',NEW.prior_paid_cents,'credit_issued_cents',NEW.credit_issued_cents,
        'driving_credit_used_cents',NEW.driving_credit_used_cents,'driving_credit_total_cents',NEW.driving_credit_total_cents,
        'driving_credit_order_id',NEW.driving_credit_order_id,
        'contract_review_required',CASE WHEN v_extra ? 'contract_review_required' THEN (v_extra->>'contract_review_required')::boolean ELSE NEW.contract_review_required END,
        'stripe_payment_intent_id',NEW.stripe_payment_intent_id,
        'payment_reference',coalesce(v_extra->>'payment_reference',NEW.stripe_payment_intent_id,v_reference),
        'installment_number',coalesce(v_extra->'installment_number',v_payment_metadata->'installment_number'),
        'installments_count',coalesce(v_extra->'installments_count',v_online_plan->'count',v_payment_metadata->'installments_count'),
        'installment_plan_total_cents',coalesce(v_extra->'installment_plan_total_cents',v_online_plan->'total_cents'),
        'installment',v_installment,'advance_invoices',v_advances,
        'acquisition_snapshot',v_operation,
        'vat_rate_bps',CASE WHEN v_known_vat THEN 2000 END,
        'subtotal_ht_cents',v_ht_cents,'vat_amount_cents',v_vat_cents,
        'invoice_items',jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
            'description',v_description,'quantity',1,'total_ttc_cents',v_cash_cents,
            'unit_price_ht_cents',v_ht_cents,'total_ht_cents',v_ht_cents,
            'vat_rate_bps',CASE WHEN v_known_vat THEN 2000 END,'vat_cents',v_vat_cents))));
    NEW.issuance_snapshot:=v_snapshot;
    RETURN NEW;
END;
$issue$;

CREATE OR REPLACE FUNCTION public.guard_issued_invoice()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $guard$
BEGIN
    IF TG_OP='UPDATE' AND NEW.invoice_number IS DISTINCT FROM OLD.invoice_number THEN
        RAISE EXCEPTION 'ISSUED_INVOICE_IMMUTABLE';
    END IF;
    IF OLD.issuance_snapshot IS NULL THEN
        IF TG_OP='UPDATE' AND (NEW.issued_at IS NOT NULL OR NEW.issuance_snapshot IS NOT NULL
            OR NEW.issuance_source_reference IS NOT NULL) THEN
            RAISE EXCEPTION 'HISTORICAL_INVOICE_REISSUE_REQUIRED';
        END IF;
        RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
    END IF;
    IF TG_OP='DELETE' THEN RAISE EXCEPTION 'ISSUED_INVOICE_DELETION_FORBIDDEN'; END IF;
    IF (NEW.invoice_number,NEW.amount,NEW.payment_date,NEW.issued_at,NEW.issuance_source_reference,NEW.issuance_snapshot)
        IS DISTINCT FROM
        (OLD.invoice_number,OLD.amount,OLD.payment_date,OLD.issued_at,OLD.issuance_source_reference,OLD.issuance_snapshot) THEN
        RAISE EXCEPTION 'ISSUED_INVOICE_IMMUTABLE';
    END IF;
    RETURN NEW;
END;
$guard$;

CREATE OR REPLACE FUNCTION public.align_payment_invoice_number()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $align$
DECLARE v_invoice public.invoices%ROWTYPE;
BEGIN
    IF nullif(NEW.metadata->>'invoice_id','') IS NULL OR (NEW.metadata->>'invoice_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RETURN NEW;
    END IF;
    SELECT * INTO v_invoice FROM public.invoices WHERE id=(NEW.metadata->>'invoice_id')::uuid AND issuance_snapshot IS NOT NULL;
    IF FOUND THEN NEW.metadata:=NEW.metadata||jsonb_build_object('invoice_number',v_invoice.invoice_number); END IF;
    RETURN NEW;
END;
$align$;

DROP TRIGGER IF EXISTS issue_invoice_chronologically ON public.invoices;
CREATE TRIGGER issue_invoice_chronologically BEFORE INSERT ON public.invoices
FOR EACH ROW EXECUTE FUNCTION public.issue_invoice_chronologically();
DROP TRIGGER IF EXISTS guard_issued_invoice ON public.invoices;
CREATE TRIGGER guard_issued_invoice BEFORE UPDATE OR DELETE ON public.invoices
FOR EACH ROW EXECUTE FUNCTION public.guard_issued_invoice();
DROP TRIGGER IF EXISTS align_payment_invoice_number ON public.payments;
CREATE TRIGGER align_payment_invoice_number BEFORE INSERT OR UPDATE OF metadata ON public.payments
FOR EACH ROW EXECUTE FUNCTION public.align_payment_invoice_number();

REVOKE ALL ON FUNCTION public.issue_invoice_chronologically(),public.guard_issued_invoice(),public.align_payment_invoice_number()
FROM PUBLIC,anon,authenticated,service_role;

-- Receipt writers know the full installment plan before its storage row exists.
-- Keep this context local to that invocation and restore the caller's context.
DO $receipt_context$
DECLARE signature text; source text; definition text; revised text; context_sql text;
BEGIN
    FOREACH signature IN ARRAY ARRAY[
        'public.record_agency_cash_installment_receipt(uuid,integer,text,text,text,text,text,integer,integer,integer,date)',
        'public.record_agency_cash_installment_receipt(uuid,integer,text,text,text,text,text,integer,integer,integer,date,text,text)'
    ] LOOP
        IF to_regprocedure(signature) IS NULL THEN CONTINUE; END IF;
        SELECT prosrc,pg_get_functiondef(oid) INTO source,definition FROM pg_proc WHERE oid=to_regprocedure(signature);
        source:=replace(source,chr(13)||chr(10),chr(10));
        IF strpos(source,'-- INVOICE_ISSUANCE_RECEIPT_CONTEXT')>0 THEN CONTINUE; END IF;
        IF strpos(source,E'\nBEGIN\n')=0 OR strpos(source,E'\nDECLARE\n')=0
            OR strpos(source,$anchor$RETURN jsonb_build_object('invoice',$anchor$)=0 THEN
            RAISE EXCEPTION 'INVOICE_RECEIPT_CONTEXT_BASELINE_REQUIRED: %',signature;
        END IF;
        context_sql:=E'\nBEGIN\n    -- INVOICE_ISSUANCE_RECEIPT_CONTEXT\n'
            ||'    PERFORM set_config(''breteuil.invoice_issuance_context'',jsonb_build_object('
            ||'''plan_id'',p_plan_id,''installment_number'',p_number,''installments_count'',2,''installment_plan_total_cents'',p_total_cents,''courses'',p_courses'
            ||CASE WHEN strpos(signature,',date,text,text)')>0 THEN ',''payment_reference'',p_receipt_reference' ELSE '' END||')::text,true);'||E'\n';
        revised:=replace(source,E'\nDECLARE\n',E'\nDECLARE\n    v_previous_issuance_context text:=coalesce(current_setting(''breteuil.invoice_issuance_context'',true),'''');\n');
        revised:=replace(revised,E'\nBEGIN\n',context_sql);
        revised:=replace(revised,$anchor$RETURN jsonb_build_object('invoice',$anchor$,
            $restore$PERFORM set_config('breteuil.invoice_issuance_context',v_previous_issuance_context,true);
    RETURN jsonb_build_object('invoice',$restore$);
        EXECUTE replace(replace(definition,chr(13)||chr(10),chr(10)),source,revised);
    END LOOP;
END;
$receipt_context$;

DO $other_receipt_context$
DECLARE item record; source text; definition text; revised text;
BEGIN
    FOR item IN SELECT * FROM (VALUES
        ('public.confirm_admin_pack_payment_receipt(uuid,date,text,text)',
            'INSERT INTO public.invoices(id, invoice_number',
            'INSERT INTO public.payments(id, amount_eur',
            $context$jsonb_build_object('payment_reference',v_reference)$context$),
        ('public.process_contract_review(uuid,text,text,jsonb,boolean)',
            'INSERT INTO public.invoices(invoice_number,user_email,student_name,amount,payment_method,',
            'INSERT INTO public.payments(amount_eur,currency,pack_id,pack_label,customer_email,user_email,amount,',
            $context$jsonb_build_object('payment_reference',receipt_reference,'installment_number',stage,
                'installments_count',jsonb_array_length(stages),'installment_plan_total_cents',total,'invoice_kind','contract_installment')$context$)
    ) AS contexts(signature,invoice_anchor,payment_anchor,context_expression) LOOP
        IF to_regprocedure(item.signature) IS NULL THEN CONTINUE; END IF;
        SELECT prosrc,pg_get_functiondef(oid) INTO source,definition FROM pg_proc WHERE oid=to_regprocedure(item.signature);
        source:=replace(source,chr(13)||chr(10),chr(10));
        IF strpos(source,'-- INVOICE_ISSUANCE_OTHER_RECEIPT_CONTEXT')>0 THEN CONTINUE; END IF;
        IF strpos(source,E'\nDECLARE\n')=0
            OR length(source)-length(replace(source,item.invoice_anchor,''))<>length(item.invoice_anchor)
            OR length(source)-length(replace(source,item.payment_anchor,''))<>length(item.payment_anchor) THEN
            RAISE EXCEPTION 'INVOICE_RECEIPT_CONTEXT_BASELINE_REQUIRED: %',item.signature;
        END IF;
        revised:=replace(source,E'\nDECLARE\n',E'\nDECLARE\n    -- INVOICE_ISSUANCE_OTHER_RECEIPT_CONTEXT\n'
            ||E'    v_previous_issuance_context text:=coalesce(current_setting(''breteuil.invoice_issuance_context'',true),'''');\n');
        revised:=replace(revised,item.invoice_anchor,
            'PERFORM set_config(''breteuil.invoice_issuance_context'','||item.context_expression||E'::text,true);\n            '||item.invoice_anchor);
        revised:=replace(revised,item.payment_anchor,
            E'PERFORM set_config(''breteuil.invoice_issuance_context'',v_previous_issuance_context,true);\n            '||item.payment_anchor);
        EXECUTE replace(replace(definition,chr(13)||chr(10),chr(10)),source,revised);
    END LOOP;
END;
$other_receipt_context$;

DO $topup_context$
DECLARE source text; definition text; revised text;
    declaration_anchor text:='DECLARE u users%ROWTYPE;';
    receipt_anchor text:='result:=record_successful_payment(';
    payment_anchor text:='UPDATE payments SET lesson_unit_minutes=minutes,metadata=';
BEGIN
    IF to_regprocedure('public.record_contract_topup(jsonb)') IS NULL THEN RETURN; END IF;
    SELECT prosrc,pg_get_functiondef(oid) INTO source,definition FROM pg_proc
    WHERE oid='public.record_contract_topup(jsonb)'::regprocedure;
    source:=replace(source,chr(13)||chr(10),chr(10));
    IF strpos(source,'-- INVOICE_ISSUANCE_TOPUP_CONTEXT')>0 THEN RETURN; END IF;
    IF length(source)-length(replace(source,declaration_anchor,''))<>length(declaration_anchor)
        OR length(source)-length(replace(source,receipt_anchor,''))<>length(receipt_anchor)
        OR length(source)-length(replace(source,payment_anchor,''))<>length(payment_anchor) THEN
        RAISE EXCEPTION 'INVOICE_TOPUP_CONTEXT_BASELINE_REQUIRED';
    END IF;
    revised:=replace(source,declaration_anchor,E'DECLARE\n -- INVOICE_ISSUANCE_TOPUP_CONTEXT\n'
        ||E' v_previous_issuance_context text:=coalesce(current_setting(''breteuil.invoice_issuance_context'',true),'''');\n u users%ROWTYPE;');
    revised:=replace(revised,receipt_anchor,
        'PERFORM set_config(''breteuil.invoice_issuance_context'',jsonb_build_object(''lesson_unit_minutes'',minutes,''contract_review_required'',review)::text,true);'
        ||E'\n '||receipt_anchor);
    revised:=replace(revised,payment_anchor,
        E'PERFORM set_config(''breteuil.invoice_issuance_context'',v_previous_issuance_context,true);\n '||payment_anchor);
    EXECUTE replace(replace(definition,chr(13)||chr(10),chr(10)),source,revised);
END;
$topup_context$;
NOTIFY pgrst,'reload schema';
COMMIT;
