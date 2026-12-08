BEGIN;
SET LOCAL lock_timeout='5s';

-- Receivables issued to the actual organization buyer stay outside pupil
-- receipts, payment analytics and pupil-account entitlements. Their numbering
-- nevertheless uses the same transactional counter as all other invoices.
CREATE TABLE public.organization_invoices (
    id uuid PRIMARY KEY,
    quote_request_id uuid NOT NULL UNIQUE REFERENCES public.partner_quote_requests(id),
    organization_id uuid NOT NULL REFERENCES public.partner_organizations(id),
    candidate_id uuid NOT NULL REFERENCES public.partner_candidates(id),
    invoice_number text NOT NULL UNIQUE,
    issued_at timestamptz NOT NULL,
    request_fingerprint text NOT NULL CHECK(request_fingerprint ~ '^[a-f0-9]{64}$'),
    approved_quote_hash text NOT NULL,
    approved_quote_revision integer NOT NULL,
    total_ttc_cents bigint NOT NULL CHECK(total_ttc_cents>0),
    collected_cents bigint NOT NULL DEFAULT 0 CHECK(collected_cents=0),
    payment_status text NOT NULL DEFAULT 'unpaid' CHECK(payment_status='unpaid'),
    accepted_on date NOT NULL,
    acceptance_reference text NOT NULL CHECK(length(acceptance_reference) BETWEEN 8 AND 500),
    purchase_order_number text,
    service_date date NOT NULL,
    due_date date NOT NULL,
    billing_client jsonb NOT NULL,
    issuance_snapshot jsonb NOT NULL,
    created_by text NOT NULL
);
CREATE INDEX organization_invoices_candidate ON public.organization_invoices(organization_id,candidate_id,issued_at DESC);
ALTER TABLE public.organization_invoices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.organization_invoices FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.organization_invoices TO service_role;

CREATE FUNCTION public.guard_organization_invoice()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $guard$
BEGIN
    RAISE EXCEPTION 'ISSUED_INVOICE_IMMUTABLE';
