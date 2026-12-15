-- QA-508: the admin Insurance page shows real insurers and real figures.
--
-- Before: /admin/insurance showed admin_insurance_partners, a seeded table of example insurers
-- with made-up members, claims, fraud alerts, API health ("degraded since 1:20 PM") and
-- platform revenue ("AED 92,062/mo"), and the admin frame loaded it on every admin page.
--
-- Now: admin_list_insurers_page returns { total, rows, totals } for real insurance
-- organizations (organizations.kind = 'insurance'), with figures from the insurance portal's
-- own tables:
--   active_members      insurance_members that are active
--   claims_today        insurance_claims submitted today (Dubai day), and their value (AED)
--   claims_pending      claims submitted or under review
--   open_fraud_alerts   insurance_fraud_alerts open or investigating
-- rows: 50 at a time (at most 200), by name; search on name or city (extra spaces ignored,
-- % and _ plain). totals: the same figures over every insurer (not only the page).
-- No patient names or claim details are returned. Super admins only.
--
-- Safe to run twice: CREATE OR REPLACE only.

CREATE OR REPLACE FUNCTION public.admin_list_insurers_page(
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
    RAISE EXCEPTION 'Only super_admin users can list insurers.' USING ERRCODE = 'P0001';
  END IF;

  pattern := '%' || replace(replace(replace(term, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  WITH insurers AS (
    SELECT
      o.id AS organization_id,
      o.name,
      o.status,
      o.city,
      (SELECT count(*) FROM public.insurance_members m
        WHERE m.organization_id = o.id AND m.is_active)::int AS active_members,
      (SELECT count(*) FROM public.insurance_claims c
        WHERE c.organization_id = o.id AND c.submitted_at >= day_start AND c.submitted_at < day_start + interval '1 day')::int AS claims_today,
      (SELECT COALESCE(sum(c.amount_aed), 0) FROM public.insurance_claims c
        WHERE c.organization_id = o.id AND c.submitted_at >= day_start AND c.submitted_at < day_start + interval '1 day') AS claims_today_aed,
      (SELECT count(*) FROM public.insurance_claims c
        WHERE c.organization_id = o.id AND c.status IN ('submitted', 'under_review'))::int AS claims_pending,
      (SELECT count(*) FROM public.insurance_fraud_alerts f
        WHERE f.organization_id = o.id AND f.status IN ('open', 'investigating'))::int AS open_fraud_alerts
    FROM public.organizations o
    WHERE o.kind = 'insurance'
  ),
  chosen AS (
    SELECT * FROM insurers i
    WHERE term = '' OR i.name ILIKE pattern OR i.city ILIKE pattern
  ),
  page AS (
    SELECT * FROM chosen ORDER BY lower(name), organization_id LIMIT page_size OFFSET page_start
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM chosen),
    'rows', (
      SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY lower(p.name), p.organization_id), '[]'::jsonb)
      FROM page p
    ),
    'totals', (
      SELECT jsonb_build_object(
        'insurers', count(*),
        'active_members', COALESCE(sum(active_members), 0),
        'claims_today', COALESCE(sum(claims_today), 0),
        'claims_today_aed', COALESCE(sum(claims_today_aed), 0),
        'open_fraud_alerts', COALESCE(sum(open_fraud_alerts), 0)
      )
      FROM insurers
    )
  )
  INTO payload;

  RETURN payload;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_list_insurers_page(text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_list_insurers_page(text, integer, integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_list_insurers_page(text, integer, integer) TO authenticated;
