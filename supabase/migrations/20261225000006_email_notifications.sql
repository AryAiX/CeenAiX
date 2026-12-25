-- QA-634 (backlog B-D07; Q2, Parnia 24 Dec 2026): email notifications for patients and doctors.
--
--   email_updates              one row per person: since when something new is waiting for them, and when
--                              the last email went out. It holds no title, text or link;
--   trigger on notifications   marks the person as waiting, unless they switched email off;
--   run_email_sender           every 5 minutes (pg_cron), when an email is due, asks the email-send Edge
--                              Function over pg_net to send;
--   claim_email_batch, finish_email_batch   used by email-send (service role).
--
-- An email goes out only when something is still unread after 15 minutes, and at most once in 4 hours. It
-- is always the same generic text (the Q2 rule for push): no medicine, test, doctor or clinic.
--
-- Turn on once per environment, after the Edge Function is deployed:
--   SELECT public.email_sender_set_url('https://<api address>/functions/v1/email-send');
-- Until then nothing is sent, and waiting marks are removed after 24 hours.
-- Safe to run twice; nothing is dropped.

CREATE TABLE IF NOT EXISTS public.email_updates (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  -- NULL: nothing is waiting.
  waiting_since timestamptz,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  attempts smallint NOT NULL DEFAULT 0,
  -- The same for every attempt of one email, so a repeated attempt can't arrive twice.
  send_key uuid NOT NULL DEFAULT gen_random_uuid(),
  last_sent_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_email_updates_due ON public.email_updates (next_attempt_at) WHERE waiting_since IS NOT NULL;

-- No policies: app users never read or write this table directly.
ALTER TABLE public.email_updates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_updates FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.email_updates TO service_role;

-- The confirmed address of a person who wants email, or NULL. Walk-in and UAE Pass accounts can have a
-- made-up address (.invalid), and test accounts use .test: sending to those would hurt our sender name.
CREATE OR REPLACE FUNCTION public.notification_email_for(p_user_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT au.email::text
  FROM auth.users au
  JOIN public.user_profiles up ON up.user_id = au.id
  WHERE au.id = p_user_id
    AND up.role IN ('patient', 'doctor')
    AND up.account_status = 'active'
    AND up.merged_into_user_id IS NULL
    AND up.notification_preferences ->> 'email' IS DISTINCT FROM 'false'
    AND au.email_confirmed_at IS NOT NULL
    AND au.email ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
    AND lower(au.email) !~ '[.](invalid|test|example|localhost|local)$'
    AND lower(au.email) !~ '@example[.](com|org|net)$';
$$;

CREATE OR REPLACE FUNCTION public.fn_queue_email_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.is_read OR NEW.is_deleted OR public.notification_email_for(NEW.user_id) IS NULL THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.email_updates AS e (user_id, waiting_since, next_attempt_at)
  VALUES (NEW.user_id, now(), now() + interval '15 minutes')
  ON CONFLICT (user_id) DO UPDATE
  SET waiting_since = now(),
      next_attempt_at = GREATEST(now() + interval '15 minutes', e.last_sent_at + interval '4 hours'),
      attempts = 0,
      send_key = gen_random_uuid()
  WHERE e.waiting_since IS NULL;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- An email must never stop the booking, result or prescription that caused it.
  RAISE WARNING 'email not queued: %', SQLSTATE;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.notification_email_for(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_queue_email_update() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER trg_queue_email_update
  AFTER INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.fn_queue_email_update();

-- ---------------------------------------------------------------------------
-- email-send (service role)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.claim_email_batch(p_limit integer DEFAULT 50)
RETURNS TABLE (user_id uuid, email text, role text, send_key uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
BEGIN
  -- Read in the meantime, switched off, tried 5 times or a day old: no email any more.
  UPDATE public.email_updates e
  SET waiting_since = NULL
  WHERE e.waiting_since IS NOT NULL
    AND e.next_attempt_at <= now()
    AND (
      e.attempts >= 5
      OR e.waiting_since < now() - interval '24 hours'
      OR public.notification_email_for(e.user_id) IS NULL
      OR NOT EXISTS (
        SELECT 1 FROM public.notifications n
        WHERE n.user_id = e.user_id AND n.created_at >= e.waiting_since AND NOT n.is_read AND NOT n.is_deleted
      )
    );

  RETURN QUERY
  WITH due AS (
    SELECT e.user_id
    FROM public.email_updates e
    WHERE e.waiting_since IS NOT NULL AND e.next_attempt_at <= now()
    ORDER BY e.next_attempt_at, e.user_id
    LIMIT LEAST(GREATEST(coalesce(p_limit, 50), 1), 200)
    FOR UPDATE SKIP LOCKED
  ), claimed AS (
    -- Counted before sending, and not due again until later: a sender that stops half way can't send
    -- the same email over and over.
    UPDATE public.email_updates e
    SET attempts = e.attempts + 1,
        next_attempt_at = now() + interval '5 minutes' * power(3, e.attempts)
    FROM due
    WHERE e.user_id = due.user_id
    RETURNING e.user_id, e.send_key
  )
  SELECT c.user_id, public.notification_email_for(c.user_id), up.role::text, c.send_key
  FROM claimed c
  JOIN public.user_profiles up ON up.user_id = c.user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_email_batch(p_sent uuid[])
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  UPDATE public.email_updates SET waiting_since = NULL, last_sent_at = now() WHERE user_id = ANY (coalesce(p_sent, '{}'));
$$;

CREATE OR REPLACE FUNCTION public.email_sender_check_secret(p_secret text)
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
  SELECT ds.decrypted_secret INTO v_secret FROM vault.decrypted_secrets ds WHERE ds.name = 'email_sender_secret';
  RETURN v_secret IS NOT NULL
    AND sha256(convert_to(v_secret, 'UTF8')) = sha256(convert_to(p_secret, 'UTF8'));
END;
$$;

CREATE OR REPLACE FUNCTION public.email_sender_set_url(p_url text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_url text := btrim(coalesce(p_url, ''));
  v_id uuid;
BEGIN
  IF v_url !~ '^https?://[^[:space:]?#]+/email-send$' THEN
    RAISE EXCEPTION 'Enter the full address of the email-send function.' USING ERRCODE = '22023';
  END IF;
  IF to_regclass('vault.decrypted_secrets') IS NULL THEN
    RAISE EXCEPTION 'Supabase Vault is not available in this database.' USING ERRCODE = '0A000';
  END IF;

  SELECT id INTO v_id FROM vault.secrets WHERE name = 'email_sender_url';
  IF v_id IS NULL THEN
    PERFORM vault.create_secret(v_url, 'email_sender_url', 'Address of the email-send function');
  ELSE
    PERFORM vault.update_secret(v_id, v_url);
  END IF;
  -- Made here once and never returned, so nobody has to handle it.
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'email_sender_secret') THEN
    PERFORM vault.create_secret(
      replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
      'email_sender_secret',
      'Shared by the database scheduler and the email-send function'
    );
  END IF;
  RETURN 'Address saved. Waiting emails are sent within five minutes.';
END;
$$;

CREATE OR REPLACE FUNCTION public.run_email_sender()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_url text;
  v_secret text;
BEGIN
  -- Also when email is not set up: nobody gets an email about something that is more than a day old.
  UPDATE public.email_updates SET waiting_since = NULL WHERE waiting_since < now() - interval '24 hours';
  IF NOT EXISTS (SELECT 1 FROM public.email_updates WHERE waiting_since IS NOT NULL AND next_attempt_at <= now()) THEN
    RETURN 'nothing_due';
  END IF;
  IF to_regclass('vault.decrypted_secrets') IS NULL THEN
    RETURN 'vault_missing';
  END IF;
  SELECT ds.decrypted_secret INTO v_url FROM vault.decrypted_secrets ds WHERE ds.name = 'email_sender_url';
  SELECT ds.decrypted_secret INTO v_secret FROM vault.decrypted_secrets ds WHERE ds.name = 'email_sender_secret';
  IF v_url IS NULL OR v_secret IS NULL THEN
    RETURN 'not_set_up';
  END IF;
  IF to_regnamespace('net') IS NULL THEN
    RETURN 'pg_net_missing';
  END IF;
  PERFORM net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-email-sender-secret', v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 45000
  );
  RETURN 'requested';
END;
$$;

REVOKE ALL ON FUNCTION public.claim_email_batch(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_email_batch(uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.email_sender_check_secret(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.email_sender_set_url(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.run_email_sender() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_email_batch(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_email_batch(uuid[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.email_sender_check_secret(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.email_sender_set_url(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.run_email_sender() TO service_role;

DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_net;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_net is not available (%); call the email-send function every 5 minutes another way.', SQLERRM;
END $$;

DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron is not available (%); run public.run_email_sender() every 5 minutes another way.', SQLERRM;
    IF to_regnamespace('cron') IS NULL THEN
      RETURN;
    END IF;
  END;
  PERFORM cron.schedule('email-sender', '*/5 * * * *', 'SELECT public.run_email_sender();');
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Could not schedule email-sender (%); run public.run_email_sender() every 5 minutes another way.', SQLERRM;
END $$;
