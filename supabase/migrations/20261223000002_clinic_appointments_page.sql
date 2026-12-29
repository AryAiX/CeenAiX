-- QA-598 (backlog B-C05, part 1): clinic Appointments loads 50 visits at a time from the database.
--
-- Before: the page read every visit of the clinic (in pages of 1,000, up to 20,000, QA-197),
-- looked up every patient and doctor name, and filtered by day, status, doctor and search
-- in the browser. A busy clinic downloads its whole history on every visit to the page.
--
-- Now:
--   clinic_list_appointments_page(p_range, p_status, p_doctor_id, p_search, p_reasons, p_limit, p_offset)
--     returns { total, rows } for the caller's clinic only: 50 at a time (at most 200),
--     newest first (as before). p_range is today / upcoming / past / all by the clinic
--     (Dubai) calendar day. The search ignores extra spaces, treats % and _ as plain
--     characters and matches the patient's name, the doctor's name or the visit reason;
--     p_reasons lets the page also match stored reasons whose translated label matches.
--     Each row carries the patient's name and phone (the same fields clinic_patient_profiles
--     gives, QA-208) and the doctor's name and specialty.
--   clinic_appointment_summary()
--     returns the four figures at the top of the page for the whole clinic: visits today,
--     completed today, upcoming (today or later, scheduled / confirmed) and today's
--     completed visits with their saved price (so the page can still estimate revenue
--     the same way, QA-195).
-- Both need an active member of an active clinic (current_user_clinic_facility_id, QA-583).
--
-- Safe to run twice: CREATE OR REPLACE only, no DROP.

CREATE OR REPLACE FUNCTION public.clinic_list_appointments_page(
  p_range text DEFAULT 'all',
  p_status text DEFAULT NULL,
  p_doctor_id uuid DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_reasons text[] DEFAULT NULL,
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_facility_id uuid := public.current_user_clinic_facility_id();
  v_range text := lower(btrim(COALESCE(p_range, 'all')));
  v_status text := NULLIF(lower(btrim(COALESCE(p_status, ''))), 'all');
  term text := regexp_replace(btrim(COALESCE(p_search, '')), '\s+', ' ', 'g');
  pattern text;
  page_size integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);
  page_start integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_today date := (now() AT TIME ZONE 'Asia/Dubai')::date;
  payload jsonb;
BEGIN
  IF auth.uid() IS NULL OR v_facility_id IS NULL THEN
    RAISE EXCEPTION 'Not authorized to read clinic appointments.' USING ERRCODE = '42501';
  END IF;

  IF v_range NOT IN ('today', 'upcoming', 'past', 'all') THEN
    RAISE EXCEPTION 'Unknown date range.' USING ERRCODE = '22023';
  END IF;

  IF v_status = '' THEN
    v_status := NULL;
  END IF;
  IF v_status IS NOT NULL AND v_status NOT IN ('scheduled', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show') THEN
    RAISE EXCEPTION 'Unknown appointment status.' USING ERRCODE = '22023';
  END IF;

  pattern := '%' || replace(replace(replace(left(term, 100), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  WITH chosen AS (
    SELECT
      a.id, a.patient_id, a.doctor_id, a.scheduled_at, a.status, a.type, a.chief_complaint, a.notes,
      a.duration_minutes, a.created_at, a.updated_at, a.price_source, a.price_amount,
      a.rescheduled_at, a.previous_scheduled_at,
      pp.full_name AS patient_name,
      pp.phone AS patient_phone,
      dp.full_name AS doctor_name,
      dprof.specialization AS doctor_specialization
    FROM public.appointments a
    LEFT JOIN public.user_profiles pp ON pp.user_id = a.patient_id AND pp.role = 'patient'
    LEFT JOIN public.user_profiles dp ON dp.user_id = a.doctor_id
    LEFT JOIN public.doctor_profiles dprof ON dprof.user_id = a.doctor_id
    WHERE a.facility_id = v_facility_id
      AND a.is_deleted = false
      AND (v_range = 'all'
        OR (v_range = 'today' AND (a.scheduled_at AT TIME ZONE 'Asia/Dubai')::date = v_today)
        OR (v_range = 'upcoming' AND (a.scheduled_at AT TIME ZONE 'Asia/Dubai')::date > v_today)
        OR (v_range = 'past' AND (a.scheduled_at AT TIME ZONE 'Asia/Dubai')::date < v_today))
      AND (v_status IS NULL OR a.status::text = v_status)
      AND (p_doctor_id IS NULL OR a.doctor_id = p_doctor_id)
      AND (term = ''
        OR pp.full_name ILIKE pattern
        OR dp.full_name ILIKE pattern
        OR a.chief_complaint ILIKE pattern
        OR a.chief_complaint = ANY (COALESCE(p_reasons, '{}'::text[])))
  ),
  page AS (
    SELECT * FROM chosen
    ORDER BY scheduled_at DESC, id
    LIMIT page_size OFFSET page_start
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM chosen),
    'rows', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', p.id,
        'patient_id', p.patient_id,
        'doctor_id', p.doctor_id,
        'scheduled_at', p.scheduled_at,
        'status', p.status,
        'type', p.type,
        'chief_complaint', p.chief_complaint,
        'notes', p.notes,
        'duration_minutes', p.duration_minutes,
        'created_at', p.created_at,
        'updated_at', p.updated_at,
        'price_source', p.price_source,
        'price_amount', p.price_amount,
        'rescheduled_at', p.rescheduled_at,
        'previous_scheduled_at', p.previous_scheduled_at,
        'patient_name', p.patient_name,
        'patient_phone', p.patient_phone,
        'doctor_name', p.doctor_name,
        'doctor_specialization', p.doctor_specialization
      ) ORDER BY p.scheduled_at DESC, p.id), '[]'::jsonb)
      FROM page p
    )
  )
  INTO payload;

  RETURN payload;
