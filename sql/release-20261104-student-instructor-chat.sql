-- Prepared locally. No existing account, lesson, phone number, balance or email is changed.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $$ BEGIN
 IF to_regclass('public.users') IS NULL OR to_regclass('public.instructors') IS NULL
  OR to_regclass('public.reservations') IS NULL OR to_regclass('public.slots') IS NULL
  THEN RAISE EXCEPTION 'CHAT_PREREQUISITES_REQUIRED'; END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.student_instructor_conversations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), student_id bigint NOT NULL, instructor_id uuid NOT NULL,
 student_read_id bigint NOT NULL DEFAULT 0, instructor_read_id bigint NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(), last_message_at timestamptz,
 UNIQUE(student_id,instructor_id)
);
CREATE TABLE IF NOT EXISTS public.student_instructor_messages (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 conversation_id uuid NOT NULL REFERENCES public.student_instructor_conversations(id),
 sender_role text NOT NULL CHECK(sender_role IN ('student','instructor')), sender_id text NOT NULL,
 body text NOT NULL CHECK(length(trim(body)) BETWEEN 1 AND 2000), client_message_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(sender_role,sender_id,client_message_id)
);
CREATE INDEX IF NOT EXISTS student_instructor_messages_thread ON public.student_instructor_messages(conversation_id,id DESC);
CREATE INDEX IF NOT EXISTS student_instructor_messages_rate ON public.student_instructor_messages(sender_role,sender_id,created_at DESC);
CREATE TABLE IF NOT EXISTS public.student_instructor_chat_email_jobs (
 message_id bigint PRIMARY KEY REFERENCES public.student_instructor_messages(id),
 conversation_id uuid NOT NULL REFERENCES public.student_instructor_conversations(id),
 recipient_role text NOT NULL CHECK(recipient_role IN ('student','instructor')),
 recipient_email text NOT NULL, recipient_name text NOT NULL DEFAULT '', sender_name text NOT NULL DEFAULT '',
 sender_role text NOT NULL CHECK(sender_role IN ('student','instructor')),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','failed','needs_review','skipped')),
 attempts int NOT NULL DEFAULT 0, available_at timestamptz NOT NULL DEFAULT now(), locked_at timestamptz,
 first_attempt_at timestamptz, frozen_payload jsonb, sent_at timestamptz, provider_message_id text,
 last_error text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS student_instructor_chat_email_due ON public.student_instructor_chat_email_jobs(status,available_at);
ALTER TABLE public.student_instructor_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_instructor_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_instructor_chat_email_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.student_instructor_conversations,public.student_instructor_messages,public.student_instructor_chat_email_jobs FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE public.student_instructor_messages_id_seq FROM PUBLIC,anon,authenticated,service_role;

-- IDs remain stable when an account's email is corrected. No telephone is projected.
-- Legacy first-name assignment is accepted only when it identifies one active teacher.
CREATE OR REPLACE FUNCTION public.student_instructor_chat_pairs()
RETURNS TABLE(student_id bigint,instructor_id uuid,student_email text,instructor_email text,
 student_name text,instructor_name text,last_lesson_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT u.id,i.id,lower(trim(u.email)),lower(trim(i.email)),trim(concat_ws(' ',u.prenom,u.nom)),trim(concat_ws(' ',i.prenom,i.nom)),max(s.start_at)
 FROM public.reservations r JOIN public.slots s ON s.id=r.slot_id
 JOIN public.users u ON lower(trim(u.email))=lower(trim(r.email))
 JOIN public.instructors i ON s.instructor_id=i.id OR (s.instructor_id IS NULL
   AND lower(trim(s.instructor)) IN (lower(trim(i.prenom)),lower(trim(concat_ws(' ',i.prenom,i.nom))))
   AND NOT EXISTS(SELECT 1 FROM public.instructors other WHERE other.id<>i.id
    AND lower(trim(s.instructor)) IN (lower(trim(other.prenom)),lower(trim(concat_ws(' ',other.prenom,other.nom))))))
 WHERE coalesce(r.status,'upcoming') IN ('upcoming','booked','pending','done','completed')
 AND nullif(to_jsonb(u)->>'account_deleted_at','') IS NULL AND coalesce(to_jsonb(u)->>'is_admin','false')<>'true'
 AND i.is_active IS DISTINCT FROM false AND coalesce(to_jsonb(i)->>'visible_to_students','true')<>'false'
 AND lower(split_part(translate(trim(i.prenom),'ÉéÈèÊêËë','EeEeEeEe'),' ',1)) NOT IN ('eric','daho')
 AND nullif(trim(u.email),'') IS NOT NULL AND nullif(trim(i.email),'') IS NOT NULL
 AND lower(trim(u.email))<>lower(trim(i.email))
 GROUP BY u.id,i.id,u.email,i.email,u.prenom,u.nom,i.prenom,i.nom
$$;

CREATE OR REPLACE FUNCTION public.student_instructor_chat_contact(p_pair jsonb,p_role text,p_conversation jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE last_body text; last_at timestamptz; unread bigint:=0; cursor_id bigint; next_lesson timestamptz;
BEGIN
 IF p_role='student' THEN
  SELECT min(s.start_at) INTO next_lesson
   FROM public.reservations r JOIN public.slots s ON s.id=r.slot_id
   JOIN public.users u ON u.id=(p_pair->>'student_id')::bigint AND lower(trim(u.email))=lower(trim(r.email))
   JOIN public.instructors i ON i.id=(p_pair->>'instructor_id')::uuid
   WHERE coalesce(r.status,'upcoming') IN ('upcoming','booked','pending') AND s.end_at>now()
    AND (s.instructor_id=i.id OR (s.instructor_id IS NULL AND lower(trim(s.instructor)) IN
      (lower(trim(i.prenom)),lower(trim(concat_ws(' ',i.prenom,i.nom))))));
 END IF;
 cursor_id:=coalesce((p_conversation->>CASE WHEN p_role='student' THEN 'student_read_id' ELSE 'instructor_read_id' END)::bigint,0);
 IF p_conversation->>'id' IS NOT NULL THEN
  SELECT body,created_at INTO last_body,last_at FROM public.student_instructor_messages
   WHERE conversation_id=(p_conversation->>'id')::uuid ORDER BY id DESC LIMIT 1;
  SELECT count(*) INTO unread FROM public.student_instructor_messages
   WHERE conversation_id=(p_conversation->>'id')::uuid AND sender_role<>p_role AND id>cursor_id;
 END IF;
 RETURN jsonb_build_object('peer_id',CASE WHEN p_role='student' THEN 'i:'||(p_pair->>'instructor_id') ELSE 's:'||(p_pair->>'student_id') END,
  'peer_name',p_pair->>CASE WHEN p_role='student' THEN 'instructor_name' ELSE 'student_name' END,
  'peer_role',CASE WHEN p_role='student' THEN 'instructor' ELSE 'student' END,
  'conversation_id',p_conversation->>'id','unread_count',unread,'last_message_at',last_at,'last_message_preview',left(last_body,100),
  'next_lesson_at',next_lesson);
END $$;

CREATE OR REPLACE FUNCTION public.student_instructor_chat(p_actor_email text,p_actor_role text,p_action text,p_payload jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
#variable_conflict use_variable
DECLARE actor text:=lower(trim(p_actor_email)); student_id bigint; teacher_id uuid; actor_id text;
 pair record; conversation public.student_instructor_conversations%ROWTYPE; message public.student_instructor_messages%ROWTYPE;
 contact jsonb; contacts jsonb; records jsonb; body_value text; client_id uuid; before_id bigint; after_id bigint; read_id bigint;
 conv_id uuid; peer text; row_count bigint; duplicate boolean:=false; before_next text; more boolean:=false;
BEGIN
 IF p_actor_role NOT IN ('student','instructor') OR coalesce(actor,'')='' THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF p_action NOT IN ('contacts','thread','send','read') THEN RAISE EXCEPTION 'INVALID_ACTION'; END IF;
 IF p_actor_role='student' THEN
  SELECT count(*) INTO row_count FROM public.users u WHERE lower(trim(u.email))=actor AND nullif(to_jsonb(u)->>'account_deleted_at','') IS NULL AND coalesce(to_jsonb(u)->>'is_admin','false')<>'true';
  IF row_count<>1 THEN RAISE EXCEPTION 'ACCOUNT_DISABLED'; END IF;
  SELECT u.id INTO student_id FROM public.users u WHERE lower(trim(u.email))=actor AND nullif(to_jsonb(u)->>'account_deleted_at','') IS NULL;
  actor_id:=student_id::text;
 ELSE
  SELECT count(*) INTO row_count FROM public.instructors i WHERE lower(trim(i.email))=actor AND i.is_active IS DISTINCT FROM false
   AND lower(split_part(translate(trim(i.prenom),'ÉéÈèÊêËë','EeEeEeEe'),' ',1)) NOT IN ('eric','daho');
  IF row_count<>1 THEN RAISE EXCEPTION 'ACCOUNT_DISABLED'; END IF;
  SELECT i.id INTO teacher_id FROM public.instructors i WHERE lower(trim(i.email))=actor;
  actor_id:=teacher_id::text;
 END IF;
 IF p_action='contacts' THEN
  SELECT coalesce(jsonb_agg(allowed.contact ORDER BY allowed.last_at DESC NULLS LAST,allowed.lesson_at DESC),'[]'::jsonb) INTO contacts FROM (
   SELECT public.student_instructor_chat_contact(to_jsonb(p),p_actor_role,to_jsonb(c)) contact,c.last_message_at last_at,p.last_lesson_at lesson_at
   FROM public.student_instructor_chat_pairs() p LEFT JOIN public.student_instructor_conversations c ON c.student_id=p.student_id AND c.instructor_id=p.instructor_id
   WHERE (p_actor_role='student' AND p.student_id=student_id) OR (p_actor_role='instructor' AND p.instructor_id=teacher_id)
   ORDER BY c.last_message_at DESC NULLS LAST,p.last_lesson_at DESC LIMIT 200
  ) allowed;
  RETURN jsonb_build_object('viewer_role',p_actor_role,'contacts',contacts,'storage_ready',true);
 END IF;
 IF p_payload->>'conversation_id' IS NOT NULL THEN
  conv_id:=(p_payload->>'conversation_id')::uuid;
  SELECT * INTO conversation FROM public.student_instructor_conversations c WHERE c.id=conv_id;
  IF conversation.id IS NULL OR (p_actor_role='student' AND conversation.student_id<>student_id)
    OR (p_actor_role='instructor' AND conversation.instructor_id<>teacher_id) THEN RAISE EXCEPTION 'CHAT_NOT_ALLOWED'; END IF;
  IF p_actor_role='student' THEN teacher_id:=conversation.instructor_id; ELSE student_id:=conversation.student_id; END IF;
 ELSE
  peer:=p_payload->>'peer_id';
  IF p_actor_role='student' THEN
   IF coalesce(peer,'') !~* '^i:[0-9a-f-]{36}$' THEN RAISE EXCEPTION 'INVALID_CHAT_REQUEST'; END IF;
   teacher_id:=substr(peer,3)::uuid;
  ELSIF p_payload->>'student_email' IS NOT NULL THEN
   SELECT u.id INTO student_id FROM public.users u WHERE lower(trim(u.email))=lower(trim(p_payload->>'student_email')) AND nullif(to_jsonb(u)->>'account_deleted_at','') IS NULL;
  ELSE
   IF coalesce(peer,'') !~ '^s:[1-9][0-9]*$' THEN RAISE EXCEPTION 'INVALID_CHAT_REQUEST'; END IF;
   student_id:=substr(peer,3)::bigint;
  END IF;
 END IF;
 SELECT * INTO pair FROM public.student_instructor_chat_pairs() p WHERE p.student_id=student_id AND p.instructor_id=teacher_id;
 IF pair.student_id IS NULL THEN RAISE EXCEPTION 'CHAT_NOT_ALLOWED'; END IF;
 IF conversation.id IS NULL THEN SELECT * INTO conversation FROM public.student_instructor_conversations c WHERE c.student_id=student_id AND c.instructor_id=teacher_id; END IF;
 IF p_action='send' THEN
  body_value:=trim(coalesce(p_payload->>'body','')); client_id:=(p_payload->>'client_message_id')::uuid;
  IF length(body_value)=0 THEN RAISE EXCEPTION 'MESSAGE_REQUIRED'; END IF;
  IF length(body_value)>2000 THEN RAISE EXCEPTION 'MESSAGE_TOO_LONG'; END IF;
  IF client_id IS NULL THEN RAISE EXCEPTION 'INVALID_CHAT_REQUEST'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('chat-sender:'||p_actor_role||':'||actor_id,0));
  PERFORM pg_advisory_xact_lock(hashtextextended('student-instructor-chat:'||student_id::text||':'||teacher_id::text,0));
  SELECT * INTO message FROM public.student_instructor_messages m WHERE m.sender_role=p_actor_role AND m.sender_id=actor_id AND m.client_message_id=client_id;
  IF message.id IS NOT NULL THEN
   SELECT * INTO conversation FROM public.student_instructor_conversations c WHERE c.id=message.conversation_id;
   IF conversation.student_id<>student_id OR conversation.instructor_id<>teacher_id OR message.body<>body_value THEN RAISE EXCEPTION 'MESSAGE_ID_REUSED'; END IF;
   duplicate:=true;
  ELSE
   IF (SELECT count(*) FROM public.student_instructor_messages m WHERE m.sender_role=p_actor_role AND m.sender_id=actor_id AND m.created_at>now()-interval '1 minute')>=30
     OR (SELECT count(*) FROM public.student_instructor_messages m WHERE m.sender_role=p_actor_role AND m.sender_id=actor_id AND m.created_at>now()-interval '1 day')>=500 THEN RAISE EXCEPTION 'MESSAGE_RATE_LIMIT'; END IF;
   INSERT INTO public.student_instructor_conversations(student_id,instructor_id) VALUES(student_id,teacher_id)
    ON CONFLICT ON CONSTRAINT student_instructor_conversations_student_id_instructor_id_key DO UPDATE SET student_id=EXCLUDED.student_id RETURNING * INTO conversation;
   INSERT INTO public.student_instructor_messages(conversation_id,sender_role,sender_id,body,client_message_id)
    VALUES(conversation.id,p_actor_role,actor_id,body_value,client_id) RETURNING * INTO message;
   UPDATE public.student_instructor_conversations SET last_message_at=message.created_at WHERE id=conversation.id RETURNING * INTO conversation;
   INSERT INTO public.student_instructor_chat_email_jobs(message_id,conversation_id,recipient_role,recipient_email,recipient_name,sender_name,sender_role)
    VALUES(message.id,conversation.id,CASE WHEN p_actor_role='student' THEN 'instructor' ELSE 'student' END,
     CASE WHEN p_actor_role='student' THEN pair.instructor_email ELSE pair.student_email END,
     CASE WHEN p_actor_role='student' THEN pair.instructor_name ELSE pair.student_name END,
     CASE WHEN p_actor_role='student' THEN pair.student_name ELSE pair.instructor_name END,p_actor_role);
  END IF;
  RETURN jsonb_build_object('conversation_id',conversation.id,'message',jsonb_build_object('id',message.id::text,'sender_role',message.sender_role,'body',message.body,'created_at',message.created_at,'is_own',true),'duplicate',duplicate,'notification_queued',true);
 END IF;
 IF p_action='read' THEN
  read_id:=(p_payload->>'last_read_message_id')::bigint;
  IF conversation.id IS NULL OR NOT EXISTS(SELECT 1 FROM public.student_instructor_messages m WHERE m.id=read_id AND m.conversation_id=conversation.id) THEN RAISE EXCEPTION 'INVALID_CHAT_REQUEST'; END IF;
  IF p_actor_role='student' THEN UPDATE public.student_instructor_conversations SET student_read_id=greatest(student_read_id,read_id) WHERE id=conversation.id;
  ELSE UPDATE public.student_instructor_conversations SET instructor_read_id=greatest(instructor_read_id,read_id) WHERE id=conversation.id; END IF;
  RETURN jsonb_build_object('conversation_id',conversation.id,'read_through',read_id::text);
 END IF;
 contact:=public.student_instructor_chat_contact(to_jsonb(pair),p_actor_role,to_jsonb(conversation));
 before_id:=(p_payload->>'before')::bigint; after_id:=(p_payload->>'after')::bigint;
 SELECT count(*)>40 INTO more FROM (SELECT 1 FROM public.student_instructor_messages m WHERE m.conversation_id=conversation.id
   AND (before_id IS NULL OR m.id<before_id) AND (after_id IS NULL OR m.id>after_id) LIMIT 41) limited;
 SELECT coalesce(jsonb_agg(value ORDER BY message_id),'[]'::jsonb),min(message_id)::text INTO records,before_next FROM (
  SELECT m.id message_id,jsonb_build_object('id',m.id::text,'sender_role',m.sender_role,'body',m.body,'created_at',m.created_at,'is_own',m.sender_role=p_actor_role) value
  FROM public.student_instructor_messages m WHERE m.conversation_id=conversation.id AND (before_id IS NULL OR m.id<before_id) AND (after_id IS NULL OR m.id>after_id)
  ORDER BY CASE WHEN after_id IS NOT NULL THEN m.id END ASC, m.id DESC LIMIT 40
 ) messages;
 RETURN jsonb_build_object('viewer_role',p_actor_role,'contact',contact,'conversation_id',conversation.id,'messages',records,'has_more',more,'next_before',CASE WHEN more THEN before_next ELSE NULL END,'storage_ready',true);
END $$;

REVOKE ALL ON FUNCTION public.student_instructor_chat_pairs(),public.student_instructor_chat_contact(jsonb,text,jsonb),public.student_instructor_chat(text,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.student_instructor_chat(text,text,text,jsonb) TO service_role;

-- Email queue lease helpers are below; only the scheduled server worker can call them.
CREATE OR REPLACE FUNCTION public.claim_chat_email_jobs(p_limit int DEFAULT 10)
RETURNS SETOF public.student_instructor_chat_email_jobs LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE job public.student_instructor_chat_email_jobs%ROWTYPE; pair record; conversation public.student_instructor_conversations%ROWTYPE;
 current_email text; current_name text;
BEGIN
 FOR job IN SELECT * FROM public.student_instructor_chat_email_jobs j
  WHERE ((j.status IN ('pending','failed') AND j.available_at<=now()) OR (j.status='sending' AND j.locked_at<now()-interval '10 minutes'))
  ORDER BY j.available_at,j.message_id FOR UPDATE SKIP LOCKED LIMIT greatest(1,least(coalesce(p_limit,10),20)) LOOP
  IF job.attempts>=8 OR job.first_attempt_at<now()-interval '23 hours' THEN
   UPDATE public.student_instructor_chat_email_jobs SET status='needs_review',locked_at=NULL,last_error='DELIVERY_REVIEW_REQUIRED' WHERE message_id=job.message_id RETURNING * INTO job;
   RETURN NEXT job;
   CONTINUE;
  END IF;
  SELECT * INTO conversation FROM public.student_instructor_conversations WHERE id=job.conversation_id;
  SELECT * INTO pair FROM public.student_instructor_chat_pairs() p WHERE p.student_id=conversation.student_id AND p.instructor_id=conversation.instructor_id;
  IF pair.student_id IS NULL THEN
   UPDATE public.student_instructor_chat_email_jobs SET status='skipped',locked_at=NULL,last_error='PARTICIPANT_NO_LONGER_ACTIVE' WHERE message_id=job.message_id RETURNING * INTO job;
   RETURN NEXT job;
   CONTINUE;
  END IF;
  current_email:=CASE WHEN job.recipient_role='student' THEN pair.student_email ELSE pair.instructor_email END;
  current_name:=CASE WHEN job.recipient_role='student' THEN pair.student_name ELSE pair.instructor_name END;
  IF job.first_attempt_at IS NOT NULL AND current_email<>job.recipient_email THEN
   UPDATE public.student_instructor_chat_email_jobs SET status='needs_review',locked_at=NULL,last_error='RECIPIENT_CHANGED_AFTER_ATTEMPT' WHERE message_id=job.message_id RETURNING * INTO job;
   RETURN NEXT job;
   CONTINUE;
  END IF;
  UPDATE public.student_instructor_chat_email_jobs SET status='sending',attempts=attempts+1,locked_at=date_trunc('milliseconds',clock_timestamp()),
    recipient_email=current_email,recipient_name=current_name WHERE message_id=job.message_id RETURNING * INTO job;
  RETURN NEXT job;
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.prepare_chat_email_job(p_message_id bigint,p_locked_at timestamptz,p_payload jsonb)
RETURNS public.student_instructor_chat_email_jobs LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE job public.student_instructor_chat_email_jobs%ROWTYPE;
BEGIN
 IF p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR pg_column_size(p_payload)>12000 THEN RAISE EXCEPTION 'INVALID_EMAIL_PAYLOAD'; END IF;
 SELECT * INTO job FROM public.student_instructor_chat_email_jobs WHERE message_id=p_message_id AND status='sending' AND locked_at=p_locked_at FOR UPDATE;
 IF job.message_id IS NULL THEN RETURN NULL; END IF;
 UPDATE public.student_instructor_chat_email_jobs SET frozen_payload=coalesce(frozen_payload,p_payload),first_attempt_at=coalesce(first_attempt_at,now())
  WHERE message_id=p_message_id RETURNING * INTO job;
 RETURN job;
END $$;

CREATE OR REPLACE FUNCTION public.finish_chat_email_job(p_message_id bigint,p_locked_at timestamptz,p_status text,
 p_provider_id text DEFAULT NULL,p_error text DEFAULT NULL,p_retry_at timestamptz DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE changed bigint;
BEGIN
 IF p_status NOT IN ('sent','failed','needs_review','skipped') THEN RAISE EXCEPTION 'INVALID_EMAIL_STATUS'; END IF;
 UPDATE public.student_instructor_chat_email_jobs SET status=p_status,locked_at=NULL,
  sent_at=CASE WHEN p_status='sent' THEN now() ELSE sent_at END,provider_message_id=left(p_provider_id,200),
  last_error=left(p_error,300),available_at=coalesce(p_retry_at,now()+interval '5 minutes')
 WHERE message_id=p_message_id AND status='sending' AND locked_at=p_locked_at;
 GET DIAGNOSTICS changed=ROW_COUNT;
 RETURN changed=1;
END $$;
REVOKE ALL ON FUNCTION public.claim_chat_email_jobs(int),public.prepare_chat_email_job(bigint,timestamptz,jsonb),public.finish_chat_email_job(bigint,timestamptz,text,text,text,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_chat_email_jobs(int),public.prepare_chat_email_job(bigint,timestamptz,jsonb),public.finish_chat_email_job(bigint,timestamptz,text,text,text,timestamptz) TO service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
