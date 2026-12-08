-- Final two lessons: student choice and an immutable transferred mock-exam sheet.
-- Installation creates storage/functions only. No existing student or lesson is changed.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

CREATE TABLE IF NOT EXISTS public.student_pack_finish_choices (
 student_email text NOT NULL, cycle_key text NOT NULL,
 lesson_contract_id uuid REFERENCES public.lesson_contracts(id), pack_id text NOT NULL,
 choice text NOT NULL CHECK(choice IN ('mock_exam','refinement')),
 chosen_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(student_email,cycle_key)
);
CREATE TABLE IF NOT EXISTS public.student_mock_exam_reports (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), student_email text NOT NULL, cycle_key text NOT NULL,
 lesson_contract_id uuid REFERENCES public.lesson_contracts(id), pack_id text NOT NULL,
 slot_ids uuid[] NOT NULL, report_data jsonb NOT NULL DEFAULT '{}'::jsonb,
 score_summary jsonb NOT NULL DEFAULT '{}'::jsonb, snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','transferred')),
 version integer NOT NULL DEFAULT 1 CHECK(version>0), saved_by text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 transferred_at timestamptz, transferred_by text,
 UNIQUE(student_email,cycle_key),
 CHECK((status='draft' AND transferred_at IS NULL AND transferred_by IS NULL)
    OR (status='transferred' AND transferred_at IS NOT NULL AND transferred_by IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS mock_exam_student_history ON public.student_mock_exam_reports(student_email,transferred_at DESC) WHERE status='transferred';
ALTER TABLE public.student_pack_finish_choices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_mock_exam_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.student_pack_finish_choices,public.student_mock_exam_reports FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.student_pack_finish_choices,public.student_mock_exam_reports TO service_role;

CREATE OR REPLACE FUNCTION public.pack_finish_lesson_context(p_email text,p_slot uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE u public.users%ROWTYPE; volume integer; cycle text; chosen text; target record; candidate record;
 ordinal numeric; completed_units numeric; last_start timestamptz; last_end timestamptz; teacher_key text; teacher_name text; same_teacher boolean:=true;
 slots uuid[]:='{}'; final_numbers integer[]:='{}'; target_numbers integer[]:='{}'; total_minutes numeric:=0;
BEGIN
 SELECT * INTO u FROM public.users WHERE lower(email)=lower(trim(p_email));
 IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND'; END IF;
 IF u.lesson_unit_minutes IS DISTINCT FROM 45 OR
   coalesce(u.forfait,'') !~ '^tarif-((chill|zen|premium|accelere|express)(-auto)?|(aac|supervisee)(-auto)?(-accelere)?)-(13|20)$' THEN
   RETURN jsonb_build_object('eligible',false,'in_final_pair',false,'course_numbers','[]'::jsonb,'slot_ids','[]'::jsonb);
 END IF;
 volume:=substring(u.forfait FROM '([0-9]+)$')::integer;
 IF NOT ((volume=13 AND position('-auto-' IN u.forfait)>0) OR (volume=20 AND position('-auto-' IN u.forfait)=0)) THEN
   RETURN jsonb_build_object('eligible',false,'in_final_pair',false,'course_numbers','[]'::jsonb,'slot_ids','[]'::jsonb);
 END IF;
 cycle:=coalesce(u.active_lesson_contract_id::text,'initial:'||lower(u.email)||':'||u.forfait);
 SELECT choice INTO chosen FROM public.student_pack_finish_choices WHERE student_email=lower(u.email) AND cycle_key=cycle;
 ordinal:=coalesce(u.hours_completed_initial,0);
 completed_units:=ordinal;
 IF ordinal<>trunc(ordinal) OR ordinal<0 THEN RAISE EXCEPTION 'PACK_FINISH_USAGE_REQUIRES_REVIEW'; END IF;
 FOR candidate IN SELECT r.id reservation_id,r.slot_id,s.start_at,s.end_at,s.instructor,s.instructor_id,
     extract(epoch FROM s.end_at-s.start_at)/2700.0 units
   FROM public.reservations r JOIN public.slots s ON s.id=r.slot_id
   WHERE lower(r.email)=lower(u.email) AND r.lesson_contract_id IS NOT DISTINCT FROM u.active_lesson_contract_id
     AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
   ORDER BY s.start_at,s.id,r.id LOOP
   IF candidate.units<=0 OR candidate.units<>trunc(candidate.units) THEN RAISE EXCEPTION 'PACK_FINISH_USAGE_REQUIRES_REVIEW'; END IF;
   IF candidate.end_at<=now() THEN completed_units:=completed_units+candidate.units; END IF;
   IF candidate.slot_id=p_slot THEN
     SELECT array_agg(n) INTO target_numbers FROM generate_series(ordinal::integer+1,(ordinal+candidate.units)::integer) n;
     target:=candidate;
   END IF;
   IF ordinal<volume AND ordinal+candidate.units>=volume-1 THEN
     -- The complete reserved lesson must belong to the final pair, not a preceding lesson or an extra lesson.
     IF ordinal>=volume-2 AND ordinal+candidate.units<=volume THEN
       slots:=array_append(slots,candidate.slot_id);
       SELECT final_numbers||array_agg(n) INTO final_numbers FROM generate_series(ordinal::integer+1,(ordinal+candidate.units)::integer) n;
       total_minutes:=total_minutes+candidate.units*45;
       IF teacher_key IS NULL THEN teacher_key:=public.booking_instructor_key(candidate.instructor,candidate.instructor_id); teacher_name:=candidate.instructor;
       ELSE same_teacher:=same_teacher AND teacher_key=public.booking_instructor_key(candidate.instructor,candidate.instructor_id); END IF;
       IF last_end IS NOT NULL AND candidate.start_at<>last_end THEN same_teacher:=false; END IF;
       last_start:=coalesce(last_start,candidate.start_at); last_end:=candidate.end_at;
     END IF;
   END IF;
   ordinal:=ordinal+candidate.units;
 END LOOP;
 RETURN jsonb_build_object('eligible',true,'cycle_key',cycle,'choice',chosen,'course_numbers',to_jsonb(coalesce(target_numbers,'{}')),
   'in_final_pair',coalesce(p_slot=ANY(slots),false),'slot_ids',to_jsonb(slots),
   'mock_ready',total_minutes=90 AND same_teacher AND final_numbers=ARRAY[volume-1,volume],
   'started',coalesce(last_start<=now(),false),'start_at',last_start,'end_at',last_end,
   'fully_completed',completed_units>=volume,
   'choice_locked',completed_units>=volume OR (chosen IS NOT NULL AND (coalesce(last_start<=now(),false) OR EXISTS(SELECT 1 FROM public.student_mock_exam_reports
      WHERE student_email=lower(u.email) AND cycle_key=cycle))),
   'snapshot',jsonb_build_object('title','Examen blanc','student_name',trim(concat_ws(' ',u.prenom,u.nom)),
      'student_email',lower(u.email),'instructor_name',teacher_name,'start_at',last_start,'end_at',last_end,
      'lesson_date',(last_start AT TIME ZONE 'Europe/Paris')::date,'transmission',CASE WHEN position('-auto-' IN u.forfait)>0 THEN 'auto' ELSE 'manual' END,
      'category',CASE WHEN position('-auto-' IN u.forfait)>0 THEN 'B78' ELSE 'B' END));
END $$;

CREATE OR REPLACE FUNCTION public.choose_pack_finish(p_email text,p_choice text,p_actor text,p_role text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE u public.users%ROWTYPE; ctx jsonb; old public.student_pack_finish_choices%ROWTYPE; cycle text;
BEGIN
 PERFORM pg_advisory_xact_lock(20260908,1);
 SELECT * INTO u FROM public.users WHERE lower(email)=lower(trim(p_email)) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND'; END IF;
 IF ((p_role='student' AND lower(trim(p_actor))=lower(u.email)) OR (p_role='admin' AND EXISTS(
   SELECT 1 FROM public.users WHERE lower(email)=lower(trim(p_actor)) AND is_admin=true))) IS NOT TRUE THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF p_choice IS NULL OR p_choice NOT IN ('mock_exam','refinement') THEN RAISE EXCEPTION 'INVALID_FINISH_CHOICE'; END IF;
 ctx:=public.pack_finish_lesson_context(u.email,NULL);
 IF NOT coalesce((ctx->>'eligible')::boolean,false) THEN RAISE EXCEPTION 'PACK_FINISH_NOT_ELIGIBLE'; END IF;
 cycle:=ctx->>'cycle_key';
 SELECT * INTO old FROM public.student_pack_finish_choices WHERE student_email=lower(u.email) AND cycle_key=cycle FOR UPDATE;
 IF old.choice IS NULL AND coalesce((ctx->>'fully_completed')::boolean,false) THEN RAISE EXCEPTION 'FINISH_CHOICE_LOCKED'; END IF;
 IF old.choice IS NOT NULL AND old.choice<>p_choice AND (EXISTS(SELECT 1 FROM public.student_mock_exam_reports
   WHERE student_email=lower(u.email) AND cycle_key=cycle) OR coalesce((ctx->>'started')::boolean,false)) THEN
   RAISE EXCEPTION 'FINISH_CHOICE_LOCKED';
 END IF;
 INSERT INTO public.student_pack_finish_choices(student_email,cycle_key,lesson_contract_id,pack_id,choice,chosen_by)
 VALUES(lower(u.email),cycle,u.active_lesson_contract_id,u.forfait,p_choice,lower(trim(p_actor)))
 ON CONFLICT(student_email,cycle_key) DO UPDATE SET choice=excluded.choice,chosen_by=excluded.chosen_by,updated_at=now()
 RETURNING * INTO old;
 RETURN to_jsonb(old);
END $$;

CREATE OR REPLACE FUNCTION public.save_mock_exam_report(p_email text,p_slot uuid,p_actor text,p_role text,
 p_report jsonb,p_expected_version integer,p_transfer boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE u public.users%ROWTYPE; slot public.slots%ROWTYPE; teacher public.instructors%ROWTYPE; ctx jsonb;
 old public.student_mock_exam_reports%ROWTYPE; result public.student_mock_exam_reports%ROWTYPE;
 key text; val jsonb; total numeric:=0; complete boolean:=true; elim boolean:=false; not_done boolean:=false;
 summary jsonb; snapshot_doc jsonb; slot_ids uuid[]; cycle text; teacher_count integer;
 main_keys text[]:=ARRAY['installation','checks','controls','information','pace','regulations','communication','road_sharing','safety_spaces'];
 risk_keys text[]:=ARRAY['analysis','adaptation','independent'];
BEGIN
 PERFORM pg_advisory_xact_lock(20260908,1);
 SELECT * INTO u FROM public.users WHERE lower(email)=lower(trim(p_email)) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND'; END IF;
 SELECT * INTO slot FROM public.slots WHERE id=p_slot;
 IF NOT FOUND THEN RAISE EXCEPTION 'LESSON_NOT_FOUND'; END IF;
 IF p_role='admin' THEN
   IF NOT EXISTS(SELECT 1 FROM public.users WHERE lower(email)=lower(trim(p_actor)) AND is_admin=true) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 ELSIF p_role='instructor' THEN
   SELECT count(*) INTO teacher_count FROM public.instructors WHERE lower(email)=lower(trim(p_actor)) AND is_active=true;
   IF teacher_count<>1 THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
   SELECT * INTO teacher FROM public.instructors WHERE lower(email)=lower(trim(p_actor)) AND is_active=true;
   IF public.booking_instructor_key(slot.instructor,slot.instructor_id)<>'id:'||teacher.id::text THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 ELSE RAISE EXCEPTION 'FORBIDDEN'; END IF;
 ctx:=public.pack_finish_lesson_context(u.email,p_slot);
 IF NOT coalesce((ctx->>'in_final_pair')::boolean,false) OR ctx->>'choice'<>'mock_exam'
   OR NOT coalesce((ctx->>'mock_ready')::boolean,false) THEN RAISE EXCEPTION 'MOCK_EXAM_PAIR_REQUIRED'; END IF;
 IF NOT coalesce((ctx->>'started')::boolean,false) THEN RAISE EXCEPTION 'LESSON_NOT_STARTED'; END IF;
 cycle:=ctx->>'cycle_key';
 SELECT array_agg(value::uuid) INTO slot_ids FROM jsonb_array_elements_text(ctx->'slot_ids');
 IF p_expected_version IS NULL OR p_expected_version<0 OR jsonb_typeof(p_report) IS DISTINCT FROM 'object'
   OR jsonb_typeof(p_report->'scores') IS DISTINCT FROM 'object' OR jsonb_typeof(p_report->'autonomy') IS DISTINCT FROM 'object'
   OR length(coalesce(p_report->>'centre',''))>200 OR length(coalesce(p_report->>'observations',''))>2000
   OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_report->'scores') k WHERE NOT k=ANY(main_keys))
   OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_report->'autonomy') k WHERE NOT k=ANY(risk_keys))
   OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_report) k WHERE k NOT IN ('scores','autonomy','courtesy','eco_driving','not_completed','centre','observations'))
   OR (p_report ? 'centre' AND jsonb_typeof(p_report->'centre')<>'string')
   OR (p_report ? 'observations' AND jsonb_typeof(p_report->'observations')<>'string')
   OR (p_report ? 'not_completed' AND jsonb_typeof(p_report->'not_completed')<>'boolean') THEN RAISE EXCEPTION 'INVALID_MOCK_REPORT'; END IF;
 not_done:=coalesce((p_report->>'not_completed')::boolean,false);
 FOREACH key IN ARRAY main_keys LOOP
   val:=p_report->'scores'->key;
   IF val IS NULL THEN complete:=false;
   ELSIF val='"E"'::jsonb AND key IN ('information','pace','regulations','road_sharing','safety_spaces') THEN elim:=true;
   ELSIF jsonb_typeof(val)='number' AND (val::text)~'^[0-3]$' AND (key<>'installation' OR val::text<>'3') THEN total:=total+(val::text)::numeric;
   ELSE RAISE EXCEPTION 'INVALID_MOCK_SCORE'; END IF;
 END LOOP;
 FOREACH key IN ARRAY risk_keys LOOP
   val:=p_report->'autonomy'->key;
   IF val IS NULL THEN complete:=false;
   ELSIF jsonb_typeof(val)='number' AND (val::text)::numeric IN (0,0.5,1) THEN total:=total+(val::text)::numeric;
   ELSE RAISE EXCEPTION 'INVALID_MOCK_SCORE'; END IF;
 END LOOP;
 FOREACH key IN ARRAY ARRAY['courtesy','eco_driving'] LOOP
   val:=p_report->key;
   IF val IS NULL THEN complete:=false;
   ELSIF jsonb_typeof(val)='number' AND (val::text)::numeric IN (0,1) THEN total:=total+(val::text)::numeric;
   ELSE RAISE EXCEPTION 'INVALID_MOCK_SCORE'; END IF;
 END LOOP;
 IF p_transfer AND NOT complete AND NOT not_done THEN RAISE EXCEPTION 'MOCK_REPORT_INCOMPLETE'; END IF;
 summary:=jsonb_build_object('total',total,'max',31,'complete',complete,'eliminatory',elim,
   'result',CASE WHEN not_done THEN 'insufficient' WHEN NOT complete THEN 'incomplete' WHEN NOT elim AND total>=20 THEN 'favourable' ELSE 'insufficient' END);
 SELECT * INTO old FROM public.student_mock_exam_reports WHERE student_email=lower(u.email) AND cycle_key=cycle FOR UPDATE;
 IF old.status='transferred' THEN
   IF p_transfer AND old.version=p_expected_version+1 AND old.report_data=p_report THEN RETURN to_jsonb(old); END IF;
   RAISE EXCEPTION 'REPORT_ALREADY_TRANSFERRED';
 END IF;
 IF coalesce(old.version,0)<>p_expected_version THEN RAISE EXCEPTION 'MOCK_REPORT_STALE'; END IF;
 snapshot_doc:=p_report||jsonb_build_object('title','Examen blanc','student_name',trim(concat_ws(' ',u.prenom,u.nom)),
   'student_email',lower(u.email),'instructor_name',slot.instructor,'lesson_date',((ctx->>'start_at')::timestamptz AT TIME ZONE 'Europe/Paris')::date,
   'start_at',ctx->>'start_at','end_at',ctx->>'end_at','transmission',CASE WHEN u.forfait LIKE '%-auto-%' THEN 'auto' ELSE 'manual' END,
   'category',CASE WHEN u.forfait LIKE '%-auto-%' THEN 'B78' ELSE 'B' END,'score',summary);
 INSERT INTO public.student_mock_exam_reports(student_email,cycle_key,lesson_contract_id,pack_id,slot_ids,report_data,score_summary,snapshot,status,
   version,saved_by,transferred_at,transferred_by)
 VALUES(lower(u.email),cycle,u.active_lesson_contract_id,u.forfait,slot_ids,p_report,summary,snapshot_doc,
   CASE WHEN p_transfer THEN 'transferred' ELSE 'draft' END,1,lower(trim(p_actor)),
   CASE WHEN p_transfer THEN now() END,CASE WHEN p_transfer THEN lower(trim(p_actor)) END)
 ON CONFLICT(student_email,cycle_key) DO UPDATE SET slot_ids=excluded.slot_ids,report_data=excluded.report_data,score_summary=excluded.score_summary,
   snapshot=excluded.snapshot,status=excluded.status,version=student_mock_exam_reports.version+1,saved_by=excluded.saved_by,updated_at=now(),
   transferred_at=excluded.transferred_at,transferred_by=excluded.transferred_by RETURNING * INTO result;
 RETURN to_jsonb(result);
END $$;

REVOKE ALL ON FUNCTION public.pack_finish_lesson_context(text,uuid),public.choose_pack_finish(text,text,text,text),
 public.save_mock_exam_report(text,uuid,text,text,jsonb,integer,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.pack_finish_lesson_context(text,uuid),public.choose_pack_finish(text,text,text,text),
 public.save_mock_exam_report(text,uuid,text,text,jsonb,integer,boolean) TO service_role;
COMMIT;
