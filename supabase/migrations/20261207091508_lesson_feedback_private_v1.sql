-- Prepared locally. Adds only private lesson feedback; never changes lessons,
-- balances, attendance, assessments, payments or existing reviews.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE IF NOT EXISTS public.lesson_feedback (
    reservation_id uuid PRIMARY KEY REFERENCES public.reservations(id) ON DELETE CASCADE,
    student_email text NOT NULL CHECK (student_email = lower(trim(student_email))),
    instructor_id uuid REFERENCES public.instructors(id) ON DELETE SET NULL,
    instructor_name text NOT NULL,
    start_at timestamptz NOT NULL,
    end_at timestamptz NOT NULL CHECK (end_at > start_at),
    feeling smallint NOT NULL CHECK (feeling BETWEEN 1 AND 3),
    comment text NOT NULL DEFAULT '' CHECK (char_length(comment) <= 500),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    reviewed_at timestamptz,
    reviewed_by text
);
CREATE INDEX IF NOT EXISTS lesson_feedback_student ON public.lesson_feedback(student_email, end_at DESC);
CREATE INDEX IF NOT EXISTS lesson_feedback_instructor ON public.lesson_feedback(instructor_id, end_at DESC);
CREATE INDEX IF NOT EXISTS lesson_feedback_unread ON public.lesson_feedback(end_at DESC) WHERE reviewed_at IS NULL;
ALTER TABLE public.lesson_feedback ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lesson_feedback FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.lesson_feedback TO service_role;

