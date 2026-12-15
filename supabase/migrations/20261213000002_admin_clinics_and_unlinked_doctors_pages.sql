-- QA-497: the admin Clinics page reads clinics, and the "link a doctor" picker reads
-- doctors without a clinic, 50 at a time with a search.
--
-- Before: admin_list_clinics and admin_list_unlinked_doctors returned every row in one
-- answer, and the page filtered clinics in the browser. With many clinics or doctors
-- the page and the picker load everything at once.
--
-- Now:
--   admin_list_clinics_page(p_search, p_limit, p_offset)
--     the same clinic fields and counts as admin_list_clinics, one page at a time,
--     searched by name (English/Arabic), city, organization, email or licence number.
--   admin_list_unlinked_doctors_page(p_search, p_limit, p_offset)
--     the same doctors as admin_list_unlinked_doctors (no active clinic staff row),
--     one page at a time, searched by name, email, specialty or licence number.
-- Both return { total, rows }, are for super admins only, ignore extra spaces in the
-- search and treat % and _ as plain characters.
--
-- The old functions stay as they are (nothing is dropped).
-- Safe to run twice: CREATE OR REPLACE only.

CREATE OR REPLACE FUNCTION public.admin_list_clinics_page(
  p_search text DEFAULT NULL,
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
  term text := regexp_replace(btrim(COALESCE(p_search, '')), '\s+', ' ', 'g');
  pattern text;
  page_size integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);
  page_start integer := GREATEST(COALESCE(p_offset, 0), 0);
  payload jsonb;
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can list clinics.' USING ERRCODE = 'P0001';
  END IF;

  pattern := '%' || replace(replace(replace(term, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  WITH chosen AS (
    SELECT f.*, o.name AS organization_name, o.status AS organization_status
    FROM public.facilities f
    LEFT JOIN public.organizations o ON o.id = f.organization_id
    WHERE f.facility_type = 'clinic'
      AND f.is_deleted = false
      AND (term = ''
        OR f.name ILIKE pattern
        OR f.name_en ILIKE pattern
        OR f.name_ar ILIKE pattern
        OR f.city ILIKE pattern
        OR f.email ILIKE pattern
        OR f.license_number ILIKE pattern
        OR o.name ILIKE pattern)
  ),
  page AS (
    SELECT c.*, lower(COALESCE(NULLIF(c.name_en, ''), c.name)) AS sort_name
    FROM chosen c
    ORDER BY lower(COALESCE(NULLIF(c.name_en, ''), c.name)), c.id
    LIMIT page_size OFFSET page_start
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM chosen),
    'rows', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'facility_id', p.id,
        'name', p.name,
        'name_en', p.name_en,
        'name_ar', p.name_ar,
        'city', p.city,
        'address', p.address,
        'phone', p.phone,
        'email', p.email,
        'license_number', p.license_number,
        'is_active', p.is_active,
        'organization_id', p.organization_id,
        'organization_name', p.organization_name,
        'organization_status', p.organization_status,
        'doctor_count', (
          SELECT count(*)::int
          FROM public.facility_staff fs
          WHERE fs.facility_id = p.id AND fs.is_active
        ),
        'admin_count', (
          SELECT count(*)::int
          FROM public.clinic_portal_members cpm
          WHERE cpm.facility_id = p.id AND cpm.is_active
        ),
        'pending_invitations', (
          SELECT count(*)::int
          FROM public.clinic_doctor_invitations i
          WHERE i.facility_id = p.id AND i.status = 'pending'
        ),
        'created_at', p.created_at
      ) ORDER BY p.sort_name, p.id), '[]'::jsonb)
      FROM page p
    )
  )
  INTO payload;

  RETURN payload;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_list_clinics_page(text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_list_clinics_page(text, integer, integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_list_clinics_page(text, integer, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_list_unlinked_doctors_page(
  p_search text DEFAULT NULL,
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
  term text := regexp_replace(btrim(COALESCE(p_search, '')), '\s+', ' ', 'g');
  pattern text;
  page_size integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);
  page_start integer := GREATEST(COALESCE(p_offset, 0), 0);
  payload jsonb;
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can list unlinked doctors.' USING ERRCODE = 'P0001';
  END IF;

  pattern := '%' || replace(replace(replace(term, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  WITH chosen AS (
    SELECT
      up.user_id,
      COALESCE(up.full_name, '') AS full_name,
      up.email,
      dp.specialization,
      dp.license_number
    FROM public.user_profiles up
    JOIN public.doctor_profiles dp ON dp.user_id = up.user_id
    WHERE up.role = 'doctor'
      AND NOT EXISTS (
        SELECT 1
        FROM public.facility_staff fs
        WHERE fs.doctor_user_id = up.user_id
          AND fs.is_active
      )
      AND (term = ''
        OR up.full_name ILIKE pattern
        OR up.email ILIKE pattern
        OR dp.specialization ILIKE pattern
        OR dp.license_number ILIKE pattern)
  ),
  page AS (
    SELECT * FROM chosen ORDER BY lower(full_name), user_id LIMIT page_size OFFSET page_start
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM chosen),
    'rows', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'doctor_user_id', p.user_id,
        'full_name', p.full_name,
        'email', p.email,
        'specialization', p.specialization,
        'license_number', p.license_number
      ) ORDER BY lower(p.full_name), p.user_id), '[]'::jsonb)
      FROM page p
    )
  )
  INTO payload;

  RETURN payload;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_list_unlinked_doctors_page(text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_list_unlinked_doctors_page(text, integer, integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_list_unlinked_doctors_page(text, integer, integer) TO authenticated;
