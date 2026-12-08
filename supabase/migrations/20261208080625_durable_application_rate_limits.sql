BEGIN;
CREATE TABLE public.application_rate_limits (
    key text PRIMARY KEY CHECK (key ~ '^[0-9a-f]{64}$'),
    count integer NOT NULL CHECK (count >= 0),
    expires_at timestamptz NOT NULL
);
CREATE INDEX application_rate_limits_expiry ON public.application_rate_limits(expires_at);
ALTER TABLE public.application_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.application_rate_limits FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.application_rate_limits TO service_role;

CREATE FUNCTION public.consume_application_rate_limit(p_keys jsonb, p_window_seconds integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE item jsonb; current_count integer; expiry timestamptz;
    request_time timestamptz := clock_timestamp(); retry integer := 0; quota integer;
BEGIN
    IF p_window_seconds IS NULL OR p_window_seconds NOT BETWEEN 1 AND 86400
       OR p_keys IS NULL OR jsonb_typeof(p_keys) <> 'array' OR jsonb_array_length(p_keys) NOT BETWEEN 1 AND 2 THEN
        RAISE EXCEPTION 'INVALID_RATE_POLICY';
    END IF;
    FOR item IN SELECT value FROM jsonb_array_elements(p_keys) ORDER BY value->>'key' LOOP
        quota := (item->>'limit')::integer;
        IF item->>'key' IS NULL OR item->>'key' !~ '^[0-9a-f]{64}$'
           OR quota IS NULL OR quota NOT BETWEEN 1 AND 50000 THEN
            RAISE EXCEPTION 'INVALID_RATE_POLICY';
        END IF;
        INSERT INTO public.application_rate_limits AS counter(key,count,expires_at)
        VALUES (item->>'key',1,request_time + make_interval(secs => p_window_seconds))
        ON CONFLICT (key) DO UPDATE SET
            count = CASE WHEN counter.expires_at <= request_time THEN 1 ELSE least(counter.count + 1, 1000000) END,
            expires_at = CASE WHEN counter.expires_at <= request_time THEN EXCLUDED.expires_at ELSE counter.expires_at END
        RETURNING count,expires_at INTO current_count,expiry;
        IF current_count > quota THEN retry := greatest(retry,ceil(extract(epoch FROM expiry-request_time))::integer,1); END IF;
    END LOOP;
    DELETE FROM public.application_rate_limits WHERE key IN
        (SELECT key FROM public.application_rate_limits WHERE expires_at < request_time ORDER BY expires_at LIMIT 100);
    RETURN jsonb_build_object('allowed',retry=0,'retryAfter',retry);
END $$;
REVOKE ALL ON FUNCTION public.consume_application_rate_limit(jsonb,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_application_rate_limit(jsonb,integer) TO service_role;
COMMIT;
