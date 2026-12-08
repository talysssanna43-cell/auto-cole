-- Referral-only change. Existing rewards/history are never backfilled or converted.
-- Apply after contract-cycles and the installed registration decision routine.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE public.inscription_notifications ADD COLUMN IF NOT EXISTS referral_code text;

CREATE TABLE IF NOT EXISTS public.referral_reward_credits (
    referral_id uuid PRIMARY KEY REFERENCES public.referrals(id),
    referee_email text NOT NULL UNIQUE CHECK(referee_email=lower(trim(referee_email))),
    referrer_email text NOT NULL CHECK(referrer_email=lower(trim(referrer_email))),
    registration_notification_id text NOT NULL UNIQUE,
    lesson_contract_id uuid REFERENCES public.lesson_contracts(id),
    lesson_unit_minutes integer NOT NULL CHECK(lesson_unit_minutes IN (45,120)),
    reward_units integer NOT NULL CHECK(reward_units=1),
    reward_seconds integer NOT NULL CHECK(reward_seconds IN (2700,3600)),
    before_goal numeric NOT NULL CHECK(before_goal>=0),
    after_goal numeric NOT NULL CHECK(after_goal=before_goal+1),
    actor text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK(reward_seconds=CASE WHEN lesson_unit_minutes=45 THEN 2700 ELSE 3600 END)
);
ALTER TABLE public.referral_reward_credits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.referral_reward_credits FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.referral_reward_credits TO service_role;

CREATE OR REPLACE FUNCTION public.protect_referral_reward_credit()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN RAISE EXCEPTION 'REFERRAL_REWARD_IMMUTABLE'; END;
$$;
REVOKE ALL ON FUNCTION public.protect_referral_reward_credit() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS protect_referral_reward_credit ON public.referral_reward_credits;
CREATE TRIGGER protect_referral_reward_credit BEFORE UPDATE OR DELETE ON public.referral_reward_credits
FOR EACH ROW EXECUTE FUNCTION public.protect_referral_reward_credit();

