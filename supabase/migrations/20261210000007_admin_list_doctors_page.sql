-- QA-476: the admin Doctors page lists real doctors.
--
-- Before: /admin/doctors listed admin_doctor_directory, a table of made-up example
-- doctors. Its "Review" button sent the example row's id to the licence decision,
-- which answered "Doctor profile not found", so verifying a doctor saved nothing.
--
-- Now: admin_list_doctors_page returns real doctors (user_profiles role doctor +
-- doctor_profiles), one page at a time, with their licence details, the clinics
-- they work at, and a licence group worked out by Dubai date:
--   pending   licence waiting for a decision (or marked active without an expiry)
--   active    active, expiry more than 30 days away
--   expiring  active, expiry within the next 30 days
--   expired   expired, or active with an expiry that has passed
--   blocked   suspended or rejected
-- It also returns the count per group (for the tabs) and the specialties in use.
-- Search ignores extra spaces and treats % and _ as plain characters.
--
-- Safe to run twice: CREATE OR REPLACE only.

CREATE OR REPLACE FUNCTION public.admin_list_doctors_page(
  p_search text DEFAULT NULL,
  p_licence text DEFAULT NULL,
  p_specialty text DEFAULT NULL,
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Dubai')::date;
  term text := regexp_replace(btrim(COALESCE(p_search, '')), '\s+', ' ', 'g');
  pattern text;
  licence text := NULLIF(btrim(COALESCE(p_licence, '')), '');
  specialty text := NULLIF(btrim(COALESCE(p_specialty, '')), '');
  page_size integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);
  page_start integer := GREATEST(COALESCE(p_offset, 0), 0);
  payload jsonb;
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can list doctors.' USING ERRCODE = 'P0001';
  END IF;

  IF licence IS NOT NULL AND licence NOT IN ('pending', 'active', 'expiring', 'expired', 'blocked') THEN
    RAISE EXCEPTION 'Unknown licence group.' USING ERRCODE = '22023';
  END IF;

  pattern := '%' || replace(replace(replace(term, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  WITH base AS (
    SELECT
      dp.user_id,
      COALESCE(up.full_name, '') AS full_name,
      up.email,
      up.account_status,
      dp.specialization,
      dp.license_number,
      dp.dha_status::text AS dha_status,
      dp.license_expiry,
      dp.dha_verification_evidence,
      dp.dha_verified_at,
      vb.full_name AS verified_by_name,
      dp.dha_license_verified,
      (
        SELECT string_agg(DISTINCT COALESCE(NULLIF(f.name_en, ''), f.name), ', ')
        FROM public.facility_staff fs
        JOIN public.facilities f ON f.id = fs.facility_id
        WHERE fs.doctor_user_id = dp.user_id
          AND fs.is_active
          AND fs.invitation_status = 'accepted'
          AND NOT COALESCE(f.is_deleted, false)
      ) AS clinics,
      CASE
        WHEN dp.dha_status IN ('suspended', 'rejected') THEN 'blocked'
        WHEN dp.dha_status = 'pending' THEN 'pending'
        WHEN dp.dha_status = 'active' AND dp.license_expiry IS NULL THEN 'pending'
        WHEN dp.dha_status = 'expired' OR dp.license_expiry < v_today THEN 'expired'
        WHEN dp.license_expiry <= v_today + 30 THEN 'expiring'
        ELSE 'active'
      END AS licence_group
    FROM public.doctor_profiles dp
    JOIN public.user_profiles up ON up.user_id = dp.user_id AND up.role = 'doctor'
    LEFT JOIN public.user_profiles vb ON vb.user_id = dp.dha_verified_by
  ),
  searched AS (
    SELECT *
    FROM base b
    WHERE (term = ''
        OR b.full_name ILIKE pattern
        OR b.email ILIKE pattern
        OR b.license_number ILIKE pattern
        OR b.specialization ILIKE pattern
        OR b.clinics ILIKE pattern)
      AND (specialty IS NULL OR b.specialization = specialty)
  ),
  chosen AS (
    SELECT * FROM searched s WHERE licence IS NULL OR s.licence_group = licence
  ),
  page AS (
    SELECT * FROM chosen ORDER BY lower(full_name), user_id LIMIT page_size OFFSET page_start
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM chosen),
    'counts', (
      SELECT jsonb_build_object(
        'all', count(*),
        'pending', count(*) FILTER (WHERE licence_group = 'pending'),
        'active', count(*) FILTER (WHERE licence_group = 'active'),
        'expiring', count(*) FILTER (WHERE licence_group = 'expiring'),
        'expired', count(*) FILTER (WHERE licence_group = 'expired'),
        'blocked', count(*) FILTER (WHERE licence_group = 'blocked')
      )
      FROM searched
    ),
    'rows', (SELECT COALESCE(jsonb_agg(to_jsonb(page) ORDER BY lower(page.full_name), page.user_id), '[]'::jsonb) FROM page),
    'specialties', (
      SELECT COALESCE(jsonb_agg(DISTINCT b.specialization ORDER BY b.specialization), '[]'::jsonb)
      FROM base b
      WHERE NULLIF(btrim(b.specialization), '') IS NOT NULL
    )
  )
  INTO payload;

  RETURN payload;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_list_doctors_page(text, text, text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_list_doctors_page(text, text, text, integer, integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_list_doctors_page(text, text, text, integer, integer) TO authenticated;
