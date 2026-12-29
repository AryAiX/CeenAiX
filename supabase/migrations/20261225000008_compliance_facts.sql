-- QA-638 (B-A02, B-P09; Q4 decided by Parnia, 24 Dec 2026): compliance facts for the super admin.
--
-- Before: the compliance checklist, the DHA score and the dashboard "DHA Compliance" card were made
-- up, so they were removed (QA-498, QA-529).
--
-- Decision: show facts only. No score, no ISO or retention claims. Each fact has its source and a
-- "last checked" date, and expired or unconfirmed licences are clearly visible.
--
-- Now: admin_compliance_facts_page(p_limit, p_offset) returns
--   generated_at  when this was read.
--   licences      for doctors, clinics and pharmacies: total, valid, expiring (30 days or less),
--                 expired, unconfirmed, blocked (suspended or rejected) and last_checked_at, the
--                 latest check a super admin recorded. The groups follow the admin Doctors list, so
--                 the numbers agree. Pharmacies: the licence confirmed by a super admin (QA-623).
--   not_checked   labs and insurers: CeenAiX has no licence check for them yet.
--   nabidh        clinics, set_up (sending on, key saved and not expired), key_expired; messages waiting,
--                 blocked and failed; last_accepted_at.
--   total / rows  the licences that are expired, blocked, unconfirmed or expiring, in that order, 50
--                 at a time: kind, id, name, licence_group, license_expiry, last_checked_at.
-- Super admins only. No patient, message content or evidence text is returned.
--
-- Read only. Needs 20261224000008_pharmacy_regulatory_confirmation.sql first.
-- Safe to run twice: CREATE OR REPLACE only.

CREATE OR REPLACE FUNCTION public.admin_compliance_facts_page(
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Dubai')::date;
  page_size integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  page_start integer := greatest(coalesce(p_offset, 0), 0);
  payload jsonb;
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can read compliance facts.' USING ERRCODE = '42501';
  END IF;

  WITH recorded AS (
    SELECT 'doctor'::text AS kind, dp.user_id AS id, coalesce(up.full_name, '') AS name,
           dp.dha_status::text AS status, dp.license_expiry AS expiry, dp.dha_verified_at AS checked_at
    FROM public.doctor_profiles dp
    JOIN public.user_profiles up ON up.user_id = dp.user_id AND up.role = 'doctor'
    UNION ALL
    SELECT 'clinic', f.id, coalesce(f.name, ''), f.dha_status::text, f.license_expiry, f.dha_verified_at
    FROM public.facilities f
    WHERE f.facility_type = 'clinic' AND coalesce(f.is_deleted, false) = false
    UNION ALL
    SELECT 'pharmacy', o.id, o.name,
           CASE WHEN p.regulatory_confirmed_at IS NULL THEN 'pending' ELSE 'active' END,
           p.license_valid_until, p.regulatory_confirmed_at
    FROM public.organizations o
    LEFT JOIN public.pharmacy_facility_profiles p ON p.organization_id = o.id
    WHERE o.kind = 'pharmacy' AND o.status <> 'archived'
  ),
  licences AS (
    SELECT r.kind, r.id, r.name, r.expiry, r.checked_at,
           -- Same rule as admin_list_doctors_page (QA-476).
           CASE
             WHEN r.status IN ('suspended', 'rejected') THEN 'blocked'
             WHEN r.status = 'pending' THEN 'unconfirmed'
             WHEN r.status = 'active' AND r.expiry IS NULL THEN 'unconfirmed'
             WHEN r.status = 'expired' OR r.expiry < v_today THEN 'expired'
             WHEN r.expiry <= v_today + 30 THEN 'expiring'
             ELSE 'valid'
           END AS licence_group
    FROM recorded r
  ),
  problems AS (
    SELECT l.*, array_position(ARRAY['expired', 'blocked', 'unconfirmed', 'expiring'], l.licence_group) AS rank
    FROM licences l
    WHERE l.licence_group <> 'valid'
  ),
  page AS (
    SELECT * FROM problems
    ORDER BY rank, expiry NULLS LAST, lower(name), kind, id
    LIMIT page_size OFFSET page_start
  )
  SELECT jsonb_build_object(
    'generated_at', now(),
    'licences', (
      SELECT jsonb_object_agg(k.kind, (
        SELECT jsonb_build_object(
          'total', count(*),
          'valid', count(*) FILTER (WHERE l.licence_group = 'valid'),
          'expiring', count(*) FILTER (WHERE l.licence_group = 'expiring'),
          'expired', count(*) FILTER (WHERE l.licence_group = 'expired'),
          'unconfirmed', count(*) FILTER (WHERE l.licence_group = 'unconfirmed'),
          'blocked', count(*) FILTER (WHERE l.licence_group = 'blocked'),
          'last_checked_at', max(l.checked_at)
        )
        FROM licences l WHERE l.kind = k.kind
      ))
      FROM (VALUES ('doctor'), ('clinic'), ('pharmacy')) AS k(kind)
    ),
    'not_checked', (
      SELECT jsonb_build_object(
        'lab', count(*) FILTER (WHERE o.kind = 'lab'),
        'insurance', count(*) FILTER (WHERE o.kind = 'insurance')
      )
      FROM public.organizations o WHERE o.status <> 'archived'
    ),
    'nabidh', (
      SELECT jsonb_build_object(
        'clinics', count(*),
        'set_up', count(*) FILTER (WHERE s.enabled AND s.credentials_secret_id IS NOT NULL AND s.credentials_expiry >= v_today),
        'key_expired', count(*) FILTER (WHERE s.credentials_expiry < v_today),
        'waiting', (SELECT count(*) FROM public.nabidh_submissions n WHERE n.status::text = 'queued')
                 + (SELECT count(*) FROM public.lab_portal_nabidh_events e WHERE e.status::text = 'pending'),
        'blocked', (SELECT count(*) FROM public.nabidh_submissions n WHERE n.status::text = 'blocked'),
        'failed', (SELECT count(*) FROM public.nabidh_submissions n WHERE n.status::text = 'failed')
                + (SELECT count(*) FROM public.lab_portal_nabidh_events e WHERE e.status::text = 'failed'),
        'last_accepted_at', (SELECT max(n.accepted_at) FROM public.nabidh_submissions n WHERE n.status::text = 'accepted')
      )
      FROM public.facilities f
      LEFT JOIN public.facility_nabidh_settings s ON s.facility_id = f.id
      WHERE f.facility_type = 'clinic' AND coalesce(f.is_deleted, false) = false
    ),
    'total', (SELECT count(*) FROM problems),
    'rows', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'key', p.kind || ':' || p.id,
        'kind', p.kind,
        'id', p.id,
        'name', p.name,
        'licence_group', p.licence_group,
        'license_expiry', p.expiry,
        'last_checked_at', p.checked_at
      ) ORDER BY p.rank, p.expiry NULLS LAST, lower(p.name), p.kind, p.id)
      FROM page p
    ), '[]'::jsonb)
  )
  INTO payload;

  RETURN payload;
END;
$$;

COMMENT ON FUNCTION public.admin_compliance_facts_page(integer, integer) IS
  'QA-638: licence and NABIDH facts with their last check, for super admins. Facts only: no score.';

REVOKE ALL ON FUNCTION public.admin_compliance_facts_page(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_compliance_facts_page(integer, integer) TO authenticated;
