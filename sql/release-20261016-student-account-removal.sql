-- Installs capabilities only. Does not remove or archive any existing account.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS account_deleted_at timestamptz;
CREATE TABLE IF NOT EXISTS public.student_account_removals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id bigint NOT NULL UNIQUE,
 email text, mode text NOT NULL CHECK(mode IN ('deleted','archived')),
 actor text NOT NULL, request_revision text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.student_account_removals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.student_account_removals FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.student_account_removals TO service_role;

CREATE OR REPLACE FUNCTION public.student_account_removal_info(p_user_id bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $remove$
DECLARE u public.users%ROWTYPE; item record; clause text; n bigint; counts jsonb:='{}'; future_count bigint; activity boolean;
BEGIN
 SELECT * INTO u FROM public.users WHERE id=p_user_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND'; END IF;
 IF coalesce(u.is_admin,false) OR coalesce(u.is_moniteur,false) OR coalesce(u.is_instructor,false)
    OR EXISTS(SELECT 1 FROM public.instructors WHERE lower(trim(email))=lower(trim(u.email))) THEN RAISE EXCEPTION 'PROTECTED_ACCOUNT'; END IF;
 IF u.account_deleted_at IS NOT NULL THEN RAISE EXCEPTION 'ACCOUNT_ALREADY_REMOVED'; END IF;
 FOR item IN SELECT c.table_name,array_agg(c.column_name::text ORDER BY c.column_name) columns
    FROM information_schema.columns c JOIN information_schema.tables t USING(table_catalog,table_schema,table_name)
    WHERE c.table_schema='public' AND t.table_type='BASE TABLE'
      AND c.table_name NOT IN ('users','student_account_removals')
      AND c.column_name IN ('user_id','student_id','email','user_email','student_email','customer_email')
    GROUP BY c.table_name ORDER BY c.table_name LOOP
    SELECT string_agg(CASE WHEN x IN ('user_id','student_id') THEN format('(to_jsonb(t)->>%L)=$2',x)
       ELSE format('lower(trim(to_jsonb(t)->>%L))=$1',x) END,' OR ') INTO clause FROM unnest(item.columns) x;
    EXECUTE format('SELECT count(*) FROM public.%I t WHERE %s',item.table_name,clause)
       INTO n USING lower(trim(u.email)),u.id::text;
    IF n>0 THEN counts:=counts||jsonb_build_object(item.table_name,n); END IF;
 END LOOP;
 SELECT count(*) INTO future_count FROM public.reservations r JOIN public.slots s ON s.id=r.slot_id
   WHERE lower(trim(r.email))=lower(trim(u.email)) AND s.end_at>now()
     AND coalesce(r.status,'upcoming') IN ('upcoming','booked','pending');
 activity:=counts<>'{}'::jsonb OR nullif(trim(u.forfait),'') IS NOT NULL OR coalesce(u.hours_goal,0)>0
    OR coalesce(u.documents,'{}'::jsonb) NOT IN ('{}'::jsonb,'null'::jsonb);
 RETURN jsonb_build_object('id',u.id::text,'email',u.email,'name',trim(concat_ws(' ',u.prenom,u.nom)),
   'mode',CASE WHEN activity THEN 'archived' ELSE 'deleted' END,'related_records',counts,'future_reservations',future_count,
   'revision',md5(to_jsonb(u)::text||counts::text||future_count::text));
END;
$remove$;

CREATE OR REPLACE FUNCTION public.admin_remove_student_account(p_user_id bigint,p_expected_email text,p_revision text,p_actor text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $remove$
DECLARE u public.users%ROWTYPE; info jsonb; item record; previous public.student_account_removals%ROWTYPE;
BEGIN
 PERFORM pg_advisory_xact_lock(20260908,1);
 IF nullif(trim(p_actor),'') IS NULL THEN RAISE EXCEPTION 'ADMIN_REQUIRED'; END IF;
 SELECT * INTO previous FROM public.student_account_removals WHERE user_id=p_user_id;
 IF FOUND AND previous.actor=lower(trim(p_actor)) AND previous.request_revision=p_revision THEN
    RETURN jsonb_build_object('ok',true,'id',p_user_id::text,'email',p_expected_email,'mode',previous.mode);
 END IF;
 SELECT * INTO u FROM public.users WHERE id=p_user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND'; END IF;
 IF lower(trim(u.email))=lower(trim(p_actor)) THEN RAISE EXCEPTION 'PROTECTED_ACCOUNT'; END IF;
 IF lower(trim(u.email)) IS DISTINCT FROM lower(trim(p_expected_email)) THEN RAISE EXCEPTION 'STUDENT_REMOVAL_STALE'; END IF;
 -- Serialize the final activity check with inserts, payments and reservations.
 FOR item IN SELECT DISTINCT table_name FROM information_schema.columns
    WHERE table_schema='public' AND table_name NOT IN ('users','student_account_removals')
      AND column_name IN ('user_id','student_id','email','user_email','student_email','customer_email')
      AND table_name IN(SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE')
    ORDER BY table_name LOOP
    EXECUTE format('LOCK TABLE public.%I IN SHARE ROW EXCLUSIVE MODE',item.table_name);
 END LOOP;
 info:=public.student_account_removal_info(p_user_id);
 IF info->>'revision' IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'STUDENT_REMOVAL_STALE'; END IF;
 IF (info->>'future_reservations')::bigint>0 THEN RAISE EXCEPTION 'STUDENT_HAS_FUTURE_RESERVATIONS'; END IF;
 IF info->>'mode'='deleted' THEN
    -- There are no related records. A foreign-key failure still rolls everything back.
    DELETE FROM public.users WHERE id=p_user_id;
 ELSE
    -- Keep teaching/accounting history and prevent password or legacy-password login.
    UPDATE public.users SET account_deleted_at=now(),password_hash=NULL WHERE id=p_user_id;
    UPDATE public.inscription_notifications SET user_password=NULL WHERE lower(trim(user_email))=lower(trim(u.email));
 END IF;
 INSERT INTO public.student_account_removals(user_id,email,mode,actor,request_revision)
   VALUES(p_user_id,CASE WHEN info->>'mode'='archived' THEN u.email ELSE NULL END,info->>'mode',lower(trim(p_actor)),p_revision);
 RETURN jsonb_build_object('ok',true,'id',p_user_id::text,'email',u.email,'mode',info->>'mode');
END;
$remove$;
REVOKE ALL ON FUNCTION public.student_account_removal_info(bigint),public.admin_remove_student_account(bigint,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.student_account_removal_info(bigint),public.admin_remove_student_account(bigint,text,text,text) TO service_role;
-- Keep the installed booking guards; add only the archived-account check.
DO $guard$ DECLARE definition text; anchor text:= 'IF NOT FOUND THEN RAISE EXCEPTION ''STUDENT_NOT_FOUND''; END IF;'; BEGIN
 IF to_regprocedure('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)') IS NULL THEN RETURN; END IF;
 definition:=pg_get_functiondef('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)'::regprocedure);
 IF position('STUDENT_ACCOUNT_REMOVAL_20261016' IN definition)>0 THEN RETURN; END IF;
 IF (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 THEN RAISE EXCEPTION 'REMOVAL_BOOKING_GUARD_REQUIRES_REVIEW'; END IF;
 EXECUTE replace(definition,anchor,anchor||E'\n    -- STUDENT_ACCOUNT_REMOVAL_20261016\n    IF v_user.account_deleted_at IS NOT NULL THEN RAISE EXCEPTION ''ACCOUNT_DISABLED''; END IF;');
END $guard$;
NOTIFY pgrst,'reload schema';
COMMIT;
