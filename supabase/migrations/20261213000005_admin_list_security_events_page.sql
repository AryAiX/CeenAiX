-- QA-501: the admin Security page shows real account-security events.
--
-- Before: /admin/security showed the incidents register (the same list as DHA Compliance)
-- under the title "Security Events", with the same tiles.
--
-- Now: admin_list_security_events_page reads the audit log for account changes on
-- user_profiles (QA-470, QA-471, QA-472 and the older lifecycle functions write them) and
-- returns { total, rows, counts_30d }:
--   kind   admin_granted   the account became super_admin
--          admin_removed   the account was super_admin and got another role
--          role_changed    any other role change
--          suspended       the account was suspended (sign-in blocked, QA-471)
--          reactivated     the account was made active again
--   rows   newest first, 50 at a time (at most 200): who did it, whose account (the audit
--          row holds the user_profiles id; the user id is returned), from -> to (role or
--          account status only), the reason, when
--   counts_30d  the number of events of each kind in the last 30 days
-- Filters: p_kind, p_search (name or email of either person), p_from / p_to (Dubai dates).
-- Super admins only. Search ignores extra spaces and treats % and _ as plain characters.
--
-- Safe to run twice: CREATE OR REPLACE only.

CREATE OR REPLACE FUNCTION public.admin_list_security_events_page(
  p_kind text DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_from date DEFAULT NULL,
  p_to date DEFAULT NULL,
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
  kind_filter text := NULLIF(btrim(COALESCE(p_kind, '')), '');
  from_ts timestamptz := CASE WHEN p_from IS NULL THEN NULL ELSE (p_from::timestamp AT TIME ZONE 'Asia/Dubai') END;
  to_ts timestamptz := CASE WHEN p_to IS NULL THEN NULL ELSE ((p_to + 1)::timestamp AT TIME ZONE 'Asia/Dubai') END;
  page_size integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);
  page_start integer := GREATEST(COALESCE(p_offset, 0), 0);
  payload jsonb;
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can read security events.' USING ERRCODE = 'P0001';
  END IF;

  IF kind_filter IS NOT NULL
     AND kind_filter NOT IN ('admin_granted', 'admin_removed', 'role_changed', 'suspended', 'reactivated') THEN
    RAISE EXCEPTION 'Unknown security event kind.' USING ERRCODE = '22023';
  END IF;

  IF p_from IS NOT NULL AND p_to IS NOT NULL AND p_to < p_from THEN
    RAISE EXCEPTION 'The end date is before the start date.' USING ERRCODE = '22023';
  END IF;

  pattern := '%' || replace(replace(replace(term, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  WITH changes AS (
    SELECT
      al.id,
      al.created_at,
      al.user_id AS actor_id,
      al.record_id AS target_id,
      CASE WHEN jsonb_typeof(al.old_value) = 'object' THEN al.old_value ELSE '{}'::jsonb END AS old_v,
      CASE WHEN jsonb_typeof(al.new_value) = 'object' THEN al.new_value ELSE '{}'::jsonb END AS new_v
    FROM public.audit_logs al
    WHERE al.table_name = 'user_profiles'
      AND al.action = 'update'
  ),
  classified AS (
    SELECT
      c.*,
      CASE
        WHEN c.new_v ? 'role' AND (c.old_v ->> 'role') IS DISTINCT FROM (c.new_v ->> 'role') THEN
          CASE
            WHEN c.new_v ->> 'role' = 'super_admin' THEN 'admin_granted'
            WHEN c.old_v ->> 'role' = 'super_admin' THEN 'admin_removed'
            ELSE 'role_changed'
          END
        WHEN c.new_v ? 'account_status' AND (c.old_v ->> 'account_status') IS DISTINCT FROM (c.new_v ->> 'account_status') THEN
          CASE
            WHEN c.new_v ->> 'account_status' = 'suspended' THEN 'suspended'
            WHEN c.new_v ->> 'account_status' = 'active' THEN 'reactivated'
          END
      END AS kind,
      CASE WHEN c.new_v ? 'role' THEN c.old_v ->> 'role' ELSE c.old_v ->> 'account_status' END AS from_value,
      CASE WHEN c.new_v ? 'role' THEN c.new_v ->> 'role' ELSE c.new_v ->> 'account_status' END AS to_value,
      NULLIF(btrim(c.new_v ->> 'reason'), '') AS reason
    FROM changes c
  ),
  events AS (
    -- The admin functions record the user_profiles row id; older rows may hold the user id.
    SELECT
      e.id, e.created_at, e.actor_id, e.kind, e.from_value, e.to_value, e.reason,
      COALESCE(target.user_id, e.target_id) AS target_id,
      actor.full_name AS actor_name,
      actor.email AS actor_email,
      target.full_name AS target_name,
      target.email AS target_email
    FROM classified e
    LEFT JOIN public.user_profiles actor ON actor.user_id = e.actor_id
    LEFT JOIN LATERAL (
      SELECT up.user_id, up.full_name, up.email
      FROM public.user_profiles up
      WHERE up.id = e.target_id OR up.user_id = e.target_id
      ORDER BY (up.id = e.target_id) DESC
      LIMIT 1
    ) target ON true
    WHERE e.kind IS NOT NULL
  ),
  chosen AS (
    SELECT *
    FROM events e
    WHERE (kind_filter IS NULL OR e.kind = kind_filter)
      AND (from_ts IS NULL OR e.created_at >= from_ts)
      AND (to_ts IS NULL OR e.created_at < to_ts)
      AND (term = ''
        OR e.actor_name ILIKE pattern
        OR e.actor_email ILIKE pattern
        OR e.target_name ILIKE pattern
        OR e.target_email ILIKE pattern)
  ),
  page AS (
    SELECT * FROM chosen ORDER BY created_at DESC, id LIMIT page_size OFFSET page_start
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM chosen),
    'rows', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', p.id,
        'created_at', p.created_at,
        'kind', p.kind,
        'actor_id', p.actor_id,
        'actor_name', p.actor_name,
        'actor_email', p.actor_email,
        'target_id', p.target_id,
        'target_name', p.target_name,
        'target_email', p.target_email,
        'from_value', p.from_value,
        'to_value', p.to_value,
        'reason', p.reason
      ) ORDER BY p.created_at DESC, p.id), '[]'::jsonb)
      FROM page p
    ),
    'counts_30d', (
      SELECT jsonb_build_object(
        'admin_granted', count(*) FILTER (WHERE kind = 'admin_granted'),
        'admin_removed', count(*) FILTER (WHERE kind = 'admin_removed'),
        'role_changed', count(*) FILTER (WHERE kind = 'role_changed'),
        'suspended', count(*) FILTER (WHERE kind = 'suspended'),
        'reactivated', count(*) FILTER (WHERE kind = 'reactivated')
      )
      FROM events
      WHERE created_at >= now() - interval '30 days'
    )
  )
  INTO payload;

  RETURN payload;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_list_security_events_page(text, text, date, date, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_list_security_events_page(text, text, date, date, integer, integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_list_security_events_page(text, text, date, date, integer, integer) TO authenticated;
