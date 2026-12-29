-- QA-621 (B-D03): a doctor books an appointment for one of their patients.
--
-- Manager decision (Parnia, 24 Dec 2026): booked straight away (no request to accept). Double
-- booking prevented by the database. Record who booked. The patient can cancel or reschedule.
--
-- Before: only patients (a direct insert) and clinic staff (clinic_book_appointment) could book.
-- The overlap check lived only in clinic_book_appointment, so two patients, or a patient
-- rescheduling, could take the same time with the same doctor. Nothing recorded who booked.
--
-- 1. appointments.booked_by / booked_by_role: set by the database on every new appointment from the
--    signed-in user and their account role (patient, doctor, clinic, super admin). What the app
--    sends is ignored, and they can't be changed afterwards.
-- 2. No double booking, for every way an appointment is made or moved: a trigger refuses a new or
--    moved active appointment (scheduled, confirmed or in progress) that overlaps another active
--    appointment of the same doctor (23P01 "This time slot is already booked."). It locks per
--    doctor, so two bookings at the same moment can't both pass. Updates that don't change the
--    doctor, time or length (for example confirming or cancelling) are never refused, so any
--    overlap already in the data doesn't block other work. (A table EXCLUDE constraint can't be
--    added while old overlapping rows may exist, and can't be added NOT VALID.)
-- 3. doctor_book_appointment(patient, time, type, reason, notes): the signed-in doctor only, for a
--    patient they already have a visit with (the same care rule as prescriptions and lab orders);
--    inside their working hours, not in blocked time, in the future; the doctor's clinic (if any)
--    and price are set as for other bookings; the patient is notified ("New appointment booked",
--    with the date, the doctor and that they can cancel or reschedule). Audited.
--    The patient cancels or reschedules it as any other appointment (unchanged).
--
-- 4. A doctor can no longer insert appointments directly (the "doctors_own_appointments" rule let a
--    doctor insert a visit with any patient, which also skipped the care rule). The app never did
--    this; doctors book through doctor_book_appointment. A restrictive insert rule, so nothing else
--    changes for patients, clinics or super admins.
--
-- New columns, functions, triggers and one policy. Safe to run twice, no DROP.

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS booked_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS booked_by_role text;