END;
$guard$;
CREATE TRIGGER guard_organization_invoice BEFORE UPDATE OR DELETE ON public.organization_invoices
FOR EACH ROW EXECUTE FUNCTION public.guard_organization_invoice();
REVOKE ALL ON FUNCTION public.guard_organization_invoice() FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.issue_organization_invoice(p_quote_request_id uuid,p_request_id uuid,p_details jsonb,p_actor text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $issue$
DECLARE
    q public.partner_quote_requests%ROWTYPE;
    c public.partner_candidates%ROWTYPE;
    v_old public.organization_invoices%ROWTYPE;
    v_invoice public.organization_invoices%ROWTYPE;
    v_counter public.invoice_issuance_counter%ROWTYPE;
    v_quote jsonb;
    v_buyer jsonb;
    v_fingerprint text;
    v_issued timestamptz;
    v_today date:=(clock_timestamp() AT TIME ZONE 'Europe/Paris')::date;
    v_accepted date;
    v_service date;
    v_due date;
    v_total bigint;
    v_ht bigint;
    v_vat bigint;
    v_reference text;
    v_po text;
    v_number text;
    v_description text;
    v_snapshot jsonb;
BEGIN
    IF p_quote_request_id IS NULL OR p_request_id IS NULL OR jsonb_typeof(p_details) IS DISTINCT FROM 'object'
        OR nullif(btrim(p_actor),'') IS NULL THEN RAISE EXCEPTION 'INVALID_ORGANIZATION_INVOICE'; END IF;
    -- Same lock as issue_invoice_chronologically. Take it before source locks
    -- so retries and simultaneous pupil/organization emissions cannot skip a
    -- number or allocate a duplicate. All failures roll back its update.
    SELECT * INTO STRICT v_counter FROM public.invoice_issuance_counter WHERE singleton FOR UPDATE;
    SELECT * INTO q FROM public.partner_quote_requests WHERE id=p_quote_request_id FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'ORGANIZATION_QUOTE_NOT_FOUND'; END IF;
    v_quote:=q.approved_quote;
    IF q.status<>'approved' OR v_quote->>'documentVersion'<>'2026-12-03-approved-quote-v1'
        OR v_quote->'buyer'->>'type' IS DISTINCT FROM 'organization'
        OR nullif(q.approval_hash,'') IS NULL THEN RAISE EXCEPTION 'ORGANIZATION_QUOTE_NOT_APPROVED'; END IF;
    SELECT * INTO c FROM public.partner_candidates WHERE id=q.candidate_id AND organization_id=q.organization_id FOR SHARE;
    IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.partner_quotes source WHERE source.id=q.source_quote_id
        AND source.organization_id=q.organization_id AND source.candidate_id=q.candidate_id)
        THEN RAISE EXCEPTION 'ORGANIZATION_QUOTE_SOURCE_MISMATCH'; END IF;
    v_fingerprint:=encode(sha256(convert_to(jsonb_build_object('quote_id',q.id,'approval_hash',q.approval_hash,
        'details',p_details)::text,'UTF8')),'hex');
    SELECT * INTO v_old FROM public.organization_invoices WHERE id=p_request_id OR quote_request_id=q.id LIMIT 1;
    IF FOUND THEN
        IF v_old.quote_request_id<>q.id OR v_old.request_fingerprint<>v_fingerprint THEN
            RAISE EXCEPTION 'ORGANIZATION_INVOICE_ALREADY_ISSUED';
        END IF;
        RETURN jsonb_build_object('ok',true,'duplicate',true,'invoice',to_jsonb(v_old));
    END IF;
    IF EXISTS(SELECT 1 FROM public.invoices WHERE id=p_request_id) THEN RAISE EXCEPTION 'ORGANIZATION_INVOICE_REQUEST_CONFLICT'; END IF;
    v_buyer:=p_details->'billing_client';
    IF jsonb_typeof(v_buyer) IS DISTINCT FROM 'object' OR v_buyer->>'type' IS DISTINCT FROM 'business'
        OR length(coalesce(v_buyer->>'name','')) NOT BETWEEN 2 AND 180
        OR length(coalesce(v_buyer->>'address','')) NOT BETWEEN 6 AND 500
        OR length(coalesce(v_buyer->>'postal_code',''))>12
        OR length(coalesce(v_buyer->>'city',''))>180
        OR lower(regexp_replace(btrim(v_buyer->>'name'),'\s+',' ','g'))
            IS DISTINCT FROM lower(regexp_replace(btrim(v_quote->'buyer'->>'name'),'\s+',' ','g'))
        OR lower(regexp_replace(btrim(v_buyer->>'address'),'\s+',' ','g'))
            IS DISTINCT FROM lower(regexp_replace(btrim(v_quote->'buyer'->>'address'),'\s+',' ','g'))
        OR (nullif(v_buyer->>'siren','') IS NOT NULL AND v_buyer->>'siren' !~ '^[0-9]{9}$')
        OR (nullif(v_quote->'buyer'->>'siren','') IS NOT NULL AND regexp_replace(v_quote->'buyer'->>'siren','\s','','g')
            IS DISTINCT FROM v_buyer->>'siren')
        OR (nullif(v_quote->'buyer'->>'vat_number','') IS NOT NULL AND upper(v_quote->'buyer'->>'vat_number')
            IS DISTINCT FROM upper(v_buyer->>'vat_number'))
        THEN RAISE EXCEPTION 'ORGANIZATION_INVOICE_BUYER_MISMATCH'; END IF;
    BEGIN
        v_accepted:=(p_details->>'accepted_on')::date;
        v_service:=(p_details->>'service_date')::date;
        v_due:=(p_details->>'due_date')::date;
        v_total:=(v_quote->>'amountCents')::bigint;
        v_ht:=(v_quote->'pricing'->>'subtotal_ht_cents')::bigint;
        v_vat:=(v_quote->'pricing'->>'vat_cents')::bigint;
    EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN
        RAISE EXCEPTION 'INVALID_ORGANIZATION_INVOICE';
    END;
    v_reference:=nullif(btrim(p_details->>'acceptance_reference'),'');
    v_po:=nullif(btrim(p_details->>'purchase_order_number'),'');
    IF v_accepted IS NULL OR v_service IS NULL OR v_due IS NULL OR v_accepted>v_today
        OR nullif(v_quote->>'createdAt','') IS NULL OR nullif(v_quote->>'validUntil','') IS NULL
        OR v_accepted<((v_quote->>'createdAt')::timestamptz AT TIME ZONE 'Europe/Paris')::date
        OR v_accepted>(v_quote->>'validUntil')::date OR v_due<v_today OR v_service<v_accepted OR v_service>v_today
        OR length(coalesce(v_reference,'')) NOT BETWEEN 8 AND 500
        OR length(coalesce(v_po,''))>100
        OR length(coalesce(p_details->>'payment_terms','')) NOT BETWEEN 3 AND 1000
        OR length(coalesce(p_details->>'discount_terms','')) NOT BETWEEN 3 AND 500
        OR length(coalesce(p_details->>'late_payment_terms','')) NOT BETWEEN 3 AND 1000
        THEN RAISE EXCEPTION 'INVALID_ORGANIZATION_INVOICE_TERMS'; END IF;
    IF v_total IS NULL OR v_total NOT BETWEEN 1 AND 100000000 OR v_ht IS NULL OR v_ht<0 OR v_vat IS NULL OR v_vat<0
        OR v_ht+v_vat<>v_total OR (v_quote->'pricing'->>'total_cents')::bigint IS DISTINCT FROM v_total
        OR v_quote->'pricing'->>'vat_rate' IS DISTINCT FROM '20'
        OR jsonb_typeof(v_quote->'packDetails'->'included') IS DISTINCT FROM 'array'
        OR jsonb_array_length(v_quote->'packDetails'->'included')=0
        THEN RAISE EXCEPTION 'INVALID_ORGANIZATION_QUOTE_TOTAL'; END IF;
    -- Only shared, explicit evidence identifies the same service. Similar
    -- pupil names or equal amounts cannot prove a duplicate transaction.
    IF EXISTS(SELECT 1 FROM public.invoices i WHERE
        i.issuance_snapshot->>'quote_request_id'=q.id::text
        OR i.issuance_snapshot->>'approved_quote_reference'=q.approved_reference
        OR (lower(i.user_email)=lower(v_quote->>'email') AND
            (i.issuance_snapshot->>'acceptance_reference'=v_reference
            OR i.issuance_snapshot->>'payment_reference'=v_reference OR i.stripe_payment_intent_id=v_reference
            OR i.invoice_number=v_reference
            OR (v_po IS NOT NULL AND i.issuance_snapshot->>'purchase_order_number'=v_po))))
        OR EXISTS(SELECT 1 FROM public.organization_invoices other WHERE other.organization_id=q.organization_id
            AND other.candidate_id=q.candidate_id AND (other.acceptance_reference=v_reference
                OR (v_po IS NOT NULL AND other.purchase_order_number=v_po)))
        THEN RAISE EXCEPTION 'ORGANIZATION_INVOICE_SOURCE_REQUIRES_REVIEW'; END IF;
    v_issued:=greatest(clock_timestamp(),v_counter.last_issued_at+interval '1 microsecond');
    UPDATE public.invoice_issuance_counter SET last_number=last_number+1,last_issued_at=v_issued
    WHERE singleton RETURNING * INTO v_counter;
    v_number:='FACT-'||to_char(v_issued AT TIME ZONE 'Europe/Paris','YYYY')||'-'
        ||lpad(v_counter.last_number::text,greatest(6,length(v_counter.last_number::text)),'0');
    v_description:=coalesce(nullif(v_quote->>'offerName',''),nullif(v_quote->>'packId',''),'Formation à la conduite');
    v_snapshot:=jsonb_build_object('version',1,'invoice_number',v_number,'issued_at',v_issued,
        'currency','EUR','amount_cents',v_total,'total_ttc_cents',v_total,'collected_cents',0,
        'remaining_due_cents',v_total,'payment_status','unpaid','payment_date',NULL,
        'invoice_kind','organization_invoice','payment_method',NULL,'payment_evidence_required',false,
        'billing_client',v_buyer,'student',jsonb_build_object('name',concat_ws(' ',v_quote->>'prenom',v_quote->>'nom'),'email',v_quote->>'email'),
        'issuer',jsonb_build_object('legal_name','AUTO ECOLE BRETEUIL','legal_form','SARL',
            'capital_euros','7 622,45','siren','398665596','siret','39866559600027','rcs','Marseille',
            'address','1A rue Édouard Delanglade','postal_code','13006','city','Marseille',
            'vat_number','FR89398665596','approval_number','E1501300290',
            'phone','04 91 53 36 98','email','breteuilautoecole@gmail.com'),
        'description',v_description,'forfait',v_quote->>'packId','hours_purchased',v_quote->'hours','lesson_unit_minutes',45,
        'pack_inclusions',v_quote->'packDetails'->'included','pack_exclusions',v_quote->'packDetails'->'notIncluded',
        'service_conditions',v_quote->'packDetails'->'conditions','vat_rate_bps',2000,'subtotal_ht_cents',v_ht,'vat_amount_cents',v_vat,
        'invoice_items',jsonb_build_array(jsonb_build_object('description',v_description,'quantity',1,'unit_price_ht_cents',v_ht,
            'total_ht_cents',v_ht,'vat_cents',v_vat,'vat_rate_bps',2000,'total_ttc_cents',v_total)),
        'quote_request_id',q.id,'approved_quote_reference',q.approved_reference,'approved_quote_hash',q.approval_hash,
        'accepted_on',v_accepted,'acceptance_reference',v_reference,'purchase_order_number',v_po,
        'service_date',v_service,'due_date',v_due,'payment_terms',p_details->>'payment_terms',
        'discount_terms',p_details->>'discount_terms','late_payment_terms',p_details->>'late_payment_terms');
    INSERT INTO public.organization_invoices(id,quote_request_id,organization_id,candidate_id,invoice_number,issued_at,
        request_fingerprint,approved_quote_hash,approved_quote_revision,total_ttc_cents,accepted_on,acceptance_reference,
        purchase_order_number,service_date,due_date,billing_client,issuance_snapshot,created_by)
    VALUES(p_request_id,q.id,q.organization_id,q.candidate_id,v_number,v_issued,v_fingerprint,q.approval_hash,q.revision,
        v_total,v_accepted,v_reference,v_po,v_service,v_due,v_buyer,v_snapshot,p_actor) RETURNING * INTO v_invoice;
    RETURN jsonb_build_object('ok',true,'duplicate',false,'invoice',to_jsonb(v_invoice));
