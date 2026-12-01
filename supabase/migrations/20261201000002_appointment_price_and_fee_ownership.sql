-- QA-216 / CLN-05 and CLN-13 (product decisions, 2026-11-30).
--
-- 1. The price is shown at booking and copied onto the appointment.
--    Appointments had no price, so the clinic portal could only estimate it from the CURRENT fee
--    list (QA-195), and a fee change rewrote the price of every past visit. Each new appointment
--    now keeps the price it was booked at:
--      * a clinic service chosen at booking  -> that service's price (facility_services);
--      * otherwise a clinic doctor            -> the clinic's fee for that doctor (telemedicine fee
--        for a video visit, follow-up fee for "Follow-up Visit", else the consultation fee; the
--        same rule as the clinic portal estimate);
--      * otherwise an independent doctor      -> the doctor's own consultation fee.
--    No fee set -> no price (NULL, shown as "not set", never AED 0). The price is worked out in the
--    database on every insert, so what a patient or clinic sends is ignored, and it cannot be
--    changed afterwards except by a super admin. get_appointment_price_quote() returns the same
--    price for the booking screens before saving.
--    clinic_book_appointment gains an optional p_service_id (a new argument, so the old
--    six-argument version is replaced).
--
-- 2. The consultation fee belongs to the clinic for clinic doctors; doctors only see it.
--    Independent doctors (no active clinic) set their own fee.
--      * doctor_profiles.consultation_fee can only be changed by the doctor while they have no
--        active clinic link;
--      * a doctor can no longer change the fees on their own clinic link (facility_staff) — the
--        doctor rule allowed it in the same update that accepted or declined an invitation;
--      * get_bookable_doctors() no longer falls back to the doctor's own fee for a clinic doctor
--        whose clinic has not set one.
--
-- No data is deleted. Safe to run more than once.

