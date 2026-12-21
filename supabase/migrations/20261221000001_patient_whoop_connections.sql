-- QA-589 (B-M09): WHOOP connection for patients, database part.
--
-- Decisions (Tooraj, 21 Dec 2026): patients only, behind a feature flag; WHOOP tokens encrypted and
-- usable only for the patient's own account; on disconnect the WHOOP token is revoked and deleted.
-- WHOOP API terms (4.2) forbid building databases or permanent copies of WHOOP data, so this
-- migration stores only the connection and its tokens. Recovery, sleep and strain are read live
-- from WHOOP by the `whoop` Edge Function (QA-590) and are never saved.
--
--  * patient_whoop_connections: one row per connected patient. The tokens are not in the table:
--    they sit in Supabase Vault (encrypted at rest); the row keeps only the Vault id. Browsers
--    have no access to the table at all (RLS on, no policies, no grants).
--  * patient_whoop_oauth_states: short-lived OAuth "state" values (10 minutes) that tie the WHOOP
--    callback to the patient who started it (protects against a forged callback).
--  * Token functions are SECURITY DEFINER and granted to service_role only. The Edge Function
--    calls them with the patient id taken from the caller's verified sign-in, never from the page,
--    so tokens are only ever used for the patient's own account and never reach a browser.
--  * whoop_connection_status(): the only browser-facing function. A signed-in patient gets their
--    own "enabled / connected / since", nothing else.
--  * Feature flag `whoop_integration` in public.feature_flags, off by default.
--
-- Safe to run twice: IF NOT EXISTS / CREATE OR REPLACE / ON CONFLICT DO NOTHING, no DROP.

-- ---------------------------------------------------------------------------
-- Feature flag (off until turned on with an UPDATE by an admin)
-- ---------------------------------------------------------------------------

INSERT INTO public.feature_flags (key, name, description, environment, is_enabled, rollout_percent)
VALUES (
  'whoop_integration',
  'WHOOP for patients',
  'QA-589: patients can connect a WHOOP account and see their recovery, sleep and strain (read live from WHOOP, not stored).',
  'production',
  false,
  0
)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.whoop_feature_enabled()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT coalesce(
    (SELECT ff.is_enabled FROM public.feature_flags ff WHERE ff.key = 'whoop_integration'),
    false
  );
$$;

REVOKE ALL ON FUNCTION public.whoop_feature_enabled() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.whoop_feature_enabled() FROM anon;
GRANT EXECUTE ON FUNCTION public.whoop_feature_enabled() TO authenticated, service_role;

COMMENT ON FUNCTION public.whoop_feature_enabled() IS
  'QA-589: true when the whoop_integration feature flag is on.';

-- Internal: is this account an active patient?
CREATE OR REPLACE FUNCTION public.whoop_is_active_patient(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_profiles up
    WHERE up.user_id = p_user_id
      AND up.role = 'patient'
      AND up.account_status = 'active'
  );
$$;

