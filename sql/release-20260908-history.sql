BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE SCHEMA IF NOT EXISTS breteuil_history;
REVOKE ALL ON SCHEMA breteuil_history FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS breteuil_history.events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    table_name text NOT NULL,
    row_id text,
    operation text NOT NULL,
    old_record jsonb,
    new_record jsonb
);
ALTER TABLE breteuil_history.events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON breteuil_history.events FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION breteuil_history.safe_record(p_table text, p_record jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT CASE WHEN p_table='users' THEN
        (SELECT jsonb_object_agg(key,value) FROM jsonb_each(p_record)
         WHERE key=ANY(ARRAY['id','email','prenom','nom','forfait','lesson_unit_minutes',
            'hours_goal','hours_completed_initial','hours_remaining','transmission_type','created_at']))
        ELSE p_record END;
$$;

CREATE OR REPLACE FUNCTION breteuil_history.capture_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_old jsonb; v_new jsonb;
BEGIN
    IF TG_OP<>'INSERT' THEN v_old:=breteuil_history.safe_record(TG_TABLE_NAME,to_jsonb(OLD)); END IF;
    IF TG_OP<>'DELETE' THEN v_new:=breteuil_history.safe_record(TG_TABLE_NAME,to_jsonb(NEW)); END IF;
    IF v_old IS DISTINCT FROM v_new THEN
        INSERT INTO breteuil_history.events(table_name,row_id,operation,old_record,new_record)
        VALUES(TG_TABLE_NAME,coalesce(v_new->>'id',v_old->>'id'),TG_OP,v_old,v_new);
    END IF;
    RETURN NULL;
END;
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA breteuil_history FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION breteuil_history.capture_truncate()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    EXECUTE format('INSERT INTO breteuil_history.events(table_name,row_id,operation,old_record) SELECT %L,id::text,''TRUNCATE'',breteuil_history.safe_record(%L,to_jsonb(t)) FROM public.%I t',TG_TABLE_NAME,TG_TABLE_NAME,TG_TABLE_NAME);
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION breteuil_history.capture_truncate() FROM PUBLIC, anon, authenticated, service_role;

DO $$
DECLARE name text;
BEGIN
    FOREACH name IN ARRAY ARRAY['users','reservations','slots','sessions'] LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='breteuil_history_capture'
                       AND tgrelid=('public.'||name)::regclass) THEN
            EXECUTE format('CREATE TRIGGER breteuil_history_capture AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION breteuil_history.capture_change()',name);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='breteuil_history_truncate'
                       AND tgrelid=('public.'||name)::regclass) THEN
            EXECUTE format('CREATE TRIGGER breteuil_history_truncate BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION breteuil_history.capture_truncate()',name);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM breteuil_history.events WHERE table_name=name AND operation='SNAPSHOT') THEN
            EXECUTE format('INSERT INTO breteuil_history.events(table_name,row_id,operation,new_record) SELECT %L,id::text,''SNAPSHOT'',breteuil_history.safe_record(%L,to_jsonb(t)) FROM public.%I t',name,name,name);
        END IF;
    END LOOP;
END $$;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM breteuil_history.events WHERE table_name='users'
        AND (new_record ? 'password_hash' OR old_record ? 'password_hash')) THEN
        RAISE EXCEPTION 'SENSITIVE_FIELD_IN_HISTORY';
    END IF;
END $$;
SELECT table_name,count(*) AS snapshots FROM breteuil_history.events WHERE operation='SNAPSHOT' GROUP BY table_name;
COMMIT;
