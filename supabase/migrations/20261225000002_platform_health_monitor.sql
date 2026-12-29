-- QA-628 (backlog B-A06, B-A08; Q10, Parnia 24 Dec 2026): a real monitor for the platform.
--
-- Nothing wrote service_health_snapshots except seeds ("NABIDH Gateway degraded", "Sign-in success
-- rate 99.9%"), so QA-518 and QA-530 hid the health figures. Now:
--   platform_monitored_services          the services the monitor checks (reference data);
--   service_health_snapshots             + checked_by_monitor, reason_code. Seeded rows stay
--                                        checked_by_monitor = false and are never shown;
--   run_platform_health_check()          every 5 minutes (pg_cron) asks the platform-monitor Edge
--                                        Function, over pg_net, to check every service;
--   record_platform_health_checks(...)   the Edge Function saves its results here;
--   admin_get_system_health()            same shape as before, but only the monitor's own checks. A
--                                        service without a check in the last 15 minutes is 'unknown';
--   platform_health_public_status()      'ok' / 'problem' / 'no_recent_check', nothing else, for the
--                                        outside uptime service.
--
-- One step per environment turns the monitor on (no secret is typed or shown; the shared secret is
-- made and kept in Vault):
--   SELECT public.platform_monitor_set_url('https://<api address>/functions/v1/platform-monitor');
-- Until then nothing is checked and every service shows as not known.
-- Safe to run twice; nothing is dropped.

-- ---------------------------------------------------------------------------
-- What is checked
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.platform_monitored_services (
  service_key text PRIMARY KEY,
  service_name text NOT NULL,
  category text NOT NULL,
  sort_order integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_monitored_services_category_chk CHECK (category IN ('core', 'integration', 'ai'))
);

ALTER TABLE public.platform_monitored_services ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_monitored_services FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.platform_monitored_services TO authenticated, service_role;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'platform_monitored_services'
      AND policyname = 'platform_monitored_services_admin_read'
  ) THEN
    CREATE POLICY platform_monitored_services_admin_read
      ON public.platform_monitored_services
      FOR SELECT TO authenticated
      USING (public.is_current_user_super_admin());
  END IF;
END $$;

INSERT INTO public.platform_monitored_services (service_key, service_name, category, sort_order)
VALUES
  ('web_app', 'Web app', 'core', 10),
  ('database', 'Database', 'core', 20),
  ('sign_in', 'Sign-in', 'core', 30),
  ('file_storage', 'File storage', 'core', 40),
  ('live_updates', 'Live updates', 'core', 50),
  ('ai_assistant', 'AI assistant', 'ai', 60),
  ('ai_speech', 'AI speech to text', 'ai', 70),
  ('video_visits', 'Video visits', 'integration', 80),
  ('nabidh', 'NABIDH', 'integration', 90)
ON CONFLICT (service_key) DO UPDATE
SET service_name = EXCLUDED.service_name,
    category = EXCLUDED.category,
    sort_order = EXCLUDED.sort_order;

-- ---------------------------------------------------------------------------
-- The monitor's checks, kept apart from the seeded rows
-- ---------------------------------------------------------------------------

