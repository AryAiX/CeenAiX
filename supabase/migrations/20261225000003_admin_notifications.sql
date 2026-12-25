-- QA-630 (backlog B-A10, Parnia 24 Dec 2026): notifications for super admins.
--
-- The admin bell only opened the audit log; nothing wrote a notification for an admin. Every active
-- super admin now gets one, in their own inbox (public.notifications), when:
--   1. "Licence to review"            a doctor adds or changes a DHA licence number;
--   2. "New organization"             an organization is onboarded;
--   3. "Incident opened"              an incident is recorded;
--   4. "NABIDH submissions failed"    a clinic's visit could not be sent (one a day per clinic);
--   5. "Licence expires soon"         a doctor, clinic or pharmacy licence with 30 days or less left
--                                     (once per expiry date);
--   6. "Health check failed"          the platform monitor finds a service down (when it goes down,
--                                     not every 5 minutes), or
--      "Health monitor stopped"       the monitor has saved no check for 15 minutes.
-- The admin who onboards an organization or records an incident is not told about their own action.
-- Titles are English here; the portal shows them in the page language. The text under a title holds
-- only names and dates, and never a patient.
--
-- Only the database writes these: app users can't call the functions. Needs
-- 20261225000002_platform_health_monitor. New functions and triggers only, apart from
-- run_platform_health_check, which also looks for a stopped monitor. Safe to run twice, no DROP.

CREATE OR REPLACE FUNCTION public.notify_super_admins(
  p_type public.notification_type,
  p_title text,
  p_body text,
  p_action_url text,
  p_not_again_for interval DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_count integer;
  v_title text := left(p_title, 200);
  v_body text := left(p_body, 2000);
BEGIN
  INSERT INTO public.notifications (user_id, type, title, body, action_url)
  SELECT up.user_id, p_type, v_title, v_body, p_action_url
  FROM public.user_profiles up
  WHERE up.role = 'super_admin'
    AND up.account_status = 'active'
    AND up.user_id IS DISTINCT FROM auth.uid()
    AND (p_not_again_for IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.user_id = up.user_id
        AND n.title = v_title
        AND n.body IS NOT DISTINCT FROM v_body
        AND n.created_at > now() - p_not_again_for
    ));
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_super_admins(public.notification_type, text, text, text, interval)
  FROM PUBLIC, anon, authenticated;

-- 1. A doctor's licence number is waiting for a decision.
CREATE OR REPLACE FUNCTION public.fn_notify_admins_licence_to_review()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_name text;
BEGIN
  IF NEW.dha_status <> 'pending' OR nullif(btrim(NEW.license_number), '') IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND NEW.license_number IS NOT DISTINCT FROM OLD.license_number
     AND NEW.dha_status IS NOT DISTINCT FROM OLD.dha_status THEN
    RETURN NEW;
  END IF;
  SELECT up.full_name INTO v_name FROM public.user_profiles up WHERE up.user_id = NEW.user_id;
  PERFORM public.notify_super_admins(
    'alert', 'Licence to review',
    concat_ws(' · ', nullif(btrim(v_name), ''), btrim(NEW.license_number)),
    '/admin/doctors', interval '1 day'
  );
  RETURN NEW;
END;
$$;

-- 2. An organization is onboarded (clinics too: admin_onboard_clinic creates one).
CREATE OR REPLACE FUNCTION public.fn_notify_admins_new_organization()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  PERFORM public.notify_super_admins(
    'system', 'New organization', concat_ws(' · ', NEW.name, nullif(btrim(NEW.city), '')), '/admin/organizations'
  );
  RETURN NEW;
END;
$$;

-- 3. An incident is recorded.
CREATE OR REPLACE FUNCTION public.fn_notify_admins_incident_opened()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.status IN ('open', 'investigating') THEN
    PERFORM public.notify_super_admins('alert', 'Incident opened', NEW.title, '/admin/compliance');
  END IF;
  RETURN NEW;
END;
$$;

-- 4. A clinic's visit could not be sent to NABIDH (all attempts used, or refused).
CREATE OR REPLACE FUNCTION public.fn_notify_admins_nabidh_failed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_clinic text;
BEGIN
  IF NEW.status <> 'failed' OR (TG_OP = 'UPDATE' AND OLD.status = 'failed') THEN
    RETURN NEW;
  END IF;
  SELECT coalesce(nullif(btrim(f.name_en), ''), f.name) INTO v_clinic
  FROM public.facilities f WHERE f.id = NEW.facility_id;
  PERFORM public.notify_super_admins('alert', 'NABIDH submissions failed', v_clinic, '/admin/nabidh', interval '1 day');
  RETURN NEW;
END;
$$;

-- 6. A service went down (it was not down at the check before).
CREATE OR REPLACE FUNCTION public.fn_notify_admins_service_down()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_before text;
BEGIN
  SELECT h.status INTO v_before
  FROM public.service_health_snapshots h
  WHERE h.checked_by_monitor
    AND h.service_key = NEW.service_key
    AND h.observed_at < NEW.observed_at
  ORDER BY h.observed_at DESC
  LIMIT 1;
  IF v_before IS DISTINCT FROM 'down' THEN
    -- A service that keeps going up and down is reported at most once an hour.
    PERFORM public.notify_super_admins(
      'alert', 'Health check failed', NEW.service_name,
      CASE WHEN NEW.category = 'integration' THEN '/admin/integrations' ELSE '/admin/system-health' END,
      interval '1 hour'
    );
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_notify_admins_licence_to_review() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_notify_admins_new_organization() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_notify_admins_incident_opened() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_notify_admins_nabidh_failed() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_notify_admins_service_down() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER trg_notify_admins_licence_to_review
  AFTER INSERT OR UPDATE OF license_number, dha_status ON public.doctor_profiles
  FOR EACH ROW EXECUTE FUNCTION public.fn_notify_admins_licence_to_review();

