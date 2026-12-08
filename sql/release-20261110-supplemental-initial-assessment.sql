-- Permit a first actual evaluation on a completed supplemental unit for a
-- carried-over account when its applicable history has no theme to rework.
-- Existing report facts, prepared themes, and credit records are preserved.
BEGIN;

CREATE OR REPLACE FUNCTION public.guard_supplemental_unit_assessments()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE previous_facts jsonb:='[]'::jsonb; normalized jsonb:='[]'::jsonb; entry jsonb; previous jsonb;
 v_email text:=lower(trim(NEW.student_email)); v_start timestamptz; v_end timestamptz; v_units numeric;
 v_now timestamptz; v_unit integer; v_objective text; v_level integer; v_theme text; v_previous_level integer;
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
    v_previous_level:=coalesce(public.supplemental_latest_objective_level(v_email,v_objective,v_now),0);
    IF v_previous_level NOT IN (1,2) AND NOT (v_previous_level=0 AND EXISTS(
     SELECT 1 FROM public.users u JOIN public.reservations r ON r.id=NEW.reservation_id
      AND lower(r.email)=lower(u.email) AND r.lesson_contract_id IS NOT DISTINCT FROM u.active_lesson_contract_id
     CROSS JOIN LATERAL (SELECT coalesce(u.transmission_type='auto',false)
      OR coalesce(u.forfait,'')~'(^boite-auto$|^tarif-.*-auto-)' AS automatic) transmission
     WHERE lower(u.email)=v_email AND u.lesson_unit_minutes=45 AND u.hours_completed_initial>0
      AND (NOT transmission.automatic OR v_objective<>'c1_6')
      AND NOT EXISTS (
       SELECT 1 FROM generate_series(1,3) groups(group_number)
       CROSS JOIN LATERAL generate_series(1,CASE WHEN group_number=2 THEN 8 ELSE 9 END) themes(theme_number)
       WHERE (NOT transmission.automatic OR (group_number,theme_number)<>(1,6))
        AND public.supplemental_latest_objective_level(v_email,format('c%s_%s',group_number,theme_number),v_now) IN (1,2)
      )
    )) THEN RAISE EXCEPTION 'SUPPLEMENTAL_UNIT_ASSESSMENT_THEME_UNPREPARED'; END IF;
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

COMMIT;
