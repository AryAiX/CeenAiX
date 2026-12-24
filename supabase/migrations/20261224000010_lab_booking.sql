-- QA-625 (B-M10): patients book a 2-hour lab visit window.
-- Parnia, 24 Dec: 2-hour windows, the lab sets the most patients per window,
-- and the patient sees the preparation notes (for example fasting).
--
-- * lab_booking_settings: one row per lab. Booking is off until the lab turns it on.
-- * lab_bookings: one active booking per lab order. Patients and the lab only read it;
--   every change goes through the functions below.
-- * lab_booking_options: the patient's (or lab's) view of one order: open windows for
--   the next 14 days, places left, preparation notes and the current booking.
-- * patient_book_lab_window: books or moves the booking; never over the lab's limit.
-- * patient_cancel_lab_booking: cancels a booking that has not started.
-- * lab_set_booking_settings: lab staff (or super admin) set hours, days, limit and notes.
--
-- Times are Dubai time (Asia/Dubai, no daylight saving). New objects only, no DROP of
-- data; safe to run twice.

CREATE TABLE IF NOT EXISTS public.lab_booking_settings (
  lab_id uuid PRIMARY KEY REFERENCES public.lab_profiles(id) ON DELETE CASCADE,
  booking_enabled boolean NOT NULL DEFAULT false,
  max_patients_per_window integer NOT NULL DEFAULT 4,
  opens_at time NOT NULL DEFAULT '07:00',
  closes_at time NOT NULL DEFAULT '19:00',
  open_days smallint[] NOT NULL DEFAULT '{1,2,3,4,5,6}',
  preparation_note text NOT NULL DEFAULT '',
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lab_booking_settings_max_range CHECK (max_patients_per_window BETWEEN 1 AND 200),
  CONSTRAINT lab_booking_settings_hours CHECK (closes_at::interval >= opens_at::interval + interval '2 hours'),
  CONSTRAINT lab_booking_settings_days CHECK (
    cardinality(open_days) BETWEEN 1 AND 7 AND open_days <@ ARRAY[1,2,3,4,5,6,7]::smallint[]
  ),
  CONSTRAINT lab_booking_settings_note_length CHECK (char_length(preparation_note) <= 1000)
);

ALTER TABLE public.lab_booking_settings ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policy WHERE polname = 'lab_booking_settings_read_lab'
       AND polrelid = 'public.lab_booking_settings'::regclass
  ) THEN
    CREATE POLICY lab_booking_settings_read_lab ON public.lab_booking_settings
      FOR SELECT TO authenticated
      USING (public.is_current_user_super_admin() OR public.is_current_user_in_lab(lab_id));
  END IF;
END
$$;

REVOKE ALL ON public.lab_booking_settings FROM anon, authenticated;
GRANT SELECT ON public.lab_booking_settings TO authenticated;

CREATE TABLE IF NOT EXISTS public.lab_bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lab_order_id uuid NOT NULL REFERENCES public.lab_orders(id) ON DELETE CASCADE,
  lab_id uuid NOT NULL REFERENCES public.lab_profiles(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  window_start timestamptz NOT NULL,
  window_end timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'booked',
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  cancelled_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT lab_bookings_status_check CHECK (status IN ('booked', 'cancelled')),
  CONSTRAINT lab_bookings_two_hours CHECK (window_end = window_start + interval '2 hours')
);

CREATE UNIQUE INDEX IF NOT EXISTS lab_bookings_one_active_per_order
  ON public.lab_bookings (lab_order_id) WHERE status = 'booked';
CREATE INDEX IF NOT EXISTS lab_bookings_lab_window
  ON public.lab_bookings (lab_id, window_start) WHERE status = 'booked';
CREATE INDEX IF NOT EXISTS lab_bookings_patient
  ON public.lab_bookings (patient_id);

ALTER TABLE public.lab_bookings ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policy WHERE polname = 'lab_bookings_read_own_or_lab'
       AND polrelid = 'public.lab_bookings'::regclass
  ) THEN
    CREATE POLICY lab_bookings_read_own_or_lab ON public.lab_bookings
      FOR SELECT TO authenticated
      USING (
        patient_id = auth.uid()
        OR public.is_current_user_super_admin()
        OR public.is_current_user_in_lab(lab_id)
      );
  END IF;
END
$$;

REVOKE ALL ON public.lab_bookings FROM anon, authenticated;
GRANT SELECT ON public.lab_bookings TO authenticated;

