-- QA-599 (backlog B-C05, part 2): clinic Patients loads 50 patients at a time from the database.
--
-- Before: the page read every visit of the clinic (up to 20,000, QA-197), looked up every
-- patient, worked out each patient's last / next visit in the browser, and filtered there.
--
-- Now:
--   clinic_list_patients_page(p_search, p_doctor_id, p_limit, p_offset)
--     returns { total, rows }: one row per patient with a (not deleted) visit at the caller's
--     clinic, 50 at a time (at most 200), the patient with the most recent visit first.
--     Each row has the same patient fields as clinic_patient_profiles (name, phone, email,
--     date of birth; QA-208) and the QA-209 rules worked out in the database:
--       last visit  = latest COMPLETED visit
--       next visit  = earliest scheduled / confirmed visit that has not started yet
--       visits      = number of completed visits
--       primary doctor = doctor of the last completed visit, else of the next visit.
--     The search (extra spaces ignored, % and _ plain) matches the patient's or the primary
--     doctor's name; p_doctor_id keeps patients whose primary doctor it is.
--   clinic_patients_summary()
--     the three figures at the top: patients, patients whose last completed visit is in the
--     current clinic (Dubai) month, and upcoming open visits.
--   clinic_patient_visits(p_patient_id)
--     the patient card's visit list at this clinic (newest first, at most 200), with the
--     doctor's name.
-- All need an active member of an active clinic (current_user_clinic_facility_id, QA-583).
--
-- Safe to run twice: CREATE OR REPLACE only, no DROP.

CREATE OR REPLACE FUNCTION public.clinic_list_patients_page(
  p_search text DEFAULT NULL,
  p_doctor_id uuid DEFAULT NULL,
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
  term text := regexp_replace(btrim(COALESCE(p_search, '')), '\s+', ' ', 'g');
  pattern text;
  page_size integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);
  page_start integer := GREATEST(COALESCE(p_offset, 0), 0);
  payload jsonb;
BEGIN
  IF auth.uid() IS NULL OR v_facility_id IS NULL THEN
    RAISE EXCEPTION 'Not authorized to read clinic patients.' USING ERRCODE = '42501';
  END IF;

  pattern := '%' || replace(replace(replace(left(term, 100), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  WITH visits AS (
    SELECT a.id, a.patient_id, a.doctor_id, a.scheduled_at, a.status
    FROM public.appointments a
    WHERE a.facility_id = v_facility_id
      AND a.is_deleted = false
  ),
  per_patient AS (
    SELECT
      v.patient_id,
      max(v.scheduled_at) AS latest_visit_at,
      max(v.scheduled_at) FILTER (WHERE v.status = 'completed') AS last_visit_at,
      min(v.scheduled_at) FILTER (WHERE v.status IN ('scheduled', 'confirmed') AND v.scheduled_at > now()) AS next_visit_at,
      count(*) FILTER (WHERE v.status = 'completed') AS completed_visits
    FROM visits v
    GROUP BY v.patient_id
  ),
  with_doctor AS (
    SELECT
      pp.*,
      COALESCE(
        (SELECT v.doctor_id FROM visits v
          WHERE v.patient_id = pp.patient_id AND v.status = 'completed'
          ORDER BY v.scheduled_at DESC, v.id LIMIT 1),
        (SELECT v.doctor_id FROM visits v
          WHERE v.patient_id = pp.patient_id AND v.status IN ('scheduled', 'confirmed') AND v.scheduled_at > now()
          ORDER BY v.scheduled_at ASC, v.id LIMIT 1)
      ) AS primary_doctor_id
    FROM per_patient pp
  ),
  chosen AS (
    SELECT
      w.*,
      prof.full_name, prof.phone, prof.email, prof.date_of_birth,
      doc.full_name AS primary_doctor_name
    FROM with_doctor w
    LEFT JOIN public.user_profiles prof ON prof.user_id = w.patient_id AND prof.role = 'patient'
    LEFT JOIN public.user_profiles doc ON doc.user_id = w.primary_doctor_id
    WHERE (p_doctor_id IS NULL OR w.primary_doctor_id = p_doctor_id)
      AND (term = '' OR prof.full_name ILIKE pattern OR doc.full_name ILIKE pattern)
  ),
  page AS (
    SELECT * FROM chosen
    ORDER BY latest_visit_at DESC, patient_id
    LIMIT page_size OFFSET page_start
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM chosen),
    'rows', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'patient_id', p.patient_id,
        'full_name', p.full_name,
        'phone', p.phone,
        'email', p.email,
        'date_of_birth', p.date_of_birth,
        'last_visit_at', p.last_visit_at,
        'next_visit_at', p.next_visit_at,
        'completed_visits', p.completed_visits,
        'primary_doctor_id', p.primary_doctor_id,
        'primary_doctor_name', p.primary_doctor_name
      ) ORDER BY p.latest_visit_at DESC, p.patient_id), '[]'::jsonb)
      FROM page p
    )
  )
  INTO payload;

  RETURN payload;
