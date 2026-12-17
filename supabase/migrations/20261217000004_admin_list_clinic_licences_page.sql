-- QA-576 (backlog A-010): the admin clinic licence panel read every doctor and every
-- facility licence row in one answer, then showed clinics only.
--
-- Before: the panel on /admin/clinics called admin_list_dha_licences(), which returns
-- all doctor licences plus all facilities (any type) with no limit. The page threw the
-- doctors away in the browser and listed every facility at once.
--
-- Now: admin_list_clinic_licences_page(p_search, p_limit, p_offset) returns clinic
-- licences only (facility_type 'clinic', not deleted), 50 at a time, as
-- { total, rows }, sorted by clinic name. The search (name in English / Arabic or
-- licence number) ignores extra spaces and treats % and _ as plain characters. Each row
-- has the same fields as admin_list_dha_licences, so the decision form is unchanged.
-- Super admins only, like the other admin lists.
--
-- admin_list_dha_licences stays as it is (nothing is dropped).
-- Safe to run twice: CREATE OR REPLACE only.

CREATE OR REPLACE FUNCTION public.admin_list_clinic_licences_page(
  p_search text DEFAULT NULL,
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
  term text := regexp_replace(btrim(COALESCE(p_search, '')), '\s+', ' ', 'g');
  pattern text;
  page_size integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);
  page_start integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_today date := (now() AT TIME ZONE 'Asia/Dubai')::date;
  payload jsonb;
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can list clinic licences.' USING ERRCODE = 'P0001';
  END IF;

  pattern := '%' || replace(replace(replace(term, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  WITH chosen AS (
    SELECT
      f.id,
      coalesce(f.name, '') AS display_name,
      f.dha_status,
      f.license_number,
      f.license_expiry,
      f.dha_verification_evidence,
      f.dha_verified_at,
      vb.full_name AS verified_by_name,
      (f.dha_status = 'active' AND f.license_expiry IS NOT NULL AND f.license_expiry >= v_today) AS badge_visible
    FROM public.facilities f
    LEFT JOIN public.user_profiles vb ON vb.user_id = f.dha_verified_by
    WHERE f.facility_type = 'clinic'
      AND coalesce(f.is_deleted, false) = false
      AND (term = ''
        OR f.name ILIKE pattern
        OR f.name_en ILIKE pattern
        OR f.name_ar ILIKE pattern
        OR f.license_number ILIKE pattern)
  ),
  page AS (
    SELECT * FROM chosen
    ORDER BY lower(display_name), id
    LIMIT page_size OFFSET page_start
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM chosen),
    'rows', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'subject_type', 'facility',
        'subject_id', p.id,
        'display_name', p.display_name,
        'dha_status', p.dha_status,
        'license_number', p.license_number,
        'license_expiry', p.license_expiry,
        'dha_verification_evidence', p.dha_verification_evidence,
        'dha_verified_at', p.dha_verified_at,
        'dha_verified_by_name', p.verified_by_name,
        'badge_visible', p.badge_visible
      ) ORDER BY lower(p.display_name), p.id), '[]'::jsonb)
      FROM page p
    )
  )
  INTO payload;

  RETURN payload;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_list_clinic_licences_page(text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_list_clinic_licences_page(text, integer, integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_list_clinic_licences_page(text, integer, integer) TO authenticated;

NOTIFY pgrst, 'reload schema';