-- A window start is valid when it falls on an open day, on a 2-hour step from the
-- opening time, ends by closing time, has not started and is within 60 days.
CREATE OR REPLACE FUNCTION public.lab_booking_window_is_valid(
  p_settings public.lab_booking_settings,
  p_window_start timestamptz
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_local timestamp := p_window_start AT TIME ZONE 'Asia/Dubai';
  v_today date := (now() AT TIME ZONE 'Asia/Dubai')::date;
  v_t interval := (p_window_start AT TIME ZONE 'Asia/Dubai')::time::interval;
BEGIN
  IF p_window_start IS NULL OR p_window_start <= now() THEN
    RETURN false;
  END IF;
  IF v_local::date > v_today + 60 THEN
    RETURN false;
  END IF;
  IF NOT (extract(isodow FROM v_local)::smallint = ANY (p_settings.open_days)) THEN
    RETURN false;
  END IF;
  -- Interval maths, not time maths, so nothing wraps past midnight.
  IF v_t < p_settings.opens_at::interval
     OR v_t + interval '2 hours' > p_settings.closes_at::interval THEN
    RETURN false;
  END IF;
  RETURN mod(extract(epoch FROM v_t - p_settings.opens_at::interval)::bigint, 7200) = 0;
END;
$$;

REVOKE ALL ON FUNCTION public.lab_booking_window_is_valid(public.lab_booking_settings, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_booking_window_is_valid(public.lab_booking_settings, timestamptz) FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.lab_booking_options(p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_order public.lab_orders%ROWTYPE;
  v_settings public.lab_booking_settings%ROWTYPE;
  v_booking public.lab_bookings%ROWTYPE;
  v_today date := (now() AT TIME ZONE 'Asia/Dubai')::date;
  v_windows jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to book a lab visit.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_order FROM public.lab_orders o WHERE o.id = p_order_id AND NOT o.is_deleted;
  IF NOT FOUND OR NOT (
    v_order.patient_id = v_uid
    OR public.is_current_user_super_admin()
    OR (v_order.assigned_lab_id IS NOT NULL AND public.is_current_user_in_lab(v_order.assigned_lab_id))
  ) THEN
    RAISE EXCEPTION 'Lab order not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_booking FROM public.lab_bookings b
   WHERE b.lab_order_id = v_order.id AND b.status = 'booked';

  IF v_order.assigned_lab_id IS NOT NULL THEN
    SELECT * INTO v_settings FROM public.lab_booking_settings s WHERE s.lab_id = v_order.assigned_lab_id;
  END IF;

  IF v_settings.lab_id IS NOT NULL AND v_settings.booking_enabled AND v_order.status = 'ordered' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object(
             'start', w.window_start,
             'end', w.window_start + interval '2 hours',
             'placesLeft', greatest(v_settings.max_patients_per_window - w.booked, 0),
             'mine', w.mine
           ) ORDER BY w.window_start), '[]'::jsonb)
      INTO v_windows
      FROM (
        SELECT ws.window_start,
               (SELECT count(*) FROM public.lab_bookings b
                 WHERE b.lab_id = v_settings.lab_id AND b.status = 'booked'
                   AND b.window_start = ws.window_start
                   AND b.lab_order_id <> v_order.id)::integer AS booked,
               (v_booking.id IS NOT NULL AND v_booking.window_start = ws.window_start) AS mine
          FROM (
            SELECT ((d::date + v_settings.opens_at + make_interval(hours => 2 * k)) AT TIME ZONE 'Asia/Dubai') AS window_start
              FROM generate_series(v_today, v_today + 13, interval '1 day') AS d,
                   generate_series(0, 11) AS k
             WHERE extract(isodow FROM d)::smallint = ANY (v_settings.open_days)
               AND v_settings.opens_at::interval + make_interval(hours => 2 * k + 2) <= v_settings.closes_at::interval
          ) ws
         WHERE ws.window_start > now()
      ) w;
  END IF;

  RETURN jsonb_build_object(
    'labAssigned', v_order.assigned_lab_id IS NOT NULL,
    'bookingEnabled', coalesce(v_settings.booking_enabled, false),
    'canBook', coalesce(v_settings.booking_enabled, false) AND v_order.status = 'ordered',
    'maxPatientsPerWindow', v_settings.max_patients_per_window,
    'preparationNote', nullif(v_settings.preparation_note, ''),
    'fastingRequired', v_order.fasting_required,
    'fastingInstructions', nullif(btrim(coalesce(v_order.fasting_instructions, '')), ''),
    'windows', v_windows,
    'booking', CASE WHEN v_booking.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', v_booking.id,
      'start', v_booking.window_start,
      'end', v_booking.window_end
    ) END
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.patient_book_lab_window(p_order_id uuid, p_window_start timestamptz)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_order public.lab_orders%ROWTYPE;
  v_settings public.lab_booking_settings%ROWTYPE;
  v_existing public.lab_bookings%ROWTYPE;
  v_booked integer;
  v_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to book a lab visit.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_order FROM public.lab_orders o
   WHERE o.id = p_order_id AND NOT o.is_deleted AND o.patient_id = v_uid
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lab order not found.' USING ERRCODE = 'P0002';
  END IF;
  IF v_order.status <> 'ordered' THEN
    RAISE EXCEPTION 'This test can no longer be booked: the sample is already with the lab.'
      USING ERRCODE = '22023', HINT = 'order_not_bookable';
  END IF;
  IF v_order.assigned_lab_id IS NULL THEN
    RAISE EXCEPTION 'No lab is assigned to this order yet.' USING ERRCODE = '22023', HINT = 'booking_off';
  END IF;

  -- Locking the lab's settings row makes bookings for one lab wait for each other,
  -- so two patients can't take the last place at the same time.
  SELECT * INTO v_settings FROM public.lab_booking_settings s
   WHERE s.lab_id = v_order.assigned_lab_id
   FOR UPDATE;
  IF NOT FOUND OR NOT v_settings.booking_enabled THEN
    RAISE EXCEPTION 'This lab does not take online bookings yet.' USING ERRCODE = '22023', HINT = 'booking_off';
  END IF;

  IF NOT public.lab_booking_window_is_valid(v_settings, p_window_start) THEN
    RAISE EXCEPTION 'Choose one of the lab''s open 2-hour windows.' USING ERRCODE = '22023', HINT = 'invalid_window';
  END IF;

  SELECT * INTO v_existing FROM public.lab_bookings b
   WHERE b.lab_order_id = v_order.id AND b.status = 'booked';
  IF FOUND AND v_existing.window_start = p_window_start THEN
    RETURN v_existing.id;
  END IF;

  SELECT count(*) INTO v_booked FROM public.lab_bookings b
   WHERE b.lab_id = v_settings.lab_id AND b.status = 'booked'
     AND b.window_start = p_window_start;
  IF v_booked >= v_settings.max_patients_per_window THEN
    RAISE EXCEPTION 'This window is full. Please choose another time.' USING ERRCODE = 'P0001', HINT = 'window_full';
  END IF;

  IF v_existing.id IS NOT NULL THEN
    UPDATE public.lab_bookings
       SET status = 'cancelled', cancelled_at = now(), cancelled_by = v_uid
     WHERE id = v_existing.id;
  END IF;

  INSERT INTO public.lab_bookings (lab_order_id, lab_id, patient_id, window_start, window_end)
  VALUES (v_order.id, v_settings.lab_id, v_uid, p_window_start, p_window_start + interval '2 hours')
  RETURNING id INTO v_id;

  PERFORM public.notify_lab_members(
    v_settings.lab_id,
    'lab_result',
    CASE WHEN v_existing.id IS NULL THEN 'New lab visit booked' ELSE 'Lab visit moved' END,
    concat_ws(' · ',
      nullif(v_order.lab_order_code, ''),
      to_char(p_window_start AT TIME ZONE 'Asia/Dubai', 'DD Mon YYYY HH24:MI') || '–'
        || to_char((p_window_start + interval '2 hours') AT TIME ZONE 'Asia/Dubai', 'HH24:MI')),
    '/lab/settings'
  );

  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.patient_cancel_lab_booking(p_booking_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_booking public.lab_bookings%ROWTYPE;
  v_code text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to cancel a lab visit.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_booking FROM public.lab_bookings b
   WHERE b.id = p_booking_id AND b.patient_id = v_uid AND b.status = 'booked'
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Booking not found.' USING ERRCODE = 'P0002';
  END IF;
  IF v_booking.window_start <= now() THEN
    RAISE EXCEPTION 'This visit has already started and can''t be cancelled here.'
      USING ERRCODE = '22023', HINT = 'window_started';
  END IF;

  UPDATE public.lab_bookings
     SET status = 'cancelled', cancelled_at = now(), cancelled_by = v_uid
   WHERE id = v_booking.id;

  SELECT o.lab_order_code INTO v_code FROM public.lab_orders o WHERE o.id = v_booking.lab_order_id;
  PERFORM public.notify_lab_members(
    v_booking.lab_id,
    'lab_result',
    'Lab visit cancelled',
    concat_ws(' · ',
      nullif(v_code, ''),
      to_char(v_booking.window_start AT TIME ZONE 'Asia/Dubai', 'DD Mon YYYY HH24:MI') || '–'
        || to_char(v_booking.window_end AT TIME ZONE 'Asia/Dubai', 'HH24:MI')),
    '/lab/settings'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.lab_set_booking_settings(
  p_lab_id uuid,
  p_booking_enabled boolean,
  p_max_patients_per_window integer,
  p_opens_at time,
  p_closes_at time,
  p_open_days smallint[],
  p_preparation_note text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_old public.lab_booking_settings%ROWTYPE;
  v_new public.lab_booking_settings%ROWTYPE;
  v_note text := btrim(coalesce(p_preparation_note, ''));
  v_days smallint[] := (SELECT array_agg(DISTINCT d ORDER BY d) FROM unnest(p_open_days) AS d WHERE d IS NOT NULL);
BEGIN
  IF v_uid IS NULL OR p_lab_id IS NULL
     OR NOT (public.is_current_user_super_admin() OR public.is_current_user_in_lab(p_lab_id)) THEN
    RAISE EXCEPTION 'Only this lab''s team can change its booking settings.' USING ERRCODE = '42501';
  END IF;
  IF p_booking_enabled IS NULL THEN
    RAISE EXCEPTION 'Say whether online booking is on.' USING ERRCODE = '22023';
  END IF;
  IF p_max_patients_per_window IS NULL OR p_max_patients_per_window NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Patients per window must be between 1 and 200.' USING ERRCODE = '22023', HINT = 'max_range';
  END IF;
  IF p_opens_at IS NULL OR p_closes_at IS NULL
     OR p_closes_at::interval < p_opens_at::interval + interval '2 hours' THEN
    RAISE EXCEPTION 'Closing time must be at least 2 hours after opening time.' USING ERRCODE = '22023', HINT = 'hours';
  END IF;
  IF v_days IS NULL OR NOT (v_days <@ ARRAY[1,2,3,4,5,6,7]::smallint[]) THEN
    RAISE EXCEPTION 'Choose at least one open day.' USING ERRCODE = '22023', HINT = 'days';
  END IF;
  IF char_length(v_note) > 1000 THEN
    RAISE EXCEPTION 'Preparation notes can be at most 1000 characters.' USING ERRCODE = '22023', HINT = 'note_length';
  END IF;

  SELECT * INTO v_old FROM public.lab_booking_settings s WHERE s.lab_id = p_lab_id FOR UPDATE;

  INSERT INTO public.lab_booking_settings AS s (
    lab_id, booking_enabled, max_patients_per_window, opens_at, closes_at, open_days,
    preparation_note, updated_by, updated_at
  )
  VALUES (
    p_lab_id, p_booking_enabled, p_max_patients_per_window, p_opens_at, p_closes_at,
    v_days,
    v_note, v_uid, now()
  )
  ON CONFLICT (lab_id) DO UPDATE
     SET booking_enabled = EXCLUDED.booking_enabled,
         max_patients_per_window = EXCLUDED.max_patients_per_window,
         opens_at = EXCLUDED.opens_at,
         closes_at = EXCLUDED.closes_at,
         open_days = EXCLUDED.open_days,
         preparation_note = EXCLUDED.preparation_note,
         updated_by = EXCLUDED.updated_by,
         updated_at = EXCLUDED.updated_at
  RETURNING * INTO v_new;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (
    v_uid,
    (CASE WHEN v_old.lab_id IS NULL THEN 'create' ELSE 'update' END)::public.audit_action,
    'lab_booking_settings',
    p_lab_id,
    CASE WHEN v_old.lab_id IS NULL THEN NULL ELSE to_jsonb(v_old) - 'updated_by' - 'updated_at' END,
    to_jsonb(v_new) - 'updated_by' - 'updated_at'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.lab_booking_options(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_booking_options(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.lab_booking_options(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.patient_book_lab_window(uuid, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.patient_book_lab_window(uuid, timestamptz) FROM anon;
GRANT EXECUTE ON FUNCTION public.patient_book_lab_window(uuid, timestamptz) TO authenticated;

REVOKE ALL ON FUNCTION public.patient_cancel_lab_booking(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.patient_cancel_lab_booking(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.patient_cancel_lab_booking(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.lab_set_booking_settings(uuid, boolean, integer, time, time, smallint[], text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_set_booking_settings(uuid, boolean, integer, time, time, smallint[], text) FROM anon;
GRANT EXECUTE ON FUNCTION public.lab_set_booking_settings(uuid, boolean, integer, time, time, smallint[], text) TO authenticated;

NOTIFY pgrst, 'reload schema';
