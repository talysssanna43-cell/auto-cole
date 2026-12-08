-- Local preparation only. Apply after release-20261104-student-instructor-chat.sql.
-- School inbox and read-only admin access to teaching conversations. No historical rows are changed.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $$ BEGIN
 IF to_regprocedure('public.student_instructor_chat(text,text,text,jsonb)') IS NULL
 THEN RAISE EXCEPTION 'STUDENT_INSTRUCTOR_CHAT_MIGRATION_REQUIRED'; END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.student_admin_conversations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), student_id bigint NOT NULL UNIQUE,
 student_read_id bigint NOT NULL DEFAULT 0, admin_read_id bigint NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(), last_message_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.student_admin_messages (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 conversation_id uuid NOT NULL REFERENCES public.student_admin_conversations(id),
 sender_role text NOT NULL CHECK(sender_role IN ('student','admin')), sender_id text NOT NULL,
 sender_name text NOT NULL, body text NOT NULL CHECK(length(trim(body)) BETWEEN 1 AND 2000),
 client_message_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(sender_role,sender_id,client_message_id)
);
CREATE INDEX IF NOT EXISTS student_admin_messages_thread ON public.student_admin_messages(conversation_id,id DESC);
CREATE INDEX IF NOT EXISTS student_admin_messages_rate ON public.student_admin_messages(sender_role,sender_id,created_at DESC);
ALTER TABLE public.student_admin_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_admin_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.student_admin_conversations,public.student_admin_messages FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE public.student_admin_messages_id_seq FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.student_admin_chat_contact(p_student jsonb,p_role text,p_conversation jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE last_body text; last_at timestamptz; unread bigint:=0; cursor_id bigint;
BEGIN
 cursor_id:=coalesce((p_conversation->>CASE WHEN p_role='student' THEN 'student_read_id' ELSE 'admin_read_id' END)::bigint,0);
 IF p_conversation->>'id' IS NOT NULL THEN
  SELECT body,created_at INTO last_body,last_at FROM public.student_admin_messages
   WHERE conversation_id=(p_conversation->>'id')::uuid ORDER BY id DESC LIMIT 1;
  SELECT count(*) INTO unread FROM public.student_admin_messages
   WHERE conversation_id=(p_conversation->>'id')::uuid AND sender_role<>p_role AND id>cursor_id;
 END IF;
 RETURN jsonb_build_object('peer_id',CASE WHEN p_role='student' THEN 'a:school' ELSE 's:'||(p_student->>'id') END,
  'peer_name',CASE WHEN p_role='student' THEN 'Administration' ELSE trim(concat_ws(' ',p_student->>'prenom',p_student->>'nom')) END,
  'peer_role',CASE WHEN p_role='student' THEN 'admin' ELSE 'student' END,
  'conversation_id',p_conversation->>'id','unread_count',unread,'last_message_at',last_at,
  'last_message_preview',left(last_body,100),'email_notifications',false);
END $$;

CREATE OR REPLACE FUNCTION public.student_admin_chat(p_actor_email text,p_actor_role text,p_action text,p_payload jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
#variable_conflict use_variable
DECLARE actor text:=lower(trim(p_actor_email)); student_id bigint; actor_id text; actor_name text; student jsonb;
 conversation public.student_admin_conversations%ROWTYPE; message public.student_admin_messages%ROWTYPE;
 contacts jsonb; records jsonb; body_value text; client_id uuid; before_id bigint; after_id bigint; read_id bigint;
 peer text; row_count bigint; duplicate boolean:=false; before_next text; more boolean:=false; search_value text; total_unread bigint;
BEGIN
 -- Only school_chat (service-only, called after assertSessionActive) can invoke this helper.
 IF p_actor_role NOT IN ('student','admin') OR coalesce(actor,'')='' THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF p_action NOT IN ('contacts','thread','send','read') THEN RAISE EXCEPTION 'INVALID_ACTION'; END IF;
 IF p_actor_role='student' THEN
  SELECT count(*),min(u.id) INTO row_count,student_id FROM public.users u WHERE lower(trim(u.email))=actor
   AND nullif(to_jsonb(u)->>'account_deleted_at','') IS NULL AND coalesce(u.is_admin,false)=false;
  IF row_count<>1 THEN RAISE EXCEPTION 'ACCOUNT_DISABLED'; END IF;
  actor_id:=student_id::text;
  SELECT trim(concat_ws(' ',u.prenom,u.nom)) INTO actor_name FROM public.users u WHERE u.id=student_id;
 ELSE
  actor_id:=actor;
  SELECT trim(concat_ws(' ',u.prenom,u.nom)) INTO actor_name FROM public.users u WHERE lower(trim(u.email))=actor LIMIT 1;
  actor_name:=coalesce(nullif(actor_name,''),'Administration');
 END IF;
 IF p_action='contacts' THEN
  search_value:=left(trim(coalesce(p_payload->>'search','')),100);
  SELECT coalesce(jsonb_agg(allowed.contact ORDER BY allowed.last_at DESC NULLS LAST,allowed.name,allowed.id),'[]'::jsonb) INTO contacts FROM (
   SELECT public.student_admin_chat_contact(to_jsonb(u),p_actor_role,to_jsonb(c)) contact,c.last_message_at last_at,
    lower(concat_ws(' ',u.prenom,u.nom)) name,u.id
   FROM public.users u LEFT JOIN public.student_admin_conversations c ON c.student_id=u.id
   WHERE nullif(to_jsonb(u)->>'account_deleted_at','') IS NULL AND coalesce(u.is_admin,false)=false
    AND nullif(trim(u.email),'') IS NOT NULL AND (p_actor_role='admin' OR u.id=student_id)
    AND (search_value='' OR position(lower(search_value) IN lower(concat_ws(' ',u.prenom,u.nom,u.email)))>0)
   ORDER BY c.last_message_at DESC NULLS LAST,lower(concat_ws(' ',u.prenom,u.nom)),u.id LIMIT 100
  ) allowed;
  SELECT count(*) INTO total_unread FROM public.student_admin_messages m JOIN public.student_admin_conversations c ON c.id=m.conversation_id
   JOIN public.users u ON u.id=c.student_id WHERE nullif(to_jsonb(u)->>'account_deleted_at','') IS NULL AND coalesce(u.is_admin,false)=false
   AND (p_actor_role='admin' OR c.student_id=student_id) AND m.sender_role<>p_actor_role
   AND m.id>CASE WHEN p_actor_role='admin' THEN c.admin_read_id ELSE c.student_read_id END;
  RETURN jsonb_build_object('viewer_role',p_actor_role,'contacts',contacts,'storage_ready',true,'search_available',p_actor_role='admin','total_unread_count',total_unread);
 END IF;
 IF p_payload->>'conversation_id' IS NOT NULL THEN
  SELECT * INTO conversation FROM public.student_admin_conversations c WHERE c.id=(p_payload->>'conversation_id')::uuid;
  IF conversation.id IS NULL OR (p_actor_role='student' AND conversation.student_id<>student_id) THEN RAISE EXCEPTION 'CHAT_NOT_ALLOWED'; END IF;
  student_id:=conversation.student_id;
 ELSIF p_actor_role='admin' THEN
  peer:=p_payload->>'peer_id';
  IF p_payload->>'student_email' IS NOT NULL THEN
   SELECT u.id INTO student_id FROM public.users u WHERE lower(trim(u.email))=lower(trim(p_payload->>'student_email'))
    AND nullif(to_jsonb(u)->>'account_deleted_at','') IS NULL AND coalesce(u.is_admin,false)=false;
  ELSIF peer ~ '^s:[1-9][0-9]*$' THEN student_id:=substr(peer,3)::bigint;
  ELSE RAISE EXCEPTION 'INVALID_CHAT_REQUEST'; END IF;
 ELSIF coalesce(p_payload->>'peer_id','')<>'a:school' THEN RAISE EXCEPTION 'CHAT_NOT_ALLOWED';
 END IF;
 SELECT to_jsonb(u) INTO student FROM public.users u WHERE u.id=student_id
  AND nullif(to_jsonb(u)->>'account_deleted_at','') IS NULL AND coalesce(u.is_admin,false)=false;
 IF student IS NULL THEN RAISE EXCEPTION 'CHAT_NOT_ALLOWED'; END IF;
 IF conversation.id IS NULL THEN SELECT * INTO conversation FROM public.student_admin_conversations c WHERE c.student_id=student_id; END IF;
 IF p_action='send' THEN
  body_value:=trim(coalesce(p_payload->>'body','')); client_id:=(p_payload->>'client_message_id')::uuid;
  IF length(body_value)=0 THEN RAISE EXCEPTION 'MESSAGE_REQUIRED'; END IF;
  IF length(body_value)>2000 THEN RAISE EXCEPTION 'MESSAGE_TOO_LONG'; END IF;
  IF client_id IS NULL THEN RAISE EXCEPTION 'INVALID_CHAT_REQUEST'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('school-chat-sender:'||p_actor_role||':'||actor_id,0));
  PERFORM pg_advisory_xact_lock(hashtextextended('school-chat-student:'||student_id::text,0));
  SELECT * INTO message FROM public.student_admin_messages m WHERE m.sender_role=p_actor_role AND m.sender_id=actor_id AND m.client_message_id=client_id;
  IF message.id IS NOT NULL THEN
   SELECT * INTO conversation FROM public.student_admin_conversations c WHERE c.id=message.conversation_id;
   IF conversation.student_id<>student_id OR message.body<>body_value THEN RAISE EXCEPTION 'MESSAGE_ID_REUSED'; END IF;
   duplicate:=true;
  ELSE
   IF (SELECT count(*) FROM public.student_admin_messages m WHERE m.sender_role=p_actor_role AND m.sender_id=actor_id AND m.created_at>now()-interval '1 minute')>=30
    OR (SELECT count(*) FROM public.student_admin_messages m WHERE m.sender_role=p_actor_role AND m.sender_id=actor_id AND m.created_at>now()-interval '1 day')>=500
   THEN RAISE EXCEPTION 'MESSAGE_RATE_LIMIT'; END IF;
   INSERT INTO public.student_admin_conversations(student_id) VALUES(student_id)
    ON CONFLICT ON CONSTRAINT student_admin_conversations_student_id_key DO UPDATE SET student_id=EXCLUDED.student_id RETURNING * INTO conversation;
   INSERT INTO public.student_admin_messages(conversation_id,sender_role,sender_id,sender_name,body,client_message_id)
    VALUES(conversation.id,p_actor_role,actor_id,actor_name,body_value,client_id) RETURNING * INTO message;
   UPDATE public.student_admin_conversations SET last_message_at=message.created_at WHERE id=conversation.id;
  END IF;
  RETURN jsonb_build_object('conversation_id',conversation.id,'message',jsonb_build_object('id',message.id::text,'sender_role',message.sender_role,
   'sender_name',message.sender_name,'body',message.body,'created_at',message.created_at,'is_own',true),'duplicate',duplicate,'notification_queued',false);
 END IF;
 IF p_action='read' THEN
  read_id:=(p_payload->>'last_read_message_id')::bigint;
  IF read_id IS NULL OR conversation.id IS NULL OR NOT EXISTS(SELECT 1 FROM public.student_admin_messages m WHERE m.id=read_id AND m.conversation_id=conversation.id)
  THEN RAISE EXCEPTION 'INVALID_CHAT_REQUEST'; END IF;
  IF p_actor_role='student' THEN UPDATE public.student_admin_conversations SET student_read_id=greatest(student_read_id,read_id) WHERE id=conversation.id;
  ELSE UPDATE public.student_admin_conversations SET admin_read_id=greatest(admin_read_id,read_id) WHERE id=conversation.id; END IF;
  RETURN jsonb_build_object('conversation_id',conversation.id,'read_through',read_id::text);
 END IF;
 before_id:=(p_payload->>'before')::bigint; after_id:=(p_payload->>'after')::bigint;
 SELECT count(*)>40 INTO more FROM (SELECT 1 FROM public.student_admin_messages m WHERE m.conversation_id=conversation.id
  AND (before_id IS NULL OR m.id<before_id) AND (after_id IS NULL OR m.id>after_id) LIMIT 41) limited;
 SELECT coalesce(jsonb_agg(value ORDER BY message_id),'[]'::jsonb),min(message_id)::text INTO records,before_next FROM (
  SELECT m.id message_id,jsonb_build_object('id',m.id::text,'sender_role',m.sender_role,'sender_name',m.sender_name,'body',m.body,'created_at',m.created_at,'is_own',m.sender_role=p_actor_role) value
  FROM public.student_admin_messages m WHERE m.conversation_id=conversation.id AND (before_id IS NULL OR m.id<before_id) AND (after_id IS NULL OR m.id>after_id)
  ORDER BY CASE WHEN after_id IS NOT NULL THEN m.id END ASC,m.id DESC LIMIT 40
 ) messages;
 RETURN jsonb_build_object('viewer_role',p_actor_role,'contact',public.student_admin_chat_contact(student,p_actor_role,to_jsonb(conversation)),
  'conversation_id',conversation.id,'messages',records,'has_more',more,'next_before',CASE WHEN more THEN before_next ELSE NULL END,'storage_ready',true);
END $$;

CREATE OR REPLACE FUNCTION public.school_chat(p_actor_email text,p_actor_role text,p_action text,p_payload jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
#variable_conflict use_variable
DECLARE result jsonb; school_result jsonb; student_id bigint; conversation_id uuid; contacts jsonb; records jsonb;
 before_id bigint; after_id bigint; more boolean; before_next text; teacher_name text; student_name text; unread bigint;
BEGIN
 -- The edge function supplies only the verified active session identity, never request role/email.
 IF p_actor_role NOT IN ('student','instructor','admin') OR coalesce(trim(p_actor_email),'')='' THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF p_action='unread' THEN
  IF p_actor_role<>'admin' THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  SELECT count(*) INTO unread FROM public.student_admin_messages m JOIN public.student_admin_conversations c ON c.id=m.conversation_id
   JOIN public.users u ON u.id=c.student_id WHERE m.sender_role='student' AND m.id>c.admin_read_id
   AND nullif(to_jsonb(u)->>'account_deleted_at','') IS NULL AND coalesce(u.is_admin,false)=false;
  RETURN jsonb_build_object('viewer_role','admin','unread_count',unread,'storage_ready',true);
 END IF;
 IF p_action IN ('history_contacts','history_thread') THEN
  IF p_actor_role<>'admin' THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  student_id:=(p_payload->>'student_id')::bigint;
  SELECT trim(concat_ws(' ',u.prenom,u.nom)) INTO student_name FROM public.users u WHERE u.id=student_id AND coalesce(u.is_admin,false)=false;
  IF student_name IS NULL THEN RAISE EXCEPTION 'CHAT_NOT_FOUND'; END IF;
  IF p_action='history_contacts' THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('peer_id','i:'||c.instructor_id::text,'peer_role','instructor',
    'peer_name',coalesce(nullif(trim(concat_ws(' ',i.prenom,i.nom)),''),'Ancien moniteur'),'conversation_id',c.id,
    'last_message_at',c.last_message_at,'last_message_preview',left(last.body,100),'unread_count',0) ORDER BY c.last_message_at DESC NULLS LAST),'[]'::jsonb)
   INTO contacts FROM public.student_instructor_conversations c LEFT JOIN public.instructors i ON i.id=c.instructor_id
   LEFT JOIN LATERAL(SELECT m.body FROM public.student_instructor_messages m WHERE m.conversation_id=c.id ORDER BY m.id DESC LIMIT 1) last ON true
   WHERE c.student_id=student_id;
   RETURN jsonb_build_object('viewer_role','admin','contacts',contacts,'read_only',true,'storage_ready',true);
  END IF;
  conversation_id:=(p_payload->>'conversation_id')::uuid;
  SELECT coalesce(nullif(trim(concat_ws(' ',i.prenom,i.nom)),''),'Ancien moniteur') INTO teacher_name
   FROM public.student_instructor_conversations c LEFT JOIN public.instructors i ON i.id=c.instructor_id
   WHERE c.id=conversation_id AND c.student_id=student_id;
  IF teacher_name IS NULL THEN RAISE EXCEPTION 'CHAT_NOT_ALLOWED'; END IF;
  before_id:=(p_payload->>'before')::bigint; after_id:=(p_payload->>'after')::bigint;
  SELECT count(*)>40 INTO more FROM (SELECT 1 FROM public.student_instructor_messages m WHERE m.conversation_id=conversation_id
   AND (before_id IS NULL OR m.id<before_id) AND (after_id IS NULL OR m.id>after_id) LIMIT 41) limited;
  SELECT coalesce(jsonb_agg(value ORDER BY message_id),'[]'::jsonb),min(message_id)::text INTO records,before_next FROM (
   SELECT m.id message_id,jsonb_build_object('id',m.id::text,'sender_role',m.sender_role,
    'sender_name',CASE WHEN m.sender_role='student' THEN student_name ELSE teacher_name END,
    'body',m.body,'created_at',m.created_at,'is_own',false,'align_right',m.sender_role='student') value
   FROM public.student_instructor_messages m WHERE m.conversation_id=conversation_id
    AND (before_id IS NULL OR m.id<before_id) AND (after_id IS NULL OR m.id>after_id)
   ORDER BY CASE WHEN after_id IS NOT NULL THEN m.id END ASC,m.id DESC LIMIT 40
  ) messages;
  SELECT jsonb_build_object('peer_id','i:'||c.instructor_id::text,'peer_role','instructor','peer_name',teacher_name,'email_notifications',false)
   INTO result FROM public.student_instructor_conversations c WHERE c.id=conversation_id;
  RETURN jsonb_build_object('viewer_role','admin','contact',result,'conversation_id',conversation_id,'messages',records,
   'has_more',more,'next_before',CASE WHEN more THEN before_next ELSE NULL END,'read_only',true,'storage_ready',true);
 END IF;
 IF p_actor_role='admin' THEN RETURN public.student_admin_chat(p_actor_email,p_actor_role,p_action,p_payload); END IF;
 IF p_actor_role='student' AND p_action='contacts' THEN
  result:=public.student_instructor_chat(p_actor_email,p_actor_role,p_action,p_payload);
  school_result:=public.student_admin_chat(p_actor_email,p_actor_role,p_action,p_payload);
  RETURN result || jsonb_build_object('contacts',(school_result->'contacts') || (result->'contacts'));
 END IF;
 IF p_actor_role='student' AND (p_payload->>'peer_id'='a:school' OR EXISTS(
  SELECT 1 FROM public.student_admin_conversations c WHERE c.id=(p_payload->>'conversation_id')::uuid))
 THEN RETURN public.student_admin_chat(p_actor_email,p_actor_role,p_action,p_payload); END IF;
 RETURN public.student_instructor_chat(p_actor_email,p_actor_role,p_action,p_payload);
END $$;
REVOKE ALL ON FUNCTION public.student_admin_chat_contact(jsonb,text,jsonb),public.student_admin_chat(text,text,text,jsonb),public.school_chat(text,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.school_chat(text,text,text,jsonb) TO service_role;
COMMIT;
