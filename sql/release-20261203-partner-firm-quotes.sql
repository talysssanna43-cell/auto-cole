-- Local preparation only. Additive migration; no existing quote is changed.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE public.partner_quote_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 source_quote_id uuid NOT NULL UNIQUE REFERENCES public.partner_quotes(id),
 organization_id uuid NOT NULL REFERENCES public.partner_organizations(id),
 candidate_id uuid NOT NULL REFERENCES public.partner_candidates(id),
 status text NOT NULL DEFAULT 'requested' CHECK(status IN ('requested','approved','declined')),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 requested_at timestamptz NOT NULL DEFAULT now(), requested_by text NOT NULL,
 reviewed_at timestamptz, reviewed_by text, review_note text,
 approved_quote jsonb, approved_reference text UNIQUE, approval_hash text,
 CHECK ((status='requested' AND reviewed_at IS NULL AND reviewed_by IS NULL AND approved_quote IS NULL AND approval_hash IS NULL)
     OR (status='approved' AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL AND approved_quote IS NOT NULL AND approved_reference IS NOT NULL AND approval_hash IS NOT NULL)
     OR (status='declined' AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL AND approved_quote IS NULL AND approved_reference IS NULL AND approval_hash IS NOT NULL))
);
CREATE INDEX partner_quote_requests_pending_idx ON public.partner_quote_requests(status,requested_at);
CREATE INDEX partner_quote_requests_org_idx ON public.partner_quote_requests(organization_id,requested_at);
ALTER TABLE public.partner_quote_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.partner_quote_requests FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.partner_quote_requests TO service_role;

CREATE FUNCTION public.request_partner_quote_review(p_quote_id uuid,p_organization_id uuid,p_actor text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE q public.partner_quotes%ROWTYPE; r public.partner_quote_requests%ROWTYPE;
BEGIN
 IF p_actor IS NULL OR length(trim(p_actor))<3 OR length(p_actor)>254 THEN RAISE EXCEPTION 'INVALID_QUOTE_REQUEST'; END IF;
 SELECT * INTO q FROM public.partner_quotes WHERE id=p_quote_id AND organization_id=p_organization_id FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'QUOTE_NOT_FOUND'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.partner_organizations WHERE id=p_organization_id AND is_active)
    OR NOT EXISTS(SELECT 1 FROM public.partner_candidates WHERE id=q.candidate_id AND organization_id=p_organization_id) THEN
  RAISE EXCEPTION 'QUOTE_ORGANIZATION_MISMATCH';
 END IF;
 INSERT INTO public.partner_quote_requests(source_quote_id,organization_id,candidate_id,requested_by)
 VALUES(q.id,q.organization_id,q.candidate_id,lower(trim(p_actor))) ON CONFLICT(source_quote_id) DO NOTHING;
 SELECT * INTO STRICT r FROM public.partner_quote_requests WHERE source_quote_id=q.id AND organization_id=p_organization_id;
 RETURN to_jsonb(r);
END $$;

CREATE FUNCTION public.review_partner_quote_request(p_request_id uuid,p_actor text,p_expected_revision integer,p_action text,p_review jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r public.partner_quote_requests%ROWTYPE; q jsonb; fingerprint text; comparable jsonb;
BEGIN
 IF p_actor IS NULL OR length(trim(p_actor))<3 OR length(p_actor)>254 OR p_action NOT IN ('approved','declined')
    OR p_action IS NULL OR p_review IS NULL OR jsonb_typeof(p_review)<>'object' THEN RAISE EXCEPTION 'INVALID_QUOTE_REVIEW'; END IF;
 SELECT * INTO r FROM public.partner_quote_requests WHERE id=p_request_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'QUOTE_REQUEST_NOT_FOUND'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.partner_quotes source JOIN public.partner_candidates candidate ON candidate.id=source.candidate_id
  WHERE source.id=r.source_quote_id AND source.organization_id=r.organization_id AND candidate.organization_id=r.organization_id AND candidate.id=r.candidate_id) THEN
  RAISE EXCEPTION 'QUOTE_ORGANIZATION_MISMATCH';
 END IF;
 comparable:=p_review #- '{approved_quote,createdAt}';
 fingerprint:=encode(sha256(convert_to(comparable::text,'UTF8')),'hex');
 IF r.status<>'requested' THEN
  IF r.status=p_action AND r.approval_hash=fingerprint THEN RETURN to_jsonb(r); END IF;
  RAISE EXCEPTION 'QUOTE_ALREADY_REVIEWED';
 END IF;
 IF p_expected_revision IS NULL OR p_expected_revision<>r.revision THEN RAISE EXCEPTION 'QUOTE_REVISION_CHANGED'; END IF;
 IF length(coalesce(p_review->>'review_note',''))>2000 THEN RAISE EXCEPTION 'INVALID_QUOTE_REVIEW'; END IF;
 IF p_action='approved' THEN
  q:=p_review->'approved_quote';
  IF jsonb_typeof(q) IS DISTINCT FROM 'object' OR q->>'documentVersion' IS DISTINCT FROM '2026-12-03-approved-quote-v1'
    OR coalesce(q->>'reference','')='' OR coalesce(q->'buyer'->>'type','') NOT IN ('student','organization')
    OR length(coalesce(q->'buyer'->>'name',''))<2 OR length(coalesce(q->'buyer'->>'address',''))<6
    OR jsonb_typeof(q->'packDetails'->'included') IS DISTINCT FROM 'array' OR jsonb_array_length(q->'packDetails'->'included')=0
    OR jsonb_typeof(q->'packDetails'->'notIncluded') IS DISTINCT FROM 'array'
    OR jsonb_typeof(q->'packDetails'->'conditions') IS DISTINCT FROM 'array' OR jsonb_array_length(q->'packDetails'->'conditions')=0
    OR coalesce(q->>'amountCents','') !~ '^[0-9]{1,9}$' OR (q->>'amountCents')::bigint<1
    OR q->'pricing'->>'total_cents' IS DISTINCT FROM q->>'amountCents'
    OR coalesce(q->'pricing'->>'subtotal_ht_cents','') !~ '^[0-9]{1,9}$' OR coalesce(q->'pricing'->>'vat_cents','') !~ '^[0-9]{1,9}$'
    OR (q->'pricing'->>'subtotal_ht_cents')::bigint+(q->'pricing'->>'vat_cents')::bigint<>(q->>'amountCents')::bigint
    OR (q->'pricing'->>'subtotal_ht_cents')::bigint<>round((q->>'amountCents')::numeric/1.2)::bigint
    OR q->'pricing'->>'vat_rate' IS DISTINCT FROM '20'
    OR coalesce(q->>'validUntilExclusive','')='' OR (q->>'validUntilExclusive')::timestamptz<=now() THEN
   RAISE EXCEPTION 'INVALID_QUOTE_REVIEW';
  END IF;
 END IF;
 UPDATE public.partner_quote_requests SET status=p_action,revision=revision+1,reviewed_at=now(),reviewed_by=lower(trim(p_actor)),
  review_note=coalesce(p_review->>'review_note',''),approved_quote=CASE WHEN p_action='approved' THEN q ELSE NULL END,
  approved_reference=CASE WHEN p_action='approved' THEN q->>'reference' ELSE NULL END,approval_hash=fingerprint WHERE id=r.id RETURNING * INTO r;
 RETURN to_jsonb(r);
END $$;
REVOKE ALL ON FUNCTION public.request_partner_quote_review(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.review_partner_quote_request(uuid,text,integer,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.request_partner_quote_review(uuid,uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.review_partner_quote_request(uuid,text,integer,text,jsonb) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
