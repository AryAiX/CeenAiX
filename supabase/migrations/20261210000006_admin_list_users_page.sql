-- QA-473: the Users page lists every user, a page at a time, and searches on the server.
--
-- Before: the admin frame loaded the newest 120 users (admin_list_users, max_rows 120)
-- on every admin page, and the Users page searched only inside those 120. Older
-- users could not be found, changed or suspended, and "N users match" was wrong.
--
-- Now: admin_list_users_page returns one page of users plus the total that match,
-- newest first (user_id breaks ties so pages never overlap or skip). The search
-- ignores extra spaces and treats % and _ as plain characters.
--
-- Safe to run twice: CREATE OR REPLACE only.

CREATE OR REPLACE FUNCTION public.admin_list_users_page(
  p_search text DEFAULT NULL,
  p_role text DEFAULT NULL,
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

  pattern := '%' || replace(replace(replace(term, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  WITH matching AS (
    SELECT up.user_id
    FROM public.user_profiles up
    WHERE (term = ''
        OR up.full_name ILIKE pattern
        OR up.email ILIKE pattern
        OR up.phone ILIKE pattern)
      AND (NULLIF(p_role, '') IS NULL OR up.role::text = p_role)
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
    ORDER BY up.created_at DESC, up.user_id
    LIMIT page_size
    OFFSET page_start
  ) page;

  RETURN jsonb_build_object('total', total_count, 'rows', page_rows);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_list_users_page(text, text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_list_users_page(text, text, integer, integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_list_users_page(text, text, integer, integer) TO authenticated;