CREATE OR REPLACE TRIGGER trg_notify_admins_new_organization
  AFTER INSERT ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION public.fn_notify_admins_new_organization();

CREATE OR REPLACE TRIGGER trg_notify_admins_incident_opened
  AFTER INSERT ON public.admin_incidents
  FOR EACH ROW EXECUTE FUNCTION public.fn_notify_admins_incident_opened();

CREATE OR REPLACE TRIGGER trg_notify_admins_nabidh_failed
  AFTER INSERT OR UPDATE OF status ON public.nabidh_submissions
  FOR EACH ROW EXECUTE FUNCTION public.fn_notify_admins_nabidh_failed();

CREATE OR REPLACE TRIGGER trg_notify_admins_service_down
  AFTER INSERT ON public.service_health_snapshots
  FOR EACH ROW WHEN (NEW.checked_by_monitor AND NEW.status = 'down')
  EXECUTE FUNCTION public.fn_notify_admins_service_down();

-- 5. Confirmed licences with 30 days or less left (Dubai dates). The text has the expiry date, so a
--    licence is reported once, and again only after it is renewed.
CREATE OR REPLACE FUNCTION public.notify_admins_expiring_licences()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Dubai')::date;
  v_total integer := 0;
  v_licence record;
BEGIN
  FOR v_licence IN
    SELECT up.full_name AS holder, dp.license_number AS number, dp.license_expiry AS expiry, '/admin/doctors' AS url
    FROM public.doctor_profiles dp
    JOIN public.user_profiles up ON up.user_id = dp.user_id AND up.role = 'doctor' AND up.account_status = 'active'
    WHERE dp.dha_status = 'active' AND dp.license_expiry BETWEEN v_today AND v_today + 30
    UNION ALL
    SELECT coalesce(nullif(btrim(f.name_en), ''), f.name), f.license_number, f.license_expiry, '/admin/clinics'
    FROM public.facilities f
    WHERE f.facility_type = 'clinic' AND f.dha_status = 'active' AND f.is_active AND NOT coalesce(f.is_deleted, false)
      AND f.license_expiry BETWEEN v_today AND v_today + 30
    UNION ALL
    SELECT o.name, p.license_number, p.license_valid_until, '/admin/organizations'
    FROM public.pharmacy_facility_profiles p
    JOIN public.organizations o ON o.id = p.organization_id AND o.status = 'active'
    WHERE p.license_valid_until BETWEEN v_today AND v_today + 30
    ORDER BY 3, 1
  LOOP
    v_total := v_total + public.notify_super_admins(
      'alert', 'Licence expires soon',
      concat_ws(' · ', nullif(btrim(v_licence.holder), ''), nullif(btrim(v_licence.number), ''), v_licence.expiry::text),
      v_licence.url, interval '60 days'
    );
  END LOOP;
  RETURN v_total;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_admins_expiring_licences() FROM PUBLIC, anon, authenticated;

-- 6b. The scheduler also notices when the monitor has gone quiet (it worked before, and has saved
--     nothing for 15 minutes). A monitor that was never turned on is not reported.
CREATE OR REPLACE FUNCTION public.run_platform_health_check()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_url text;
  v_secret text;
  v_last timestamptz;
BEGIN
  SELECT max(h.observed_at) INTO v_last FROM public.service_health_snapshots h WHERE h.checked_by_monitor;
  IF v_last < now() - interval '15 minutes' THEN
    PERFORM public.notify_super_admins('alert', 'Health monitor stopped', NULL, '/admin/system-health', interval '1 day');
  END IF;

  IF to_regclass('vault.decrypted_secrets') IS NULL THEN
    RETURN 'vault_missing';
  END IF;
  SELECT ds.decrypted_secret INTO v_url FROM vault.decrypted_secrets ds WHERE ds.name = 'platform_monitor_url';
  SELECT ds.decrypted_secret INTO v_secret FROM vault.decrypted_secrets ds WHERE ds.name = 'platform_monitor_secret';
  IF v_url IS NULL OR v_secret IS NULL THEN
    RETURN 'not_set_up';
  END IF;
  IF to_regnamespace('net') IS NULL THEN
    RETURN 'pg_net_missing';
  END IF;

  PERFORM net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-platform-monitor-secret', v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 45000
  );
  RETURN 'requested';
END;
$$;

REVOKE ALL ON FUNCTION public.run_platform_health_check() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.run_platform_health_check() TO service_role;

CREATE INDEX IF NOT EXISTS idx_service_health_monitor_time
  ON public.service_health_snapshots (observed_at DESC)
  WHERE checked_by_monitor;

DO $$
BEGIN
  IF to_regnamespace('cron') IS NULL THEN
    RAISE NOTICE 'pg_cron is not available; run public.notify_admins_expiring_licences() nightly another way.';
    RETURN;
  END IF;
  -- 20:10 UTC = 00:10 Dubai, after expire-dha-licences.
  PERFORM cron.schedule('notify-admins-expiring-licences', '10 20 * * *', 'SELECT public.notify_admins_expiring_licences();');
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Could not schedule notify-admins-expiring-licences (%); run it nightly another way.', SQLERRM;
END $$;
