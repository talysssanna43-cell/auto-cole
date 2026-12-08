-- Permit a factual assessment for a completed supplemental lesson whose
-- previous reports are incomplete. Do not rewrite existing booking or grades.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

ALTER TABLE public.lesson_reports ADD COLUMN IF NOT EXISTS supplemental_summary_only boolean NOT NULL DEFAULT false;

-- Use the time of the drive to determine its starting level and the recording
-- time only to exclude facts that do not yet exist. This accepts late reports
-- without letting a later drive rewrite what an earlier drive could assess.
CREATE OR REPLACE FUNCTION public.supplemental_report_prior_levels(p_email text,p_cutoff timestamptz,p_now timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 WITH reports AS (
  SELECT lr.*,s.start_at AS canonical_start,s.end_at AS canonical_end
  FROM public.lesson_reports lr
  LEFT JOIN public.reservations r ON r.id=lr.reservation_id
  LEFT JOIN public.slots s ON s.id=r.slot_id
  LEFT JOIN public.lesson_attendance attendance ON attendance.reservation_id=r.id
  WHERE lower(lr.student_email)=p_email AND lr.published IS TRUE AND attendance.status IS DISTINCT FROM 'absent'
   AND (r.id IS NULL OR (lower(r.email)=p_email AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed')))
 ), grades AS (
  SELECT fact->>'objective_id' AS objective,(fact->>'level')::integer AS level,
   coalesce(r.canonical_start,r.lesson_date)+((fact->>'unit_index')::integer-1)*interval '45 minutes' AS started_at,r.id
  FROM reports r CROSS JOIN LATERAL jsonb_array_elements(r.supplemental_unit_assessments) fact
  WHERE fact->>'level' IN ('1','3') AND fact->>'objective_id' IS NOT NULL
   AND (fact->>'assessed_at')::timestamptz<=p_now
   AND coalesce(r.canonical_start,r.lesson_date)+(fact->>'unit_index')::integer*interval '45 minutes'<=p_cutoff
  UNION ALL
  SELECT grade.key,grade.value::integer,coalesce(r.canonical_start,r.lesson_date),r.id
  FROM reports r CROSS JOIN LATERAL jsonb_each_text(r.competencies) grade
  WHERE r.supplemental_unit_count IS NULL AND jsonb_array_length(r.supplemental_unit_assessments)=0
   AND grade.value IN ('1','2','3') AND coalesce(r.canonical_end,r.lesson_date)<=p_cutoff
 ), latest AS (
  SELECT DISTINCT ON(objective) objective,level FROM grades ORDER BY objective,started_at DESC,id DESC
 )
 SELECT coalesce(jsonb_object_agg(objective,level),'{}'::jsonb) FROM latest;
$$;

CREATE OR REPLACE FUNCTION public.supplemental_all_practical_themes_acquired(p_levels jsonb,p_automatic boolean)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
 SELECT NOT EXISTS (
  SELECT 1 FROM generate_series(1,3) groups(group_number)
  CROSS JOIN LATERAL generate_series(1,CASE WHEN group_number=2 THEN 8 ELSE 9 END) themes(theme_number)
  WHERE (NOT p_automatic OR (group_number,theme_number)<>(1,6))
   AND p_levels->>format('c%s_%s',group_number,theme_number) IS DISTINCT FROM '3'
 );
$$;
REVOKE ALL ON FUNCTION public.supplemental_report_prior_levels(text,timestamptz,timestamptz),
 public.supplemental_all_practical_themes_acquired(jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.guard_supplemental_summary_only_report()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_email text:=lower(trim(NEW.student_email)); v_start timestamptz; v_automatic boolean;
 v_now timestamptz; v_existing boolean:=false;
BEGIN
 IF TG_OP='UPDATE' THEN v_existing:=OLD.supplemental_summary_only; END IF;
 IF NOT NEW.supplemental_summary_only AND NOT v_existing THEN RETURN NEW; END IF;
 IF NEW.supplemental_summary_only IS NOT TRUE OR NEW.published IS NOT TRUE
  OR NEW.target_objective_ids IS DISTINCT FROM '[]'::jsonb OR NEW.competencies IS DISTINCT FROM '{}'::jsonb
  OR NEW.supplemental_unit_count IS NOT NULL OR NEW.supplemental_unit_assessments IS DISTINCT FROM '[]'::jsonb
  OR coalesce(trim(NEW.summary),'')='' OR coalesce(trim(NEW.next_objective),'')=''
  THEN RAISE EXCEPTION 'SUPPLEMENTAL_SUMMARY_ONLY_INVALID'; END IF;
 IF TG_OP='UPDATE' AND (NEW.reservation_id,NEW.student_email,NEW.slot_id) IS DISTINCT FROM (OLD.reservation_id,OLD.student_email,OLD.slot_id)
  THEN RAISE EXCEPTION 'SUPPLEMENTAL_SUMMARY_ONLY_INVALID'; END IF;
 IF v_existing THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND (OLD.target_objective_ids IS DISTINCT FROM '[]'::jsonb OR OLD.competencies IS DISTINCT FROM '{}'::jsonb)
  THEN RAISE EXCEPTION 'SUPPLEMENTAL_SUMMARY_ONLY_INVALID'; END IF;
 PERFORM pg_advisory_xact_lock(20260908,1);
 v_now:=clock_timestamp();
 SELECT s.start_at,coalesce(u.transmission_type='auto',false) OR coalesce(u.forfait,'')~'(^boite-auto$|^tarif-.*-auto-)'
 INTO v_start,v_automatic
 FROM public.reservations r JOIN public.slots s ON s.id=r.slot_id
 JOIN public.users u ON lower(u.email)=lower(r.email)
 WHERE r.id=NEW.reservation_id AND lower(r.email)=v_email AND NEW.slot_id=s.id
  AND r.lesson_contract_id IS NOT DISTINCT FROM u.active_lesson_contract_id AND u.lesson_unit_minutes=45
  AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
  AND s.end_at-s.start_at=interval '45 minutes' AND s.end_at<=v_now;
 IF NOT FOUND OR EXISTS(SELECT 1 FROM public.student_supplemental_lesson_assignments a
  WHERE a.reservation_id=NEW.reservation_id AND a.student_email=v_email AND a.status<>'cancelled' AND a.objective_id IS NOT NULL)
  OR NOT public.supplemental_all_practical_themes_acquired(public.supplemental_report_prior_levels(v_email,v_start,v_now),v_automatic)
  THEN RAISE EXCEPTION 'SUPPLEMENTAL_SUMMARY_ONLY_INVALID'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_supplemental_summary_only_report() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS guard_supplemental_summary_only_report ON public.lesson_reports;
CREATE TRIGGER guard_supplemental_summary_only_report BEFORE INSERT OR UPDATE ON public.lesson_reports
 FOR EACH ROW EXECUTE FUNCTION public.guard_supplemental_summary_only_report();

CREATE OR REPLACE FUNCTION public.guard_supplemental_unit_assessments()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE previous_facts jsonb:='[]'::jsonb; normalized jsonb:='[]'::jsonb; entry jsonb; previous jsonb;
 v_email text:=lower(trim(NEW.student_email)); v_start timestamptz; v_end timestamptz; v_units numeric;
 v_now timestamptz; v_unit integer; v_objective text; v_level integer; v_theme text; v_automatic boolean;
 v_summary_only boolean; v_prior_levels jsonb; new_levels jsonb:='{}'::jsonb;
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
 SELECT s.start_at,s.end_at,coalesce(u.transmission_type='auto',false) OR coalesce(u.forfait,'')~'(^boite-auto$|^tarif-.*-auto-)'
 INTO v_start,v_end,v_automatic FROM public.reservations r JOIN public.slots s ON s.id=r.slot_id
 JOIN public.users u ON lower(u.email)=lower(r.email)
  WHERE r.id=NEW.reservation_id AND lower(r.email)=v_email AND NEW.slot_id=s.id
   AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed');
 IF NOT FOUND THEN RAISE EXCEPTION 'SUPPLEMENTAL_UNIT_ASSESSMENT_INVALID'; END IF;
 v_units:=extract(epoch FROM v_end-v_start)/2700;
 IF v_units NOT BETWEEN 1 AND 64 OR v_units<>trunc(v_units)
  OR (NEW.supplemental_unit_count IS NOT NULL AND NEW.supplemental_unit_count<>v_units)
  THEN RAISE EXCEPTION 'SUPPLEMENTAL_UNIT_ASSESSMENT_INVALID'; END IF;
 SELECT count(*) INTO assignments_count FROM public.student_supplemental_lesson_assignments a
  WHERE a.reservation_id=NEW.reservation_id AND a.student_email=v_email AND a.course_number IS NOT NULL AND a.status<>'cancelled';
 -- Before this release the planner only persisted future assignments. The
 -- authenticated report handler classifies wholly supplemental bookings using
 -- the same catalogue as the UI. An old booking may have missing plan rows.
 IF assignments_count<>v_units AND NOT (assignments_count<v_units AND NEW.supplemental_unit_count IS NOT DISTINCT FROM v_units
  AND EXISTS(SELECT 1 FROM public.users u JOIN public.reservations r ON r.id=NEW.reservation_id AND lower(r.email)=lower(u.email)
   WHERE lower(u.email)=v_email AND u.lesson_unit_minutes=45 AND r.lesson_contract_id IS NOT DISTINCT FROM u.active_lesson_contract_id))
  THEN RAISE EXCEPTION 'SUPPLEMENTAL_UNIT_ASSESSMENT_THEME_UNPREPARED'; END IF;
 FOR previous IN SELECT value FROM jsonb_array_elements(previous_facts) LOOP
  IF NOT NEW.supplemental_unit_assessments @> jsonb_build_array(previous) THEN RAISE EXCEPTION 'SUPPLEMENTAL_UNIT_ASSESSMENT_IMMUTABLE'; END IF;
 END LOOP;
 FOR entry IN SELECT value FROM jsonb_array_elements(NEW.supplemental_unit_assessments) ORDER BY (value->>'unit_index')::integer LOOP
  v_summary_only:=coalesce(entry->'summary_only'='true'::jsonb,false);
  IF jsonb_typeof(entry) IS DISTINCT FROM 'object' OR jsonb_typeof(entry->'unit_index') IS DISTINCT FROM 'number'
   OR (entry->>'unit_index')!~'^[0-9]+$'
   OR (CASE WHEN v_summary_only THEN entry->'objective_id' IS DISTINCT FROM 'null'::jsonb OR entry->'level' IS DISTINCT FROM 'null'::jsonb
      ELSE entry ? 'summary_only' OR jsonb_typeof(entry->'objective_id') IS DISTINCT FROM 'string'
       OR jsonb_typeof(entry->'level') IS DISTINCT FROM 'number' OR entry->>'level' NOT IN ('1','3') END)
   OR EXISTS(SELECT 1 FROM jsonb_object_keys(entry) key WHERE key NOT IN ('unit_index','objective_id','level','assessed_at','summary_only'))
   THEN RAISE EXCEPTION 'SUPPLEMENTAL_UNIT_ASSESSMENT_INVALID'; END IF;
  v_unit:=(entry->>'unit_index')::integer; v_objective:=entry->>'objective_id'; v_level:=(entry->>'level')::integer;
  IF v_unit NOT BETWEEN 1 AND v_units OR v_unit=ANY(seen)
   OR (NOT v_summary_only AND v_objective!~'^c(1_[1-9]|2_[1-8]|3_[1-9])$')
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
   IF (NOT FOUND AND assignments_count=v_units) OR (v_theme IS NOT NULL AND v_theme IS DISTINCT FROM v_objective)
    THEN RAISE EXCEPTION 'SUPPLEMENTAL_UNIT_ASSESSMENT_THEME_UNPREPARED'; END IF;
   IF v_theme IS NULL THEN
    v_prior_levels:=public.supplemental_report_prior_levels(v_email,v_start+(v_unit-1)*interval '45 minutes',v_now)||new_levels;
    IF v_summary_only THEN
     IF coalesce(trim(NEW.summary),'')='' OR coalesce(trim(NEW.next_objective),'')=''
      OR NOT public.supplemental_all_practical_themes_acquired(v_prior_levels,v_automatic)
      THEN RAISE EXCEPTION 'SUPPLEMENTAL_SUMMARY_ONLY_INVALID'; END IF;
    ELSIF (v_automatic AND v_objective='c1_6') OR v_prior_levels->>v_objective='3'
     THEN RAISE EXCEPTION 'SUPPLEMENTAL_UNIT_ASSESSMENT_THEME_UNPREPARED';
    END IF;
   END IF;
   IF NOT v_summary_only THEN new_levels:=new_levels||jsonb_build_object(v_objective,v_level); END IF;
   -- Timestamp is authoritative server evidence, never a caller-provided date.
   entry:=entry||jsonb_build_object('assessed_at',v_now);
  END IF;
  normalized:=normalized||jsonb_build_array(entry);
  IF NOT v_summary_only THEN
   IF NOT v_objective=ANY(targets) THEN targets:=array_append(targets,v_objective); END IF;
   grades:=grades||jsonb_build_object(v_objective,v_level);
  END IF;
 END LOOP;
 NEW.supplemental_unit_assessments:=normalized;
 NEW.supplemental_unit_count:=v_units::integer;
 NEW.target_objective_ids:=to_jsonb(targets);
 NEW.competencies:=grades;
 NEW.updated_at:=v_now;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_supplemental_unit_assessments() FROM PUBLIC,anon,authenticated,service_role;

-- A partial, factual unit report with only a written bilan has no grade yet.
-- Its remaining future units are not an attempted advance preparation.
DROP TRIGGER IF EXISTS guard_supplemental_lesson_preparation ON public.lesson_reports;
CREATE TRIGGER guard_supplemental_lesson_preparation BEFORE INSERT OR UPDATE OF target_objective_ids,competencies,reservation_id,student_email,published
 ON public.lesson_reports FOR EACH ROW
 WHEN (NEW.supplemental_unit_assessments='[]'::jsonb)
 EXECUTE FUNCTION public.guard_supplemental_lesson_preparation();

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
    'attendance',CASE WHEN attendance.reservation_id IS NULL THEN NULL ELSE to_jsonb(attendance)-'reservation_id'-'marked_by' END,
    'attendance_status',coalesce(attendance.status,'unrecorded'),
    'lesson_contract_id',r.lesson_contract_id,'lesson_unit_minutes',to_jsonb(r)->'lesson_unit_minutes',
    'slots',CASE WHEN s.id IS NULL THEN NULL ELSE jsonb_build_object('id',s.id,'start_at',s.start_at,'end_at',s.end_at,
      'instructor',to_jsonb(s)->'instructor','instructor_id',to_jsonb(s)->'instructor_id') END) ORDER BY r.id),'[]'::jsonb) value
  FROM public.reservations r LEFT JOIN public.slots s ON s.id=r.slot_id
  LEFT JOIN public.lesson_attendance attendance ON attendance.reservation_id=r.id WHERE lower(r.email)=lower(trim(p_email))
 ), reports AS (
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'reservation_id',r.reservation_id,'slot_id',r.slot_id,
    'lesson_date',r.lesson_date,'target_objective_ids',r.target_objective_ids,'competencies',r.competencies,
    'supplemental_summary_only',r.supplemental_summary_only,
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

NOTIFY pgrst,'reload schema';
COMMIT;