ALTER TABLE public.service_health_snapshots
  ADD COLUMN IF NOT EXISTS checked_by_monitor boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reason_code text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'service_health_reason_chk'
      AND conrelid = 'public.service_health_snapshots'::regclass
  ) THEN
    ALTER TABLE public.service_health_snapshots
      ADD CONSTRAINT service_health_reason_chk CHECK (
        reason_code IS NULL OR reason_code IN
          ('slow', 'timeout', 'unreachable', 'http_error', 'key_refused', 'bad_settings', 'not_configured')
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_service_health_monitor
  ON public.service_health_snapshots (service_key, observed_at DESC)
  WHERE checked_by_monitor;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.service_health_snapshots FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- Saving the results (Edge Function only)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.record_platform_health_checks(p_checks jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_saved integer;
BEGIN
  IF jsonb_typeof(p_checks) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_checks) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Send between 1 and 50 checks.' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_checks) c
    LEFT JOIN public.platform_monitored_services s ON s.service_key = c ->> 'service_key'
    WHERE s.service_key IS NULL
       OR coalesce(c ->> 'status', '') NOT IN ('healthy', 'degraded', 'down', 'unknown')
  ) OR (
    SELECT count(*) <> count(DISTINCT c ->> 'service_key') FROM jsonb_array_elements(p_checks) c
  ) THEN
    RAISE EXCEPTION 'Each check needs a known service, once, and a valid status.' USING ERRCODE = '22023';
  END IF;

  -- The time is the database's, so a wrong clock elsewhere can't make an old check look new.
  INSERT INTO public.service_health_snapshots
    (service_key, service_name, category, status, latency_ms, reason_code, observed_at, checked_by_monitor)
  SELECT s.service_key, s.service_name, s.category, c ->> 'status',
         (c ->> 'latency_ms')::integer, c ->> 'reason_code', now(), true
  FROM jsonb_array_elements(p_checks) c
  JOIN public.platform_monitored_services s ON s.service_key = c ->> 'service_key';
  GET DIAGNOSTICS v_saved = ROW_COUNT;

  -- Keep 30 days of the monitor's own checks (about 2,600 rows a day).
  DELETE FROM public.service_health_snapshots
  WHERE checked_by_monitor AND observed_at < now() - interval '30 days';

  RETURN v_saved;
END;
$$;

