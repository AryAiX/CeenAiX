-- Behaviour test for 20261221000001_patient_whoop_connections.sql (QA-589, B-M09).
-- Run as the migration owner (postgres) in a database with the migrations applied (Supabase Vault
-- available):
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/patient_whoop_connections.sql
-- Everything runs in one transaction and is rolled back. Any failed check raises an exception.

\set ON_ERROR_STOP 1
BEGIN;

CREATE FUNCTION pg_temp.check(p_ok boolean, p_label text) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS NOT TRUE THEN
    RAISE EXCEPTION 'not ok - %', p_label;
  END IF;
  RETURN 'ok - ' || p_label;
END;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text) TO authenticated, anon, service_role;

-- Runs p_sql as p_role and returns the SQLSTATE it fails with ('' when it succeeds).
CREATE FUNCTION pg_temp.fails_with(p_role text, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RETURN SQLSTATE;
  END;
  RESET ROLE;
  RETURN '';
END;
$$;

INSERT INTO auth.users (id, email) VALUES
  ('e1000000-0000-0000-0000-000000000001', 'p1@whoop.test'),
  ('e1000000-0000-0000-0000-000000000002', 'p2@whoop.test'),
  ('e1000000-0000-0000-0000-000000000003', 'p3-suspended@whoop.test'),
  ('d1000000-0000-0000-0000-000000000001', 'doctor@whoop.test');

INSERT INTO public.user_profiles (user_id, role, full_name, account_status) VALUES
  ('e1000000-0000-0000-0000-000000000001', 'patient', 'Patient One', 'active'),
  ('e1000000-0000-0000-0000-000000000002', 'patient', 'Patient Two', 'active'),
  ('e1000000-0000-0000-0000-000000000003', 'patient', 'Patient Three', 'suspended'),
  ('d1000000-0000-0000-0000-000000000001', 'doctor', 'Dr Whoop', 'active')
ON CONFLICT (user_id) DO UPDATE SET role = EXCLUDED.role, account_status = EXCLUDED.account_status;

-- 1. Flag exists and is off.
SELECT pg_temp.check(
  (SELECT is_enabled = false FROM public.feature_flags WHERE key = 'whoop_integration'),
  'whoop_integration flag exists and is off');
SELECT pg_temp.check(public.whoop_feature_enabled() = false, 'feature reported off');

-- 2. Browsers: no access to the tables or the token functions.
SELECT pg_temp.check(pg_temp.fails_with('authenticated', 'SELECT * FROM public.patient_whoop_connections') = '42501',
  'authenticated cannot read connections');
SELECT pg_temp.check(pg_temp.fails_with('authenticated', 'SELECT * FROM public.patient_whoop_oauth_states') = '42501',
  'authenticated cannot read OAuth states');
SELECT pg_temp.check(pg_temp.fails_with('anon', 'SELECT * FROM public.patient_whoop_connections') = '42501',
  'anon cannot read connections');
SELECT pg_temp.check(pg_temp.fails_with('authenticated',
  'SELECT * FROM public.whoop_get_tokens(''e1000000-0000-0000-0000-000000000001'')') = '42501',
  'authenticated cannot read tokens');
SELECT pg_temp.check(pg_temp.fails_with('authenticated',
  'SELECT public.whoop_save_tokens(''e1000000-0000-0000-0000-000000000001'', ''a'', ''r'', 3600)') = '42501',
  'authenticated cannot save tokens');
SELECT pg_temp.check(pg_temp.fails_with('authenticated',
  'SELECT public.whoop_begin_connect(''e1000000-0000-0000-0000-000000000001'', ''state-123456'')') = '42501',
  'authenticated cannot start a connection directly');
SELECT pg_temp.check(pg_temp.fails_with('authenticated',
  'SELECT * FROM public.whoop_consume_state(''state-123456'')') = '42501',
  'authenticated cannot use a state');
SELECT pg_temp.check(pg_temp.fails_with('authenticated',
  'SELECT public.whoop_claim_refresh(''e1000000-0000-0000-0000-000000000001'')') = '42501',
  'authenticated cannot claim a refresh');
SELECT pg_temp.check(pg_temp.fails_with('authenticated',
  'SELECT public.whoop_delete_connection(''e1000000-0000-0000-0000-000000000002'')') = '42501',
  'authenticated cannot delete a connection');
SELECT pg_temp.check(pg_temp.fails_with('anon', 'SELECT * FROM public.whoop_connection_status()') = '42501',
  'anon cannot read a status');
SELECT pg_temp.check(pg_temp.fails_with('authenticated', 'SELECT * FROM vault.decrypted_secrets') = '42501',
  'authenticated cannot read Vault');

-- 3. Flag off: no new connection.
SELECT pg_temp.check(pg_temp.fails_with('service_role',
  'SELECT public.whoop_begin_connect(''e1000000-0000-0000-0000-000000000001'', ''state-123456'')') = 'P0001',
  'flag off: connect refused');

UPDATE public.feature_flags SET is_enabled = true WHERE key = 'whoop_integration';
SELECT pg_temp.check(public.whoop_feature_enabled(), 'feature reported on');

-- 4. Only active patients may connect.
SELECT pg_temp.check(pg_temp.fails_with('service_role',
  'SELECT public.whoop_begin_connect(''d1000000-0000-0000-0000-000000000001'', ''state-doctor1'')') = '42501',
  'doctor cannot connect');
SELECT pg_temp.check(pg_temp.fails_with('service_role',
  'SELECT public.whoop_begin_connect(''e1000000-0000-0000-0000-000000000003'', ''state-suspend'')') = '42501',
  'suspended patient cannot connect');
SELECT pg_temp.check(pg_temp.fails_with('service_role',
  'SELECT public.whoop_begin_connect(''e1000000-0000-0000-0000-000000000001'', ''short'')') = '22023',
  'state shorter than 8 characters refused');
SELECT pg_temp.check(pg_temp.fails_with('service_role',
  'SELECT public.whoop_save_tokens(''d1000000-0000-0000-0000-000000000001'', ''a'', ''r'', 3600)') = '42501',
  'doctor tokens refused');

SET LOCAL ROLE service_role;
SELECT public.whoop_begin_connect('e1000000-0000-0000-0000-000000000001', 'state-one-aaaa', '/patient/records');
SELECT public.whoop_begin_connect('e1000000-0000-0000-0000-000000000002', 'state-two-bbbb', 'https://evil.example');
RESET ROLE;

SELECT pg_temp.check(
  (SELECT return_path FROM public.patient_whoop_oauth_states WHERE state = 'state-two-bbbb') = '/patient/settings',
  'return path outside the patient portal falls back to settings');

SET LOCAL ROLE service_role;
SELECT public.whoop_begin_connect('e1000000-0000-0000-0000-000000000002', 'state-two-cccc', '/patient//evil.example');
RESET ROLE;
SELECT pg_temp.check(
  (SELECT return_path FROM public.patient_whoop_oauth_states WHERE state = 'state-two-cccc') = '/patient/settings',
  'return path with // falls back to settings');
SELECT pg_temp.check(
  NOT EXISTS (SELECT 1 FROM public.patient_whoop_oauth_states WHERE state = 'state-two-bbbb'),
  'a new connect replaces the patient''s older state');

-- 5. A state works once, and not after it expired.
SET LOCAL ROLE service_role;
SELECT pg_temp.check(
  (SELECT patient_id = 'e1000000-0000-0000-0000-000000000001' AND return_path = '/patient/records'
   FROM public.whoop_consume_state('state-one-aaaa')),
  'state returns its patient and path');
SELECT pg_temp.check(NOT EXISTS (SELECT 1 FROM public.whoop_consume_state('state-one-aaaa')),
  'state cannot be used twice');
SELECT pg_temp.check(NOT EXISTS (SELECT 1 FROM public.whoop_consume_state('state-unknown')),
  'unknown state returns nothing');
RESET ROLE;
UPDATE public.patient_whoop_oauth_states SET expires_at = now() - interval '1 second' WHERE state = 'state-two-cccc';
SET LOCAL ROLE service_role;
SELECT pg_temp.check(NOT EXISTS (SELECT 1 FROM public.whoop_consume_state('state-two-cccc')),
  'expired state returns nothing');
RESET ROLE;

-- 6. Saving tokens: encrypted in Vault, not in the table; one audit row.
SET LOCAL ROLE service_role;
SELECT public.whoop_save_tokens('e1000000-0000-0000-0000-000000000001', 'access-one-1', 'refresh-one-1', 3600,
                                'offline read:recovery read:sleep read:cycles', '12345');
RESET ROLE;

SELECT pg_temp.check(
  (SELECT count(*) = 1 FROM public.patient_whoop_connections WHERE patient_id = 'e1000000-0000-0000-0000-000000000001'),
  'connection row created');
SELECT pg_temp.check(
  (SELECT row_to_json(c)::text NOT LIKE '%access-one%' AND row_to_json(c)::text NOT LIKE '%refresh-one%'
   FROM public.patient_whoop_connections c WHERE patient_id = 'e1000000-0000-0000-0000-000000000001'),
  'tokens are not stored in the connection table');
SELECT pg_temp.check(
  (SELECT s.secret NOT LIKE '%refresh-one%'
   FROM vault.secrets s JOIN public.patient_whoop_connections c ON c.token_secret_id = s.id
   WHERE c.patient_id = 'e1000000-0000-0000-0000-000000000001'),
  'tokens are encrypted in Vault');
SELECT pg_temp.check(
  (SELECT count(*) = 1 FROM public.audit_logs
   WHERE table_name = 'patient_whoop_connections' AND record_id = 'e1000000-0000-0000-0000-000000000001'
     AND action = 'create' AND new_value ->> 'event' = 'whoop_connected'),
  'connect is audited once');

-- 7. Tokens come back only for that patient.
SET LOCAL ROLE service_role;
SELECT pg_temp.check(
  (SELECT access_token = 'access-one-1' AND refresh_token = 'refresh-one-1' AND access_expires_at > now() + interval '59 minutes'
   FROM public.whoop_get_tokens('e1000000-0000-0000-0000-000000000001')),
  'patient one tokens returned');
SELECT pg_temp.check(NOT EXISTS (SELECT 1 FROM public.whoop_get_tokens('e1000000-0000-0000-0000-000000000002')),
  'patient two (not connected) gets no tokens');

-- 8. Refresh lease: one at a time; saving new tokens clears it and keeps the same Vault secret.
SELECT pg_temp.check(public.whoop_claim_refresh('e1000000-0000-0000-0000-000000000001'), 'first refresh claim wins');
SELECT pg_temp.check(NOT public.whoop_claim_refresh('e1000000-0000-0000-0000-000000000001'), 'second refresh claim waits');
SELECT pg_temp.check(NOT public.whoop_claim_refresh('e1000000-0000-0000-0000-000000000002'), 'no claim without a connection');
RESET ROLE;

CREATE TEMP TABLE before_secret AS
  SELECT token_secret_id FROM public.patient_whoop_connections WHERE patient_id = 'e1000000-0000-0000-0000-000000000001';
GRANT SELECT ON before_secret TO service_role;

SET LOCAL ROLE service_role;
SELECT public.whoop_save_tokens('e1000000-0000-0000-0000-000000000001', 'access-one-2', 'refresh-one-2', 3600);
SELECT pg_temp.check(
  (SELECT access_token = 'access-one-2' AND refresh_token = 'refresh-one-2'
   FROM public.whoop_get_tokens('e1000000-0000-0000-0000-000000000001')),
  'refreshed tokens replace the old ones');
SELECT pg_temp.check(public.whoop_claim_refresh('e1000000-0000-0000-0000-000000000001'), 'lease cleared after save');
RESET ROLE;
SELECT pg_temp.check(
  (SELECT c.token_secret_id = b.token_secret_id AND c.scopes LIKE '%read:recovery%' AND c.whoop_user_id = '12345'
   FROM public.patient_whoop_connections c, before_secret b
   WHERE c.patient_id = 'e1000000-0000-0000-0000-000000000001'),
  'same Vault secret, scopes and WHOOP user kept on refresh');
SELECT pg_temp.check(
  (SELECT count(*) = 1 FROM public.audit_logs
   WHERE table_name = 'patient_whoop_connections' AND record_id = 'e1000000-0000-0000-0000-000000000001' AND action = 'create'),
  'refresh is not audited as a new connection');

-- 9. Status: only the signed-in patient's own.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"e1000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT pg_temp.check(
  (SELECT enabled AND connected AND connected_at IS NOT NULL FROM public.whoop_connection_status()),
  'patient one sees enabled + connected');
