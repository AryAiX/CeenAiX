-- QA-632 (backlog B-M06; Q2, Parnia 24 Dec 2026): push notifications for the patient phone app.
--
--   push_devices               one row per phone that allowed notifications: its Apple or Google
--                              address, whose phone it is, and the language of the text;
--   push_queue                 one row per notification and phone, only until it is sent (24 hours
--                              at most). It holds no title, text or link;
--   register_push_device       the signed-in patient's phone, called by the app at every start. A
--                              phone belongs to one person: signing in with another account moves it;
--   unregister_push_device     called when signing out;
--   trigger on notifications   queues the phones of a patient who has not switched push off;
--   run_push_sender            every minute (pg_cron), when something is due, asks the push-send Edge
--                              Function over pg_net to send;
--   claim_push_batch, finish_push_batch   used by push-send (service role).
--
-- What a phone shows is always the same generic sentence (Q2 decision). push-send is given only the
-- phone's address and language, so no medicine, test, doctor or clinic can reach Apple or Google.
--
-- Turn on once per environment, after the Edge Function is deployed and has the Apple / Google keys:
--   SELECT public.push_sender_set_url('https://<api address>/functions/v1/push-send');
-- Until then nothing is sent, and queued rows are removed after 24 hours.
-- Safe to run twice; nothing is dropped.

CREATE TABLE IF NOT EXISTS public.push_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('ios', 'android')),
  token text NOT NULL CHECK (length(token) BETWEEN 32 AND 512 AND token ~ '^[A-Za-z0-9:_-]+$'),
  language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar')),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT push_devices_token_key UNIQUE (token)
);
CREATE INDEX IF NOT EXISTS idx_push_devices_user ON public.push_devices (user_id);