-- ---------------------------------------------------------------------------
-- 1. Price snapshot on appointments
-- ---------------------------------------------------------------------------

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS service_id uuid REFERENCES public.facility_services(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS price_amount numeric(12, 2),
  ADD COLUMN IF NOT EXISTS price_currency text,
  ADD COLUMN IF NOT EXISTS price_source text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_price_chk') THEN
    ALTER TABLE public.appointments
      ADD CONSTRAINT appointments_price_chk CHECK (
        (price_amount IS NULL OR price_amount >= 0)
        AND (price_source IS NULL OR price_source IN ('facility_service', 'clinic_fee', 'doctor_fee'))
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_appointments_service_id
  ON public.appointments(service_id) WHERE service_id IS NOT NULL;

COMMENT ON COLUMN public.appointments.price_amount IS
  'CLN-05: price at booking time (NULL when no fee was set). Set by set_appointment_price_snapshot.';
COMMENT ON COLUMN public.appointments.price_source IS
  'CLN-05: facility_service (chosen service), clinic_fee (clinic fee for the doctor) or doctor_fee (independent doctor).';

-- True when the doctor has an accepted / active link at an active clinic.
CREATE OR REPLACE FUNCTION public.doctor_has_active_clinic_link(p_doctor_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.facility_staff fs
    JOIN public.facilities f ON f.id = fs.facility_id
    WHERE fs.doctor_user_id = p_doctor_id
      AND fs.is_active = true
      AND fs.invitation_status::text IN ('accepted', 'active')
      AND f.is_active = true
      AND f.is_deleted = false
  );
$$;

REVOKE ALL ON FUNCTION public.doctor_has_active_clinic_link(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.doctor_has_active_clinic_link(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.doctor_has_active_clinic_link(uuid) TO authenticated;

-- The clinic a patient books the doctor at: the most recently updated active link
-- (the same choice get_bookable_doctors makes for the address and fee).
CREATE OR REPLACE FUNCTION public.doctor_booking_facility_id(p_doctor_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT fs.facility_id
  FROM public.facility_staff fs
  JOIN public.facilities f ON f.id = fs.facility_id
  WHERE fs.doctor_user_id = p_doctor_id
    AND fs.is_active = true
    AND fs.invitation_status::text IN ('accepted', 'active')
    AND f.is_active = true
    AND f.is_deleted = false
  ORDER BY fs.updated_at DESC
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.doctor_booking_facility_id(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.doctor_booking_facility_id(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.doctor_booking_facility_id(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.appointment_price_for(
  p_facility_id uuid,
  p_doctor_id uuid,
  p_type text,
  p_reason text,
  p_service_id uuid
)
RETURNS TABLE(amount numeric, currency text, source text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_amount numeric;
  v_currency text;
  v_consultation numeric;
  v_telemedicine numeric;
  v_follow_up numeric;
BEGIN
  IF p_service_id IS NOT NULL THEN
    SELECT fsv.default_price, fsv.currency INTO v_amount, v_currency
    FROM public.facility_services fsv
    WHERE fsv.id = p_service_id
      AND fsv.facility_id = p_facility_id
      AND fsv.is_active = true
      AND fsv.is_deleted = false;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'This service is not offered at this clinic.' USING ERRCODE = 'P0002';
    END IF;
    RETURN QUERY SELECT v_amount, coalesce(v_currency, 'AED'), 'facility_service'::text;
    RETURN;
  END IF;

  IF p_facility_id IS NOT NULL THEN
    SELECT fs.consultation_fee, fs.telemedicine_fee, fs.follow_up_fee
    INTO v_consultation, v_telemedicine, v_follow_up
    FROM public.facility_staff fs
    WHERE fs.facility_id = p_facility_id
      AND fs.doctor_user_id = p_doctor_id
    ORDER BY (fs.is_active AND fs.invitation_status::text IN ('accepted', 'active')) DESC, fs.updated_at DESC
    LIMIT 1;
    IF FOUND THEN
      v_amount := CASE
        WHEN p_type = 'virtual' THEN coalesce(v_telemedicine, v_consultation)
        WHEN p_reason = 'Follow-up Visit' THEN coalesce(v_follow_up, v_consultation)
        ELSE v_consultation
      END;
      RETURN QUERY SELECT v_amount, CASE WHEN v_amount IS NULL THEN NULL ELSE 'AED' END, 'clinic_fee'::text;
      RETURN;
    END IF;
  END IF;

  IF public.doctor_has_active_clinic_link(p_doctor_id) THEN
    RETURN QUERY SELECT NULL::numeric, NULL::text, 'clinic_fee'::text;
    RETURN;
  END IF;

  SELECT dp.consultation_fee INTO v_amount
  FROM public.doctor_profiles dp
  WHERE dp.user_id = p_doctor_id;
  RETURN QUERY SELECT v_amount, CASE WHEN v_amount IS NULL THEN NULL ELSE 'AED' END, 'doctor_fee'::text;
END;
$$;

REVOKE ALL ON FUNCTION public.appointment_price_for(uuid, uuid, text, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.appointment_price_for(uuid, uuid, text, text, uuid) FROM anon;
REVOKE ALL ON FUNCTION public.appointment_price_for(uuid, uuid, text, text, uuid) FROM authenticated;

COMMENT ON FUNCTION public.appointment_price_for(uuid, uuid, text, text, uuid) IS
  'CLN-05: booking price rule: chosen clinic service, else the clinic fee for the doctor (telemedicine / follow-up / consultation), else the independent doctor''s own fee.';

-- Price shown on the booking screens. Clinic staff get their own clinic's price; anyone else
-- (a patient) gets the price at the clinic the doctor is booked at, plus that clinic id, which the
-- patient booking saves on the appointment.
CREATE OR REPLACE FUNCTION public.get_appointment_price_quote(
  p_doctor_id uuid,
  p_type text DEFAULT 'in_person',
  p_reason text DEFAULT NULL,
  p_service_id uuid DEFAULT NULL
)
RETURNS TABLE(facility_id uuid, amount numeric, currency text, source text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_facility_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in to see the price.' USING ERRCODE = '42501';
  END IF;

  IF public.clinic_member_can_manage() THEN
    v_facility_id := public.current_user_clinic_facility_id();
  ELSE
    v_facility_id := public.doctor_booking_facility_id(p_doctor_id);
  END IF;

  RETURN QUERY
  SELECT v_facility_id, q.amount, q.currency, q.source
  FROM public.appointment_price_for(v_facility_id, p_doctor_id, p_type, p_reason, p_service_id) q;
END;
$$;

REVOKE ALL ON FUNCTION public.get_appointment_price_quote(uuid, text, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_appointment_price_quote(uuid, text, text, uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_appointment_price_quote(uuid, text, text, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_appointment_price_snapshot()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_quote record;
BEGIN
  SELECT * INTO v_quote
  FROM public.appointment_price_for(
    NEW.facility_id, NEW.doctor_id, NEW.type::text, NEW.chief_complaint, NEW.service_id
  );
  NEW.price_amount := v_quote.amount;
  NEW.price_currency := v_quote.currency;
  NEW.price_source := v_quote.source;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.set_appointment_price_snapshot() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_appointment_price_snapshot() FROM anon;

DROP TRIGGER IF EXISTS trg_set_appointment_price_snapshot ON public.appointments;
CREATE TRIGGER trg_set_appointment_price_snapshot
  BEFORE INSERT ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.set_appointment_price_snapshot();

-- Not SECURITY DEFINER on purpose: current_user is 'authenticated' only for direct API writes.
CREATE OR REPLACE FUNCTION public.keep_appointment_price_snapshot()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF current_user = 'authenticated' AND NOT public.is_current_user_super_admin() THEN
    NEW.service_id := OLD.service_id;
    NEW.price_amount := OLD.price_amount;
    NEW.price_currency := OLD.price_currency;
    NEW.price_source := OLD.price_source;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_keep_appointment_price_snapshot ON public.appointments;
CREATE TRIGGER trg_keep_appointment_price_snapshot
  BEFORE UPDATE ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.keep_appointment_price_snapshot();

-- ---------------------------------------------------------------------------
-- 2. Clinic booking with an optional service
-- ---------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.clinic_book_appointment(uuid, uuid, timestamptz, text, text, text);

CREATE OR REPLACE FUNCTION public.clinic_book_appointment(
  p_doctor_id uuid,
  p_patient_id uuid,
  p_scheduled_at timestamptz,
  p_type text DEFAULT 'in_person',
  p_chief_complaint text DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_service_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_facility_id uuid := public.current_user_clinic_facility_id();
  v_local timestamp;
  v_time time;
  v_duration integer;
  v_end timestamptz;
  v_id uuid;
  v_clinic_name text;
  v_doctor_name text;
  v_patient_name text;
  v_when text;
BEGIN
  IF auth.uid() IS NULL OR v_facility_id IS NULL OR NOT public.clinic_member_can_manage() THEN
    RAISE EXCEPTION 'Not authorized to book appointments.' USING ERRCODE = '42501';
  END IF;

  IF p_type IS NULL OR p_type NOT IN ('in_person', 'virtual') THEN
    RAISE EXCEPTION 'Unknown appointment type.' USING ERRCODE = '22023';
  END IF;

  IF p_scheduled_at IS NULL OR p_scheduled_at <= now() THEN
    RAISE EXCEPTION 'This time has already passed.' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.facility_staff fs
    WHERE fs.facility_id = v_facility_id
      AND fs.doctor_user_id = p_doctor_id
      AND fs.is_active = true
      AND fs.invitation_status IN ('accepted', 'active')
  ) THEN
    RAISE EXCEPTION 'This doctor cannot be booked at this clinic.' USING ERRCODE = 'P0002';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.user_profiles up
    WHERE up.user_id = p_patient_id AND up.role = 'patient'
  ) THEN
    RAISE EXCEPTION 'Patient not found.' USING ERRCODE = 'P0002';
  END IF;

  IF p_service_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.facility_services fsv
    WHERE fsv.id = p_service_id
      AND fsv.facility_id = v_facility_id
      AND fsv.is_active = true
      AND fsv.is_deleted = false
  ) THEN
    RAISE EXCEPTION 'This service is not offered at this clinic.' USING ERRCODE = 'P0002';
  END IF;

  -- One booking at a time per doctor, so two people cannot take the same slot.
  PERFORM pg_advisory_xact_lock(hashtextextended('appointment-doctor:' || p_doctor_id::text, 0));

  v_local := p_scheduled_at AT TIME ZONE 'Asia/Dubai';
  v_time := v_local::time;

  SELECT da.slot_duration_minutes
  INTO v_duration
  FROM public.doctor_availability da
  WHERE da.doctor_id = p_doctor_id
    AND da.is_active = true
    AND da.day_of_week = extract(dow FROM v_local)::integer
    AND da.start_time <= v_time
    AND v_time + make_interval(mins => da.slot_duration_minutes) > v_time -- no wrap past midnight
    AND v_time + make_interval(mins => da.slot_duration_minutes) <= da.end_time
  ORDER BY da.start_time
  LIMIT 1;

  IF v_duration IS NULL THEN
    RAISE EXCEPTION 'This time is outside the doctor''s working hours.' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.blocked_slots bs
    WHERE bs.doctor_id = p_doctor_id
      AND bs.blocked_date = v_local::date
      AND bs.start_time < v_time + make_interval(mins => v_duration)
      AND bs.end_time > v_time
  ) THEN
    RAISE EXCEPTION 'The doctor has blocked this time.' USING ERRCODE = '22023';
  END IF;

  v_end := p_scheduled_at + make_interval(mins => v_duration);

  IF EXISTS (
    SELECT 1 FROM public.appointments a
    WHERE a.doctor_id = p_doctor_id
      AND a.is_deleted = false
      AND a.status IN ('scheduled', 'confirmed', 'in_progress')
      AND a.scheduled_at < v_end
      AND a.scheduled_at + make_interval(mins => coalesce(a.duration_minutes, 30)) > p_scheduled_at
  ) THEN
    RAISE EXCEPTION 'This time slot is already booked.' USING ERRCODE = '23P01';
  END IF;

  INSERT INTO public.appointments (
    facility_id, doctor_id, patient_id, type, status, scheduled_at, duration_minutes,
    chief_complaint, notes, service_id
  )
  VALUES (
    v_facility_id, p_doctor_id, p_patient_id, p_type::public.appointment_type, 'scheduled',
    p_scheduled_at, v_duration,
    coalesce(NULLIF(left(btrim(coalesce(p_chief_complaint, '')), 200), ''), 'Consultation'),
    NULLIF(left(btrim(coalesce(p_notes, '')), 2000), ''),
    p_service_id
  )
  RETURNING id INTO v_id;

  SELECT NULLIF(btrim(coalesce(f.name_en, f.name)), '') INTO v_clinic_name
  FROM public.facilities f WHERE f.id = v_facility_id;
  SELECT NULLIF(btrim(full_name), '') INTO v_doctor_name
  FROM public.user_profiles WHERE user_id = p_doctor_id;
  SELECT NULLIF(btrim(full_name), '') INTO v_patient_name
  FROM public.user_profiles WHERE user_id = p_patient_id;
  v_when := to_char(v_local, 'DD Mon YYYY "at" HH24:MI');

  INSERT INTO public.notifications (user_id, type, title, body, action_url)
  VALUES (
    p_patient_id,
    'appointment',
    'New appointment booked',
    'Your appointment'
      || COALESCE(' with ' || v_doctor_name, '')
      || ' on ' || v_when
      || ' has been booked by ' || COALESCE(v_clinic_name, 'the clinic') || '.',
    '/patient/appointments/' || v_id
  );

  INSERT INTO public.notifications (user_id, type, title, body, action_url)
  VALUES (
    p_doctor_id,
    'appointment',
    'New appointment booked by the clinic',
    COALESCE(v_clinic_name, 'The clinic')
      || ' booked'
      || COALESCE(' ' || v_patient_name, ' a patient')
      || ' with you on ' || v_when || '.',
    '/doctor/appointments/' || v_id
  );

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.clinic_book_appointment(uuid, uuid, timestamptz, text, text, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.clinic_book_appointment(uuid, uuid, timestamptz, text, text, text, uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.clinic_book_appointment(uuid, uuid, timestamptz, text, text, text, uuid) TO authenticated;

COMMENT ON FUNCTION public.clinic_book_appointment(uuid, uuid, timestamptz, text, text, text, uuid) IS
  'QA-191 / CLN-05: clinic admin/manager books a patient with a clinic doctor in one transaction (working hours, blocked time, overlap), optionally for a clinic service; the price is copied onto the appointment; patient and doctor notified.';

-- ---------------------------------------------------------------------------
-- 3. Fee ownership
-- ---------------------------------------------------------------------------

-- Not SECURITY DEFINER on purpose (see guard_facility_staff_link_changes).
CREATE OR REPLACE FUNCTION public.guard_doctor_consultation_fee()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF current_user <> 'authenticated' OR public.is_current_user_super_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.consultation_fee IS DISTINCT FROM OLD.consultation_fee
     AND public.doctor_has_active_clinic_link(NEW.user_id) THEN
    RAISE EXCEPTION 'Your clinic sets your consultation fee.' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_doctor_consultation_fee ON public.doctor_profiles;
CREATE TRIGGER trg_guard_doctor_consultation_fee
  BEFORE UPDATE ON public.doctor_profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_doctor_consultation_fee();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'doctor_profiles_consultation_fee_range_chk') THEN
    ALTER TABLE public.doctor_profiles
      ADD CONSTRAINT doctor_profiles_consultation_fee_range_chk
      CHECK (consultation_fee IS NULL OR (consultation_fee >= 0 AND consultation_fee <= 100000)) NOT VALID;
  END IF;
END $$;

-- Same guard as 20261123000003, plus: the doctor's own link may not carry or change fees.
CREATE OR REPLACE FUNCTION public.guard_facility_staff_link_changes()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF current_user <> 'authenticated' OR public.is_current_user_super_admin() THEN
    RETURN NEW;
  END IF;

  -- The doctor's own link is governed by the doctor rules (QA-174); the clinic owns its fees.
  IF NEW.doctor_user_id = auth.uid() AND (TG_OP = 'INSERT' OR OLD.doctor_user_id = auth.uid()) THEN
    IF TG_OP = 'INSERT' THEN
      NEW.consultation_fee := NULL;
      NEW.telemedicine_fee := NULL;
      NEW.follow_up_fee := NULL;
    ELSIF NEW.consultation_fee IS DISTINCT FROM OLD.consultation_fee
       OR NEW.telemedicine_fee IS DISTINCT FROM OLD.telemedicine_fee
       OR NEW.follow_up_fee IS DISTINCT FROM OLD.follow_up_fee
       OR NEW.clinic_managed_pricing IS DISTINCT FROM OLD.clinic_managed_pricing THEN
      RAISE EXCEPTION 'Your clinic sets your fees.' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'Use clinic_doctor_link_action to invite a doctor.' USING ERRCODE = '42501';
  END IF;

  IF NEW.invitation_status IS DISTINCT FROM OLD.invitation_status
     OR NEW.is_active IS DISTINCT FROM OLD.is_active
     OR NEW.doctor_user_id IS DISTINCT FROM OLD.doctor_user_id
     OR NEW.facility_id IS DISTINCT FROM OLD.facility_id THEN
    RAISE EXCEPTION 'Use clinic_doctor_link_action to change a doctor''s clinic status.' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

-- Same name, arguments and result columns as 20261124000001; only the fee rule changes.
CREATE OR REPLACE FUNCTION public.get_bookable_doctors()
RETURNS TABLE(
  user_id uuid,
  full_name text,
  specialty text,
  specialization_ids uuid[],
  city text,
  address text,
  bio text,
  consultation_fee numeric,
  active_availability_count bigint
)
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT
    up.user_id,
    up.full_name,
    dp.specialization AS specialty,
    COALESCE(
      array_agg(DISTINCT ds.specialization_id) FILTER (WHERE ds.specialization_id IS NOT NULL),
      ARRAY[]::uuid[]
    ) AS specialization_ids,
    COALESCE(NULLIF(btrim(clinic.city), ''), up.city) AS city,
    CASE
      WHEN clinic.facility_id IS NOT NULL THEN clinic.address
      WHEN auth.uid() IS NOT NULL THEN up.address
      ELSE NULL
    END AS address,
    dp.bio,
    CASE
      WHEN clinic.facility_id IS NOT NULL THEN clinic.consultation_fee
      ELSE dp.consultation_fee
    END AS consultation_fee,
    COUNT(DISTINCT da.id) AS active_availability_count
  FROM public.user_profiles up
  JOIN public.doctor_profiles dp
    ON dp.user_id = up.user_id
  LEFT JOIN LATERAL (
    SELECT fs.facility_id, f.address, f.city, fs.consultation_fee
    FROM public.facility_staff fs
    JOIN public.facilities f
      ON f.id = fs.facility_id
    WHERE fs.doctor_user_id = up.user_id
      AND fs.is_active = true
      AND fs.invitation_status::text IN ('accepted', 'active')
      AND f.is_active = true
      AND f.is_deleted = false
    ORDER BY fs.updated_at DESC
    LIMIT 1
  ) clinic ON true
  LEFT JOIN public.doctor_availability da
    ON da.doctor_id = up.user_id
   AND da.is_active = true
  LEFT JOIN public.doctor_specializations ds
    ON ds.doctor_user_id = up.user_id
  WHERE up.role = 'doctor'
  GROUP BY
    up.user_id,
    up.full_name,
    dp.specialization,
    up.city,
    up.address,
    dp.bio,
    dp.consultation_fee,
    clinic.facility_id,
    clinic.city,
    clinic.address,
    clinic.consultation_fee
  ORDER BY lower(up.full_name);
$function$;