-- Only the decision/admin wrapper below can call this routine. The booking lock
-- also serializes contract renewal; a reward always belongs to the locked current
-- contract, with no fake dated lesson or financial payment record.
CREATE OR REPLACE FUNCTION public.credit_verified_referral(p_referral_id uuid,p_actor text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
    r public.referrals%ROWTYPE;
    u public.users%ROWTYPE;
    c public.lesson_contracts%ROWTYPE;
    n public.inscription_notifications%ROWTYPE;
    v_minutes integer;
    v_before numeric;
BEGIN
    PERFORM pg_advisory_xact_lock(20260908,1);
    SELECT * INTO r FROM public.referrals WHERE id=p_referral_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'error','REFERRAL_NOT_FOUND'); END IF;
    IF r.reward_credited IS TRUE THEN
        RETURN jsonb_build_object('success',true,'duplicate',true,'referrer_email',r.referrer_email);
    END IF;
    IF r.payment_verified IS NOT TRUE OR r.reward_credited IS NOT FALSE OR r.status='cancelled'
       OR coalesce(trim(r.referee_email),'')='' OR lower(trim(r.referee_email))=lower(trim(r.referrer_email)) THEN
        RETURN jsonb_build_object('success',false,'error','NOT_ELIGIBLE_OR_ALREADY_CREDITED');
    END IF;
    -- The paid driving registration must be approved. A free/code-only signup,
    -- rejected registration or unverified browser claim cannot grant a reward.
    SELECT * INTO n FROM public.inscription_notifications
    WHERE lower(trim(user_email))=lower(trim(r.referee_email))
      AND referral_code=r.referral_code AND status='approved'
      AND coalesce(amount_paid,0)>0 AND coalesce(hours_purchased,0)>0
    ORDER BY created_at,id LIMIT 1 FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'error','PAID_DRIVING_REGISTRATION_REQUIRED'); END IF;
    IF EXISTS(SELECT 1 FROM public.referrals other WHERE other.id<>r.id
              AND lower(trim(other.referee_email))=lower(trim(r.referee_email)) AND other.reward_credited IS TRUE)
       OR EXISTS(SELECT 1 FROM public.referral_reward_credits WHERE referee_email=lower(trim(r.referee_email))) THEN
        RETURN jsonb_build_object('success',false,'error','REFEREE_REWARD_ALREADY_CREDITED');
    END IF;
    SELECT * INTO u FROM public.users WHERE lower(trim(email))=lower(trim(r.referrer_email)) FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'error','REFERRER_NOT_FOUND'); END IF;
    IF u.is_admin IS TRUE OR to_jsonb(u)->>'is_active'='false' OR coalesce(trim(u.forfait),'')=''
       OR lower(u.forfait) LIKE 'code%' OR lower(u.forfait) LIKE 'carte-%'
       OR u.hours_goal IS NULL OR u.hours_goal<0 OR coalesce(u.hours_completed_initial,0)<0 THEN
        RETURN jsonb_build_object('success',false,'error','REFERRER_DRIVING_CONTRACT_REQUIRED');
    END IF;
    v_minutes:=u.lesson_unit_minutes;
    -- Undated historical formats remain historical hours; modern unknown formats
    -- require review. This never updates lesson_unit_minutes or any reservation.
    IF v_minutes IS NULL AND u.active_lesson_contract_id IS NULL AND u.forfait NOT LIKE 'tarif-%' THEN v_minutes:=120; END IF;
    IF v_minutes IS NULL OR v_minutes NOT IN (45,120) THEN
        RETURN jsonb_build_object('success',false,'error','REFERRER_LESSON_FORMAT_REQUIRED');
    END IF;
    IF u.active_lesson_contract_id IS NOT NULL THEN
        SELECT * INTO c FROM public.lesson_contracts WHERE id=u.active_lesson_contract_id FOR UPDATE;
        IF NOT FOUND OR c.status<>'active' OR lower(trim(c.user_email))<>lower(trim(u.email))
           OR c.lesson_unit_minutes<>v_minutes OR c.forfait IS DISTINCT FROM u.forfait
           OR c.hours_goal IS DISTINCT FROM u.hours_goal
           OR c.hours_completed_initial IS DISTINCT FROM coalesce(u.hours_completed_initial,0) THEN
            RETURN jsonb_build_object('success',false,'error','REFERRER_CONTRACT_REQUIRES_REVIEW');
        END IF;
    END IF;
    v_before:=u.hours_goal;
    INSERT INTO public.referral_reward_credits(referral_id,referee_email,referrer_email,
        registration_notification_id,lesson_contract_id,lesson_unit_minutes,reward_units,reward_seconds,before_goal,after_goal,actor)
    VALUES(r.id,lower(trim(r.referee_email)),lower(trim(r.referrer_email)),n.id::text,
        u.active_lesson_contract_id,v_minutes,1,CASE WHEN v_minutes=45 THEN 2700 ELSE 3600 END,
        v_before,v_before+1,coalesce(nullif(trim(p_actor),''),'registration'));
    UPDATE public.users SET hours_goal=v_before+1 WHERE id=u.id;
    IF u.active_lesson_contract_id IS NOT NULL THEN
        UPDATE public.lesson_contracts SET hours_goal=v_before+1 WHERE id=u.active_lesson_contract_id;
    END IF;
    UPDATE public.referrals SET reward_credited=true,status='completed',completed_at=now() WHERE id=r.id;
    RETURN jsonb_build_object('success',true,'duplicate',false,'referrer_email',r.referrer_email,
        'new_hours',v_before+1,'reward_units',1,'lesson_unit_minutes',v_minutes,
        'reward_seconds',CASE WHEN v_minutes=45 THEN 2700 ELSE 3600 END,'contract_id',u.active_lesson_contract_id);
