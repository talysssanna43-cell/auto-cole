BEGIN;
CREATE OR REPLACE FUNCTION public.require_confirmed_lesson_format()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.users u WHERE (u.id=NEW.user_id OR lower(u.email)=lower(NEW.email))
        AND u.lesson_unit_minutes IS NULL AND lower(coalesce(u.forfait,'')) LIKE 'tarif-%') THEN
        RAISE EXCEPTION 'LESSON_FORMAT_REQUIRED';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.require_confirmed_lesson_format() FROM PUBLIC,anon,authenticated,service_role;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='require_confirmed_lesson_format' AND tgrelid='public.reservations'::regclass) THEN
        CREATE TRIGGER require_confirmed_lesson_format BEFORE INSERT ON public.reservations
        FOR EACH ROW EXECUTE FUNCTION public.require_confirmed_lesson_format();
    END IF;
END $$;
COMMIT;