END;
$function$;

REVOKE ALL ON FUNCTION public.clinic_list_appointments_page(text, text, uuid, text, text[], integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.clinic_list_appointments_page(text, text, uuid, text, text[], integer, integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.clinic_list_appointments_page(text, text, uuid, text, text[], integer, integer) TO authenticated;

COMMENT ON FUNCTION public.clinic_list_appointments_page(text, text, uuid, text, text[], integer, integer) IS
  'QA-598 (B-C05): the caller''s clinic visits, 50 at a time, filtered by clinic day, status, doctor and search; { total, rows }.';

CREATE OR REPLACE FUNCTION public.clinic_appointment_summary()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_facility_id uuid := public.current_user_clinic_facility_id();
  v_today date := (now() AT TIME ZONE 'Asia/Dubai')::date;
  payload jsonb;
BEGIN
  IF auth.uid() IS NULL OR v_facility_id IS NULL THEN
    RAISE EXCEPTION 'Not authorized to read clinic appointments.' USING ERRCODE = '42501';
  END IF;

  WITH visits AS (
    SELECT a.id, a.doctor_id, a.status, a.type, a.chief_complaint, a.price_source, a.price_amount,
           (a.scheduled_at AT TIME ZONE 'Asia/Dubai')::date AS clinic_day
    FROM public.appointments a
    WHERE a.facility_id = v_facility_id
      AND a.is_deleted = false
  )
  SELECT jsonb_build_object(
    'today_total', (SELECT count(*) FROM visits WHERE clinic_day = v_today),
    'completed_today', (SELECT count(*) FROM visits WHERE clinic_day = v_today AND status = 'completed'),
    'upcoming', (SELECT count(*) FROM visits WHERE clinic_day >= v_today AND status IN ('scheduled', 'confirmed')),
    'completed_today_visits', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', v.id,
        'doctor_id', v.doctor_id,
        'type', v.type,
        'chief_complaint', v.chief_complaint,
        'price_source', v.price_source,
        'price_amount', v.price_amount
      ) ORDER BY v.id), '[]'::jsonb)
      FROM visits v
      WHERE v.clinic_day = v_today AND v.status = 'completed'
    )
  )
  INTO payload;

  RETURN payload;
END;
$function$;

REVOKE ALL ON FUNCTION public.clinic_appointment_summary() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.clinic_appointment_summary() FROM anon;
GRANT EXECUTE ON FUNCTION public.clinic_appointment_summary() TO authenticated;

COMMENT ON FUNCTION public.clinic_appointment_summary() IS
  'QA-598 (B-C05): figures at the top of clinic Appointments for the caller''s whole clinic (today, completed today, upcoming, today''s completed visits with saved price).';

NOTIFY pgrst, 'reload schema';
