-- QA-505: the Patients page shows real patient counts and can list active or suspended
-- patients.
--
-- Before: the Patients tiles and tabs came from seeded example figures (admin_portal_context:
-- total, active 30 days, "+12.4% vs March", flagged, suspended) and offered statuses that do
-- not exist (inactive, flagged). An account is either active or suspended.
--
-- Now:
--   admin_user_account_counts(p_role)
--     for one role (or everyone): all, active, suspended, new_this_month (since the first
--     day of this month, Dubai time) and signed_in_30d (signed in during the last 30 days).
--   admin_list_users_by_status_page(p_search, p_role, p_status, p_limit, p_offset)
--     the same page of users as admin_list_users_page (QA-473), with an account status
--     filter (active or suspended; anything else is refused).
-- Super admins only. admin_list_users_page stays as it is.
--
-- Safe to run twice: CREATE OR REPLACE only.

CREATE OR REPLACE FUNCTION public.admin_user_account_counts(p_role text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  month_start timestamptz := (date_trunc('month', now() AT TIME ZONE 'Asia/Dubai')) AT TIME ZONE 'Asia/Dubai';
  payload jsonb;
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can count users.' USING ERRCODE = 'P0001';
  END IF;

  SELECT jsonb_build_object(
    'all', count(*),
    'active', count(*) FILTER (WHERE up.account_status = 'active'),
    'suspended', count(*) FILTER (WHERE up.account_status = 'suspended'),
    'new_this_month', count(*) FILTER (WHERE up.created_at >= month_start),
    'signed_in_30d', count(*) FILTER (WHERE au.last_sign_in_at >= now() - interval '30 days')
  )
  INTO payload
  FROM public.user_profiles up
  LEFT JOIN auth.users au ON au.id = up.user_id
  WHERE NULLIF(p_role, '') IS NULL OR up.role::text = p_role;

  RETURN payload;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_user_account_counts(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_user_account_counts(text) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_user_account_counts(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_list_users_by_status_page(
  p_search text DEFAULT NULL,
  p_role text DEFAULT NULL,
  p_status text DEFAULT NULL,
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
  total_count bigint;
  page_rows jsonb;
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can list users.' USING ERRCODE = 'P0001';
  END IF;

  IF NULLIF(p_status, '') IS NOT NULL AND p_status NOT IN ('active', 'suspended') THEN
    RAISE EXCEPTION 'Unknown account status.' USING ERRCODE = '22023';
  END IF;

  pattern := '%' || replace(replace(replace(term, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  WITH matching AS (
    SELECT up.user_id
    FROM public.user_profiles up
    WHERE (term = ''
        OR up.full_name ILIKE pattern
        OR up.email ILIKE pattern
        OR up.phone ILIKE pattern)
      AND (NULLIF(p_role, '') IS NULL OR up.role::text = p_role)
      AND (NULLIF(p_status, '') IS NULL OR up.account_status = p_status)
  )
  SELECT count(*) INTO total_count FROM matching;

  SELECT COALESCE(jsonb_agg(to_jsonb(page) ORDER BY page.created_at DESC, page.user_id), '[]'::jsonb)
  INTO page_rows
  FROM (
    SELECT
      up.user_id,
      up.role,
      up.full_name,
      up.email,
      up.phone,
      up.city,
      up.profile_completed,
      up.account_status,
      up.created_at,
      au.last_sign_in_at,
      COALESCE(dp.dha_license_verified, false) AS is_dha_verified
    FROM public.user_profiles up
    LEFT JOIN auth.users au ON au.id = up.user_id
    LEFT JOIN public.doctor_profiles dp ON dp.user_id = up.user_id
    WHERE (term = ''
        OR up.full_name ILIKE pattern
        OR up.email ILIKE pattern
        OR up.phone ILIKE pattern)
      AND (NULLIF(p_role, '') IS NULL OR up.role::text = p_role)
      AND (NULLIF(p_status, '') IS NULL OR up.account_status = p_status)
    ORDER BY up.created_at DESC, up.user_id
    LIMIT page_size
    OFFSET page_start
  ) page;

  RETURN jsonb_build_object('total', total_count, 'rows', page_rows);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_list_users_by_status_page(text, text, text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_list_users_by_status_page(text, text, text, integer, integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_list_users_by_status_page(text, text, text, integer, integer) TO authenticated;
