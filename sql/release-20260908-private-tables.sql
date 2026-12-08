-- Existing admin/server access is preserved; anonymous and student access is closed.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE public.pack_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ants_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_documents ENABLE ROW LEVEL SECURITY;
ALTER POLICY "Allow insert pack_changes" ON public.pack_changes TO authenticated WITH CHECK (public.current_app_role()='admin');
ALTER POLICY "Allow select pack_changes" ON public.pack_changes TO authenticated USING (public.current_app_role()='admin');
ALTER POLICY "Allow update pack_changes" ON public.pack_changes TO authenticated USING (public.current_app_role()='admin') WITH CHECK (public.current_app_role()='admin');
DO $$
DECLARE v_table text;
BEGIN
    FOREACH v_table IN ARRAY ARRAY['pack_changes','ants_notifications','user_documents'] LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=v_table AND policyname='breteuil_admin_only') THEN
            EXECUTE format('CREATE POLICY breteuil_admin_only ON public.%I FOR ALL TO authenticated USING (public.current_app_role()=''admin'') WITH CHECK (public.current_app_role()=''admin'')',v_table);
        ELSE
            EXECUTE format('ALTER POLICY breteuil_admin_only ON public.%I TO authenticated USING (public.current_app_role()=''admin'') WITH CHECK (public.current_app_role()=''admin'')',v_table);
        END IF;
    END LOOP;
END;
$$;
REVOKE ALL ON public.pack_changes,public.ants_notifications,public.user_documents FROM anon;
-- TRUNCATE/REFERENCES/TRIGGER are not filtered by row policies.
REVOKE ALL ON public.pack_changes,public.ants_notifications,public.user_documents FROM authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.pack_changes,public.ants_notifications,public.user_documents TO authenticated;
GRANT ALL ON public.pack_changes,public.ants_notifications,public.user_documents TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
