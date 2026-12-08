-- Prepared locally only. No booking, balance, report, competency or historic lesson is rewritten.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
ALTER TABLE public.lesson_reports ADD COLUMN IF NOT EXISTS supplemental_unit_assessments jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.lesson_reports ADD COLUMN IF NOT EXISTS supplemental_unit_count integer;

CREATE TABLE IF NOT EXISTS public.student_supplemental_lesson_assignments (
 reservation_id uuid NOT NULL,
 unit_index integer NOT NULL CHECK(unit_index BETWEEN 1 AND 64),
 student_email text NOT NULL CHECK(student_email=lower(trim(student_email))),
 slot_id uuid NOT NULL,
 lesson_contract_id uuid,
 start_at timestamptz NOT NULL,
 end_at timestamptz NOT NULL CHECK(end_at>start_at),
 course_number integer CHECK(course_number>0),
 objective_id text,
 status text NOT NULL CHECK(status IN ('assigned','needs_instructor_preparation','awaiting_assessment','all_acquired','cancelled')),
 source text NOT NULL CHECK(source IN ('automatic','instructor')),
 reason text CHECK(length(reason)<=120),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 cancelled_at timestamptz,
 PRIMARY KEY(reservation_id,unit_index),
 CHECK(objective_id IS NULL OR objective_id ~ '^c(1_[1-9]|2_[1-8]|3_[1-9])$'),
 CHECK(status<>'assigned' OR objective_id IS NOT NULL)
);
-- Deliberately no cascading reservation FK: cancellation must preserve assignment evidence.
CREATE INDEX IF NOT EXISTS student_supplemental_lesson_assignment_student ON public.student_supplemental_lesson_assignments(student_email,start_at);
CREATE TABLE IF NOT EXISTS public.student_supplemental_lesson_assignment_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 student_email text NOT NULL,
 reservation_id uuid NOT NULL,
 unit_index integer NOT NULL,
 action text NOT NULL CHECK(action IN ('created','reassigned','cancelled')),
 previous_state jsonb,
 next_state jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.student_supplemental_lesson_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_supplemental_lesson_assignment_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.student_supplemental_lesson_assignments,public.student_supplemental_lesson_assignment_events FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE public.student_supplemental_lesson_assignment_events_id_seq FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.student_supplemental_lesson_assignments,public.student_supplemental_lesson_assignment_events TO service_role;

CREATE OR REPLACE FUNCTION public.supplemental_transferred_mock_slot_ids(p_email text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 -- Optional during staggered migration installation. An absent table supplies
 -- no exemptions: ordinary missing-report safeguards remain in force.
 IF to_regclass('public.student_mock_exam_reports') IS NULL THEN RETURN '[]'::jsonb; END IF;
 EXECUTE $query$
  SELECT coalesce(jsonb_agg(owned.slot_id ORDER BY owned.slot_id),'[]'::jsonb)
  FROM (SELECT DISTINCT mock_slot.slot_id FROM public.student_mock_exam_reports m
   CROSS JOIN LATERAL unnest(m.slot_ids) AS mock_slot(slot_id)
   WHERE m.student_email=lower(trim($1)) AND m.status='transferred'
    AND EXISTS(SELECT 1 FROM public.reservations r WHERE r.slot_id=mock_slot.slot_id AND lower(r.email)=lower(trim($1)))) owned
 $query$ INTO result USING p_email;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.supplemental_transferred_mock_slot_ids(text) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.supplemental_lesson_plan_source(p_email text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 WITH profile AS (
  SELECT jsonb_build_object('id',u.id,'email',u.email,'prenom',u.prenom,'nom',u.nom,'forfait',u.forfait,
    'lesson_unit_minutes',u.lesson_unit_minutes,'transmission_type',u.transmission_type,
    'active_lesson_contract_id',u.active_lesson_contract_id,'hours_goal',u.hours_goal,
    'hours_completed_initial',u.hours_completed_initial) value
  FROM public.users u WHERE lower(u.email)=lower(trim(p_email))
    AND nullif(to_jsonb(u)->>'account_deleted_at','') IS NULL
 ), bookings AS (
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'email',r.email,'status',r.status,'slot_id',r.slot_id,
    'lesson_contract_id',r.lesson_contract_id,'lesson_unit_minutes',to_jsonb(r)->'lesson_unit_minutes',
    'slots',CASE WHEN s.id IS NULL THEN NULL ELSE jsonb_build_object('id',s.id,'start_at',s.start_at,'end_at',s.end_at,
      'instructor',to_jsonb(s)->'instructor','instructor_id',to_jsonb(s)->'instructor_id') END) ORDER BY r.id),'[]'::jsonb) value
  FROM public.reservations r LEFT JOIN public.slots s ON s.id=r.slot_id WHERE lower(r.email)=lower(trim(p_email))
 ), reports AS (
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'reservation_id',r.reservation_id,'slot_id',r.slot_id,
    'lesson_date',r.lesson_date,'target_objective_ids',r.target_objective_ids,'competencies',r.competencies,
    'course_number',to_jsonb(r)->'course_number','curriculum_lesson_number',to_jsonb(r)->'curriculum_lesson_number',
    'refinement_course_assignments',to_jsonb(r)->'refinement_course_assignments','published',r.published,
    'supplemental_unit_assessments',r.supplemental_unit_assessments,'supplemental_unit_count',r.supplemental_unit_count,
    'created_at',r.created_at,'updated_at',r.updated_at) ORDER BY r.id),'[]'::jsonb) value
  FROM public.lesson_reports r WHERE lower(r.student_email)=lower(trim(p_email)) AND r.published IS TRUE
 ), contracts AS (
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'previous_contract_id',to_jsonb(c)->'previous_contract_id',
    'forfait',c.forfait,'lesson_unit_minutes',c.lesson_unit_minutes,'hours_goal',c.hours_goal,
    'hours_completed_initial',c.hours_completed_initial,'status',c.status,
    'started_at',to_jsonb(c)->'started_at','closed_at',to_jsonb(c)->'closed_at') ORDER BY c.id),'[]'::jsonb) value
  FROM public.lesson_contracts c WHERE lower(c.user_email)=lower(trim(p_email))
 ), assignments AS (
  SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.reservation_id,a.unit_index),'[]'::jsonb) value
  FROM public.student_supplemental_lesson_assignments a WHERE a.student_email=lower(trim(p_email))
 ) SELECT jsonb_build_object('user',p.value,'reservations',b.value,'reports',r.value,'contracts',c.value,'assignments',a.value,
   'transferred_mock_slot_ids',public.supplemental_transferred_mock_slot_ids(p_email))
 FROM profile p CROSS JOIN bookings b CROSS JOIN reports r CROSS JOIN contracts c CROSS JOIN assignments a;