END;
$function$;

REVOKE ALL ON FUNCTION public.clinic_list_patients_page(text, uuid, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.clinic_list_patients_page(text, uuid, integer, integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.clinic_list_patients_page(text, uuid, integer, integer) TO authenticated;

COMMENT ON FUNCTION public.clinic_list_patients_page(text, uuid, integer, integer) IS
  'QA-599 (B-C05): patients with a visit at the caller''s clinic, 50 at a time, with last / next visit, completed visits and primary doctor (QA-209 rules); { total, rows }.';

CREATE OR REPLACE FUNCTION public.clinic_patients_summary()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_facility_id uuid := public.current_user_clinic_facility_id();
  v_month text := to_char(now() AT TIME ZONE 'Asia/Dubai', 'YYYY-MM');
  payload jsonb;
BEGIN
  IF auth.uid() IS NULL OR v_facility_id IS NULL THEN
    RAISE EXCEPTION 'Not authorized to read clinic patients.' USING ERRCODE = '42501';
  END IF;

  WITH visits AS (
    SELECT a.patient_id, a.scheduled_at, a.status
    FROM public.appointments a
    WHERE a.facility_id = v_facility_id
      AND a.is_deleted = false
  ),
  last_completed AS (
    SELECT patient_id, max(scheduled_at) AS last_visit_at
    FROM visits
    WHERE status = 'completed'
    GROUP BY patient_id
  )
  SELECT jsonb_build_object(
    'total_patients', (SELECT count(DISTINCT patient_id) FROM visits),
    'visited_this_month', (SELECT count(*) FROM last_completed
                           WHERE to_char(last_visit_at AT TIME ZONE 'Asia/Dubai', 'YYYY-MM') = v_month),
    'upcoming_visits', (SELECT count(*) FROM visits
                        WHERE status IN ('scheduled', 'confirmed') AND scheduled_at > now())
  )
  INTO payload;

  RETURN payload;
END;
$function$;

REVOKE ALL ON FUNCTION public.clinic_patients_summary() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.clinic_patients_summary() FROM anon;
GRANT EXECUTE ON FUNCTION public.clinic_patients_summary() TO authenticated;

COMMENT ON FUNCTION public.clinic_patients_summary() IS
  'QA-599 (B-C05): figures at the top of clinic Patients for the caller''s clinic (patients, visited this Dubai month, upcoming open visits).';

CREATE OR REPLACE FUNCTION public.clinic_patient_visits(p_patient_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_facility_id uuid := public.current_user_clinic_facility_id();
  payload jsonb;
BEGIN
  IF auth.uid() IS NULL OR v_facility_id IS NULL THEN
    RAISE EXCEPTION 'Not authorized to read clinic patients.' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', x.id,
    'scheduled_at', x.scheduled_at,
    'status', x.status,
    'doctor_id', x.doctor_id,
    'doctor_name', x.doctor_name,
    'chief_complaint', x.chief_complaint
  ) ORDER BY x.scheduled_at DESC, x.id), '[]'::jsonb)
  INTO payload
  FROM (
    SELECT a.id, a.scheduled_at, a.status, a.doctor_id, doc.full_name AS doctor_name, a.chief_complaint
    FROM public.appointments a
    LEFT JOIN public.user_profiles doc ON doc.user_id = a.doctor_id
    WHERE a.facility_id = v_facility_id
      AND a.is_deleted = false
      AND a.patient_id = p_patient_id
    ORDER BY a.scheduled_at DESC, a.id
    LIMIT 200
  ) x;

  RETURN payload;
END;
$function$;

REVOKE ALL ON FUNCTION public.clinic_patient_visits(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.clinic_patient_visits(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.clinic_patient_visits(uuid) TO authenticated;

COMMENT ON FUNCTION public.clinic_patient_visits(uuid) IS
  'QA-599 (B-C05): one patient''s visits at the caller''s clinic for the patient card (newest first, at most 200).';

NOTIFY pgrst, 'reload schema';