-- The site's signed sessions are verified by the Netlify endpoint. Browser
-- roles have no table or RPC access, including callers with edited JWT metadata.
CREATE OR REPLACE FUNCTION public.manage_lesson_feedback(
    p_actor_email text, p_actor_role text, p_action text, p_payload jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, public AS $$
DECLARE
    actor text := lower(trim(p_actor_email));
    teacher uuid;
    booking public.reservations%ROWTYPE;
    lesson public.slots%ROWTYPE;
    saved public.lesson_feedback%ROWTYPE;
    selected_id uuid;
    items jsonb;
    offset_value integer := coalesce((p_payload->>'offset')::integer, 0);
    state_filter text := coalesce(p_payload->>'state', 'all');
    feeling_value integer;
    comment_value text;
BEGIN
    IF coalesce(actor, '') = '' OR p_actor_role IS NULL OR p_actor_role NOT IN ('student','instructor','admin') THEN
        RAISE EXCEPTION 'FORBIDDEN';
    END IF;
    IF offset_value < 0 OR offset_value > 10000 OR state_filter NOT IN ('all','unread','improve') THEN
        RAISE EXCEPTION 'INVALID_FEEDBACK_REQUEST';
    END IF;
    IF p_actor_role = 'instructor' THEN
        SELECT id INTO teacher FROM public.instructors WHERE lower(trim(email)) = actor AND is_active IS DISTINCT FROM false;
        IF teacher IS NULL THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
    END IF;
    IF p_action = 'list' AND p_actor_role = 'student' THEN
        SELECT coalesce(jsonb_agg(q.item), '[]'::jsonb) INTO items FROM (
            SELECT jsonb_build_object('reservation_id', r.id, 'start_at', s.start_at, 'end_at', s.end_at,
                'instructor_name', coalesce(s.instructor, 'Ton moniteur'),
                'feedback', CASE WHEN f.reservation_id IS NULL THEN NULL ELSE jsonb_build_object(
                    'feeling', f.feeling, 'comment', f.comment, 'created_at', f.created_at, 'updated_at', f.updated_at) END) item
            FROM public.reservations r JOIN public.slots s ON s.id = r.slot_id
            LEFT JOIN public.lesson_feedback f ON f.reservation_id = r.id AND f.student_email = actor
            WHERE lower(trim(r.email)) = actor AND r.status IN ('upcoming','booked','pending','done','completed')
                AND s.end_at <= now() AND s.end_at > s.start_at
                AND NOT EXISTS (SELECT 1 FROM public.lesson_attendance a WHERE a.reservation_id = r.id AND a.status = 'absent')
            ORDER BY s.end_at DESC, r.id DESC OFFSET offset_value LIMIT 21
        ) q;
        RETURN jsonb_build_object('items', items - 20, 'has_more', jsonb_array_length(items) > 20);
    ELSIF p_action = 'list' AND p_actor_role IN ('admin','instructor') THEN
        SELECT coalesce(jsonb_agg(q.item), '[]'::jsonb) INTO items FROM (
            SELECT jsonb_build_object('reservation_id', f.reservation_id, 'start_at', f.start_at, 'end_at', f.end_at,
                'instructor_name', f.instructor_name, 'student_email', f.student_email,
                'student_name', coalesce((SELECT nullif(trim(concat_ws(' ',u.prenom,u.nom)), '') FROM public.users u
                    WHERE lower(trim(u.email)) = f.student_email LIMIT 1), f.student_email),
                'feedback', jsonb_build_object('feeling', f.feeling, 'comment', f.comment, 'created_at', f.created_at,
                    'updated_at', f.updated_at, 'reviewed_at', f.reviewed_at)) item
            FROM public.lesson_feedback f
            WHERE (p_actor_role = 'admin' OR f.instructor_id = teacher)
                AND (state_filter <> 'unread' OR f.reviewed_at IS NULL)
                AND (state_filter <> 'improve' OR f.feeling = 1)
            ORDER BY f.end_at DESC, f.reservation_id DESC OFFSET offset_value LIMIT 21
        ) q;
        RETURN jsonb_build_object('items', items - 20, 'has_more', jsonb_array_length(items) > 20);
    END IF;
    selected_id := (p_payload->>'reservation_id')::uuid;
    IF selected_id IS NULL THEN RAISE EXCEPTION 'INVALID_FEEDBACK_REQUEST'; END IF;
    IF p_action = 'review' AND p_actor_role IN ('admin','instructor') THEN
        UPDATE public.lesson_feedback SET reviewed_at = now(), reviewed_by = actor
            WHERE reservation_id = selected_id AND (p_actor_role = 'admin' OR instructor_id = teacher)
            RETURNING * INTO saved;
        IF saved.reservation_id IS NULL THEN RAISE EXCEPTION 'FEEDBACK_NOT_FOUND'; END IF;
        RETURN jsonb_build_object('reviewed', true);
    END IF;
    IF p_action <> 'submit' OR p_actor_role <> 'student' THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
    feeling_value := (p_payload->>'feeling')::integer;
    comment_value := trim(coalesce(p_payload->>'comment', ''));
    IF feeling_value IS NULL OR feeling_value NOT BETWEEN 1 AND 3 OR char_length(comment_value) > 500 THEN
        RAISE EXCEPTION 'INVALID_FEEDBACK_REQUEST';
    END IF;
    -- Same transaction lock as attendance: an absence/cancellation cannot race
    -- the eligibility decision. No existing course data is written here.
    PERFORM pg_advisory_xact_lock(20260908, 1);
    SELECT * INTO booking FROM public.reservations WHERE id = selected_id AND lower(trim(email)) = actor FOR SHARE;
    IF booking.id IS NULL THEN RAISE EXCEPTION 'LESSON_NOT_ELIGIBLE'; END IF;
    SELECT * INTO lesson FROM public.slots WHERE id = booking.slot_id FOR SHARE;
    IF booking.status IS NULL OR booking.status NOT IN ('upcoming','booked','pending','done','completed') OR lesson.id IS NULL
        OR lesson.end_at > now() OR lesson.end_at <= lesson.start_at OR lesson.end_at IS NULL OR lesson.start_at IS NULL
        OR EXISTS (SELECT 1 FROM public.lesson_attendance WHERE reservation_id = selected_id AND status = 'absent') THEN
        RAISE EXCEPTION 'LESSON_NOT_ELIGIBLE';
    END IF;
    -- An ambiguous legacy name is deliberately admin-only, never assigned to
    -- one of several instructors sharing that name.
    SELECT (array_agg(i.id))[1] INTO teacher FROM public.instructors i
        WHERE lower(trim(lesson.instructor)) IN (lower(trim(i.prenom)),lower(trim(concat_ws(' ', i.prenom, i.nom))))
        HAVING count(*) = 1;
    INSERT INTO public.lesson_feedback(reservation_id,student_email,instructor_id,instructor_name,start_at,end_at,feeling,comment)
        VALUES(selected_id,actor,teacher,coalesce(lesson.instructor,'Moniteur'),lesson.start_at,lesson.end_at,feeling_value,comment_value)
        ON CONFLICT(reservation_id) DO UPDATE SET feeling = excluded.feeling, comment = excluded.comment,
            updated_at = now(), reviewed_at = NULL, reviewed_by = NULL
        WHERE lesson_feedback.student_email = actor AND
            (lesson_feedback.feeling IS DISTINCT FROM excluded.feeling OR lesson_feedback.comment IS DISTINCT FROM excluded.comment);
    SELECT * INTO saved FROM public.lesson_feedback WHERE reservation_id = selected_id AND student_email = actor;
    IF saved.reservation_id IS NULL THEN RAISE EXCEPTION 'LESSON_NOT_ELIGIBLE'; END IF;
    RETURN jsonb_build_object('feedback', jsonb_build_object('feeling',saved.feeling,'comment',saved.comment,
        'created_at',saved.created_at,'updated_at',saved.updated_at));
END;
$$;
REVOKE ALL ON FUNCTION public.manage_lesson_feedback(text,text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.manage_lesson_feedback(text,text,text,jsonb) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