END;
$$;
REVOKE ALL ON FUNCTION public.credit_verified_referral(uuid,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.credit_referral_reward(referral_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
    IF coalesce(public.current_app_role(),'')<>'admin' THEN
        RETURN jsonb_build_object('success',false,'error','FORBIDDEN');
    END IF;
    RETURN public.credit_verified_referral($1,coalesce(nullif(public.current_app_email(),''),'admin'));
END;
$$;
REVOKE ALL ON FUNCTION public.credit_referral_reward(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.credit_referral_reward(uuid) TO authenticated,service_role;

-- Patch only the reviewed reward block in the installed routine. Its profile,
-- document, rejection, email-state updates and ACL are retained verbatim. Fail
-- rather than overwrite a different unreviewed registration implementation.
DO $patch$
DECLARE def text; old_reward text; reward_call text;
BEGIN
    SELECT replace(pg_get_functiondef('public.decide_registration(text,text,text,text)'::regprocedure),E'\r','') INTO def;
    IF position('public.credit_verified_referral' in def)>0 THEN
        IF regexp_count(def,'PERFORM public\.credit_verified_referral')<>2
           OR position('PERFORM pg_advisory_xact_lock(20260908,1)' in def)=0
           OR position('SET hours_goal = COALESCE(hours_goal, 0) + 1' in def)>0 THEN
            RAISE EXCEPTION 'UNREVIEWED_REGISTRATION_REWARD_ROUTINE';
        END IF;
        RETURN;
    END IF;
    old_reward:=$old$        IF v_notification.referral_code IS NOT NULL THEN
            SELECT id, referrer_email INTO v_referral_id, v_referrer_email
            FROM referrals
            WHERE referral_code = v_notification.referral_code
              AND LOWER(referee_email) = LOWER(v_notification.user_email)
              AND payment_verified = TRUE
              AND reward_credited = FALSE
            LIMIT 1
            FOR UPDATE;
            IF v_referral_id IS NOT NULL THEN
                UPDATE referrals
                SET reward_credited = TRUE, status = 'completed', completed_at = NOW()
                WHERE id = v_referral_id;
                UPDATE users
                SET hours_goal = COALESCE(hours_goal, 0) + 1
                WHERE LOWER(email) = LOWER(v_referrer_email);
            END IF;
        END IF;
$old$;
    reward_call:=$call$    IF p_decision='approved' AND v_notification.referral_code IS NOT NULL THEN
        PERFORM public.credit_verified_referral((SELECT id FROM public.referrals
            WHERE referral_code=v_notification.referral_code
              AND lower(trim(referee_email))=lower(trim(v_notification.user_email)) LIMIT 1),p_reviewed_by);
    END IF;
$call$;
    IF position(old_reward in def)=0
       OR position(E'BEGIN\n    IF p_decision' in def)=0
       OR position('    RETURN jsonb_build_object(''ok'', TRUE, ''duplicate'', FALSE' in def)=0
       OR position('        IF v_notification.status = p_decision THEN' in def)=0 THEN
        RAISE EXCEPTION 'UNREVIEWED_REGISTRATION_REWARD_ROUTINE';
    END IF;
    def:=replace(def,old_reward,'');
    def:=replace(def,E'BEGIN\n    IF p_decision',E'BEGIN\n    PERFORM pg_advisory_xact_lock(20260908,1);\n    IF p_decision');
    def:=replace(def,'        IF v_notification.status = p_decision THEN',
        '        IF v_notification.status = p_decision THEN'||E'\n'||reward_call);
    def:=replace(def,'    RETURN jsonb_build_object(''ok'', TRUE, ''duplicate'', FALSE',
        reward_call||E'\n'||'    RETURN jsonb_build_object(''ok'', TRUE, ''duplicate'', FALSE');
    EXECUTE def;
END;
$patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
