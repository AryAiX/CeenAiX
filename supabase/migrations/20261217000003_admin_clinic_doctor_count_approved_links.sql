-- QA-575 (backlog A-009): the admin Clinics card counted every switched-on clinic link
-- as a doctor; the admin Doctors list counts approved links only.
--
-- Before: admin_list_clinics_page counted facility_staff rows with is_active, whatever
-- their invitation_status. The Doctors list (admin_list_doctors_page, QA-492),
-- doctor_has_active_clinic_link and get_bookable_doctors count a link only when its
-- status is 'accepted' or 'active'. Today's app never switches on a link that is not
-- approved, so the numbers only differ with older or hand-edited data (dev had none on
-- 17 Dec), but the card could still count a pending or invited doctor.
--
-- Now: doctor_count uses the same rule (is_active and status 'accepted' / 'active').
-- Nothing else in the function changes. The old admin_list_clinics (no longer used by
-- the app) is left as it is.
--
-- Safe to run twice: CREATE OR REPLACE only, same signature and grants. No DROP.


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
          WHERE fs.facility_id = p.id
            AND fs.is_active
            -- QA-575: approved links only, as the Doctors list (QA-492).
            AND fs.invitation_status IN ('accepted', 'active')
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