SELECT set_config('request.jwt.claims', '{"sub":"e1000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT pg_temp.check(
  (SELECT enabled AND NOT connected AND connected_at IS NULL FROM public.whoop_connection_status()),
  'patient two sees enabled + not connected');
SELECT set_config('request.jwt.claims', '{"sub":"d1000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT pg_temp.check(
  (SELECT NOT enabled AND NOT connected FROM public.whoop_connection_status()),
  'doctor sees not enabled');
RESET ROLE;

UPDATE public.feature_flags SET is_enabled = false WHERE key = 'whoop_integration';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"e1000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT pg_temp.check(
  (SELECT NOT enabled AND connected FROM public.whoop_connection_status()),
  'flag off: connected patient still sees the connection (so they can disconnect)');
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true);

-- 10. Disconnect works with the flag off, deletes the Vault secret, and is audited.
SET LOCAL ROLE service_role;
SELECT pg_temp.check(public.whoop_delete_connection('e1000000-0000-0000-0000-000000000001', true), 'disconnect removes the connection');
SELECT pg_temp.check(NOT public.whoop_delete_connection('e1000000-0000-0000-0000-000000000001', true), 'second disconnect finds nothing');
SELECT pg_temp.check(NOT EXISTS (SELECT 1 FROM public.whoop_get_tokens('e1000000-0000-0000-0000-000000000001')),
  'no tokens after disconnect');