REVOKE ALL ON FUNCTION public.record_platform_health_checks(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_platform_health_checks(jsonb) TO service_role;

-- ---------------------------------------------------------------------------
-- What admins read
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_get_system_health()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_services jsonb;
  v_integrations jsonb;
  v_ai_services jsonb;
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can read system health.' USING ERRCODE = 'P0001';
  END IF;

  WITH current_state AS (
    SELECT
      s.category,
      s.sort_order,
      jsonb_build_object(
        'id', s.service_key,
        'service_key', s.service_key,
        'service_name', s.service_name,
        'category', s.category,
        'status', CASE WHEN fresh.is_fresh THEN latest.status ELSE 'unknown' END,
        'latency_ms', CASE WHEN fresh.is_fresh THEN latest.latency_ms END,
        'reason_code', CASE
          WHEN fresh.is_fresh THEN latest.reason_code
          WHEN latest.observed_at IS NULL THEN 'never_checked'
          ELSE 'no_recent_check'
        END,
        'region', NULL,
        'message', NULL,
        'observed_at', latest.observed_at,
        'created_at', latest.observed_at,
        'monitored', true,
        'checks_24h', day.total,
        'checks_ok_24h', day.ok
      ) AS item
    FROM public.platform_monitored_services s
    LEFT JOIN LATERAL (
      SELECT h.status, h.latency_ms, h.reason_code, h.observed_at
      FROM public.service_health_snapshots h
      WHERE h.checked_by_monitor AND h.service_key = s.service_key
      ORDER BY h.observed_at DESC
      LIMIT 1
    ) latest ON true
    CROSS JOIN LATERAL (
      SELECT coalesce(latest.observed_at >= now() - interval '15 minutes', false) AS is_fresh
    ) fresh
    CROSS JOIN LATERAL (
      SELECT
        count(*) FILTER (WHERE h.status <> 'unknown') AS total,
        count(*) FILTER (WHERE h.status IN ('healthy', 'degraded')) AS ok
      FROM public.service_health_snapshots h
      WHERE h.checked_by_monitor AND h.service_key = s.service_key
        AND h.observed_at >= now() - interval '24 hours'
    ) day
  )
  SELECT
    coalesce(jsonb_agg(item ORDER BY sort_order) FILTER (WHERE category = 'core'), '[]'::jsonb),
    coalesce(jsonb_agg(item ORDER BY sort_order) FILTER (WHERE category = 'integration'), '[]'::jsonb),
    coalesce(jsonb_agg(item ORDER BY sort_order) FILTER (WHERE category = 'ai'), '[]'::jsonb)
  INTO v_services, v_integrations, v_ai_services
  FROM current_state;

  RETURN jsonb_build_object(
    'generatedAt', to_jsonb(now()),
    'services', v_services,
    'integrations', v_integrations,
    'aiServices', v_ai_services
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_system_health() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_system_health() TO authenticated;

-- ---------------------------------------------------------------------------
-- One word for the outside uptime service (served by the Edge Function)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.platform_health_public_status()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH latest AS (
    SELECT DISTINCT ON (h.service_key) h.category, h.status
    FROM public.service_health_snapshots h
    WHERE h.checked_by_monitor AND h.observed_at >= now() - interval '15 minutes'
    ORDER BY h.service_key, h.observed_at DESC
  )
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM latest) THEN 'no_recent_check'
    WHEN EXISTS (SELECT 1 FROM latest WHERE category = 'core' AND status = 'down') THEN 'problem'
    ELSE 'ok'
  END;
$$;

REVOKE ALL ON FUNCTION public.platform_health_public_status() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_health_public_status() TO service_role;

-- ---------------------------------------------------------------------------
-- Turning the monitor on, and running it
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.platform_monitor_set_url(p_url text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_url text := btrim(coalesce(p_url, ''));
  v_id uuid;
BEGIN
  IF v_url !~ '^https?://[^[:space:]?#]+/platform-monitor$' THEN
    RAISE EXCEPTION 'Enter the full address of the platform-monitor function.' USING ERRCODE = '22023';
  END IF;
  IF to_regclass('vault.decrypted_secrets') IS NULL THEN
    RAISE EXCEPTION 'Supabase Vault is not available in this database.' USING ERRCODE = '0A000';
  END IF;

  SELECT id INTO v_id FROM vault.secrets WHERE name = 'platform_monitor_url';
  IF v_id IS NULL THEN
    PERFORM vault.create_secret(v_url, 'platform_monitor_url', 'Address of the platform-monitor function');
  ELSE
    PERFORM vault.update_secret(v_id, v_url);
  END IF;

  -- Made here once and never returned, so nobody has to handle it.
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'platform_monitor_secret') THEN
    PERFORM vault.create_secret(
      replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
      'platform_monitor_secret',
      'Shared by the database scheduler and the platform-monitor function'
    );
  END IF;

  RETURN 'Monitor address saved. The first check runs within 5 minutes.';
END;
$$;

REVOKE ALL ON FUNCTION public.platform_monitor_set_url(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_monitor_set_url(text) TO service_role;

CREATE OR REPLACE FUNCTION public.platform_monitor_check_secret(p_secret text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_secret text;
BEGIN
  IF coalesce(p_secret, '') = '' OR to_regclass('vault.decrypted_secrets') IS NULL THEN
    RETURN false;
  END IF;
  SELECT ds.decrypted_secret INTO v_secret FROM vault.decrypted_secrets ds WHERE ds.name = 'platform_monitor_secret';
  RETURN v_secret IS NOT NULL
    AND sha256(convert_to(v_secret, 'UTF8')) = sha256(convert_to(p_secret, 'UTF8'));
END;
$$;

REVOKE ALL ON FUNCTION public.platform_monitor_check_secret(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_monitor_check_secret(text) TO service_role;

CREATE OR REPLACE FUNCTION public.run_platform_health_check()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_url text;
  v_secret text;
BEGIN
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

DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_net;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_net is not available (%); call the platform-monitor function every 5 minutes another way.', SQLERRM;
END $$;

DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron is not available (%); run public.run_platform_health_check() every 5 minutes another way.', SQLERRM;
    IF to_regnamespace('cron') IS NULL THEN
      RETURN;
    END IF;
  END;

  PERFORM cron.schedule('platform-health-check', '*/5 * * * *', 'SELECT public.run_platform_health_check();');
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Could not schedule platform-health-check (%); run public.run_platform_health_check() every 5 minutes another way.', SQLERRM;
END $$;
