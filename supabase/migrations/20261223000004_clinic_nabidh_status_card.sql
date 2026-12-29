-- QA-600 (backlog B-C03): a real NABIDH status card on the clinic dashboard.
--
-- Before: the dashboard said "NABIDH Sync Active" from an old facilities.settings flag, while
-- nothing was sent (QA-236 removed it). Real NABIDH submissions exist now (CLN-07/08, QA-231).
--
-- clinic_nabidh_status_card() gives the card only what it shows, for the caller's clinic:
--   has_settings, enabled, has_facility_code, has_credentials  -> the setup state ("Not set up", ...)
--   credentials_expiry, facility_license_expiry                -> "expires soon" / "expired" lines
--   last_7_days { queued, blocked, sent, accepted, failed }     -> visits completed in the last 7 days
--   needs_attention                                             -> failed or blocked visits (any date)
-- No patient names, errors or payloads (the full list stays in Settings, clinic_nabidh_overview).
-- Any active member of an active clinic can read it (current_user_clinic_facility_id, QA-583).
--
-- Safe to run twice: CREATE OR REPLACE only, no DROP.

CREATE OR REPLACE FUNCTION public.clinic_nabidh_status_card()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_facility_id uuid := public.current_user_clinic_facility_id();
  v_settings public.facility_nabidh_settings%ROWTYPE;
  v_has_settings boolean;
  v_license_expiry date;
  v_last_7_days jsonb;
  v_needs_attention bigint;
BEGIN
  IF auth.uid() IS NULL OR v_facility_id IS NULL THEN
    RAISE EXCEPTION 'Only active clinic staff can view NABIDH status.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_settings FROM public.facility_nabidh_settings WHERE facility_id = v_facility_id;
  v_has_settings := FOUND;

  SELECT f.license_expiry INTO v_license_expiry FROM public.facilities f WHERE f.id = v_facility_id;

  SELECT jsonb_build_object(
           'queued', count(*) FILTER (WHERE status = 'queued'),
           'blocked', count(*) FILTER (WHERE status = 'blocked'),
           'sent', count(*) FILTER (WHERE status = 'sent'),
           'accepted', count(*) FILTER (WHERE status = 'accepted'),
           'failed', count(*) FILTER (WHERE status = 'failed'))
  INTO v_last_7_days
  FROM public.nabidh_submissions
  WHERE facility_id = v_facility_id
    AND encounter_closed_at >= now() - interval '7 days';

  SELECT count(*) INTO v_needs_attention
  FROM public.nabidh_submissions
  WHERE facility_id = v_facility_id
    AND status IN ('failed', 'blocked');

  RETURN jsonb_build_object(
    'has_settings', v_has_settings,
    'enabled', v_has_settings AND v_settings.enabled,
    'has_facility_code', v_has_settings AND v_settings.nabidh_facility_code IS NOT NULL,
    'has_credentials', v_has_settings AND v_settings.credentials_secret_id IS NOT NULL,
    'credentials_expiry', CASE WHEN v_has_settings AND v_settings.credentials_secret_id IS NOT NULL THEN v_settings.credentials_expiry END,
    'facility_license_expiry', v_license_expiry,
    'last_7_days', v_last_7_days,
    'needs_attention', v_needs_attention
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.clinic_nabidh_status_card() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.clinic_nabidh_status_card() FROM anon;
GRANT EXECUTE ON FUNCTION public.clinic_nabidh_status_card() TO authenticated;

COMMENT ON FUNCTION public.clinic_nabidh_status_card() IS
  'QA-600 (B-C03): NABIDH setup state, expiry dates, last 7 days of submissions and failed / blocked count for the caller''s clinic dashboard (no patient data).';

NOTIFY pgrst, 'reload schema';
