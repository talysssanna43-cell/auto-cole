-- Admin-only personal-information editing, with optimistic concurrency.
-- Pack/balance changes keep their dedicated validated financial workflows.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
CREATE TABLE IF NOT EXISTS public.student_profile_corrections (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,user_id text NOT NULL,
 before_profile jsonb NOT NULL,after_profile jsonb NOT NULL,
 transaction_id bigint NOT NULL DEFAULT txid_current(),created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.student_profile_corrections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.student_profile_corrections FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE public.student_profile_corrections_id_seq FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.student_profile_corrections TO service_role;

CREATE OR REPLACE FUNCTION public.student_profile_exam_notes_match(p_old text,p_new text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE note jsonb; expected jsonb; correction record; contact_patch jsonb; BEGIN
 IF left(p_old,13)<>'PERMIS_JSON::' OR left(p_new,13)<>'PERMIS_JSON::' THEN RETURN false; END IF;
 BEGIN note:=substr(p_old,14)::jsonb; EXCEPTION WHEN invalid_text_representation THEN RETURN false; END;
 IF jsonb_typeof(note->'candidates') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
 FOR correction IN SELECT a.before_profile,a.after_profile FROM public.student_profile_corrections a JOIN public.users u ON u.id::text=a.user_id
  WHERE a.transaction_id=txid_current() AND u.email=a.after_profile->>'email' LOOP
  contact_patch:='{}';
  IF (correction.before_profile->'prenom',correction.before_profile->'nom') IS DISTINCT FROM (correction.after_profile->'prenom',correction.after_profile->'nom') THEN
   contact_patch:=contact_patch||jsonb_build_object('name',trim(concat_ws(' ',correction.after_profile->>'prenom',correction.after_profile->>'nom')));
  END IF;
  IF correction.before_profile->'telephone' IS DISTINCT FROM correction.after_profile->'telephone' THEN
   contact_patch:=contact_patch||jsonb_build_object('phone',coalesce(correction.after_profile->>'telephone',''));
  END IF;
  SELECT jsonb_set(note,'{candidates}',jsonb_agg(CASE WHEN lower(trim(c->>'email'))=correction.after_profile->>'email'
   THEN c||contact_patch ELSE c END ORDER BY n)) INTO expected
   FROM jsonb_array_elements(note->'candidates') WITH ORDINALITY x(c,n);
  IF expected IS NOT DISTINCT FROM substr(p_new,14)::jsonb THEN RETURN true; END IF;
 END LOOP;
 RETURN false;
EXCEPTION WHEN invalid_text_representation THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.student_profile_exam_notes_match(text,text) FROM PUBLIC,anon,authenticated,service_role;

-- A contact-only update does not alter booking status or resources.
DO $$ DECLARE source text; routine text; injection text; BEGIN
 FOREACH routine IN ARRAY ARRAY['sync_slot_status','guard_slot_resources'] LOOP
  IF to_regprocedure('public.'||routine||'()') IS NULL THEN CONTINUE; END IF;
  source:=pg_get_functiondef(to_regprocedure('public.'||routine||'()'));
  IF position('STUDENT_PROFILE_CONTACT_ONLY_V1' IN source)>0 THEN CONTINUE; END IF;
  IF routine='sync_slot_status' THEN
   injection:=$inject$BEGIN
 -- STUDENT_PROFILE_CONTACT_ONLY_V1
 IF TG_OP='UPDATE' AND NEW.slot_id IS NOT DISTINCT FROM OLD.slot_id AND NEW.status IS NOT DISTINCT FROM OLD.status
   AND to_jsonb(NEW)-'first_name'-'last_name'-'phone'=to_jsonb(OLD)-'first_name'-'last_name'-'phone' THEN RETURN NEW; END IF;
$inject$;
  ELSE
   injection:=$inject$BEGIN
 -- STUDENT_PROFILE_CONTACT_ONLY_V1
 IF TG_OP='UPDATE' AND to_jsonb(NEW)-'notes'=to_jsonb(OLD)-'notes'
   AND public.student_profile_exam_notes_match(OLD.notes,NEW.notes) THEN RETURN NEW; END IF;
$inject$;
  END IF;
  EXECUTE regexp_replace(source,'\mBEGIN\M',injection);
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.sync_student_profile_details()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE before_details jsonb; after_details jsonb; note record; parsed jsonb; details_patch jsonb:='{}'; contact_patch jsonb:='{}';
 original_notification public.inscription_notifications%ROWTYPE; updated_notification public.inscription_notifications%ROWTYPE; BEGIN
 IF (NEW.prenom,NEW.nom,NEW.telephone,NEW.date_nais,NEW.adresse,NEW.code_postal,NEW.ville,NEW.numero_neph)
    IS NOT DISTINCT FROM (OLD.prenom,OLD.nom,OLD.telephone,OLD.date_nais,OLD.adresse,OLD.code_postal,OLD.ville,OLD.numero_neph) THEN RETURN NEW; END IF;
 IF coalesce(NEW.is_admin,false) THEN RETURN NEW; END IF;
 SELECT jsonb_object_agg(key,to_jsonb(OLD)->key),jsonb_object_agg(key,to_jsonb(NEW)->key) INTO before_details,after_details
  FROM unnest(ARRAY['email','prenom','nom','telephone','date_nais','adresse','code_postal','ville','numero_neph']) key;
 INSERT INTO public.student_profile_corrections(user_id,before_profile,after_profile) VALUES(NEW.id::text,before_details,after_details);
 IF NEW.prenom IS DISTINCT FROM OLD.prenom THEN details_patch:=details_patch||jsonb_build_object('user_prenom',NEW.prenom); END IF;
 IF NEW.nom IS DISTINCT FROM OLD.nom THEN details_patch:=details_patch||jsonb_build_object('user_nom',NEW.nom); END IF;
 IF (NEW.prenom,NEW.nom) IS DISTINCT FROM (OLD.prenom,OLD.nom) THEN
  details_patch:=details_patch||jsonb_build_object('user_name',trim(concat_ws(' ',NEW.prenom,NEW.nom)));
  contact_patch:=contact_patch||jsonb_build_object('name',trim(concat_ws(' ',NEW.prenom,NEW.nom)));
 END IF;
 IF NEW.telephone IS DISTINCT FROM OLD.telephone THEN
  details_patch:=details_patch||jsonb_build_object('user_telephone',NEW.telephone);contact_patch:=contact_patch||jsonb_build_object('phone',coalesce(NEW.telephone,''));
 END IF;
 IF NEW.date_nais IS DISTINCT FROM OLD.date_nais THEN details_patch:=details_patch||jsonb_build_object('user_date_naissance',NEW.date_nais); END IF;
 IF NEW.adresse IS DISTINCT FROM OLD.adresse THEN details_patch:=details_patch||jsonb_build_object('user_adresse',NEW.adresse); END IF;
 IF NEW.code_postal IS DISTINCT FROM OLD.code_postal THEN details_patch:=details_patch||jsonb_build_object('user_code_postal',NEW.code_postal); END IF;
 IF NEW.ville IS DISTINCT FROM OLD.ville THEN details_patch:=details_patch||jsonb_build_object('user_ville',NEW.ville); END IF;
 IF NEW.numero_neph IS DISTINCT FROM OLD.numero_neph THEN details_patch:=details_patch||jsonb_build_object('numero_neph',NEW.numero_neph); END IF;
 FOR original_notification IN SELECT * FROM public.inscription_notifications WHERE lower(trim(user_email))=lower(NEW.email) FOR UPDATE LOOP
  SELECT * INTO updated_notification FROM jsonb_populate_record(original_notification,details_patch);
  UPDATE public.inscription_notifications SET user_prenom=updated_notification.user_prenom,user_nom=updated_notification.user_nom,
   user_name=updated_notification.user_name,user_telephone=updated_notification.user_telephone,user_date_naissance=updated_notification.user_date_naissance,
   user_adresse=updated_notification.user_adresse,user_code_postal=updated_notification.user_code_postal,user_ville=updated_notification.user_ville,numero_neph=updated_notification.numero_neph
   WHERE id=original_notification.id;
 END LOOP;
 IF (NEW.prenom,NEW.nom,NEW.telephone) IS DISTINCT FROM (OLD.prenom,OLD.nom,OLD.telephone) THEN
 UPDATE public.reservations SET
  first_name=CASE WHEN NEW.prenom IS DISTINCT FROM OLD.prenom THEN NEW.prenom ELSE first_name END,
  last_name=CASE WHEN NEW.nom IS DISTINCT FROM OLD.nom THEN NEW.nom ELSE last_name END,
  phone=CASE WHEN NEW.telephone IS DISTINCT FROM OLD.telephone THEN NEW.telephone ELSE phone END WHERE lower(trim(email))=lower(NEW.email);
 IF (NEW.prenom,NEW.nom) IS DISTINCT FROM (OLD.prenom,OLD.nom) THEN
  UPDATE public.driving_exam_dates SET student_name=trim(concat_ws(' ',NEW.prenom,NEW.nom)) WHERE lower(trim(student_email))=lower(NEW.email)
   AND exam_date>=(now() AT TIME ZONE 'Europe/Paris')::date;
 END IF;
 FOR note IN SELECT id,notes FROM public.slots WHERE status='permis' AND left(notes,13)='PERMIS_JSON::' AND start_at>=now() LOOP
  BEGIN parsed:=substr(note.notes,14)::jsonb; EXCEPTION WHEN invalid_text_representation THEN CONTINUE; END;
  IF jsonb_typeof(parsed->'candidates')='array' AND EXISTS(SELECT 1 FROM jsonb_array_elements(parsed->'candidates') c WHERE lower(trim(c->>'email'))=lower(NEW.email)) THEN
   SELECT jsonb_set(parsed,'{candidates}',jsonb_agg(CASE WHEN lower(trim(c->>'email'))=lower(NEW.email)
    THEN c||contact_patch ELSE c END ORDER BY n))
    INTO parsed FROM jsonb_array_elements(parsed->'candidates') WITH ORDINALITY x(c,n);
   UPDATE public.slots SET notes='PERMIS_JSON::'||parsed::text WHERE id=note.id;
  END IF;
 END LOOP;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.sync_student_profile_details() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS sync_student_profile_details ON public.users;
CREATE TRIGGER sync_student_profile_details AFTER UPDATE OF prenom,nom,telephone,date_nais,adresse,code_postal,ville,numero_neph
 ON public.users FOR EACH ROW EXECUTE FUNCTION public.sync_student_profile_details();

CREATE OR REPLACE FUNCTION public.admin_update_student_profile(p_user_id text,p_changes jsonb,p_expected jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE student public.users%ROWTYPE; proposed public.users%ROWTYPE; key text; keys text[]:=ARRAY['prenom','nom','email','telephone','date_nais','adresse','code_postal','ville','numero_neph']; BEGIN
 PERFORM pg_advisory_xact_lock(20260908,1);
 IF jsonb_typeof(p_changes) IS DISTINCT FROM 'object' OR jsonb_typeof(p_expected) IS DISTINCT FROM 'object'
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_changes) k WHERE NOT k=ANY(keys))
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_expected) k WHERE NOT k=ANY(keys)) THEN RAISE EXCEPTION 'INVALID_PROFILE_CHANGES'; END IF;
 SELECT * INTO student FROM public.users WHERE id::text=p_user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND'; END IF;
 IF coalesce(student.is_admin,false) OR coalesce((to_jsonb(student)->>'is_moniteur')::boolean,false)
  OR EXISTS(SELECT 1 FROM public.instructors WHERE lower(trim(email))=lower(trim(student.email))) THEN RAISE EXCEPTION 'EMAIL_CORRECTION_STUDENT_ONLY'; END IF;
 FOR key IN SELECT jsonb_object_keys(p_changes) LOOP
  IF NOT (p_expected ? key) THEN RAISE EXCEPTION 'PROFILE_EXPECTED_REQUIRED'; END IF;
  IF to_jsonb(student)->key IS DISTINCT FROM p_expected->key THEN RAISE EXCEPTION 'PROFILE_STALE'; END IF;
  IF jsonb_typeof(p_changes->key) NOT IN ('string','null') OR length(p_changes->>key)>320 THEN RAISE EXCEPTION 'INVALID_PROFILE_CHANGES'; END IF;
 END LOOP;
 IF p_changes ? 'email' THEN
  IF p_changes->>'email' IS NULL OR trim(p_changes->>'email')='' THEN RAISE EXCEPTION 'INVALID_EMAIL'; END IF;
  p_changes:=jsonb_set(p_changes,'{email}',to_jsonb(lower(trim(p_changes->>'email'))));
 END IF;
 IF p_changes ? 'date_nais' AND p_changes->>'date_nais' IS NOT NULL THEN
  IF p_changes->>'date_nais' !~ '^\d{4}-\d{2}-\d{2}$' OR (p_changes->>'date_nais')::date>current_date THEN RAISE EXCEPTION 'INVALID_BIRTH_DATE'; END IF;
 END IF;
 IF p_changes ? 'numero_neph' AND coalesce(p_changes->>'numero_neph','')<>'' AND p_changes->>'numero_neph' !~ '^\d{12}$' THEN RAISE EXCEPTION 'INVALID_NEPH'; END IF;
 SELECT * INTO proposed FROM jsonb_populate_record(student,p_changes);
 UPDATE public.users SET prenom=proposed.prenom,nom=proposed.nom,email=proposed.email,telephone=proposed.telephone,date_nais=proposed.date_nais,
  adresse=proposed.adresse,code_postal=proposed.code_postal,ville=proposed.ville,numero_neph=proposed.numero_neph WHERE id=student.id;
 SELECT * INTO student FROM public.users WHERE id=student.id;
 RETURN jsonb_build_object('ok',true,'student',(SELECT jsonb_object_agg(f.field,to_jsonb(student)->f.field) FROM unnest(keys||ARRAY['id']) f(field)));
END $$;
REVOKE ALL ON FUNCTION public.admin_update_student_profile(text,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_student_profile(text,jsonb,jsonb) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