CREATE TABLE IF NOT EXISTS public.push_queue (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  notification_id uuid NOT NULL REFERENCES public.notifications(id) ON DELETE CASCADE,
  device_id uuid NOT NULL REFERENCES public.push_devices(id) ON DELETE CASCADE,
  attempts smallint NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT push_queue_once_per_device UNIQUE (notification_id, device_id)
);
CREATE INDEX IF NOT EXISTS idx_push_queue_due ON public.push_queue (next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_push_queue_device ON public.push_queue (device_id);

-- No policies: app users never read or write these tables directly.
ALTER TABLE public.push_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_devices FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.push_queue FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.push_devices TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.push_queue TO service_role;

-- ---------------------------------------------------------------------------
-- The patient's phone
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.register_push_device(p_token text, p_platform text, p_language text DEFAULT 'en')
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_device uuid;
  v_owner uuid;
BEGIN
  IF v_user IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.user_profiles up
    WHERE up.user_id = v_user AND up.role = 'patient' AND up.account_status = 'active'
  ) THEN
    RAISE EXCEPTION 'Only a signed-in patient can register a phone.' USING ERRCODE = '42501';
  END IF;

  SELECT d.id, d.user_id INTO v_device, v_owner FROM public.push_devices d WHERE d.token = p_token FOR UPDATE;
  IF v_owner IS DISTINCT FROM v_user AND v_device IS NOT NULL THEN
    -- Another account used this phone before: nothing waiting for that person may still ring here.
    DELETE FROM public.push_devices WHERE id = v_device;
  END IF;

  INSERT INTO public.push_devices (user_id, platform, token, language)
  VALUES (v_user, p_platform, p_token, CASE WHEN p_language = 'ar' THEN 'ar' ELSE 'en' END)
  ON CONFLICT (token) DO UPDATE
  SET user_id = EXCLUDED.user_id,
      platform = EXCLUDED.platform,
      language = EXCLUDED.language,
      last_seen_at = now();

  -- A person has a few phones, not hundreds: keep the ten used last.
  DELETE FROM public.push_devices
  WHERE id IN (
    SELECT d.id FROM public.push_devices d
    WHERE d.user_id = v_user
    ORDER BY d.last_seen_at DESC, d.created_at DESC, d.id
    OFFSET 10
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.unregister_push_device(p_token text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  DELETE FROM public.push_devices WHERE token = p_token AND user_id = auth.uid();
$$;

REVOKE ALL ON FUNCTION public.register_push_device(text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.unregister_push_device(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_push_device(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.unregister_push_device(text) TO authenticated;

-- ---------------------------------------------------------------------------
-- Queue: every new notification of a patient, for each of their phones
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fn_queue_push_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.is_read OR NEW.is_deleted THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.push_queue (notification_id, device_id)
  SELECT NEW.id, d.id
  FROM public.push_devices d
  JOIN public.user_profiles up ON up.user_id = d.user_id
  WHERE d.user_id = NEW.user_id
    AND up.role = 'patient'
    AND up.account_status = 'active'
    AND up.notification_preferences ->> 'push' IS DISTINCT FROM 'false'
  ON CONFLICT (notification_id, device_id) DO NOTHING;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- A push must never stop the booking, result or prescription that caused it.
  RAISE WARNING 'push not queued: %', SQLSTATE;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_queue_push_notification() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER trg_queue_push_notification
  AFTER INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.fn_queue_push_notification();

-- ---------------------------------------------------------------------------
-- push-send (service role)
-- ---------------------------------------------------------------------------

-- One row per phone: several notifications waiting for a phone become one push, because the text is
-- the same. Read, dismissed and day-old ones are not sent any more.
CREATE OR REPLACE FUNCTION public.claim_push_batch(p_limit integer DEFAULT 100)
RETURNS TABLE (device_id uuid, platform text, token text, language text, queue_ids bigint[])
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
BEGIN
  DELETE FROM public.push_queue q
  USING public.notifications n
  WHERE n.id = q.notification_id
    AND (n.is_read OR n.is_deleted OR q.attempts >= 5 OR q.created_at < now() - interval '24 hours');

  RETURN QUERY
  WITH phones AS (
    SELECT d.id
    FROM public.push_devices d
    WHERE EXISTS (SELECT 1 FROM public.push_queue q WHERE q.device_id = d.id AND q.next_attempt_at <= now())
    ORDER BY d.id
    LIMIT LEAST(GREATEST(coalesce(p_limit, 100), 1), 500)
    FOR UPDATE SKIP LOCKED
  ), claimed AS (
    -- Counted before sending, and not due again until later: a sender that stops half way can't send
    -- the same push over and over.
    UPDATE public.push_queue q
    SET attempts = q.attempts + 1,
        next_attempt_at = now() + interval '5 minutes' * power(3, q.attempts)
    FROM phones p
    WHERE q.device_id = p.id AND q.next_attempt_at <= now()
    RETURNING q.id AS queue_id, q.device_id AS phone_id
  )
  SELECT d.id, d.platform, d.token, d.language, array_agg(c.queue_id ORDER BY c.queue_id)
  FROM claimed c
  JOIN public.push_devices d ON d.id = c.phone_id
  GROUP BY d.id, d.platform, d.token, d.language;
END;
$$;

-- p_sent: queue rows that reached Apple or Google. p_gone: phones that no longer have the app.
CREATE OR REPLACE FUNCTION public.finish_push_batch(p_sent bigint[], p_gone uuid[])
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  DELETE FROM public.push_queue WHERE id = ANY (coalesce(p_sent, '{}'));
  DELETE FROM public.push_devices WHERE id = ANY (coalesce(p_gone, '{}'));
$$;

CREATE OR REPLACE FUNCTION public.push_sender_check_secret(p_secret text)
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
  SELECT ds.decrypted_secret INTO v_secret FROM vault.decrypted_secrets ds WHERE ds.name = 'push_sender_secret';
  RETURN v_secret IS NOT NULL
    AND sha256(convert_to(v_secret, 'UTF8')) = sha256(convert_to(p_secret, 'UTF8'));
END;
$$;

CREATE OR REPLACE FUNCTION public.push_sender_set_url(p_url text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_url text := btrim(coalesce(p_url, ''));
  v_id uuid;
BEGIN
  IF v_url !~ '^https?://[^[:space:]?#]+/push-send$' THEN
    RAISE EXCEPTION 'Enter the full address of the push-send function.' USING ERRCODE = '22023';
  END IF;
  IF to_regclass('vault.decrypted_secrets') IS NULL THEN
    RAISE EXCEPTION 'Supabase Vault is not available in this database.' USING ERRCODE = '0A000';
  END IF;

  SELECT id INTO v_id FROM vault.secrets WHERE name = 'push_sender_url';
  IF v_id IS NULL THEN
    PERFORM vault.create_secret(v_url, 'push_sender_url', 'Address of the push-send function');
  ELSE
    PERFORM vault.update_secret(v_id, v_url);
  END IF;
  -- Made here once and never returned, so nobody has to handle it.
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'push_sender_secret') THEN
    PERFORM vault.create_secret(
      replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
      'push_sender_secret',
      'Shared by the database scheduler and the push-send function'
    );
  END IF;
  RETURN 'Push address saved. Waiting notifications are sent within a minute.';
END;
$$;

CREATE OR REPLACE FUNCTION public.run_push_sender()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_url text;
  v_secret text;
BEGIN
  -- Also when push is not set up: nothing stays queued for more than a day.
  DELETE FROM public.push_queue WHERE created_at < now() - interval '24 hours';
  IF NOT EXISTS (SELECT 1 FROM public.push_queue WHERE next_attempt_at <= now()) THEN
    RETURN 'nothing_due';
  END IF;
  IF to_regclass('vault.decrypted_secrets') IS NULL THEN
    RETURN 'vault_missing';
  END IF;
  SELECT ds.decrypted_secret INTO v_url FROM vault.decrypted_secrets ds WHERE ds.name = 'push_sender_url';
  SELECT ds.decrypted_secret INTO v_secret FROM vault.decrypted_secrets ds WHERE ds.name = 'push_sender_secret';
  IF v_url IS NULL OR v_secret IS NULL THEN
    RETURN 'not_set_up';
  END IF;
  IF to_regnamespace('net') IS NULL THEN
    RETURN 'pg_net_missing';
  END IF;
  PERFORM net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-sender-secret', v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 45000
  );
  RETURN 'requested';
END;
$$;

REVOKE ALL ON FUNCTION public.claim_push_batch(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_push_batch(bigint[], uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.push_sender_check_secret(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.push_sender_set_url(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.run_push_sender() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_push_batch(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_push_batch(bigint[], uuid[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.push_sender_check_secret(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.push_sender_set_url(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.run_push_sender() TO service_role;

DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_net;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_net is not available (%); call the push-send function every minute another way.', SQLERRM;
END $$;

DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron is not available (%); run public.run_push_sender() every minute another way.', SQLERRM;
    IF to_regnamespace('cron') IS NULL THEN
      RETURN;
    END IF;
  END;
  PERFORM cron.schedule('push-sender', '* * * * *', 'SELECT public.run_push_sender();');
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Could not schedule push-sender (%); run public.run_push_sender() every minute another way.', SQLERRM;
END $$;
