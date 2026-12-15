-- QA-519: the admin NABIDH page shows real NABIDH records for every clinic and lab.
--
-- Before: /admin/nabidh showed seeded service checks that mention NABIDH (e.g. "NABIDH Gateway
-- degraded, eight diagnostic bundles pending retry"); since QA-518 it shows nothing.
--
-- Now: admin_list_nabidh_page returns { total, rows, totals }:
--   clinics (facilities, clinic, not deleted) from nabidh_submissions and
--   facility_nabidh_settings:
--     enabled, credentials_expiry, queued, blocked, failed, sent_today (sent or accepted
--     today, Dubai day), accepted, last_failed_at
--   labs (lab_profiles) from lab_portal_nabidh_events:
--     pending, failed, sent_today (submitted today, Dubai day), last_failed_at (updated_at of
--     the latest failed event)
--   rows: places with failed or blocked submissions first, then by name; 50 at a time
--   (at most 200); search on the name (extra spaces ignored, % and _ plain).
--   totals: queued, blocked, failed, pending and sent_today over every clinic and lab.
-- No patient names, payloads or error texts are returned. Super admins only.
--
-- Safe to run twice: CREATE OR REPLACE only.

CREATE OR REPLACE FUNCTION public.admin_list_nabidh_page(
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
  day_start timestamptz := (date_trunc('day', now() AT TIME ZONE 'Asia/Dubai')) AT TIME ZONE 'Asia/Dubai';
  payload jsonb;
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can read NABIDH status.' USING ERRCODE = 'P0001';
  END IF;

  pattern := '%' || replace(replace(replace(term, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  WITH places AS (
    SELECT
      'clinic'::text AS kind,
      f.id,
      COALESCE(NULLIF(f.name_en, ''), f.name) AS name,
      COALESCE(s.enabled, false) AS enabled,
      s.credentials_expiry,
      (SELECT count(*) FROM public.nabidh_submissions n WHERE n.facility_id = f.id AND n.status = 'queued')::int AS queued,
      (SELECT count(*) FROM public.nabidh_submissions n WHERE n.facility_id = f.id AND n.status = 'blocked')::int AS blocked,
      (SELECT count(*) FROM public.nabidh_submissions n WHERE n.facility_id = f.id AND n.status = 'failed')::int AS failed,
      0 AS pending,
      (SELECT count(*) FROM public.nabidh_submissions n
        WHERE n.facility_id = f.id AND n.status IN ('sent', 'accepted') AND n.sent_at >= day_start)::int AS sent_today,
      (SELECT count(*) FROM public.nabidh_submissions n WHERE n.facility_id = f.id AND n.status = 'accepted')::int AS accepted,
      (SELECT max(n.failed_at) FROM public.nabidh_submissions n WHERE n.facility_id = f.id AND n.status = 'failed') AS last_failed_at
    FROM public.facilities f
    LEFT JOIN public.facility_nabidh_settings s ON s.facility_id = f.id
    WHERE f.facility_type = 'clinic' AND f.is_deleted = false
    UNION ALL
    SELECT
      'lab'::text,
      l.id,
      l.name,
      NULL::boolean,
      NULL::date,
      0,
      0,
      (SELECT count(*) FROM public.lab_portal_nabidh_events e WHERE e.lab_id = l.id AND e.status = 'failed')::int,
      (SELECT count(*) FROM public.lab_portal_nabidh_events e WHERE e.lab_id = l.id AND e.status = 'pending')::int,
      (SELECT count(*) FROM public.lab_portal_nabidh_events e
        WHERE e.lab_id = l.id AND e.status = 'submitted' AND e.submitted_at >= day_start)::int,
      0,
      (SELECT max(e.updated_at) FROM public.lab_portal_nabidh_events e WHERE e.lab_id = l.id AND e.status = 'failed')
    FROM public.lab_profiles l
  ),
  chosen AS (
    SELECT * FROM places p WHERE term = '' OR p.name ILIKE pattern
  ),
  page AS (
    SELECT * FROM chosen
    ORDER BY (failed + blocked > 0) DESC, lower(name), id
    LIMIT page_size OFFSET page_start
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM chosen),
    'rows', (
      SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY (p.failed + p.blocked > 0) DESC, lower(p.name), p.id), '[]'::jsonb)
      FROM page p
    ),
    'totals', (
      SELECT jsonb_build_object(
        'clinics', count(*) FILTER (WHERE kind = 'clinic'),
        'clinics_enabled', count(*) FILTER (WHERE kind = 'clinic' AND enabled),
        'labs', count(*) FILTER (WHERE kind = 'lab'),
        'queued', COALESCE(sum(queued), 0),
        'blocked', COALESCE(sum(blocked), 0),
        'failed', COALESCE(sum(failed), 0),
        'pending', COALESCE(sum(pending), 0),
        'sent_today', COALESCE(sum(sent_today), 0)
      )
      FROM places
    )
  )
  INTO payload;

  RETURN payload;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_list_nabidh_page(text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_list_nabidh_page(text, integer, integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_list_nabidh_page(text, integer, integer) TO authenticated;
