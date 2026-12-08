-- Atomic admin balance additions. No historical backfill.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.admin_balance_adjustments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id uuid NOT NULL UNIQUE,
    user_email text NOT NULL,
    actor_email text NOT NULL,
    units integer NOT NULL CHECK (units BETWEEN 1 AND 20),
    lesson_unit_minutes integer NOT NULL CHECK (lesson_unit_minutes IN (45, 120)),
    before_goal numeric NOT NULL CHECK (before_goal >= 0),
    after_goal numeric NOT NULL CHECK (after_goal > before_goal),
    lesson_contract_id uuid REFERENCES public.lesson_contracts(id),
    notification_id text,
    created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.admin_balance_adjustments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_balance_adjustments FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.admin_balance_adjustments TO service_role;
CREATE INDEX IF NOT EXISTS admin_balance_adjustments_student
    ON public.admin_balance_adjustments(lower(user_email), created_at DESC);

CREATE OR REPLACE FUNCTION public.admin_add_student_hours_atomic(
    p_email text,
    p_units integer,
    p_actor text,
    p_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_user public.users%ROWTYPE;
    v_contract public.lesson_contracts%ROWTYPE;
    v_existing public.admin_balance_adjustments%ROWTYPE;
    v_before numeric;
    v_after numeric;
    v_minutes integer;
    v_notification_id text;
BEGIN
    IF p_request_id IS NULL OR p_units IS NULL OR p_units < 1 OR p_units > 20
        OR coalesce(trim(p_email), '') = '' OR coalesce(trim(p_actor), '') = '' THEN
        RAISE EXCEPTION 'INVALID_BALANCE_ADJUSTMENT';
    END IF;

    SELECT * INTO v_existing
    FROM public.admin_balance_adjustments
    WHERE request_id = p_request_id;
    IF FOUND THEN
        RETURN jsonb_build_object(
            'ok', true,
            'duplicate', true,
            'before_goal', v_existing.before_goal,
            'after_goal', v_existing.after_goal,
            'lesson_unit_minutes', v_existing.lesson_unit_minutes
        );
    END IF;

    PERFORM pg_advisory_xact_lock(20260923, 1);
    SELECT * INTO v_user
    FROM public.users
    WHERE lower(email) = lower(trim(p_email))
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND'; END IF;

    v_minutes := CASE WHEN v_user.lesson_unit_minutes IN (45, 120)
        THEN v_user.lesson_unit_minutes
        ELSE 120
    END;
    v_before := greatest(coalesce(v_user.hours_goal, 0), 0);
    v_after := v_before + p_units;

    IF v_user.active_lesson_contract_id IS NOT NULL THEN
        SELECT * INTO v_contract
        FROM public.lesson_contracts
        WHERE id = v_user.active_lesson_contract_id
          AND lower(user_email) = lower(v_user.email)
          AND status = 'active'
        FOR UPDATE;
        IF NOT FOUND OR v_contract.hours_goal IS DISTINCT FROM v_before
            OR v_contract.lesson_unit_minutes IS DISTINCT FROM v_minutes THEN
            RAISE EXCEPTION 'CONTRACT_BALANCE_MISMATCH';
        END IF;
        UPDATE public.lesson_contracts
        SET hours_goal = v_after
        WHERE id = v_contract.id;
    END IF;

    UPDATE public.users
    SET hours_goal = v_after
    WHERE id = v_user.id;

    INSERT INTO public.inscription_notifications (
        user_email, user_name, hours_purchased, lesson_unit_minutes,
        pack, payment_method, status, created_at
    ) VALUES (
        lower(v_user.email), trim(concat_ws(' ', v_user.prenom, v_user.nom)), p_units, v_minutes,
        'Ajout de solde admin', 'cash', 'approved', now()
    ) RETURNING id::text INTO v_notification_id;

    INSERT INTO public.admin_balance_adjustments (
        request_id, user_email, actor_email, units, lesson_unit_minutes,
        before_goal, after_goal, lesson_contract_id, notification_id
    ) VALUES (
        p_request_id, lower(v_user.email), lower(trim(p_actor)), p_units, v_minutes,
        v_before, v_after, v_user.active_lesson_contract_id, v_notification_id
    );

    RETURN jsonb_build_object(
        'ok', true,
        'duplicate', false,
        'before_goal', v_before,
        'after_goal', v_after,
        'lesson_unit_minutes', v_minutes,
        'lesson_contract_id', v_user.active_lesson_contract_id
    );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_add_student_hours_atomic(text, integer, text, uuid)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_add_student_hours_atomic(text, integer, text, uuid)
    TO service_role;

COMMIT;