RESET ROLE;
SELECT pg_temp.check(
  NOT EXISTS (SELECT 1 FROM vault.secrets s JOIN before_secret b ON b.token_secret_id = s.id),
  'Vault secret deleted on disconnect');
SELECT pg_temp.check(
  (SELECT count(*) = 1 FROM public.audit_logs
   WHERE table_name = 'patient_whoop_connections' AND record_id = 'e1000000-0000-0000-0000-000000000001'
     AND action = 'delete' AND new_value ->> 'whoop_token_revoked' = 'true'),
  'disconnect is audited with the revoke result');

-- 11. Deleting the account (the app's own delete) removes the connection and its Vault secret.
UPDATE public.feature_flags SET is_enabled = true WHERE key = 'whoop_integration';
SET LOCAL ROLE service_role;
SELECT public.whoop_save_tokens('e1000000-0000-0000-0000-000000000002', 'access-two', 'refresh-two', 3600);
RESET ROLE;
CREATE TEMP TABLE two_secret AS
  SELECT token_secret_id FROM public.patient_whoop_connections WHERE patient_id = 'e1000000-0000-0000-0000-000000000002';
GRANT SELECT ON two_secret TO authenticated;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"e1000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT public.delete_current_user_account();
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true);
SELECT pg_temp.check(
  NOT EXISTS (SELECT 1 FROM public.patient_whoop_connections WHERE patient_id = 'e1000000-0000-0000-0000-000000000002'),
  'account deletion removes the connection');
SELECT pg_temp.check(
  NOT EXISTS (SELECT 1 FROM vault.secrets s JOIN two_secret t ON t.token_secret_id = s.id),
  'account deletion removes the Vault secret');

ROLLBACK;