-- ---------------------------------------------------------------------------
-- 1. Who booked
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fn_appointments_booked_by()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NOT NULL THEN
      NEW.booked_by := auth.uid();
      NEW.booked_by_role := coalesce((SELECT up.role::text FROM public.user_profiles up WHERE up.user_id = auth.uid()), 'unknown');
    END IF;
    RETURN NEW;
  END IF;
  -- Never changed afterwards by app users.
  IF auth.uid() IS NOT NULL THEN
    NEW.booked_by := OLD.booked_by;
    NEW.booked_by_role := OLD.booked_by_role;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_appointments_booked_by' AND tgrelid = 'public.appointments'::regclass) THEN
    CREATE TRIGGER trg_appointments_booked_by
      BEFORE INSERT OR UPDATE OF booked_by, booked_by_role ON public.appointments
      FOR EACH ROW EXECUTE FUNCTION public.fn_appointments_booked_by();
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. No double booking
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fn_appointments_no_double_booking()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_end timestamptz;
BEGIN
  IF NEW.doctor_id IS NULL OR NEW.scheduled_at IS NULL OR coalesce(NEW.is_deleted, false)
     OR NEW.status::text NOT IN ('scheduled', 'confirmed', 'in_progress') THEN
    RETURN NEW;
  END IF;
  -- An update that keeps an active appointment where it was is never refused.
  IF TG_OP = 'UPDATE'
     AND NOT coalesce(OLD.is_deleted, false)
     AND OLD.status::text IN ('scheduled', 'confirmed', 'in_progress')
     AND OLD.doctor_id = NEW.doctor_id
     AND OLD.scheduled_at = NEW.scheduled_at
     AND coalesce(OLD.duration_minutes, 30) = coalesce(NEW.duration_minutes, 30) THEN
    RETURN NEW;
  END IF;

  -- One booking at a time per doctor (the same lock as clinic_book_appointment).
  PERFORM pg_advisory_xact_lock(hashtextextended('appointment-doctor:' || NEW.doctor_id::text, 0));

  v_end := NEW.scheduled_at + make_interval(mins => coalesce(NEW.duration_minutes, 30));
  IF EXISTS (
    SELECT 1 FROM public.appointments a
    WHERE a.doctor_id = NEW.doctor_id
      AND a.id <> NEW.id
      AND NOT coalesce(a.is_deleted, false)
      AND a.status::text IN ('scheduled', 'confirmed', 'in_progress')
      AND a.scheduled_at < v_end
      AND a.scheduled_at + make_interval(mins => coalesce(a.duration_minutes, 30)) > NEW.scheduled_at
  ) THEN
    RAISE EXCEPTION 'This time slot is already booked.' USING ERRCODE = '23P01';
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_appointments_no_double_booking' AND tgrelid = 'public.appointments'::regclass) THEN
    CREATE TRIGGER trg_appointments_no_double_booking
      BEFORE INSERT OR UPDATE ON public.appointments
      FOR EACH ROW EXECUTE FUNCTION public.fn_appointments_no_double_booking();
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.fn_appointments_booked_by() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_appointments_no_double_booking() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The doctor books
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.doctor_book_appointment(
  p_patient_id uuid,
  p_scheduled_at timestamptz,
  p_type text,
  p_chief_complaint text,
  p_notes text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_doctor uuid := auth.uid();
  v_local timestamp;
  v_time time;
  v_duration integer;
  v_reason text := left(btrim(coalesce(p_chief_complaint, '')), 200);
  v_id uuid;
  v_doctor_name text;
BEGIN
  IF v_doctor IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.user_profiles up
    WHERE up.user_id = v_doctor AND up.role = 'doctor' AND coalesce(up.account_status, 'active') = 'active'
  ) THEN
    RAISE EXCEPTION 'Only a doctor can book this way.' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.user_profiles up WHERE up.user_id = p_patient_id AND up.role = 'patient') THEN
    RAISE EXCEPTION 'Patient not found.' USING ERRCODE = 'P0002';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.appointments a
    WHERE a.doctor_id = v_doctor AND a.patient_id = p_patient_id AND NOT a.is_deleted
  ) THEN
    RAISE EXCEPTION 'You can book only patients you already have a visit with.' USING ERRCODE = '42501';
  END IF;

  IF p_type IS NULL OR p_type NOT IN ('in_person', 'virtual') THEN
    RAISE EXCEPTION 'Unknown appointment type.' USING ERRCODE = '22023';
  END IF;
  IF v_reason = '' THEN
    RAISE EXCEPTION 'Give the reason for the visit.' USING ERRCODE = '22023';
  END IF;
  IF p_scheduled_at IS NULL OR p_scheduled_at <= now() THEN
    RAISE EXCEPTION 'This time has already passed.' USING ERRCODE = '22023';
  END IF;

  v_local := p_scheduled_at AT TIME ZONE 'Asia/Dubai';
  v_time := v_local::time;

  SELECT da.slot_duration_minutes
  INTO v_duration
  FROM public.doctor_availability da
  WHERE da.doctor_id = v_doctor
    AND da.is_active = true
    AND da.day_of_week = extract(dow FROM v_local)::integer
    AND da.start_time <= v_time
    AND v_time + make_interval(mins => da.slot_duration_minutes) > v_time -- no wrap past midnight
    AND v_time + make_interval(mins => da.slot_duration_minutes) <= da.end_time
  ORDER BY da.start_time
  LIMIT 1;

  IF v_duration IS NULL THEN
    RAISE EXCEPTION 'This time is outside your working hours.' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.blocked_slots bs
    WHERE bs.doctor_id = v_doctor
      AND bs.blocked_date = v_local::date
      AND bs.start_time < v_time + make_interval(mins => v_duration)
      AND bs.end_time > v_time
  ) THEN
    RAISE EXCEPTION 'You have blocked this time.' USING ERRCODE = '22023';
  END IF;

  -- The double-booking trigger checks the slot again under a lock.
  INSERT INTO public.appointments (
    facility_id, doctor_id, patient_id, type, status, scheduled_at, duration_minutes, chief_complaint, notes
  )
  VALUES (
    public.doctor_booking_facility_id(v_doctor), v_doctor, p_patient_id, p_type::public.appointment_type, 'scheduled',
    p_scheduled_at, v_duration, v_reason, NULLIF(left(btrim(coalesce(p_notes, '')), 2000), '')
  )
  RETURNING id INTO v_id;

  SELECT NULLIF(btrim(full_name), '') INTO v_doctor_name FROM public.user_profiles WHERE user_id = v_doctor;

  INSERT INTO public.notifications (user_id, type, title, body, action_url)
  VALUES (
    p_patient_id,
    'appointment',
    'New appointment booked',
    coalesce(CASE WHEN v_doctor_name ~* '^dr\.?\s' THEN v_doctor_name ELSE 'Dr. ' || v_doctor_name END, 'Your doctor')
      || ' booked an appointment for you on ' || to_char(v_local, 'DD Mon YYYY "at" HH24:MI')
      || '. You can cancel or reschedule it in the app.',
    '/patient/appointments/' || v_id
  );

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (v_doctor, 'create', 'appointments', v_id, NULL,
          jsonb_build_object('event', 'doctor_booked_appointment', 'patient_id', p_patient_id,
                             'scheduled_at', p_scheduled_at, 'type', p_type));

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.doctor_book_appointment(uuid, timestamptz, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.doctor_book_appointment(uuid, timestamptz, text, text, text) TO authenticated;

COMMENT ON FUNCTION public.doctor_book_appointment(uuid, timestamptz, text, text, text) IS
  'QA-621 / B-D03: the signed-in doctor books one of their patients straight away (working hours, blocked time, no double booking); the patient is notified and can cancel or reschedule.';

-- ---------------------------------------------------------------------------
-- 4. Doctors book only through the function below
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policy WHERE polname = 'appointments_doctor_books_through_function' AND polrelid = 'public.appointments'::regclass
  ) THEN
    CREATE POLICY appointments_doctor_books_through_function ON public.appointments
      AS RESTRICTIVE FOR INSERT TO authenticated
      WITH CHECK (doctor_id IS DISTINCT FROM auth.uid() OR patient_id = auth.uid() OR public.is_current_user_super_admin());
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
