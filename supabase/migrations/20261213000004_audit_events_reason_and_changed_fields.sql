-- QA-500: the admin Audit Logs page shows the reason for a change and which fields changed.
--
-- Before: QA-472, QA-484, QA-485 and QA-494 save a reason with each admin change, but the
-- audit page showed only who, the action, the table name and the record id.
--
-- Now: admin_list_audit_events_page (QA-499) also returns, per event:
--   reason          the reason saved with the change (new_value ->> 'reason'), or null
--   changed_fields  for a change ('update'): the names of the fields whose value changed,
--                   sorted; empty for create, delete and access
-- It never returns the values themselves (old_value / new_value can hold health data).
-- The search also matches the reason.
--
-- Safe to run twice: CREATE OR REPLACE only.

CREATE OR REPLACE FUNCTION public.admin_list_audit_events_page(
  p_search text DEFAULT NULL,
  p_action text DEFAULT NULL,
  p_table text DEFAULT NULL,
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
  action_filter text := NULLIF(btrim(COALESCE(p_action, '')), '');
  table_filter text := NULLIF(btrim(COALESCE(p_table, '')), '');
  from_ts timestamptz := CASE WHEN p_from IS NULL THEN NULL ELSE (p_from::timestamp AT TIME ZONE 'Asia/Dubai') END;
  to_ts timestamptz := CASE WHEN p_to IS NULL THEN NULL ELSE ((p_to + 1)::timestamp AT TIME ZONE 'Asia/Dubai') END;
  page_size integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);
  page_start integer := GREATEST(COALESCE(p_offset, 0), 0);
  payload jsonb;
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can read audit events.' USING ERRCODE = 'P0001';
  END IF;

  IF action_filter IS NOT NULL AND action_filter NOT IN ('create', 'update', 'delete', 'access') THEN
    RAISE EXCEPTION 'Unknown audit action.' USING ERRCODE = '22023';
  END IF;

  IF p_from IS NOT NULL AND p_to IS NOT NULL AND p_to < p_from THEN
    RAISE EXCEPTION 'The end date is before the start date.' USING ERRCODE = '22023';
  END IF;

  pattern := '%' || replace(replace(replace(term, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  WITH chosen AS (
    SELECT al.id, al.user_id, up.full_name AS actor_name, up.email AS actor_email,
           al.action, al.table_name, al.record_id, al.created_at,
           NULLIF(btrim(CASE WHEN jsonb_typeof(al.new_value) = 'object' THEN al.new_value ->> 'reason' END), '') AS reason,
           CASE
             WHEN al.action = 'update' THEN (
               SELECT COALESCE(jsonb_agg(k.key ORDER BY k.key), '[]'::jsonb)
               FROM (
                 SELECT jsonb_object_keys(CASE WHEN jsonb_typeof(al.old_value) = 'object' THEN al.old_value ELSE '{}'::jsonb END) AS key
                 UNION
                 SELECT jsonb_object_keys(CASE WHEN jsonb_typeof(al.new_value) = 'object' THEN al.new_value ELSE '{}'::jsonb END)
               ) k
               WHERE k.key <> 'reason'
                 AND (al.old_value -> k.key) IS DISTINCT FROM (al.new_value -> k.key)
             )
             ELSE '[]'::jsonb
           END AS changed_fields
    FROM public.audit_logs al
    LEFT JOIN public.user_profiles up ON up.user_id = al.user_id
    WHERE (action_filter IS NULL OR al.action::text = action_filter)
      AND (table_filter IS NULL OR al.table_name = table_filter)
      AND (from_ts IS NULL OR al.created_at >= from_ts)
      AND (to_ts IS NULL OR al.created_at < to_ts)
      AND (term = ''
        OR up.full_name ILIKE pattern
        OR up.email ILIKE pattern
        OR al.table_name ILIKE pattern
        OR al.record_id::text ILIKE pattern
        OR (jsonb_typeof(al.new_value) = 'object' AND al.new_value ->> 'reason' ILIKE pattern))
  ),
  page AS (
    SELECT * FROM chosen ORDER BY created_at DESC, id LIMIT page_size OFFSET page_start
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM chosen),
    'rows', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', p.id,
        'user_id', p.user_id,
        'actor_name', p.actor_name,
        'actor_email', p.actor_email,
        'action', p.action,
        'table_name', p.table_name,
        'record_id', p.record_id,
        'created_at', p.created_at,
        'reason', p.reason,
        'changed_fields', p.changed_fields
      ) ORDER BY p.created_at DESC, p.id), '[]'::jsonb)
      FROM page p
    ),
    'tables', (
      SELECT COALESCE(jsonb_agg(t.table_name ORDER BY t.table_name), '[]'::jsonb)
      FROM (SELECT DISTINCT al.table_name FROM public.audit_logs al) t
    )
  )
  INTO payload;

  RETURN payload;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_list_audit_events_page(text, text, text, date, date, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_list_audit_events_page(text, text, text, date, date, integer, integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_list_audit_events_page(text, text, text, date, date, integer, integer) TO authenticated;
