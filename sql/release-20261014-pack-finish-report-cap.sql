-- Install after release-20261014-pack-finish.sql. No historical report is rewritten.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
ALTER TABLE public.lesson_reports ADD COLUMN IF NOT EXISTS refinement_course_assignments jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE OR REPLACE FUNCTION public.guard_refinement_lesson_report()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE ctx jsonb; old_assignments jsonb:='[]'::jsonb; assignments jsonb; acquired text[];
 course_numbers integer[]; used_numbers integer[]:='{}'; used_ids text[]:='{}'; entry jsonb;
 theme text; n integer; free_course integer; item_count integer;
BEGIN
 -- The same lock as booking and finish-choice changes gives this report a stable course ordinal.
 PERFORM pg_advisory_xact_lock(20260908,1);
 IF NOT EXISTS(SELECT 1 FROM public.users u JOIN public.student_pack_finish_choices c
   ON c.student_email=lower(u.email) AND c.cycle_key=coalesce(u.active_lesson_contract_id::text,'initial:'||lower(u.email)||':'||u.forfait)
   WHERE lower(u.email)=lower(NEW.student_email) AND c.choice='refinement') THEN RETURN NEW; END IF;
 ctx:=public.pack_finish_lesson_context(NEW.student_email,NEW.slot_id);
 IF NOT coalesce((ctx->>'in_final_pair')::boolean,false) OR ctx->>'choice'<>'refinement' THEN RETURN NEW; END IF;
 SELECT array_agg(value::integer ORDER BY value::integer) INTO course_numbers FROM jsonb_array_elements_text(ctx->'course_numbers');
 IF course_numbers IS NULL OR cardinality(course_numbers) NOT BETWEEN 1 AND 2 THEN RAISE EXCEPTION 'REFINEMENT_ASSIGNMENTS_INVALID'; END IF;
 IF TG_OP='UPDATE' THEN old_assignments:=coalesce(OLD.refinement_course_assignments,'[]'::jsonb); END IF;
 assignments:=coalesce(NEW.refinement_course_assignments,'[]'::jsonb);
 IF jsonb_typeof(assignments) IS DISTINCT FROM 'array' OR jsonb_typeof(old_assignments) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'REFINEMENT_ASSIGNMENTS_INVALID'; END IF;
 SELECT array_agg(DISTINCT t) INTO acquired FROM jsonb_array_elements_text(coalesce(NEW.target_objective_ids,'[]'::jsonb)) t
   WHERE NEW.competencies->>t='3';
 -- Retain an already used course even if a later correction changes its assessment.
 IF NOT assignments @> old_assignments THEN RAISE EXCEPTION 'REFINEMENT_ASSIGNMENTS_INVALID'; END IF;
 FOR entry IN SELECT value FROM jsonb_array_elements(assignments) LOOP
   IF jsonb_typeof(entry) IS DISTINCT FROM 'object' OR jsonb_typeof(entry->'course_number') IS DISTINCT FROM 'number'
     OR (entry->>'course_number')!~'^[0-9]+$' OR jsonb_typeof(entry->'objective_id') IS DISTINCT FROM 'string'
     OR EXISTS(SELECT 1 FROM jsonb_object_keys(entry) k WHERE k NOT IN ('course_number','objective_id')) THEN RAISE EXCEPTION 'REFINEMENT_ASSIGNMENTS_INVALID'; END IF;
   n:=(entry->>'course_number')::integer; theme:=entry->>'objective_id';
   IF NOT n=ANY(course_numbers) OR n=ANY(used_numbers) OR theme=ANY(used_ids)
     OR theme!~'^c[123]_[1-9]$'
     OR NOT (theme=ANY(coalesce(acquired,'{}'::text[])) OR EXISTS(SELECT 1 FROM jsonb_array_elements(old_assignments) v WHERE v->>'objective_id'=theme))
     THEN RAISE EXCEPTION 'REFINEMENT_ASSIGNMENTS_INVALID'; END IF;
   used_numbers:=array_append(used_numbers,n); used_ids:=array_append(used_ids,theme);
 END LOOP;
 FOREACH theme IN ARRAY coalesce(acquired,'{}'::text[]) LOOP
   IF NOT theme=ANY(used_ids) THEN
     SELECT number INTO free_course FROM unnest(course_numbers) number WHERE NOT number=ANY(used_numbers) ORDER BY number LIMIT 1;
     IF free_course IS NULL THEN RAISE EXCEPTION 'REFINEMENT_THEME_LIMIT'; END IF;
     assignments:=assignments||jsonb_build_array(jsonb_build_object('course_number',free_course,'objective_id',theme));
     used_numbers:=array_append(used_numbers,free_course); used_ids:=array_append(used_ids,theme);
   END IF;
 END LOOP;
 item_count:=jsonb_array_length(assignments);
 IF item_count>cardinality(course_numbers) THEN RAISE EXCEPTION 'REFINEMENT_THEME_LIMIT'; END IF;
 NEW.refinement_course_assignments:=assignments;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_refinement_lesson_report ON public.lesson_reports;
CREATE TRIGGER guard_refinement_lesson_report BEFORE INSERT OR UPDATE OF competencies,target_objective_ids,refinement_course_assignments,slot_id,student_email
 ON public.lesson_reports FOR EACH ROW EXECUTE FUNCTION public.guard_refinement_lesson_report();
REVOKE ALL ON FUNCTION public.guard_refinement_lesson_report() FROM PUBLIC,anon,authenticated;
COMMIT;
