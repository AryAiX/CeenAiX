-- QA-637 (B-D05, B-A04, B-A07; decided by Parnia, 24 Dec 2026): booked value for doctors and admins.
--
-- Before: the platform has no payment records, so the billing tabs of the doctor Earnings page, the
-- admin Revenue page and the Organizations "Billing" button were removed (their figures were made
-- up). Doctors only saw an estimate from the fee they have now.
--
-- Now: the "booked value (not payments)" of the last 30, 90 or 365 days, in AED: the price saved on
-- each visit when it was booked (appointments.price_amount, CLN-05). Cancelled visits and no-shows
-- are left out. Days are Dubai days and today counts as a whole day. A visit without a saved AED
-- price is counted in "without_price" and never as AED 0.
--   admin_booked_value(p_days)  -> the whole platform, per clinic. Super admins only.
--   doctor_booked_value(p_days) -> the signed-in doctor's own visits, per clinic.
-- Neither returns a patient, a reason for a visit or, for the admin, a doctor.
--
-- Read only. Safe to run twice: CREATE OR REPLACE only.

CREATE OR REPLACE FUNCTION public.booked_value_report(p_days integer, p_doctor_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Dubai')::date;
  v_from date;
  v_report jsonb;
BEGIN
  IF p_days IS NULL OR p_days NOT IN (30, 90, 365) THEN
    RAISE EXCEPTION 'Choose 30, 90 or 365 days.' USING ERRCODE = '22023';
  END IF;
  v_from := v_today - (p_days - 1);

  WITH visits AS (
    SELECT
      a.facility_id,
      a.scheduled_at >= (v_from::timestamp AT TIME ZONE 'Asia/Dubai') AS in_period,
      CASE WHEN a.price_currency = 'AED' THEN a.price_amount END AS price
    FROM public.appointments a
    WHERE a.is_deleted = false
      AND a.status::text NOT IN ('cancelled', 'no_show')
      AND a.scheduled_at >= ((v_from - p_days)::timestamp AT TIME ZONE 'Asia/Dubai')
      AND a.scheduled_at < ((v_today + 1)::timestamp AT TIME ZONE 'Asia/Dubai')
      AND (p_doctor_id IS NULL OR a.doctor_id = p_doctor_id)
  ),
  places AS (
    SELECT
      v.facility_id,
      sum(v.price) AS booked_value,
      count(*) AS visits,
      count(*) FILTER (WHERE v.price IS NULL) AS without_price
    FROM visits v
    WHERE v.in_period
    GROUP BY v.facility_id
  )
  SELECT jsonb_build_object(
    'from', v_from,
    'to', v_today,
    'current', (
      SELECT jsonb_build_object(
        'booked_value', sum(v.price),
        'visits', count(*),
        'without_price', count(*) FILTER (WHERE v.price IS NULL)
      )
      FROM visits v WHERE v.in_period
    ),
    'previous', (
      SELECT jsonb_build_object(
        'booked_value', sum(v.price),
        'visits', count(*),
        'without_price', count(*) FILTER (WHERE v.price IS NULL)
      )
      FROM visits v WHERE NOT v.in_period
    ),
    'places', coalesce((
      SELECT jsonb_agg(
        jsonb_build_object(
          'facility_id', p.facility_id,
          'organization_id', f.organization_id,
          'name', f.name,
          'booked_value', p.booked_value,
          'visits', p.visits,
          'without_price', p.without_price
        )
        ORDER BY p.booked_value DESC NULLS LAST, p.visits DESC, f.name, p.facility_id
      )
      FROM places p
      LEFT JOIN public.facilities f ON f.id = p.facility_id
    ), '[]'::jsonb)
  )
  INTO v_report;

  RETURN v_report;
END;
$$;

COMMENT ON FUNCTION public.booked_value_report(integer, uuid) IS
  'QA-637: booked value (not payments) of the last 30, 90 or 365 Dubai days. Internal: with no doctor it covers the whole platform, so only the two functions below may call it.';

REVOKE ALL ON FUNCTION public.booked_value_report(integer, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_booked_value(p_days integer DEFAULT 30)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can see the booked value of the platform.' USING ERRCODE = '42501';
  END IF;
  RETURN public.booked_value_report(p_days, NULL);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_booked_value(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_booked_value(integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.doctor_booked_value(p_days integer DEFAULT 30)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  -- Without this check a missing user would mean "every doctor" below.
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in to see your booked value.' USING ERRCODE = '42501';
  END IF;
  RETURN public.booked_value_report(p_days, auth.uid());
END;
$$;

REVOKE ALL ON FUNCTION public.doctor_booked_value(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.doctor_booked_value(integer) TO authenticated;
