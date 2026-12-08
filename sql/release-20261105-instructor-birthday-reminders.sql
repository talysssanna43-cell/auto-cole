BEGIN;

CREATE OR REPLACE FUNCTION public.instructor_birthday_reminders(p_actor_email text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
WITH today AS (
    SELECT (now() AT TIME ZONE 'Europe/Paris')::date AS day
), eligible AS (
    SELECT p.student_id, p.student_name,
           md5(concat_ws(':', 'birthday', p.instructor_id, p.student_id, today.day::text))::uuid AS message_id,
           p.instructor_id
    FROM public.student_instructor_chat_pairs() p
    JOIN public.users u ON u.id = p.student_id
    JOIN public.instructors i ON i.id = p.instructor_id
    CROSS JOIN today
    WHERE p.instructor_email = lower(trim(p_actor_email))
      AND coalesce(to_jsonb(u)->>'is_active', 'true') <> 'false'
      AND u.date_nais::text ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      AND u.date_nais::text < today.day::text
      AND substring(u.date_nais::text FROM 6) = to_char(today.day, 'MM-DD')
      AND EXISTS (
          SELECT 1
          FROM public.reservations r
          JOIN public.slots s ON s.id = r.slot_id
          LEFT JOIN public.lesson_attendance a ON a.reservation_id = r.id
          WHERE lower(trim(r.email)) = p.student_email
            AND s.end_at <= now()
            AND coalesce(r.status, 'upcoming') IN ('upcoming', 'booked', 'pending', 'done', 'completed')
            AND a.status IS DISTINCT FROM 'absent'
            AND (s.instructor_id = i.id OR (
                s.instructor_id IS NULL
                AND lower(trim(s.instructor)) IN (lower(trim(i.prenom)), lower(trim(concat_ws(' ', i.prenom, i.nom))))
                AND NOT EXISTS (
                    SELECT 1 FROM public.instructors other
                    WHERE other.id <> i.id AND lower(trim(s.instructor)) IN (
                        lower(trim(other.prenom)), lower(trim(concat_ws(' ', other.prenom, other.nom)))
                    )
                )
            ))
      )
)
SELECT jsonb_build_object('day', today.day, 'items', coalesce((
    SELECT jsonb_agg(jsonb_build_object('peer_id', 's:' || e.student_id,
                                      'peer_name', e.student_name,
                                      'client_message_id', e.message_id) ORDER BY e.student_name)
    FROM eligible e
    WHERE NOT EXISTS (
        SELECT 1 FROM public.student_instructor_messages m
        WHERE m.sender_role = 'instructor' AND m.sender_id = e.instructor_id::text
          AND m.client_message_id = e.message_id
    )
), '[]'::jsonb))
FROM today
$$;

REVOKE ALL ON FUNCTION public.instructor_birthday_reminders(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.instructor_birthday_reminders(text) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
