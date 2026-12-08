-- Prepared locally only. Requests do not alter lessons, balances or calendars.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE IF NOT EXISTS public.instructor_leave_requests(
 id uuid PRIMARY KEY,instructor_id uuid NOT NULL REFERENCES public.instructors(id),
 start_date date NOT NULL,end_date date NOT NULL CHECK(end_date>=start_date),note text NOT NULL DEFAULT '',
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','cancelled')),
 created_at timestamptz NOT NULL DEFAULT now(),requested_by text NOT NULL,
 reviewed_at timestamptz,reviewed_by text,decision_comment text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS instructor_leave_requests_owner ON public.instructor_leave_requests(instructor_id,created_at DESC);
ALTER TABLE public.instructor_leave_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.instructor_leave_requests FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.instructor_leave_request(p_actor_email text,p_actor_role text,p_action text,p_payload jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE teacher public.instructors%ROWTYPE; item public.instructor_leave_requests%ROWTYPE; start_on date;end_on date;request_key uuid;
 actor text:=lower(trim(p_actor_email));minimum_date date:=((now() AT TIME ZONE 'Europe/Paris')::date+interval '2 months')::date;items jsonb;
BEGIN
 IF p_actor_role NOT IN ('instructor','admin') OR coalesce(actor,'')='' THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF p_actor_role='instructor' THEN
  SELECT * INTO teacher FROM public.instructors WHERE lower(trim(email))=actor AND is_active IS DISTINCT FROM false FOR UPDATE;
  IF teacher.id IS NULL THEN RAISE EXCEPTION 'FORBIDDEN';END IF;
 END IF;
 IF p_action='list' THEN
  SELECT coalesce(jsonb_agg(result.value ORDER BY result.created_at DESC),'[]'::jsonb) INTO items FROM(
   SELECT to_jsonb(r)||jsonb_build_object('instructor_name',trim(concat_ws(' ',i.prenom,i.nom))) value,r.created_at
   FROM public.instructor_leave_requests r JOIN public.instructors i ON i.id=r.instructor_id
   WHERE p_actor_role='admin' OR r.instructor_id=teacher.id ORDER BY r.created_at DESC LIMIT 100
  ) result;
  RETURN jsonb_build_object('requests',items,'minimum_start_date',minimum_date);
 END IF;
 BEGIN request_key:=(p_payload->>'request_id')::uuid;EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'INVALID_REQUEST';END;
 IF request_key IS NULL THEN RAISE EXCEPTION 'INVALID_REQUEST'; END IF;
 IF p_action='submit' THEN
  IF p_actor_role<>'instructor' THEN RAISE EXCEPTION 'FORBIDDEN';END IF;
  IF coalesce(p_payload->>'start_date','')!~'^\d{4}-\d{2}-\d{2}$' OR coalesce(p_payload->>'end_date','')!~'^\d{4}-\d{2}-\d{2}$' THEN RAISE EXCEPTION 'INVALID_LEAVE_DATES';END IF;
  BEGIN start_on:=(p_payload->>'start_date')::date;end_on:=(p_payload->>'end_date')::date;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RAISE EXCEPTION 'INVALID_LEAVE_DATES';END;
  IF end_on<start_on THEN RAISE EXCEPTION 'INVALID_LEAVE_DATES';END IF;
  SELECT * INTO item FROM public.instructor_leave_requests WHERE id=request_key;
  IF item.id IS NOT NULL THEN
   IF item.instructor_id<>teacher.id OR item.start_date<>start_on OR item.end_date<>end_on OR item.note<>left(coalesce(p_payload->>'note',''),500) THEN RAISE EXCEPTION 'REQUEST_ID_REUSED';END IF;
   RETURN jsonb_build_object('request',to_jsonb(item),'duplicate',true);
  END IF;
  IF start_on<minimum_date THEN RAISE EXCEPTION 'LEAVE_NOTICE_REQUIRED';END IF;
  IF EXISTS(SELECT 1 FROM public.instructor_leave_requests r WHERE r.instructor_id=teacher.id AND r.status IN ('pending','approved')
   AND daterange(r.start_date,r.end_date,'[]')&&daterange(start_on,end_on,'[]')) THEN RAISE EXCEPTION 'OVERLAPPING_LEAVE_REQUEST';END IF;
  INSERT INTO public.instructor_leave_requests(id,instructor_id,start_date,end_date,note,requested_by)
   VALUES(request_key,teacher.id,start_on,end_on,left(coalesce(p_payload->>'note',''),500),actor) RETURNING * INTO item;
 ELSIF p_action IN ('cancel','review') THEN
  SELECT * INTO item FROM public.instructor_leave_requests WHERE id=request_key FOR UPDATE;
  IF item.id IS NULL OR (p_actor_role<>'admin' AND item.instructor_id IS DISTINCT FROM teacher.id) THEN RAISE EXCEPTION 'FORBIDDEN';END IF;
  IF p_action='cancel' THEN
   IF item.status<>'pending' THEN RAISE EXCEPTION 'LEAVE_ALREADY_REVIEWED';END IF;
   UPDATE public.instructor_leave_requests SET status='cancelled' WHERE id=request_key RETURNING * INTO item;
  ELSE
   IF p_actor_role<>'admin' THEN RAISE EXCEPTION 'FORBIDDEN';END IF;
   IF coalesce(p_payload->>'status','') NOT IN ('approved','rejected') THEN RAISE EXCEPTION 'INVALID_ACTION';END IF;
   IF item.status<>'pending' AND item.status<>p_payload->>'status' THEN RAISE EXCEPTION 'LEAVE_ALREADY_REVIEWED';END IF;
   UPDATE public.instructor_leave_requests SET status=p_payload->>'status',reviewed_at=now(),reviewed_by=actor,decision_comment=left(coalesce(p_payload->>'comment',''),500)
    WHERE id=request_key RETURNING * INTO item;
  END IF;
 ELSE RAISE EXCEPTION 'INVALID_ACTION';END IF;
 RETURN jsonb_build_object('request',to_jsonb(item));
END $$;
REVOKE ALL ON FUNCTION public.instructor_leave_request(text,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.instructor_leave_request(text,text,text,jsonb) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