REVOKE ALL ON FUNCTION public.whoop_is_active_patient(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.whoop_is_active_patient(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.whoop_is_active_patient(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.whoop_is_active_patient(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.patient_whoop_connections (
  patient_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  whoop_user_id text,
  scopes text NOT NULL DEFAULT '',
  token_secret_id uuid NOT NULL,
  access_expires_at timestamptz NOT NULL,
  refresh_lease_until timestamptz,
  connected_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_patient_whoop_connections_secret
  ON public.patient_whoop_connections(token_secret_id);

ALTER TABLE public.patient_whoop_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.patient_whoop_connections FROM PUBLIC;
REVOKE ALL ON TABLE public.patient_whoop_connections FROM anon;
REVOKE ALL ON TABLE public.patient_whoop_connections FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.patient_whoop_connections TO service_role;

COMMENT ON TABLE public.patient_whoop_connections IS
  'QA-589: a patient''s WHOOP connection. Tokens live in Supabase Vault (token_secret_id); no browser access. WHOOP data itself is never stored (WHOOP API terms 4.2).';

CREATE TABLE IF NOT EXISTS public.patient_whoop_oauth_states (
  state text PRIMARY KEY,
  patient_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  return_path text NOT NULL DEFAULT '/patient/settings',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  CONSTRAINT patient_whoop_oauth_states_state_chk CHECK (char_length(state) BETWEEN 8 AND 200),
  CONSTRAINT patient_whoop_oauth_states_return_path_chk CHECK (return_path LIKE '/patient%' AND char_length(return_path) <= 200)
);

CREATE INDEX IF NOT EXISTS idx_patient_whoop_oauth_states_patient
  ON public.patient_whoop_oauth_states(patient_id);

ALTER TABLE public.patient_whoop_oauth_states ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.patient_whoop_oauth_states FROM PUBLIC;
REVOKE ALL ON TABLE public.patient_whoop_oauth_states FROM anon;
REVOKE ALL ON TABLE public.patient_whoop_oauth_states FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.patient_whoop_oauth_states TO service_role;

COMMENT ON TABLE public.patient_whoop_oauth_states IS
  'QA-589: one-time OAuth state values (10 minutes) linking a WHOOP callback to the patient who started it. No browser access.';

-- When a connection row goes (disconnect, or the account is deleted), its Vault secret goes too.
CREATE OR REPLACE FUNCTION public.whoop_delete_token_secret()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.token_secret_id IS NOT NULL AND to_regclass('vault.secrets') IS NOT NULL THEN
    DELETE FROM vault.secrets WHERE id = OLD.token_secret_id;
  END IF;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.whoop_delete_token_secret() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.whoop_delete_token_secret() FROM anon;
REVOKE ALL ON FUNCTION public.whoop_delete_token_secret() FROM authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_patient_whoop_connections_delete_secret'
      AND tgrelid = 'public.patient_whoop_connections'::regclass
  ) THEN
    CREATE TRIGGER trg_patient_whoop_connections_delete_secret
      AFTER DELETE ON public.patient_whoop_connections
      FOR EACH ROW EXECUTE FUNCTION public.whoop_delete_token_secret();
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Browser-facing: the signed-in patient's own status
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.whoop_connection_status()
RETURNS TABLE (enabled boolean, connected boolean, connected_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_patient boolean;
BEGIN
  v_patient := v_uid IS NOT NULL AND public.whoop_is_active_patient(v_uid);
  enabled := v_patient AND public.whoop_feature_enabled();
  connected := false;
  connected_at := NULL;
  IF v_patient THEN
    SELECT true, c.connected_at INTO connected, connected_at
    FROM public.patient_whoop_connections c
    WHERE c.patient_id = v_uid;
    connected := coalesce(connected, false);
  END IF;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.whoop_connection_status() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.whoop_connection_status() FROM anon;
GRANT EXECUTE ON FUNCTION public.whoop_connection_status() TO authenticated;

COMMENT ON FUNCTION public.whoop_connection_status() IS
  'QA-589: the signed-in patient''s own WHOOP status (feature on for them, connected, since). Never returns tokens.';

-- ---------------------------------------------------------------------------
-- Service role only (called by the `whoop` Edge Function with the verified caller id)
-- ---------------------------------------------------------------------------

-- Start a connection: stores a one-time state for this patient. Feature flag and role are checked.
CREATE OR REPLACE FUNCTION public.whoop_begin_connect(
  p_patient_id uuid,
  p_state text,
  p_return_path text DEFAULT '/patient/settings'
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_return text := coalesce(nullif(btrim(p_return_path), ''), '/patient/settings');
BEGIN
  IF NOT public.whoop_feature_enabled() THEN
    RAISE EXCEPTION 'WHOOP is not available.' USING ERRCODE = 'P0001';
  END IF;
  IF p_patient_id IS NULL OR NOT public.whoop_is_active_patient(p_patient_id) THEN
    RAISE EXCEPTION 'Only patients can connect WHOOP.' USING ERRCODE = '42501';
  END IF;
  IF p_state IS NULL OR char_length(p_state) NOT BETWEEN 8 AND 200 THEN
    RAISE EXCEPTION 'Invalid state.' USING ERRCODE = '22023';
  END IF;
  -- Only same-portal paths, so the callback can never send the patient to another site.
  IF v_return NOT LIKE '/patient%' OR v_return LIKE '%//%' OR v_return LIKE '%\\%' OR char_length(v_return) > 200 THEN
    v_return := '/patient/settings';
  END IF;

  DELETE FROM public.patient_whoop_oauth_states
  WHERE patient_id = p_patient_id OR expires_at < now();

  INSERT INTO public.patient_whoop_oauth_states (state, patient_id, return_path, expires_at)
  VALUES (p_state, p_patient_id, v_return, now() + interval '10 minutes');
END;
$$;

REVOKE ALL ON FUNCTION public.whoop_begin_connect(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.whoop_begin_connect(uuid, text, text) FROM anon;
REVOKE ALL ON FUNCTION public.whoop_begin_connect(uuid, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.whoop_begin_connect(uuid, text, text) TO service_role;

-- Use a state once: returns its patient and return path, or no row when unknown or expired.
CREATE OR REPLACE FUNCTION public.whoop_consume_state(p_state text)
RETURNS TABLE (patient_id uuid, return_path text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RETURN QUERY
  DELETE FROM public.patient_whoop_oauth_states s
  WHERE s.state = p_state
    AND s.expires_at >= now()
  RETURNING s.patient_id, s.return_path;

  DELETE FROM public.patient_whoop_oauth_states s WHERE s.expires_at < now();
END;
$$;

REVOKE ALL ON FUNCTION public.whoop_consume_state(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.whoop_consume_state(text) FROM anon;
REVOKE ALL ON FUNCTION public.whoop_consume_state(text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.whoop_consume_state(text) TO service_role;

-- Save (or replace) the patient's tokens in Vault. Used after the OAuth callback and after a refresh.
CREATE OR REPLACE FUNCTION public.whoop_save_tokens(
  p_patient_id uuid,
  p_access_token text,
  p_refresh_token text,
  p_expires_in_seconds integer,
  p_scopes text DEFAULT NULL,
  p_whoop_user_id text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_name text := 'whoop_tokens_' || p_patient_id::text;
  v_secret text;
  v_secret_id uuid;
  v_is_new boolean;
BEGIN
  IF to_regprocedure('vault.create_secret(text,text,text,uuid)') IS NULL
     OR to_regclass('vault.decrypted_secrets') IS NULL THEN
    RAISE EXCEPTION 'Supabase Vault is not available in this database; WHOOP tokens cannot be stored.'
      USING ERRCODE = '0A000';
  END IF;
  IF p_patient_id IS NULL OR NOT public.whoop_is_active_patient(p_patient_id) THEN
    RAISE EXCEPTION 'Only patients can connect WHOOP.' USING ERRCODE = '42501';
  END IF;
  IF coalesce(btrim(p_access_token), '') = '' OR char_length(p_access_token) > 8000 THEN
    RAISE EXCEPTION 'Invalid access token.' USING ERRCODE = '22023';
  END IF;
  IF coalesce(btrim(p_refresh_token), '') = '' OR char_length(p_refresh_token) > 8000 THEN
    RAISE EXCEPTION 'Invalid refresh token.' USING ERRCODE = '22023';
  END IF;
  IF p_expires_in_seconds IS NULL OR p_expires_in_seconds <= 0 THEN
    RAISE EXCEPTION 'Invalid token lifetime.' USING ERRCODE = '22023';
  END IF;

  v_secret := jsonb_build_object('access_token', p_access_token, 'refresh_token', p_refresh_token)::text;

  SELECT c.token_secret_id INTO v_secret_id
  FROM public.patient_whoop_connections c
  WHERE c.patient_id = p_patient_id
  FOR UPDATE;
  v_is_new := NOT FOUND;

  IF v_secret_id IS NULL OR NOT EXISTS (SELECT 1 FROM vault.secrets WHERE id = v_secret_id) THEN
    SELECT id INTO v_secret_id FROM vault.secrets WHERE name = v_name;
  END IF;

  IF v_secret_id IS NULL THEN
    v_secret_id := vault.create_secret(v_secret, v_name, 'WHOOP tokens for patient ' || p_patient_id::text);
  ELSE
    PERFORM vault.update_secret(v_secret_id, v_secret, v_name);
  END IF;

  INSERT INTO public.patient_whoop_connections (
    patient_id, whoop_user_id, scopes, token_secret_id, access_expires_at, refresh_lease_until
  )
  VALUES (
    p_patient_id, nullif(btrim(p_whoop_user_id), ''), coalesce(p_scopes, ''), v_secret_id,
    now() + make_interval(secs => p_expires_in_seconds), NULL
  )
  ON CONFLICT (patient_id) DO UPDATE
  SET token_secret_id = EXCLUDED.token_secret_id,
      access_expires_at = EXCLUDED.access_expires_at,
      refresh_lease_until = NULL,
      scopes = CASE WHEN p_scopes IS NULL THEN patient_whoop_connections.scopes ELSE EXCLUDED.scopes END,
      whoop_user_id = coalesce(EXCLUDED.whoop_user_id, patient_whoop_connections.whoop_user_id),
      updated_at = now();

  IF v_is_new THEN
    INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
    VALUES (p_patient_id, 'create', 'patient_whoop_connections', p_patient_id, NULL,
            jsonb_build_object('event', 'whoop_connected', 'scopes', coalesce(p_scopes, '')));
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.whoop_save_tokens(uuid, text, text, integer, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.whoop_save_tokens(uuid, text, text, integer, text, text) FROM anon;
REVOKE ALL ON FUNCTION public.whoop_save_tokens(uuid, text, text, integer, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.whoop_save_tokens(uuid, text, text, integer, text, text) TO service_role;

-- Read the patient's tokens (Edge Function only). No row when not connected or not an active patient.
CREATE OR REPLACE FUNCTION public.whoop_get_tokens(p_patient_id uuid)
RETURNS TABLE (access_token text, refresh_token text, access_expires_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_secret_id uuid;
  v_expires timestamptz;
  v_secret jsonb;
BEGIN
  IF p_patient_id IS NULL OR NOT public.whoop_is_active_patient(p_patient_id)
     OR to_regclass('vault.decrypted_secrets') IS NULL THEN
    RETURN;
  END IF;

  SELECT c.token_secret_id, c.access_expires_at INTO v_secret_id, v_expires
  FROM public.patient_whoop_connections c
  WHERE c.patient_id = p_patient_id;

  IF v_secret_id IS NULL THEN
    RETURN;
  END IF;

  SELECT ds.decrypted_secret::jsonb INTO v_secret
  FROM vault.decrypted_secrets ds
  WHERE ds.id = v_secret_id;

  IF v_secret IS NULL THEN
    RETURN;
  END IF;

  access_token := v_secret ->> 'access_token';
  refresh_token := v_secret ->> 'refresh_token';
  access_expires_at := v_expires;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.whoop_get_tokens(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.whoop_get_tokens(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.whoop_get_tokens(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.whoop_get_tokens(uuid) TO service_role;

-- WHOOP refresh tokens are single-use: a second refresh with the same token fails. Only one request
-- at a time may refresh; the lease lasts p_seconds (5-120) and is cleared by whoop_save_tokens.
CREATE OR REPLACE FUNCTION public.whoop_claim_refresh(p_patient_id uuid, p_seconds integer DEFAULT 30)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_count integer;
BEGIN
  UPDATE public.patient_whoop_connections c
  SET refresh_lease_until = now() + make_interval(secs => least(greatest(coalesce(p_seconds, 30), 5), 120))
  WHERE c.patient_id = p_patient_id
    AND (c.refresh_lease_until IS NULL OR c.refresh_lease_until < now());
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count = 1;
END;
$$;

REVOKE ALL ON FUNCTION public.whoop_claim_refresh(uuid, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.whoop_claim_refresh(uuid, integer) FROM anon;
REVOKE ALL ON FUNCTION public.whoop_claim_refresh(uuid, integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.whoop_claim_refresh(uuid, integer) TO service_role;

-- Disconnect: deletes the connection (the trigger deletes the Vault secret) and any open states.
-- p_revoked records whether WHOOP confirmed the token was revoked. Works even when the flag is off,
-- so a patient can always disconnect. Returns true when a connection was removed.
CREATE OR REPLACE FUNCTION public.whoop_delete_connection(p_patient_id uuid, p_revoked boolean DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_count integer;
BEGIN
  DELETE FROM public.patient_whoop_oauth_states WHERE patient_id = p_patient_id;
  DELETE FROM public.patient_whoop_connections WHERE patient_id = p_patient_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  IF v_count > 0 THEN
    INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
    VALUES (p_patient_id, 'delete', 'patient_whoop_connections', p_patient_id,
            jsonb_build_object('event', 'whoop_connected'),
            jsonb_build_object('event', 'whoop_disconnected', 'whoop_token_revoked', p_revoked));
  END IF;
  RETURN v_count > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.whoop_delete_connection(uuid, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.whoop_delete_connection(uuid, boolean) FROM anon;
REVOKE ALL ON FUNCTION public.whoop_delete_connection(uuid, boolean) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.whoop_delete_connection(uuid, boolean) TO service_role;
