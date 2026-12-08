-- Prepared locally only. Attendance never changes a reservation, slot, credit,
-- lesson balance, report, competency or existing historical record.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $$ BEGIN
 IF to_regclass('public.lesson_reports') IS NULL OR to_regclass('public.student_supplemental_lesson_assignments') IS NULL
   OR to_regprocedure('public.supplemental_transferred_mock_slot_ids(text)') IS NULL THEN
   RAISE EXCEPTION 'ATTENDANCE_PREREQUISITES_REQUIRED';
 END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.lesson_attendance (
    reservation_id uuid PRIMARY KEY REFERENCES public.reservations(id) ON DELETE CASCADE,
    status text NOT NULL CHECK(status IN ('absent','present')),
    marked_at timestamptz NOT NULL DEFAULT now(),
    marked_by text NOT NULL,
    actor_role text NOT NULL CHECK(actor_role IN ('admin','instructor'))
);
CREATE TABLE IF NOT EXISTS public.lesson_attendance_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    reservation_id uuid NOT NULL,
    student_email text NOT NULL, slot_id uuid NOT NULL, start_at timestamptz, end_at timestamptz, instructor text,
    previous_status text CHECK(previous_status IN ('absent','present')),
    status text NOT NULL CHECK(status IN ('absent','present')),
    marked_at timestamptz NOT NULL DEFAULT now(),
    marked_by text NOT NULL,
    actor_role text NOT NULL CHECK(actor_role IN ('admin','instructor'))
);
CREATE INDEX IF NOT EXISTS lesson_attendance_events_reservation ON public.lesson_attendance_events(reservation_id,marked_at);
ALTER TABLE public.lesson_attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lesson_attendance_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lesson_attendance,public.lesson_attendance_events FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.lesson_attendance,public.lesson_attendance_events TO service_role;