END;
$issue$;
REVOKE ALL ON FUNCTION public.issue_organization_invoice(uuid,uuid,jsonb,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.issue_organization_invoice(uuid,uuid,jsonb,text) TO service_role;

-- Keep the existing archive API and bytes unchanged. The logical invoice ID
-- can now belong to exactly one issued pupil OR organization document.
ALTER TABLE public.invoice_issued_documents ADD COLUMN student_invoice_id uuid REFERENCES public.invoices(id),
    ADD COLUMN organization_invoice_id uuid REFERENCES public.organization_invoices(id);
UPDATE public.invoice_issued_documents SET student_invoice_id=invoice_id;
ALTER TABLE public.invoice_issued_documents DROP CONSTRAINT invoice_issued_documents_invoice_id_fkey,
    ADD CONSTRAINT invoice_issued_documents_one_source CHECK(
        (student_invoice_id IS NOT NULL AND student_invoice_id=invoice_id AND organization_invoice_id IS NULL)
        OR (organization_invoice_id IS NOT NULL AND organization_invoice_id=invoice_id AND student_invoice_id IS NULL));

CREATE OR REPLACE FUNCTION public.store_issued_invoice_document(p_invoice_id uuid,p_pdf_base64 text,p_pdf_sha256 text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $store$
DECLARE v_document public.invoice_issued_documents%ROWTYPE; v_pdf bytea; v_student uuid; v_organization uuid;
BEGIN
    IF p_pdf_base64 IS NULL OR octet_length(p_pdf_base64) NOT BETWEEN 8 AND 4000000
        OR p_pdf_sha256 IS NULL OR p_pdf_sha256 !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'INVALID_ISSUED_INVOICE_DOCUMENT'; END IF;
    v_pdf:=decode(p_pdf_base64,'base64');
    IF substring(v_pdf FROM 1 FOR 5)<>decode('255044462d','hex')
        OR encode(sha256(v_pdf),'hex') IS DISTINCT FROM p_pdf_sha256 THEN RAISE EXCEPTION 'INVALID_ISSUED_INVOICE_DOCUMENT'; END IF;
    SELECT id INTO v_student FROM public.invoices WHERE id=p_invoice_id AND issuance_snapshot->>'version'='1' FOR SHARE;
    IF v_student IS NULL THEN
        SELECT id INTO v_organization FROM public.organization_invoices WHERE id=p_invoice_id AND issuance_snapshot->>'version'='1' FOR SHARE;
    END IF;
    IF v_student IS NULL AND v_organization IS NULL THEN RAISE EXCEPTION 'ISSUED_INVOICE_NOT_FOUND'; END IF;
    INSERT INTO public.invoice_issued_documents(invoice_id,student_invoice_id,organization_invoice_id,pdf_base64,pdf_sha256)
    VALUES(p_invoice_id,v_student,v_organization,p_pdf_base64,p_pdf_sha256) ON CONFLICT(invoice_id) DO NOTHING;
    SELECT * INTO STRICT v_document FROM public.invoice_issued_documents WHERE invoice_id=p_invoice_id;
    RETURN jsonb_build_object('pdf_base64',v_document.pdf_base64,'pdf_sha256',v_document.pdf_sha256);
END;
$store$;
REVOKE ALL ON FUNCTION public.store_issued_invoice_document(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.store_issued_invoice_document(uuid,text,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