$$;
REVOKE ALL ON FUNCTION public.supplemental_lesson_plan_source(text) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.supplemental_lesson_plan_context(p_email text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE ctx jsonb;
BEGIN
 IF p_email IS NULL OR length(trim(p_email)) NOT BETWEEN 3 AND 320 THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND'; END IF;
 ctx:=public.supplemental_lesson_plan_source(p_email);
 IF ctx IS NULL THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND'; END IF;
 RETURN ctx||jsonb_build_object('revision',md5(ctx::text));
END $$;
REVOKE ALL ON FUNCTION public.supplemental_lesson_plan_context(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.supplemental_lesson_plan_context(text) TO service_role;

CREATE OR REPLACE FUNCTION public.audit_supplemental_lesson_assignment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 INSERT INTO public.student_supplemental_lesson_assignment_events(student_email,reservation_id,unit_index,action,previous_state,next_state)
 VALUES(NEW.student_email,NEW.reservation_id,NEW.unit_index,
  CASE WHEN TG_OP='INSERT' THEN 'created' WHEN NEW.status='cancelled' THEN 'cancelled' ELSE 'reassigned' END,
  CASE WHEN TG_OP='UPDATE' THEN to_jsonb(OLD) ELSE NULL END,to_jsonb(NEW));
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.audit_supplemental_lesson_assignment() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS audit_supplemental_lesson_assignment ON public.student_supplemental_lesson_assignments;
CREATE TRIGGER audit_supplemental_lesson_assignment AFTER INSERT OR UPDATE ON public.student_supplemental_lesson_assignments
 FOR EACH ROW EXECUTE FUNCTION public.audit_supplemental_lesson_assignment();

CREATE OR REPLACE FUNCTION public.supplemental_theme_awaiting_assessment(
 p_email text,p_objective text,p_before timestamptz,p_reservation uuid,p_unit integer,p_now timestamptz)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.student_supplemental_lesson_assignments a
  JOIN public.reservations r ON r.id=a.reservation_id JOIN public.slots s ON s.id=r.slot_id
  JOIN public.users u ON lower(u.email)=lower(r.email)
  WHERE a.student_email=lower(trim(p_email)) AND lower(r.email)=lower(trim(p_email))
   AND r.lesson_contract_id IS NOT DISTINCT FROM u.active_lesson_contract_id
   AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
   AND a.status<>'cancelled' AND a.course_number IS NOT NULL AND a.objective_id=p_objective
   AND (a.reservation_id<>p_reservation OR a.unit_index<>p_unit)
   AND s.start_at+(a.unit_index-1)*interval '45 minutes'<=p_now
   AND s.start_at+(a.unit_index-1)*interval '45 minutes'<p_before
   AND (s.start_at+a.unit_index*interval '45 minutes'>p_now OR NOT EXISTS(
    SELECT 1 FROM public.lesson_reports lr WHERE lr.reservation_id=a.reservation_id
     AND lower(lr.student_email)=lower(trim(p_email)) AND lr.published IS TRUE AND lr.lesson_date<=p_now
     AND CASE WHEN jsonb_array_length(lr.supplemental_unit_assessments)>0 THEN
       EXISTS(SELECT 1 FROM jsonb_array_elements(lr.supplemental_unit_assessments) fact
        WHERE (fact->>'unit_index')::integer=a.unit_index AND fact->>'objective_id'=p_objective
         AND fact->>'level' IN ('1','3') AND (fact->>'assessed_at')::timestamptz<=p_now)
      ELSE lr.competencies->>p_objective IN ('1','2','3') AND
       (extract(epoch FROM s.end_at-s.start_at)=2700 OR
        (jsonb_array_length(lr.target_objective_ids)=extract(epoch FROM s.end_at-s.start_at)/2700
         AND lr.target_objective_ids->>(a.unit_index-1)=p_objective)) END)));
$$;
REVOKE ALL ON FUNCTION public.supplemental_theme_awaiting_assessment(text,text,timestamptz,uuid,integer,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.supplemental_latest_objective_level(p_email text,p_objective text,p_now timestamptz)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 WITH own_reports AS (
  SELECT lr.*,s.start_at AS canonical_start,s.end_at, s.id AS canonical_slot,r.status AS reservation_status,r.id AS canonical_reservation
   FROM public.lesson_reports lr LEFT JOIN public.reservations r ON r.id=lr.reservation_id
   LEFT JOIN public.slots s ON s.id=r.slot_id WHERE lower(lr.student_email)=lower(trim(p_email))
    AND lr.published IS TRUE AND (r.id IS NULL OR coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed'))
 ), grades AS (
  SELECT (fact->>'level')::integer AS level,
   coalesce(r.canonical_start,r.lesson_date)+(fact->>'unit_index')::integer*interval '45 minutes' AS evaluated_at,
   (fact->>'unit_index')::integer AS unit_index,r.id
   FROM own_reports r CROSS JOIN LATERAL jsonb_array_elements(r.supplemental_unit_assessments) fact
   WHERE fact->>'objective_id'=p_objective AND fact->>'level' IN ('1','3')
    AND (fact->>'assessed_at')::timestamptz<=p_now
  UNION ALL
  SELECT (r.competencies->>p_objective)::integer,coalesce(r.end_at,r.lesson_date),0,r.id FROM own_reports r
   WHERE jsonb_array_length(r.supplemental_unit_assessments)=0 AND r.competencies->>p_objective IN ('1','2','3')
    AND r.lesson_date<=p_now AND (r.end_at<=p_now OR r.canonical_slot IS NULL)
 ) SELECT level FROM grades ORDER BY evaluated_at DESC,unit_index DESC,id DESC LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.supplemental_latest_objective_level(text,text,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.supplemental_lesson_plan_sync(p_email text,p_revision text,p_entries jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE ctx jsonb; e jsonb; r record; item record; v_email text:=lower(trim(p_email));
 v_id uuid; v_unit integer; v_start timestamptz; v_end timestamptz; v_units numeric; v_status text; v_source text;
 v_objective text; v_course integer; v_reason text; v_level integer; v_now timestamptz:=clock_timestamp();
 seen text[]:='{}'; assigned_themes text[]:='{}'; key text; v_rows integer:=0; v_cancelled integer:=0;
BEGIN
 -- Compatible with existing booking/cancellation/report transactions; a student lock
 -- also documents that only one plan for that student is committed at a time.
 PERFORM pg_advisory_xact_lock(20260908,1);
 PERFORM pg_advisory_xact_lock(hashtextextended('supplemental-plan:'||coalesce(v_email,''),0));
 v_now:=clock_timestamp();
 ctx:=public.supplemental_lesson_plan_source(v_email);
 IF ctx IS NULL THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND'; END IF;
 IF p_revision IS NULL OR md5(ctx::text)<>p_revision THEN
  RETURN jsonb_build_object('ok',false,'stale',true,'error','SUPPLEMENTAL_PLAN_STALE');
 END IF;
 IF jsonb_typeof(p_entries) IS DISTINCT FROM 'array' OR jsonb_array_length(p_entries)>2000 THEN RAISE EXCEPTION 'SUPPLEMENTAL_PLAN_INVALID_ENTRIES'; END IF;
 FOR e IN SELECT value FROM jsonb_array_elements(p_entries) LOOP
  IF jsonb_typeof(e) IS DISTINCT FROM 'object' OR (e->>'reservation_id')!~'^[0-9a-fA-F-]{36}$'
    OR (e->>'unit_index')!~'^[0-9]+$' THEN RAISE EXCEPTION 'SUPPLEMENTAL_PLAN_INVALID_ENTRY'; END IF;
  v_id:=(e->>'reservation_id')::uuid; v_unit:=(e->>'unit_index')::integer;
  key:=v_id::text||':'||v_unit::text;
  IF key=ANY(seen) OR v_unit NOT BETWEEN 1 AND 64 THEN RAISE EXCEPTION 'SUPPLEMENTAL_PLAN_INVALID_ENTRY'; END IF;
  seen:=array_append(seen,key);
  SELECT rr.id,rr.slot_id,rr.lesson_contract_id,s.start_at,s.end_at INTO r
   FROM public.reservations rr JOIN public.slots s ON s.id=rr.slot_id
   WHERE rr.id=v_id AND lower(rr.email)=v_email AND coalesce(rr.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
    AND rr.lesson_contract_id IS NOT DISTINCT FROM nullif(ctx->'user'->>'active_lesson_contract_id','')::uuid;
  IF NOT FOUND THEN RAISE EXCEPTION 'SUPPLEMENTAL_PLAN_RESERVATION_CHANGED'; END IF;
  v_units:=extract(epoch FROM r.end_at-r.start_at)/2700;
  IF v_units<=0 OR v_units<>trunc(v_units) OR v_unit>v_units THEN RAISE EXCEPTION 'SUPPLEMENTAL_PLAN_INVALID_DURATION'; END IF;
  v_start:=r.start_at+(v_unit-1)*interval '45 minutes'; v_end:=v_start+interval '45 minutes';
  -- Read paths may show old or ongoing lessons, but only future units are writable.
  IF v_start<=v_now THEN RAISE EXCEPTION 'SUPPLEMENTAL_PLAN_PAST_IMMUTABLE'; END IF;
  IF coalesce((ctx->'user'->>'lesson_unit_minutes')::integer,0)<>45 THEN RAISE EXCEPTION 'SUPPLEMENTAL_PLAN_FORMAT_REQUIRES_REVIEW'; END IF;
  v_status:=e->>'status'; v_source:=coalesce(e->>'source','automatic'); v_objective:=nullif(e->>'objective_id','');
  v_course:=nullif(e->>'course_number','')::integer; v_reason:=nullif(e->>'reason','');
  IF v_status IS NULL OR v_status NOT IN ('assigned','needs_instructor_preparation','awaiting_assessment','all_acquired')
   OR v_source NOT IN ('automatic','instructor') OR (v_status='assigned' AND v_objective IS NULL)
   OR (v_objective IS NOT NULL AND v_objective!~'^c(1_[1-9]|2_[1-8]|3_[1-9])$')
   OR (v_objective='c1_6' AND (ctx->'user'->>'transmission_type'='auto' OR ctx->'user'->>'forfait'~'-auto-'))
   OR (v_course IS NOT NULL AND v_course<1) OR length(v_reason)>120 THEN RAISE EXCEPTION 'SUPPLEMENTAL_PLAN_INVALID_ENTRY'; END IF;
  IF v_status='assigned' THEN
   IF v_objective=ANY(assigned_themes) THEN RAISE EXCEPTION 'SUPPLEMENTAL_PLAN_DUPLICATE_THEME'; END IF;
   assigned_themes:=array_append(assigned_themes,v_objective);
   IF public.supplemental_theme_awaiting_assessment(v_email,v_objective,v_start,v_id,v_unit,v_now) THEN
    RAISE EXCEPTION 'SUPPLEMENTAL_THEME_ASSESSMENT_PENDING';
   END IF;
   v_level:=public.supplemental_latest_objective_level(v_email,v_objective,v_now);
   IF v_level=3 THEN RAISE EXCEPTION 'SUPPLEMENTAL_PLAN_THEME_ALREADY_ACQUIRED'; END IF;
   IF v_source='automatic' AND coalesce(v_level,0) NOT IN (1,2) THEN RAISE EXCEPTION 'SUPPLEMENTAL_PLAN_THEME_ASSESSMENT_REQUIRED'; END IF;
  END IF;
  IF EXISTS(SELECT 1 FROM public.student_supplemental_lesson_assignments previous
    WHERE previous.reservation_id=v_id AND previous.unit_index=v_unit AND previous.start_at<=v_now) THEN
   RAISE EXCEPTION 'SUPPLEMENTAL_PLAN_PAST_IMMUTABLE';
  END IF;
  INSERT INTO public.student_supplemental_lesson_assignments AS previous
   (reservation_id,unit_index,student_email,slot_id,lesson_contract_id,start_at,end_at,course_number,objective_id,status,source,reason)
   VALUES(v_id,v_unit,v_email,r.slot_id,r.lesson_contract_id,v_start,v_end,v_course,v_objective,v_status,v_source,v_reason)
  ON CONFLICT(reservation_id,unit_index) DO UPDATE SET student_email=EXCLUDED.student_email,slot_id=EXCLUDED.slot_id,
   lesson_contract_id=EXCLUDED.lesson_contract_id,start_at=EXCLUDED.start_at,end_at=EXCLUDED.end_at,
   course_number=EXCLUDED.course_number,objective_id=EXCLUDED.objective_id,status=EXCLUDED.status,source=EXCLUDED.source,
   reason=EXCLUDED.reason,cancelled_at=NULL,updated_at=now()
  WHERE previous.start_at>v_now
   AND (previous.slot_id,previous.lesson_contract_id,previous.start_at,previous.end_at,previous.course_number,previous.objective_id,
    previous.status,previous.source,previous.reason,previous.cancelled_at) IS DISTINCT FROM
    (EXCLUDED.slot_id,EXCLUDED.lesson_contract_id,EXCLUDED.start_at,EXCLUDED.end_at,EXCLUDED.course_number,EXCLUDED.objective_id,
     EXCLUDED.status,EXCLUDED.source,EXCLUDED.reason,NULL::timestamptz);
  GET DIAGNOSTICS v_rows=ROW_COUNT;
 END LOOP;
 -- Only previously planned future units are invalidated; historical evidence stays intact.
 UPDATE public.student_supplemental_lesson_assignments a SET status='cancelled',cancelled_at=now(),updated_at=now(),reason='RESERVATION_OR_PREPARATION_CHANGED'
  WHERE a.student_email=v_email AND a.start_at>v_now AND a.status<>'cancelled'
   AND NOT EXISTS(SELECT 1 FROM public.reservations cancelled_source JOIN public.slots s ON s.id=cancelled_source.slot_id
    WHERE cancelled_source.id=a.reservation_id AND s.start_at+(a.unit_index-1)*interval '45 minutes'<=v_now)
   AND NOT (a.reservation_id::text||':'||a.unit_index::text)=ANY(seen);
 GET DIAGNOSTICS v_cancelled=ROW_COUNT;
 ctx:=public.supplemental_lesson_plan_source(v_email);
 RETURN jsonb_build_object('ok',true,'stale',false,'assignments',ctx->'assignments','revision',md5(ctx::text),'cancelled',v_cancelled);
END $$;
REVOKE ALL ON FUNCTION public.supplemental_lesson_plan_sync(text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.supplemental_lesson_plan_sync(text,text,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.guard_supplemental_unit_assessments()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE previous_facts jsonb:='[]'::jsonb; normalized jsonb:='[]'::jsonb; entry jsonb; previous jsonb;
 v_email text:=lower(trim(NEW.student_email)); v_start timestamptz; v_end timestamptz; v_units numeric;
 v_now timestamptz; v_unit integer; v_objective text; v_level integer; v_theme text;
 seen integer[]:='{}'; targets text[]:='{}'; grades jsonb:='{}'::jsonb; assignments_count integer;
BEGIN
 IF TG_OP='UPDATE' THEN previous_facts:=coalesce(OLD.supplemental_unit_assessments,'[]'::jsonb); END IF;
 IF jsonb_typeof(NEW.supplemental_unit_assessments) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'SUPPLEMENTAL_UNIT_ASSESSMENT_INVALID'; END IF;
 IF jsonb_array_length(previous_facts)=0 AND jsonb_array_length(NEW.supplemental_unit_assessments)=0 THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(20260908,1);
 v_now:=clock_timestamp();
 IF TG_OP='UPDATE' AND (NEW.reservation_id,NEW.student_email,NEW.slot_id) IS DISTINCT FROM (OLD.reservation_id,OLD.student_email,OLD.slot_id)
  THEN RAISE EXCEPTION 'SUPPLEMENTAL_UNIT_ASSESSMENT_IMMUTABLE'; END IF;
 IF TG_OP='UPDATE' AND jsonb_array_length(previous_facts)=0
  AND EXISTS(SELECT 1 FROM jsonb_each_text(coalesce(OLD.competencies,'{}'::jsonb)) old_grade WHERE old_grade.value IN ('1','2','3'))
  THEN RAISE EXCEPTION 'SUPPLEMENTAL_UNIT_ASSESSMENT_LEGACY_IMMUTABLE'; END IF;
 IF NEW.published IS NOT TRUE THEN RAISE EXCEPTION 'SUPPLEMENTAL_UNIT_ASSESSMENT_PUBLISHED_REQUIRED'; END IF;
 SELECT s.start_at,s.end_at INTO v_start,v_end FROM public.reservations r JOIN public.slots s ON s.id=r.slot_id
  WHERE r.id=NEW.reservation_id AND lower(r.email)=v_email AND NEW.slot_id=s.id
   AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed');
 IF NOT FOUND THEN RAISE EXCEPTION 'SUPPLEMENTAL_UNIT_ASSESSMENT_INVALID'; END IF;
 v_units:=extract(epoch FROM v_end-v_start)/2700;
 IF v_units NOT BETWEEN 1 AND 64 OR v_units<>trunc(v_units)
  OR (NEW.supplemental_unit_count IS NOT NULL AND NEW.supplemental_unit_count<>v_units)
  THEN RAISE EXCEPTION 'SUPPLEMENTAL_UNIT_ASSESSMENT_INVALID'; END IF;
 SELECT count(*) INTO assignments_count FROM public.student_supplemental_lesson_assignments a
  WHERE a.reservation_id=NEW.reservation_id AND a.student_email=v_email AND a.course_number IS NOT NULL AND a.status<>'cancelled';
 IF assignments_count<>v_units THEN RAISE EXCEPTION 'SUPPLEMENTAL_UNIT_ASSESSMENT_THEME_UNPREPARED'; END IF;
 FOR previous IN SELECT value FROM jsonb_array_elements(previous_facts) LOOP
  IF NOT NEW.supplemental_unit_assessments @> jsonb_build_array(previous) THEN RAISE EXCEPTION 'SUPPLEMENTAL_UNIT_ASSESSMENT_IMMUTABLE'; END IF;
 END LOOP;
 FOR entry IN SELECT value FROM jsonb_array_elements(NEW.supplemental_unit_assessments) ORDER BY (value->>'unit_index')::integer LOOP
  IF jsonb_typeof(entry) IS DISTINCT FROM 'object' OR jsonb_typeof(entry->'unit_index') IS DISTINCT FROM 'number'
   OR (entry->>'unit_index')!~'^[0-9]+$' OR jsonb_typeof(entry->'objective_id') IS DISTINCT FROM 'string'
   OR jsonb_typeof(entry->'level') IS DISTINCT FROM 'number' OR entry->>'level' NOT IN ('1','3')
   OR EXISTS(SELECT 1 FROM jsonb_object_keys(entry) key WHERE key NOT IN ('unit_index','objective_id','level','assessed_at'))
   THEN RAISE EXCEPTION 'SUPPLEMENTAL_UNIT_ASSESSMENT_INVALID'; END IF;
  v_unit:=(entry->>'unit_index')::integer; v_objective:=entry->>'objective_id'; v_level:=(entry->>'level')::integer;
  IF v_unit NOT BETWEEN 1 AND v_units OR v_unit=ANY(seen) OR v_objective!~'^c(1_[1-9]|2_[1-8]|3_[1-9])$'
   THEN RAISE EXCEPTION 'SUPPLEMENTAL_UNIT_ASSESSMENT_INVALID'; END IF;
  seen:=array_append(seen,v_unit);
  SELECT value INTO previous FROM jsonb_array_elements(previous_facts) WHERE (value->>'unit_index')::integer=v_unit;
  IF previous IS NOT NULL THEN
   IF previous<>entry THEN RAISE EXCEPTION 'SUPPLEMENTAL_UNIT_ASSESSMENT_IMMUTABLE'; END IF;
  ELSE
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(previous_facts) later_fact
     WHERE (later_fact->>'unit_index')::integer>v_unit AND later_fact->>'objective_id'=v_objective)
    THEN RAISE EXCEPTION 'SUPPLEMENTAL_UNIT_ASSESSMENT_IMMUTABLE'; END IF;
   IF v_start+v_unit*interval '45 minutes'>v_now THEN RAISE EXCEPTION 'SUPPLEMENTAL_UNIT_ASSESSMENT_NOT_ENDED'; END IF;
   SELECT a.objective_id INTO v_theme FROM public.student_supplemental_lesson_assignments a
    WHERE a.reservation_id=NEW.reservation_id AND a.unit_index=v_unit AND a.student_email=v_email
     AND a.course_number IS NOT NULL AND a.status<>'cancelled';
   IF NOT FOUND OR (v_theme IS NOT NULL AND v_theme<>v_objective) THEN RAISE EXCEPTION 'SUPPLEMENTAL_UNIT_ASSESSMENT_THEME_UNPREPARED'; END IF;
   IF v_theme IS NULL THEN
    -- An educator may record what was actually worked during an ended unit
    -- that had been waiting. This is evidence, never an advance assignment.
    IF coalesce(public.supplemental_latest_objective_level(v_email,v_objective,v_now),0) NOT IN (1,2)
     THEN RAISE EXCEPTION 'SUPPLEMENTAL_UNIT_ASSESSMENT_THEME_UNPREPARED'; END IF;
   END IF;
   IF public.supplemental_theme_awaiting_assessment(v_email,v_objective,v_start+(v_unit-1)*interval '45 minutes',NEW.reservation_id,v_unit,v_now)
    THEN RAISE EXCEPTION 'SUPPLEMENTAL_THEME_ASSESSMENT_PENDING'; END IF;
   -- Timestamp is authoritative server evidence, never a caller-provided date.
   entry:=entry||jsonb_build_object('assessed_at',v_now);
  END IF;
  normalized:=normalized||jsonb_build_array(entry);
  IF NOT v_objective=ANY(targets) THEN targets:=array_append(targets,v_objective); END IF;
  grades:=grades||jsonb_build_object(v_objective,v_level);
 END LOOP;
 NEW.supplemental_unit_assessments:=normalized;
 NEW.supplemental_unit_count:=v_units::integer;
 NEW.target_objective_ids:=to_jsonb(targets);
 NEW.competencies:=grades;
 NEW.updated_at:=v_now;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_supplemental_unit_assessments() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS guard_supplemental_lesson_0_unit_assessments ON public.lesson_reports;
CREATE TRIGGER guard_supplemental_lesson_0_unit_assessments
 BEFORE INSERT OR UPDATE OF supplemental_unit_assessments,supplemental_unit_count,target_objective_ids,competencies,reservation_id,student_email,slot_id,published
 ON public.lesson_reports FOR EACH ROW EXECUTE FUNCTION public.guard_supplemental_unit_assessments();

CREATE OR REPLACE FUNCTION public.guard_supplemental_lesson_preparation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_email text:=lower(trim(NEW.student_email)); v_start timestamptz; v_end timestamptz;
 v_total_units numeric; v_extra_units integer[]; v_extra_count integer; v_ids text[]; v_extra_ids text[]:='{}';
 v_unit integer; v_target text; v_level integer; v_previous text; v_now timestamptz;
BEGIN
 -- The existing report and booking guards use this same lock. Two preparations
 -- for separate lessons therefore cannot both claim a previously free theme.
 PERFORM pg_advisory_xact_lock(20260908,1);
 v_now:=clock_timestamp();
 SELECT s.start_at,s.end_at INTO v_start,v_end FROM public.reservations r
  JOIN public.slots s ON s.id=r.slot_id JOIN public.users u ON lower(u.email)=lower(r.email)
  WHERE r.id=NEW.reservation_id AND lower(r.email)=v_email
   AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
   AND r.lesson_contract_id IS NOT DISTINCT FROM u.active_lesson_contract_id;
 IF NOT FOUND OR NEW.published IS NOT TRUE THEN RETURN NEW; END IF;
 -- A completed assessment is not a new preparation. Existing history and its
 -- ratings remain owned by the existing report workflow.
 IF EXISTS(SELECT 1 FROM jsonb_each_text(coalesce(NEW.competencies,'{}'::jsonb)) c WHERE c.value IN ('1','2','3')) THEN RETURN NEW; END IF;
 SELECT array_agg(a.unit_index ORDER BY a.unit_index),count(*) INTO v_extra_units,v_extra_count
  FROM public.student_supplemental_lesson_assignments a
  WHERE a.reservation_id=NEW.reservation_id AND a.student_email=v_email
   AND a.course_number IS NOT NULL AND a.status<>'cancelled'
   AND v_start+(a.unit_index-1)*interval '45 minutes'>v_now;
 IF coalesce(v_extra_count,0)=0 THEN RETURN NEW; END IF;
 v_total_units:=extract(epoch FROM v_end-v_start)/2700;
 IF v_total_units<=0 OR v_total_units<>trunc(v_total_units)
  OR jsonb_typeof(NEW.target_objective_ids) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'SUPPLEMENTAL_THEME_COUNT'; END IF;
 SELECT array_agg(t.value ORDER BY t.ordinality) INTO v_ids
  FROM jsonb_array_elements_text(NEW.target_objective_ids) WITH ORDINALITY t(value,ordinality);
 IF coalesce(cardinality(v_ids),0)=0 OR (SELECT count(DISTINCT item) FROM unnest(v_ids) item)<>cardinality(v_ids)
  OR EXISTS(SELECT 1 FROM unnest(v_ids) item WHERE item!~'^c(1_[1-9]|2_[1-8]|3_[1-9])$')
  OR (v_extra_count=v_total_units AND cardinality(v_ids)<>v_total_units)
  OR cardinality(v_ids)<v_extra_count THEN RAISE EXCEPTION 'SUPPLEMENTAL_THEME_COUNT'; END IF;
 FOREACH v_unit IN ARRAY v_extra_units LOOP
  IF cardinality(v_ids)=v_total_units THEN
   v_target:=v_ids[v_unit];
  ELSE
   -- A mixed included/supplemental booking can retain a normal included block
   -- with several themes. Its known extra theme must still be named explicitly.
   SELECT a.objective_id INTO v_target FROM public.student_supplemental_lesson_assignments a
    WHERE a.reservation_id=NEW.reservation_id AND a.unit_index=v_unit AND a.status='assigned';
   IF v_target IS NULL OR NOT v_target=ANY(v_ids) THEN RAISE EXCEPTION 'SUPPLEMENTAL_THEME_COUNT'; END IF;
  END IF;
  IF v_target IS NULL OR v_target=ANY(v_extra_ids) THEN RAISE EXCEPTION 'SUPPLEMENTAL_THEME_COUNT'; END IF;
  v_extra_ids:=array_append(v_extra_ids,v_target);
  IF public.supplemental_theme_awaiting_assessment(v_email,v_target,v_start+(v_unit-1)*interval '45 minutes',NEW.reservation_id,v_unit,v_now) THEN
   RAISE EXCEPTION 'SUPPLEMENTAL_THEME_ASSESSMENT_PENDING';
  END IF;
  v_level:=public.supplemental_latest_objective_level(v_email,v_target,v_now);
  IF v_level=3 THEN RAISE EXCEPTION 'SUPPLEMENTAL_THEME_ACQUIRED'; END IF;
  IF EXISTS(SELECT 1 FROM public.student_supplemental_lesson_assignments a
    JOIN public.reservations r ON r.id=a.reservation_id JOIN public.slots s ON s.id=r.slot_id
    JOIN public.users u ON lower(u.email)=lower(r.email)
    WHERE a.student_email=v_email AND a.reservation_id<>NEW.reservation_id AND a.status='assigned'
     AND a.objective_id=v_target AND a.start_at>v_now AND s.end_at>v_now
     AND lower(r.email)=v_email AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
     AND r.lesson_contract_id IS NOT DISTINCT FROM u.active_lesson_contract_id) THEN RAISE EXCEPTION 'SUPPLEMENTAL_THEME_ALREADY_ASSIGNED'; END IF;
  IF EXISTS(SELECT 1 FROM public.lesson_reports lr
    JOIN public.reservations r ON r.id=lr.reservation_id JOIN public.slots s ON s.id=r.slot_id
    JOIN public.users u ON lower(u.email)=lower(r.email)
    JOIN public.student_supplemental_lesson_assignments a ON a.reservation_id=r.id AND a.student_email=v_email
    WHERE lower(lr.student_email)=v_email AND lr.reservation_id<>NEW.reservation_id AND lr.published IS TRUE
     AND lower(r.email)=v_email AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
     AND r.lesson_contract_id IS NOT DISTINCT FROM u.active_lesson_contract_id AND s.start_at>v_now
     AND a.status<>'cancelled' AND a.course_number IS NOT NULL
     AND CASE WHEN jsonb_array_length(lr.target_objective_ids)=extract(epoch FROM s.end_at-s.start_at)/2700
       THEN lr.target_objective_ids->>(a.unit_index-1)=v_target
       ELSE a.objective_id=v_target AND lr.target_objective_ids @> jsonb_build_array(v_target) END)
    THEN RAISE EXCEPTION 'SUPPLEMENTAL_THEME_ALREADY_ASSIGNED'; END IF;
 END LOOP;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_supplemental_lesson_preparation() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS guard_supplemental_lesson_preparation ON public.lesson_reports;
CREATE TRIGGER guard_supplemental_lesson_preparation BEFORE INSERT OR UPDATE OF target_objective_ids,competencies,reservation_id,student_email,published
 ON public.lesson_reports FOR EACH ROW EXECUTE FUNCTION public.guard_supplemental_lesson_preparation();
COMMIT;