-- Match the distinction used by isLessonPreparation(): a saved theme with no
-- assessment is preparation, while a published grade or legacy actual report is evidence.
CREATE OR REPLACE FUNCTION public.lesson_report_is_assessment(p_report jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
 SELECT coalesce((p_report->>'published')::boolean,false) AND CASE
   WHEN coalesce(p_report->>'supplemental_unit_count','0') ~ '^[1-9][0-9]*$'
     THEN jsonb_array_length(coalesce(p_report->'supplemental_unit_assessments','[]'::jsonb))>0
   ELSE jsonb_array_length(coalesce(p_report->'target_objective_ids','[]'::jsonb))=0
     OR EXISTS(SELECT 1 FROM jsonb_each(coalesce(p_report->'competencies','{}'::jsonb)) value
         WHERE value.value NOT IN ('0'::jsonb,'"0"'::jsonb,'null'::jsonb)) END;
$$;

CREATE OR REPLACE FUNCTION public.record_lesson_attendance(
 p_reservation_id uuid,p_slot_id uuid,p_actor_email text,p_actor_role text,p_action text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE booking public.reservations%ROWTYPE; lesson public.slots%ROWTYPE;
 teacher public.instructors%ROWTYPE; mark public.lesson_attendance%ROWTYPE;
 requested text; blocked_reason text; actor text:=lower(trim(p_actor_email)); v_now timestamptz:=now();
BEGIN
 IF p_actor_role IS NULL OR p_actor_role NOT IN ('admin','instructor') OR coalesce(actor,'')='' THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF p_action IS NOT NULL AND p_action NOT IN ('absent','undo') THEN RAISE EXCEPTION 'INVALID_ACTION'; END IF;
 PERFORM pg_advisory_xact_lock(20260908,1);
 IF p_reservation_id IS NULL THEN
   IF p_slot_id IS NULL THEN RAISE EXCEPTION 'INVALID_LESSON'; END IF;
   IF (SELECT count(*) FROM public.reservations WHERE slot_id=p_slot_id
       AND coalesce(status,'upcoming') IN ('upcoming','booked','pending','done','completed'))<>1
       THEN RAISE EXCEPTION 'LESSON_NOT_FOUND'; END IF;
   SELECT * INTO booking FROM public.reservations WHERE slot_id=p_slot_id
     AND coalesce(status,'upcoming') IN ('upcoming','booked','pending','done','completed') FOR UPDATE;
 ELSE
   SELECT * INTO booking FROM public.reservations WHERE id=p_reservation_id FOR UPDATE;
 END IF;
 IF booking.id IS NULL OR (p_slot_id IS NOT NULL AND booking.slot_id IS DISTINCT FROM p_slot_id)
   THEN RAISE EXCEPTION 'LESSON_NOT_FOUND'; END IF;
 SELECT * INTO lesson FROM public.slots WHERE id=booking.slot_id;
 IF lesson.id IS NULL THEN RAISE EXCEPTION 'LESSON_NOT_FOUND'; END IF;
 IF p_actor_role='instructor' THEN
   SELECT * INTO teacher FROM public.instructors WHERE lower(trim(email))=actor AND is_active IS DISTINCT FROM false;
   IF teacher.id IS NULL THEN RAISE EXCEPTION 'ACCOUNT_DISABLED'; END IF;
   IF nullif(to_jsonb(lesson)->>'instructor_id','') IS NOT NULL THEN
     IF to_jsonb(lesson)->>'instructor_id'<>teacher.id::text THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
   ELSIF lower(trim(coalesce(lesson.instructor,''))) NOT IN
     (lower(trim(coalesce(teacher.prenom,''))),lower(trim(coalesce(teacher.prenom,'')||' '||coalesce(teacher.nom,''))))
     THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
   IF nullif(to_jsonb(lesson)->>'instructor_id','') IS NULL AND (SELECT count(*) FROM public.instructors possible
       WHERE possible.is_active IS DISTINCT FROM false AND lower(trim(coalesce(lesson.instructor,''))) IN
         (lower(trim(coalesce(possible.prenom,''))),lower(trim(coalesce(possible.prenom,'')||' '||coalesce(possible.nom,'')))))<>1
       THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 END IF;
 SELECT * INTO mark FROM public.lesson_attendance WHERE reservation_id=booking.id;
 IF p_action IS NOT NULL THEN
   IF coalesce(booking.status,'upcoming') NOT IN ('upcoming','booked','pending','done','completed')
     THEN RAISE EXCEPTION 'LESSON_NOT_BOOKED'; END IF;
   IF p_action='absent' AND (lesson.start_at IS NULL OR lesson.start_at>v_now) THEN RAISE EXCEPTION 'LESSON_NOT_STARTED'; END IF;
   requested:=CASE WHEN p_action='absent' THEN 'absent' ELSE 'present' END;
   IF requested='absent' AND (EXISTS(SELECT 1 FROM public.lesson_reports report
       WHERE report.reservation_id=booking.id AND public.lesson_report_is_assessment(to_jsonb(report)))
       OR public.supplemental_transferred_mock_slot_ids(booking.email) @> jsonb_build_array(lesson.id::text))
       THEN RAISE EXCEPTION 'LESSON_ALREADY_ASSESSED'; END IF;
   IF (requested='absent' AND mark.status IS DISTINCT FROM 'absent') OR (requested='present' AND mark.status='absent') THEN
     INSERT INTO public.lesson_attendance_events(reservation_id,student_email,slot_id,start_at,end_at,instructor,previous_status,status,marked_at,marked_by,actor_role)
       VALUES(booking.id,lower(trim(booking.email)),lesson.id,lesson.start_at,lesson.end_at,lesson.instructor,mark.status,requested,v_now,actor,p_actor_role);
     INSERT INTO public.lesson_attendance(reservation_id,status,marked_at,marked_by,actor_role)
       VALUES(booking.id,requested,v_now,actor,p_actor_role)
       ON CONFLICT(reservation_id) DO UPDATE SET status=EXCLUDED.status,marked_at=EXCLUDED.marked_at,
         marked_by=EXCLUDED.marked_by,actor_role=EXCLUDED.actor_role RETURNING * INTO mark;
   END IF;
 END IF;
 blocked_reason:=CASE WHEN lesson.start_at IS NULL OR lesson.start_at>v_now THEN 'LESSON_NOT_STARTED'
     WHEN coalesce(booking.status,'upcoming') NOT IN ('upcoming','booked','pending','done','completed') THEN 'LESSON_NOT_BOOKED'
     WHEN EXISTS(SELECT 1 FROM public.lesson_reports report WHERE report.reservation_id=booking.id
       AND public.lesson_report_is_assessment(to_jsonb(report)))
       OR public.supplemental_transferred_mock_slot_ids(booking.email) @> jsonb_build_array(lesson.id::text)
       THEN 'LESSON_ALREADY_ASSESSED' ELSE NULL END;
 RETURN jsonb_build_object('reservation_id',booking.id,'slot_id',lesson.id,'storage_ready',true,
   'attendance',CASE WHEN mark.reservation_id IS NULL THEN NULL ELSE to_jsonb(mark)-'reservation_id' END,
   'attendance_status',coalesce(mark.status,'unrecorded'),
   'lesson',jsonb_build_object('start_at',lesson.start_at,'end_at',lesson.end_at),
   'can_mark_absent',blocked_reason IS NULL,
   'reason',blocked_reason,'can_mark_reason',blocked_reason,
   'can_clear_absent',coalesce(mark.status='absent',false));
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_absent_lesson_assessment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 -- The same reservation lock serializes attendance and assessments, closing the
 -- race where an absence and an assessment would both pass independent reads.
 PERFORM pg_advisory_xact_lock(20260908,1);
 PERFORM id FROM public.reservations WHERE id=NEW.reservation_id FOR UPDATE;
 IF NEW.published IS TRUE AND EXISTS(SELECT 1 FROM public.lesson_attendance
     WHERE reservation_id=NEW.reservation_id AND status='absent') THEN RAISE EXCEPTION 'LESSON_MARKED_ABSENT'; END IF;
 RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_absent_lesson_assessment ON public.lesson_reports;
CREATE TRIGGER guard_absent_lesson_assessment BEFORE INSERT OR UPDATE ON public.lesson_reports
 FOR EACH ROW EXECUTE FUNCTION public.guard_absent_lesson_assessment();

CREATE OR REPLACE FUNCTION public.guard_absent_mock_exam_report()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(20260908,1);
 PERFORM booking.id FROM public.reservations booking WHERE lower(trim(booking.email))=lower(trim(NEW.student_email))
   AND booking.slot_id=ANY(NEW.slot_ids) ORDER BY booking.id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM public.reservations booking JOIN public.lesson_attendance attendance ON attendance.reservation_id=booking.id
   WHERE lower(trim(booking.email))=lower(trim(NEW.student_email)) AND booking.slot_id=ANY(NEW.slot_ids)
     AND attendance.status='absent') THEN RAISE EXCEPTION 'LESSON_MARKED_ABSENT'; END IF;
 RETURN NEW;
END;
$$;
DO $$ BEGIN
 IF to_regclass('public.student_mock_exam_reports') IS NOT NULL THEN
   DROP TRIGGER IF EXISTS guard_absent_mock_exam_report ON public.student_mock_exam_reports;
   CREATE TRIGGER guard_absent_mock_exam_report BEFORE INSERT OR UPDATE ON public.student_mock_exam_reports
     FOR EACH ROW EXECUTE FUNCTION public.guard_absent_mock_exam_report();
 END IF;
END $$;

REVOKE ALL ON FUNCTION public.lesson_report_is_assessment(jsonb),public.record_lesson_attendance(uuid,uuid,text,text,text),
 public.guard_absent_lesson_assessment(),public.guard_absent_mock_exam_report() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_lesson_attendance(uuid,uuid,text,text,text) TO service_role;
-- Include attendance in the source used by both context and optimistic sync MD5.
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
