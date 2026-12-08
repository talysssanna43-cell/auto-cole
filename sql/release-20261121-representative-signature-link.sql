BEGIN;
SET LOCAL lock_timeout = '5s';

-- A stored timestamp remains part of the authenticated address of old links.
-- New invitations have no timestamp, and the paper trail keeps its original dates.
ALTER TABLE public.minor_contract_signature_requests
 ALTER COLUMN expires_at DROP NOT NULL;

DO $migration$
DECLARE
 step record;
 definition text;
BEGIN
 FOR step IN SELECT conname FROM pg_constraint WHERE conrelid='public.minor_contract_signature_requests'::regclass AND contype='c'
  AND strpos(pg_get_constraintdef(oid),'completed_at')>0 AND strpos(pg_get_constraintdef(oid),'expires_at')>0
 LOOP
  EXECUTE format('ALTER TABLE public.minor_contract_signature_requests DROP CONSTRAINT %I',step.conname);
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.minor_contract_signature_requests'::regclass
  AND conname='minor_signature_completion_after_pupil') THEN
  ALTER TABLE public.minor_contract_signature_requests ADD CONSTRAINT minor_signature_completion_after_pupil
   CHECK(completed_at>=pupil_signed_at);
 END IF;

 FOR step IN SELECT * FROM (VALUES
  ('public.record_minor_pupil_signature(uuid,text,jsonb)',
   $old$  IF invitation.expires_at<=statement_timestamp() THEN
   -- An expired invitation can be requested again without changing the stored pupil signature.
   UPDATE public.minor_contract_signature_requests SET expires_at=statement_timestamp()+interval '7 days',
    email_sent_at=NULL,email_locked_at=NULL,email_first_attempt_at=NULL,email_attempts=0,next_email_attempt_at=statement_timestamp()
   WHERE id=invitation.id RETURNING * INTO invitation;
  END IF;
 ELSE$old$, $new$ ELSE$new$,
   $old$pupil_signed_at,pupil_evidence,expires_at)
  VALUES(c.id,pupil_email,parent_email,c.pdf_sha256,pupil_time,p_evidence,statement_timestamp()+interval '7 days')$old$,
   $new$pupil_signed_at,pupil_evidence)
  VALUES(c.id,pupil_email,parent_email,c.pdf_sha256,pupil_time,p_evidence)$new$),
  ('public.finish_minor_contract_signature(uuid,jsonb)',
   $old$ IF invitation.expires_at<=statement_timestamp() THEN RAISE EXCEPTION 'MINOR_SIGNATURE_REQUEST_EXPIRED'; END IF;
 IF c.status$old$, $new$ IF c.status$new$,
   $old$ OR representative_time>invitation.expires_at$old$, ''),
  ('public.claim_minor_signature_emails(integer,uuid)',
   $old$r.completed_at IS NULL AND r.expires_at>statement_timestamp() AND r.email_sent_at IS NULL$old$,
   $new$r.completed_at IS NULL AND r.email_sent_at IS NULL$new$, NULL, NULL)
 ) AS replacements(signature,original,replacement,additional,replacement_additional)
 LOOP
  definition:=pg_get_functiondef(to_regprocedure(step.signature));
  IF definition IS NULL THEN RAISE EXCEPTION 'MINOR_SIGNATURE_BASELINE_REQUIRED %',step.signature; END IF;
  IF strpos(definition,step.original)=0 THEN
   IF strpos(definition,step.replacement)=0 OR (step.additional IS NOT NULL AND strpos(definition,step.additional)>0)
   THEN RAISE EXCEPTION 'MINOR_SIGNATURE_BASELINE_CHANGED %',step.signature; END IF;
   CONTINUE;
  END IF;
  definition:=replace(definition,step.original,step.replacement);
  IF step.additional IS NOT NULL THEN
   IF strpos(definition,step.additional)=0 THEN RAISE EXCEPTION 'MINOR_SIGNATURE_BASELINE_CHANGED %',step.signature; END IF;
   definition:=replace(definition,step.additional,step.replacement_additional);
  END IF;
  EXECUTE definition;
 END LOOP;
END;
$migration$;

-- Unsent links without a delivery attempt can move to the new address format.
-- Keep already issued links and retries unchanged so recipients use the same email.
UPDATE public.minor_contract_signature_requests SET expires_at=NULL
 WHERE expires_at IS NOT NULL AND completed_at IS NULL AND email_sent_at IS NULL
  AND email_first_attempt_at IS NULL AND email_locked_at IS NULL;

NOTIFY pgrst,'reload schema';
COMMIT;
