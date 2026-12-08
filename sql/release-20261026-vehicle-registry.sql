-- LOCAL PREPARATION ONLY. Apply after the two-automatic-vehicles migration.
-- Preserves every slot, reservation, historical marker and student balance.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
SELECT pg_advisory_xact_lock(20260908,1);

CREATE TABLE IF NOT EXISTS public.vehicles (
    id text PRIMARY KEY CHECK(id ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
    name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120),
    registration text,
    transmission text NOT NULL CHECK(transmission IN ('manual','auto')),
    active_from date NOT NULL,
    retired_on date,
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK(registration IS NULL OR registration ~ '^[A-Z0-9 -]{2,24}$'),
    CHECK(retired_on IS NULL OR retired_on>=active_from),
    CHECK(is_active OR retired_on IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS vehicles_registration_unique
    ON public.vehicles (regexp_replace(upper(registration),'[^A-Z0-9]','','g')) WHERE registration IS NOT NULL;
CREATE TABLE IF NOT EXISTS public.vehicle_cost_settings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    vehicle_id text NOT NULL REFERENCES public.vehicles(id),
    effective_date date NOT NULL,
    hourly_rate numeric(12,2) NOT NULL CHECK(hourly_rate>=0),
    monthly_insurance numeric(12,2) CHECK(monthly_insurance>=0),
    monthly_financing numeric(12,2) CHECK(monthly_financing>=0),
    monthly_other_costs numeric(12,2) CHECK(monthly_other_costs>=0),
    energy_cost_per_hour numeric(12,2) CHECK(energy_cost_per_hour>=0),
    daily_capacity_hours numeric(5,2) NOT NULL CHECK(daily_capacity_hours>0 AND daily_capacity_hours<=24),
    cost_source text NOT NULL DEFAULT 'admin' CHECK(cost_source IN ('admin','legacy-settings')),
    created_by text,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(vehicle_id,effective_date),
    CHECK(cost_source='legacy-settings' OR (monthly_insurance IS NOT NULL AND monthly_financing IS NOT NULL AND monthly_other_costs IS NOT NULL AND energy_cost_per_hour IS NOT NULL))
);
-- Retrying a timed-out creation must return the same car, even after a rename
-- or retirement. This private immutable snapshot also rejects changed payloads.
CREATE TABLE IF NOT EXISTS public.vehicle_creation_requests (
 vehicle_id text PRIMARY KEY REFERENCES public.vehicles(id),
 actor_email text NOT NULL,
 request_payload jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.vehicles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_cost_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_creation_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vehicles,public.vehicle_cost_settings,public.vehicle_creation_requests FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.vehicles TO service_role;
GRANT SELECT,INSERT ON public.vehicle_cost_settings,public.vehicle_creation_requests TO service_role;

-- Existing identifiers remain stable. No allocation is inferred from a teacher.
INSERT INTO public.vehicles(id,name,registration,transmission,active_from) VALUES
 ('c3-1','C3 N°1 EW-426-SR','EW-426-SR','manual','1900-01-01'),
 ('c3-2','C3 N°2 permis',NULL,'manual','1900-01-01'),
 ('c4','Boîte auto n°1',NULL,'auto','1900-01-01'),
 ('auto-2','Boîte auto n°2',NULL,'auto','1900-01-01')
ON CONFLICT(id) DO NOTHING;
-- Import the former calculator's assumptions, explicitly labelled as such.
-- Unknown operating costs remain NULL; this is not evidence of a zero cost.
INSERT INTO public.vehicle_cost_settings(vehicle_id,effective_date,hourly_rate,monthly_insurance,daily_capacity_hours,cost_source)
SELECT seed.id,date '1900-01-01',seed.rate,1500,12,'legacy-settings'
FROM (VALUES ('c3-1',45),('c3-2',45),('c4',50)) seed(id,rate)
WHERE NOT EXISTS(SELECT 1 FROM public.vehicle_cost_settings settings WHERE settings.vehicle_id=seed.id)
ON CONFLICT(vehicle_id,effective_date) DO NOTHING;

ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS vehicle_id text REFERENCES public.vehicles(id);
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS vehicle_cost_kind text NOT NULL DEFAULT 'unplanned';
DO $expense$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.expenses'::regclass AND conname='expenses_vehicle_cost_kind_valid') THEN
  ALTER TABLE public.expenses ADD CONSTRAINT expenses_vehicle_cost_kind_valid CHECK(vehicle_cost_kind IN ('insurance','financing','energy','other','unplanned'));
 END IF;
END;
$expense$;

CREATE OR REPLACE FUNCTION public.booking_vehicles(p_notes text)
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $markers$
 SELECT coalesce(array_agg(DISTINCT matched[1] ORDER BY matched[1]),ARRAY[]::text[])
 FROM regexp_matches(lower(coalesce(p_notes,'')),'\[vehicle:([a-z0-9][a-z0-9-]{0,63})\]','g') matched;
$markers$;

CREATE OR REPLACE FUNCTION public.booking_vehicle_candidates(p_transmission text,p_start timestamptz,p_end timestamptz,p_preferred text DEFAULT NULL)
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $candidates$
 SELECT coalesce(array_agg(v.id ORDER BY (v.id=p_preferred) DESC,v.created_at,v.id),ARRAY[]::text[])
 FROM public.vehicles v
 WHERE v.transmission=CASE WHEN p_transmission IN ('auto','BA') THEN 'auto' ELSE 'manual' END
   AND v.active_from<=(p_start AT TIME ZONE 'Europe/Paris')::date
   AND (v.retired_on IS NULL OR (p_end AT TIME ZONE 'Europe/Paris')::date<v.retired_on
        OR ((p_end AT TIME ZONE 'Europe/Paris')::date=v.retired_on AND (p_end AT TIME ZONE 'Europe/Paris')::time=time '00:00'))
   AND (v.is_active OR v.retired_on IS NOT NULL);
$candidates$;

CREATE OR REPLACE FUNCTION public.available_booking_vehicle(p_transmission text,p_start timestamptz,p_end timestamptz,p_existing text[],p_slot_id uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $available$
DECLARE candidate text; preferred text;
BEGIN
 SELECT id INTO preferred FROM public.vehicles WHERE id=ANY(p_existing) AND transmission=CASE WHEN p_transmission='auto' THEN 'auto' ELSE 'manual' END ORDER BY id LIMIT 1;
 FOREACH candidate IN ARRAY public.booking_vehicle_candidates(p_transmission,p_start,p_end,preferred) LOOP
  IF NOT EXISTS(SELECT 1 FROM public.slots s WHERE s.id IS DISTINCT FROM p_slot_id AND s.status IN ('booked','permis')
     AND s.start_at<p_end AND s.end_at>p_start AND (candidate=ANY(public.booking_vehicles(s.notes)) OR cardinality(public.booking_vehicles(s.notes))=0)) THEN RETURN candidate; END IF;
 END LOOP;
 RAISE EXCEPTION 'VEHICLE_TIME_CONFLICT';
END;
$available$;

CREATE OR REPLACE FUNCTION public.guard_vehicle_registry()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $guard$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'VEHICLE_HISTORY_MUST_BE_PRESERVED'; END IF;
 IF TG_OP='UPDATE' THEN
  IF NEW.id IS DISTINCT FROM OLD.id THEN RAISE EXCEPTION 'INVALID_VEHICLE_ID'; END IF;
  IF OLD.retired_on IS NOT NULL AND (NEW.retired_on IS DISTINCT FROM OLD.retired_on OR NEW.is_active IS DISTINCT FROM OLD.is_active) THEN
   RAISE EXCEPTION 'VEHICLE_REACTIVATION_REQUIRES_NEW_ENTRY';
  END IF;
  IF (NEW.transmission IS DISTINCT FROM OLD.transmission OR NEW.active_from IS DISTINCT FROM OLD.active_from)
    AND EXISTS(SELECT 1 FROM public.slots s WHERE OLD.id=ANY(public.booking_vehicles(s.notes)) AND s.status IN ('booked','permis')) THEN
   IF EXISTS(SELECT 1 FROM public.slots s WHERE OLD.id=ANY(public.booking_vehicles(s.notes)) AND s.status IN ('booked','permis') AND s.end_at>now()) THEN RAISE EXCEPTION 'VEHICLE_HAS_FUTURE_BOOKINGS'; END IF;
   RAISE EXCEPTION 'VEHICLE_HAS_HISTORY';
  END IF;
  IF (NEW.retired_on IS DISTINCT FROM OLD.retired_on OR NEW.is_active IS DISTINCT FROM OLD.is_active)
     AND NEW.retired_on IS NOT NULL
     AND EXISTS(SELECT 1 FROM public.slots s WHERE s.status IN ('booked','permis') AND OLD.id=ANY(public.booking_vehicles(s.notes))
         AND s.end_at>greatest(now(),NEW.retired_on::timestamp AT TIME ZONE 'Europe/Paris')) THEN RAISE EXCEPTION 'VEHICLE_HAS_FUTURE_BOOKINGS'; END IF;
  IF NEW.retired_on IS NOT NULL AND EXISTS(SELECT 1 FROM public.slots s WHERE s.status IN ('booked','permis')
      AND OLD.id=ANY(public.booking_vehicles(s.notes)) AND s.end_at>(NEW.retired_on::timestamp AT TIME ZONE 'Europe/Paris')) THEN
   RAISE EXCEPTION 'VEHICLE_HISTORY_DATE_CONFLICT';
  END IF;
 END IF;
 NEW.updated_at:=now(); RETURN NEW;
END;
$guard$;
DROP TRIGGER IF EXISTS vehicles_planning_write_lock ON public.vehicles;
CREATE TRIGGER vehicles_planning_write_lock BEFORE INSERT OR UPDATE OR DELETE ON public.vehicles FOR EACH STATEMENT EXECUTE FUNCTION public.lock_planning_write();
DROP TRIGGER IF EXISTS guard_vehicle_registry ON public.vehicles;
CREATE TRIGGER guard_vehicle_registry BEFORE INSERT OR UPDATE OR DELETE ON public.vehicles FOR EACH ROW EXECUTE FUNCTION public.guard_vehicle_registry();

CREATE OR REPLACE FUNCTION public.guard_vehicle_cost_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $costguard$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'VEHICLE_COST_HISTORY_IMMUTABLE'; END IF;
 IF NEW.effective_date<(SELECT active_from FROM public.vehicles WHERE id=NEW.vehicle_id) THEN RAISE EXCEPTION 'INVALID_VEHICLE_COST_DATE'; END IF;
 RETURN NEW;
END;
$costguard$;
DROP TRIGGER IF EXISTS guard_vehicle_cost_history ON public.vehicle_cost_settings;
CREATE TRIGGER guard_vehicle_cost_history BEFORE INSERT OR UPDATE OR DELETE ON public.vehicle_cost_settings FOR EACH ROW EXECUTE FUNCTION public.guard_vehicle_cost_history();

CREATE OR REPLACE FUNCTION public.guard_vehicle_creation_request()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $requestguard$
BEGIN
 RAISE EXCEPTION 'VEHICLE_CREATE_REQUEST_IMMUTABLE';
END;
$requestguard$;
DROP TRIGGER IF EXISTS guard_vehicle_creation_request ON public.vehicle_creation_requests;
CREATE TRIGGER guard_vehicle_creation_request BEFORE UPDATE OR DELETE ON public.vehicle_creation_requests FOR EACH ROW EXECUTE FUNCTION public.guard_vehicle_creation_request();

-- Existing instructor preferences retain their foreign keys when a car retires.
ALTER TABLE public.instructors DROP CONSTRAINT IF EXISTS instructors_automatic_vehicle_valid;
DO $fk$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.instructors'::regclass AND conname='instructors_automatic_vehicle_fk') THEN
  ALTER TABLE public.instructors ADD CONSTRAINT instructors_automatic_vehicle_fk FOREIGN KEY(preferred_automatic_vehicle_id) REFERENCES public.vehicles(id);
 END IF;
END;
$fk$;
CREATE OR REPLACE FUNCTION public.guard_instructor_vehicle_preference()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $preference$
BEGIN
 IF TG_OP='UPDATE' AND NEW.preferred_automatic_vehicle_id IS NOT DISTINCT FROM OLD.preferred_automatic_vehicle_id THEN RETURN NEW; END IF;
 IF NEW.preferred_automatic_vehicle_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.vehicles v
   WHERE v.id=NEW.preferred_automatic_vehicle_id AND v.transmission='auto'
     AND (v.is_active OR v.retired_on IS NOT NULL)
     AND v.active_from<=(now() AT TIME ZONE 'Europe/Paris')::date
     AND (v.retired_on IS NULL OR v.retired_on>(now() AT TIME ZONE 'Europe/Paris')::date)) THEN RAISE EXCEPTION 'INVALID_INSTRUCTOR_AUTOMATIC_VEHICLE'; END IF;
 RETURN NEW;
END;
$preference$;
DROP TRIGGER IF EXISTS guard_instructor_vehicle_preference ON public.instructors;
CREATE TRIGGER guard_instructor_vehicle_preference BEFORE INSERT OR UPDATE OF preferred_automatic_vehicle_id ON public.instructors FOR EACH ROW EXECUTE FUNCTION public.guard_instructor_vehicle_preference();

-- Additional guard leaves all earlier resource/balance/schedule triggers intact.
CREATE OR REPLACE FUNCTION public.guard_slot_vehicle_registry()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $slotguard$
DECLARE vehicle text; entry public.vehicles%ROWTYPE;
BEGIN
 IF NEW.status NOT IN ('booked','permis') OR NEW.end_at<=now() THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND (NEW.start_at,NEW.end_at,NEW.status,public.booking_vehicles(NEW.notes)) IS NOT DISTINCT FROM
   (OLD.start_at,OLD.end_at,OLD.status,public.booking_vehicles(OLD.notes)) THEN RETURN NEW; END IF;
 FOREACH vehicle IN ARRAY public.booking_vehicles(NEW.notes) LOOP
  SELECT * INTO entry FROM public.vehicles WHERE id=vehicle;
  IF NOT FOUND OR NOT vehicle=ANY(public.booking_vehicle_candidates(entry.transmission,NEW.start_at,NEW.end_at,NULL)) THEN RAISE EXCEPTION 'INVALID_VEHICLE'; END IF;
 END LOOP;
 RETURN NEW;
END;
$slotguard$;
DROP TRIGGER IF EXISTS guard_slot_vehicle_registry ON public.slots;
CREATE TRIGGER guard_slot_vehicle_registry BEFORE INSERT OR UPDATE ON public.slots FOR EACH ROW EXECUTE FUNCTION public.guard_slot_vehicle_registry();

CREATE OR REPLACE FUNCTION public.admin_save_vehicle_registry(p_id text,p_vehicle jsonb,p_costs jsonb,p_actor_email text,p_create boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $save$
DECLARE entry public.vehicles%ROWTYPE; saved public.vehicle_cost_settings%ROWTYPE; effective date;
 creation public.vehicle_creation_requests%ROWTYPE;
 creation_payload jsonb:=jsonb_build_object('vehicle',p_vehicle,'cost_settings',p_costs);
BEGIN
 PERFORM pg_advisory_xact_lock(20260908,1);
 IF p_id IS NULL OR p_id!~'^[a-z0-9][a-z0-9-]{0,63}$' OR jsonb_typeof(p_vehicle)<>'object' OR coalesce(trim(p_actor_email),'')='' THEN RAISE EXCEPTION 'INVALID_VEHICLE_DATA'; END IF;
 SELECT * INTO entry FROM public.vehicles WHERE id=p_id FOR UPDATE;
 IF p_create THEN
  IF FOUND THEN
   SELECT * INTO creation FROM public.vehicle_creation_requests WHERE vehicle_id=p_id;
   IF NOT FOUND OR lower(creation.actor_email) IS DISTINCT FROM lower(p_actor_email)
      OR creation.request_payload IS DISTINCT FROM creation_payload THEN RAISE EXCEPTION 'VEHICLE_CREATE_REQUEST_CONFLICT'; END IF;
   RETURN to_jsonb(entry);
  END IF;
  IF p_costs IS NULL THEN RAISE EXCEPTION 'INVALID_VEHICLE_DATA'; END IF;
  INSERT INTO public.vehicles(id,name,registration,transmission,active_from)
  VALUES(p_id,p_vehicle->>'name',nullif(p_vehicle->>'registration',''),p_vehicle->>'transmission',(p_vehicle->>'active_from')::date) RETURNING * INTO entry;
 ELSE
  IF NOT FOUND THEN RAISE EXCEPTION 'VEHICLE_NOT_FOUND'; END IF;
  UPDATE public.vehicles SET name=CASE WHEN p_vehicle?'name' THEN p_vehicle->>'name' ELSE name END,
   registration=CASE WHEN p_vehicle?'registration' THEN nullif(p_vehicle->>'registration','') ELSE registration END,
   transmission=CASE WHEN p_vehicle?'transmission' THEN p_vehicle->>'transmission' ELSE transmission END,
   active_from=CASE WHEN p_vehicle?'active_from' THEN (p_vehicle->>'active_from')::date ELSE active_from END,
   retired_on=CASE WHEN p_vehicle?'retired_on' THEN (p_vehicle->>'retired_on')::date WHEN p_vehicle->>'is_active'='true' THEN NULL ELSE retired_on END,
   is_active=CASE WHEN p_vehicle?'is_active' THEN (p_vehicle->>'is_active')::boolean ELSE is_active END
  WHERE id=p_id RETURNING * INTO entry;
 END IF;
 IF p_costs IS NOT NULL THEN
  IF jsonb_typeof(p_costs)<>'object' OR NOT p_costs ?& ARRAY['effective_date','hourly_rate','monthly_insurance','monthly_financing','monthly_other_costs','energy_cost_per_hour','daily_capacity_hours'] THEN RAISE EXCEPTION 'VEHICLE_COST_SETTINGS_REQUIRED'; END IF;
  effective:=(p_costs->>'effective_date')::date;
  IF p_create AND effective<>entry.active_from THEN RAISE EXCEPTION 'INVALID_VEHICLE_COST_DATE'; END IF;
  IF effective<entry.active_from OR (NOT p_create AND effective<(now() AT TIME ZONE 'Europe/Paris')::date) THEN RAISE EXCEPTION 'INVALID_VEHICLE_COST_DATE'; END IF;
  SELECT * INTO saved FROM public.vehicle_cost_settings WHERE vehicle_id=p_id AND effective_date=effective;
  IF FOUND THEN
   IF (saved.hourly_rate,saved.monthly_insurance,saved.monthly_financing,saved.monthly_other_costs,saved.energy_cost_per_hour,saved.daily_capacity_hours)
      IS DISTINCT FROM ((p_costs->>'hourly_rate')::numeric,(p_costs->>'monthly_insurance')::numeric,(p_costs->>'monthly_financing')::numeric,(p_costs->>'monthly_other_costs')::numeric,(p_costs->>'energy_cost_per_hour')::numeric,(p_costs->>'daily_capacity_hours')::numeric) THEN RAISE EXCEPTION 'VEHICLE_COST_DATE_CONFLICT'; END IF;
  ELSE
   INSERT INTO public.vehicle_cost_settings(vehicle_id,effective_date,hourly_rate,monthly_insurance,monthly_financing,monthly_other_costs,energy_cost_per_hour,daily_capacity_hours,created_by)
   VALUES(p_id,effective,(p_costs->>'hourly_rate')::numeric,(p_costs->>'monthly_insurance')::numeric,(p_costs->>'monthly_financing')::numeric,(p_costs->>'monthly_other_costs')::numeric,(p_costs->>'energy_cost_per_hour')::numeric,(p_costs->>'daily_capacity_hours')::numeric,p_actor_email);
  END IF;
 END IF;
 IF p_create THEN
  INSERT INTO public.vehicle_creation_requests(vehicle_id,actor_email,request_payload)
  VALUES(p_id,lower(p_actor_email),creation_payload);
 END IF;
 RETURN to_jsonb(entry);
END;
$save$;

-- Patch only the allocation block: preserve all previously installed guards.
DO $lesson$
DECLARE definition text; first_pos integer; end_pos integer; allocation text;
BEGIN
 definition:=pg_get_functiondef('public.book_lesson_atomic(timestamptz,timestamptz,text,text,text,text)'::regprocedure);
 IF position('DYNAMIC_VEHICLE_REGISTRY_20261026' IN definition)>0 THEN RETURN; END IF;
 first_pos:=position('IF v_user.transmission_type=''auto'' THEN' IN definition);
 end_pos:=position('IF p_vehicle_id IS NOT NULL THEN' IN definition);
 IF first_pos=0 OR end_pos<=first_pos THEN RAISE EXCEPTION 'VEHICLE_REGISTRY_BOOKING_REQUIRES_REVIEW'; END IF;
 IF position('AUTOMATIC_VEHICLE_ALLOCATION_ONLY_20261026' IN definition)>0 THEN
  -- Keep the owner's already-active BA1/BM1-first rule. Historical slot notes,
  -- saved instructor preferences and legacy selectors cannot reorder this mode.
  allocation:=$automatic$
 -- DYNAMIC_VEHICLE_REGISTRY_20261026
 -- AUTOMATIC_VEHICLE_ALLOCATION_ONLY_20261026 preserved with the registry
 v_candidates:=public.booking_vehicle_candidates(v_user.transmission_type,p_start_at,p_end_at,
   CASE WHEN v_user.transmission_type='auto' THEN 'c4' ELSE 'c3-1' END);
 $automatic$;
 ELSE
  allocation:=$dynamic$
 -- DYNAMIC_VEHICLE_REGISTRY_20261026
 v_candidates:=public.booking_vehicle_candidates(v_user.transmission_type,p_start_at,p_end_at,
   coalesce(booking_vehicle(v_slot.notes,p_instructor),CASE WHEN v_user.transmission_type='auto' THEN v_profile.preferred_automatic_vehicle_id ELSE NULL END));
 $dynamic$;
 END IF;
 definition:=substring(definition FROM 1 FOR first_pos-1)||allocation||substring(definition FROM end_pos);
 EXECUTE definition;
END;
$lesson$;
DO $exam$
DECLARE definition text; old_manual text; new_manual text; old_auto text;
BEGIN
 IF to_regprocedure('public.book_exam_block_atomic(timestamptz,timestamptz,text,text,jsonb,text,text,text)') IS NULL THEN RAISE EXCEPTION 'VEHICLE_REGISTRY_EXAM_PREREQUISITE_MISSING'; END IF;
 definition:=pg_get_functiondef('public.book_exam_block_atomic(timestamptz,timestamptz,text,text,jsonb,text,text,text)'::regprocedure);
 IF position('DYNAMIC_VEHICLE_REGISTRY_EXAM_20261026' IN definition)>0 THEN RETURN; END IF;
 old_manual:=$old$for v_manual in select v from unnest(case when 'c3-1'=any(v_existing) then array['c3-1','c3-2'] else array['c3-2','c3-1'] end) v loop$old$;
 new_manual:=$new$-- DYNAMIC_VEHICLE_REGISTRY_EXAM_20261026
        for v_manual in select v from unnest(public.booking_vehicle_candidates('manual',p_start_at,v_end,
          (select id from public.vehicles where id=any(v_existing) and transmission='manual' order by id limit 1))) v loop$new$;
 old_auto:=$old$if exists(select 1 from jsonb_array_elements(v_candidates) c where c->>'transmission'='BA') then v_vehicles:=array_append(v_vehicles,'c4'); end if;$old$;
 IF position(old_manual IN definition)=0 OR position(old_auto IN definition)=0 THEN RAISE EXCEPTION 'VEHICLE_REGISTRY_EXAM_REQUIRES_REVIEW'; END IF;
 definition:=replace(replace(definition,old_manual,new_manual),old_auto,$new$if exists(select 1 from jsonb_array_elements(v_candidates) c where c->>'transmission'='BA') then
     v_vehicles:=array_append(v_vehicles,public.available_booking_vehicle('auto',p_start_at,v_end,v_existing,v_slot.id)); end if;$new$);
 EXECUTE definition;
END;
$exam$;

REVOKE ALL ON FUNCTION public.admin_save_vehicle_registry(text,jsonb,jsonb,text,boolean),public.booking_vehicle_candidates(text,timestamptz,timestamptz,text),public.available_booking_vehicle(text,timestamptz,timestamptz,text[],uuid),public.guard_vehicle_registry(),public.guard_vehicle_cost_history(),public.guard_vehicle_creation_request(),public.guard_instructor_vehicle_preference(),public.guard_slot_vehicle_registry() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_vehicle_registry(text,jsonb,jsonb,text,boolean),public.booking_vehicle_candidates(text,timestamptz,timestamptz,text),public.available_booking_vehicle(text,timestamptz,timestamptz,text[],uuid),public.guard_vehicle_registry(),public.guard_vehicle_cost_history(),public.guard_vehicle_creation_request(),public.guard_instructor_vehicle_preference(),public.guard_slot_vehicle_registry() TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
